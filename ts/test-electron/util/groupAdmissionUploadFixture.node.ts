// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import tls from 'node:tls';
import type { SinonSandbox } from 'sinon';
import { drop } from '../../util/drop.std.ts';

export async function startAttachmentUploadCdn(
  sandbox: SinonSandbox,
  onResume: () => Promise<void>
): Promise<{
  port: number;
  methods: ReadonlyArray<string | undefined>;
  close: () => Promise<void>;
}> {
  const [ca, cert, key] = await Promise.all([
    readFile('packages/mock-server/certs/ca-cert.pem'),
    readFile('packages/mock-server/certs/full-cert.pem'),
    readFile('packages/mock-server/certs/key.pem'),
  ]);
  const methods: Array<string | undefined> = [];
  const cdn = createServer({ cert, key }, (request, response) => {
    methods.push(request.method);
    if (request.method === 'POST') {
      // Disconnect after accepting bytes so the real TUS implementation
      // checks the current offset and tries to resume.
      request.once('data', () => request.destroy());
      return;
    }
    if (request.method === 'HEAD') {
      drop(
        (async () => {
          try {
            await onResume();
            response.writeHead(200, { 'Upload-Offset': '0' }).end();
          } catch (error) {
            response.destroy(error);
          }
        })()
      );
      return;
    }
    response.writeHead(500).end();
  });
  cdn.listen(0, '127.0.0.1');
  await once(cdn, 'listening');
  const close = async () => {
    const closed = once(cdn, 'close');
    cdn.close();
    cdn.closeAllConnections();
    await closed;
  };

  try {
    const address = cdn.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected the synthetic CDN loopback address');
    }
    const { port } = address;
    const connect = tls.connect.bind(tls);
    sandbox
      .stub(tls, 'connect')
      .callThrough()
      .withArgs(port)
      .callsFake(() =>
        connect(port, '127.0.0.1', { ca, servername: 'localhost' })
      );
    return { port, methods, close };
  } catch (error) {
    await close();
    throw error;
  }
}
