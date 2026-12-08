// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export const SYSTEM_CHAT_COLOR_PROPERTY = '--system-chat-bubble-color';

export const COLLIE_AUTO_BUBBLE_FALLBACK = '#6f270f';

/**
 * Automatic outgoing bubble color: follows the active Collie appearance
 * palette (`--axo-color-surface-message-outgoing`), defaulting to Collie
 * Redwood (`#6f270f`).
 */
export const AUTO_CHAT_COLOR_BACKGROUND = `var(--axo-color-surface-message-outgoing, ${COLLIE_AUTO_BUBBLE_FALLBACK})`;

/**
 * System outgoing bubble color: follows the OS accent color when available,
 * falling back to the active appearance palette accent (`AUTO_CHAT_COLOR_BACKGROUND`)
 * when Electron reports no OS accent (e.g. Linux desktops).
 */
export const SYSTEM_CHAT_COLOR_BACKGROUND = `var(${SYSTEM_CHAT_COLOR_PROPERTY}, ${AUTO_CHAT_COLOR_BACKGROUND})`;

function srgbToLinear(value: number): number {
  const channel = value / 255;
  return channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(red: number, green: number, blue: number): number {
  return (
    0.2126 * srgbToLinear(red) +
    0.7152 * srgbToLinear(green) +
    0.0722 * srgbToLinear(blue)
  );
}

function hasOutgoingTextContrast(
  red: number,
  green: number,
  blue: number
): boolean {
  // The outgoing dark-theme foreground is white with 90% opacity.
  const textLuminance = relativeLuminance(
    255 * 0.9 + red * 0.1,
    255 * 0.9 + green * 0.1,
    255 * 0.9 + blue * 0.1
  );
  const backgroundLuminance = relativeLuminance(red, green, blue);
  return (textLuminance + 0.05) / (backgroundLuminance + 0.05) >= 4.5;
}

export function getSystemChatAccent(accent: unknown): string | undefined {
  // Electron returns RRGGBBAA, or an empty string on Linux without an accent.
  if (
    typeof accent !== 'string' ||
    !/^[0-9a-f]{8}$/i.test(accent) ||
    accent.slice(6) === '00'
  ) {
    return undefined;
  }

  const red = parseInt(accent.slice(0, 2), 16);
  const green = parseInt(accent.slice(2, 4), 16);
  const blue = parseInt(accent.slice(4, 6), 16);
  if (hasOutgoingTextContrast(red, green, blue)) {
    return `#${accent.slice(0, 6).toLowerCase()}`;
  }

  // Darken bright accents while preserving their channel proportions.
  let low = 0;
  let high = 1;
  for (let step = 0; step < 10; step += 1) {
    const scale = (high + low) / 2;
    if (
      hasOutgoingTextContrast(
        Math.floor(red * scale),
        Math.floor(green * scale),
        Math.floor(blue * scale)
      )
    ) {
      low = scale;
    } else {
      high = scale;
    }
  }

  return `rgb(${Math.floor(red * low)}, ${Math.floor(green * low)}, ${Math.floor(blue * low)})`;
}
