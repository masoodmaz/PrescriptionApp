import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildApp } from '../server/app.js';
import { assertSafeDataDir, openStore } from '../server/store.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
const ACCOUNT = { name: 'Dr Test', username: 'tester', password: 'only-for-tests' };
let fileCount = 0;
const uniquePng = () => Buffer.concat([PNG, Buffer.from(`#${++fileCount}`)]);

async function start(t, { idleMs, loggedIn = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-test-'));
  const store = await openStore(dir);
  const app = await buildApp({ store, idleMs });
  t.after(async () => {
    await app.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let cookie = '';
  const call = async (method, url, payload, headers = {}) => {
    const res = await app.inject({ method, url, payload, headers: { cookie, ...headers } });
    const set = res.headers['set-cookie'];
    if (set) cookie = String(set).split(';')[0];
    return { status: res.statusCode, headers: res.headers, raw: res.rawPayload, body: res.headers['content-type']?.includes('json') ? res.json() : null };
  };
  const addPatient = async (over = {}) =>
    (await call('POST', '/api/patients', { fullName: 'Ana Silva', dateOfBirth: '1980-02-03', allergyStatus: 'not_asked', ...over })).body;
  const save = async (over = {}, files = [uniquePng()]) => {
    const data = { requestId: randomUUID(), prescribedOn: '2026-01-05', medicines: [{ name: 'Amoxicillin', strength: '500 mg' }], ...over };
    const form = new FormData();
    form.set('data', JSON.stringify(data));
    files.forEach((f, i) => form.append('files', new Blob([f]), `scan-${i}.png`));
    const encoded = new Response(form);
    return call('POST', '/api/prescriptions', Buffer.from(await encoded.arrayBuffer()), { 'content-type': encoded.headers.get('content-type') });
  };
  if (loggedIn) assert.equal((await call('POST', '/api/setup', ACCOUNT)).status, 200);
  return { dir, store, app, call, addPatient, save, setCookie: (c) => (cookie = c) };
}

test('only one account can be set up, and wrong passwords are limited', async (t) => {
  const { call, dir } = await start(t, { loggedIn: false });
  assert.equal((await call('GET', '/api/status')).body.needsSetup, true);
  assert.equal((await call('POST', '/api/setup', { ...ACCOUNT, password: 'short' })).body.fields.password, 'Use at least 10 characters');
  const made = await call('POST', '/api/setup', ACCOUNT);
  assert.match(String(made.headers['set-cookie']), /HttpOnly.*SameSite=Strict/);
  assert.equal((await call('POST', '/api/setup', ACCOUNT)).status, 409);
  assert.ok(!fs.readFileSync(path.join(dir, 'users.db'), 'utf8').includes(ACCOUNT.password));

  await call('POST', '/api/logout');
  assert.equal((await call('GET', '/api/ping')).status, 401);
  assert.equal((await call('POST', '/api/login', ACCOUNT)).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/login', { ...ACCOUNT, password: 'wrong' })).status, 400);
  assert.equal((await call('POST', '/api/login', ACCOUNT)).status, 429);
});

test('nothing opens without logging in, including files', async (t) => {
  const { call, addPatient, save, setCookie } = await start(t);
  const patient = await addPatient();
  const { id } = (await save({ patientId: patient.id })).body;
  const fileId = (await call('GET', `/api/prescriptions/${id}`)).body.prescription.files[0].id;
  assert.equal((await call('GET', `/api/files/${fileId}`)).status, 200);

  for (const bad of ['', 'pm_session=made-up']) {
    for (const [method, url] of [
      ['GET', `/api/patients/${patient.id}`],
      ['PUT', `/api/patients/${patient.id}`],
      ['POST', '/api/patients'],
      ['GET', `/api/prescriptions/${id}`],
      ['POST', '/api/prescriptions'],
      ['PUT', `/api/prescriptions/${id}`],
      ['POST', `/api/prescriptions/${id}/void`],
      ['GET', `/api/files/${fileId}`],
      ['GET', `/%61pi/files/${fileId}`],
      ['POST', '/api/search'],
      ['GET', '/api/anything-else'],
    ]) {
      setCookie(bad);
      assert.equal((await call(method, url)).status, 401, `${method} ${url}`);
    }
  }
});

test('a session ends after inactivity', async (t) => {
  const { call } = await start(t, { idleMs: 60 });
  assert.equal((await call('GET', '/api/ping')).status, 200);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal((await call('GET', '/api/ping')).status, 401);
});

test('requests from other sites and other host names are refused', async (t) => {
  const { call } = await start(t);
  assert.equal((await call('POST', '/api/search', {}, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await call('POST', '/api/search', {}, { origin: 'null' })).status, 403);
  assert.equal((await call('POST', '/api/search', {}, { host: 'localhost:3000', origin: 'http://localhost:3000' })).status, 200);
  assert.equal((await call('GET', '/api/ping', undefined, { host: 'evil.example' })).status, 403);
});

test('patients: checks, numbering, lookalikes and conflicting edits', async (t) => {
  const { call, addPatient } = await start(t);
  const bad = await call('POST', '/api/patients', { fullName: ' ', dateOfBirth: '2999-01-01', allergyStatus: 'listed' });
  assert.deepEqual(Object.keys(bad.body.fields).sort(), ['allergies', 'dateOfBirth', 'fullName']);
  assert.ok((await call('POST', '/api/patients', { fullName: 'X', dateOfBirth: '2001-02-30', allergyStatus: 'not_asked' })).body.fields.dateOfBirth);

  const first = await addPatient();
  assert.equal(first.patientNumber, 'P-000001');
  assert.equal(first.allergyStatus, 'not_asked');

  const again = { fullName: 'ana SILVA', dateOfBirth: '1991-01-01', allergyStatus: 'none_known' };
  const warned = await call('POST', '/api/patients', again);
  assert.equal(warned.status, 409);
  assert.deepEqual(warned.body.matches, [{ id: first.id, fullName: 'Ana Silva', dateOfBirth: '1980-02-03', patientNumber: 'P-000001' }]);
  assert.equal((await call('POST', '/api/patients', { ...again, allowLookalike: true })).body.patientNumber, 'P-000002');

  const edit = { ...first, allergyStatus: 'listed', allergies: 'Penicillin (rash)' };
  assert.equal((await call('PUT', `/api/patients/${first.id}`, edit)).body.revision, 2);
  assert.equal((await call('PUT', `/api/patients/${first.id}`, { ...edit, phone: '1' })).status, 409);
  assert.equal((await call('GET', `/api/patients/${first.id}`)).body.patient.allergies, 'Penicillin (rash)');
});

test('saving needs a patient, a date, a medicine and an original', async (t) => {
  const { addPatient, save, store, dir } = await start(t);
  const { id: patientId } = await addPatient();
  assert.ok((await save({})).body.fields.patientId);
  assert.ok((await save({ patientId: 'nobody' })).body.fields.patientId);
  assert.ok((await save({ patientId, prescribedOn: '' })).body.fields.prescribedOn);
  assert.ok((await save({ patientId, prescribedOn: '1970-01-01' })).body.fields.prescribedOn);
  assert.ok((await save({ patientId, medicines: [] })).body.fields.medicines);
  assert.ok((await save({ patientId, medicines: [{ name: ' ', dose: '1' }] })).body.fields['medicines.0.name']);
  assert.ok((await save({ patientId }, [])).body.fields.files);
  assert.equal((await store.listPrescriptions()).length, 0);
  assert.equal(fs.readdirSync(path.join(dir, 'files')).length, 0);
});

test('files are checked by content, size and number', async (t) => {
  const { addPatient, save } = await start(t);
  const { id: patientId } = await addPatient();
  assert.match((await save({ patientId }, [Buffer.from('<script>alert(1)</script>')])).body.error, /isn't a JPEG/);
  assert.match((await save({ patientId }, [Buffer.from('\0\0\0\x18ftypheic\0\0\0\0', 'latin1')])).body.error, /HEIC/);
  assert.equal((await save({ patientId }, [Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)])])).status, 413);
  assert.equal((await save({ patientId }, Array.from({ length: 6 }, uniquePng))).status, 413);
  assert.equal((await save({ patientId }, Array.from({ length: 5 }, uniquePng))).status, 200);
});

test("a saved prescription can't be deleted and keeps its original file", async (t) => {
  const { call, addPatient, save } = await start(t);
  const { id: patientId } = await addPatient();
  const original = uniquePng();
  const requestId = randomUUID();
  const { id } = (await save({ patientId, requestId }, [original])).body;
  const before = (await call('GET', `/api/prescriptions/${id}`)).body.prescription;
  for (const method of ['PATCH', 'DELETE', 'POST']) assert.equal((await call(method, `/api/prescriptions/${id}`)).status, 404);
  assert.deepEqual((await call('GET', `/api/prescriptions/${id}`)).body.prescription, before);

  const file = await call('GET', `/api/files/${before.files[0].id}`);
  assert.equal(file.headers['content-type'], 'image/png');
  assert.deepEqual(file.raw, original);

  assert.equal((await save({ patientId, requestId }, [original])).body.id, id, 'repeating a save returns the same record');
  const repeat = await save({ patientId }, [original]);
  assert.equal(repeat.status, 409);
  assert.equal(repeat.body.matches[0].id, id);
  assert.equal((await save({ patientId, allowDuplicateFile: true }, [original])).status, 200);
});

test('a correction needs a reason and keeps every earlier version', async (t) => {
  const { call, addPatient, save } = await start(t);
  const { id: patientId } = await addPatient();
  const original = uniquePng();
  const { id } = (await save({ patientId }, [original])).body;
  const url = `/api/prescriptions/${id}`;
  const read = async () => (await call('GET', url)).body.prescription;
  const first = await read();
  const fix = { ...first, medicines: [{ ...first.medicines[0], strength: '250 mg' }], why: 'Misread the strength' };

  assert.ok((await call('PUT', url, { ...fix, why: ' ' })).body.fields.why);
  assert.ok((await call('PUT', url, { ...fix, medicines: [] })).body.fields.medicines);
  assert.ok((await call('PUT', url, { ...fix, prescribedOn: '1970-01-01' })).body.fields.prescribedOn);
  assert.match((await call('PUT', url, { ...first, why: 'No reason' })).body.error, /Nothing has changed/);
  assert.deepEqual(await read(), first, 'refused corrections change nothing');

  assert.equal((await call('PUT', url, fix)).status, 200);
  assert.equal((await call('PUT', url, { ...fix, notes: 'late' })).status, 409, 'an out-of-date copy is refused');
  const second = await read();
  assert.equal(second.medicines[0].strength, '250 mg');
  assert.equal((await call('PUT', url, { ...second, notes: 'Checked by phone', why: 'Added a note' })).status, 200);

  const last = await read();
  assert.equal(last.revision, 3);
  assert.deepEqual(last.history.map((h) => [h.action, h.why, h.by]), [['corrected', 'Misread the strength', 'Dr Test'], ['corrected', 'Added a note', 'Dr Test']]);
  assert.equal(last.history[0].before.medicines[0].strength, '500 mg');
  assert.equal(last.history[1].before.notes, '');
  assert.deepEqual(last.files, first.files);
  assert.deepEqual((await call('GET', `/api/files/${first.files[0].id}`)).raw, original);
});

test('two corrections at once: one is saved and the other is told', async (t) => {
  const { call, addPatient, save } = await start(t);
  const { id } = (await save({ patientId: (await addPatient()).id })).body;
  const rx = (await call('GET', `/api/prescriptions/${id}`)).body.prescription;
  const results = await Promise.all(['a', 'b'].map((notes) => call('PUT', `/api/prescriptions/${id}`, { ...rx, notes, why: 'Test' })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await call('GET', `/api/prescriptions/${id}`)).body.prescription.history.length, 1);
});

test('a prescription filed under the wrong patient can be moved, and both records show it', async (t) => {
  const { call, addPatient, save } = await start(t);
  const wrong = await addPatient();
  const right = await addPatient({ dateOfBirth: '2010-10-10', allowLookalike: true });
  const { id } = (await save({ patientId: wrong.id })).body;
  const url = `/api/prescriptions/${id}`;
  const rx = (await call('GET', url)).body.prescription;
  assert.ok((await call('PUT', url, { ...rx, patientId: 'nobody', why: 'x' })).body.fields.patientId);
  assert.equal((await call('PUT', url, { ...rx, patientId: right.id, why: 'Same name' })).status, 200);

  const from = (await call('GET', `/api/patients/${wrong.id}`)).body;
  const to = (await call('GET', `/api/patients/${right.id}`)).body;
  assert.equal(from.prescriptions.length, 0);
  assert.deepEqual([from.movedAway[0].id, from.movedAway[0].why, from.movedAway[0].patient.id], [id, 'Same name', right.id]);
  assert.equal(to.prescriptions[0].history[0].before.patientId, wrong.id);
  assert.equal(to.movedAway.length, 0);
  assert.equal((await call('GET', url)).body.patients[wrong.id].patientNumber, wrong.patientNumber);
});

test('a voided prescription needs a reason, stays viewable and is final', async (t) => {
  const { call, addPatient, save } = await start(t);
  const patient = await addPatient();
  const { id } = (await save({ patientId: patient.id })).body;
  const url = `/api/prescriptions/${id}`;
  assert.ok((await call('POST', `${url}/void`, { revision: 1, why: '' })).body.fields.why);
  assert.equal((await call('POST', `${url}/void`, { revision: 9, why: 'x' })).status, 409);
  assert.equal((await call('POST', '/api/prescriptions/nothing/void', { revision: 1, why: 'x' })).status, 404);
  assert.equal((await call('POST', `${url}/void`, { revision: 1, why: 'Entered twice' })).status, 200);

  const rx = (await call('GET', url)).body.prescription;
  assert.equal(rx.voided, true);
  assert.equal(rx.medicines[0].name, 'Amoxicillin');
  assert.deepEqual([rx.history[0].action, rx.history[0].why], ['voided', 'Entered twice']);
  assert.equal((await call('GET', `/api/patients/${patient.id}`)).body.prescriptions[0].voided, true);
  assert.equal((await call('POST', '/api/search', { q: 'amox' })).body.prescriptionCount, 0);
  assert.equal((await call('PUT', url, { ...rx, notes: 'x', why: 'x' })).status, 409);
  assert.equal((await call('POST', `${url}/void`, { revision: 2, why: 'x' })).status, 409);
});

test('prescriptions saved before corrections existed are upgraded and can be corrected', async (t) => {
  const { call, addPatient, dir, store } = await start(t);
  const { id: patientId } = await addPatient();
  const old = { _id: 'old', requestId: 'r1', patientId, prescribedOn: '2026-01-01', prescriber: '', clinic: '', reason: '', notes: '', medicines: [{ name: 'Old' }], files: [], savedAt: '2026-01-01T00:00:00.000Z', savedBy: 'Before' };
  store.close();
  fs.appendFileSync(path.join(dir, 'prescriptions.db'), `${JSON.stringify(old)}\n`);
  const reopened = await openStore(dir);
  const rx = await reopened.getPrescription('old');
  assert.deepEqual([rx.revision, rx.voided, rx.history, rx.savedBy], [1, false, [], 'Before']);
  await reopened.changePrescription(rx, { action: 'corrected', why: 'x', by: 'y', set: { notes: 'new' } });
  assert.equal((await reopened.getPrescription('old')).history[0].before.notes, '');
  assert.equal((await call('GET', '/api/ping')).status, 200);
});

test('patients who share a name stay separate', async (t) => {
  const { call, addPatient, save } = await start(t);
  const one = await addPatient();
  const two = await addPatient({ dateOfBirth: '2010-10-10', allowLookalike: true });
  await save({ patientId: two.id });
  assert.equal((await call('GET', `/api/patients/${one.id}`)).body.prescriptions.length, 0);
  assert.equal((await call('GET', `/api/patients/${two.id}`)).body.prescriptions.length, 1);
  const found = (await call('POST', '/api/search', { q: 'ana silva' })).body.patients;
  assert.deepEqual(new Set(found.map((p) => `${p.dateOfBirth} ${p.patientNumber}`)), new Set(['1980-02-03 P-000001', '2010-10-10 P-000002']));
});

test('search by name, number, phone and medicine', async (t) => {
  const { call, addPatient, save } = await start(t);
  const zoe = await addPatient({ fullName: 'Zoë Müller', phone: '+44 7700 900123' });
  await addPatient({ fullName: 'Omar Khan', dateOfBirth: '1970-01-01' });
  await save({ patientId: zoe.id, medicines: [{ name: 'Paracétamol' }, { name: 'Ibuprofen' }] });
  const names = async (q) => (await call('POST', '/api/search', { q })).body.patients.map((p) => p.fullName);
  for (const q of ['zoe', 'MULL', 'müller zoë', 'p-000001', '7700 900', '900-123']) assert.deepEqual(await names(q), ['Zoë Müller'], q);
  assert.deepEqual(await names('nobody'), []);
  assert.equal((await names('')).length, 2);
  const { prescriptions } = (await call('POST', '/api/search', { q: 'paracet' })).body;
  assert.deepEqual(prescriptions[0].medicines, ['Paracétamol']);
  assert.equal(prescriptions[0].patient.patientNumber, 'P-000001');
});

test('records survive a restart, and only one copy can use the data folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-test-'));
  const data = { fullName: 'Kept', dateOfBirth: '2000-01-01' };
  const first = await openStore(dir);
  await first.createPatient(data);
  await assert.rejects(openStore(dir), /already in use/);
  first.close();
  const second = await openStore(dir);
  assert.equal((await second.listPatients())[0].fullName, 'Kept');
  assert.equal((await second.createPatient(data)).patientNumber, 'P-000002');
  second.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the data folder is refused inside the project or a synced folder', () => {
  assert.throws(() => assertSafeDataDir('./data'), /project folder/);
  assert.throws(() => assertSafeDataDir(path.join(os.homedir(), 'OneDrive - Clinic', 'data')), /synced folder/);
  assert.throws(() => assertSafeDataDir(path.join(os.homedir(), 'Dropbox', 'data')), /synced folder/);
  assert.ok(assertSafeDataDir(path.join(os.tmpdir(), 'fine')));
});

test("a patient's page gives their WhatsApp number, and follows a changed phone number", async (t) => {
  const { call, addPatient } = await start(t);
  const patient = await addPatient({ phone: '07700 900123' });
  const page = async () => (await call('GET', `/api/patients/${patient.id}`)).body;
  const first = await page();
  assert.deepEqual(first.whatsapp, { number: '447700900123', label: '+44 7700 900123' });
  assert.equal((await call('PUT', `/api/patients/${patient.id}`, { ...first.patient, phone: '+1 202 555 0143' })).status, 200);
  assert.equal((await page()).whatsapp.number, '12025550143');
  assert.equal((await call('PUT', `/api/patients/${patient.id}`, { ...(await page()).patient, phone: '' })).status, 200);
  assert.equal((await page()).whatsapp, null);
});
