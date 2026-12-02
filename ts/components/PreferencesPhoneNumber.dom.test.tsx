// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { renderAxo } from '../axo/_test-helpers/render.dom.tsx';
import { PreferencesPhoneNumber } from './PreferencesPhoneNumber.dom.tsx';
import { PhoneNumberSharingMode } from '../types/PhoneNumberSharingMode.std.ts';
import { PhoneNumberDiscoverability } from '../util/phoneNumberDiscoverability.std.ts';
import type { AnyToast } from '../types/Toast.std.ts';
import { setupI18n } from '../util/setupI18n.dom.tsx';
import messages from '../../_locales/en/messages.json';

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
      const nobody = page.getByRole('radio', { name: 'Nobody' }).nth(index);
      await everyone.click();
      await expect.element(page.getByRole('alertdialog')).toBeVisible();
      await expect
        .element(page.getByRole('alertdialog'))
        .toHaveTextContent(expectedCopy);
      await expect.element(nobody).toBeChecked();
      expect(onWhoCanSeeMeChange).not.toHaveBeenCalled();
      expect(onWhoCanFindMeChange).not.toHaveBeenCalled();
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect.element(everyone).toHaveFocus();
      await expect.element(nobody).toBeChecked();
      expect(onWhoCanSeeMeChange).not.toHaveBeenCalled();
      expect(onWhoCanFindMeChange).not.toHaveBeenCalled();
      await everyone.click();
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
    await page.getByRole('radio', { name: 'Nobody' }).nth(1).click();
    await expect.element(page.getByRole('alertdialog')).toBeVisible();
    expect(onWhoCanFindMeChange).not.toHaveBeenCalled();
    await page.getByRole('button', { name: 'OK' }).click();
    expect(onWhoCanFindMeChange).toHaveBeenCalledExactlyOnceWith(
      PhoneNumberDiscoverability.NotDiscoverable
    );
    expect(onWhoCanSeeMeChange).not.toHaveBeenCalled();
  });
});
