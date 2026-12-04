// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { useId, type JSX } from 'react';
import { AxoSwitch } from '../../../axo/AxoSwitch.dom.tsx';
import { tw } from '../../../axo/tw.dom.tsx';
import type { GroupSizeRule } from '../../../types/ChatFolder.std.ts';
import type { LocalizerType } from '../../../types/I18N.std.ts';
import { parseGroupSizeRule } from '../../../types/SmartChatFolders.std.ts';
import { missingCaseError } from '../../../util/missingCaseError.std.ts';
import { I18n } from '../../I18n.dom.tsx';
import { SettingsControl, SettingsRow } from '../../PreferencesUtil.dom.tsx';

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
  onDirectChange,
  onGroupChange,
}: Readonly<{
  i18n: LocalizerType;
  direct: boolean;
  group: GroupRuleDraft;
  counts: { direct: number; groups: number } | null;
  onDirectChange: (value: boolean) => void;
  onGroupChange: (value: GroupRuleDraft) => void;
}>): JSX.Element {
  const errorId = useId();
  const selectId = useId();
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
  const numberClass = tw(
    'w-20 rounded-md border border-secondary bg-primary p-1.5 text-primary'
  );
  const minimumInput = (
    <input
      id={minimumId}
      className={numberClass}
      inputMode="numeric"
      value={group.minimum}
      aria-invalid={invalid}
      aria-describedby={invalid ? errorId : undefined}
      aria-label={i18n('icu:SmartChatTabs__Minimum')}
      onChange={event =>
        onGroupChange({ ...group, minimum: event.currentTarget.value })
      }
    />
  );
  const maximumInput = (
    <input
      id={maximumId}
      className={numberClass}
      inputMode="numeric"
      value={group.maximum}
      aria-invalid={invalid}
      aria-describedby={invalid ? errorId : undefined}
      aria-label={i18n('icu:SmartChatTabs__Maximum')}
      onChange={event =>
        onGroupChange({ ...group, maximum: event.currentTarget.value })
      }
    />
  );
  return (
    <SettingsRow title={i18n('icu:SmartChatTabs__AutomaticRules')}>
      <SettingsControl
        left={i18n('icu:SmartChatTabs__DirectMessages')}
        right={
          <AxoSwitch.Root
            label={i18n('icu:SmartChatTabs__DirectMessages')}
            checked={direct}
            onCheckedChange={onDirectChange}
          />
        }
      />
      <SettingsControl
        left={
          <label htmlFor={selectId}>
            {i18n('icu:SmartChatTabs__GroupChats')}
          </label>
        }
        right={
          <select
            id={selectId}
            className={tw(
              'rounded-md border border-secondary bg-primary p-1.5 text-primary'
            )}
            value={group.mode}
            onChange={event => {
              const mode = options.find(
                ([value]) => value === event.currentTarget.value
              )?.[0];
              if (mode != null) {
                onGroupChange({
                  mode,
                  minimum:
                    mode === 'large' ? group.minimum || '7' : group.minimum,
                  maximum:
                    mode === 'small' ? group.maximum || '6' : group.maximum,
                });
              }
            }}
          >
            {options.map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        }
      />
      <div className="Preferences__padding">
        {group.mode === 'small' && (
          <I18n
            i18n={i18n}
            id="icu:SmartChatTabs__UpToMembers"
            components={{ input: maximumInput }}
          />
        )}
        {group.mode === 'large' && (
          <I18n
            i18n={i18n}
            id="icu:SmartChatTabs__AtLeastMembers"
            components={{ input: minimumInput }}
          />
        )}
        {group.mode === 'range' && (
          <div className={tw('flex flex-wrap gap-3')}>
            <label htmlFor={minimumId}>
              {i18n('icu:SmartChatTabs__Minimum')} {minimumInput}
            </label>
            <label htmlFor={maximumId}>
              {i18n('icu:SmartChatTabs__Maximum')} {maximumInput}
            </label>
          </div>
        )}
        <p role="status" id={errorId} className="Preferences__description">
          {counts == null
            ? i18n('icu:SmartChatTabs__InvalidGroupSize')
            : i18n('icu:SmartChatTabs__MatchCount', {
                count: counts.direct + counts.groups,
                ...counts,
              })}
        </p>
      </div>
    </SettingsRow>
  );
}
