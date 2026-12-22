// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { once } from 'node:events';
import { createServer, type Server, type Socket } from 'node:net';

import {
  decodeMessage,
  encodeMessage,
  ERROR,
  METHOD_RETURN,
  SIGNAL,
} from '../util/dbus.node.ts';

const OWNER = ':1.7';
const DEVICE = '/net/reactivated/Fprint/Device/0';

const REPLIES: Record<string, [string, ...Array<unknown>]> = {
  Hello: ['s', ':1.8'],
  GetNameOwner: ['s', OWNER],
  GetDefaultDevice: ['o', DEVICE],
  ListEnrolledFingers: ['as', ['right-index-finger']],
  AddMatch: [''],
  Claim: [''],
  VerifyStart: [''],
  VerifyStop: [''],
};

/** A system bus with nothing but fprintd on it. */
export class FakeFprintd {
  readonly calls: Array<string> = [];
  readonly #server: Server;
  readonly #verifying = new Set<Socket>();

  private constructor() {
    this.#server = createServer(socket => this.#serve(socket));
  }

  static async listen(path: string): Promise<FakeFprintd> {
    const fake = new FakeFprintd();
    fake.#server.listen(path);
    await once(fake.#server, 'listening');
    return fake;
  }

  close(): void {
    this.#server.close();
  }

  isVerifying(): boolean {
    return this.#verifying.size > 0;
  }

  /** Returns false if nobody waits for a finger. */
  touch(result: string, sender = OWNER): boolean {
    const [socket] = this.#verifying;
    socket?.write(
      encodeMessage(
        {
          type: SIGNAL,
          serial: 1,
          path: DEVICE,
          interface: 'net.reactivated.Fprint.Device',
          member: 'VerifyStatus',
          sender,
          body: [result, true],
        },
        'sb'
      )
    );
    return socket !== undefined;
  }

  #serve(socket: Socket): void {
    let received: Buffer<ArrayBuffer> = Buffer.alloc(0);
    let isReady = false;
    socket.on('error', () => undefined);
    socket.on('close', () => this.#verifying.delete(socket));
    socket.on('data', data => {
      received = Buffer.concat([received, data]);
      if (!isReady) {
        const begin = received.indexOf('BEGIN\r\n');
        if (begin === -1) {
          // Electron connects too, and also asks to send file descriptors.
          socket.write(
            received.includes('AUTH EXTERNAL')
              ? `OK ${'0'.repeat(32)}\r\n`
              : 'ERROR\r\n'
          );
          received = Buffer.alloc(0);
          return;
        }
        isReady = true;
        received = received.subarray(begin + 7);
      }
      for (
        let decoded = decodeMessage(received);
        decoded;
        decoded = decodeMessage(received)
      ) {
        received = received.subarray(decoded.size);
        const { member = '', serial } = decoded.message;
        this.calls.push(member);
        if (member === 'VerifyStart') {
          this.#verifying.add(socket);
        } else if (member === 'VerifyStop') {
          this.#verifying.delete(socket);
        }
        const reply = REPLIES[member];
        const [signature, ...body] = reply ?? ['s', 'Only fprintd is here'];
        socket.write(
          encodeMessage(
            {
              type: reply ? METHOD_RETURN : ERROR,
              errorName: reply
                ? undefined
                : 'org.freedesktop.DBus.Error.ServiceUnknown',
              serial: 1,
              replySerial: serial,
              sender: 'org.freedesktop.DBus',
              body,
            },
            signature
          )
        );
      }
    });
  }
}
