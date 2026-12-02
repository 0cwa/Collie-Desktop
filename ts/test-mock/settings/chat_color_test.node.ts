// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { StorageState } from '@signalapp/mock-server';
import { expect } from 'playwright/test';
import { strictAssert } from '../../util/assert.std.ts';
import * as durations from '../../util/durations/index.std.ts';
import { SYSTEM_CHAT_COLOR_PROPERTY } from '../../util/systemChatColor.std.ts';
import type { App } from '../playwright.node.ts';
import { Bootstrap } from '../bootstrap.node.ts';

describe('System chat color', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app?.close();
    await bootstrap.teardown();
  });

  it('updates the per-chat preview with the accent and persists across relaunch', async () => {
    bootstrap = new Bootstrap({ contactCount: 1 });
    await bootstrap.init();

    const { phone } = bootstrap;
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'missing mock contact');
    const storageState = StorageState.getEmpty()
      .updateAccount({
        profileKey: phone.profileKey.serialize(),
        givenName: phone.profileName,
        hasCompletedUsernameOnboarding: true,
      })
      .addContact(friend, {
        identityKey: friend.publicKey.serialize(),
        profileKey: friend.profileKey.serialize(),
        whitelisted: true,
      })
      .pin(friend);
    await phone.setStorageState(storageState);

    const openChatColor = async (target: App) => {
      const window = await target.getWindow();
      await window.getByTestId('NavTabsItem--Chats').click();
      await window.locator('#LeftPane').getByTestId(friend.device.aci).click();
      const conversation = window.locator('.Inbox__conversation-stack');
      await conversation.getByRole('button', { name: 'More Info' }).click();
      await window.getByRole('menuitem', { name: 'Chat settings' }).click();
      await conversation.getByRole('button', { name: 'Chat color' }).click();

      return { window, conversation };
    };

    app = await bootstrap.link();
    await friend.sendText(bootstrap.desktop, 'Synthetic conversation', {
      timestamp: bootstrap.getTimestamp(),
    });
    const { window, conversation } = await openChatColor(app);
    const system = conversation.getByRole('option', { name: 'System' });
    const preview = conversation
      .locator('.module-message--outgoing')
      .filter({ hasText: "Here's a preview of the chat color." })
      .locator('[data-sample-gradient-layer]');
    await system.click();
    await expect(system).toHaveAttribute('aria-selected', 'true');

    // Simulate an updated accent at the renderer boundary without changing
    // the machine's accent or relying on a particular window manager.
    const simulatedAccent = 'rgb(33, 53, 71)';
    await window.evaluate(
      ([property, color]) => {
        // This callback runs in the renderer.
        // oxlint-disable-next-line no-undef
        document.documentElement.style.setProperty(property, color);
      },
      [SYSTEM_CHAT_COLOR_PROPERTY, simulatedAccent] as const
    );
    await expect(preview).toHaveCSS('background-color', simulatedAccent);

    const crimson = conversation.getByRole('option', { name: 'crimson' });
    await crimson.click();
    await expect(preview).toHaveCSS('background-color', 'rgb(207, 22, 62)');
    await system.click();
    await expect(preview).toHaveCSS('background-color', simulatedAccent);

    await app.close();
    app = await bootstrap.startApp();
    const reopened = await openChatColor(app);
    await expect(
      reopened.conversation.getByRole('option', { name: 'System' })
    ).toHaveAttribute('aria-selected', 'true');
  });
});
