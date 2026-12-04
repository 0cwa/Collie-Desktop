// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';

import { action } from '@storybook/addon-actions';

import type { Meta } from '@storybook/react';
import type { PropsType } from './DebugLogWindow.dom.tsx';
import { DebugLogWindow } from './DebugLogWindow.dom.tsx';

const { i18n } = window.SignalContext;

const createProps = (): PropsType => ({
  closeWindow: action('closeWindow'),
  i18n,
  fetchLogs: () => {
    action('fetchLogs')();
    return Promise.resolve('Sample logs');
  },
  saveLog: () => {
    action('saveLog')();
    return Promise.resolve(true);
  },
  revealSavedFile: () => {
    action('revealSavedFile')();
    return Promise.resolve();
  },
  openSupport: () => {
    action('openSupport')();
    return Promise.resolve();
  },
});

export default {
  title: 'Components/DebugLogWindow',
} satisfies Meta<PropsType>;

export function Basic(): JSX.Element {
  return <DebugLogWindow {...createProps()} />;
}
