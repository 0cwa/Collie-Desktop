const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');

const load = createRequire(path.join(process.cwd(), 'package.json'));
load('tsx/cjs/api').register();
require('./verify-profile.cjs');
const { expect } = load('playwright/test');
const { Bootstrap } = load('./ts/test-mock/bootstrap.node.ts');
const { selectAxoOption } = load('./ts/test-mock/helpers.node.ts');

const modeColors = {
  Light: {
    Blue: 'rgb(250, 248, 255)',
    Teal: 'rgb(238, 253, 248)',
    Plum: 'rgb(255, 249, 238)',
    Slate: 'rgb(251, 249, 250)',
  },
  Dark: {
    Blue: 'rgb(18, 19, 24)',
    Teal: 'rgb(9, 22, 19)',
    Plum: 'rgb(22, 19, 9)',
    Slate: 'rgb(19, 19, 20)',
  },
};

function linear(value) {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function luminance([red, green, blue]) {
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

function composite(foreground, background) {
  const alpha = foreground[3] / 255;
  return foreground.slice(0, 3).map((channel, index) => channel * alpha + background[index] * (1 - alpha));
}

function contrast(foreground, background) {
  const b = luminance(background);
  const f = luminance(composite(foreground, background));
  return (Math.max(f, b) + 0.05) / (Math.min(f, b) + 0.05);
}

async function measure(page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const rgb = color => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = '#010203';
      context.fillStyle = color;
      if (context.fillStyle === '#010203') {
        throw new Error('Unresolved color ' + color);
      }
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data);
    };
    const body = document.body;
    const rail = body.querySelector('.NavTabs');
    const selected = rail.querySelector('[aria-selected=true]');
    const selectedBg = selected.querySelector('.NavTabs__ItemButton');
    const selectedIcon = selected.querySelector('.NavTabs__ItemIcon');
    const probe = document.createElement('div');
    body.append(probe);
    const token = name => {
      probe.style.color = 'var(--axo-color-' + name + ')';
      return rgb(getComputedStyle(probe).color);
    };
    try {
      return {
        canvas: rgb(getComputedStyle(body).backgroundColor),
        rail: rgb(getComputedStyle(rail).backgroundColor),
        raised: token('surface-quaternary'),
        selected: rgb(getComputedStyle(selectedBg).backgroundColor),
        selectedIcon: rgb(getComputedStyle(selectedIcon).backgroundColor),
        primary: rgb(getComputedStyle(body).color),
        secondary: token('label-secondary'),
        accent: token('label-accent'),
        focus: token('border-focused-outer'),
        strong: token('fill-accent'),
        pressed: token('fill-accent-pressed'),
        onStrong: token('label-primary-oncolor'),
        accentTint: token('fill-accent-tint-pressed'),
        bubble: getComputedStyle(body).getPropertyValue('--system-chat-bubble-color'),
      };
    } finally {
      probe.remove();
    }
  });
}

async function run() {
  const bootstrap = new Bootstrap({ contactCount: 1 });
  let app;
  try {
    await bootstrap.init();
    app = await bootstrap.link();
    const [friend] = bootstrap.contacts;
    await friend.sendText(bootstrap.desktop, 'Synthetic conversation', { timestamp: bootstrap.getTimestamp() });
    const page = await app.getWindow();
    await page.getByTestId('NavTabsItem--Settings').click();
    await page.getByRole('button', { name: 'Appearance' }).click();
    const palette = page.getByRole('combobox', { name: 'Color palette' });
    const theme = page.getByRole('combobox', { name: 'Theme', exact: true });
    const pureBlack = page.getByRole('switch', { name: 'Pure black' });
    const body = page.locator('body');
    await expect(palette).toContainText('Collie');
    const defaultBubble = (await measure(page)).bubble;
    assert.ok(defaultBubble);
    const rows = [];
    for (const increasedContrast of [false, true]) {
      await page.emulateMedia({ contrast: increasedContrast ? 'more' : 'no-preference' });
      await pureBlack.uncheck();
      for (const mode of ['Light', 'Dark', 'Pure black']) {
        await selectAxoOption(page, theme, { name: mode === 'Pure black' ? 'Dark' : mode, exact: true });
        if (mode === 'Pure black') {
          await pureBlack.check();
        }
        for (const name of Object.keys(modeColors.Light)) {
          await selectAxoOption(page, palette, { name, exact: true });
          await expect(palette).toContainText(name);
          await expect(body).toHaveCSS('background-color', mode === 'Pure black' ? 'rgb(0, 0, 0)' : modeColors[mode][name]);
          const c = await measure(page);
          assert.equal(c.bubble, defaultBubble, 'Palette altered the independent System chat color');
          assert.notDeepEqual(c.rail, c.canvas, 'Raised navigation should stay distinct');
          const criteria = [
            [c.primary, c.canvas, 4.5, 'main text'],
            [c.secondary, c.rail, 4.5, 'secondary text'],
            [c.accent, c.rail, 4.5, 'accent text'],
            [c.accent, composite(c.accentTint, c.raised), 4.5, 'accent text on raised pressed tint'],
            [c.focus, c.rail, 3, 'focus ring'],
            [c.selectedIcon, c.selected, 3, 'selected navigation icon'],
            [c.onStrong, c.strong, 4.5, 'strong button text'],
            [c.onStrong, c.pressed, 4.5, 'pressed strong button text'],
          ];
          const values = criteria.map(([foreground, background, minimum, role]) => {
            const ratio = contrast(foreground, background);
            assert.ok(ratio >= minimum, name + ' ' + mode + ' ' + (increasedContrast ? 'more ' : '') + role + ' ' + ratio + ' < ' + minimum);
            return ratio.toFixed(2);
          });
          rows.push([increasedContrast ? 'More' : 'Standard', mode, name, ...values].join('\t'));
        }
      }
    }
    console.log('Contrast\tMode\tPalette\tMain text\tSecondary text\tAccent text\tAccent pressed tint\tFocus ring\tSelected icon\tButton text\tPressed button text');
    console.log(rows.join('\n'));

    await page.emulateMedia({ contrast: 'no-preference' });
    await selectAxoOption(page, palette, { name: 'Plum', exact: true });
    await page.keyboard.press('Tab');
    const selected = page.getByTestId('NavTabsItem--Settings');
    await selected.focus();
    await expect(selected).toBeFocused();
    const focus = await selected.locator('.NavTabs__ItemButton').evaluate(node => getComputedStyle(node).boxShadow);
    assert.ok(focus.includes('234, 180, 247'), 'Keyboard focus ring should use Plum in Dark: ' + focus);
    await page.screenshot({ path: process.env.ARTIFACTS_DIR + '/pure-black-plum.png' });
    console.log('Verified Plum keyboard focus with Pure black and captured the Appearance pane.');

    const conversation = page.locator('.Inbox__conversation-stack');
    async function openChatColor() {
      await page.getByTestId('NavTabsItem--Chats').click();
      await page.locator('#LeftPane').getByTestId(friend.device.aci).click();
      await conversation.getByRole('button', { name: 'More Info' }).click();
      await page.getByRole('menuitem', { name: 'Chat settings' }).click();
      await conversation.getByRole('button', { name: 'Chat color' }).click();
    }

    await openChatColor();
    const system = conversation.getByRole('option', { name: 'System' });
    await system.click();
    await expect(system).toHaveAttribute('aria-selected', 'true');
    const sample = conversation.locator('[data-sample-gradient-layer]').first();
    const systemColor = await sample.evaluate(node => getComputedStyle(node).backgroundColor);

    await page.getByTestId('NavTabsItem--Settings').click();
    await page.getByRole('button', { name: 'Appearance' }).click();
    await selectAxoOption(page, palette, { name: 'Teal', exact: true });
    await openChatColor();
    await expect(system).toHaveAttribute('aria-selected', 'true');
    await expect(sample).toHaveCSS('background-color', systemColor);
    console.log('The actual System bubble picker kept its color and per-chat selection after a chrome palette change.');
  } finally {
    try {
      await app?.close();
    } finally {
      await bootstrap.teardown();
    }
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
