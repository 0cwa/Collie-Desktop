// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { captureConversationImagePreview } from '../../util/captureConversationImagePreview.std.ts';
import {
  getConversationPreviewType,
  MAX_PREVIEW_INPUT_BYTES,
} from '../../util/conversationImagePreview.std.ts';
import {
  IMAGE_BMP,
  IMAGE_JPEG,
  IMAGE_PNG,
  IMAGE_WEBP,
} from '../../types/MIME.std.ts';

describe('captureConversationImagePreview', () => {
  it('recognizes only the four advertised still types and their aliases', () => {
    assert.equal(getConversationPreviewType('image/jpg'), IMAGE_JPEG);
    assert.equal(getConversationPreviewType('image/X-MS-BMP'), IMAGE_BMP);
    assert.equal(getConversationPreviewType('IMAGE/WEBP'), IMAGE_WEBP);
    assert.equal(getConversationPreviewType('image/png'), IMAGE_PNG);
    for (const type of ['image/gif', 'image/avif', 'image/svg+xml', null, 1]) {
      assert.isUndefined(getConversationPreviewType(type));
    }
  });

  it('skips oversized WebP before reading and checks actual BMP bytes before decoding', async () => {
    const tooBig = MAX_PREVIEW_INPUT_BYTES + 1;
    const webp = { contentType: IMAGE_WEBP, path: 'image', size: tooBig };
    const bmp = { contentType: IMAGE_BMP, path: 'image', size: 12 };
    const reads: Array<string> = [];
    let decoded = false;
    const dependencies = {
      read: async ({ contentType }: { contentType: string }) => {
        reads.push(contentType);
        return new Uint8Array(tooBig);
      },
      decode: async () => {
        decoded = true;
        return null;
      },
      write: async () => {
        throw new Error('there is no preview to write');
      },
    };
    assert.strictEqual(
      await captureConversationImagePreview(webp, dependencies),
      webp
    );
    assert.strictEqual(
      await captureConversationImagePreview(bmp, dependencies),
      bmp
    );
    assert.deepEqual(reads, [IMAGE_BMP]);
    assert.isFalse(decoded);
  });

  it('keeps the original and writes no thumbnail on an ordinary decoder failure', async () => {
    const attachment = { contentType: IMAGE_PNG, path: 'image', size: 1 };
    let decodeCalled = false;
    let writeCalled = false;

    const result = await captureConversationImagePreview(attachment, {
      read: async () => new Uint8Array(1),
      decode: async () => {
        decodeCalled = true;
        return null;
      },
      write: async () => {
        writeCalled = true;
        throw new Error('there is no preview to write');
      },
    });

    assert.isTrue(decodeCalled);
    assert.isFalse(writeCalled);
    assert.strictEqual(result, attachment);
  });
});
