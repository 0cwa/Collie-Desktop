// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { MainSQL } from '../ts/sql/main.main.ts';

type Storage = Readonly<{
  configDir: string;
  eraseConfig: () => void;
  sql: Pick<
    MainSQL,
    | 'sqlRead'
    | 'sqlWrite'
    | 'resumeWriteAccess'
    | 'pauseWriteAccess'
    | 'removeDB'
  >;
}>;

type StorageWork<Result> = (
  storage: Storage,
  trackDetachedWork: (work: Promise<void>) => void,
  mediaLifetime: AbortSignal
) => Result;

export class AccountStorage {
  readonly #storage: Storage;
  readonly #pending = new Set<Promise<unknown>>();
  #mediaLifetime = new AbortController();
  #revoked = false;
  #databaseRemoval: Promise<void> | undefined;
  #databaseRemoved = false;

  constructor(storage: Storage) {
    this.#storage = storage;
  }

  run<Result>(work: StorageWork<Result>): Promise<Awaited<Result>> {
    return this.#run(work, false);
  }

  erase<Result>(work: StorageWork<Result>): Promise<Awaited<Result>> {
    return this.#run(work, true);
  }

  async removeDatabase(): Promise<void> {
    this.#checkAccess(false);
    this.#databaseRemoval = this.#removeDatabase();
    try {
      await this.#databaseRemoval;
    } finally {
      this.#checkNotRevoked();
    }
  }

  async revokeAndDrain(): Promise<void> {
    this.#revoked = true;
    await this.drainAcceptedWork();
  }

  async drainAcceptedWork(): Promise<void> {
    this.#mediaLifetime.abort();
    this.#mediaLifetime = new AbortController();
    this.#storage.sql.resumeWriteAccess();
    await this.#drain();
    await Promise.allSettled([this.#databaseRemoval]);
  }

  async #removeDatabase(): Promise<void> {
    this.#mediaLifetime.abort();
    this.#storage.sql.resumeWriteAccess();
    await this.#drain();
    await this.#storage.sql.removeDB();
    this.#databaseRemoved = true;
  }

  #checkNotRevoked(): void {
    if (this.#revoked) {
      throw new Error('Account storage has been revoked');
    }
  }

  #checkAccess(allowAfterDatabaseRemoval: boolean): void {
    this.#checkNotRevoked();
    if (
      this.#databaseRemoval &&
      !(this.#databaseRemoved && allowAfterDatabaseRemoval)
    ) {
      throw new Error('Account storage database is unavailable');
    }
  }

  async #run<Result>(
    work: StorageWork<Result>,
    allowAfterDatabaseRemoval: boolean
  ): Promise<Awaited<Result>> {
    this.#checkAccess(allowAfterDatabaseRemoval);
    const task = Promise.resolve(
      work(
        this.#storage,
        detached => this.#track(detached),
        this.#mediaLifetime.signal
      )
    );
    this.#track(task);
    try {
      return await task;
    } finally {
      this.#checkAccess(allowAfterDatabaseRemoval);
    }
  }

  #track(work: Promise<unknown>): void {
    this.#pending.add(work);
    void this.#forgetWhenSettled(work);
  }

  async #forgetWhenSettled(work: Promise<unknown>): Promise<void> {
    try {
      await work;
    } catch {
      // The operation's caller owns its error.
    } finally {
      this.#pending.delete(work);
    }
  }

  async #drain(): Promise<void> {
    // An accepted handler can start detached cleanup while the drain is waiting.
    while (this.#pending.size > 0) {
      // oxlint-disable-next-line no-await-in-loop
      await Promise.allSettled(this.#pending);
    }
  }
}
