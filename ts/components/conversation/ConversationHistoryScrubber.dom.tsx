// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  type JSX,
} from 'react';

import type { LocalizerType } from '../../types/Util.std.ts';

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
};

const MINIMUM_MESSAGE_COUNT = 50;
const THUMB_HEIGHT = 42;

export function ConversationHistoryScrubber({
  i18n,
  getSentAtForMessage,
  metrics,
  onSeek,
  scrollElementRef,
}: Props): JSX.Element | null {
  const [fraction, setFraction] = useState(1);
  const [selectedFraction, setSelectedFraction] = useState<number>();
  const [isVisible, setIsVisible] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [gestureMetrics, setGestureMetrics] = useState(metrics);
  const hideTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const dragging = useRef(false);
  const selectedFractionRef = useRef<number | undefined>(undefined);

  const refreshFromScroll = useCallback(() => {
    const scrollElement = scrollElementRef.current;
    if (!scrollElement) {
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
    const range = metrics;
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
    setFraction(
      Math.round(Math.min(1, Math.max(0, nextFraction)) * 1_000) / 1_000
    );
    setIsVisible(true);
    clearTimeout(hideTimeout.current);
    if (!dragging.current) {
      hideTimeout.current = setTimeout(() => setIsVisible(false), 900);
    }
  }, [getSentAtForMessage, metrics, scrollElementRef]);

  useEffect(() => {
    const scrollElement = scrollElementRef.current;
    if (!scrollElement) {
      return;
    }
    scrollElement.addEventListener('scroll', refreshFromScroll, {
      passive: true,
    });
    refreshFromScroll();
    return () => {
      scrollElement.removeEventListener('scroll', refreshFromScroll);
      clearTimeout(hideTimeout.current);
    };
  }, [refreshFromScroll, scrollElementRef]);

  const dateAtFraction = useCallback(
    (value: number): number | undefined => {
      const currentMetrics = gestureMetrics ?? metrics;
      if (!currentMetrics) {
        return undefined;
      }
      return Math.round(
        currentMetrics.oldestSentAt +
          (currentMetrics.newestSentAt - currentMetrics.oldestSentAt) *
            Math.min(1, Math.max(0, value))
      );
    },
    [gestureMetrics, metrics]
  );

  const selectedDate = dateAtFraction(selectedFraction ?? fraction);
  const selectedDateLabel = useMemo(
    () =>
      selectedDate === undefined
        ? ''
        : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
            selectedDate
          ),
    [selectedDate]
  );

  if (!metrics || metrics.count < MINIMUM_MESSAGE_COUNT) {
    return null;
  }

  const commitSeek = (value: number): void => {
    const timestamp = dateAtFraction(value);
    if (timestamp !== undefined) {
      onSeek(timestamp);
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    dragging.current = true;
    setIsDragging(true);
    setGestureMetrics(metrics);
    setIsVisible(true);
    clearTimeout(hideTimeout.current);
    event.currentTarget.setPointerCapture(event.pointerId);
    const bounds = event.currentTarget.getBoundingClientRect();
    const nextFraction = Math.min(
      1,
      Math.max(
        0,
        (event.clientY - bounds.top - THUMB_HEIGHT / 2) /
          Math.max(1, bounds.height - THUMB_HEIGHT)
      )
    );
    selectedFractionRef.current = nextFraction;
    setSelectedFraction(nextFraction);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!dragging.current) {
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const nextFraction = Math.min(
      1,
      Math.max(
        0,
        (event.clientY - bounds.top - THUMB_HEIGHT / 2) /
          Math.max(1, bounds.height - THUMB_HEIGHT)
      )
    );
    selectedFractionRef.current = nextFraction;
    setSelectedFraction(nextFraction);
  };

  const onPointerUp = (): void => {
    if (!dragging.current) {
      return;
    }
    const targetFraction = selectedFractionRef.current;
    dragging.current = false;
    setIsDragging(false);
    setGestureMetrics(metrics);
    selectedFractionRef.current = undefined;
    setSelectedFraction(undefined);
    if (targetFraction !== undefined) {
      commitSeek(targetFraction);
    }
    hideTimeout.current = setTimeout(() => setIsVisible(false), 900);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const currentValue = selectedFraction ?? fraction;
    let nextValue: number | undefined;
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
    const clampedValue = Math.min(1, Math.max(0, nextValue));
    selectedFractionRef.current = clampedValue;
    setSelectedFraction(clampedValue);
    setIsVisible(true);
  };

  const onKeyUp = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (
      [
        'ArrowDown',
        'ArrowRight',
        'ArrowUp',
        'ArrowLeft',
        'PageDown',
        'PageUp',
        'Home',
        'End',
      ].includes(event.key) &&
      selectedFractionRef.current !== undefined
    ) {
      commitSeek(selectedFractionRef.current);
      selectedFractionRef.current = undefined;
      setSelectedFraction(undefined);
    }
  };

  const thumbFraction = selectedFraction ?? fraction;

  return (
    <div
      aria-label={i18n('icu:Timeline__historyScrubber--label')}
      aria-orientation="vertical"
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={Math.round(thumbFraction * 100)}
      aria-valuetext={selectedDateLabel}
      className="module-timeline__history-scrubber"
      onBlur={() => setIsVisible(false)}
      onFocus={() => setIsVisible(true)}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onPointerCancel={() => {
        dragging.current = false;
        setIsDragging(false);
        setGestureMetrics(metrics);
        selectedFractionRef.current = undefined;
        setSelectedFraction(undefined);
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      role="slider"
      style={{
        opacity: isVisible || isDragging ? 1 : 0,
        pointerEvents: isVisible || isDragging ? 'auto' : 'none',
      }}
      tabIndex={0}
    >
      {selectedFraction !== undefined ? (
        <div
          className="module-timeline__history-scrubber__date"
          style={{ top: `calc(${thumbFraction * 100}% - 16px)` }}
        >
          {selectedDateLabel}
        </div>
      ) : null}
      <div
        className="module-timeline__history-scrubber__thumb"
        style={{ top: `calc(${thumbFraction * 100}% - ${THUMB_HEIGHT / 2}px)` }}
      />
    </div>
  );
}
