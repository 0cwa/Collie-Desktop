// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { EMPTY_DATA_MESSAGE } from '@signalapp/mock-server';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';

import { Bootstrap, type App } from '../bootstrap.node.ts';
import {
  clickOnConversation,
  getMessageInTimelineByTimestamp,
} from '../helpers.node.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { MINUTE } from '../../util/durations/index.std.ts';

const BODY = 'Buenos días.';
const RESULT = 'Good morning.';

async function openMessageMenu(page: Page, timestamp: number): Promise<void> {
  await getMessageInTimelineByTimestamp(page, timestamp)
    .getByRole('button', { name: 'More actions', exact: true })
    .click();
  await expect(page.getByRole('menu')).toBeVisible();
}

async function toggleConsent(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'More Info', exact: true }).click();
  await page
    .getByRole('menuitemcheckbox', {
      name: 'Translate Spanish messages',
      exact: true,
    })
    .click();
}

describe('local message translation', function (this: Mocha.Suite) {
  this.timeout(2 * MINUTE);

  it('uses the verified worker only with chat consent and excludes disappearing text', async function (this: Mocha.Context) {
    const models = process.env.COLLIE_TRANSLATION_TEST_MODELS;
    if (!process.env.COLLIE_TRANSLATION_TEST_BUNDLE || !models) {
      this.skip();
      return;
    }

    const bootstrap = new Bootstrap({ contactCount: 1 });
    let app: App | undefined;
    try {
      await bootstrap.init();
      const profile = dirname(bootstrap.ephemeralConfigPath);
      const modelDir = join(profile, 'translation-models', 'es-en');
      await mkdir(modelDir, { recursive: true });
      await Promise.all(
        [
          'model.esen.intgemm.alphas.bin',
          'vocab.esen.spm',
          'lex.50.50.esen.s2t.bin',
        ].map(file => copyFile(join(models, file), join(modelDir, file)))
      );

      app = await bootstrap.link();
      const page = await app.getWindow();
      await page.bringToFront();
      const [friend] = bootstrap.contacts;
      strictAssert(friend, 'Expected one synthetic contact');
      const timestamp = bootstrap.getTimestamp();
      await friend.sendText(bootstrap.desktop, BODY, { timestamp });
      await clickOnConversation(page, friend);

      const row = getMessageInTimelineByTimestamp(page, timestamp);
      const translate = page.getByRole('menuitem', {
        name: 'Translate to English',
        exact: true,
      });
      await expect(row.getByText(BODY, { exact: true })).toBeVisible();
      await openMessageMenu(page, timestamp);
      await expect(translate).toHaveCount(0);
      await page.keyboard.press('Escape');

      await toggleConsent(page);
      await expect(
        page.getByTestId('local-translation-active-banner')
      ).toBeVisible();
      await openMessageMenu(page, timestamp);
      await translate.click();
      await expect(row.getByText(RESULT, { exact: true })).toBeVisible();
      await expect(
        row.getByRole('button', { name: 'Hide translation', exact: true })
      ).toBeVisible();
      await expect(row.getByText(BODY, { exact: true })).toBeVisible();

      const secondTimestamp = bootstrap.getTimestamp();
      await friend.sendText(bootstrap.desktop, 'Synthetic new message.', {
        timestamp: secondTimestamp,
      });
      await expect(
        getMessageInTimelineByTimestamp(page, secondTimestamp)
      ).toBeVisible();
      await expect(row.getByText(RESULT, { exact: true })).toBeVisible();

      await app.executeInPreload(`(() => {
        Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false });
        window.dispatchEvent(new Event('blur'));
      })()`);
      await expect(row.getByText(RESULT, { exact: true })).toHaveCount(0);
      await app.executeInPreload(`(() => {
        Reflect.deleteProperty(document, 'hasFocus');
        window.dispatchEvent(new Event('focus'));
      })()`);
      await openMessageMenu(page, timestamp);
      await translate.click();
      await expect(row.getByText(RESULT, { exact: true })).toBeVisible();

      await app.executeInPreload('window.IPC.setMessageAgeLimitDays(1)');
      await expect(row.getByText(RESULT, { exact: true })).toHaveCount(0);
      await expect(row.getByText(BODY, { exact: true })).toBeVisible();
      await app.executeInPreload(
        'window.IPC.setMessageAgeLimitDays(undefined)'
      );
      await openMessageMenu(page, timestamp);
      await translate.click();
      await expect(row.getByText(RESULT, { exact: true })).toBeVisible();

      await toggleConsent(page);
      await expect(row.getByText(RESULT, { exact: true })).toHaveCount(0);

      await toggleConsent(page);
      await openMessageMenu(page, timestamp);
      await translate.click();
      await expect(row.getByText(RESULT, { exact: true })).toBeVisible();
      const editedAt = bootstrap.getTimestamp();
      const editedBody = 'Buenos días, equipo.';
      await friend.sendRaw(
        bootstrap.desktop,
        {
          content: {
            editMessage: {
              targetSentTimestamp: BigInt(timestamp),
              dataMessage: {
                ...EMPTY_DATA_MESSAGE,
                body: editedBody,
                timestamp: BigInt(editedAt),
              },
            },
          },
          pniSignatureMessage: null,
          senderKeyDistributionMessage: null,
        },
        { timestamp: editedAt }
      );
      await expect(page.getByText(editedBody, { exact: true })).toBeVisible();
      await expect(page.getByText(RESULT, { exact: true })).toHaveCount(0);

      const disappearingAt = bootstrap.getTimestamp();
      await friend.sendRaw(
        bootstrap.desktop,
        {
          content: {
            dataMessage: {
              ...EMPTY_DATA_MESSAGE,
              body: BODY,
              timestamp: BigInt(disappearingAt),
              expireTimer: 60,
            },
          },
          pniSignatureMessage: null,
          senderKeyDistributionMessage: null,
        },
        { timestamp: disappearingAt }
      );
      await openMessageMenu(page, disappearingAt);
      await expect(translate).toHaveCount(0);
    } finally {
      await bootstrap.maybeSaveLogs(this.currentTest, app);
      await app?.close();
      await bootstrap.teardown();
    }
  });
});
