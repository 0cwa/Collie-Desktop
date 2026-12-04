// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type JSX } from 'react';
import { AxoDialog } from '../axo/dialogs/AxoDialog.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import type { LocalizerType } from '../types/I18N.std.ts';
import { drop } from '../util/drop.std.ts';
import {
  formatGroupHubDirectory,
  type DirectoryGroup,
  type DirectorySelection,
} from '../util/groupHubDirectory.std.ts';
import { Checkbox } from './Checkbox.dom.tsx';

type Submit = (
  selection: ReadonlyArray<DirectorySelection>,
  preview: string
) => Promise<boolean>;

type Props = Readonly<{
  i18n: LocalizerType;
  generalName: string;
  groups: ReadonlyMap<string, DirectoryGroup>;
  submit: Submit;
  onClose: () => void;
}> &
  Readonly<
    | { mode: 'share' }
    | {
        mode: 'publish';
        formatPreview: (
          selection: ReadonlyArray<DirectorySelection>,
          priorPreview: string | undefined
        ) => string | undefined;
      }
  >;

export function GroupHubDirectory(props: Props): JSX.Element {
  const { i18n, generalName, groups, submit, onClose } = props;
  const isPublishing = props.mode === 'publish';
  const [choices, setChoices] = useState<ReadonlyMap<string, boolean>>(
    new Map()
  );
  const [preview, setPreview] = useState<string>();
  const [isStaging, setIsStaging] = useState(false);
  const [stageFailed, setStageFailed] = useState(false);
  const selection = Array.from(groups).flatMap(([groupId, group]) =>
    choices.has(groupId)
      ? [
          {
            groupId,
            includeInviteLink:
              Boolean(group.enabledInviteLink) && choices.get(groupId) === true,
          },
        ]
      : []
  );
  const currentText =
    props.mode === 'publish'
      ? props.formatPreview(selection, preview)
      : formatGroupHubDirectory(
          i18n('icu:GroupHubDirectory__Heading', { groupName: generalName }),
          groups,
          selection
        );
  const isStale = preview !== undefined && preview !== currentText;

  function updateChoice(
    groupId: string,
    includeInviteLink: boolean | undefined
  ) {
    setChoices(previous => {
      const next = new Map(previous);
      if (includeInviteLink === undefined) {
        next.delete(groupId);
      } else {
        next.set(groupId, includeInviteLink);
      }
      return next;
    });
  }

  async function stage() {
    if (!preview || isStale || isStaging) {
      return;
    }

    setIsStaging(true);
    setStageFailed(false);
    const staged = await submit(selection, preview).catch(() => false);
    setIsStaging(false);
    if (staged) {
      onClose();
    } else {
      setStageFailed(true);
    }
  }

  const submitFailure = isPublishing
    ? 'icu:PublishedGroupHub__PublishFailed'
    : 'icu:GroupHubDirectory__StageFailed';

  return (
    <AxoDialog.Root
      open
      onOpenChange={open => {
        if (!open && !isStaging) {
          onClose();
        }
      }}
    >
      <AxoDialog.Content size="sm" escape="cancel-is-noop">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n(
              isPublishing
                ? 'icu:PublishedGroupHub__Publish'
                : 'icu:GroupHubDirectory__Title'
            )}
          </AxoDialog.Title>
          <AxoDialog.Close />
        </AxoDialog.Header>
        <AxoDialog.Body>
          <AxoDialog.Description>
            {i18n(
              isPublishing
                ? 'icu:PublishedGroupHub__Audience'
                : 'icu:GroupHubDirectory__Audience',
              {
                groupName: generalName,
              }
            )}
          </AxoDialog.Description>
          {preview === undefined ? (
            <div className={tw('max-h-60 overflow-y-auto')}>
              {Array.from(groups, ([id, group]) => (
                <div key={id}>
                  <Checkbox
                    name={`group-name-${id}`}
                    label={group.name}
                    checked={choices.has(id)}
                    onChange={checked =>
                      updateChoice(id, checked ? false : undefined)
                    }
                  />
                  {choices.has(id) && group.enabledInviteLink && (
                    <div className={tw('ps-6')}>
                      <Checkbox
                        name={`invite-link-${id}`}
                        label={i18n(
                          'icu:GroupHubDirectory__IncludeInviteLink',
                          {
                            groupName: group.name,
                          }
                        )}
                        checked={choices.get(id) === true}
                        onChange={checked => updateChoice(id, checked)}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p
              data-testid="GroupHubDirectory__Preview"
              className={tw(
                'max-h-60 overflow-y-auto rounded-lg border border-secondary bg-control p-3 break-all whitespace-pre-wrap'
              )}
            >
              {preview}
            </p>
          )}
          {(isStale || stageFailed) && (
            <p role="status">
              {i18n(isStale ? 'icu:GroupHubDirectory__Stale' : submitFailure)}
            </p>
          )}
          {isPublishing && !preview && selection.length > 0 && !currentText && (
            <p role="status">
              {i18n('icu:PublishedGroupHub__PreviewUnavailable')}
            </p>
          )}
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions>
            <AxoDialog.Action
              variant="subtle-secondary"
              disabled={isStaging}
              onClick={
                preview === undefined
                  ? onClose
                  : () => {
                      setPreview(undefined);
                      setStageFailed(false);
                      setChoices(
                        previous =>
                          new Map(
                            Array.from(previous).filter(([id]) =>
                              groups.has(id)
                            )
                          )
                      );
                    }
              }
            >
              {i18n(preview === undefined ? 'icu:cancel' : 'icu:back')}
            </AxoDialog.Action>
            {preview === undefined ? (
              <AxoDialog.Action
                variant="strong-primary"
                disabled={currentText === undefined}
                onClick={() => setPreview(currentText)}
              >
                {i18n('icu:GroupHubDirectory__Preview')}
              </AxoDialog.Action>
            ) : (
              <AxoDialog.Action
                variant="strong-primary"
                disabled={isStaging || isStale}
                onClick={() => drop(stage())}
              >
                {i18n(
                  isPublishing
                    ? 'icu:PublishedGroupHub__Publish'
                    : 'icu:GroupHubDirectory__UseDraft'
                )}
              </AxoDialog.Action>
            )}
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}
