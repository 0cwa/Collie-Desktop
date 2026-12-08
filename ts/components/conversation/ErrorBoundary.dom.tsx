// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReactNode } from 'react';
import { PureComponent } from 'react';

import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import { AxoSymbol } from '../../axo/AxoSymbol.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import type { LocalizerType } from '../../types/Util.std.ts';
import * as Errors from '../../types/errors.std.ts';
import { createLogger } from '../../logging/log.std.ts';

const log = createLogger('ErrorBoundary');

export type Props = {
  i18n: LocalizerType;
  children: ReactNode;

  showDebugLog: () => void;
};

export type State = {
  error?: Error;
};

export class ErrorBoundary extends PureComponent<Props, State> {
  constructor(props: Props) {
    super(props);

    this.state = { error: undefined };
  }

  public static getDerivedStateFromError(error: Error): State {
    log.error('captured rendering error', Errors.toLogFormat(error));
    return { error };
  }

  public override render(): ReactNode {
    const { error } = this.state;
    const { i18n, children, showDebugLog } = this.props;

    if (!error) {
      return children;
    }

    return (
      <div className="module-error-boundary-notification" role="alert">
        <div className="module-error-boundary-notification__icon-container">
          <span aria-hidden className={tw('text-destructive')}>
            <AxoSymbol.Icon symbol="error-circle" size={20} label={null} />
          </span>
        </div>
        <div className="module-error-boundary-notification__message">
          {i18n('icu:ErrorBoundaryNotification__openDebugLog')}
        </div>
        <div className={tw('mt-3 flex flex-wrap justify-center gap-2')}>
          <AxoButton.Root
            variant="subtle-secondary"
            size="sm"
            onClick={this.#onRetry}
          >
            {i18n('icu:ErrorBoundaryNotification__retry')}
          </AxoButton.Root>
          <AxoButton.Root
            variant="strong-secondary"
            size="sm"
            onClick={showDebugLog}
          >
            {i18n('icu:debugLogOpen')}
          </AxoButton.Root>
        </div>
      </div>
    );
  }

  readonly #onRetry = (): void => {
    this.setState({ error: undefined });
  };
}
