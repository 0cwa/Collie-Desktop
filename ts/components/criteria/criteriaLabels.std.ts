// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

export const fields = {
  'chat.type': 'icu:CollieCriteria__fields_chat_type',
  'chat.title': 'icu:CollieCriteria__fields_chat_title',
  'chat.groupMemberCount': 'icu:CollieCriteria__fields_chat_groupMemberCount',
  'chat.isUnread': 'icu:CollieCriteria__fields_chat_isUnread',
  'chat.hasUnreadMention': 'icu:CollieCriteria__fields_chat_hasUnreadMention',
  'chat.isMuted': 'icu:CollieCriteria__fields_chat_isMuted',
  'chat.isPinned': 'icu:CollieCriteria__fields_chat_isPinned',
  'chat.isInContacts': 'icu:CollieCriteria__fields_chat_isInContacts',
  'chat.hasDisappearingTimer':
    'icu:CollieCriteria__fields_chat_hasDisappearingTimer',
  'chat.inFolder': 'icu:CollieCriteria__fields_chat_inFolder',
  'story.sourceContextType':
    'icu:CollieCriteria__fields_story_sourceContextType',
  'story.immediateSender': 'icu:CollieCriteria__fields_story_immediateSender',
  'story.sourceGroup': 'icu:CollieCriteria__fields_story_sourceGroup',
  'story.senderInDistributionList':
    'icu:CollieCriteria__fields_story_senderInDistributionList',
  'story.originType': 'icu:CollieCriteria__fields_story_originType',
  'story.hopCount': 'icu:CollieCriteria__fields_story_hopCount',
  'story.corroboratingFriendCount':
    'icu:CollieCriteria__fields_story_corroboratingFriendCount',
  'story.tags': 'icu:CollieCriteria__fields_story_tags',
  'story.sharingPreference':
    'icu:CollieCriteria__fields_story_sharingPreference',
  'story.hasCollieMetadata':
    'icu:CollieCriteria__fields_story_hasCollieMetadata',
  'story.hasLocation': 'icu:CollieCriteria__fields_story_hasLocation',
  'story.locationPrecision':
    'icu:CollieCriteria__fields_story_locationPrecision',
  'story.hasDirectionArrow':
    'icu:CollieCriteria__fields_story_hasDirectionArrow',
  'story.geoArea': 'icu:CollieCriteria__fields_story_geoArea',
  'story.format': 'icu:CollieCriteria__fields_story_format',
  'story.text': 'icu:CollieCriteria__fields_story_text',
  'story.remainingHours': 'icu:CollieCriteria__fields_story_remainingHours',
} as const;

export const operators = {
  has_any: 'icu:CollieCriteria__operators_has_any',
  has_all: 'icu:CollieCriteria__operators_has_all',
  has_none: 'icu:CollieCriteria__operators_has_none',
  is_empty: 'icu:CollieCriteria__operators_is_empty',
  is_not_empty: 'icu:CollieCriteria__operators_is_not_empty',
  is: 'icu:CollieCriteria__operators_is',
  is_not: 'icu:CollieCriteria__operators_is_not',
  is_any_of: 'icu:CollieCriteria__operators_is_any_of',
  gte: 'icu:CollieCriteria__operators_gte',
  lte: 'icu:CollieCriteria__operators_lte',
  between: 'icu:CollieCriteria__operators_between',
  eq: 'icu:CollieCriteria__operators_eq',
  is_true: 'icu:CollieCriteria__operators_is_true',
  is_false: 'icu:CollieCriteria__operators_is_false',
  within_area: 'icu:CollieCriteria__operators_within_area',
  outside_area: 'icu:CollieCriteria__operators_outside_area',
  contains: 'icu:CollieCriteria__operators_contains',
  not_contains: 'icu:CollieCriteria__operators_not_contains',
} as const;

export const sorts = {
  default: 'icu:CollieCriteria__sorts_default',
  lastActivity: 'icu:CollieCriteria__sorts_lastActivity',
  unreadFirst: 'icu:CollieCriteria__sorts_unreadFirst',
  alphabetical: 'icu:CollieCriteria__sorts_alphabetical',
  groupSize: 'icu:CollieCriteria__sorts_groupSize',
  newest: 'icu:CollieCriteria__sorts_newest',
  soonestExpiring: 'icu:CollieCriteria__sorts_soonestExpiring',
  mostFriendsShared: 'icu:CollieCriteria__sorts_mostFriendsShared',
  nearestToArea: 'icu:CollieCriteria__sorts_nearestToArea',
} as const;

export const scopes = {
  original_only: 'icu:CollieCriteria__scopes_original_only',
  original_and_sender: 'icu:CollieCriteria__scopes_original_and_sender',
  all_shared: 'icu:CollieCriteria__scopes_all_shared',
  private_only: 'icu:CollieCriteria__scopes_private_only',
} as const;

export const enumLabels = {
  direct: 'icu:CollieCriteria__enumLabels_direct',
  group: 'icu:CollieCriteria__enumLabels_group',
  note_to_self: 'icu:CollieCriteria__enumLabels_note_to_self',
  direct_friend: 'icu:CollieCriteria__enumLabels_direct_friend',
  original: 'icu:CollieCriteria__enumLabels_original',
  repost: 'icu:CollieCriteria__enumLabels_repost',
  allow: 'icu:CollieCriteria__enumLabels_allow',
  unspecified: 'icu:CollieCriteria__enumLabels_unspecified',
  request_not_to: 'icu:CollieCriteria__enumLabels_request_not_to',
  exact: 'icu:CollieCriteria__enumLabels_exact',
  approximate: 'icu:CollieCriteria__enumLabels_approximate',
  photo: 'icu:CollieCriteria__enumLabels_photo',
  video: 'icu:CollieCriteria__enumLabels_video',
  text: 'icu:CollieCriteria__enumLabels_text',
} as const;
