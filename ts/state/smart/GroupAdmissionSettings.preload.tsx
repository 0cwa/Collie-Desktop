// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { useMemo, useState, type ReactNode } from 'react';
import { useSelector } from 'react-redux';
import {
  GroupAdmissionSettings,
  type GroupAdmissionPerson,
} from '../../components/collie/GroupAdmissionSettings.dom.tsx';
import type { GroupAdmissionAddResult } from '../../components/collie/GroupAdmissionPeoplePicker.dom.tsx';
import { createLogger } from '../../logging/log.std.ts';
import { calling } from '../../services/calling.preload.ts';
import * as Errors from '../../types/errors.std.ts';
import type { AciString } from '../../types/ServiceId.std.ts';
import { ToastType } from '../../types/Toast.std.ts';
import { drop } from '../../util/drop.std.ts';
import {
  addGroupAdmissionAllowedPeople,
  GroupAdmissionSelectionChangedError,
  removeGroupAdmissionAllowedPerson,
  setGroupAdmissionMode,
  type GroupAdmissionSelection,
} from '../../util/groupAdmission.preload.ts';
import {
  getEligibleInviterAci,
  getGroupAdmissionSettings,
  type GroupAdmissionMode,
} from '../../util/groupAdmission.std.ts';
import { isConversationEverUnregistered } from '../../util/isConversationEverUnregistered.std.ts';
import { isReservedConversation } from '../../util/isReservedConversation.dom.ts';
import { isGroupV2 } from '../../util/whatTypeOfConversation.dom.ts';
import type { ConversationType } from '../ducks/conversations.preload.ts';
import { useToastActions } from '../ducks/toast.dom.ts';
import { getPreferredBadgeSelector } from '../selectors/badges.std.ts';
import {
  getCandidateContactsForNewGroup,
  getConversationsByServiceId,
} from '../selectors/conversations.dom.ts';
import { getItems } from '../selectors/items.dom.ts';
import { getIntl, getTheme, getUserACI } from '../selectors/user.std.ts';

const log = createLogger('GroupAdmissionSettings');

function getEligibleAci(person: ConversationType): AciString | undefined {
  return getEligibleInviterAci({
    isIndividual: person.type === 'direct',
    isMe: person.isMe,
    isBlocked: person.isBlocked ?? false,
    isHidden: person.removalStage != null,
    isUnregistered: isConversationEverUnregistered(person),
    isReserved: isReservedConversation(person),
    serviceId: person.serviceId,
  });
}

function refreshGroups(isReviewOn: boolean): void {
  const controller = window.ConversationController;
  for (const conversation of controller.getAll()) {
    if (!isGroupV2(conversation.attributes)) {
      continue;
    }
    if (isReviewOn) {
      conversation.cancelPendingTyping();
      try {
        calling.disconnectHeldGroupCall(conversation.id);
      } catch (error) {
        log.error('Could not disconnect group call', Errors.toLogFormat(error));
      }
    }
    controller.conversationUpdated(conversation, conversation.attributes);
  }
}

export function SmartGroupAdmissionSettings(): ReactNode {
  const i18n = useSelector(getIntl);
  const theme = useSelector(getTheme);
  const ourAci = useSelector(getUserACI);
  const getPreferredBadge = useSelector(getPreferredBadgeSelector);
  const contacts = useSelector(getCandidateContactsForNewGroup);
  const conversationsByServiceId = useSelector(getConversationsByServiceId);
  const document = useSelector(getItems).groupAdmission;
  const { showToast } = useToastActions();
  const [isSaving, setIsSaving] = useState(false);

  const { mode, allowedPeople } = getGroupAdmissionSettings(
    document?.ownerAci === ourAci ? document : undefined
  );

  const people = useMemo(() => {
    const collator = new Intl.Collator();
    return allowedPeople
      .map((aci): GroupAdmissionPerson => {
        const conversation = conversationsByServiceId[aci];
        return {
          aci,
          conversation,
          isEligible:
            conversation != null && getEligibleAci(conversation) === aci,
        };
      })
      .sort(
        (a, b) =>
          collator.compare(
            a.conversation?.title ?? '',
            b.conversation?.title ?? ''
          ) || collator.compare(a.aci, b.aci)
      );
  }, [allowedPeople, conversationsByServiceId]);

  const candidates = useMemo(() => {
    const chosen = new Set(allowedPeople);
    return contacts.filter(contact => {
      const aci = getEligibleAci(contact);
      return aci != null && !chosen.has(aci);
    });
  }, [allowedPeople, contacts]);

  async function save(change: () => Promise<void>): Promise<void> {
    setIsSaving(true);
    try {
      await change();
    } catch (error) {
      log.error('Could not update group admission', Errors.toLogFormat(error));
      showToast({ toastType: ToastType.Error });
    }
    setIsSaving(false);
  }

  function onModeChange(nextMode: GroupAdmissionMode): void {
    drop(
      save(async () => {
        if (await setGroupAdmissionMode(nextMode)) {
          refreshGroups(nextMode !== 'SIGNAL_DEFAULT');
        }
      })
    );
  }

  async function onAdd(
    selections: ReadonlyArray<GroupAdmissionSelection>
  ): Promise<GroupAdmissionAddResult> {
    try {
      await addGroupAdmissionAllowedPeople(selections);
      return 'added';
    } catch (error) {
      if (error instanceof GroupAdmissionSelectionChangedError) {
        return 'identity-changed';
      }
      log.error('Could not add chosen people', Errors.toLogFormat(error));
      return 'save-failed';
    }
  }

  return (
    <GroupAdmissionSettings
      i18n={i18n}
      theme={theme}
      getPreferredBadge={getPreferredBadge}
      mode={mode}
      people={people}
      candidates={candidates}
      isSaving={isSaving}
      onModeChange={onModeChange}
      onAdd={onAdd}
      onRemovePerson={aci =>
        drop(save(() => removeGroupAdmissionAllowedPerson(aci)))
      }
    />
  );
}
