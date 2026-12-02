// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { randomUUID } from 'node:crypto';

import { GroupAdmissionSendError } from '../textsecure/Errors.std.ts';
import { requireGroupCallAdmission } from './groupCallAdmission.preload.ts';

const LOCAL_SFU_PREFIX = 'https://group-call-scope.invalid/';
const PARTICIPANTS_PATH = '/v2/conference/participants';

type RequestScope = {
  conversationId: string;
  sfuUrl: string;
  assertAdmission: () => void;
};

// RingRTC's HTTP callback exposes the URL but no client or group identifier.
// The pinned native implementation appends PARTICIPANTS_PATH to the supplied
// base URL and uses the SFU response, not this URL, to connect its media socket.
// A distinct local URL per operation also distinguishes grants that share a
// cached membership credential. Only the original SFU URL reaches WebAPI.
export class GroupCallSfuScopes {
  readonly #active = new Map<string, RequestScope>();

  open(
    sfuUrl: string,
    conversationId: string,
    canUseGroupCall: () => boolean
  ): Readonly<{ nativeUrl: string; close: () => void }> {
    const nativeUrl = `${LOCAL_SFU_PREFIX}${randomUUID()}`;
    const requestUrl = `${nativeUrl}${PARTICIPANTS_PATH}`;
    const scope: RequestScope = {
      conversationId,
      sfuUrl: `${sfuUrl.replace(/\/+$/, '')}${PARTICIPANTS_PATH}`,
      assertAdmission: () =>
        requireGroupCallAdmission(
          () => this.#active.get(requestUrl) === scope && canUseGroupCall()
        ),
    };
    this.#active.set(requestUrl, scope);
    return {
      nativeUrl,
      close: () => {
        this.#active.delete(requestUrl);
      },
    };
  }

  closeForConversation(conversationId: string): void {
    for (const [url, scope] of this.#active) {
      if (scope.conversationId === conversationId) {
        this.#active.delete(url);
      }
    }
  }

  resolve(url: string): RequestScope | undefined {
    if (!url.startsWith(LOCAL_SFU_PREFIX)) {
      return undefined;
    }

    const scope = this.#active.get(url);
    if (!scope) {
      throw new GroupAdmissionSendError();
    }
    scope.assertAdmission();
    return scope;
  }
}
