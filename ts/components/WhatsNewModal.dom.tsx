// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { JSX } from 'react';
import { useState } from 'react';
import moment from 'moment';
import type { LocalizerType } from '../types/Util.std.ts';
import { tw } from '../axo/tw.dom.tsx';
import { AxoButton } from '../axo/AxoButton.dom.tsx';
import { AxoDialog } from '../axo/dialogs/AxoDialog.dom.tsx';
import { Environment, parseEnvironment } from '../environment.std.ts';
import { desktopReleaseHistory } from './desktopReleaseHistory.data.std.ts';
import {
  getDesktopPullRequestUrl,
  selectDesktopRelease,
  validateDesktopReleaseHistory,
} from './desktopReleaseHistory.std.ts';

export type PropsType = {
  hideWhatsNewModal: () => unknown;
  i18n: LocalizerType;
};

const releases = validateDesktopReleaseHistory(desktopReleaseHistory);

function topicLabel(topic: string, i18n: LocalizerType): string {
  switch (topic) {
    case 'features':
      return i18n('icu:desktopReleaseHistoryFeatures');
    case 'privacy':
      return i18n('icu:desktopReleaseHistoryPrivacy');
    case 'appearance':
      return i18n('icu:desktopReleaseHistoryAppearance');
    case 'reliability':
      return i18n('icu:desktopReleaseHistoryReliability');
    case 'packaging':
      return i18n('icu:desktopReleaseHistoryPackaging');
    default:
      return topic;
  }
}

export function WhatsNewModal({
  i18n,
  hideWhatsNewModal,
}: PropsType): JSX.Element {
  const installedVersion = window.getVersion?.();
  const isDevelopmentBuild =
    parseEnvironment(window.SignalContext.getEnvironment()) !==
      Environment.PackagedApp || window.SignalContext.isTestOrMockEnvironment();
  const selection = selectDesktopRelease(
    installedVersion,
    isDevelopmentBuild,
    releases
  );
  const [expandedVersions, setExpandedVersions] = useState<Set<string>>(() =>
    selection.kind === 'available' || selection.kind === 'empty'
      ? new Set([selection.release.version])
      : new Set()
  );

  const highlightNode = (() => {
    switch (selection.kind) {
      case 'available':
        return (
          <div className={tw('mt-2')}>
            <h3 className={tw('text-primary')}>
              {i18n('icu:desktopReleaseHistoryHighlights')} ·{' '}
              {selection.release.version}
            </h3>
            <ul className={tw('ms-4 mt-2 list-disc')}>
              {selection.release.entries.map(entry => {
                const url =
                  entry.pullRequest === undefined
                    ? undefined
                    : getDesktopPullRequestUrl(entry.pullRequest);
                return (
                  <li className={tw('mt-2')} key={entry.text}>
                    <span className={tw('text-secondary')}>
                      {topicLabel(entry.topic, i18n)} ·{' '}
                    </span>
                    {entry.text}
                    {url ? (
                      <span>
                        {' '}
                        <a href={url} target="_blank" rel="noreferrer">
                          {i18n('icu:desktopReleaseHistoryPullRequest', {
                            number: String(entry.pullRequest),
                          })}
                        </a>
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      case 'empty':
        return <p>{i18n('icu:desktopReleaseHistoryEmpty')}</p>;
      case 'development':
        return <p>{i18n('icu:desktopReleaseHistoryDevelopment')}</p>;
      case 'unavailable':
        return <p>{i18n('icu:desktopReleaseHistoryUnavailable')}</p>;
      default:
        return null;
    }
  })();

  return (
    <AxoDialog.Root open onOpenChange={hideWhatsNewModal}>
      <AxoDialog.Content size="sm" escape="cancel-is-noop">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n('icu:desktopReleaseHistoryTitle')}
          </AxoDialog.Title>
          <AxoDialog.Close />
        </AxoDialog.Header>
        <AxoDialog.Body>
          <AxoDialog.Description>
            {i18n('icu:desktopReleaseHistoryDescription')}
          </AxoDialog.Description>
          {highlightNode}
          <section className={tw('mt-4')}>
            <h3 className={tw('text-primary')}>
              {i18n('icu:desktopReleaseHistoryReleases')}
            </h3>
            <div className={tw('mt-2', 'flex', 'flex-col', 'gap-2')}>
              {releases.map(release => {
                const isExpanded = expandedVersions.has(release.version);
                const contentId = `desktop-release-${release.version.replaceAll('.', '-')}`;
                return (
                  <section key={release.version}>
                    <AxoButton.Root
                      variant="implied-secondary"
                      size="md"
                      width="full"
                      arrow={isExpanded ? 'collapse' : 'expand'}
                      expanded={isExpanded}
                      controls={contentId}
                      onClick={() => {
                        setExpandedVersions(previous => {
                          const next = new Set(previous);
                          if (next.has(release.version)) {
                            next.delete(release.version);
                          } else {
                            next.add(release.version);
                          }
                          return next;
                        });
                      }}
                    >
                      {moment.utc(release.publishedAt).format('LL')} ·{' '}
                      {release.version}
                    </AxoButton.Root>
                    {isExpanded ? (
                      <div id={contentId} className={tw('ms-2', 'mt-2')}>
                        {release.entries.length === 0 ? (
                          <p>{i18n('icu:desktopReleaseHistoryEmpty')}</p>
                        ) : (
                          <ul className={tw('ms-4', 'list-disc')}>
                            {release.entries.map(entry => {
                              const url =
                                entry.pullRequest === undefined
                                  ? undefined
                                  : getDesktopPullRequestUrl(entry.pullRequest);
                              return (
                                <li className={tw('mt-2')} key={entry.text}>
                                  <span className={tw('text-secondary')}>
                                    {topicLabel(entry.topic, i18n)} ·{' '}
                                  </span>
                                  {entry.text}
                                  {url ? (
                                    <span>
                                      {' '}
                                      <a
                                        href={url}
                                        target="_blank"
                                        rel="noreferrer"
                                      >
                                        {i18n(
                                          'icu:desktopReleaseHistoryPullRequest',
                                          { number: String(entry.pullRequest) }
                                        )}
                                      </a>
                                    </span>
                                  ) : null}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>
          </section>
        </AxoDialog.Body>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}
