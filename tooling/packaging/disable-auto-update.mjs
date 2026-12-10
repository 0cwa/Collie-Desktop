// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const configPath = join(
  import.meta.dirname,
  '../../config/local-production.json'
);
const config = JSON.parse(readFileSync(configPath, 'utf8'));
config.updatesEnabled = false;
writeFileSync(configPath, `${JSON.stringify(config)}\n`, 'utf8');
console.log(`Disabled auto-updates in ${configPath}`);
