// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.
// oxlint-disable max-classes-per-file -- One protocol, and small.

// A small D-Bus client: method calls and signals. See
// https://dbus.freedesktop.org/doc/dbus-specification.html

import { EventEmitter, once } from 'node:events';
import { connect, type Socket } from 'node:net';

import { SECOND } from './durations/index.std.ts';

export const METHOD_CALL = 1;
export const METHOD_RETURN = 2;
export const ERROR = 3;
export const SIGNAL = 4;

const LITTLE_ENDIAN = 'l'.charCodeAt(0);
const HEADER_SIGNATURE = 'yyyyuua(yv)';
const BUS = 'org.freedesktop.DBus';
const MAX_MESSAGE_SIZE = 1024 * 1024;
const CALL_TIMEOUT = 25 * SECOND;

export type DBusMessageType = Readonly<{
  type: number;
  serial: number;
  path?: string;
  interface?: string;
  member?: string;
  errorName?: string;
  replySerial?: number;
  sender?: string;
  body: ReadonlyArray<unknown>;
}>;

export type DBusCallType = Readonly<{
  destination: string;
  path: string;
  interface: string;
  member: string;
  // All arguments are strings unless `signature` says otherwise.
  args?: ReadonlyArray<unknown>;
  signature?: string;
}>;

export class DBusError extends Error {
  readonly errorName: string;

  constructor(errorName: string, message: string) {
    super(`${errorName}: ${message}`);
    this.errorName = errorName;
    this.name = 'DBusError';
  }
}

function splitSignature(signature: string): Array<string> {
  const types: Array<string> = [];
  let position = 0;
  while (position < signature.length) {
    const start = position;
    while (signature[position] === 'a') {
      position += 1;
    }
    let depth = 0;
    do {
      const char = signature[position];
      if (char === undefined) {
        throw new Error('dbus: incomplete signature');
      }
      if (char === '(' || char === '{') {
        depth += 1;
      } else if (char === ')' || char === '}') {
        depth -= 1;
      }
      position += 1;
    } while (depth > 0);
    types.push(signature.slice(start, position));
  }
  return types;
}

const ALIGNMENT: Record<string, number> = {
  y: 1,
  g: 1,
  v: 1,
  n: 2,
  q: 2,
  x: 8,
  t: 8,
  d: 8,
  '(': 8,
  '{': 8,
};

class Writer {
  readonly #bytes: Array<number> = [];

  #pad(size: number): void {
    while (this.#bytes.length % size !== 0) {
      this.#bytes.push(0);
    }
  }

  #uint32(value: number): Buffer<ArrayBuffer> {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32LE(value);
    return buffer;
  }

  /** Variants are `[type, value]`, and dictionaries are arrays of pairs. */
  write(type: string, value: unknown): void {
    const kind = type.charAt(0);
    this.#pad(ALIGNMENT[kind] ?? 4);
    switch (kind) {
      case 'y':
        this.#bytes.push(value as number);
        break;
      case 'b':
      case 'u':
        this.#bytes.push(...this.#uint32(Number(value)));
        break;
      case 's':
      case 'o': {
        const text = Buffer.from(value as string, 'utf8');
        this.#bytes.push(...this.#uint32(text.length), ...text, 0);
        break;
      }
      case 'g': {
        const text = Buffer.from(value as string, 'latin1');
        this.#bytes.push(text.length, ...text, 0);
        break;
      }
      case 'v': {
        const [innerType, inner] = value as [string, unknown];
        this.write('g', innerType);
        this.write(innerType, inner);
        break;
      }
      case '(':
      case '{':
        this.writeAll(type.slice(1, -1), value as ReadonlyArray<unknown>);
        break;
      case 'a': {
        const itemType = type.slice(1);
        const lengthAt = this.#bytes.length;
        this.#bytes.push(0, 0, 0, 0);
        this.#pad(ALIGNMENT[itemType.charAt(0)] ?? 4);
        const start = this.#bytes.length;
        for (const item of value as ReadonlyArray<unknown>) {
          this.write(itemType, item);
        }
        this.#bytes.splice(
          lengthAt,
          4,
          ...this.#uint32(this.#bytes.length - start)
        );
        break;
      }
      default:
        throw new Error('dbus: unknown type');
    }
  }

  writeAll(signature: string, values: ReadonlyArray<unknown>): void {
    splitSignature(signature).forEach((type, index) =>
      this.write(type, values[index])
    );
  }

  finish(alignment: number): Buffer<ArrayBuffer> {
    this.#pad(alignment);
    return Buffer.from(this.#bytes);
  }
}

export function encodeMessage(
  message: DBusMessageType & Readonly<{ destination?: string }>,
  signature: string
): Buffer<ArrayBuffer> {
  const body = new Writer();
  body.writeAll(signature, message.body);
  const bodyBytes = body.finish(1);

  const fields = [
    [1, ['o', message.path]],
    [2, ['s', message.interface]],
    [3, ['s', message.member]],
    [4, ['s', message.errorName]],
    [5, ['u', message.replySerial]],
    [6, ['s', message.destination]],
    [7, ['s', message.sender]],
    [8, ['g', signature || undefined]],
  ].filter(([, field]) => (field as Array<unknown>)[1] !== undefined);
  const header = new Writer();
  header.writeAll(HEADER_SIGNATURE, [
    LITTLE_ENDIAN,
    message.type,
    0,
    1,
    bodyBytes.length,
    message.serial,
    fields,
  ]);
  return Buffer.concat([header.finish(8), bodyBytes]);
}

// Every read is checked by Buffer, so bad data throws and closes the connection.
class Reader {
  readonly #buffer: Buffer<ArrayBuffer>;
  position = 0;

  constructor(buffer: Buffer<ArrayBuffer>) {
    this.#buffer = buffer;
  }

  align(size: number): void {
    this.position = Math.ceil(this.position / size) * size;
  }

  #take(size: number): number {
    const start = this.position;
    this.position += size;
    return start;
  }

  #text(length: number): string {
    const start = this.#take(length + 1);
    if (this.position > this.#buffer.length) {
      throw new RangeError('dbus: text is too long');
    }
    return this.#buffer.toString('utf8', start, start + length);
  }

  read(type: string, depth = 0): unknown {
    if (depth > 32) {
      throw new Error('dbus: nested too deeply');
    }
    const kind = type.charAt(0);
    this.align(ALIGNMENT[kind] ?? 4);
    switch (kind) {
      case 'y':
        return this.#buffer.readUInt8(this.#take(1));
      case 'b':
        return this.#buffer.readUInt32LE(this.#take(4)) !== 0;
      case 'n':
        return this.#buffer.readInt16LE(this.#take(2));
      case 'q':
        return this.#buffer.readUInt16LE(this.#take(2));
      case 'i':
        return this.#buffer.readInt32LE(this.#take(4));
      case 'u':
      case 'h':
        return this.#buffer.readUInt32LE(this.#take(4));
      case 'x':
        return this.#buffer.readBigInt64LE(this.#take(8));
      case 't':
        return this.#buffer.readBigUInt64LE(this.#take(8));
      case 'd':
        return this.#buffer.readDoubleLE(this.#take(8));
      case 's':
      case 'o':
        return this.#text(this.#buffer.readUInt32LE(this.#take(4)));
      case 'g':
        return this.#text(this.#buffer.readUInt8(this.#take(1)));
      case 'v':
        return this.read(this.read('g') as string, depth + 1);
      case '(':
      case '{':
        return splitSignature(type.slice(1, -1)).map(item =>
          this.read(item, depth + 1)
        );
      case 'a': {
        const length = this.#buffer.readUInt32LE(this.#take(4));
        const itemType = type.slice(1);
        this.align(ALIGNMENT[itemType.charAt(0)] ?? 4);
        const end = this.position + length;
        if (end > this.#buffer.length) {
          throw new RangeError('dbus: array is too long');
        }
        const items: Array<unknown> = [];
        while (this.position < end) {
          items.push(this.read(itemType, depth + 1));
        }
        return items;
      }
      default:
        throw new Error('dbus: unknown type');
    }
  }
}

/** Returns undefined until `data` holds a whole message. */
export function decodeMessage(
  data: Buffer<ArrayBuffer>
): Readonly<{ message: DBusMessageType; size: number }> | undefined {
  if (data.length < 16) {
    return undefined;
  }
  if (data.readUInt8(0) !== LITTLE_ENDIAN) {
    throw new Error('dbus: unsupported byte order');
  }
  const bodyLength = data.readUInt32LE(4);
  const bodyStart = Math.ceil((16 + data.readUInt32LE(12)) / 8) * 8;
  const size = bodyStart + bodyLength;
  if (size > MAX_MESSAGE_SIZE) {
    throw new RangeError('dbus: message is too long');
  }
  if (data.length < size) {
    return undefined;
  }

  const header = new Reader(data.subarray(0, bodyStart));
  const [, type, , , , serial, fieldList] = splitSignature(
    HEADER_SIGNATURE
  ).map(item => header.read(item));
  const fields = new Map(fieldList as Array<[number, unknown]>);
  const body = new Reader(data.subarray(bodyStart, size));
  return {
    size,
    message: {
      type: type as number,
      serial: serial as number,
      path: fields.get(1) as string | undefined,
      interface: fields.get(2) as string | undefined,
      member: fields.get(3) as string | undefined,
      errorName: fields.get(4) as string | undefined,
      replySerial: fields.get(5) as number | undefined,
      sender: fields.get(7) as string | undefined,
      body: splitSignature((fields.get(8) as string | undefined) ?? '').map(
        item => body.read(item)
      ),
    },
  };
}

function getSocketPath(address: string): string {
  for (const option of address.split(';')) {
    const match = /^unix:(?:.*,)?(path|abstract)=([^,]+)/.exec(option);
    if (match?.[2]) {
      const path = decodeURIComponent(match[2]);
      return match[1] === 'abstract' ? `\0${path}` : path;
    }
  }
  throw new Error('dbus: no usable address');
}

/** For `addMatch`: tells when a name gets, changes or loses its owner. */
export function ownerRule(name: string): string {
  return `type='signal',sender='${BUS}',member='NameOwnerChanged',arg0='${name}'`;
}

/** The new owner of `name`, or an empty string, if `message` is about that. */
export function getNewOwner(
  message: DBusMessageType,
  name: string
): string | undefined {
  return message.sender === BUS &&
    message.member === 'NameOwnerChanged' &&
    message.body[0] === name
    ? String(message.body[2])
    : undefined;
}

export type BusType = 'session' | 'system';

function getAddress(bus: BusType): string {
  if (bus === 'system') {
    return (
      process.env.DBUS_SYSTEM_BUS_ADDRESS ??
      'unix:path=/run/dbus/system_bus_socket'
    );
  }
  return (
    process.env.DBUS_SESSION_BUS_ADDRESS ??
    `unix:path=${process.env.XDG_RUNTIME_DIR ?? ''}/bus`
  );
}

/** Emits `signal` for each signal, and `close` once. */
export class DBusConnection extends EventEmitter<{
  signal: [DBusMessageType];
  close: [];
}> {
  readonly #socket: Socket;
  readonly #calls = new Map<
    number,
    Readonly<{
      resolve: (body: ReadonlyArray<unknown>) => void;
      reject: (error: Error) => void;
      timeout: NodeJS.Timeout;
    }>
  >();
  #serial = 0;
  #received: Buffer<ArrayBuffer> = Buffer.alloc(0);

  private constructor(socket: Socket) {
    super();
    this.#socket = socket;
  }

  /** `abortSignal` closes the connection, also while it opens. */
  static async open(
    bus: BusType,
    abortSignal?: AbortSignal
  ): Promise<DBusConnection> {
    abortSignal?.throwIfAborted();
    const socket = connect({ path: getSocketPath(getAddress(bus)) });
    abortSignal?.addEventListener('abort', () => socket.destroy(), {
      once: true,
    });
    const closed = new AbortController();
    socket.once('close', () => closed.abort());
    // `close` always follows, and rejects the calls.
    socket.on('error', () => undefined);
    const { signal } = closed;
    try {
      socket.setTimeout(CALL_TIMEOUT, () =>
        socket.destroy(new Error('dbus: timed out'))
      );
      await once(socket, 'connect', { signal });
      const uid = Buffer.from(String(process.getuid?.() ?? '')).toString('hex');
      socket.write(`\0AUTH EXTERNAL ${uid}\r\n`);
      const [reply] = (await once(socket, 'data', { signal })) as [
        Buffer<ArrayBuffer>,
      ];
      if (!reply.toString('latin1').startsWith('OK ')) {
        throw new Error('dbus: not allowed to connect');
      }
      socket.setTimeout(0);
      socket.write('BEGIN\r\n');
    } catch (error) {
      socket.destroy();
      throw error;
    }

    const connection = new DBusConnection(socket);
    connection.#listen();
    try {
      await connection.#callBus('Hello');
    } catch (error) {
      connection.close();
      throw error;
    }
    return connection;
  }

  close(): void {
    this.#socket.destroy();
  }

  async call(call: DBusCallType): Promise<ReadonlyArray<unknown>> {
    if (this.#socket.destroyed) {
      throw new Error('dbus: connection is closed');
    }
    this.#serial += 1;
    const serial = this.#serial;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#calls.delete(serial);
        reject(new Error(`dbus: no answer to ${call.member}`));
      }, CALL_TIMEOUT);
      this.#calls.set(serial, { resolve, reject, timeout });
      const { args = [], signature = 's'.repeat(args.length), ...rest } = call;
      this.#socket.write(
        encodeMessage(
          { type: METHOD_CALL, serial, body: args, ...rest },
          signature
        )
      );
    });
  }

  /** Asks for signals that match `rule`. Others can arrive too. */
  async addMatch(rule: string): Promise<void> {
    await this.#callBus('AddMatch', [rule]);
  }

  /** Who owns a name now. Compare it with a signal's sender to trust it. */
  async getNameOwner(name: string): Promise<string> {
    const [owner] = await this.#callBus('GetNameOwner', [name]);
    return String(owner);
  }

  async #callBus(
    member: string,
    args?: ReadonlyArray<string>
  ): Promise<ReadonlyArray<unknown>> {
    return this.call({
      destination: BUS,
      path: '/org/freedesktop/DBus',
      interface: BUS,
      member,
      args,
    });
  }

  #listen(): void {
    this.#socket.on('data', data => {
      this.#received = Buffer.concat([this.#received, data]);
      try {
        for (
          let decoded = decodeMessage(this.#received);
          decoded;
          decoded = decodeMessage(this.#received)
        ) {
          this.#received = this.#received.subarray(decoded.size);
          this.#handle(decoded.message);
        }
      } catch (error) {
        this.#socket.destroy(error instanceof Error ? error : undefined);
      }
    });
    this.#socket.on('close', () => {
      for (const { reject, timeout } of this.#calls.values()) {
        clearTimeout(timeout);
        reject(new Error('dbus: connection closed'));
      }
      this.#calls.clear();
      this.emit('close');
    });
  }

  #handle(message: DBusMessageType): void {
    if (message.type === SIGNAL) {
      this.emit('signal', message);
      return;
    }
    if (message.type !== METHOD_RETURN && message.type !== ERROR) {
      return;
    }
    const call = this.#calls.get(message.replySerial ?? 0);
    if (!call) {
      return;
    }
    this.#calls.delete(message.replySerial ?? 0);
    clearTimeout(call.timeout);
    if (message.type === ERROR) {
      call.reject(
        new DBusError(
          message.errorName ?? '',
          (message.body[0] ?? '') as string
        )
      );
    } else {
      call.resolve(message.body);
    }
  }
}
