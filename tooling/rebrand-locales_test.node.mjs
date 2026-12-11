// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.
// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import { rebrandText } from './rebrand-locales.node.mjs';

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
