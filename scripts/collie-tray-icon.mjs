// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { assert } from './utils/assert.mjs';

const logoPath = join(
  import.meta.dirname,
  '..',
  'images',
  'collie-foreground.svg'
);

// Draw large, then halve, because scaling down in one step loses thin lines.
const OVERSAMPLE = 8;

/**
 * Draws Collie's logo on its app icon background.
 *
 * @param {number} size
 * @returns {Promise<Buffer<ArrayBuffer>>}
 */
export async function generateCollieTrayIcon(size) {
  let logo = await readFile(logoPath, 'utf8');
  let zoom = 1.12;
  let offsetX = 0;
  let offsetY = 0;
  if (size <= 16) {
    // The whole logo is unreadable at this size, so show the head up close and
    // leave out the dashed ring.
    const head = logo.replace(/<path[^>]*id="circular-dash-\d+"[^>]*\/>/g, '');
    assert(head !== logo, `Failed to find the dashed ring in ${logoPath}`);
    logo = head;
    zoom = 1.5;
    offsetX = -0.12;
    offsetY = 0.05;
  }
  const image = await loadImage(Buffer.from(logo));

  let width = size * OVERSAMPLE;
  let canvas = createCanvas(width, width);
  let context = canvas.getContext('2d');
  const gradient = context.createLinearGradient(0, 0, 0, width);
  gradient.addColorStop(0, '#FFF3DF');
  gradient.addColorStop(0.42, '#F8B563');
  gradient.addColorStop(1, '#D94819');
  context.fillStyle = gradient;
  context.beginPath();
  context.roundRect(0, 0, width, width, width * 0.22);
  context.fill();
  context.clip();
  const margin = (1 - zoom) / 2;
  context.drawImage(
    image,
    (margin + offsetX) * width,
    (margin + offsetY) * width,
    zoom * width,
    zoom * width
  );

  while (width > size) {
    width /= 2;
    const smaller = createCanvas(width, width);
    context = smaller.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(canvas, 0, 0, width, width);
    canvas = smaller;
  }
  return canvas.toBuffer('image/png');
}
