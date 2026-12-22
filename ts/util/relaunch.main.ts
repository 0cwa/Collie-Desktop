// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { app } from 'electron';
import type { RelaunchOptions } from 'electron';

import { parseSignalRoute } from './signalRoutes.std.ts';
import OS from './os/osMain.node.ts';

// Collie locked itself: its new window must not take the keyboard from the app
// that is in use.
export const STARTED_LOCKED_FLAG = '--started-locked';

// app.relaunch() doesn't work in AppImage, so this is a workaround
export function appRelaunch({
  startedLocked = false,
}: Readonly<{ startedLocked?: boolean }> = {}): void {
  // A link that started this instance has been handled already.
  const args = process.argv
    .slice(1)
    .filter(
      arg => arg !== STARTED_LOCKED_FLAG && parseSignalRoute(arg) == null
    );
  if (startedLocked) {
    args.unshift(STARTED_LOCKED_FLAG);
  }

  if (!OS.isAppImage()) {
    app.relaunch({ args });
    return;
  }

  const options: RelaunchOptions = {
    args: ['--appimage-extract-and-run', ...args],
    execPath: process.env.APPIMAGE,
  };
  app.relaunch(options);
}
