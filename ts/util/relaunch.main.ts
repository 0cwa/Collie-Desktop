// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { app } from 'electron';
import type { RelaunchOptions } from 'electron';

import OS from './os/osMain.node.ts';

// Collie locked itself: its new window must not take the keyboard from the app
// that is in use.
export const STARTED_LOCKED_FLAG = '--started-locked';

// app.relaunch() doesn't work in AppImage, so this is a workaround
export function appRelaunch({
  startedLocked = false,
}: Readonly<{ startedLocked?: boolean }> = {}): void {
  const argv = process.argv.filter(arg => arg !== STARTED_LOCKED_FLAG);
  if (startedLocked) {
    argv.push(STARTED_LOCKED_FLAG);
  }

  if (!OS.isAppImage()) {
    app.relaunch({ args: argv.slice(1) });
    return;
  }

  const options: RelaunchOptions = {
    args: ['--appimage-extract-and-run', ...argv],
    execPath: process.env.APPIMAGE,
  };
  app.relaunch(options);
}
