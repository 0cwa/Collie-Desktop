// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { v4 as generateUuid } from 'uuid';

import type {
  MessageAttributesType,
  ReadonlyMessageAttributesType,
} from '../../../model-types.std.ts';
import { DataReader } from '../../../sql/Client.dom.ts';
import type { LinkPreviewMediaItemDBType } from '../../../sql/Interface.std.ts';
import { reducer } from '../../../state/reducer.preload.ts';
import {
  actions as conversationsActions,
  MESSAGE_CHANGED,
  MESSAGE_DELETED,
} from '../../../state/ducks/conversations.preload.ts';
import {
  actions,
  getEmptyState,
  reducer as mediaGalleryReducer,
} from '../../../state/ducks/mediaGallery.preload.ts';
import type { MediaGalleryStateType } from '../../../state/ducks/mediaGallery.preload.ts';
import { noopAction } from '../../../state/ducks/noop.std.ts';
import type { StateDispatch } from '../../../state/types.std.ts';
import { generateAci } from '../../../test-helpers/serviceIdUtils.std.ts';
import { IMAGE_JPEG } from '../../../types/MIME.std.ts';
import { explodePromise } from '../../../util/explodePromise.std.ts';

describe('mediaGallery link loading', () => {
  it('uses the live edit if SQLite still returns the previous link', async () => {
    const stalePage = explodePromise<Array<LinkPreviewMediaItemDBType>>();
    const queryStarted = explodePromise<void>();
    const edited: MessageAttributesType = {
      id: 'source',
      conversationId: 'chat',
      type: 'incoming',
      received_at: 1,
      sent_at: 1,
      timestamp: 1,
      body: 'https://signal.org/edited',
    };
    const readMethods = [
      'getSortedMedia',
      'getSortedDocuments',
      'getSortedNonAttachmentMedia',
    ] as const;
    const previousMethods = readMethods.map(name =>
      Object.getOwnPropertyDescriptor(DataReader, name)
    );
    const previousCache = Object.getOwnPropertyDescriptor(
      window,
      'MessageCache'
    );
    let queries = 0;
    try {
      Object.defineProperties(DataReader, {
        getSortedMedia: { configurable: true, value: async () => [] },
        getSortedDocuments: { configurable: true, value: async () => [] },
        getSortedNonAttachmentMedia: {
          configurable: true,
          value: async () => {
            queries += 1;
            queryStarted.resolve();
            return stalePage.promise;
          },
        },
      });
      Object.defineProperty(window, 'MessageCache', {
        configurable: true,
        value: { getById: () => ({ attributes: edited }) },
      });

      let state = reducer(undefined, noopAction('mediaGallery test'));
      const dispatch = (action: Parameters<typeof reducer>[1]) => {
        state = reducer(state, action);
      };
      const loading = actions.initialLoad('chat')(
        dispatch as StateDispatch<Parameters<typeof reducer>[1]>,
        () => state,
        undefined
      );
      await queryStarted.promise;
      dispatch({
        type: MESSAGE_CHANGED,
        payload: { conversationId: 'chat', id: edited.id, data: edited },
      });
      stalePage.resolve([
        {
          type: 'link',
          preview: { url: 'https://signal.org/previous' },
          message: {
            id: edited.id,
            conversationId: 'chat',
            type: 'incoming',
            receivedAt: 1,
            receivedAtMs: undefined,
            sentAt: 1,
            source: undefined,
            sourceServiceId: undefined,
            isErased: false,
            sendStateByConversationId: undefined,
            readStatus: undefined,
            errors: undefined,
          },
        },
      ]);
      await loading;

      assert.strictEqual(queries, 2);
      assert.deepEqual(
        state.mediaGallery.links.map(item => item.preview.url),
        ['https://signal.org/edited']
      );

      dispatch({
        type: MESSAGE_DELETED,
        payload: { conversationId: 'chat', id: edited.id },
      });
      assert.deepEqual(state.mediaGallery.links, []);
    } finally {
      readMethods.forEach((name, index) => {
        const descriptor = previousMethods[index];
        if (descriptor) {
          Object.defineProperty(DataReader, name, descriptor);
        } else {
          Reflect.deleteProperty(DataReader, name);
        }
      });
      if (previousCache) {
        Object.defineProperty(window, 'MessageCache', previousCache);
      } else {
        Reflect.deleteProperty(window, 'MessageCache');
      }
    }
  });
});

describe('both/state/ducks/mediaGallery', () => {
  const conversationId = generateUuid();

  function getLoadedState(): MediaGalleryStateType {
    return {
      ...getEmptyState(),
      loading: false,
      conversationId,
      haveOldestMedia: true,
      haveOldestAudio: true,
      haveOldestLink: true,
      haveOldestDocument: true,
    };
  }

  function getMessage(
    overrides: Partial<ReadonlyMessageAttributesType> = {}
  ): ReadonlyMessageAttributesType {
    const now = Date.now();

    return {
      id: generateUuid(),
      type: 'incoming',
      conversationId,
      sourceServiceId: generateAci(),
      sent_at: now,
      received_at: now,
      received_at_ms: now,
      timestamp: now,
      attachments: [
        {
          contentType: IMAGE_JPEG,
          size: 128,
          path: 'ab/abcdef',
        },
      ],
      ...overrides,
    };
  }

  describe('MESSAGE_CHANGED', () => {
    const { messageChanged } = conversationsActions;

    it('adds media of a changed message', () => {
      const message = getMessage();
      const nextState = mediaGalleryReducer(
        getLoadedState(),
        messageChanged(message.id, conversationId, message)
      );

      assert.lengthOf(nextState.media, 1);
      assert.strictEqual(nextState.media[0]?.message.id, message.id);
    });

    it('does not add media of a view-once message', () => {
      const state = getLoadedState();
      const message = getMessage({ isViewOnce: true });
      const nextState = mediaGalleryReducer(
        state,
        messageChanged(message.id, conversationId, message)
      );

      assert.strictEqual(nextState, state);
    });
  });
});
