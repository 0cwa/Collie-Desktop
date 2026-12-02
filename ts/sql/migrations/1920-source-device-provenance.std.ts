// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { WritableDB } from '../Interface.std.ts';

export default function updateToSchemaVersion1920(db: WritableDB): void {
  db.exec('ALTER TABLE unprocessed ADD COLUMN sourceDeviceProvenance INTEGER');
}
