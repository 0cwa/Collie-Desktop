// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { renderAxo } from '../axo/_test-helpers/render.dom.tsx';
import { PreferencesPhoneNumber } from './PreferencesPhoneNumber.dom.tsx';
import { PhoneNumberSharingMode } from '../types/PhoneNumberSharingMode.std.ts';
import { PhoneNumberDiscoverability } from '../util/phoneNumberDiscoverability.std.ts';
import type { AnyToast } from '../types/Toast.std.ts';
import { ToastType } from '../types/Toast.std.ts';
import { Environment, setEnvironment } from '../environment.std.ts';
import { setupI18n } from '../util/setupI18n.dom.tsx';
import messages from '../../_locales/en/messages.json';

setEnvironment(Environment.Test, false);
const i18n = setupI18n('en', messages);

describe('phone number privacy confirmations', () => {
  test.each([
    {
      setting: 'sharing',
      index: 0,
      sharingCalls: 1,
      discoverabilityCalls: 0,
      expectedCopy:
        'Your phone number will be visible to people and groups you message. Anyone who has your phone number',
    },
    {
      setting: 'discoverability',
      index: 1,
      sharingCalls: 0,
      discoverabilityCalls: 1,
      expectedCopy: 'Anyone who has your phone number',
    },
  ])(
    '$setting: cancel restores focus and confirm writes once',
    async ({ index, sharingCalls, discoverabilityCalls, expectedCopy }) => {
      const onWhoCanSeeMeChange =
        vi.fn<(value: PhoneNumberSharingMode) => void>();
      const onWhoCanFindMeChange =
        vi.fn<(value: PhoneNumberDiscoverability) => void>();
      await renderAxo(
        <PreferencesPhoneNumber
          i18n={i18n}
          whoCanSeeMe={PhoneNumberSharingMode.Nobody}
          whoCanFindMe={PhoneNumberDiscoverability.NotDiscoverable}
          onWhoCanSeeMeChange={onWhoCanSeeMeChange}
          onWhoCanFindMeChange={onWhoCanFindMeChange}
          showToast={vi.fn<(toast: AnyToast) => void>()}
        />
      );
      const everyone = page.getByRole('radio', { name: 'Everyone' }).nth(index);
      const everyoneLabel = page
        .getByText('Everyone', { exact: true })
        .nth(index);
      const nobody = page.getByRole('radio', { name: 'Nobody' }).nth(index);
      await expect.element(nobody).toBeChecked();
      await everyoneLabel.click();
      const dialog = page.getByRole('alertdialog');
      await expect
        .element(dialog.getByText(expectedCopy, { exact: false }))
        .toBeVisible();
      expect(onWhoCanSeeMeChange).not.toHaveBeenCalled();
      expect(onWhoCanFindMeChange).not.toHaveBeenCalled();
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect.element(everyone).toHaveFocus();
      await expect.element(nobody).toBeChecked();
      expect(onWhoCanSeeMeChange).not.toHaveBeenCalled();
      expect(onWhoCanFindMeChange).not.toHaveBeenCalled();
      await everyoneLabel.click();
      await page.getByRole('button', { name: 'OK' }).click();
      expect(onWhoCanSeeMeChange).toHaveBeenCalledTimes(sharingCalls);
      expect(onWhoCanFindMeChange).toHaveBeenCalledTimes(discoverabilityCalls);
      expect(onWhoCanSeeMeChange.mock.calls).toEqual(
        sharingCalls ? [[PhoneNumberSharingMode.Everybody]] : []
      );
      expect(onWhoCanFindMeChange.mock.calls).toEqual(
        discoverabilityCalls ? [[PhoneNumberDiscoverability.Discoverable]] : []
      );
    }
  );

  test('restricting discoverability still requires confirmation', async () => {
    const onWhoCanSeeMeChange =
      vi.fn<(value: PhoneNumberSharingMode) => void>();
    const onWhoCanFindMeChange =
      vi.fn<(value: PhoneNumberDiscoverability) => void>();
    await renderAxo(
      <PreferencesPhoneNumber
        i18n={i18n}
        whoCanSeeMe={PhoneNumberSharingMode.Nobody}
        whoCanFindMe={PhoneNumberDiscoverability.Discoverable}
        onWhoCanSeeMeChange={onWhoCanSeeMeChange}
        onWhoCanFindMeChange={onWhoCanFindMeChange}
        showToast={vi.fn<(toast: AnyToast) => void>()}
      />
    );
    await page.getByText('Nobody', { exact: true }).nth(1).click();
    await expect.element(page.getByRole('alertdialog')).toBeVisible();
    expect(onWhoCanFindMeChange).not.toHaveBeenCalled();
    await page.getByRole('button', { name: 'OK' }).click();
    expect(onWhoCanFindMeChange).toHaveBeenCalledExactlyOnceWith(
      PhoneNumberDiscoverability.NotDiscoverable
    );
    expect(onWhoCanSeeMeChange).not.toHaveBeenCalled();
  });

  test('linked sharing update invalidates a pending discovery restriction', async () => {
    const onWhoCanSeeMeChange =
      vi.fn<(value: PhoneNumberSharingMode) => void>();
    const onWhoCanFindMeChange =
      vi.fn<(value: PhoneNumberDiscoverability) => void>();
    const showToast = vi.fn<(toast: AnyToast) => void>();
    const renderSettings = (whoCanSeeMe: PhoneNumberSharingMode) => (
      <PreferencesPhoneNumber
        i18n={i18n}
        whoCanSeeMe={whoCanSeeMe}
        whoCanFindMe={PhoneNumberDiscoverability.Discoverable}
        onWhoCanSeeMeChange={onWhoCanSeeMeChange}
        onWhoCanFindMeChange={onWhoCanFindMeChange}
        showToast={showToast}
      />
    );
    const view = await renderAxo(renderSettings(PhoneNumberSharingMode.Nobody));
    await page.getByText('Nobody', { exact: true }).nth(1).click();
    const dialog = page.getByRole('alertdialog');
    await expect.element(dialog).toBeVisible();

    await view.rerender(renderSettings(PhoneNumberSharingMode.Everybody));
    await dialog.getByRole('button', { name: 'OK' }).click();

    await expect.element(dialog).not.toBeInTheDocument();
    await expect
      .element(page.getByRole('radio', { name: 'Everyone' }).nth(1))
      .toBeChecked();
    expect(onWhoCanFindMeChange).not.toHaveBeenCalled();
    expect(onWhoCanSeeMeChange).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledExactlyOnceWith({
      toastType: ToastType.WhoCanFindMeReadOnly,
    });
  });
});
