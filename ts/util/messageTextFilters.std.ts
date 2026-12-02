// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export type MessageTextFilters = Readonly<{
  global?: string;
  conversations?: Readonly<Record<string, string>>;
}>;

export function parseMessageTextFilters(
  ...scopes: ReadonlyArray<string>
): ReadonlyArray<string> {
  const phrases = scopes.flatMap(scope =>
    scope
      .split(/\r?\n/)
      .map(phrase => phrase.trim().toLowerCase())
      .filter(Boolean)
  );
  return [...new Set(phrases)];
}

export function matchesMessageTextFilters(
  message: Readonly<{
    body?: string;
    attachments?: ReadonlyArray<Readonly<{ caption?: string }>>;
  }>,
  phrases: ReadonlyArray<string>
): boolean {
  if (phrases.length === 0) {
    return false;
  }

  const matches = (text?: string): boolean => {
    const normalized = text?.toLowerCase();
    return (
      normalized != null && phrases.some(phrase => normalized.includes(phrase))
    );
  };

  return (
    matches(message.body) ||
    Boolean(message.attachments?.some(({ caption }) => matches(caption)))
  );
}
