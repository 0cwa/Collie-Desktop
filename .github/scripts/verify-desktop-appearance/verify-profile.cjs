const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const load = createRequire(path.join(process.cwd(), 'package.json'));
const { _electron } = load('playwright');
const root = fs.realpathSync(process.env.COLLIE_APPEARANCE_ROOT);
for (const name of ['HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'TMPDIR']) {
  assert.ok(fs.realpathSync(process.env[name]).startsWith(root + path.sep), name);
}

const launch = _electron.launch.bind(_electron);
_electron.launch = async options => {
  const { storagePath } = JSON.parse(options.env.SIGNAL_CI_CONFIG);
  const resolvedStorage = fs.realpathSync(storagePath);
  assert.ok(resolvedStorage.startsWith(root + path.sep));
  const live = await launch({
    ...options,
    args: ['--disable-notifications', '--mute-audio', ...options.args],
  });
  const paths = await live.evaluate(({ app }) => ({
    userData: app.getPath('userData'),
    home: app.getPath('home'),
    logs: app.getPath('logs'),
  }));
  assert.equal(fs.realpathSync(paths.userData), resolvedStorage);
  assert.ok(fs.realpathSync(paths.home).startsWith(root + path.sep));
  assert.ok(paths.logs.startsWith(paths.userData + path.sep));
  console.log('Verified private Electron userData, home, and logs for the synthetic test.');
  return live;
};
