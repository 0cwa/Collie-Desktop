// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, open } from 'node:fs/promises';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { LOCAL_TRANSLATION_REQUEST_BYTES } from '../ts/util/localTranslation.std.ts';

const MAX_REPLY_BYTES = 16384;
const HEADER_BYTES = 4;
const REQUEST_TIMEOUT_MS = 15_000;

const SPANISH_FILES = [
  {
    name: 'model.esen.intgemm.alphas.bin',
    role: 'model',
    size: 31561787,
    sha256: '4aed7734152ae0045d1a69ae49c86cfda18f53c61f90e95e1d1de1c7c7c3b033',
  },
  {
    name: 'vocab.esen.spm',
    role: 'vocabulary',
    size: 816054,
    sha256: '5ae254fa9b15aa182e70fd2a6186b1333c63a29a48043a9224c6aa4fcac058ad',
  },
  {
    name: 'lex.50.50.esen.s2t.bin',
    role: 'shortlist',
    size: 4636248,
    sha256: 'e2610211d3b9577d012638fe7e7e74ed7b4b708ce96b9e792e67c282a6492daa',
  },
] as const;

/** Paths and filter selected and approved by the host, never by renderer IPC. */
export type LocalTranslationFiles = Readonly<{
  executable: string;
  libraries: ReadonlyArray<Readonly<{ path: string; name: string }>>;
  modelDirectory: string;
  seccompFilter: Buffer<ArrayBuffer>;
}>;

export async function readLocalTranslationFile(
  path: string,
  maxBytes: number
): Promise<Buffer<ArrayBuffer> | undefined> {
  const flags =
    // oxlint-disable-next-line no-bitwise -- Open flags must be combined.
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const file = await open(path, flags);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size === 0 || stat.size > maxBytes) {
      return undefined;
    }
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      // oxlint-disable-next-line no-await-in-loop -- Advance after each short read.
      const { bytesRead } = await file.read(
        buffer,
        offset,
        buffer.length - offset,
        offset
      );
      if (bytesRead === 0) {
        break;
      }
      offset += bytesRead;
    }
    return offset === stat.size ? buffer.subarray(0, offset) : undefined;
  } finally {
    await file.close();
  }
}

async function readModel(
  directory: string,
  model: (typeof SPANISH_FILES)[number]
): Promise<Buffer<ArrayBuffer> | undefined> {
  // The checked bytes are passed to bubblewrap as a read-only mount.
  const bytes = await readLocalTranslationFile(
    join(directory, model.name),
    model.size
  );
  if (
    bytes?.length !== model.size ||
    createHash('sha256').update(bytes).digest('hex') !== model.sha256
  ) {
    return undefined;
  }
  return bytes;
}

function readReply(reply: Buffer<ArrayBuffer>): string | undefined {
  if (
    reply.length <= HEADER_BYTES ||
    reply.readUInt32BE() !== reply.length - HEADER_BYTES
  ) {
    return undefined;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(
      reply.subarray(HEADER_BYTES)
    );
  } catch {
    return undefined;
  }
}

export async function runLocalTranslation(
  files: LocalTranslationFiles,
  getCurrentText: () => Promise<string | undefined>,
  signal: AbortSignal
): Promise<string | undefined> {
  if (
    process.platform !== 'linux' ||
    process.arch !== 'x64' ||
    signal.aborted
  ) {
    return undefined;
  }

  let models: ReadonlyArray<Buffer<ArrayBuffer> | undefined>;
  try {
    models = await Promise.all(
      SPANISH_FILES.map(model => readModel(files.modelDirectory, model))
    );
  } catch {
    return undefined;
  }
  const [model, vocabulary, shortlist] = models;
  if (!model || !vocabulary || !shortlist || signal.aborted) {
    return undefined;
  }

  // The host can recheck chat approval and the database after the slow model
  // verification. No message is needed until the runtime files are ready.
  let text: string | undefined;
  try {
    text = await getCurrentText();
  } catch {
    return undefined;
  }
  if (
    signal.aborted ||
    !text ||
    text.includes('\0') ||
    text.trim().length === 0 ||
    Buffer.byteLength(text) > LOCAL_TRANSLATION_REQUEST_BYTES
  ) {
    return undefined;
  }

  const request = Buffer.alloc(HEADER_BYTES + Buffer.byteLength(text));
  request.writeUInt32BE(request.length - HEADER_BYTES);
  request.write(text, HEADER_BYTES);

  return new Promise(resolve => {
    const child = spawn(
      '/usr/bin/bwrap',
      [
        '--unshare-all',
        '--unshare-user',
        '--die-with-parent',
        '--new-session',
        '--clearenv',
        '--setenv',
        'LC_ALL',
        'C',
        '--setenv',
        'LD_LIBRARY_PATH',
        '/lib64',
        '--seccomp',
        '6',
        '--ro-bind',
        files.executable,
        '/translation-worker',
        ...files.libraries.flatMap(({ path, name }) => [
          '--ro-bind',
          path,
          join('/lib64', name),
        ]),
        ...SPANISH_FILES.flatMap(({ role }, index) => [
          '--ro-bind-data',
          String(index + 3),
          join('/models', role),
        ]),
        '--remount-ro',
        '/',
        '--',
        '/translation-worker',
      ],
      {
        env: {},
        stdio: ['pipe', 'pipe', 'ignore', 'pipe', 'pipe', 'pipe', 'pipe'],
      }
    );

    const chunks: Array<Buffer<ArrayBuffer>> = [];
    let cancelled = false;
    let size = 0;
    function cancel(): void {
      cancelled = true;
      chunks.length = 0;
      child.kill('SIGKILL');
    }
    const timeout = setTimeout(cancel, REQUEST_TIMEOUT_MS);
    signal.addEventListener('abort', cancel, { once: true });

    child.on('error', cancel);
    child.once('close', code => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      resolve(
        !cancelled && !signal.aborted && code === 0
          ? readReply(Buffer.concat(chunks, size))
          : undefined
      );
    });
    child.stdout?.on('data', (chunk: Buffer<ArrayBuffer>) => {
      if (cancelled) {
        return;
      }
      size += chunk.length;
      if (size > HEADER_BYTES + MAX_REPLY_BYTES) {
        cancel();
      } else {
        chunks.push(chunk);
      }
    });

    const inputs = [
      [3, model],
      [4, vocabulary],
      [5, shortlist],
      [6, files.seccompFilter],
      [0, request],
    ] as const;
    // Node's types specify the first five descriptors. Check each extra
    // stream before using the descriptors configured above.
    const streams: ReadonlyArray<unknown> = child.stdio;
    for (const [descriptor, data] of inputs) {
      const pipe = streams[descriptor];
      if (!(pipe instanceof Writable)) {
        cancel();
        return;
      }
      pipe.once('error', cancel);
      pipe.end(data);
    }
  });
}
