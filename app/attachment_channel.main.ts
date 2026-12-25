// Copyright 2018 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { DefaultStorage, RangeFinder } from '@indutny/range-finder';
import {
  DigestingPassThrough,
  ValidatingPassThrough,
  inferChunkSize,
} from '@signalapp/libsignal-client/dist/incremental_mac.js';
import { clonefile } from '@signalapp/clonefile';
import { ipcMain, type Session } from 'electron';
import type { AccountStorage } from './accountStorage.std.ts';
import type { AccountStorageIpc } from './accountStorageIpc.std.ts';
import { LRUCache } from 'lru-cache';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createReadStream, createWriteStream, rmSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import {
  addAbortSignal,
  PassThrough,
  Readable,
  type Duplex,
  type Writable,
} from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import z from 'zod';
import lodash from 'lodash';
import { pathExists } from 'fs-extra';
import pMap from 'p-map';
import { stat, mkdir } from 'node:fs/promises';

import {
  type DecryptAttachmentToSinkOptionsType,
  decryptAttachmentV2ToSink,
  encryptAttachmentV2ToDisk,
  generateKeys,
  type IntegrityCheckType,
} from '../ts/AttachmentCrypto.node.ts';
import * as Bytes from '../ts/Bytes.std.ts';
import type { MessageAttachmentsCursorType } from '../ts/sql/Interface.std.ts';
import type { MainSQL } from '../ts/sql/main.main.ts';
import {
  APPLICATION_OCTET_STREAM,
  MIMETypeToString,
  stringToMIMEType,
  IMAGE_SVG,
} from '../ts/types/MIME.std.ts';
import * as Errors from '../ts/types/errors.std.ts';
import {
  isImageTypeSupported,
  isVideoTypePlayable,
} from '../ts/util/GoogleChrome.std.ts';
import { strictAssert } from '../ts/util/assert.std.ts';
import { SECOND } from '../ts/util/durations/index.std.ts';
import { isPathInside } from '../ts/util/isPathInside.node.ts';
import { missingCaseError } from '../ts/util/missingCaseError.std.ts';
import { safeParseInteger } from '../ts/util/numbers.std.ts';
import { parseLoose } from '../ts/util/schemas.std.ts';
import { sleep } from '../ts/util/sleep.std.ts';
import { getRelativePath, createName } from '../ts/util/attachmentPath.node.ts';
import { createLogger } from '../ts/logging/log.std.ts';
import {
  deleteAllAttachments,
  deleteAllBadges,
  deleteAllDownloads,
  deleteAllDraftAttachments,
  deleteAllMegaphones,
  deleteAllStickers,
  deleteStaleDownloads,
  getAllAttachments,
  getAllDownloads,
  getAllDraftAttachments,
  getAllStickers,
  getAvatarsPath,
  getBadgesPath,
  getMegaphonesPath,
  getDownloadsPath,
  getDraftPath,
  getAttachmentsPath,
  getStickersPath,
  getTempPath,
} from './attachments.node.ts';
import { isValidDigest, isValidPlaintextHash } from '../ts/types/Crypto.std.ts';
import { isNotNil } from '../ts/util/isNotNil.std.ts';
import { APNGThumbnailStream } from '../ts/util/APNGThumbnailStream.node.ts';

const { isNumber } = lodash;

const log = createLogger('attachment_channel');

let initialized = false;

const ERASE_ATTACHMENTS_KEY = 'erase-attachments';
const ERASE_STICKERS_KEY = 'erase-stickers';
const ERASE_TEMP_KEY = 'erase-temp';
const ERASE_DRAFTS_KEY = 'erase-drafts';
const ERASE_DOWNLOADS_KEY = 'erase-downloads';
const CLEANUP_DOWNLOADS_KEY = 'cleanup-downloads';
const CLEANUP_ORPHANED_ATTACHMENTS_KEY = 'cleanup-orphaned-attachments';

const INTERACTIVITY_DELAY = 50;

// Matches the value in WebAPI.ts
const GET_ATTACHMENT_CHUNK_TIMEOUT = 10 * SECOND;
const GROWING_FILE_TIMEOUT = GET_ATTACHMENT_CHUNK_TIMEOUT * 1.5;

type MediaLifetime = Readonly<{
  signal: AbortSignal;
  track: (work: Promise<void>) => void;
}>;

type RangeFinderContextType = Readonly<
  (
    | {
        type: 'ciphertext';
        keysBase64: string;
        size: number;
      }
    | {
        type: 'incremental';
        integrityCheck: IntegrityCheckType;
        incrementalMac: Uint8Array<ArrayBuffer>;
        chunkSize: number;
        keysBase64: string;
        size: number;
      }
    | {
        type: 'plaintext';
      }
  ) & {
    lifetime: MediaLifetime;
    path: string;
    transform: Duplex;
  }
>;

type DigestLRUEntryType = Readonly<{
  key: Buffer<ArrayBuffer>;
  digest: Uint8Array<ArrayBuffer>;
}>;

// A download may not exist yet, or may grow after reaching its current end.
// Close each file stream before polling again, and interrupt both reads and waits
// when the owning storage or decrypt stream closes.
async function* readGrowingDownload(
  path: string,
  signal: AbortSignal
): AsyncGenerator<Buffer<ArrayBuffer>> {
  let offset = 0;
  let lastData = performance.now();
  do {
    signal.throwIfAborted();
    try {
      const file = createReadStream(path, { start: offset, signal });
      // oxlint-disable-next-line no-await-in-loop
      for await (const chunk of file) {
        strictAssert(Buffer.isBuffer(chunk), 'Expected binary file data');
        offset += chunk.length;
        lastData = performance.now();
        yield chunk as Buffer<ArrayBuffer>;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
    // oxlint-disable-next-line no-await-in-loop
    await delay(100, undefined, { signal });
  } while (performance.now() - lastData < GROWING_FILE_TIMEOUT);
}

async function safeDecryptToSink(
  ctx: RangeFinderContextType,
  sink: Writable,
  digestLRU: LRUCache<string, DigestLRUEntryType>,
  signal: AbortSignal
): Promise<void> {
  strictAssert(
    ctx.type === 'ciphertext' || ctx.type === 'incremental',
    'Cannot decrypt plaintext'
  );

  try {
    if (ctx.type === 'incremental') {
      const ciphertextStream = Readable.from(
        readGrowingDownload(ctx.path, signal),
        { objectMode: false, signal }
      );
      const options: DecryptAttachmentToSinkOptionsType = {
        ciphertextStream,
        idForLogging: 'attachment_channel/incremental',
        keysBase64: ctx.keysBase64,
        size: ctx.size,
        theirChunkSize: ctx.chunkSize,
        theirIncrementalMac: ctx.incrementalMac,
        type: 'standard',
        integrityCheck: ctx.integrityCheck,
      };

      await decryptAttachmentV2ToSink(options, sink);
      return;
    }

    const options = {
      ciphertextPath: ctx.path,
      idForLogging: 'attachment_channel/ciphertext',
      keysBase64: ctx.keysBase64,
      size: ctx.size,
      type: 'local' as const,
    };

    const chunkSize = inferChunkSize(ctx.size);
    let entry = digestLRU.get(ctx.path);
    if (!entry) {
      const key = randomBytes(32);
      const digester = new DigestingPassThrough(key, chunkSize);

      // Important to do this so the pipeline() returns in the decrypt call below
      digester.resume();

      addAbortSignal(signal, digester);
      const controller = new AbortController();

      try {
        await Promise.race([
          // Same as above usage of the once() pattern
          once(sink, 'non-error-event', { signal: controller.signal }),
          decryptAttachmentV2ToSink(options, digester),
        ]);
      } catch (error) {
        sink.destroy(error);
        throw error;
      }

      // Stop handling errors on sink
      controller.abort();

      entry = {
        key,
        digest: digester.getFinalDigest(),
      };
      digestLRU.set(ctx.path, entry);
    }

    const validator = new ValidatingPassThrough(
      entry.key,
      chunkSize,
      entry.digest
    );
    await Promise.all([
      decryptAttachmentV2ToSink(options, validator),
      pipeline(validator, sink),
    ]);
  } catch (error) {
    // These errors happen when canceling fetch from `attachment://` urls,
    // ignore them to avoid noise in the logs.
    if (
      error.name === 'AbortError' ||
      error.code === 'ERR_STREAM_PREMATURE_CLOSE'
    ) {
      return;
    }

    sink.destroy(error);
    log.error(
      'handleAttachmentRequest: decryption error',
      Errors.toLogFormat(error)
    );
  }
}

function createRangeFinder(): RangeFinder<RangeFinderContextType> {
  const digestLRU = new LRUCache<string, DigestLRUEntryType>({
    // The size of each entry is roughly 8kb per digest + 32 bytes per key. We
    // mostly need this cache for range requests, so keep it low.
    max: 100,
  });

  const storage = new DefaultStorage<RangeFinderContextType>(
    ctx => {
      if (ctx.type === 'plaintext') {
        const source = createReadStream(ctx.path, {
          signal: ctx.lifetime.signal,
        });
        addAbortSignal(ctx.lifetime.signal, ctx.transform);
        ctx.lifetime.track(finished(source, { cleanup: true }));
        ctx.lifetime.track(finished(ctx.transform, { cleanup: true }));
        ctx.lifetime.track(
          (async () => {
            try {
              await pipeline(source, ctx.transform);
            } catch (error) {
              // These errors happen when canceling fetch from `attachment://` urls,
              // ignore them to avoid noise in the logs.
              if (
                error.name === 'AbortError' ||
                error.code === 'ERR_STREAM_PREMATURE_CLOSE'
              ) {
                return;
              }

              log.error(
                'handleAttachmentRequest: plaintext stream error',
                Errors.toLogFormat(error)
              );
            }
          })()
        );
        return ctx.transform;
      }

      if (ctx.type === 'ciphertext' || ctx.type === 'incremental') {
        addAbortSignal(ctx.lifetime.signal, ctx.transform);
        const closed = new AbortController();
        ctx.transform.once('close', () => closed.abort());
        const signal = AbortSignal.any([ctx.lifetime.signal, closed.signal]);
        ctx.lifetime.track(finished(ctx.transform, { cleanup: true }));
        ctx.lifetime.track(
          safeDecryptToSink(ctx, ctx.transform, digestLRU, signal)
        );
        return ctx.transform;
      }

      throw missingCaseError(ctx);
    },
    {
      maxSize: 10,
      ttl: SECOND,
      cacheKey: ctx => {
        if (ctx.type === 'ciphertext' || ctx.type === 'incremental') {
          return `${ctx.type}:${ctx.path}:${ctx.size}:${ctx.keysBase64}`;
        }
        if (ctx.type === 'plaintext') {
          return `${ctx.type}:${ctx.path}`;
        }
        throw missingCaseError(ctx);
      },
    }
  );
  return new RangeFinder<RangeFinderContextType>(storage, {
    noActiveReuse: true,
  });
}

const dispositionSchema = z.enum([
  'attachment',
  'avatarData',
  'download',
  'draft',
  'temporary',
  'sticker',

  'plaintextBadges',
  'plaintextMegaphones',
  'plaintextTemporary',
]);

const transformSchema = z.enum(['none', 'apngThumbnail']);

type DeleteOrphanedAttachmentsOptionsType = Readonly<{
  orphanedAttachments: Set<string>;
  orphanedDownloads: Set<string>;
  sql: Pick<MainSQL, 'sqlRead'>;
  userDataPath: string;
}>;

type CleanupOrphanedAttachmentsOptionsType = Readonly<{
  sql: Pick<MainSQL, 'sqlRead' | 'sqlWrite'>;
  userDataPath: string;
  _block?: boolean;
  trackDetachedWork: (work: Promise<void>) => void;
}>;

async function cleanupOrphanedAttachments({
  sql,
  userDataPath,
  _block = false,
  trackDetachedWork,
}: CleanupOrphanedAttachmentsOptionsType): Promise<void> {
  await deleteAllBadges({
    userDataPath,
    pathsToKeep: await sql.sqlRead('getAllBadgeImageFileLocalPaths'),
  });

  await deleteAllMegaphones({
    userDataPath,
    pathsToKeep: await sql.sqlRead('getAllMegaphoneImageLocalPaths'),
  });

  const allStickers = await getAllStickers(userDataPath);
  const orphanedStickers = await sql.sqlWrite(
    'removeKnownStickers',
    allStickers
  );
  await deleteAllStickers({
    userDataPath,
    stickers: orphanedStickers,
  });

  const allDraftAttachments = await getAllDraftAttachments(userDataPath);
  const orphanedDraftAttachments = await sql.sqlWrite(
    'removeKnownDraftAttachments',
    allDraftAttachments
  );
  await deleteAllDraftAttachments({
    userDataPath,
    attachments: orphanedDraftAttachments,
  });

  const orphanedAttachments = new Set(await getAllAttachments(userDataPath));
  log.info(
    'cleanupOrphanedAttachments: found ' +
      `${orphanedAttachments.size} attachments on disk`
  );

  const orphanedDownloads = new Set(await getAllDownloads(userDataPath));
  log.info(
    'cleanupOrphanedAttachments: found ' +
      `${orphanedDownloads.size} downloads on disk`
  );

  {
    const conversationAttachments: Array<string> = await sql.sqlRead(
      'getKnownConversationAttachments'
    );

    let missingConversationAttachments = 0;
    for (const known of conversationAttachments) {
      if (!orphanedAttachments.delete(known)) {
        missingConversationAttachments += 1;
      }
    }

    log.info(
      `cleanupOrphanedAttachments: Got ${conversationAttachments.length} conversation attachments,` +
        ` ${orphanedAttachments.size} remain`
    );

    if (missingConversationAttachments > 0) {
      log.warn(
        `cleanupOrphanedAttachments: ${missingConversationAttachments} conversation attachments were not found on disk`
      );
    }
  }

  {
    const downloads: Array<string> = await sql.sqlRead('getKnownDownloads');

    let missing = 0;
    for (const known of downloads) {
      if (!orphanedDownloads.delete(known)) {
        missing += 1;
      }
    }

    log.info(
      `cleanupOrphanedAttachments: found ${downloads.length} known downloads, ` +
        `${orphanedDownloads.size} remain`
    );

    if (missing > 0) {
      log.warn(
        `cleanupOrphanedAttachments: ${missing} downloads were not found on disk`
      );
    }
  }

  // This call is intentionally not awaited. We block the app while running
  // all fetches above to ensure that there are no in-flight attachments that
  // are saved to disk, but not put into any message or conversation model yet.
  const deletePromise = deleteOrphanedAttachments({
    orphanedAttachments,
    orphanedDownloads,
    sql,
    userDataPath,
  });

  if (_block) {
    await deletePromise;
  } else {
    trackDetachedWork(deletePromise);
  }
}

function deleteOrphanedAttachments({
  orphanedAttachments,
  orphanedDownloads,
  sql,
  userDataPath,
}: DeleteOrphanedAttachmentsOptionsType): Promise<void> {
  // This function *can* throw.
  async function runWithPossibleException(): Promise<void> {
    let cursor: MessageAttachmentsCursorType | undefined;
    let totalAttachmentsFound = 0;
    let totalMissing = 0;
    let totalDownloadsFound = 0;

    try {
      do {
        let attachments: ReadonlyArray<string>;
        let downloads: ReadonlyArray<string>;

        // oxlint-disable-next-line no-await-in-loop
        ({ attachments, downloads, cursor } = await sql.sqlRead(
          'getKnownMessageAttachments',
          cursor
        ));

        totalAttachmentsFound += attachments.length;
        totalDownloadsFound += downloads.length;

        for (const known of attachments) {
          if (!orphanedAttachments.delete(known)) {
            totalMissing += 1;
          }
        }

        for (const known of downloads) {
          orphanedDownloads.delete(known);
        }

        if (cursor === undefined) {
          break;
        }

        // Let other SQL calls come through. There are hundreds of thousands of
        // messages in the database and it might take time to go through them all.
        // oxlint-disable-next-line no-await-in-loop
        await sleep(INTERACTIVITY_DELAY);
      } while (cursor !== undefined && !cursor.done);
    } finally {
      if (cursor !== undefined) {
        await sql.sqlRead('finishGetKnownMessageAttachments', cursor);
      }
    }

    const protectedAttachments = await sql.sqlRead(
      'getAllProtectedAttachmentPaths'
    );
    for (const protectedAttachment of protectedAttachments) {
      orphanedAttachments.delete(protectedAttachment);
    }

    log.info(
      `cleanupOrphanedAttachments: ${totalAttachmentsFound} attachments and \
      ${totalDownloadsFound} downloads found on disk`
    );
    const attachmentsFolder = getAttachmentsPath(userDataPath);

    // It's possible that messages and attachments have been deleted since we first
    // checked the contents of the attachments folder, so for better accounting, we
    // check once more that they still exist.
    const orphanedCTimes: Array<number> = (
      await pMap(
        orphanedAttachments,
        async path => {
          // Ignore the orphaned file if it does not exist
          try {
            const stats = await stat(join(attachmentsFolder, path));
            return Math.floor(stats.ctimeMs);
          } catch (e) {
            // Ignore attachments that do not exist on disk
            if ('code' in e && e.code === 'ENOENT') {
              orphanedAttachments.delete(path);
              return;
            }
            log.error(
              "Unable to access orphaned file's stats",
              Errors.toLogFormat(e)
            );
            return;
          }
        },
        { concurrency: 20 }
      )
    ).filter(isNotNil);

    if (orphanedAttachments.size > 0) {
      log.error(
        `${orphanedAttachments.size} orphaned attachment(s) found, cTimes:`,
        orphanedCTimes
      );
    }

    if (totalMissing > 0) {
      log.warn(
        `cleanupOrphanedAttachments: ${totalMissing} message attachments were not found on disk`
      );
    }

    await deleteAllAttachments({
      userDataPath,
      attachments: Array.from(orphanedAttachments),
    });

    if (orphanedDownloads.size > 0) {
      log.error(`${orphanedDownloads.size} orphaned download(s) found`);
    }

    await deleteAllDownloads({
      userDataPath,
      downloads: Array.from(orphanedDownloads),
    });
  }

  async function runSafe() {
    const start = Date.now();
    try {
      await runWithPossibleException();
    } catch (error) {
      log.error('deleteOrphanedAttachments: error', Errors.toLogFormat(error));
    } finally {
      const duration = Date.now() - start;
      log.info(`deleteOrphanedAttachments: took ${duration}ms`);
    }
  }

  return runSafe();
}

type AttachmentHandler = (req: Request) => Promise<Response>;
const sessionReaders = new WeakMap<Session, AttachmentHandler>();
export function bindAttachmentProtocol(
  session: Session,
  owner: AccountStorage
): void {
  if (sessionReaders.has(session)) {
    throw new Error('Attachment protocol already bound for session');
  }
  const rangeFinder = createRangeFinder();
  const read: AttachmentHandler = req =>
    owner.run(({ configDir }, track, signal) =>
      handleAttachmentRequest(req, configDir, rangeFinder, { signal, track })
    );
  session.protocol.handle('attachment', read);
  sessionReaders.set(session, read);
}

export function getAttachmentReader(session: Session): AttachmentHandler {
  const read = sessionReaders.get(session);
  strictAssert(read, 'Attachment protocol unavailable for session');
  return read;
}

export function initialize({
  storageIpc,
}: {
  storageIpc: AccountStorageIpc;
}): void {
  if (initialized) {
    throw new Error('initialize: Already initialized!');
  }
  initialized = true;

  ipcMain.handle(
    ERASE_TEMP_KEY,
    storageIpc.handle(accountStorage =>
      accountStorage.erase(({ configDir: root }) =>
        rmSync(getTempPath(root), { recursive: true, force: true })
      )
    )
  );
  ipcMain.handle(
    ERASE_ATTACHMENTS_KEY,
    storageIpc.handle(accountStorage =>
      accountStorage.erase(({ configDir: root }) =>
        rmSync(getAttachmentsPath(root), { recursive: true, force: true })
      )
    )
  );
  ipcMain.handle(
    ERASE_STICKERS_KEY,
    storageIpc.handle(accountStorage =>
      accountStorage.erase(({ configDir: root }) =>
        rmSync(getStickersPath(root), { recursive: true, force: true })
      )
    )
  );
  ipcMain.handle(
    ERASE_DRAFTS_KEY,
    storageIpc.handle(accountStorage =>
      accountStorage.erase(({ configDir: root }) =>
        rmSync(getDraftPath(root), { recursive: true, force: true })
      )
    )
  );
  ipcMain.handle(
    ERASE_DOWNLOADS_KEY,
    storageIpc.handle(accountStorage =>
      accountStorage.erase(({ configDir: root }) =>
        rmSync(getDownloadsPath(root), { recursive: true, force: true })
      )
    )
  );

  ipcMain.handle(
    CLEANUP_ORPHANED_ATTACHMENTS_KEY,
    storageIpc.handle((accountStorage, { _block }: { _block: boolean }) =>
      accountStorage.run(
        async ({ sql, configDir: root }, trackDetachedWork) => {
          const start = Date.now();
          await cleanupOrphanedAttachments({
            sql,
            userDataPath: root,
            _block,
            trackDetachedWork,
          });
          const duration = Date.now() - start;
          log.info(`cleanupOrphanedAttachments: took ${duration}ms`);
        }
      )
    )
  );

  ipcMain.handle(
    CLEANUP_DOWNLOADS_KEY,
    storageIpc.handle(accountStorage =>
      accountStorage.run(async ({ configDir: root }) => {
        const start = Date.now();
        await deleteStaleDownloads(root);
        const duration = Date.now() - start;
        log.info(`cleanupDownloads: took ${duration}ms`);
      })
    )
  );

  ipcMain.handle(
    'copyAttachment',
    storageIpc.handle(
      (
        accountStorage,
        {
          path,
          from,
          to,
        }: {
          path: string;
          from: 'attachment' | 'draft';
          to: 'temporary' | 'attachment';
        }
      ) =>
        accountStorage.run(async ({ configDir: root }) => {
          let sourceDir: string;
          let targetDir: string;
          if (from === 'attachment') {
            strictAssert(
              to === 'temporary',
              `Unsupported target: ${to} for source: ${from}`
            );
            sourceDir = getAttachmentsPath(root);
            targetDir = getTempPath(root);
          } else if (from === 'draft') {
            strictAssert(
              to === 'attachment',
              `Unsupported target: ${to} for source: ${from}`
            );
            sourceDir = getDraftPath(root);
            targetDir = getAttachmentsPath(root);
          } else {
            throw missingCaseError(from);
          }

          const sourcePath = join(sourceDir, path);
          if (!isPathInside(sourcePath, sourceDir)) {
            throw new Error(
              "'sourcePath' must be relative to the user config directory"
            );
          }
          const name = createName();
          const relativePath = getRelativePath(name);
          const absolutePath = join(targetDir, relativePath);
          const normalized = normalize(absolutePath);
          if (!isPathInside(normalized, targetDir)) {
            throw new Error('Invalid relative path');
          }

          await mkdir(dirname(normalized), {
            recursive: true,
          });
          await clonefile(sourcePath, normalized);

          return relativePath;
        })
    )
  );
}

async function handleAttachmentRequest(
  req: Request,
  configDir: string,
  rangeFinder: RangeFinder<RangeFinderContextType>,
  lifetime: MediaLifetime
): Promise<Response> {
  const url = new URL(req.url);
  if (url.host !== 'v1' && url.host !== 'v2') {
    return new Response('Unknown host', { status: 404 });
  }

  // Disposition
  let disposition: z.infer<typeof dispositionSchema> = 'attachment';
  const dispositionParam = url.searchParams.get('disposition');
  if (dispositionParam != null) {
    disposition = parseLoose(dispositionSchema, dispositionParam);
  }

  // Transform
  let transformType: z.infer<typeof transformSchema> = 'none';
  const transformParam = url.searchParams.get('transform');
  if (transformParam != null) {
    transformType = parseLoose(transformSchema, transformParam);
  }

  let parentDir: string;
  let isPlaintext = false;
  switch (disposition) {
    case 'attachment':
      parentDir = getAttachmentsPath(configDir);
      break;
    case 'download':
      parentDir = getDownloadsPath(configDir);
      break;
    case 'temporary':
      parentDir = getTempPath(configDir);
      break;
    case 'draft':
      parentDir = getDraftPath(configDir);
      break;
    case 'sticker':
      parentDir = getStickersPath(configDir);
      break;
    case 'avatarData':
      parentDir = getAvatarsPath(configDir);
      break;
    case 'plaintextTemporary':
      isPlaintext = true;
      parentDir = getTempPath(configDir);
      break;
    case 'plaintextBadges':
      isPlaintext = true;
      parentDir = getBadgesPath(configDir);
      break;
    case 'plaintextMegaphones':
      isPlaintext = true;
      parentDir = getMegaphonesPath(configDir);
      break;
    default:
      throw missingCaseError(disposition);
  }

  // Get attachment size to trim the padding or compute incremental mac on
  // upload.
  const sizeParam = url.searchParams.get('size');
  let maybeSize: number | undefined;
  if (sizeParam != null) {
    const intValue = safeParseInteger(sizeParam);
    if (intValue != null) {
      maybeSize = intValue;
    }
  }

  if (req.method === 'PUT') {
    return handlePutRequest({
      request: req,
      size: maybeSize,
      isPlaintext,
      parentDir,
    });
  }

  // Remove first slash
  const path = normalize(
    join(parentDir, ...url.pathname.slice(1).split(/\//g))
  );
  if (!isPathInside(path, parentDir)) {
    return new Response('Access denied', { status: 401 });
  }

  // Easy case - just check for file existence
  if (req.method === 'HEAD' && transformType === 'none') {
    const fileExists = await pathExists(path);
    return new Response(null, { status: fileExists ? 200 : 404 });
  }

  if (req.method === 'DELETE') {
    try {
      await unlink(path);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
    return new Response(null, { status: 204 });
  }

  // Some attachments have weak references (e.g. old copied quotes) and we
  // don't want to treat those attachments missing as an error
  const weakReferenceParam = url.searchParams.get('weakReference');
  if (weakReferenceParam != null) {
    strictAssert(
      disposition === 'attachment',
      'Only attachments can have weak references'
    );
    const fileExists = await pathExists(path);
    if (!fileExists) {
      return new Response('Weakly referenced attachment does not exist', {
        status: 404,
      });
    }
  }

  let transform: Duplex;
  switch (transformType) {
    case 'none':
      transform = new PassThrough();
      break;
    case 'apngThumbnail':
      transform = new APNGThumbnailStream();
      break;
    default:
      throw missingCaseError(transformType);
  }

  let context: RangeFinderContextType;

  // Plaintext attachments
  if (url.host === 'v1' || isPlaintext) {
    context = {
      lifetime,
      type: 'plaintext',
      path,
      transform,
    };
  } else {
    // Encrypted attachments

    // Get AES+MAC key
    const keysBase64 = url.searchParams.get('key');
    if (keysBase64 == null) {
      return new Response('Missing key', { status: 400 });
    }

    // Size is required for trimming padding
    if (maybeSize == null) {
      return new Response('Missing size', { status: 400 });
    }

    if (disposition !== 'download') {
      context = {
        lifetime,
        type: 'ciphertext',
        keysBase64,
        path,
        size: maybeSize,
        transform,
      };
    } else {
      // When trying to view in-progress downloads, we need more information
      // to validate the file before returning data.

      const digestBase64 = url.searchParams.get('digest') ?? undefined;
      const plaintextHashHex =
        url.searchParams.get('plaintextHash') ?? undefined;

      let integrityCheck: IntegrityCheckType;

      if (isValidPlaintextHash(plaintextHashHex)) {
        integrityCheck = {
          type: 'plaintext',
          plaintextHash: Bytes.fromHex(plaintextHashHex),
        };
      } else if (isValidDigest(digestBase64)) {
        integrityCheck = {
          type: 'encrypted',
          digest: Bytes.fromBase64(digestBase64),
        };
      } else {
        return new Response('Missing/invalid plaintextHash or digest', {
          status: 400,
        });
      }

      const incrementalMacBase64 = url.searchParams.get('incrementalMac');
      if (incrementalMacBase64 == null) {
        return new Response('Missing incrementalMac', { status: 400 });
      }

      const chunkSizeString = url.searchParams.get('chunkSize');
      const chunkSize = chunkSizeString
        ? parseInt(chunkSizeString, 10)
        : undefined;
      if (!isNumber(chunkSize)) {
        return new Response('Missing chunkSize', { status: 400 });
      }

      context = {
        lifetime,
        type: 'incremental',
        chunkSize,
        integrityCheck,
        incrementalMac: Bytes.fromBase64(incrementalMacBase64),
        keysBase64,
        path,
        size: maybeSize,
        transform,
      };
    }
  }

  lifetime.signal.throwIfAborted();
  req.signal.throwIfAborted();

  if (req.method === 'HEAD') {
    strictAssert(transformType !== 'none', 'none should be handled above');
    const fileExists = await pathExists(path);
    if (!fileExists) {
      return new Response(null, { status: 404 });
    }

    // Read the file fully to get the metadata
    const plaintext = rangeFinder.get(0, context);
    const signal = AbortSignal.any([req.signal, lifetime.signal]);
    lifetime.track(finished(plaintext, { cleanup: true }));
    addAbortSignal(signal, plaintext);
    plaintext.resume();
    await once(plaintext, 'end', { signal });

    let headers: Record<string, string>;
    if (transform instanceof APNGThumbnailStream) {
      headers = { 'x-apng-duration': String(transform.duration) };
    } else {
      headers = {};
    }

    return new Response(null, { status: 200, headers });
  }
  try {
    return handleRangeRequest({
      rangeFinder,
      request: req,
      disposition,
      isPlaintext,
      size: maybeSize,
      context,
    });
  } catch (error) {
    log.error('handleAttachmentRequest: error', Errors.toLogFormat(error));
    throw error;
  }
}

type HandleRangeRequestOptionsType = Readonly<{
  rangeFinder: RangeFinder<RangeFinderContextType>;
  request: Request;
  disposition: z.infer<typeof dispositionSchema>;
  isPlaintext: boolean;
  size: number | undefined;
  context: RangeFinderContextType;
}>;

function handleRangeRequest({
  rangeFinder,
  request,
  disposition,
  isPlaintext,
  size,
  context,
}: HandleRangeRequestOptionsType): Response {
  const url = new URL(request.url);

  // Get content-type
  const contentTypeParam = url.searchParams.get('contentType');
  let contentType = MIMETypeToString(APPLICATION_OCTET_STREAM);
  if (contentTypeParam) {
    const mime = stringToMIMEType(contentTypeParam);
    if (
      isImageTypeSupported(mime) ||
      isVideoTypePlayable(mime) ||
      (disposition === 'plaintextBadges' && mime === IMAGE_SVG)
    ) {
      contentType = MIMETypeToString(mime);
    }
  }

  const headers: HeadersInit = {
    'cache-control': 'no-cache, no-store',
    'content-type': contentType,
  };

  if (size != null) {
    headers['content-length'] = size.toString();
  }

  const createResponse = (start: number, status: number): Response => {
    const stream = rangeFinder.get(start, context);
    const signal = AbortSignal.any([request.signal, context.lifetime.signal]);
    context.lifetime.track(finished(stream, { cleanup: true }));
    const response = new Response(Readable.toWeb(stream) as BodyInit, {
      status,
      headers,
    });
    addAbortSignal(signal, stream);
    return response;
  };

  const range = request.headers.get('range');
  if (range == null || isPlaintext) {
    return createResponse(0, 200);
  }

  // Chromium only sends open-ended ranges: "start-"
  const match = range.match(/^bytes=(\d+)-$/);
  if (match == null || match[1] == null) {
    log.error(`invalid range header: ${range}`);
    return createResponse(0, 200);
  }
  const startParam = safeParseInteger(match[1]);
  if (startParam == null) {
    log.error(`invalid range header: ${range}`);
    return createResponse(0, 200);
  }

  const start = Math.min(startParam, size || Infinity);

  headers['content-range'] = `bytes ${start}-/${size ?? '*'}`;

  if (size !== undefined) {
    headers['content-length'] = (size - start).toString();
  }

  return createResponse(start, 206);
}

type HandlePutRequestOptionsType = Readonly<{
  request: Request;
  size: number | undefined;
  parentDir: string;
  isPlaintext: boolean;
}>;

async function handlePutRequest({
  request,
  size,
  parentDir,
  isPlaintext,
}: HandlePutRequestOptionsType): Promise<Response> {
  if (request.body == null) {
    return new Response('Missing body', { status: 400 });
  }

  const url = new URL(request.url);

  if (isPlaintext) {
    const name = createName();
    const path = getRelativePath(name);
    const absolutePath = join(parentDir, path);

    strictAssert(
      isPathInside(absolutePath, parentDir),
      'Must create an attachment in parent dir'
    );

    await mkdir(dirname(absolutePath), {
      recursive: true,
    });

    try {
      await pipeline(
        Readable.from(request.body),
        createWriteStream(absolutePath)
      );
    } catch (error) {
      try {
        await unlink(absolutePath);
      } catch {
        // Ignore
      }
      throw error;
    }

    return Response.json(
      {
        path,
      },
      {
        status: 201,
      }
    );
  }

  // Get content-type
  const needIncrementalMac = Boolean(
    url.searchParams.get('needIncrementalMac')
  );

  const rawKeys = url.searchParams.get('keys');
  const keys = rawKeys == null ? generateKeys() : Bytes.fromBase64(rawKeys);

  const result = await encryptAttachmentV2ToDisk({
    getAbsoluteAttachmentPath: relative => {
      const absolutePath = join(parentDir, relative);
      strictAssert(
        isPathInside(absolutePath, parentDir),
        'Must create an attachment in parent dir'
      );
      return absolutePath;
    },
    keys,
    needIncrementalMac,
    plaintext: {
      stream: Readable.from(request.body),
      size,
    },
  });

  return Response.json(
    {
      keys: Bytes.toBase64(keys),
      path: result.path,
      chunkSize: result.chunkSize,
      digest: Bytes.toBase64(result.digest),
      incrementalMac:
        result.incrementalMac == null
          ? undefined
          : Bytes.toBase64(result.incrementalMac),
      iv: Bytes.toBase64(result.iv),
      plaintextHash: result.plaintextHash,
      ciphertextSize: result.ciphertextSize,
    },
    {
      status: 201,
    }
  );
}
