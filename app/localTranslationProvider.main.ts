// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { createHash } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { app } from 'electron';

import { isMockEnvironment } from '../ts/environment.std.ts';
import type { LocalTranslationFiles } from './localTranslationWorker.node.ts';
import { readLocalTranslationFile } from './localTranslationWorker.node.ts';

const RELEASE_BUNDLE = 'local-translation';
const MAX_WORKER_BYTES = 64 * 1024 * 1024;
const MAX_APPROVAL_BYTES = 1024;
const MAX_FILTER_BYTES = 4096;
const SHA256 = /^[\da-f]{64}$/;

const SYSTEM_LIBRARY_NAMES = [
  'libc.so.6',
  'libgcc_s.so.1',
  'libm.so.6',
  'libstdc++.so.6',
] as const;

async function isRootControlledPath(path: string): Promise<boolean> {
  const target = await lstat(path);
  // oxlint-disable-next-line no-bitwise -- Reject privilege bits and write access for other users.
  if (!target.isFile() || target.uid !== 0 || (target.mode & 0o6022) !== 0) {
    return false;
  }

  for (
    let directory = dirname(path);
    directory !== sep;
    directory = dirname(directory)
  ) {
    // oxlint-disable-next-line no-await-in-loop -- Stop at the first untrusted ancestor.
    const entry = await lstat(directory);
    // oxlint-disable-next-line no-bitwise -- Reject group-writable and world-writable ancestors.
    if (!entry.isDirectory() || entry.uid !== 0 || (entry.mode & 0o022) !== 0) {
      return false;
    }
  }
  return true;
}

function readExpectedDigest(
  approval: unknown,
  key: string
): string | undefined {
  if (typeof approval !== 'object' || approval == null || !(key in approval)) {
    return undefined;
  }

  const value = (approval as Record<string, unknown>)[key];
  return typeof value === 'string' && SHA256.test(value) ? value : undefined;
}

function hasDigest(
  file: Buffer<ArrayBuffer> | undefined,
  digest: string
): file is Buffer<ArrayBuffer> {
  return (
    file != null && createHash('sha256').update(file).digest('hex') === digest
  );
}

export async function getInstalledLocalTranslationFiles(): Promise<
  (LocalTranslationFiles & Readonly<{ syntheticOnly: boolean }>) | undefined
> {
  const testBundle =
    !app.isPackaged && isMockEnvironment()
      ? process.env.COLLIE_TRANSLATION_TEST_BUNDLE
      : undefined;
  if (
    process.platform !== 'linux' ||
    process.arch !== 'x64' ||
    process.getuid?.() === 0 ||
    (!app.isPackaged && !testBundle)
  ) {
    return undefined;
  }

  const directory = resolve(
    testBundle ?? join(process.resourcesPath, RELEASE_BUNDLE)
  );
  const executable = join(directory, 'translation-worker');
  const filterPath = join(directory, 'worker.bpf');
  const approvalPath = join(directory, 'approval.json');
  const libraryPaths = [
    '/lib64/ld-linux-x86-64.so.2',
    ...SYSTEM_LIBRARY_NAMES.map(name =>
      join('/usr/lib/x86_64-linux-gnu', name)
    ),
  ];
  try {
    // Only a root-controlled installation can supply executable material.
    const resourceFiles = [
      executable,
      filterPath,
      approvalPath,
      '/usr/bin/bwrap',
    ];
    const controlled = await Promise.all(
      resourceFiles.map(isRootControlledPath)
    );
    if (controlled.includes(false)) {
      return undefined;
    }
    const libraries = await Promise.all(
      libraryPaths.map(async libraryPath => {
        // Bind the checked canonical file under the name needed by the loader.
        const path = await realpath(libraryPath);
        if (!(await isRootControlledPath(path))) {
          throw new Error('Unapproved library');
        }
        return { path, name: basename(libraryPath) };
      })
    );

    const approvalFile = await readLocalTranslationFile(
      approvalPath,
      MAX_APPROVAL_BYTES
    );
    const approval: unknown =
      approvalFile && JSON.parse(approvalFile.toString('utf8'));
    const workerDigest = readExpectedDigest(approval, 'workerSha256');
    const filterDigest = readExpectedDigest(approval, 'filterSha256');
    if (!workerDigest || !filterDigest) {
      return undefined;
    }
    const worker = await readLocalTranslationFile(executable, MAX_WORKER_BYTES);
    const filter = await readLocalTranslationFile(filterPath, MAX_FILTER_BYTES);
    if (!hasDigest(worker, workerDigest) || !hasDigest(filter, filterDigest)) {
      return undefined;
    }
    return {
      executable,
      libraries,
      modelDirectory: join(
        app.getPath('userData'),
        'translation-models',
        'es-en'
      ),
      seccompFilter: filter,
      syntheticOnly: testBundle != null,
    };
  } catch {
    // Translation is unavailable when any installed component is missing or
    // invalid. Do not retry with a different executable or a network service.
    return undefined;
  }
}
