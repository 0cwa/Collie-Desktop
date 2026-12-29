// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.
// @ts-check
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  rebrandLocaleMessageEntry,
  rebrandLocaleMessages,
  rebrandRepositoryLocales,
  rebrandText,
} from './rebrand-locales.node.mjs';

void test('rebrandText replaces Signal with Collie while preserving ICU tags and protocol domains', () => {
  assert.equal(rebrandText('Welcome to Signal'), 'Welcome to Collie');
  assert.equal(rebrandText('About Signal Desktop'), 'About Collie Desktop');
  assert.equal(
    rebrandText(
      'On your other device, visit <linkToSignal>signal.org/download</linkToSignal> to install Signal'
    ),
    'On your other device, visit <linkToSignal>collie.im</linkToSignal> to install Collie'
  );
  assert.equal(
    rebrandText('Copy signal.group link to clipboard'),
    'Copy signal.group link to clipboard'
  );
  assert.equal(
    rebrandText(
      'Make sure your phone has a cellular signal to receive your SMS or call'
    ),
    'Make sure your phone has a cellular signal to receive your SMS or call'
  );
  assert.equal(
    rebrandText('Our open source Signal Protocol keeps chats private.'),
    'Our open source Signal Protocol keeps chats private.'
  );
});

void test('rebrandText handles non-Latin transliterations and English overrides', () => {
  assert.equal(rebrandText('مرحبًا بك في سيجنال'), 'مرحبًا بك في Collie');
  assert.equal(rebrandText('به سیگنال خوش‌آمدید'), 'به Collie خوش‌آمدید');
  assert.equal(rebrandText('சிக்னல்'), 'Collie');
  assert.equal(
    rebrandText('Signal is a 501c3 nonprofit', {
      key: 'icu:signalNonProfit',
      locale: 'en',
    }),
    'Collie is free and open-source software'
  );
  assert.equal(
    rebrandText(
      'Please switch or try to run signal with --password-store="{previousBackendFlag}"',
      {
        key: 'icu:databaseError__safeStorageBackendChangeWithPreviousFlag',
        locale: 'en',
      }
    ),
    'Please switch or try to run collie-desktop with --password-store="{previousBackendFlag}"'
  );
});

void test('rebrandLocaleMessageEntry and rebrandLocaleMessages do not mutate inputs', () => {
  const entry = {
    messageformat: 'Welcome to Signal',
    description: 'Welcome copy',
  };
  const updated = rebrandLocaleMessageEntry(entry, {
    key: 'icu:welcome',
    locale: 'en',
  });
  assert.equal(updated.messageformat, 'Welcome to Collie');
  assert.equal(updated.description, 'Welcome copy');
  assert.equal(entry.messageformat, 'Welcome to Signal');

  const base = {
    'icu:welcome': entry,
    'icu:unchanged': { messageformat: 'Hello' },
  };
  const rebranded = rebrandLocaleMessages(base, 'en');
  assert.equal(rebranded['icu:welcome'].messageformat, 'Welcome to Collie');
  assert.strictEqual(rebranded['icu:unchanged'], base['icu:unchanged']);
});

void test('rebrandRepositoryLocales leaves _locales/*/messages.json untouched while rebranding static metadata', () => {
  const root = mkdtempSync(join(tmpdir(), 'collie-rebrand-repo-'));
  try {
    mkdirSync(join(root, '_locales', 'en'), { recursive: true });
    mkdirSync(join(root, 'build', 'policy-templates'), { recursive: true });
    const messagesPath = join(root, '_locales', 'en', 'messages.json');
    const rawMessages =
      '{\n  "icu:welcome": {\n    "messageformat": "Welcome to Signal"\n  }\n}\n';
    writeFileSync(messagesPath, rawMessages, 'utf8');

    const masTitlePath = join(root, '_locales', 'en', 'mas-title.txt');
    writeFileSync(masTitlePath, 'Signal Messenger\n', 'utf8');

    const policyPath = join(
      root,
      'build',
      'policy-templates',
      'org.signalapp.test.policy'
    );
    writeFileSync(
      policyPath,
      '<policyconfig><vendor>Signal Desktop</vendor></policyconfig>\n',
      'utf8'
    );

    const { updatedFiles } = rebrandRepositoryLocales(root);
    assert.equal(updatedFiles, 2);
    assert.equal(readFileSync(messagesPath, 'utf8'), rawMessages);
    assert.equal(readFileSync(masTitlePath, 'utf8'), 'Collie Messenger\n');
    assert.equal(
      readFileSync(policyPath, 'utf8'),
      '<policyconfig><vendor>Collie Desktop</vendor></policyconfig>\n'
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
