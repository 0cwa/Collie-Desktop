// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import { collieNoRawHtmlControls } from './collieNoRawHtmlControls.mjs';
import { RuleTester } from '@typescript-eslint/rule-tester';

const ruleTester = new RuleTester({
  languageOptions: {
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
});

ruleTester.run('collie-no-raw-html-controls', collieNoRawHtmlControls, {
  valid: [
    {
      filename: 'ts/components/collie/Example.dom.tsx',
      code: 'export const X = () => <AxoButton>Save</AxoButton>;',
    },
    {
      filename: 'ts/components/collie/Example.dom.tsx',
      code: 'export const X = () => <div><span>Text</span></div>;',
    },
    {
      filename: 'ts/components/Preferences.dom.tsx',
      code: 'export const X = () => <button type="button">Upstream</button>;',
    },
  ],
  invalid: [
    {
      filename: 'ts/components/collie/Example.dom.tsx',
      code: 'export const X = () => <button type="button">Save</button>;',
      errors: [{ messageId: 'useAxoPrimitive', data: { name: 'button' } }],
    },
    {
      filename: 'ts/components/collie/Example.dom.tsx',
      code: 'export const X = () => <input type="text" />;',
      errors: [{ messageId: 'useAxoPrimitive', data: { name: 'input' } }],
    },
    {
      filename: 'ts/components/CollieSettingTitle.dom.tsx',
      code: 'export const X = () => <ul><li>Item</li></ul>;',
      errors: [
        { messageId: 'useAxoPrimitive', data: { name: 'ul' } },
        { messageId: 'useAxoPrimitive', data: { name: 'li' } },
      ],
    },
  ],
});
