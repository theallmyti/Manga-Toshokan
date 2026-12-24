// Tests the screen-facing platform wrappers with an injected Android bridge and browser stand-ins.

import test from 'node:test';
import assert from 'node:assert/strict';
import { buzz } from '../../app/platform/haptics.js';
import { getAvailableIcons, setAppIcon } from '../../app/platform/icon.js';
import { isSafeUrl, openExternal } from '../../app/platform/links.js';
import { isDemoLock, verifyDeviceLock } from '../../app/platform/lock.js';
import { setPrivateScreenProtected } from '../../app/platform/secure.js';
import { canShareText, pickTextFile, saveTextFile, shareBackupFile, sharePlainText } from '../../app/platform/files.js';
import { alertsHealth, checkSavedLibrary, openBatterySettings, requestNotifyPermission, showReadPrompt, takeNotificationAnswers, updateBackgroundCheck } from '../../app/platform/notify.js';
import { installRelease } from '../../app/platform/update.js';
import { getAppVersion } from '../../app/platform/version.js';

/** Supplies fake native plugins for one test and restores the previous global on completion. */
function injectAndroid(t, plugins) {
  const previous = globalThis.Capacitor;
  globalThis.Capacitor = { getPlatform: () => 'android', Plugins: plugins };
  t.after(() => {
    if (previous === undefined) delete globalThis.Capacitor;
    else globalThis.Capacitor = previous;
  });
}

test('Android lock returns the demo-store marker only after OS success', async (t) => {
  const verify = t.mock.fn(async () => ({ ok: true }));
  injectAndroid(t, { MangaLock: { verify } });
  assert.equal(isDemoLock(), false);
  assert.deepEqual(await verifyDeviceLock({ mode: 'unlock' }), {
    ok: true, demo: false, proof: { kind: 'device', demo: true },
  });
  assert.equal((await verifyDeviceLock({ mode: 'password', value: 'placeholder' })).ok, false);
  assert.equal(verify.mock.callCount(), 1);
  verify.mock.mockImplementation(async () => ({ ok: false, cancelled: true }));
  assert.deepEqual(await verifyDeviceLock({ mode: 'unlock' }), { ok: false, cancelled: true, demo: false });
});

test('An old Android shell fails closed for lock and screenshot protection', async (t) => {
  injectAndroid(t, {});
  assert.equal((await verifyDeviceLock({ mode: 'unlock' })).ok, false);
  await assert.rejects(setPrivateScreenProtected(true), /unavailable/);
});

test('Screenshot protection waits for Android and propagates rejection', async (t) => {
  let finish;
  const setProtected = t.mock.fn(() => new Promise((resolve) => { finish = resolve; }));
  injectAndroid(t, { MangaSecure: { setProtected } });
  let finished = false;
  const on = setPrivateScreenProtected(true).then(() => { finished = true; });
  await Promise.resolve();
  assert.equal(finished, false);
  assert.deepEqual(setProtected.mock.calls[0].arguments, [{ on: true }]);
  finish();
  await on;
  setProtected.mock.mockImplementation(async () => { throw new Error('set failed'); });
  await assert.rejects(setPrivateScreenProtected(false), /set failed/);
});

test('External links are validated before reaching Android', async (t) => {
  const open = t.mock.fn(async () => ({ opened: true }));
  injectAndroid(t, { MangaLinks: { open } });
  for (const url of ['javascript:alert(1)', 'intent://host', '//host', 'https:////host', 'https://@host', 'https://name:pw@host', 'https://host/\nbad']) {
    assert.equal(isSafeUrl(url), false, url);
    assert.equal((await openExternal(url)).opened, false);
  }
  assert.deepEqual(await openExternal('https://Example.test/a b'), { opened: true });
  assert.deepEqual(open.mock.calls[0].arguments, [{ url: 'https://example.test/a%20b' }]);
  assert.equal(open.mock.callCount(), 1);
});

test('Android vibration, icons and version use the registered plugins', async (t) => {
  const vibration = t.mock.fn(async () => {});
  const select = t.mock.fn(async () => ({ ok: true }));
  injectAndroid(t, {
    MangaHaptics: { buzz: vibration },
    MangaIcon: { select },
    MangaVersion: { getVersion: async () => ({ versionCode: 5, versionName: '1.0.0' }) },
  });
  buzz('off');
  buzz('constructor');
  buzz('strong');
  assert.deepEqual(vibration.mock.calls.map((call) => call.arguments), [[{ strength: 'strong' }]]);
  assert.equal(getAvailableIcons(false).includes('bold'), false);
  assert.deepEqual(await setAppIcon('line'), { ok: true, icon: 'line' });
  assert.deepEqual(select.mock.calls[0].arguments, [{ kind: 'line' }]);
  assert.deepEqual(await getAppVersion(), { versionCode: 5, versionName: '1.0.0' });
});

test('Backup wrappers distinguish picker cancellation and I/O failure', async (t) => {
  const pick = t.mock.fn(async () => ({ cancelled: true }));
  const save = t.mock.fn(async () => ({ ok: false }));
  const share = t.mock.fn(async () => ({ ok: true }));
  injectAndroid(t, { MangaFiles: { pick, save, share } });
  assert.equal(await pickTextFile(), null);
  pick.mock.mockImplementation(async () => ({ name: 'library.json', text: '{}' }));
  assert.deepEqual(await pickTextFile(), { name: 'library.json', text: '{}' });
  assert.equal(await saveTextFile('library.json', '{}'), false);
  assert.deepEqual(save.mock.calls[0].arguments, [{ filename: 'library.json', text: '{}', mime: 'application/json' }]);
  assert.equal(await shareBackupFile('library.json', '{}'), true);
  save.mock.mockImplementation(async () => { throw new Error('Disk full'); });
  await assert.rejects(saveTextFile('library.json', '{}'), /Disk full/);
});

test('Profile sharing sends only text through the Android chooser bridge', async (t) => {
  const shareText = t.mock.fn(async () => ({ ok: true }));
  injectAndroid(t, { MangaFiles: { shareText } });
  assert.equal(canShareText(), true);
  await sharePlainText('Reader\n@reader');
  assert.deepEqual(shareText.mock.calls[0].arguments, [{ text: 'Reader\n@reader' }]);
});

test('The background bridge gets only public counts and account-scoped notification answers', async (t) => {
  const update = t.mock.fn(async () => ({ ok: true }));
  const prompt = t.mock.fn(async () => ({ ok: true }));
  const takeAnswers = t.mock.fn(async () => ({ answers: [{ id: 'x', answer: 'yes' }] }));
  injectAndroid(t, { MangaNotifications: {
    update, prompt, takeAnswers,
    request: async () => ({ status: 'granted' }),
    check: async () => ({ ok: true, waiting: 1 }),
  } });
  const quiet = { on: true, start: 1380, end: 420 };
  const quietMinutes = '1'.repeat(420) + '0'.repeat(960) + '1'.repeat(60);
  await updateBackgroundCheck({
    account: 'account', quiet, entries: [
      { id: 'visible', title: 'Public', newCount: 1 },
      { id: 'hidden', title: 'Private', newCount: 2, private: true },
      { id: 'trashed', title: 'Trash', newCount: 8, trashedAt: 1 },
      { id: 'caught-up', title: 'Caught up', newCount: 0 },
    ],
  });
  assert.deepEqual(update.mock.calls[0].arguments, [{
    account: 'account', publicIds: ['caught-up', 'visible'], waiting: 1, quietMinutes,
    summaryIntervalMs: 18_000_000, intervalHours: 3, enabled: true,
  }]);
  await updateBackgroundCheck({ enabled: false, account: 'account' });
  assert.deepEqual(update.mock.calls[1].arguments, [{ enabled: false, account: 'account' }]);
  assert.equal(await requestNotifyPermission(), 'granted');
  assert.deepEqual(await checkSavedLibrary(), { ok: true, waiting: 1 });
  const input = { id: 'x', entryId: 'visible', title: 'Read chapter?', body: 'Chapter 3', quiet, account: 'account' };
  assert.deepEqual(await showReadPrompt(input), { ok: true });
  assert.deepEqual(prompt.mock.calls[0].arguments, [{
    id: 'x', entryId: 'visible', title: 'Read chapter?', body: 'Chapter 3', cover: '', quietMinutes, account: 'account',
  }]);
  await showReadPrompt({ ...input, cover: 'https://img.example/c.jpg' });
  assert.equal(prompt.mock.calls[1].arguments[0].cover, 'https://img.example/c.jpg');
  await showReadPrompt({ ...input, cover: 'http://img.example/c.jpg' });
  assert.equal(prompt.mock.calls[2].arguments[0].cover, '');
  await showReadPrompt({ ...input, entryId: undefined });
  assert.deepEqual(prompt.mock.calls[3].arguments, [{
    id: 'x', entryId: '', title: '', body: '', cover: '', quietMinutes, account: 'account',
  }]);
  assert.deepEqual(await takeNotificationAnswers({ account: 'account' }), [{ id: 'x', answer: 'yes' }]);
  assert.deepEqual(takeAnswers.mock.calls[0].arguments, [{ account: 'account' }]);
});

test('The browser stand-in keeps the demo lock and does not claim to run Android jobs', async () => {
  assert.equal(isDemoLock(), true);
  assert.equal((await verifyDeviceLock({ mode: 'unlock' })).demo, true);
  assert.deepEqual(await checkSavedLibrary(), { ok: false, waiting: 0 });
  assert.equal(await getAppVersion(), null);
  assert.equal(await shareBackupFile('library.json', '{}'), false);
});

test('An update is downloaded once at a time and tried again after one failure', async (t) => {
  let calls = 0;
  const install = t.mock.fn(async () => {
    if (++calls === 1) throw new Error('Download failed.');
    return { started: true };
  });
  injectAndroid(t, { MangaUpdate: { install } });
  const release = { downloadUrl: 'https://example.invalid/a.apk', sha256: 'x' };
  const [a, b] = await Promise.all([installRelease(release), installRelease(release)]);
  assert.equal(a, b);
  assert.deepEqual(a, { started: true, confirm: false });
  assert.equal(install.mock.callCount(), 2);
  install.mock.mockImplementation(async () => { throw new Error('Not newer.'); });
  assert.deepEqual(await installRelease(release), { started: false, reason: 'Not newer.' });
});

test('alertsHealth reads permission, battery saving and the last check from the Android plugin', async (t) => {
  injectAndroid(t, { MangaNotifications: { status: async () => ({ allowed: true, batteryOptimized: true, lastCheck: 1700 }) } });
  assert.deepEqual(await alertsHealth(), { permission: 'granted', battery: 'on', lastCheck: 1700 });
});

test('alertsHealth keeps battery unknown on old phones and for a check that never ran', async (t) => {
  injectAndroid(t, { MangaNotifications: { status: async () => ({ allowed: false, lastCheck: 0 }) } });
  assert.deepEqual(await alertsHealth(), { permission: 'denied', battery: 'unknown', lastCheck: null });
  injectAndroid(t, { MangaNotifications: { status: async () => { throw new Error('boom'); } } });
  assert.deepEqual(await alertsHealth(), { permission: '', battery: 'unknown', lastCheck: null });
  injectAndroid(t, { MangaNotifications: {} });
  assert.equal((await alertsHealth()).battery, 'unknown');
});

test('openBatterySettings asks the plugin and fails quietly without it', async (t) => {
  const open = t.mock.fn(async () => ({ ok: true }));
  injectAndroid(t, { MangaNotifications: { openBatterySettings: open } });
  assert.deepEqual(await openBatterySettings(), { ok: true });
  assert.equal(open.mock.callCount(), 1);
  injectAndroid(t, { MangaNotifications: { openBatterySettings: async () => { throw new Error('no'); } } });
  assert.deepEqual(await openBatterySettings(), { ok: false });
  injectAndroid(t, {});
  assert.deepEqual(await openBatterySettings(), { ok: false });
});

test('alertsHealth in the browser reports unknown battery and no check', async () => {
  const health = await alertsHealth();
  assert.equal(health.battery, 'unknown');
  assert.equal(health.lastCheck, null);
});
