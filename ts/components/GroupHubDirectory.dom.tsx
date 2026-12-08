// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState, type JSX } from 'react';
import { AxoCheckbox } from '../axo/AxoCheckbox.dom.tsx';
import { AxoDialog } from '../axo/dialogs/AxoDialog.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import type { LocalizerType } from '../types/I18N.std.ts';
import { drop } from '../util/drop.std.ts';
import {
  formatGroupHubDirectory,
  type DirectoryGroup,
  type DirectorySelection,
} from '../util/groupHubDirectory.std.ts';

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
  const rowIdPrefix = useId();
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
      <AxoDialog.Content size="md" escape="cancel-is-noop">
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
        <div className={tw('shrink-0 px-4 pb-2')}>
          <AxoDialog.Description>
            <p className={tw('type-body-small text-secondary')}>
              {i18n(
                isPublishing
                  ? 'icu:PublishedGroupHub__Audience'
                  : 'icu:GroupHubDirectory__Audience',
                {
                  groupName: generalName,
                }
              )}
            </p>
          </AxoDialog.Description>
        </div>
        <AxoDialog.Body padding="sm" scrollbarWidth="thin" maxHeight={400}>
          {preview === undefined ? (
            <div className={tw('flex flex-col gap-0.5')}>
              {Array.from(groups, ([id, group]) => {
                const isSelected = choices.has(id);
                const groupCheckboxId = `${rowIdPrefix}-group-${id}`;
                const groupLabelId = `${groupCheckboxId}-label`;
                const linkCheckboxId = `${rowIdPrefix}-link-${id}`;
                const linkLabelId = `${linkCheckboxId}-label`;
                return (
                  <div key={id} className={tw('flex flex-col')}>
                    <label
                      htmlFor={groupCheckboxId}
                      className={tw(
                        'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors',
                        'hover:bg-primary',
                        isSelected && 'bg-primary'
                      )}
                    >
                      <AxoCheckbox.Root
                        id={groupCheckboxId}
                        labelledby={groupLabelId}
                        variant="round"
                        checked={isSelected}
                        onCheckedChange={checked =>
                          updateChoice(id, checked ? false : undefined)
                        }
                      />
                      <span
                        id={groupLabelId}
                        className={tw(
                          'min-w-0 flex-1 type-body-medium font-medium wrap-anywhere text-primary'
                        )}
                      >
                        {group.name}
                      </span>
                    </label>
                    {isSelected && group.enabledInviteLink && (
                      <label
                        htmlFor={linkCheckboxId}
                        className={tw(
                          'ms-8 flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 transition-colors hover:bg-primary'
                        )}
                      >
                        <AxoCheckbox.Root
                          id={linkCheckboxId}
                          labelledby={linkLabelId}
                          variant="square"
                          checked={choices.get(id) === true}
                          onCheckedChange={checked => updateChoice(id, checked)}
                        />
                        <span
                          id={linkLabelId}
                          className={tw(
                            'min-w-0 flex-1 type-body-small wrap-anywhere text-secondary'
                          )}
                        >
                          {i18n('icu:GroupHubDirectory__IncludeInviteLink', {
                            groupName: group.name,
                          })}
                        </span>
                      </label>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p
              data-testid="GroupHubDirectory__Preview"
              className={tw(
                'rounded-xl border border-secondary bg-control p-3 type-body-small break-all whitespace-pre-wrap text-primary'
              )}
            >
              {preview}
            </p>
          )}
          {(isStale || stageFailed) && (
            <p
              role="alert"
              className={tw('mt-3 px-2 type-body-small text-destructive')}
            >
              {i18n(isStale ? 'icu:GroupHubDirectory__Stale' : submitFailure)}
            </p>
          )}
          {isPublishing && !preview && selection.length > 0 && !currentText && (
            <p
              role="status"
              className={tw('mt-3 px-2 type-body-small text-secondary')}
            >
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
                pending={isStaging}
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
