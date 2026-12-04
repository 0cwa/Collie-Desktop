// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { BrowserWindow, IpcMainInvokeEvent, WebFrameMain } from 'electron';
import type { AccountStorage } from './accountStorage.std.ts';
import { requireMainWindowFrame } from './mainWindowIpcSender.std.ts';

// Each committed trusted document gets a new identity for dispatch and replies.
type DocumentGeneration = Readonly<{ frame: WebFrameMain }>;

type WindowBinding = {
  readonly window: BrowserWindow;
  readonly storage: AccountStorage;
  readonly disconnect: () => void;
  document?: DocumentGeneration;
  previousFrameToken?: string;
  ready: Promise<void>;
};

export class AccountStorageIpc {
  readonly #getMainWindow: () => BrowserWindow | undefined;
  readonly #getDocumentUrl: () => string;
  readonly #retired = new Set<Promise<void>>();
  #binding?: WindowBinding;
  #shutdown?: Promise<void>;

  constructor(
    getMainWindow: () => BrowserWindow | undefined,
    getDocumentUrl: () => string
  ) {
    this.#getMainWindow = getMainWindow;
    this.#getDocumentUrl = getDocumentUrl;
  }

  get revoked(): boolean {
    return this.#shutdown != null;
  }

  bindWindow(window: BrowserWindow, storage: AccountStorage): Promise<void> {
    if (this.revoked) {
      throw new Error('Account storage IPC has been revoked');
    }

    const previous = this.#binding;
    if (previous?.window === window) {
      throw new Error('Account storage is already bound to this window');
    }

    previous?.disconnect();
    const sameStorage = previous?.storage === storage;
    const retired =
      previous && !sameStorage
        ? this.#retire(previous.storage)
        : Promise.resolve();

    const contents = window.webContents;
    const invalidateDocument = () => {
      if (binding.document) {
        binding.document = undefined;
        binding.ready = storage.drainAcceptedWork();
      }
    };
    const commitDocument = (_event: unknown, url: string) => {
      invalidateDocument();
      const frame = contents.mainFrame;
      // Avoid reauthorizing a retired frame, even at the same document URL.
      if (
        url === this.#getDocumentUrl() &&
        frame.frameToken !== binding.previousFrameToken
      ) {
        binding.previousFrameToken = frame.frameToken;
        binding.document = { frame };
      }
    };
    const binding: WindowBinding = {
      window,
      storage,
      ready: sameStorage ? storage.drainAcceptedWork() : Promise.resolve(),
      disconnect() {
        binding.document = undefined;
        contents.off('did-navigate', commitDocument);
        contents.off('render-process-gone', invalidateDocument);
        contents.off('destroyed', invalidateDocument);
      },
    };
    this.#binding = binding;
    // The top-level commit precedes IPC from the new preload.
    contents.on('did-navigate', commitDocument);
    contents.on('render-process-gone', invalidateDocument);
    contents.on('destroyed', invalidateDocument);
    return retired;
  }

  revokeAndDrain(): Promise<void> {
    this.#shutdown ??= this.#revokeAndDrain();
    return this.#shutdown;
  }

  async #revokeAndDrain(): Promise<void> {
    const binding = this.#binding;
    this.#binding = undefined;
    if (binding) {
      binding.disconnect();
      void this.#retire(binding.storage);
    }
    const results = await Promise.allSettled(this.#retired);
    const failure = results.find(result => result.status === 'rejected');
    if (failure) {
      throw failure.reason;
    }
  }

  #retire(storage: AccountStorage): Promise<void> {
    const drain = storage.revokeAndDrain();
    this.#retired.add(drain);
    void this.#forgetRetired(drain);
    return drain;
  }

  async #forgetRetired(drain: Promise<void>): Promise<void> {
    try {
      await drain;
    } catch {
      // The caller retiring the storage owns the failure.
    } finally {
      this.#retired.delete(drain);
    }
  }

  handle<Args extends Array<unknown>, Result>(
    work: (storage: AccountStorage, ...args: Args) => Result
  ): (event: IpcMainInvokeEvent, ...args: Args) => Promise<Awaited<Result>> {
    return async (event, ...args) => {
      const binding = this.#binding;
      const document = binding?.document;
      if (!binding || !document) {
        throw new Error('No account storage for the current document');
      }
      this.#checkDocument(event, binding, document);
      await binding.ready;
      this.#checkDocument(event, binding, document);
      try {
        return await work(binding.storage, ...args);
      } finally {
        this.#checkDocument(event, binding, document);
      }
    };
  }

  #checkDocument(
    event: IpcMainInvokeEvent,
    binding: WindowBinding,
    document: DocumentGeneration
  ): void {
    const frame = requireMainWindowFrame(
      event,
      this.#getMainWindow(),
      this.#getDocumentUrl()
    );
    if (
      this.#binding !== binding ||
      binding.document !== document ||
      event.sender !== binding.window.webContents ||
      frame !== document.frame
    ) {
      throw new Error('Account storage document is no longer current');
    }
  }
}
