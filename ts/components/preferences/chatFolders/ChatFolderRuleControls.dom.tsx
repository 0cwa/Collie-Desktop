// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { useId, type JSX, type ReactNode } from 'react';
import { AxoTextField } from '../../../axo/fields/AxoTextField.dom.tsx';
import { AxoItem } from '../../../axo/items/AxoItem.dom.tsx';
import { AxoList } from '../../../axo/items/AxoList.dom.tsx';
import { AxoRadioGroupList } from '../../../axo/items/AxoRadioGroupList.dom.tsx';
import { AxoSwitchItem } from '../../../axo/items/AxoSwitchItem.dom.tsx';
import { tw } from '../../../axo/tw.dom.tsx';
import type { GroupSizeRule } from '../../../types/ChatFolder.std.ts';
import type { LocalizerType } from '../../../types/I18N.std.ts';
import { parseGroupSizeRule } from '../../../types/SmartChatFolders.std.ts';
import { missingCaseError } from '../../../util/missingCaseError.std.ts';
import { CollieSettingTitle } from '../../collie/CollieSettingTitle.dom.tsx';
import { I18n } from '../../I18n.dom.tsx';

export type GroupRuleDraft = Readonly<{
  mode: 'none' | 'all' | 'small' | 'large' | 'range';
  minimum: string;
  maximum: string;
}>;

export function getGroupRuleDraft(
  enabled: boolean,
  rule: GroupSizeRule | null
): GroupRuleDraft {
  if (rule == null) {
    return { mode: enabled ? 'all' : 'none', minimum: '', maximum: '' };
  }
  const { minMembers, maxMembers } = rule;
  let mode: GroupRuleDraft['mode'] = 'range';
  if (minMembers == null) {
    mode = 'small';
  } else if (maxMembers == null) {
    mode = 'large';
  }
  return {
    mode,
    minimum: minMembers?.toString() ?? '',
    maximum: maxMembers?.toString() ?? '',
  };
}

export function getGroupRule(
  draft: GroupRuleDraft
): GroupSizeRule | null | undefined {
  switch (draft.mode) {
    case 'none':
    case 'all':
      return null;
    case 'small':
      return draft.maximum === ''
        ? undefined
        : parseGroupSizeRule('', draft.maximum);
    case 'large':
      return draft.minimum === ''
        ? undefined
        : parseGroupSizeRule(draft.minimum, '');
    case 'range':
      return parseGroupSizeRule(draft.minimum, draft.maximum);
    default:
      throw missingCaseError(draft.mode);
  }
}

export function ChatFolderRuleControls({
  i18n,
  direct,
  group,
  counts,
  headerAction,
  onDirectChange,
  onGroupChange,
}: Readonly<{
  i18n: LocalizerType;
  direct: boolean;
  group: GroupRuleDraft;
  counts: { direct: number; groups: number } | null;
  headerAction?: ReactNode;
  onDirectChange: (value: boolean) => void;
  onGroupChange: (value: GroupRuleDraft) => void;
}>): JSX.Element {
  const errorId = useId();
  const minimumId = useId();
  const maximumId = useId();
  const invalid = counts == null;

  const options = [
    ['none', i18n('icu:SmartChatTabs__None')],
    ['all', i18n('icu:SmartChatTabs__AllGroups')],
    ['small', i18n('icu:SmartChatTabs__SmallGroups')],
    ['large', i18n('icu:SmartChatTabs__LargeGroups')],
    ['range', i18n('icu:SmartChatTabs__CustomRange')],
  ] as const;

  function handleModeChange(value: string): void {
    const mode = options.find(([optionValue]) => optionValue === value)?.[0];
    if (mode != null) {
      onGroupChange({
        mode,
        minimum: mode === 'large' ? group.minimum || '7' : group.minimum,
        maximum: mode === 'small' ? group.maximum || '6' : group.maximum,
      });
    }
  }

  const minimumField = (
    <span className={tw('inline-block w-24 align-middle')}>
      <AxoTextField.Root
        id={minimumId}
        value={group.minimum}
        onValueChange={minimum => onGroupChange({ ...group, minimum })}
        maxGraphemes={6}
        maxBytes={24}
      >
        <AxoTextField.Input
          placeholder={i18n('icu:CollieCriteria__NumberPlaceholder')}
          inputMode="numeric"
          tabularNums
        />
      </AxoTextField.Root>
    </span>
  );

  const maximumField = (
    <span className={tw('inline-block w-24 align-middle')}>
      <AxoTextField.Root
        id={maximumId}
        value={group.maximum}
        onValueChange={maximum => onGroupChange({ ...group, maximum })}
        maxGraphemes={6}
        maxBytes={24}
      >
        <AxoTextField.Input
          placeholder={i18n('icu:CollieCriteria__NumberPlaceholder')}
          inputMode="numeric"
          tabularNums
        />
      </AxoTextField.Root>
    </span>
  );

  return (
    <section
      className={tw(
        'flex min-w-0 flex-col gap-4 border-b border-secondary px-6 py-4'
      )}
    >
      <div className={tw('flex flex-wrap items-center justify-between gap-2')}>
        <h2 className={tw('type-body-medium font-semibold text-primary')}>
          <CollieSettingTitle>
            {i18n('icu:SmartChatTabs__AutomaticRules')}
          </CollieSettingTitle>
        </h2>
        {headerAction}
      </div>

      <AxoList.Root>
        <AxoList.Body>
          <AxoItem.Group>
            <AxoSwitchItem.Root
              label={
                <CollieSettingTitle>
                  {i18n('icu:SmartChatTabs__DirectMessages')}
                </CollieSettingTitle>
              }
              checked={direct}
              onCheckedChange={onDirectChange}
            />
          </AxoItem.Group>
        </AxoList.Body>
      </AxoList.Root>

      <AxoRadioGroupList.Root
        title={
          <CollieSettingTitle>
            {i18n('icu:SmartChatTabs__GroupChats')}
          </CollieSettingTitle>
        }
        value={group.mode}
        onValueChange={handleModeChange}
      >
        {options.map(([value, name]) => (
          <AxoRadioGroupList.Item key={value} value={value}>
            <AxoRadioGroupList.Label>{name}</AxoRadioGroupList.Label>
          </AxoRadioGroupList.Item>
        ))}
      </AxoRadioGroupList.Root>

      {(group.mode === 'small' ||
        group.mode === 'large' ||
        group.mode === 'range') && (
        <div
          className={tw(
            'rounded-2xl border border-secondary bg-surface-card p-3.5 type-body-medium text-primary'
          )}
        >
          {group.mode === 'small' && (
            <div className={tw('flex flex-wrap items-center gap-2')}>
              <label htmlFor={maximumId} className={tw('sr-only')}>
                {i18n('icu:SmartChatTabs__Maximum')}
              </label>
              <I18n
                i18n={i18n}
                id="icu:SmartChatTabs__UpToMembers"
                components={{ input: maximumField }}
              />
            </div>
          )}
          {group.mode === 'large' && (
            <div className={tw('flex flex-wrap items-center gap-2')}>
              <label htmlFor={minimumId} className={tw('sr-only')}>
                {i18n('icu:SmartChatTabs__Minimum')}
              </label>
              <I18n
                i18n={i18n}
                id="icu:SmartChatTabs__AtLeastMembers"
                components={{ input: minimumField }}
              />
            </div>
          )}
          {group.mode === 'range' && (
            <div className={tw('flex flex-wrap items-center gap-4')}>
              <div className={tw('flex items-center gap-2')}>
                <label
                  htmlFor={minimumId}
                  className={tw('type-body-small font-medium text-secondary')}
                >
                  {i18n('icu:SmartChatTabs__Minimum')}
                </label>
                {minimumField}
              </div>
              <div className={tw('flex items-center gap-2')}>
                <label
                  htmlFor={maximumId}
                  className={tw('type-body-small font-medium text-secondary')}
                >
                  {i18n('icu:SmartChatTabs__Maximum')}
                </label>
                {maximumField}
              </div>
            </div>
          )}
        </div>
      )}

      <p
        role="status"
        id={errorId}
        className={tw(
          'px-1 type-body-small tabular-nums',
          invalid ? 'font-medium text-destructive' : 'text-secondary'
        )}
      >
        {counts == null
          ? i18n('icu:SmartChatTabs__InvalidGroupSize')
          : i18n('icu:SmartChatTabs__MatchCount', {
              count: counts.direct + counts.groups,
              ...counts,
            })}
      </p>
    </section>
  );
}
