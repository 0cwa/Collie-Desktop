// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  type JSX,
} from 'react';
import classNames from 'classnames';

import type { LocalizerType } from '../../types/Util.std.ts';
import { formatDate } from '../../util/formatTimestamp.dom.ts';

export type ConversationHistoryScrubberMetrics = {
  count: number;
  oldestSentAt: number;
  newestSentAt: number;
};

type Props = {
  i18n: LocalizerType;
  getSentAtForMessage: (messageId: string) => number | undefined;
  metrics: ConversationHistoryScrubberMetrics | undefined;
  onSeek: (sentAt: number) => void;
  scrollElementRef: RefObject<HTMLElement | null>;
  /** Space kept clear at the bottom of the track, e.g. for scroll-down buttons. */
  bottomInset?: number;
  /** Formats the date shown while seeking; defaults to the app's date format. */
  formatSeekDate?: (timestamp: number) => string;
};

const MINIMUM_MESSAGE_COUNT = 50;
// The grab handle is the touch target; the visible thumb is drawn inside it.
export const HISTORY_SCRUBBER_HANDLE_HEIGHT = 56;
const HIDE_DELAY_MS = 900;
// Ignore taps that do not move the handle, so a stray click never seeks.
const MINIMUM_DRAG_FRACTION = 0.005;

const SEEK_KEYS = new Set([
  'ArrowDown',
  'ArrowRight',
  'ArrowUp',
  'ArrowLeft',
  'PageDown',
  'PageUp',
  'Home',
  'End',
]);

function clampFraction(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Converts a pointer position into a track fraction. The handle centre travels
 * from half a handle below the top to half a handle above the bottom, so the
 * handle is never clipped at 0% or 100%.
 */
export function getHistoryScrubberFraction(
  clientY: number,
  trackTop: number,
  trackHeight: number,
  handleHeight = HISTORY_SCRUBBER_HANDLE_HEIGHT
): number {
  return clampFraction(
    (clientY - trackTop - handleHeight / 2) /
      Math.max(1, trackHeight - handleHeight)
  );
}

export function ConversationHistoryScrubber({
  i18n,
  getSentAtForMessage,
  metrics,
  onSeek,
  scrollElementRef,
  bottomInset = 8,
  formatSeekDate,
}: Props): JSX.Element | null {
  const [fraction, setFraction] = useState(1);
  const [selectedFraction, setSelectedFraction] = useState<number>();
  const [isVisible, setIsVisible] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [scrollbarWidth, setScrollbarWidth] = useState(0);
  const [gestureMetrics, setGestureMetrics] = useState(metrics);
  const hideTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const trackRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const dragStartFraction = useRef<number | undefined>(undefined);
  const selectedFractionRef = useRef<number | undefined>(undefined);
  // Latest metrics without re-subscribing the scroll listener on every change.
  const metricsRef = useRef(metrics);
  useLayoutEffect(() => {
    metricsRef.current = metrics;
  }, [metrics]);

  const scheduleHide = useCallback(() => {
    clearTimeout(hideTimeout.current);
    hideTimeout.current = setTimeout(() => {
      if (!dragging.current) {
        setIsVisible(false);
      }
    }, HIDE_DELAY_MS);
  }, []);

  const reveal = useCallback(() => {
    clearTimeout(hideTimeout.current);
    setIsVisible(true);
  }, []);

  const refreshFromScroll = useCallback(() => {
    const scrollElement = scrollElementRef.current;
    if (!scrollElement) {
      return;
    }
    setScrollbarWidth(
      Math.max(0, scrollElement.offsetWidth - scrollElement.clientWidth)
    );
    if (dragging.current) {
      return;
    }
    let visibleSentAt: number | undefined;
    let nearestDistance = Number.POSITIVE_INFINITY;
    const viewport = scrollElement.getBoundingClientRect();
    const viewportCenter = viewport.top + viewport.height / 2;
    for (const element of scrollElement.querySelectorAll<HTMLElement>(
      '[data-message-id]'
    )) {
      const bounds = element.getBoundingClientRect();
      if (bounds.bottom < viewport.top || bounds.top > viewport.bottom) {
        continue;
      }
      const messageId = element.dataset.messageId;
      if (!messageId) {
        continue;
      }
      const sentAt = getSentAtForMessage(messageId);
      if (sentAt === undefined) {
        continue;
      }
      const distance = Math.abs(
        bounds.top + bounds.height / 2 - viewportCenter
      );
      if (distance < nearestDistance) {
        nearestDistance = distance;
        visibleSentAt = sentAt;
      }
    }
    const range = metricsRef.current;
    const scrollable = scrollElement.scrollHeight - scrollElement.clientHeight;
    const fallbackFraction =
      scrollable > 0 ? scrollElement.scrollTop / scrollable : 1;
    const nextFraction =
      range &&
      visibleSentAt !== undefined &&
      range.newestSentAt > range.oldestSentAt
        ? (visibleSentAt - range.oldestSentAt) /
          (range.newestSentAt - range.oldestSentAt)
        : fallbackFraction;
    setFraction(Math.round(clampFraction(nextFraction) * 1_000) / 1_000);
  }, [getSentAtForMessage, scrollElementRef]);

  useEffect(() => {
    const scrollElement = scrollElementRef.current;
    if (!scrollElement) {
      return;
    }
    const onScroll = () => {
      refreshFromScroll();
      reveal();
      scheduleHide();
    };
    scrollElement.addEventListener('scroll', onScroll, { passive: true });
    refreshFromScroll();
    return () => {
      scrollElement.removeEventListener('scroll', onScroll);
    };
  }, [refreshFromScroll, reveal, scheduleHide, scrollElementRef]);

  // Re-place the thumb when the conversation's date range is refreshed.
  useEffect(() => {
    refreshFromScroll();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- refreshFromScroll reads metricsRef.current
  }, [metrics, refreshFromScroll]);

  useEffect(() => () => clearTimeout(hideTimeout.current), []);

  const dateAtFraction = useCallback(
    (value: number): number | undefined => {
      const currentMetrics = gestureMetrics ?? metrics;
      if (!currentMetrics) {
        return undefined;
      }
      return Math.round(
        currentMetrics.oldestSentAt +
          (currentMetrics.newestSentAt - currentMetrics.oldestSentAt) *
            clampFraction(value)
      );
    },
    [gestureMetrics, metrics]
  );

  const thumbFraction = selectedFraction ?? fraction;
  const selectedDate = dateAtFraction(thumbFraction);
  const selectedDateLabel = useMemo(() => {
    if (selectedDate === undefined) {
      return '';
    }
    return formatSeekDate
      ? formatSeekDate(selectedDate)
      : formatDate(i18n, selectedDate);
  }, [formatSeekDate, i18n, selectedDate]);

  if (!metrics || metrics.count < MINIMUM_MESSAGE_COUNT) {
    return null;
  }

  const commitSeek = (value: number): void => {
    const timestamp = dateAtFraction(value);
    if (timestamp !== undefined) {
      onSeek(timestamp);
    }
  };

  const fractionFromPointer = (clientY: number): number | undefined => {
    const track = trackRef.current;
    if (!track) {
      return undefined;
    }
    const bounds = track.getBoundingClientRect();
    return getHistoryScrubberFraction(clientY, bounds.top, bounds.height);
  };

  const endGesture = (): void => {
    dragging.current = false;
    dragStartFraction.current = undefined;
    selectedFractionRef.current = undefined;
    setIsDragging(false);
    setGestureMetrics(metrics);
    setSelectedFraction(undefined);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    dragging.current = true;
    dragStartFraction.current = thumbFraction;
    setIsDragging(true);
    setGestureMetrics(metrics);
    reveal();
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!dragging.current) {
      return;
    }
    const nextFraction = fractionFromPointer(event.clientY);
    if (nextFraction === undefined) {
      return;
    }
    selectedFractionRef.current = nextFraction;
    setSelectedFraction(nextFraction);
  };

  const onPointerUp = (): void => {
    if (!dragging.current) {
      return;
    }
    const targetFraction = selectedFractionRef.current;
    const startFraction = dragStartFraction.current ?? thumbFraction;
    endGesture();
    if (
      targetFraction !== undefined &&
      Math.abs(targetFraction - startFraction) >= MINIMUM_DRAG_FRACTION
    ) {
      setFraction(targetFraction);
      commitSeek(targetFraction);
    }
    scheduleHide();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const currentValue = selectedFraction ?? fraction;
    let nextValue: number;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        nextValue = currentValue + 0.02;
        break;
      case 'ArrowUp':
      case 'ArrowLeft':
        nextValue = currentValue - 0.02;
        break;
      case 'PageDown':
        nextValue = currentValue + 0.1;
        break;
      case 'PageUp':
        nextValue = currentValue - 0.1;
        break;
      case 'Home':
        nextValue = 0;
        break;
      case 'End':
        nextValue = 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    const clampedValue = clampFraction(nextValue);
    if (selectedFractionRef.current === undefined) {
      setGestureMetrics(metrics);
    }
    selectedFractionRef.current = clampedValue;
    setSelectedFraction(clampedValue);
    reveal();
  };

  const onKeyUp = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (
      !SEEK_KEYS.has(event.key) ||
      selectedFractionRef.current === undefined
    ) {
      return;
    }
    const target = selectedFractionRef.current;
    selectedFractionRef.current = undefined;
    setSelectedFraction(undefined);
    setFraction(target);
    commitSeek(target);
  };

  const isShown = isVisible || isDragging || selectedFraction !== undefined;
  const handleOffset = `calc(${thumbFraction} * (100% - ${HISTORY_SCRUBBER_HANDLE_HEIGHT}px))`;

  return (
    <div
      ref={trackRef}
      className={classNames(
        'module-timeline__history-scrubber',
        isShown && 'module-timeline__history-scrubber--visible',
        isDragging && 'module-timeline__history-scrubber--dragging'
      )}
      style={
        {
          '--history-scrubber-bottom-inset': `${bottomInset}px`,
          '--history-scrubber-scrollbar-width': `${scrollbarWidth}px`,
        } as CSSProperties
      }
    >
      {selectedFraction !== undefined && selectedDateLabel ? (
        <div
          aria-hidden
          className="module-timeline__history-scrubber__date"
          style={{ top: handleOffset }}
        >
          {selectedDateLabel}
        </div>
      ) : null}
      <div
        aria-label={i18n('icu:Timeline__historyScrubber--label')}
        aria-orientation="vertical"
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={Math.round(thumbFraction * 100)}
        aria-valuetext={selectedDateLabel}
        className="module-timeline__history-scrubber__handle"
        onBlur={() => {
          if (selectedFractionRef.current !== undefined) {
            selectedFractionRef.current = undefined;
            setSelectedFraction(undefined);
          }
          scheduleHide();
        }}
        onFocus={reveal}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onPointerCancel={() => {
          endGesture();
          scheduleHide();
        }}
        onPointerDown={onPointerDown}
        onPointerEnter={reveal}
        onPointerLeave={() => {
          if (!dragging.current) {
            scheduleHide();
          }
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        role="slider"
        style={{ top: handleOffset }}
        tabIndex={0}
      >
        <span className="module-timeline__history-scrubber__thumb" />
      </div>
    </div>
  );
}
