import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildApp, publicOriginFrom } from '../server/app.js';
import { openStore } from '../server/store.js';

const PUBLIC = 'https://public-demo.test';
const CODE = 'a-long-setup-code';
const ACCOUNT = { name: 'Dr Test', username: 'tester', password: 'only-for-tests' };

async function start(t, options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-public-'));
  const store = await openStore(dir);
  const app = await buildApp({ store, ...options });
  t.after(async () => {
    await app.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let cookie = '';
  // By default a request looks the way the public forwarder sends it: Host is localhost, Origin is the public address.
  const call = async (method, url, payload, { origin = PUBLIC, host = 'localhost:3000', ip = '127.0.0.1' } = {}) => {
    const headers = { host, cookie };
    if (origin) headers.origin = origin;
    const res = await app.inject({ method, url, payload, headers, remoteAddress: ip });
    const set = res.headers['set-cookie'];
    if (set) cookie = String(set).split(';')[0];
    return { status: res.statusCode, headers: res.headers, body: res.headers['content-type']?.includes('json') ? res.json() : null };
  };
  return { call };
}

test('the public address must be https, except on this computer', () => {
  assert.equal(publicOriginFrom(undefined), null);
  assert.equal(publicOriginFrom('https://public-demo.test/some/page'), 'https://public-demo.test');
  assert.equal(publicOriginFrom('http://localhost:3000'), 'http://localhost:3000');
  assert.throws(() => publicOriginFrom('http://public-demo.test'), /must start with https/);
  assert.throws(() => publicOriginFrom('public-demo'), /full address/);
});

test('public mode: the first account needs the setup code, and the cookie is secure', async (t) => {
  const { call } = await start(t, { publicUrl: PUBLIC, setupCode: CODE });
  const status = (await call('GET', '/api/status')).body;
  assert.equal(status.needsSetup, true);
  assert.equal(status.needsSetupCode, true);

  assert.equal((await call('POST', '/api/setup', ACCOUNT)).status, 403);
  assert.equal((await call('POST', '/api/setup', { ...ACCOUNT, setupCode: 'guess' })).status, 403);

  const made = await call('POST', '/api/setup', { ...ACCOUNT, setupCode: CODE });
  assert.equal(made.status, 200);
  assert.match(String(made.headers['set-cookie']), /HttpOnly/);
  assert.match(String(made.headers['set-cookie']), /Secure/);
  assert.match(String(made.headers['set-cookie']), /SameSite=Strict/);
  assert.equal((await call('GET', '/api/status')).body.needsSetupCode, false);
});

test('public mode: login works from the public address and other sites are refused', async (t) => {
  const { call } = await start(t, { publicUrl: PUBLIC, setupCode: CODE });
  await call('POST', '/api/setup', { ...ACCOUNT, setupCode: CODE });
  await call('POST', '/api/logout');

  assert.equal((await call('POST', '/api/login', ACCOUNT)).status, 200);
  await call('POST', '/api/logout');
  assert.equal((await call('POST', '/api/login', ACCOUNT, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await call('POST', '/api/login', ACCOUNT, { host: 'attacker.test' })).status, 403);
  assert.equal((await call('POST', '/api/login', ACCOUNT, { origin: null })).status, 200);
});

test('wrong passwords are counted per address, so one guesser does not lock out others', async (t) => {
  const { call } = await start(t, { publicUrl: PUBLIC, setupCode: CODE });
  await call('POST', '/api/setup', { ...ACCOUNT, setupCode: CODE });
  await call('POST', '/api/logout');

  const guesser = { ip: '203.0.113.9' };
  for (let i = 0; i < 5; i++) {
    assert.equal((await call('POST', '/api/login', { ...ACCOUNT, password: 'wrong-guess-1' }, guesser)).status, 400);
  }
  assert.equal((await call('POST', '/api/login', ACCOUNT, guesser)).status, 429);
  assert.equal((await call('POST', '/api/login', ACCOUNT, { ip: '198.51.100.4' })).status, 200);
});

test('wrong setup codes are limited per address too', async (t) => {
  const { call } = await start(t, { publicUrl: PUBLIC, setupCode: CODE });
  const guesser = { ip: '203.0.113.9' };
  for (let i = 0; i < 5; i++) {
    assert.equal((await call('POST', '/api/setup', { ...ACCOUNT, setupCode: 'guess' }, guesser)).status, 403);
  }
  assert.equal((await call('POST', '/api/setup', { ...ACCOUNT, setupCode: CODE }, guesser)).status, 429);
  assert.equal((await call('POST', '/api/setup', { ...ACCOUNT, setupCode: CODE }, { ip: '198.51.100.4' })).status, 200);
});

test('on this computer only: no secure cookie, and other sites are still refused', async (t) => {
  const { call } = await start(t, {});
  const local = 'http://localhost:3000';
  const made = await call('POST', '/api/setup', ACCOUNT, { origin: local });
  assert.equal(made.status, 200);
  assert.doesNotMatch(String(made.headers['set-cookie']), /Secure/);
  await call('POST', '/api/logout', undefined, { origin: local });
  assert.equal((await call('POST', '/api/login', ACCOUNT, { origin: PUBLIC })).status, 403);
  assert.equal((await call('POST', '/api/login', ACCOUNT, { origin: local })).status, 200);
});
