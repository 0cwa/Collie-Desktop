// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { MouseEvent, ReactNode, CSSProperties, JSX } from 'react';
import { memo, useEffect } from 'react';
import classNames from 'classnames';
import { useRestoreFocus } from '../hooks/useRestoreFocus.dom.ts';
import { clearTimeoutIfNecessary } from '../util/clearTimeoutIfNecessary.std.ts';

export type PropsType = {
  autoDismissDisabled?: boolean;
  children: ReactNode;
  className?: string;
  disableCloseOnClick?: boolean;
  onClose: () => unknown;
  timeout?: number;
  toastAction?: {
    label: string;
    onClick: () => unknown;
  };
  style?: CSSProperties;
};

export const Toast = memo(function ToastInner({
  autoDismissDisabled = false,
  children,
  className,
  disableCloseOnClick = false,
  onClose,
  style,
  timeout = 8000,
  toastAction,
}: PropsType): JSX.Element | null {
  const [focusRef] = useRestoreFocus();

  useEffect(() => {
    if (autoDismissDisabled) {
      return;
    }

    const timeoutId = setTimeout(onClose, timeout);

    return () => {
      clearTimeoutIfNecessary(timeoutId);
    };
  }, [autoDismissDisabled, onClose, timeout]);

  return (
    <div
      role="status"
      aria-live="assertive"
      className={classNames('Toast', className)}
      style={style}
    >
      {disableCloseOnClick ? (
        <div className="Toast__content">{children}</div>
      ) : (
        <button
          type="button"
          className="Toast__content Toast__content--dismissible"
          onClick={() => {
            onClose();
          }}
        >
          {children}
        </button>
      )}
      {toastAction && (
        <button
          type="button"
          className="Toast__button"
          onClick={(ev: MouseEvent<HTMLButtonElement>) => {
            ev.stopPropagation();
            toastAction.onClick();
            onClose();
          }}
          ref={focusRef}
        >
          {toastAction.label}
        </button>
      )}
    </div>
  );
});
