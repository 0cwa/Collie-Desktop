// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { Emoji } from '../axo/emoji.std.ts';
import { renderAxo } from '../axo/_test-helpers/render.dom.tsx';
import { ThemeType } from '../types/Util.std.ts';
import type { LocalizerType } from '../types/Util.std.ts';
import { CompositionInput } from './CompositionInput.dom.tsx';
import type { Props } from './CompositionInput.dom.tsx';

const i18n = ((key: string) => key) as unknown as LocalizerType;

function getProps(composerTextSize?: 14 | 16 | 22 | 28): Props {
  return {
    composerTextSize,
    conversationId: 'mock-conversation',
    draftBodyRanges: [],
    draftEditMessage: null,
    draftText: null,
    emojiSkinToneDefault: Emoji.SkinTone.None,
    getPreferredBadge: () => undefined,
    i18n,
    inputApi: null,
    isActive: true,
    isFormattingEnabled: false,
    large: false,
    linkPreviewResult: null,
    onEditorStateChange: vi.fn(),
    onSelectEmoji: vi.fn(),
    onSubmit: vi.fn(),
    onTextTooLong: vi.fn(),
    onToggleViewOnce: vi.fn(),
    ourConversationId: 'mock-user',
    platform: 'linux',
    quotedMessageId: null,
    sendCounter: 0,
    shouldHidePopovers: true,
    showRecoveryKeyPasteWarning: false,
    showViewOnceButton: false,
    sortedGroupMembers: [],
    theme: ThemeType.light,
    isViewOnceActive: false,
  };
}

describe('CompositionInput text size', () => {
  test.each([
    { composerTextSize: undefined, expected: '14px' },
    { composerTextSize: 22, expected: '22px' },
    { composerTextSize: 28, expected: '28px' },
  ])(
    'renders at $expected and accepts keyboard input',
    async ({ composerTextSize, expected }) => {
      await renderAxo(
        <CompositionInput
          {...getProps(composerTextSize as Props['composerTextSize'])}
        />
      );

      const editor = page.getByRole('textbox');
      const composerContainer =
        document.querySelector<HTMLElement>('.ql-container');
      if (!composerContainer) {
        throw new Error('Expected the Quill container to be rendered');
      }
      expect(getComputedStyle(composerContainer).fontSize).toBe(expected);

      await editor.click();
      await userEvent.keyboard('keyboard input');
      expect(document.querySelector('.ql-editor')?.textContent).toBe(
        'keyboard input'
      );
    }
  );
});
