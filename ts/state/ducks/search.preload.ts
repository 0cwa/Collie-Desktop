// Copyright 2019 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import lodash from 'lodash';
import type { ReadonlyDeep } from 'type-fest';
import type { StateType as RootStateType } from '../reducer.preload.ts';
import { filterAndSortConversations } from '../../util/filterAndSortConversations.std.ts';
import type { ClientSearchResultMessageType } from '../../sql/Interface.std.ts';
import { DataReader } from '../../sql/Client.preload.ts';
import { makeLookup } from '../../util/makeLookup.std.ts';
import { isNotNil } from '../../util/isNotNil.std.ts';
import type { ServiceIdString } from '../../types/ServiceId.std.ts';
import type { BoundActionCreatorsMapObject } from '../../hooks/useBoundActions.std.ts';
import { useBoundActions } from '../../hooks/useBoundActions.std.ts';

import type {
  ConversationType,
  ConversationUnloadedActionType,
  MessageDeletedActionType,
  RemoveAllConversationsActionType,
  TargetedConversationChangedActionType,
  ShowArchivedConversationsActionType,
  MessageType,
  ConversationLookupType,
} from './conversations.preload.ts';
import {
  getFilterByUnread,
  getIsActivelySearching,
  getQuery,
  getSearchConversation,
} from '../selectors/search.preload.ts';
import { getAllConversations } from '../selectors/conversations.dom.ts';
import {
  getIntl,
  getRegionCode,
  getUserConversationId,
} from '../selectors/user.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import {
  CONVERSATION_UNLOADED,
  TARGETED_CONVERSATION_CHANGED,
} from './conversations.preload.ts';
import { removeDiacritics } from '../../util/removeDiacritics.std.ts';
import { createLogger } from '../../logging/log.std.ts';
import { searchConversationTitles } from '../../util/searchConversationTitles.std.ts';
import { isDirectConversation } from '../../util/whatTypeOfConversation.dom.ts';
import { isConversationSMSOnly } from '../../util/isConversationSMSOnly.std.ts';
import { isConversationUnread } from '../../util/countUnreadStats.std.ts';
import { getSelectedConversationId } from '../selectors/nav.std.ts';
import type {
  AsyncStateThunk,
  StateDispatch,
  SyncStateThunk,
} from '../types.std.ts';

const { debounce, omit, reject } = lodash;

export function getLocalDateFilterTimestamp(
  value: string | undefined,
  inclusiveEnd: boolean
): number | undefined {
  if (!value) return undefined;
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return undefined;
  return new Date(
    Number(parts[1]),
    Number(parts[2]) - 1,
    Number(parts[3]) + (inclusiveEnd ? 1 : 0)
  ).getTime();
}

const log = createLogger('search');

const { searchMessages: dataSearchMessages } = DataReader;

// State

export type MessageSearchResultType = ReadonlyDeep<
  MessageType & {
    snippet?: string;
  }
>;

export type MessageSearchResultLookupType = ReadonlyDeep<{
  [id: string]: MessageSearchResultType;
}>;

export type SearchStateType = ReadonlyDeep<{
  startSearchCounter: number;
  messageSearchRequestCounter: number;
  searchConversationId?: string;
  globalSearch?: boolean;
  contactIds: Array<string>;
  conversationIds: Array<string>;
  query: string;
  filterByUnread: boolean;
  dateFrom?: string;
  dateThrough?: string;
  authorConversationId?: string;
  messageIds: Array<string>;
  // We do store message data to pass through the selector
  messageLookup: MessageSearchResultLookupType;
  targetedMessage?: string;
  // Loading state
  discussionsLoading: boolean;
  messagesLoading: boolean;
}>;

// Actions

type SearchMessagesResultsFulfilledActionType = ReadonlyDeep<{
  type: 'SEARCH_MESSAGES_RESULTS_FULFILLED';
  payload: {
    messages: Array<MessageSearchResultType>;
    query: string;
    messageSearchRequestCounter: number;
  };
}>;
type SearchDiscussionsResultsFulfilledActionType = ReadonlyDeep<{
  type: 'SEARCH_DISCUSSIONS_RESULTS_FULFILLED';
  payload: {
    conversationIds: Array<string>;
    contactIds: Array<string>;
    query: string;
  };
}>;
type UpdateSearchTermActionType = ReadonlyDeep<{
  type: 'SEARCH_UPDATE';
  payload: {
    query: string;
  };
}>;
type StartSearchActionType = ReadonlyDeep<{
  type: 'SEARCH_START';
  payload: null;
}>;
type ClearSearchQueryActionType = ReadonlyDeep<{
  type: 'SEARCH_QUERY_CLEAR';
  payload: null;
}>;
type ClearConversationSearchActionType = ReadonlyDeep<{
  type: 'CLEAR_CONVERSATION_SEARCH';
  payload: null;
}>;
type EndSearchActionType = ReadonlyDeep<{
  type: 'SEARCH_END';
  payload: null;
}>;
type EndConversationSearchActionType = ReadonlyDeep<{
  type: 'END_CONVERSATION_SEARCH';
  payload: null;
}>;
type SearchInConversationActionType = ReadonlyDeep<{
  type: 'SEARCH_IN_CONVERSATION';
  payload: { searchConversationId: string };
}>;

type UpdateFilterByUnreadActionType = ReadonlyDeep<{
  type: 'FILTER_BY_UNREAD_UPDATE';
  payload: { enabled: boolean };
}>;
type UpdateMessageSearchFiltersActionType = ReadonlyDeep<{
  type: 'SEARCH_MESSAGE_FILTERS_UPDATE';
  payload: {
    dateFrom?: string;
    dateThrough?: string;
    authorConversationId?: string;
  };
}>;

type RefreshSearchActionType = ReadonlyDeep<{
  type: 'SEARCH_REFRESH';
  payload: null;
}>;

type MaybeRemoveReadConversationsActionType = ReadonlyDeep<{
  type: 'MAYBE_REMOVE_READ_CONVERSATIONS';
  payload: {
    conversations: Array<ConversationType>;
    selectedConversationId: string | undefined;
  };
}>;

export type SearchActionType = ReadonlyDeep<
  | SearchMessagesResultsFulfilledActionType
  | SearchDiscussionsResultsFulfilledActionType
  | UpdateSearchTermActionType
  | StartSearchActionType
  | ClearSearchQueryActionType
  | ClearConversationSearchActionType
  | EndSearchActionType
  | EndConversationSearchActionType
  | SearchInConversationActionType
  | MessageDeletedActionType
  | RemoveAllConversationsActionType
  | TargetedConversationChangedActionType
  | ShowArchivedConversationsActionType
  | ConversationUnloadedActionType
  | UpdateFilterByUnreadActionType
  | UpdateMessageSearchFiltersActionType
  | RefreshSearchActionType
  | MaybeRemoveReadConversationsActionType
>;

// Action Creators

export const actions = {
  startSearch,
  clearSearchQuery,
  clearConversationSearch,
  endSearch,
  endConversationSearch,
  searchInConversation,
  updateSearchTerm,
  updateFilterByUnread,
  updateMessageSearchFilters,
  refreshSearch,
  maybeRemoveReadConversations,
  updateSearchResultsOnConversationUpdate,
};

export const useSearchActions = (): BoundActionCreatorsMapObject<
  typeof actions
> => useBoundActions(actions);

function startSearch(): SyncStateThunk<StartSearchActionType> {
  return (dispatch, getState) => {
    const wasSearchingInConversation =
      getState().search.searchConversationId != null;

    dispatch({
      type: 'SEARCH_START',
      payload: null,
    });

    if (wasSearchingInConversation) {
      doSearch({ dispatch, state: getState() });
    }
  };
}
function clearSearchQuery(): AsyncStateThunk<ClearSearchQueryActionType> {
  return async (dispatch, getState) => {
    dispatch({
      type: 'SEARCH_QUERY_CLEAR',
      payload: null,
    });

    doSearch({
      dispatch,
      state: getState(),
    });
  };
}
function clearConversationSearch(): ClearConversationSearchActionType {
  return {
    type: 'CLEAR_CONVERSATION_SEARCH',
    payload: null,
  };
}
function endSearch(): EndSearchActionType {
  return {
    type: 'SEARCH_END',
    payload: null,
  };
}
function endConversationSearch(): AsyncStateThunk<EndConversationSearchActionType> {
  return async (dispatch, getState) => {
    dispatch({
      type: 'END_CONVERSATION_SEARCH',
      payload: null,
    });

    doSearch({
      dispatch,
      state: getState(),
    });
  };
}
function searchInConversation(
  searchConversationId: string
): SearchInConversationActionType {
  return {
    type: 'SEARCH_IN_CONVERSATION',
    payload: { searchConversationId },
  };
}

function refreshSearch(): SyncStateThunk<RefreshSearchActionType> {
  return (dispatch, getState) => {
    const state = getState();

    if (!getIsActivelySearching(state)) {
      return;
    }

    dispatch({
      type: 'SEARCH_REFRESH',
      payload: null,
    });

    doSearch({
      dispatch,
      state: getState(),
    });
  };
}

export function updateSearchResultsOnConversationUpdate(
  oldConversationLookup: ConversationLookupType,
  updatedConversations: Array<ConversationType>
): SyncStateThunk<MaybeRemoveReadConversationsActionType> {
  return (dispatch, getState) => {
    const state = getState();

    if (!getIsActivelySearching(getState())) {
      return;
    }

    const someConversationsHaveNewMessages = updatedConversations.some(
      conversation => {
        const oldConversation = oldConversationLookup[conversation.id];

        return (
          !oldConversation ||
          oldConversation.lastMessageReceivedAt !==
            conversation.lastMessageReceivedAt
        );
      }
    );

    if (someConversationsHaveNewMessages) {
      dispatch(refreshSearch());
      // A new search will automatically remove read conversations
      return;
    }

    dispatch({
      type: 'MAYBE_REMOVE_READ_CONVERSATIONS',
      payload: {
        conversations: updatedConversations,
        selectedConversationId: getSelectedConversationId(state),
      },
    });
  };
}

function shouldRemoveConversationFromUnreadList(
  conversation: ConversationType,
  selectedConversationId: string | undefined,
  state: SearchStateType
): boolean {
  if (
    state.filterByUnread &&
    state.conversationIds.includes(conversation.id) &&
    conversation &&
    (selectedConversationId == null ||
      selectedConversationId !== conversation.id) &&
    !isConversationUnread(conversation, {
      activeProfile: undefined,
      includeMuted: 'force-exclude',
    })
  ) {
    return true;
  }

  return false;
}

export function maybeRemoveReadConversations(
  conversationIds: Array<string>
): SyncStateThunk<MaybeRemoveReadConversationsActionType> {
  return (dispatch, getState) => {
    const state = getState();
    const {
      conversations: { conversationLookup },
    } = state;
    const selectedConversationId = getSelectedConversationId(state);

    const conversations = conversationIds
      .map(id => conversationLookup[id])
      .filter(isNotNil);

    dispatch({
      type: 'MAYBE_REMOVE_READ_CONVERSATIONS',
      payload: {
        conversations,
        selectedConversationId,
      },
    });
  };
}

function updateFilterByUnread(
  filterByUnread: boolean
): SyncStateThunk<UpdateFilterByUnreadActionType> {
  return (dispatch, getState) => {
    dispatch({
      type: 'FILTER_BY_UNREAD_UPDATE',
      payload: {
        enabled: filterByUnread,
      },
    });

    doSearch({
      dispatch,
      state: getState(),
    });
  };
}

function updateMessageSearchFilters(filters: {
  dateFrom?: string;
  dateThrough?: string;
  authorConversationId?: string;
}): SyncStateThunk<UpdateMessageSearchFiltersActionType> {
  return (dispatch, getState) => {
    dispatch({ type: 'SEARCH_MESSAGE_FILTERS_UPDATE', payload: filters });
    doSearch({ dispatch, state: getState() });
  };
}

function updateSearchTerm(
  query: string
): SyncStateThunk<UpdateSearchTermActionType> {
  return (dispatch, getState) => {
    dispatch({
      type: 'SEARCH_UPDATE',
      payload: { query },
    });

    doSearch({
      dispatch,
      state: getState(),
    });
  };
}

const doSearch = debounce(
  ({
    dispatch,
    state,
  }: Readonly<{
    dispatch: StateDispatch<
      | SearchMessagesResultsFulfilledActionType
      | SearchDiscussionsResultsFulfilledActionType
    >;
    state: RootStateType;
  }>) => {
    if (!getIsActivelySearching(state)) {
      return;
    }

    const query = getQuery(state);
    const filterByUnread = getFilterByUnread(state);
    const { dateFrom, dateThrough, authorConversationId } = state.search;
    const messageSearchRequestCounter =
      state.search.messageSearchRequestCounter;
    const i18n = getIntl(state);
    const allConversations = getAllConversations(state);
    const regionCode = getRegionCode(state);
    const noteToSelf = i18n('icu:noteToSelf').toLowerCase();
    const ourConversationId = getUserConversationId(state);
    const searchConversationId = getSearchConversation(state)?.id;
    const selectedConversationId = getSelectedConversationId(state);

    strictAssert(ourConversationId, 'doSearch our conversation is missing');

    // Limit the number of contacts to something reasonable
    const MAX_MATCHING_CONTACTS = 100;

    void (async () => {
      const segmenter = new Intl.Segmenter([], { granularity: 'word' });
      const queryWords = [...segmenter.segment(query)]
        .filter(word => word.isWordLike)
        .map(word => word.segment);
      const contactServiceIdsMatchingQuery = searchConversationTitles(
        allConversations,
        queryWords
      )
        .filter(conversation => isDirectConversation(conversation))
        .map(conversation => conversation.serviceId)
        .filter(isNotNil)
        .slice(0, MAX_MATCHING_CONTACTS);

      const messages = await queryMessages({
        query,
        searchConversationId,
        contactServiceIdsMatchingQuery,
        filterByUnread,
        dateFrom,
        dateThrough,
        authorConversationId,
        allConversations,
        ourConversationId,
      });

      dispatch({
        type: 'SEARCH_MESSAGES_RESULTS_FULFILLED',
        payload: {
          messages,
          query,
          messageSearchRequestCounter,
        },
      });
    })();

    if (!searchConversationId) {
      void (async () => {
        const selectedConversation: ConversationType | undefined =
          selectedConversationId
            ? state.conversations.conversationLookup[selectedConversationId]
            : undefined;
        const { conversationIds, contactIds } =
          await queryConversationsAndContacts(query, {
            filterByUnread,
            ourConversationId,
            noteToSelf,
            regionCode,
            allConversations,
            /**
             * If filter by unread is enabled, the selected conversation
             * is read, and it's already in the list, we don't want to remove it
             * from the list. It will be removed when the user switches to
             * a different conversation.
             */
            conversationToInject:
              filterByUnread &&
              selectedConversationId &&
              selectedConversation &&
              state.search.conversationIds.includes(selectedConversationId) &&
              !isConversationUnread(selectedConversation, {
                activeProfile: undefined,
                includeMuted: 'force-include',
              })
                ? selectedConversation
                : undefined,
          });

        dispatch({
          type: 'SEARCH_DISCUSSIONS_RESULTS_FULFILLED',
          payload: {
            conversationIds,
            contactIds,
            query,
          },
        });
      })();
    }
  },
  200
);

async function queryMessages({
  query,
  searchConversationId,
  contactServiceIdsMatchingQuery,
  filterByUnread,
  dateFrom,
  dateThrough,
  authorConversationId,
  allConversations,
  ourConversationId,
}: {
  query: string;
  searchConversationId?: string;
  contactServiceIdsMatchingQuery?: Array<ServiceIdString>;
  filterByUnread: boolean;
  dateFrom?: string;
  dateThrough?: string;
  authorConversationId?: string;
  allConversations: Array<ConversationType>;
  ourConversationId: string;
}): Promise<Array<ClientSearchResultMessageType>> {
  try {
    if (query.trim().length === 0) {
      return [];
    }

    const author = authorConversationId
      ? allConversations.find(({ id }) => id === authorConversationId)
      : undefined;
    const authorArgs = {
      receivedAtStart: getLocalDateFilterTimestamp(dateFrom, false),
      receivedAtEnd: getLocalDateFilterTimestamp(dateThrough, true),
      authorIsSelf: authorConversationId === ourConversationId,
      authorServiceId: author?.serviceId,
      authorPhone: author?.e164,
    };

    if (searchConversationId) {
      return await dataSearchMessages({
        query,
        conversationId: searchConversationId,
        contactServiceIdsMatchingQuery,
        filterByUnread: false,
        ...authorArgs,
      });
    }

    return await dataSearchMessages({
      query,
      contactServiceIdsMatchingQuery,
      filterByUnread,
      ...authorArgs,
    });
  } catch (e) {
    return [];
  }
}

async function queryConversationsAndContacts(
  query: string,
  options: {
    filterByUnread: boolean;
    ourConversationId: string;
    noteToSelf: string;
    regionCode: string | undefined;
    allConversations: ReadonlyArray<ConversationType>;
    conversationToInject?: ConversationType;
  }
): Promise<{
  contactIds: Array<string>;
  conversationIds: Array<string>;
}> {
  const {
    conversationToInject,
    filterByUnread,
    ourConversationId,
    noteToSelf,
    regionCode,
    allConversations,
  } = options;

  const normalizedQuery = removeDiacritics(query);

  const visibleConversations = allConversations.filter(conversation => {
    const { activeAt, removalStage, isBlocked, hasMessages, messagesDeleted } =
      conversation;

    if (isConversationSMSOnly(conversation) && !hasMessages) {
      return false;
    }

    if (isDirectConversation(conversation)) {
      // if a conversation has messages (i.e. is not "deleted"), always show it
      if (activeAt != null) {
        return true;
      }

      // Don't show if conversation is empty and the contact is blocked
      if (isBlocked) {
        return false;
      }

      // Don't show if conversation is empty and the contact is removed
      if (removalStage != null) {
        return false;
      }

      // Otherwise, show it
      return true;
    }

    // We don't show groups that were deleted in search results
    return !messagesDeleted;
  });

  const searchResults: Array<ConversationType> = filterAndSortConversations(
    visibleConversations,
    normalizedQuery,
    regionCode,
    filterByUnread,
    conversationToInject
  );

  // Split into two groups - active conversations and items just from address book
  let conversationIds: Array<string> = [];
  let contactIds: Array<string> = [];
  for (const conversation of searchResults) {
    if (conversation.type === 'direct' && !conversation.lastMessage) {
      contactIds.push(conversation.id);
    } else {
      conversationIds.push(conversation.id);
    }
  }

  // If it's a query search and query matches part of localized "Note to Self",
  // inject synthetic Note to Self only in the contacts list.
  // If we're filtering by unread, no contacts are shown anyway, so we show it in the
  // normal flow of the conversations list.
  if (!filterByUnread && noteToSelf.includes(query.toLowerCase())) {
    // ensure that we don't have duplicates in our results
    contactIds = contactIds.filter(id => id !== ourConversationId);
    conversationIds = conversationIds.filter(id => id !== ourConversationId);

    contactIds.unshift(ourConversationId);
  }

  // Don't show contacts in the left pane if we're filtering by unread
  if (filterByUnread) {
    contactIds = [];
  }

  return { conversationIds, contactIds };
}

// Reducer

export function getEmptyState(): SearchStateType {
  return {
    startSearchCounter: 0,
    messageSearchRequestCounter: 0,
    query: '',
    filterByUnread: false,
    messageIds: [],
    messageLookup: {},
    conversationIds: [],
    contactIds: [],
    discussionsLoading: false,
    messagesLoading: false,
  };
}

function handleSearchUpdate(
  state: SearchStateType,
  params: {
    query?: string;
    filterByUnread?: boolean;
    dateFrom?: string;
    dateThrough?: string;
    authorConversationId?: string;
  }
): SearchStateType {
  const { query, filterByUnread, dateFrom, dateThrough, authorConversationId } =
    params;

  // Determine the new state values, falling back to existing state if not provided
  const newQuery = query ?? state.query;
  const newFilterByUnread = filterByUnread ?? state.filterByUnread;

  const isValidSearch = newQuery.length > 0 || newFilterByUnread;
  const isWithinConversation = Boolean(state.searchConversationId);

  if (isValidSearch) {
    return {
      ...state,
      messageSearchRequestCounter: state.messageSearchRequestCounter + 1,
      query: newQuery,
      filterByUnread: newFilterByUnread,
      dateFrom: dateFrom ?? state.dateFrom,
      dateThrough: dateThrough ?? state.dateThrough,
      authorConversationId: authorConversationId ?? state.authorConversationId,
      messagesLoading: true,
      messageIds: [],
      messageLookup: {},
      discussionsLoading: !isWithinConversation,
      contactIds: [],
      conversationIds: [],
    };
  }

  return {
    ...getEmptyState(),
    startSearchCounter: state.startSearchCounter,
    messageSearchRequestCounter: state.messageSearchRequestCounter + 1,
    searchConversationId: state.searchConversationId,
    globalSearch: state.globalSearch,
  };
}

export function reducer(
  state: Readonly<SearchStateType> = getEmptyState(),
  action: Readonly<SearchActionType>
): SearchStateType {
  if (action.type === 'MAYBE_REMOVE_READ_CONVERSATIONS') {
    if (!state.filterByUnread) {
      return state;
    }
    const { conversations, selectedConversationId } = action.payload;

    const conversationIdsToRemove = conversations
      .filter(conversation =>
        shouldRemoveConversationFromUnreadList(
          conversation,
          selectedConversationId,
          state
        )
      )
      .map(conversation => conversation.id);

    if (conversationIdsToRemove.length === 0) {
      return state;
    }

    return {
      ...state,
      conversationIds: state.conversationIds.filter(
        id => !conversationIdsToRemove.includes(id)
      ),
    };
  }
  if (action.type === 'FILTER_BY_UNREAD_UPDATE') {
    return handleSearchUpdate(state, {
      filterByUnread: action.payload.enabled,
    });
  }
  if (action.type === 'SEARCH_MESSAGE_FILTERS_UPDATE') {
    return handleSearchUpdate(state, action.payload);
  }
  if (action.type === 'SEARCH_REFRESH') {
    return {
      ...state,
      messageSearchRequestCounter: state.messageSearchRequestCounter + 1,
      messagesLoading: true,
    };
  }

  if (action.type === 'SHOW_ARCHIVED_CONVERSATIONS') {
    log.info('show archived conversations, clearing message lookup');
    return {
      ...getEmptyState(),
      messageSearchRequestCounter: state.messageSearchRequestCounter + 1,
    };
  }

  if (action.type === 'SEARCH_START') {
    const isChangingScope = state.searchConversationId != null;
    return {
      ...state,
      searchConversationId: undefined,
      globalSearch: true,
      startSearchCounter: state.startSearchCounter + 1,
      messageSearchRequestCounter:
        state.messageSearchRequestCounter + (isChangingScope ? 1 : 0),
      messagesLoading: isChangingScope
        ? Boolean(state.query.trim())
        : state.messagesLoading,
    };
  }

  if (action.type === 'SEARCH_QUERY_CLEAR') {
    return handleSearchUpdate(state, { query: '' });
  }

  if (action.type === 'SEARCH_END') {
    return {
      ...state,
      globalSearch: Boolean(state.query) && !state.searchConversationId,
    };
  }

  if (action.type === 'SEARCH_UPDATE') {
    return handleSearchUpdate(state, { query: action.payload.query });
  }

  if (action.type === 'SEARCH_IN_CONVERSATION') {
    const { payload } = action;
    const { searchConversationId } = payload;

    if (searchConversationId === state.searchConversationId) {
      return {
        ...state,
        startSearchCounter: state.startSearchCounter + 1,
      };
    }

    log.info('searching in new conversation, clearing message lookup');

    return {
      ...getEmptyState(),
      searchConversationId,
      startSearchCounter: state.startSearchCounter + 1,
      messageSearchRequestCounter: state.messageSearchRequestCounter + 1,
    };
  }
  if (action.type === 'CLEAR_CONVERSATION_SEARCH') {
    const { searchConversationId } = state;

    log.info('cleared conversation search, clearing message lookup');

    return {
      ...getEmptyState(),
      searchConversationId,
      messageSearchRequestCounter: state.messageSearchRequestCounter + 1,
    };
  }

  if (action.type === 'END_CONVERSATION_SEARCH') {
    return {
      ...state,
      startSearchCounter: state.startSearchCounter + 1,
      messageSearchRequestCounter: state.messageSearchRequestCounter + 1,
      searchConversationId: undefined,
      globalSearch: true,
    };
  }

  if (action.type === 'SEARCH_MESSAGES_RESULTS_FULFILLED') {
    const { payload } = action;
    const { messages, query, messageSearchRequestCounter } = payload;

    // Reject if the associated query is not the most recent user-provided query
    if (state.query !== query) {
      log.info('query mismatch, ignoring message results');
      return state;
    }
    if (state.messageSearchRequestCounter !== messageSearchRequestCounter) {
      log.info('message filter mismatch, ignoring message results');
      return state;
    }

    log.info('got new messages, updating message lookup');

    const messageIds = messages.map(message => message.id);

    return {
      ...state,
      query,
      messageIds,
      messageLookup: makeLookup(messages, 'id'),
      messagesLoading: false,
    };
  }

  if (action.type === 'SEARCH_DISCUSSIONS_RESULTS_FULFILLED') {
    const { payload } = action;
    const { contactIds, conversationIds, query } = payload;

    // Reject if the associated query is not the most recent user-provided query
    if (state.query !== query) {
      log.info('query mismatch, ignoring message results');
      return state;
    }

    return {
      ...state,
      contactIds,
      conversationIds,
      discussionsLoading: false,
    };
  }

  if (action.type === 'CONVERSATIONS_REMOVE_ALL') {
    return {
      ...getEmptyState(),
      messageSearchRequestCounter: state.messageSearchRequestCounter + 1,
    };
  }

  if (action.type === TARGETED_CONVERSATION_CHANGED) {
    const { payload } = action;
    const { conversationId, messageId } = payload;
    const { searchConversationId } = state;

    if (searchConversationId && searchConversationId !== conversationId) {
      log.info('targeted conversation changed, clearing message lookup');
      return {
        ...getEmptyState(),
        messageSearchRequestCounter: state.messageSearchRequestCounter + 1,
      };
    }

    return {
      ...state,
      targetedMessage: messageId,
    };
  }

  if (action.type === CONVERSATION_UNLOADED) {
    const { payload } = action;
    const { conversationId } = payload;
    const { searchConversationId } = state;

    if (searchConversationId && searchConversationId === conversationId) {
      log.info('searched conversation unloaded, clearing message lookup');
      return {
        ...getEmptyState(),
        messageSearchRequestCounter: state.messageSearchRequestCounter + 1,
      };
    }

    return state;
  }

  if (action.type === 'MESSAGE_DELETED') {
    const { messageIds, messageLookup } = state;
    if (!messageIds || messageIds.length < 1) {
      return state;
    }

    const { payload } = action;
    const { id } = payload;

    log.info('message deleted, removing from message lookup');

    return {
      ...state,
      messageIds: reject(messageIds, messageId => id === messageId),
      messageLookup: omit(messageLookup, id),
    };
  }

  return state;
}
