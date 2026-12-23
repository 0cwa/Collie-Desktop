// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import fs from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as sinon from 'sinon';

// Makes files in `directory` reachable only through `flatpak-spawn`, which runs
// the command here without its own options.
export async function stubNewSandbox(
  sandbox: sinon.SinonSandbox,
  directory: string
): Promise<() => void> {
  const { PATH: originalPath, container } = process.env;
  const bin = path.join(directory, 'bin');
  await mkdir(bin);
  await writeFile(
    path.join(bin, 'flatpak-spawn'),
    '#!/bin/sh\nwhile case "$1" in --*) ;; *) false ;; esac; do shift; done\nexec "$@"\n',
    { mode: 0o700 }
  );
  process.env.PATH = `${bin}:${originalPath}`;
  process.env.container = 'flatpak';
  sandbox
    .stub(fs.promises, 'lstat')
    .callThrough()
    .withArgs(sinon.match(directory))
    .rejects(Object.assign(new Error('ENOTCONN'), { code: 'ENOTCONN' }));
  return () => {
    process.env.PATH = originalPath;
    if (container == null) {
      delete process.env.container;
    } else {
      process.env.container = container;
    }
  };
}
