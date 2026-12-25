// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { session } from 'electron';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { AccountStorage } from '../../../app/accountStorage.std.ts';
import {
  getAttachmentsPath,
  getDownloadsPath,
} from '../../../app/attachments.node.ts';
import {
  bindAttachmentProtocol,
  getAttachmentReader,
} from '../../../app/attachment_channel.main.ts';
import {
  encryptAttachmentV2,
  generateKeys,
} from '../../AttachmentCrypto.node.ts';

async function makeAccount(root: string, marker: string) {
  const accountSession = session.fromPartition(randomUUID());
  const owner = new AccountStorage({
    configDir: root,
    eraseConfig: () => undefined,
    sql: {
      sqlRead: async () => {
        throw new Error('Unexpected read');
      },
      sqlWrite: async () => {
        throw new Error('Unexpected write');
      },
      pauseWriteAccess: () => undefined,
      resumeWriteAccess: () => undefined,
      removeDB: async () => undefined,
    },
  });
  const dir = getAttachmentsPath(root);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'shared'), marker);
  bindAttachmentProtocol(accountSession, owner);
  return {
    owner,
    dir,
    accountSession,
    read: getAttachmentReader(accountSession),
  };
}

describe('Account attachment protocol', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'collie-account-media-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('serves overlapping paths from their originating Electron sessions and preserves encrypted ranges', async () => {
    const alpha = await makeAccount(join(directory, 'alpha'), 'alpha');
    const beta = await makeAccount(join(directory, 'beta'), 'bravo');
    const url = 'attachment://v1/shared?size=5';
    try {
      assert.equal(
        await (await alpha.accountSession.fetch(url)).text(),
        'alpha'
      );
      assert.equal(
        await (await beta.accountSession.fetch(url)).text(),
        'bravo'
      );
      assert.throws(() =>
        bindAttachmentProtocol(alpha.accountSession, beta.owner)
      );
      assert.equal(
        (await beta.read(new Request(url, { method: 'HEAD' }))).status,
        200
      );
      const keys = generateKeys();
      const plaintext = Buffer.from('synthetic media');
      await encryptAttachmentV2({
        keys,
        needIncrementalMac: false,
        plaintext: {
          stream: Readable.from([plaintext]),
          size: plaintext.length,
        },
        sink: createWriteStream(join(alpha.dir, 'encrypted')),
      });
      const media = new URL('attachment://v2/encrypted');
      media.searchParams.set('key', Buffer.from(keys).toString('base64'));
      media.searchParams.set('size', String(plaintext.length));
      media.searchParams.set('contentType', 'video/mp4');
      const partial = await alpha.accountSession.fetch(media.href, {
        headers: { range: 'bytes=10-' },
      });
      assert.equal(partial.status, 206);
      assert.equal(partial.headers.get('content-type'), 'video/mp4');
      assert.equal(await partial.text(), 'media');
    } finally {
      await Promise.all([
        alpha.owner.revokeAndDrain(),
        beta.owner.revokeAndDrain(),
      ]);
    }
  });

  it('closes an unread response on retirement and keeps the other session usable', async () => {
    const alpha = await makeAccount(join(directory, 'alpha'), 'alpha');
    const beta = await makeAccount(join(directory, 'beta'), 'bravo');
    const bytes = Buffer.alloc(512 * 1024, 97);
    await writeFile(join(alpha.dir, 'large'), bytes);
    const url = 'attachment://v1/large?size=' + bytes.length;
    try {
      const canceled = await alpha.read(new Request(url));
      await canceled.body?.cancel();
      const stalled = await alpha.read(new Request(url));
      await alpha.owner.revokeAndDrain();
      await assert.isRejected(stalled.arrayBuffer());
      await assert.isRejected(alpha.read(new Request(url)));
      assert.equal(
        await (
          await beta.accountSession.fetch('attachment://v1/shared?size=5')
        ).text(),
        'bravo'
      );
    } finally {
      await Promise.all([
        alpha.owner.revokeAndDrain(),
        beta.owner.revokeAndDrain(),
      ]);
    }
  });

  it('settles a read that was still checking the file when database removal began', async () => {
    const alpha = await makeAccount(join(directory, 'alpha'), 'alpha');
    try {
      const url = 'attachment://v1/shared?size=5&weakReference=true';
      const pending = alpha.read(new Request(url));
      const rejected = assert.isRejected(pending);
      await Promise.all([alpha.owner.removeDatabase(), rejected]);
      await assert.isRejected(alpha.read(new Request(url)));
    } finally {
      await alpha.owner.revokeAndDrain();
    }
  });

  it('aborts one request while another reader in the same session finishes', async () => {
    const alpha = await makeAccount(join(directory, 'alpha'), 'alpha');
    try {
      const bytes = Buffer.alloc(512 * 1024, 97);
      await writeFile(join(alpha.dir, 'large'), bytes);
      const url = new URL('attachment://v1/large');
      url.searchParams.set('size', String(bytes.length));
      const controller = new AbortController();
      const canceled = await alpha.read(
        new Request(url, { signal: controller.signal })
      );
      const continuing = await alpha.read(new Request(url));
      controller.abort();
      await assert.isRejected(canceled.arrayBuffer());
      assert.deepEqual(Buffer.from(await continuing.arrayBuffer()), bytes);
    } finally {
      await alpha.owner.revokeAndDrain();
    }
  });

  it('reads an encrypted growing download that appears after opening, then retires a missing download', async function () {
    this.timeout(30000);
    const root = join(directory, 'alpha');
    const alpha = await makeAccount(root, 'alpha');
    try {
      const dir = getDownloadsPath(root);
      await mkdir(dir, { recursive: true });
      const bytes = Buffer.from('synthetic download');
      const keys = generateKeys();
      const encrypted = await encryptAttachmentV2({
        keys,
        needIncrementalMac: true,
        plaintext: { stream: Readable.from([bytes]), size: bytes.length },
        sink: createWriteStream(join(dir, 'staged')),
      });
      assert.isDefined(encrypted.incrementalMac);
      assert.isDefined(encrypted.chunkSize);
      const url = new URL('attachment://v2/downloading');
      url.searchParams.set('disposition', 'download');
      url.searchParams.set('size', String(bytes.length));
      url.searchParams.set('key', Buffer.from(keys).toString('base64'));
      url.searchParams.set('plaintextHash', encrypted.plaintextHash);
      url.searchParams.set(
        'incrementalMac',
        Buffer.from(encrypted.incrementalMac).toString('base64')
      );
      url.searchParams.set('chunkSize', String(encrypted.chunkSize));
      const response = await alpha.read(new Request(url));
      await rename(join(dir, 'staged'), join(dir, 'downloading'));
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
      url.pathname = '/missing';
      const waiting = await alpha.read(new Request(url));
      await alpha.owner.revokeAndDrain();
      await assert.isRejected(waiting.arrayBuffer());
    } finally {
      await alpha.owner.revokeAndDrain();
    }
  });
});
