// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode, ErrorInfo, JSX } from 'react';
import { Component, useCallback } from 'react';
import { AxoButton } from '../axo/AxoButton.dom.tsx';
import { AxoSymbol } from '../axo/AxoSymbol.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import { createLogger } from '../logging/log.std.ts';
import * as Errors from '../types/errors.std.ts';

const log = createLogger('DonationsErrorBoundary');

type ErrorBoundaryProps = Readonly<{
  children: ReactNode;
  onError: (error: unknown, info: ErrorInfo) => void;
  fallback: (error: unknown, reset: () => void) => ReactNode;
}>;

type ErrorBoundaryState = {
  caught?: { error: unknown };
};

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  // oxlint-disable-next-line react/state-in-constructor
  override state: ErrorBoundaryState = {};

  static getDerivedStateFromError(error: unknown) {
    return { caught: { error } };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    this.props.onError(error, info);
  }

  readonly #reset = () => {
    this.setState({ caught: undefined });
  };

  override render() {
    if (this.state.caught != null) {
      return this.props.fallback(this.state.caught.error, this.#reset);
    }

    return this.props.children;
  }
}

export type DonationsErrorBoundaryProps = Readonly<{
  children: ReactNode;
}>;

export function DonationsErrorBoundary(
  props: DonationsErrorBoundaryProps
): JSX.Element {
  const fallback = useCallback((_error: unknown, reset: () => void) => {
    const i18n = window.SignalContext?.i18n;
    const title = i18n
      ? i18n('icu:DonationsErrorBoundary__FallbackTitle')
      : 'Something went wrong';
    const description = i18n
      ? i18n('icu:DonationsErrorBoundary__LocalDiagnostics')
      : 'Try again or save a debug log to share with Collie support.';
    const retryLabel = i18n
      ? i18n('icu:DonationsErrorBoundary__Retry')
      : 'Try again';
    const debugLogLabel = i18n ? i18n('icu:debugLogOpen') : 'Open debug log';

    return (
      <div
        role="alert"
        className={tw(
          'mx-auto my-6 flex max-w-md flex-col items-center gap-3 rounded-xl border border-secondary bg-surface-card p-6 text-center text-primary'
        )}
      >
        <span aria-hidden className={tw('text-destructive')}>
          <AxoSymbol.Icon symbol="error-circle" size={24} label={null} />
        </span>
        <div className={tw('type-title-small font-semibold text-primary')}>
          {title}
        </div>
        <p className={tw('m-0 type-body-small text-secondary')}>
          {description}
        </p>
        <div className={tw('mt-1 flex flex-wrap justify-center gap-2')}>
          <AxoButton.Root variant="strong-primary" size="md" onClick={reset}>
            {retryLabel}
          </AxoButton.Root>
          <AxoButton.Root
            variant="subtle-secondary"
            size="md"
            onClick={() => {
              window.IPC?.showDebugLog();
            }}
          >
            {debugLogLabel}
          </AxoButton.Root>
        </div>
      </div>
    );
  }, []);

  const handleError = useCallback((error: unknown, info: ErrorInfo) => {
    log.error(
      'DonationsErrorBoundary: Caught error',
      Errors.toLogFormat(error),
      info.componentStack
    );

    if (window.reduxActions) {
      window.reduxActions.globalModals.showDebugLogErrorModal({
        description: window.SignalContext.i18n(
          'icu:DonationsErrorBoundary__LocalDiagnostics'
        ),
      });
    }
  }, []);

  return (
    <ErrorBoundary fallback={fallback} onError={handleError}>
      {props.children}
    </ErrorBoundary>
  );
}
