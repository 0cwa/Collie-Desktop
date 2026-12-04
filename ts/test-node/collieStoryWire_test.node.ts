// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { createHash } from 'node:crypto';
import { SignalService as Proto } from '../protobuf/index.std.ts';
import { storyAttribution } from '../util/storyAttribution.std.ts';
import fixtures from './fixtures/stories-wave2.json' with { type: 'json' };

describe('provisional Collie story wire overlays', () => {
  it('preserves the shared identity and attribution vectors through the codec', () => {
    for (const item of fixtures.attribution) {
      assert.strictEqual(
        storyAttribution(item.reposted, item.usingCollie),
        item.expected
      );
    }
    const vector = fixtures.identity;
    const expiry = Buffer.alloc(8);
    expiry.writeBigUInt64BE(BigInt(vector.expiryMs));
    const postId = createHash('sha256')
      .update('collie.story.v1')
      .update(Buffer.from(vector.nonceHex, 'hex'))
      .update(Buffer.from(vector.digestHex, 'hex'))
      .update(expiry)
      .digest('hex');
    assert.strictEqual(postId, vector.postIdHex);

    const overlay = Proto.CollieStoryMessageOverlay.decode(
      Uint8Array.from(Buffer.from('c23e020801', 'hex'))
    );
    const extension = overlay.collieStoryExtension;
    assert.isNotNull(extension);
    if (!extension) {
      throw new Error('Missing extension');
    }
    extension.postId = Uint8Array.from(Buffer.from(vector.postIdHex, 'hex'));
    extension.contentNonce = Uint8Array.from(
      Buffer.from(vector.nonceHex, 'hex')
    );
    extension.originalContentDigest = Uint8Array.from(
      Buffer.from(vector.digestHex, 'hex')
    );
    extension.originalExpiresAtMs = BigInt(vector.expiryMs);
    const decoded = Proto.CollieStoryMessageOverlay.decode(
      Proto.CollieStoryMessageOverlay.encode(overlay)
    ).collieStoryExtension;
    assert.strictEqual(
      Buffer.from(decoded?.postId ?? []).toString('hex'),
      postId
    );
    assert.strictEqual(decoded?.originalExpiresAtMs, BigInt(vector.expiryMs));
  });
  it('round-trips the complete padded interaction used for Android parity', () => {
    const v = fixtures.interaction;
    const overlay = Proto.CollieContentOverlay.encode({
      collieStoryInteraction: {
        version: v.version,
        storyAuthorAci: Buffer.from(
          v.storyAuthorAci.replaceAll('-', ''),
          'hex'
        ),
        storySentTimestamp: BigInt(v.storySentTimestamp),
        interactionTimestamp: BigInt(v.interactionTimestamp),
        postId: null,
        action: { comment: v.comment },
      },
    });
    assert.strictEqual(Buffer.from(overlay).toString('hex'), v.overlayHex);
    const padding = Uint8Array.from({ length: 256 }, (_, i) => i);
    const content = Proto.Content.encode({
      content: { nullMessage: { padding } },
      senderKeyDistributionMessage: null,
      pniSignatureMessage: null,
      $unknown: [overlay],
    });
    assert.strictEqual(Buffer.from(content).toString('hex'), v.contentHex);
    const stock = Proto.Content.decode(content);
    assert.deepEqual(stock.content?.nullMessage?.padding, padding);
    const decoded =
      Proto.CollieContentOverlay.decode(content).collieStoryInteraction;
    assert.strictEqual(decoded?.action?.comment, v.comment);
    assert.strictEqual(
      decoded?.interactionTimestamp,
      BigInt(v.envelope.clientTimestamp)
    );
    assert.isNull(decoded?.postId);
  });

  it('reads a comment at Content field 1000 without changing stock content', () => {
    const bytes = Uint8Array.from(
      Buffer.from('22020a00c23e0608013a026869', 'hex')
    );
    const stock = Proto.Content.decode(bytes);
    const overlay = Proto.CollieContentOverlay.decode(bytes);
    assert.isNotNull(stock.content?.nullMessage);
    assert.strictEqual(overlay.collieStoryInteraction?.version, 1);
    assert.strictEqual(overlay.collieStoryInteraction?.action?.comment, 'hi');
  });

  it('reads a StoryMessage extension at field 1000', () => {
    const bytes = Uint8Array.from(Buffer.from('c23e020801', 'hex'));
    assert.strictEqual(
      Proto.CollieStoryMessageOverlay.decode(bytes).collieStoryExtension
        ?.version,
      1
    );
    assert.lengthOf(Proto.StoryMessage.decode(bytes).$unknown, 1);
  });
});
