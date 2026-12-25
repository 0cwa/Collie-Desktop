// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import lodash from 'lodash';
import type { ReadonlyDeep } from 'type-fest';
import type { ReadonlyMessageAttributesType } from '../../model-types.std.ts';
import { createLogger } from '../../logging/log.std.ts';
import { DataReader } from '../../sql/Client.dom.ts';
import type {
  MediaItemDBType,
  GetSortedNonAttachmentMediaOptionsType,
  NonAttachmentMediaItemDBType,
  LinkPreviewMediaItemDBType,
  ContactMediaItemDBType,
} from '../../sql/Interface.std.ts';
import {
  CONVERSATION_UNLOADED,
  MESSAGE_CHANGED,
  MESSAGE_DELETED,
} from './conversations.preload.ts';
import { useBoundActions } from '../../hooks/useBoundActions.std.ts';
import type { BoundActionCreatorsMapObject } from '../../hooks/useBoundActions.std.ts';
import type {
  ConversationUnloadedActionType,
  MessageChangedActionType,
  MessageDeletedActionType,
} from './conversations.preload.ts';
import type {
  MediaTabType,
  MediaSortOrderType,
  MediaItemMessageType,
  MediaItemType,
  LinkPreviewMediaItemType,
  ContactMediaItemType,
  GenericMediaItemType,
} from '../../types/MediaItem.std.ts';
import type { AttachmentForUIType } from '../../types/Attachment.std.ts';
import {
  isFile,
  isVisualMedia,
  isVoiceMessage,
  isAudio,
} from '../../util/Attachment.std.ts';
import { missingCaseError } from '../../util/missingCaseError.std.ts';
import { getSharedMediaLinks } from '../../util/getSharedMediaLinks.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { getPropsForAttachment } from '../selectors/message.preload.ts';
import { getHasMediaBackups } from '../selectors/items.dom.ts';
import { backupsService } from '../../services/backups/index.preload.ts';
import type { AsyncStateThunk } from '../types.std.ts';
import type { StateType as RootStateType } from '../reducer.preload.ts';

const { orderBy } = lodash;

const log = createLogger('mediaGallery');

type LoadRequest = ReadonlyDeep<{
  id: number;
  conversationId: string;
  linkRevision: number;
  changedMessageIds: ReadonlyArray<string>;
}>;

let nextLoadRequestId = 0;

export type MediaGalleryStateType = ReadonlyDeep<{
  tab: MediaTabType;
  sortOrder: MediaSortOrderType;
  conversationId: string | undefined;
  haveOldestMedia: boolean;
  haveOldestAudio: boolean;
  haveOldestLink: boolean;
  haveOldestDocument: boolean;
  loading: boolean;
  loadRequest?: LoadRequest;
  media: ReadonlyArray<MediaItemType>;
  audio: ReadonlyArray<MediaItemType>;
  links: ReadonlyArray<LinkPreviewMediaItemType>;
  documents: ReadonlyArray<MediaItemType | ContactMediaItemType>;
}>;

const FETCH_CHUNK_COUNT = 50;

const INITIAL_LOAD = 'mediaGallery/INITIAL_LOAD';
const LOAD_MORE = 'mediaGallery/LOAD_MORE';
const SET_LOADING = 'mediaGallery/SET_LOADING';
const SET_TAB = 'mediaGallery/SET_TAB';
const SET_SORT_ORDER = 'mediaGallery/SET_SORT_ORDER';

type InitialLoadActionType = ReadonlyDeep<{
  type: typeof INITIAL_LOAD;
  payload: {
    conversationId: string;
    media: ReadonlyArray<MediaItemType>;
    audio: ReadonlyArray<MediaItemType>;
    links: ReadonlyArray<LinkPreviewMediaItemType>;
    documents: ReadonlyArray<MediaItemType | ContactMediaItemType>;
  };
}>;
type LoadMoreActionType = ReadonlyDeep<{
  type: typeof LOAD_MORE;
  payload: {
    conversationId: string;
    tab: MediaTabType;
    media: ReadonlyArray<MediaItemType>;
    audio: ReadonlyArray<MediaItemType>;
    links: ReadonlyArray<LinkPreviewMediaItemType>;
    documents: ReadonlyArray<MediaItemType | ContactMediaItemType>;
  };
}>;
type SetLoadingActionType = ReadonlyDeep<{
  type: typeof SET_LOADING;
  payload: LoadRequest;
}>;
type SetTabActionType = ReadonlyDeep<{
  type: typeof SET_TAB;
  payload: {
    tab: MediaGalleryStateType['tab'];
  };
}>;
type SetSortOrderActionType = ReadonlyDeep<{
  type: typeof SET_SORT_ORDER;
  payload: {
    sortOrder: MediaGalleryStateType['sortOrder'];
  };
}>;

type MediaGalleryActionType = ReadonlyDeep<
  | ConversationUnloadedActionType
  | InitialLoadActionType
  | LoadMoreActionType
  | MessageChangedActionType
  | MessageDeletedActionType
  | SetLoadingActionType
  | SetTabActionType
  | SetSortOrderActionType
>;

function getMediaItemSize(item: GenericMediaItemType): number {
  switch (item.type) {
    case 'media':
    case 'audio':
    case 'document':
      return item.attachment.size;
    case 'link':
    case 'contact':
      return 0;
    default:
      throw missingCaseError(item);
  }
}

function _updateMedia<ItemType extends GenericMediaItemType>({
  message,
  haveOldest,
  media,
  newMedia,
  sortOrder,
}: {
  message: ReadonlyMessageAttributesType;
  haveOldest: boolean;
  media: ReadonlyArray<ItemType>;
  newMedia: ReadonlyArray<ItemType>;
  sortOrder: MediaSortOrderType;
}): [ReadonlyArray<ItemType>, boolean] {
  const mediaWithout = media.filter(item => item.message.id !== message.id);
  const difference = media.length - mediaWithout.length;

  if (message.deletedForEveryone || message.isErased || message.isViewOnce) {
    // If message is erased and there was media from this message - update state
    if (difference > 0) {
      return [mediaWithout, haveOldest];
    }
    return [media, haveOldest];
  }

  const oldest = media[0];

  let inMediaTimeRange: boolean;

  if (oldest == null) {
    inMediaTimeRange = true;
  } else if (sortOrder === 'date') {
    inMediaTimeRange =
      haveOldest ||
      difference > 0 ||
      message.received_at > oldest.message.receivedAt ||
      (message.received_at === oldest.message.receivedAt &&
        (message.sent_at > oldest.message.sentAt ||
          (message.sent_at === oldest.message.sentAt &&
            message.id >= oldest.message.id)));
  } else if (sortOrder === 'size') {
    const messageLatest = _sortItems(newMedia, sortOrder).at(-1);
    inMediaTimeRange =
      messageLatest == null ||
      (getMediaItemSize(messageLatest) >= getMediaItemSize(oldest) &&
        message.received_at >= oldest.message.receivedAt &&
        message.sent_at >= oldest.message.sentAt);
  } else {
    throw missingCaseError(sortOrder);
  }

  // If message is updated out of current range - it means that the oldest
  // message in the view might no longer be the oldest in the database.
  if (!inMediaTimeRange) {
    return [media, false];
  }

  // If the message is in the view and attachments might have changed - update
  if (difference > 0 || newMedia.length > 0) {
    return [_sortItems(mediaWithout.concat(newMedia), sortOrder), haveOldest];
  }

  return [media, haveOldest];
}

function _sortItems<
  Item extends ReadonlyDeep<{
    attachment?: AttachmentForUIType;
    message: MediaItemMessageType;
  }>,
>(
  items: ReadonlyArray<Item>,
  sortOrder: MediaSortOrderType
): ReadonlyArray<Item> {
  if (sortOrder === 'date') {
    return orderBy(items, [
      'message.receivedAt',
      'message.sentAt',
      'message.id',
      'message.index',
    ]);
  }
  if (sortOrder === 'size') {
    return orderBy(items, [
      'attachment.size',
      'message.receivedAt',
      'message.sentAt',
      'message.index',
    ]);
  }
  throw missingCaseError(sortOrder);
}

function _cleanMessage(
  message: ReadonlyMessageAttributesType
): MediaItemMessageType {
  return {
    id: message.id,
    type: message.type,
    source: message.source,
    sourceServiceId: message.sourceServiceId,
    conversationId: message.conversationId,
    receivedAt: message.received_at,
    receivedAtMs: message.received_at_ms,
    sentAt: message.sent_at,
    isErased: !!message.isErased,
    errors: message.errors ?? undefined,
    readStatus: message.readStatus,
    sendStateByConversationId: message.sendStateByConversationId,
  };
}

function getLinksForMessage(
  message: ReadonlyMessageAttributesType
): Array<LinkPreviewMediaItemDBType> {
  const links = getSharedMediaLinks(message);
  return links.map(link => ({
    type: 'link',
    message: _cleanMessage(message),
    ...link,
  }));
}

function _cleanAttachment(
  type: 'media' | 'audio' | 'documents',
  { message, index, attachment }: MediaItemDBType,
  { hasMediaBackups }: { hasMediaBackups: boolean }
): MediaItemType {
  return {
    type: type === 'documents' ? 'document' : type,
    index,
    attachment: getPropsForAttachment(attachment, 'attachment', message, {
      hasMediaBackups,
    }),
    message,
  };
}

function _cleanAttachments(
  type: 'media' | 'audio' | 'documents',
  rawMedia: ReadonlyArray<MediaItemDBType>,
  { hasMediaBackups }: { hasMediaBackups: boolean }
): ReadonlyArray<MediaItemType> {
  return rawMedia.map(media =>
    _cleanAttachment(type, media, { hasMediaBackups })
  );
}

function _cleanContact(
  raw: ContactMediaItemDBType,
  { hasMediaBackups }: { hasMediaBackups: boolean }
): ContactMediaItemType {
  const { message, contact } = raw;
  return {
    type: 'contact',
    contact: {
      ...contact,
      avatar:
        contact.avatar?.avatar == null
          ? undefined
          : {
              ...contact.avatar,
              avatar: getPropsForAttachment(
                contact.avatar.avatar,
                'contact',
                message,
                { hasMediaBackups }
              ),
            },
    },
    message,
  };
}

function _cleanDocuments(
  rawDocuments: ReadonlyArray<MediaItemDBType | ContactMediaItemDBType>,
  { hasMediaBackups }: { hasMediaBackups: boolean }
): ReadonlyArray<MediaItemType | ContactMediaItemType> {
  return rawDocuments.map(rawDocument => {
    if (rawDocument.type === 'mediaItem') {
      return _cleanAttachment('documents', rawDocument, { hasMediaBackups });
    }

    strictAssert(
      rawDocument.type === 'contact',
      `Unexpected documen type ${rawDocument.type}`
    );
    return _cleanContact(rawDocument, { hasMediaBackups });
  });
}

function _cleanLinkPreviews(
  rawPreviews: ReadonlyArray<NonAttachmentMediaItemDBType>,
  { hasMediaBackups }: { hasMediaBackups: boolean }
): ReadonlyArray<LinkPreviewMediaItemType> {
  return rawPreviews.map(raw => {
    strictAssert(raw.type === 'link', 'Expected link preview');

    const { message, preview, isTextOnly } = raw;
    return {
      type: 'link',
      isTextOnly,
      preview: {
        ...preview,
        image:
          preview.image == null
            ? undefined
            : getPropsForAttachment(preview.image, 'preview', message, {
                hasMediaBackups,
              }),
      },
      message,
    };
  });
}

async function loadCurrentLinks(
  getState: () => RootStateType,
  requestId: number,
  options: GetSortedNonAttachmentMediaOptionsType,
  apply: (links: ReadonlyArray<LinkPreviewMediaItemType>) => void
): Promise<void> {
  let page = options;
  let request = getState().mediaGallery.loadRequest;
  while (request?.id === requestId) {
    const revision = request.linkRevision;
    // Retry only when a source message changed while the query was in flight.
    // oxlint-disable-next-line no-await-in-loop
    const raw = await DataReader.getSortedNonAttachmentMedia(page);
    request = getState().mediaGallery.loadRequest;
    if (request?.id === requestId && request.linkRevision === revision) {
      const lastMessage = raw.at(-1)?.message;
      const changedIds = new Set(request.changedMessageIds);
      const links = raw.filter(item => !changedIds.has(item.message.id));

      // MESSAGE_CHANGED can arrive before an edit is written to SQLite.
      // Resolve these IDs in the live cache before displaying the SQL page.
      for (const id of changedIds) {
        const message = window.MessageCache.getById(id)?.attributes;
        if (
          message &&
          isBeforeLinkCursor(message, page) &&
          (!lastMessage ||
            !isBeforeLinkCursor(message, {
              receivedAt: lastMessage.receivedAt,
              sentAt: lastMessage.sentAt,
              messageId: lastMessage.id,
            }))
        ) {
          links.push(...getLinksForMessage(message));
        }
      }

      if (links.length > 0 || !lastMessage) {
        apply(
          _cleanLinkPreviews(links, {
            hasMediaBackups: getHasMediaBackups(getState()),
          })
        );
        return;
      }

      // A stale page may contain only messages whose links have disappeared.
      page = {
        ...options,
        messageId: lastMessage.id,
        receivedAt: lastMessage.receivedAt,
        sentAt: lastMessage.sentAt,
      };
    }
  }
}

function isBeforeLinkCursor(
  message: ReadonlyMessageAttributesType,
  {
    receivedAt = Number.MAX_SAFE_INTEGER,
    sentAt = Number.MAX_SAFE_INTEGER,
    messageId = '',
  }: Pick<
    GetSortedNonAttachmentMediaOptionsType,
    'receivedAt' | 'sentAt' | 'messageId'
  >
): boolean {
  return (
    message.received_at < receivedAt ||
    (message.received_at === receivedAt &&
      (message.sent_at < sentAt ||
        (message.sent_at === sentAt && message.id < messageId)))
  );
}

function invalidateLinkLoad(
  request: LoadRequest | undefined,
  conversationId: string,
  changedMessageId?: string
): LoadRequest | undefined {
  if (request?.conversationId !== conversationId) {
    return request;
  }
  return {
    ...request,
    linkRevision: request.linkRevision + 1,
    changedMessageIds:
      changedMessageId && !request.changedMessageIds.includes(changedMessageId)
        ? [...request.changedMessageIds, changedMessageId]
        : request.changedMessageIds,
  };
}

function sortOrderToOrder(sortOrder: MediaSortOrderType): 'older' | 'bigger' {
  switch (sortOrder) {
    case 'date':
      return 'older';
    case 'size':
      return 'bigger';
    default:
      throw missingCaseError(sortOrder);
  }
}

function initialLoad(
  conversationId: string
): AsyncStateThunk<InitialLoadActionType | SetLoadingActionType> {
  return async (dispatch, getState) => {
    nextLoadRequestId += 1;
    const requestId = nextLoadRequestId;
    dispatch({
      type: SET_LOADING,
      payload: {
        id: requestId,
        conversationId,
        linkRevision: 0,
        changedMessageIds: [],
      },
    });

    const {
      mediaGallery: { sortOrder },
    } = getState();
    const order = sortOrderToOrder(sortOrder);

    const [rawMedia, rawAudio, rawDocuments] = await Promise.all([
      DataReader.getSortedMedia({
        conversationId,
        limit: FETCH_CHUNK_COUNT,
        type: 'media',
        order,
      }),
      DataReader.getSortedMedia({
        conversationId,
        limit: FETCH_CHUNK_COUNT,
        type: 'audio',
        order,
      }),
      // Note: `getSortedDocuments` mixes in contacts
      DataReader.getSortedDocuments({
        conversationId,
        limit: FETCH_CHUNK_COUNT,
        order,
      }),
    ]);

    const hasMediaBackups = getHasMediaBackups(getState());
    const media = _cleanAttachments('media', rawMedia, { hasMediaBackups });
    const audio = _cleanAttachments('audio', rawAudio, { hasMediaBackups });
    const documents = _cleanDocuments(rawDocuments, { hasMediaBackups });
    await loadCurrentLinks(
      getState,
      requestId,
      { conversationId, limit: FETCH_CHUNK_COUNT, type: 'links', order },
      links => {
        dispatch({
          type: INITIAL_LOAD,
          payload: { conversationId, media, audio, links, documents },
        });
      }
    );
  };
}

function loadMore(
  conversationId: string,
  type: MediaTabType
): AsyncStateThunk<
  InitialLoadActionType | LoadMoreActionType | SetLoadingActionType
> {
  return async (dispatch, getState) => {
    const { mediaGallery } = getState();
    const { conversationId: previousConversationId, sortOrder } = mediaGallery;

    if (conversationId !== previousConversationId) {
      log.warn('loadMore: conversationId mismatch; calling initialLoad()');
      void dispatch(initialLoad(conversationId));
      return;
    }

    let previousItems: ReadonlyArray<
      MediaItemType | LinkPreviewMediaItemType | ContactMediaItemType
    >;
    if (type === 'media') {
      previousItems = mediaGallery.media;
    } else if (type === 'audio') {
      previousItems = mediaGallery.audio;
    } else if (type === 'documents') {
      previousItems = mediaGallery.documents;
    } else if (type === 'links') {
      previousItems = mediaGallery.links;
    } else {
      throw missingCaseError(type);
    }

    const oldestLoadedItem = previousItems[0];
    if (!oldestLoadedItem) {
      log.warn('loadMore: no previous media; calling initialLoad()');
      void dispatch(initialLoad(conversationId));
      return;
    }

    nextLoadRequestId += 1;
    const requestId = nextLoadRequestId;
    dispatch({
      type: SET_LOADING,
      payload: {
        id: requestId,
        conversationId,
        linkRevision: 0,
        changedMessageIds: [],
      },
    });

    const { sentAt, receivedAt, id: messageId } = oldestLoadedItem.message;

    const sharedOptions = {
      conversationId,
      limit: FETCH_CHUNK_COUNT,
      messageId,
      receivedAt,
      sentAt,
      size: getMediaItemSize(oldestLoadedItem),
      order: sortOrderToOrder(sortOrder),
    };

    let media: ReadonlyArray<MediaItemType> = [];
    let audio: ReadonlyArray<MediaItemType> = [];
    let documents: ReadonlyArray<MediaItemType | ContactMediaItemType> = [];
    const apply = (links: ReadonlyArray<LinkPreviewMediaItemType>) => {
      if (getState().mediaGallery.loadRequest?.id !== requestId) {
        return;
      }
      dispatch({
        type: LOAD_MORE,
        payload: { conversationId, tab: type, media, audio, documents, links },
      });
    };
    const hasMediaBackups = getHasMediaBackups(getState());
    if (type === 'media' || type === 'audio') {
      strictAssert(oldestLoadedItem.type === type, 'must be a media item');

      const rawMedia = await DataReader.getSortedMedia({
        ...sharedOptions,
        type,
      });

      const result = _cleanAttachments(type, rawMedia, { hasMediaBackups });
      if (type === 'media') {
        media = result;
      } else if (type === 'audio') {
        audio = result;
      } else {
        throw missingCaseError(type);
      }
    } else if (type === 'documents') {
      // Note: `getSortedDocuments` mixes in contacts
      const rawDocuments = await DataReader.getSortedDocuments(sharedOptions);

      documents = _cleanDocuments(rawDocuments, { hasMediaBackups });
    } else if (type === 'links') {
      await loadCurrentLinks(
        getState,
        requestId,
        { ...sharedOptions, type },
        apply
      );
      return;
    } else {
      throw missingCaseError(type);
    }

    apply([]);
  };
}

function setTab(tab: MediaGalleryStateType['tab']): SetTabActionType {
  return {
    type: SET_TAB,
    payload: {
      tab,
    },
  };
}

function setSortOrder(
  sortOrder: MediaGalleryStateType['sortOrder']
): SetSortOrderActionType {
  return {
    type: SET_SORT_ORDER,
    payload: {
      sortOrder,
    },
  };
}

export const actions = {
  initialLoad,
  loadMore,
  setTab,
  setSortOrder,
};

export const useMediaGalleryActions = (): BoundActionCreatorsMapObject<
  typeof actions
> => useBoundActions(actions);

export function getEmptyState(): MediaGalleryStateType {
  return {
    tab: 'media',
    sortOrder: 'date',
    conversationId: undefined,
    haveOldestDocument: false,
    haveOldestMedia: false,
    haveOldestAudio: false,
    haveOldestLink: false,
    loading: true,
    media: [],
    audio: [],
    documents: [],
    links: [],
  };
}

export function reducer(
  state: Readonly<MediaGalleryStateType> = getEmptyState(),
  action: Readonly<MediaGalleryActionType>
): MediaGalleryStateType {
  if (action.type === SET_LOADING) {
    return {
      ...state,
      loading: true,
      loadRequest: action.payload,
    };
  }

  if (action.type === INITIAL_LOAD) {
    const { payload } = action;

    return {
      tab: 'media',
      sortOrder: state.sortOrder,
      loading: false,
      conversationId: payload.conversationId,
      haveOldestMedia: payload.media.length === 0,
      haveOldestAudio: payload.audio.length === 0,
      haveOldestLink: payload.links.length === 0,
      haveOldestDocument: payload.documents.length === 0,
      media: _sortItems(payload.media, state.sortOrder),
      audio: _sortItems(payload.audio, state.sortOrder),
      links: _sortItems(payload.links, 'date'),
      documents: _sortItems(payload.documents, state.sortOrder),
    };
  }

  if (action.type === LOAD_MORE) {
    const { conversationId, tab, media, audio, documents, links } =
      action.payload;
    if (state.conversationId !== conversationId) {
      return state;
    }

    return {
      ...state,
      loading: false,
      loadRequest: undefined,
      haveOldestMedia:
        tab === 'media' ? media.length === 0 : state.haveOldestMedia,
      haveOldestAudio:
        tab === 'audio' ? audio.length === 0 : state.haveOldestAudio,
      haveOldestDocument:
        tab === 'documents' ? documents.length === 0 : state.haveOldestDocument,
      haveOldestLink:
        tab === 'links' ? links.length === 0 : state.haveOldestLink,
      media: _sortItems(media.concat(state.media), state.sortOrder),
      audio: _sortItems(audio.concat(state.audio), state.sortOrder),
      links: _sortItems(links.concat(state.links), 'date'),
      documents: _sortItems(documents.concat(state.documents), state.sortOrder),
    };
  }

  if (action.type === SET_TAB) {
    const { tab } = action.payload;

    return {
      ...state,
      tab,
    };
  }

  if (action.type === SET_SORT_ORDER) {
    const { sortOrder } = action.payload;

    return {
      ...getEmptyState(),
      loading: true,
      tab: state.tab,
      sortOrder,
    };
  }

  // A time-ordered subset of all conversation media is loaded at once.
  // When a message changes, check that the changed message falls within this time range,
  // and if so insert it into the loaded media.
  if (action.type === MESSAGE_CHANGED) {
    const { payload } = action;
    const { conversationId, data: message } = payload;
    const loadRequest = invalidateLinkLoad(
      state.loadRequest,
      conversationId,
      message.id
    );

    if (conversationId !== state.conversationId) {
      return loadRequest === state.loadRequest
        ? state
        : { ...state, loadRequest };
    }

    const messageMediaItems: Array<MediaItemDBType> = (
      message.attachments ?? []
    ).map((attachment, index) => {
      return {
        type: 'mediaItem',
        index,
        attachment,
        message: _cleanMessage(message),
      };
    });

    const hasMediaBackups = backupsService.hasMediaBackups();
    const newMedia = _cleanAttachments(
      'media',
      messageMediaItems.filter(({ attachment }) => isVisualMedia(attachment)),
      { hasMediaBackups }
    );
    const newAudio = _cleanAttachments(
      'audio',
      messageMediaItems.filter(
        ({ attachment }) => isVoiceMessage(attachment) || isAudio([attachment])
      ),
      { hasMediaBackups }
    );
    const newLinks = _cleanLinkPreviews(getLinksForMessage(message), {
      hasMediaBackups,
    });
    let newDocuments: ReadonlyArray<MediaItemType | ContactMediaItemType> =
      _cleanAttachments(
        'documents',
        messageMediaItems.filter(({ attachment }) => isFile(attachment)),
        { hasMediaBackups }
      );
    if (message.contact != null && message.contact.length > 0) {
      newDocuments = newDocuments.concat(
        _cleanContact(
          {
            type: 'contact',
            // oxlint-disable-next-line typescript/no-non-null-assertion
            contact: message.contact[0]!,
            message: _cleanMessage(message),
          },
          { hasMediaBackups }
        )
      );
    }

    const { sortOrder } = state;

    const [media, haveOldestMedia] = _updateMedia({
      message,
      haveOldest: state.haveOldestMedia,
      media: state.media,
      newMedia,
      sortOrder,
    });
    const [audio, haveOldestAudio] = _updateMedia({
      message,
      haveOldest: state.haveOldestAudio,
      media: state.audio,
      newMedia: newAudio,
      sortOrder,
    });
    const [documents, haveOldestDocument] = _updateMedia({
      message,
      haveOldest: state.haveOldestDocument,
      media: state.documents,
      newMedia: newDocuments,
      sortOrder,
    });
    const [links, haveOldestLink] = _updateMedia({
      message,
      haveOldest: state.haveOldestLink,
      media: state.links,
      newMedia: newLinks,
      sortOrder: 'date',
    });

    if (
      loadRequest !== state.loadRequest ||
      state.haveOldestMedia !== haveOldestMedia ||
      state.haveOldestAudio !== haveOldestAudio ||
      state.haveOldestLink !== haveOldestLink ||
      state.haveOldestDocument !== haveOldestDocument ||
      state.media !== media ||
      state.audio !== audio ||
      state.links !== links ||
      state.documents !== documents
    ) {
      return {
        ...state,
        loadRequest,
        haveOldestMedia,
        haveOldestAudio,
        haveOldestLink,
        haveOldestDocument,
        media,
        audio,
        links,
        documents,
      };
    }

    return state;
  }

  if (action.type === MESSAGE_DELETED) {
    return {
      ...state,
      loadRequest: invalidateLinkLoad(
        state.loadRequest,
        action.payload.conversationId
      ),
      media: state.media.filter(item => item.message.id !== action.payload.id),
      audio: state.audio.filter(item => item.message.id !== action.payload.id),
      links: state.links.filter(item => item.message.id !== action.payload.id),
      documents: state.documents.filter(
        item => item.message.id !== action.payload.id
      ),
    };
  }

  if (action.type === CONVERSATION_UNLOADED) {
    return getEmptyState();
  }

  return state;
}
