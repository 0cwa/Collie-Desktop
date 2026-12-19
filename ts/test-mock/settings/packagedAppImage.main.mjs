// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { app } from 'electron';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';

const require = createRequire(import.meta.url);

// Load the normal mock configuration and uncompressed development resources.
// The updater, menu and renderer config read package state after this point.
app.setAppPath(join(import.meta.dirname, '../../..'));
process.env.APPIMAGE = join(app.getPath('temp'), 'mock-updater.AppImage');
require('../../../ci.js');
Object.defineProperty(app, 'isPackaged', { value: true });
