// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { SignalService as Proto } from '../protobuf/index.std.ts';

describe('provisional Collie story wire overlays', () => {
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
