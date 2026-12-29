// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { mergeCollieLocaleShards } from '../../../app/collie/localeShards.node.ts';
import type { LocaleMessagesType } from '../../types/I18N.std.ts';
import { setupI18n } from '../../util/setupI18nMain.std.ts';
import { shouldNeverBeCalled } from '../../util/shouldNeverBeCalled.std.ts';

const ROOT_DIR = join(__dirname, '..', '..', '..');
const PATH = join(ROOT_DIR, '_locales', 'en', 'messages.json');

export const enMessages = mergeCollieLocaleShards(
  ROOT_DIR,
  'en',
  JSON.parse(readFileSync(PATH, 'utf8')) as LocaleMessagesType
);

export default setupI18n('en', enMessages, {
  renderEmojify: shouldNeverBeCalled,
  getLocaleDirection: shouldNeverBeCalled,
  getHourCyclePreference: shouldNeverBeCalled,
});
