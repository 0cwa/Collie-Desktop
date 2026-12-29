// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { LocalBackupFolders } from '../types/LocalExport.std.ts';
import PQueue from 'p-queue';
import type {
  StorageAccessType as Access,
  StorageInterface,
} from '../types/Storage.d.ts';
import { User } from './storage/User.std.ts';
import { Blocked } from './storage/Blocked.std.ts';

import type { DataReader, DataWriter } from '../sql/Client.dom.ts';
import { createLogger } from '../logging/log.std.ts';
import {
  getIncomingCallOverride,
  getIncomingCallPermissionKey,
  isDeviceCallingAllowed,
  type ConversationCallPermissions,
  type IncomingCallPermissionTarget,
  type IncomingConversationCallPermission,
  type LocalCallPermissionKey,
} from '../util/callPermissions.std.ts';
import type { AciString } from '../types/ServiceId.std.ts';
import type { GroupAdmissionDocument } from '../util/groupAdmission.std.ts';

const log = createLogger('Storage');

export const DEFAULT_AUTO_DOWNLOAD_ATTACHMENT = {
  photos: true,
  videos: true,
  audio: true,
  documents: true,
};

type FetchOptionsType = Readonly<{
  DataReader: Pick<typeof DataReader, 'getAllItems'>;
  DataWriter: Pick<
    typeof DataWriter,
    | 'createOrUpdateItem'
    | 'removeItemById'
    | 'setReadReceiptSettingAndGeneration'
  >;
}>;

const legacyRestrictions = {
  'read-receipt-setting': 'chatReadReceiptPolicies',
  typingIndicators: 'chatTypingPolicies',
} as const;

type PrivacySetting = keyof typeof legacyRestrictions;

// Older builds could suppress either direction independently. Fall back to
// off if any choice was restrictive or cannot be interpreted safely.
function needsLocalOptIn(value: unknown): boolean {
  if (value === undefined) {
    return false;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return true;
  }
  return Object.values(value).some(entry => {
    if (!entry || typeof entry !== 'object') {
      return true;
    }
    const { custom } = entry;
    return custom === undefined
      ? !Number.isSafeInteger(entry.sendGeneration)
      : custom?.send !== true || custom?.show !== true;
  });
}

export class Storage implements StorageInterface {
  public readonly user: User;

  public readonly blocked: Blocked;

  #sql: FetchOptionsType | undefined;
  #ready = false;
  readonly #callPermissionWrites = new PQueue({ concurrency: 1 });
  readonly #publishedGroupHubWrites = new PQueue({ concurrency: 1 });
  readonly #backupFolderWrites = new PQueue({ concurrency: 1 });
  readonly #chatFolderRuleWrites = new PQueue({ concurrency: 1 });
  readonly #callPermissionGenerations: Record<LocalCallPermissionKey, number> =
    {
      allowIncomingDirectCalls: 0,
      allowIncomingGroupCalls: 0,
    };
  #typingIndicatorGeneration = 0;
  readonly #needsOptIn = new Set<PrivacySetting>();
  #readyCallbacks: Array<() => void> = [];
  #items: Partial<Access> = Object.create(null);

  constructor() {
    this.user = new User(this);
    this.blocked = new Blocked(this);
  }

  // `StorageInterface` implementation

  public get<K extends keyof Access, V extends Access[K]>(
    key: K
  ): V | undefined;

  public get<K extends keyof Access>(
    key: K,
    defaultValue: Exclude<Access[K], undefined>
  ): Exclude<Access[K], undefined>;

  public get<K extends keyof Access>(
    key: K,
    defaultValue?: Access[K]
  ): Access[K] | undefined {
    if (!this.#ready) {
      log.error('Called storage.get before storage is ready. key:', key);
    }

    const item = this.#items[key];
    if (item === undefined) {
      return defaultValue;
    }

    return item;
  }

  public put<K extends keyof Access>(key: K, value: Access[K]): Promise<void> {
    return this.#put(key, value, false);
  }

  async #put<K extends keyof Access>(
    key: K,
    value: Access[K],
    localOptIn: boolean
  ): Promise<void> {
    if (!this.#ready) {
      log.error('Called storage.put before storage is ready. key:', key);
    }
    if (this.#sql == null) {
      throw new Error('Call fetch() first');
    }

    if (
      key === 'typingIndicators' &&
      typeof value === 'boolean' &&
      (localOptIn || value !== (this.#items.typingIndicators ?? false))
    ) {
      this.#typingIndicatorGeneration += 1;
      if (!value) {
        window.ConversationController?.getAll().forEach(conversation => {
          conversation.cancelPendingTyping();
          conversation.clearContactTypingTimers();
        });
      }
    }

    const readReceiptSettingChanged =
      key === 'read-receipt-setting' &&
      typeof value === 'boolean' &&
      (localOptIn || value !== (this.#items['read-receipt-setting'] ?? false));
    if (readReceiptSettingChanged) {
      const generation = (this.#items.readReceiptGlobalSendGeneration ?? 0) + 1;
      this.#items.readReceiptGlobalSendGeneration = generation;
      this.#items[key] = value;
      window.reduxActions?.items.putItemExternal(key, value);
      await this.#sql.DataWriter.setReadReceiptSettingAndGeneration(
        value,
        generation
      );
      return;
    }

    this.#items[key] = value;
    window.reduxActions?.items.putItemExternal(key, value);
    await this.#sql.DataWriter.createOrUpdateItem({ id: key, value });
  }

  public async remove<K extends keyof Access>(key: K): Promise<void> {
    if (!this.#ready) {
      log.error('Called storage.remove before storage is ready. key:', key);
    }
    if (this.#sql == null) {
      throw new Error('Call fetch() first');
    }

    delete this.#items[key];
    await this.#sql.DataWriter.removeItemById(key);

    window.reduxActions?.items.removeItemExternal(key);
  }

  public async putGroupAdmission(value: GroupAdmissionDocument): Promise<void> {
    await this.#getDataWriter().createOrUpdateItem({
      id: 'groupAdmission',
      value,
    });
    this.#items.groupAdmission = value;
    window.reduxActions?.items.putItemExternal('groupAdmission', value);
  }

  public async updatePublishedGroupHubs(
    update: (
      current: Access['publishedGroupHubs'] | undefined
    ) => Access['publishedGroupHubs'] | undefined
  ): Promise<boolean> {
    const changed = await this.#publishedGroupHubWrites.add(async () => {
      const value = update(this.#items.publishedGroupHubs);
      if (value === undefined) {
        return false;
      }

      await this.#getDataWriter().createOrUpdateItem({
        id: 'publishedGroupHubs',
        value,
      });
      this.#items.publishedGroupHubs = value;
      window.reduxActions?.items.putItemExternal('publishedGroupHubs', value);
      return true;
    });
    return changed ?? false;
  }

  public async withAccountScopedSettingsWritesPaused(
    clearStorage: () => Promise<void>
  ): Promise<void> {
    await this.#publishedGroupHubWrites.add(async () => {
      await this.#chatFolderRuleWrites.add(() =>
        this.#backupFolderWrites.add(clearStorage)
      );
    });
  }

  // Do not hold up unlink while the native chooser is open. Only serialize
  // the durable write with account reset, and publish after SQLite succeeds.
  public async updateLocalBackupFolder(
    select: (
      previous: Access['localBackupFolder'],
      checkCurrent: () => void
    ) => Promise<LocalBackupFolders | undefined>,
    isCanceled?: () => boolean
  ): Promise<LocalBackupFolders | undefined> {
    const items = this.#items;
    const previous = items.localBackupFolder;
    const aci = this.user.getCheckedAci();
    // Desktop preserves local backups when unlinked. Reject transitions
    // during selection without changing access for a stable offline account.
    const linked = items.chromiumRegistrationDone;
    const registration = items.registrationIdMap?.[aci];
    const checkCurrent = () => {
      if (
        items !== this.#items ||
        items.chromiumRegistrationDone !== linked ||
        this.user.getAci() !== aci ||
        items.registrationIdMap?.[aci] !== registration ||
        items.localBackupFolder !== previous
      ) {
        throw new Error('Local backup configuration changed');
      }
    };
    checkCurrent();
    const value = await select(previous, checkCurrent);
    if (!value || value === previous || isCanceled?.()) {
      return undefined;
    }
    let committed = false;
    await this.#backupFolderWrites.add(async () => {
      checkCurrent();
      if (isCanceled?.()) {
        return;
      }
      await this.#getDataWriter().createOrUpdateItem({
        id: 'localBackupFolder',
        value,
      });
      committed = true;
      if (items === this.#items) {
        items.localBackupFolder = value;
        window.reduxActions?.items.putItemExternal('localBackupFolder', value);
      }
    });
    return committed ? value : undefined;
  }

  public async updateChatFolderRules(
    update: (
      current: Access['collieChatFolderRules'] | undefined
    ) =>
      | Promise<Access['collieChatFolderRules'] | undefined>
      | Access['collieChatFolderRules']
      | undefined
  ): Promise<void> {
    const items = this.#items;
    await this.#chatFolderRuleWrites.add(async () => {
      if (items !== this.#items) {
        return;
      }
      const current = items.collieChatFolderRules;
      const value = await update(current);
      if (items !== this.#items || value === undefined || value === current) {
        return;
      }
      await this.#getDataWriter().createOrUpdateItem({
        id: 'collieChatFolderRules',
        value,
      });
      if (items === this.#items) {
        items.collieChatFolderRules = value;
        window.reduxActions?.items.putItemExternal(
          'collieChatFolderRules',
          value
        );
      }
    });
  }

  public getCallPermissionGeneration(key: LocalCallPermissionKey): number {
    return this.#callPermissionGenerations[key];
  }

  public async setCallPermission(
    key: LocalCallPermissionKey,
    value: boolean
  ): Promise<void> {
    await this.#callPermissionWrites.add(async () => {
      if (value === this.get(key, true)) {
        return;
      }

      await this.#getDataWriter().createOrUpdateItem({ id: key, value });
      this.#items[key] = value;
      this.#callPermissionGenerations[key] += 1;
      window.reduxActions?.items.putItemExternal(key, value);
    });
  }

  public async setDeviceCallingAllowed(allowed: boolean): Promise<boolean> {
    const changed = await this.#callPermissionWrites.add(async () => {
      if (
        allowed === isDeviceCallingAllowed(this.get('deviceCallingPermission'))
      ) {
        return false;
      }

      const value = { allowed, revision: window.crypto.randomUUID() };
      await this.#getDataWriter().createOrUpdateItem({
        id: 'deviceCallingPermission',
        value,
      });
      this.#items.deviceCallingPermission = value;
      window.reduxActions?.items.putItemExternal(
        'deviceCallingPermission',
        value
      );
      return true;
    });
    return changed ?? false;
  }

  public async setIncomingCallOverride(
    ownerAci: AciString,
    target: IncomingCallPermissionTarget,
    permission: IncomingConversationCallPermission
  ): Promise<void> {
    await this.#callPermissionWrites.add(async () => {
      if (this.user.getAci() !== ownerAci) {
        return;
      }

      const current = this.get('conversationCallPermissions');
      if (getIncomingCallOverride(current, ownerAci, target) === permission) {
        return;
      }

      const overrides =
        current?.ownerAci === ownerAci ? { ...current.overrides } : {};
      const key = getIncomingCallPermissionKey(target);
      if (permission === 'inherit') {
        delete overrides[key];
      } else {
        overrides[key] = permission;
      }
      const value: ConversationCallPermissions = { ownerAci, overrides };
      await this.#getDataWriter().createOrUpdateItem({
        id: 'conversationCallPermissions',
        value,
      });
      if (this.user.getAci() !== ownerAci) {
        return;
      }

      this.#items.conversationCallPermissions = value;
      const mode =
        target.kind === 'contact'
          ? 'allowIncomingDirectCalls'
          : 'allowIncomingGroupCalls';
      this.#callPermissionGenerations[mode] += 1;
      window.reduxActions?.items.putItemExternal(
        'conversationCallPermissions',
        value
      );
    });
  }

  public async removeGroupAdmission(): Promise<void> {
    await this.#getDataWriter().removeItemById('groupAdmission');
    delete this.#items.groupAdmission;
    window.reduxActions?.items.removeItemExternal('groupAdmission');
  }

  // Regular methods

  #getDataWriter(): FetchOptionsType['DataWriter'] {
    if (this.#sql == null) {
      throw new Error('Call fetch() first');
    }
    return this.#sql.DataWriter;
  }

  #publishChatRestrictions(): void {
    window.reduxActions?.items.putItemExternal('chatPrivacyOptInsRequired', [
      ...this.#needsOptIn,
    ]);
  }

  // Account sync and story defaults use the unmodified settings. Only
  // Desktop chat behavior needs the additional consent check.
  public getChatSetting(key: PrivacySetting): boolean {
    return !this.#needsOptIn.has(key) && this.get(key, false);
  }

  public async setPrivacySettingFromPreferences(
    key: PrivacySetting,
    enabled: boolean
  ): Promise<void> {
    if (enabled && this.#needsOptIn.has(key)) {
      const items = this.#items;
      // Rotate the send generation even if sync already enabled the setting.
      await this.#put(key, true, true);
      if (items !== this.#items) {
        return;
      }
      await this.#getDataWriter().removeItemById(legacyRestrictions[key]);
      if (items !== this.#items) {
        return;
      }
      this.#needsOptIn.delete(key);
      this.#publishChatRestrictions();
      return;
    }
    await this.put(key, enabled);
  }

  public getTypingIndicatorGeneration(): number {
    return this.#typingIndicatorGeneration;
  }

  // A settings change invalidates queued reads even if sending resumes.
  public getReadReceiptSendToken(): string | undefined {
    if (!this.getChatSetting('read-receipt-setting')) {
      return undefined;
    }
    return `global:${this.get('readReceiptGlobalSendGeneration', 0)}`;
  }

  public onready(callback: () => void): void {
    if (this.#ready) {
      callback();
    } else {
      this.#readyCallbacks.push(callback);
    }
  }

  public async fetch(options: FetchOptionsType): Promise<void> {
    this.#sql = options;
    this.reset();

    Object.assign(this.#items, await options.DataReader.getAllItems());

    // Keep only an opt-in flag in memory. The original record on disk keeps
    // this protection across restarts until the user enables the global switch.
    for (const key of ['read-receipt-setting', 'typingIndicators'] as const) {
      const legacy = legacyRestrictions[key];
      if (needsLocalOptIn(this.#items[legacy])) {
        this.#needsOptIn.add(key);
      }
      delete this.#items[legacy];
    }

    this.#ready = true;
    this.#publishChatRestrictions();

    const chatFolderRules = this.#items.collieChatFolderRules;
    if (chatFolderRules === undefined) {
      window.reduxActions?.items.removeItemExternal('collieChatFolderRules');
    } else {
      window.reduxActions?.items.putItemExternal(
        'collieChatFolderRules',
        chatFolderRules
      );
    }

    const publishedGroupHubs = this.#items.publishedGroupHubs;
    if (publishedGroupHubs === undefined) {
      window.reduxActions?.items.removeItemExternal('publishedGroupHubs');
    } else {
      window.reduxActions?.items.putItemExternal(
        'publishedGroupHubs',
        publishedGroupHubs
      );
    }

    this.blocked.load();
    this.#callListeners();
  }

  public reset(): void {
    this.#ready = false;
    this.#needsOptIn.clear();
    if (this.#items.collieChatFolderRules !== undefined) {
      window.reduxActions?.items.removeItemExternal('collieChatFolderRules');
    }
    if (this.#items.publishedGroupHubs !== undefined) {
      window.reduxActions?.items.removeItemExternal('publishedGroupHubs');
    }
    this.#items = Object.create(null);
    this.blocked.reset();
  }

  public getItemsState(): Partial<Access> {
    if (!this.#ready) {
      log.error('Called getItemsState before storage is ready');
    }

    log.info('getItemsState: now preparing copy of items...');

    const state = Object.create(null);

    const items = this.#items;
    const allKeys = Object.keys(items) as Array<keyof typeof items>;

    for (const key of allKeys) {
      state[key] = items[key];
    }

    state.chatPrivacyOptInsRequired = [...this.#needsOptIn];
    return state;
  }

  #callListeners(): void {
    if (!this.#ready) {
      return;
    }
    const callbacks = this.#readyCallbacks;
    this.#readyCallbacks = [];
    callbacks.forEach(callback => callback());
  }
}

export const itemStorage = new Storage();
