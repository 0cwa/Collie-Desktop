// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';

import { expect } from 'playwright/test';
import type { Page } from 'playwright';

import type { App } from '../playwright.node.ts';
import { Bootstrap } from '../bootstrap.node.ts';
import { selectAxoOption } from '../helpers.node.ts';
import * as durations from '../../util/durations/index.std.ts';
import { strictAssert } from '../../util/assert.std.ts';

const DESKTOP = { width: 1200, height: 800 } as const;
const MOBILE = { width: 390, height: 844 } as const;
const UPDATE_SETTING_LABEL = 'Automatically download updates';

async function openSettings(page: Page): Promise<void> {
  await page.locator('.NavTabs__ItemIcon--Settings').click();
  await page.getByRole('heading', { name: 'Settings' }).waitFor();
}

async function openGeneral(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'General', exact: true }).click();
  await page.getByRole('listitem', { name: 'Device Name' }).waitFor();
}

async function chooseTheme(
  page: Page,
  theme: 'Light' | 'Dark',
  pureBlack: boolean
): Promise<void> {
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  await selectAxoOption(page, page.getByRole('combobox', { name: 'Theme' }), {
    name: theme,
  });
  const switchControl = page.getByRole('switch', { name: 'Pure black' });
  if ((await switchControl.isChecked()) !== pureBlack) {
    await switchControl.click();
  }
  await openGeneral(page);
}

// Resolve production settings with node-config on both sides of the actual
// release packaging step. Work on copies so an enabled checkout stays enabled.
async function getReleaseConfigurations(): Promise<{
  enabled: boolean;
  disabled: boolean;
}> {
  const root = join(__dirname, '../../..');
  const stage = await mkdtemp(join(tmpdir(), 'updater-release-'));
  const configDir = join(stage, 'config');
  const toolingDir = join(stage, 'tooling/packaging');
  const script = 'disable-auto-update.node.mjs';
  const readEnabled = () => {
    const value = execFileSync(
      process.execPath,
      ['-p', "require('config').get('updatesEnabled')"],
      {
        cwd: root,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          NODE_CONFIG_DIR: configDir,
          NODE_CONFIG: '',
        },
        encoding: 'utf8',
      }
    ).trim();
    strictAssert(
      value === 'true' || value === 'false',
      'boolean release update configuration'
    );
    return value === 'true';
  };
  try {
    await Promise.all([
      mkdir(configDir),
      mkdir(toolingDir, { recursive: true }),
    ]);
    await Promise.all([
      copyFile(
        join(root, 'config/production.json'),
        join(configDir, 'production.json')
      ),
      copyFile(
        join(root, 'config/local-production.json'),
        join(configDir, 'local-production.json')
      ),
      copyFile(
        join(root, 'tooling/packaging', script),
        join(toolingDir, script)
      ),
    ]);
    const enabled = readEnabled();
    execFileSync(process.execPath, [join(toolingDir, script)]);
    return { enabled, disabled: readEnabled() };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

describe('packaged AppImage update controls', function () {
  this.timeout(durations.MINUTE * 5);
  let bootstrap: Bootstrap;
  let app: App | undefined;
  let endpoint: ReturnType<typeof createServer>;
  let requests: Array<string>;
  let updatesUrl: string;
  let release: Awaited<ReturnType<typeof getReleaseConfigurations>>;

  before(async function () {
    if (process.platform !== 'linux') {
      this.skip();
    }
    release = await getReleaseConfigurations();
    expect(release).toEqual({ enabled: true, disabled: false });
  });

  beforeEach(async () => {
    requests = [];
    endpoint = createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      // No downloadable files. Even a forced check must stop at the manifest.
      response.end('version: 0.0.1\nfiles: []\n');
    });
    endpoint.listen(0, '127.0.0.1');
    await once(endpoint, 'listening');
    const address = endpoint.address();
    if (!address || typeof address === 'string') {
      throw new Error('Mock update endpoint needs a TCP port');
    }
    updatesUrl = `http://127.0.0.1:${address.port}`;
    bootstrap = new Bootstrap({
      appEntryPoint: join(__dirname, 'packagedAppImage.main.mjs'),
      appArgs: ['--enable-dev-tools'],
    });
    await bootstrap.init();
  });

  afterEach(async function () {
    try {
      await bootstrap.maybeSaveLogs(this.currentTest, app);
    } finally {
      endpoint.close();
      await bootstrap.teardown();
      app = undefined;
    }
  });

  async function closeApp(): Promise<void> {
    strictAssert(app, 'app');
    await app.close();
    app = undefined;
  }

  it('keeps the saved opt-out across disabled and enabled launches and checks once from the developer menu', async () => {
    const enabled = {
      updatesUrl,
      updatesEnabled: release.enabled,
      buildExpiration: Date.now() + 85 * durations.DAY,
    };
    const disabled = { ...enabled, updatesEnabled: release.disabled };
    app = await bootstrap.link({ extraConfig: enabled });
    let page = await app.getWindow();
    await openSettings(page);
    await openGeneral(page);
    const setting = page.getByRole('switch', { name: UPDATE_SETTING_LABEL });
    await expect(setting).toBeChecked();
    await setting.click();
    await expect(setting).not.toBeChecked();
    await expect.poll(() => requests.length).toBe(1);
    expect(await app.useViewMenuItem('Force Update', true)).toBe(true);
    await expect.poll(() => requests.length).toBe(2);
    await closeApp();
    expect(requests).toHaveLength(2);

    app = await bootstrap.startApp(disabled);
    page = await app.getWindow();
    await openSettings(page);
    await openGeneral(page);
    await expect(
      page.getByRole('switch', { name: UPDATE_SETTING_LABEL })
    ).toHaveCount(0);
    expect(await app.useViewMenuItem('Force Update')).toBe(false);
    await closeApp();
    expect(requests).toHaveLength(2);

    app = await bootstrap.startApp(enabled);
    page = await app.getWindow();
    await openSettings(page);
    await openGeneral(page);
    const restored = page.getByRole('switch', { name: UPDATE_SETTING_LABEL });
    await expect(restored).toBeVisible();
    await expect(restored).not.toBeChecked();
    await bootstrap.screenshotWindow(page, 'packaged-updater-restored-opt-out');
    await expect.poll(() => requests.length).toBe(3);
    await closeApp();
    expect(requests).toHaveLength(3);
    expect(new Set(requests).size).toBe(1);
    expect(requests[0]).toMatch(/^GET \/[^/]+\.yml$/);
  });

  async function openExpiredInstaller(updatesEnabled: boolean): Promise<Page> {
    const config = { updatesEnabled, updatesUrl };
    app = await bootstrap.startApp(config);
    const page = await app.getWindow();
    await page.getByTestId('EntryPoint--link-button').click();
    await app.waitForProvisionURL();
    // Expire the build on the QR screen. Starting with an expired build
    // prevents provisioning, which takes the installer to its network error.
    await app.executeInPreload(
      'window.reduxActions.expiration.hydrateExpirationStatus(Date.now() - 1)'
    );
    await expect(
      page.getByRole('heading', { name: 'Update Required' })
    ).toBeVisible();
    return page;
  }

  it('checks once from the enabled installer and makes no requests in the disabled installer', async () => {
    const disabledPage = await openExpiredInstaller(release.disabled);
    await expect(
      disabledPage.getByRole('button', { name: 'Update', exact: true })
    ).toHaveCount(0);
    await bootstrap.screenshotWindow(
      disabledPage,
      'packaged-updater-disabled-installer'
    );
    await closeApp();
    expect(requests).toHaveLength(0);

    const enabledPage = await openExpiredInstaller(release.enabled);
    await expect.poll(() => requests.length).toBe(1);
    await bootstrap.screenshotWindow(
      enabledPage,
      'packaged-updater-enabled-installer'
    );
    await enabledPage
      .getByRole('button', { name: 'Update', exact: true })
      .click();
    await expect.poll(() => requests.length).toBe(2);
    await closeApp();
    expect(requests).toHaveLength(2);
    expect(requests[1]).toBe(requests[0]);
    expect(requests[0]).toMatch(/^GET \/[^/]+\.yml$/);
  });
});

describe('update controls follow the configured package', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE * 5);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app?.close();
    await bootstrap.teardown();
  });

  it('hides disabled controls across themes and phone width', async function (this: Mocha.Context) {
    bootstrap = new Bootstrap();
    await bootstrap.init();
    app = await bootstrap.link();
    const linkedApp = app;
    strictAssert(linkedApp, 'app');
    const page = await linkedApp.getWindow();
    await page.locator('.NavTabs__ItemIcon--Settings').waitFor();

    await openSettings(page);
    await openGeneral(page);

    const assertHidden = async () => {
      await expect(
        page.getByRole('switch', { name: UPDATE_SETTING_LABEL })
      ).toHaveCount(0);
    };

    const themeCases = [
      { name: 'light', theme: 'Light' as const, pureBlack: false },
      { name: 'dark', theme: 'Dark' as const, pureBlack: false },
      { name: 'pure-black', theme: 'Dark' as const, pureBlack: true },
    ];

    for (const themeCase of themeCases) {
      // oxlint-disable-next-line no-await-in-loop
      await chooseTheme(page, themeCase.theme, themeCase.pureBlack);
      // oxlint-disable-next-line no-await-in-loop
      await assertHidden();

      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize(DESKTOP);
      // oxlint-disable-next-line no-await-in-loop
      await bootstrap.screenshotWindow(
        page,
        `${this.test?.fullTitle()}-${themeCase.name}-desktop`
      );
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize(MOBILE);
      // oxlint-disable-next-line no-await-in-loop
      await assertHidden();
      // oxlint-disable-next-line no-await-in-loop
      const overflow = await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth >
          globalThis.innerWidth
      );
      strictAssert(!overflow, 'Settings overflows at 390px');
      // oxlint-disable-next-line no-await-in-loop
      await bootstrap.screenshotWindow(
        page,
        `${this.test?.fullTitle()}-${themeCase.name}-mobile`
      );
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize(DESKTOP);
    }
  });
});
