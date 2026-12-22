// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { expect } from 'playwright/test';

import { strictAssert } from '../../util/assert.std.ts';
import * as durations from '../../util/durations/index.std.ts';
import type { App, Bootstrap } from '../storage/fixtures.node.ts';
import { initStorage } from '../storage/fixtures.node.ts';

describe('groups/hubs sidebar width', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE);

  let bootstrap: Bootstrap;
  let app: App;

  beforeEach(async () => {
    ({ bootstrap, app } = await initStorage());
  });

  afterEach(async function (this: Mocha.Context) {
    if (!bootstrap) {
      return;
    }
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app.close();
    await bootstrap.teardown();
  });

  it('expands the chat list after leaving Group Hubs with a narrow sidebar', async () => {
    const page = await app.getWindow();
    await page.setViewportSize({ width: 1200, height: 800 });
    const leftPane = page.locator('#LeftPane');
    const row = leftPane
      .locator('.module-conversation-list__item--contact-or-conversation')
      .first();
    const search = leftPane.locator('.NavSidebarSearchHeader');

    async function dragSidebar(deltaX: number): Promise<void> {
      const handle = await leftPane.getByRole('separator').boundingBox();
      strictAssert(handle, 'Expected the sidebar drag handle');
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + deltaX, y, { steps: 10 });
      await page.mouse.up();
    }

    async function getRowWidth(): Promise<number> {
      return (await row.boundingBox())?.width ?? NaN;
    }

    await row.waitFor();
    await dragSidebar(-250);
    await expect(search).toBeHidden();
    await expect.poll(getRowWidth).toBeLessThan(100);

    await leftPane.getByRole('button', { name: 'More Actions' }).click();
    await page.getByRole('menuitem', { name: 'Group Hubs' }).click();
    await expect(row).toBeHidden();
    await leftPane.getByRole('button', { name: 'Back' }).click();
    await row.waitFor();

    await dragSidebar(250);
    await expect(search).toBeVisible();
    await expect.poll(getRowWidth).toBeGreaterThan(200);
  });
});
