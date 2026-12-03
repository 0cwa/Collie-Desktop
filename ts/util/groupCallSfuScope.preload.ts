// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { randomUUID } from 'node:crypto';

import { GroupAdmissionSendError } from '../textsecure/Errors.std.ts';
import { requireGroupCallAdmission } from './groupCallAdmission.preload.ts';

const LOCAL_SFU_PREFIX = 'https://group-call-scope.invalid/';
const PARTICIPANTS_PATH = '/v2/conference/participants';
export type CallSfuEndpoint = typeof PARTICIPANTS_PATH | '/v1/call-link';

type RequestScope = {
  conversationId: string;
  sfuUrl: string;
  assertAdmission: () => void;
};

// RingRTC's HTTP callback exposes the URL but no client or group identifier.
// The pinned native implementation appends an operation's endpoint to the
// supplied base URL and uses the SFU response to connect its media socket.
// A distinct local URL per operation also distinguishes grants that share a
// cached membership credential. Only the original SFU URL reaches WebAPI.
export class GroupCallSfuScopes {
  readonly #active = new Map<string, RequestScope>();

  open(
    sfuUrl: string,
    conversationId: string,
    canUseGroupCall: () => boolean,
    endpoint: CallSfuEndpoint = PARTICIPANTS_PATH
  ): Readonly<{ nativeUrl: string; close: () => void }> {
    const nativeUrl = `${LOCAL_SFU_PREFIX}${randomUUID()}`;
    const requestUrl = `${nativeUrl}${endpoint}`;
    const scope: RequestScope = {
      conversationId,
      sfuUrl: `${sfuUrl.replace(/\/+$/, '')}${endpoint}`,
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
