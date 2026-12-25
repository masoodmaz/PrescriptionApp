import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import sharp from 'sharp';
import { buildApp } from '../server/app.js';
import { ReadingError, checkAgainstText, createIfmExtractor, createReader, createTextReader, findKey, markDisagreements, readSetting, removePersonalDetails } from '../server/reading.js';
import { samplePdf } from '../server/sample-pdf.js';
import { openStore } from '../server/store.js';

const line = (text, confidence = 95) => text.split(' ').map((word) => ({ text: word, confidence }));
const blank = { name: '', strength: '', dose: '', frequency: '', duration: '', instructions: '' };
const asText = (lines) => lines.map((l) => l.map((w) => w.text).join(' ')).join('\n');
const samplePng = fs.readFileSync(new URL('../samples/sample-prescription.png', import.meta.url));
const typedPdf = samplePdf({
  clinic: 'Sample Street Clinic', patientName: 'Tom Barker', dateOfBirth: '1948-05-08', prescribedOn: '2026-12-18', prescriber: 'Dr E. Sample', reason: 'Heartburn',
  medicines: [{ name: 'Omeprazole', strength: '20 mg', dose: '1 capsule', frequency: 'once a day', duration: '28 days', instructions: 'Before breakfast' }],
});

const textReader = createTextReader();
after(() => textReader.close());

// Stands in for IFM. "reply" decides what it answers.
async function fakeIfm(t, reply) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push({ headers: req.headers, url: req.url, body: JSON.parse(body) });
    const { status = 200, json, hang } = reply(seen.at(-1));
    if (hang) return;
    res.writeHead(status, { 'content-type': 'application/json' }).end(typeof json === 'string' ? json : JSON.stringify(json));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { seen, extractor: (over) => createIfmExtractor({ getKey: () => 'test-key', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, ...over }) };
}
const answer = (medicines, finish_reason = 'stop') => ({ json: { choices: [{ finish_reason, message: { content: JSON.stringify({ medicines }) } }] } });

test('a value is kept only if it is on the prescription, beside its own medicine', () => {
  const lines = [line('1. Amoxicillin 25 mg twice a day'), line('2. Folic acid .5 mg once a day'), line('3. Ibuprofen 400mg')];
  const [amox, folic, ibu, invented] = checkAgainstText(
    [
      { ...blank, name: 'Amoxicillin', strength: '5 mg', frequency: 'twice a day' },
      { ...blank, name: 'Folic acid', strength: '5 mg', frequency: 'twice a day' },
      { ...blank, name: 'Ibuprofen', strength: '400 mg', duration: '7 days' },
      { ...blank, name: 'Paracetamol', strength: '400 mg' },
    ],
    lines,
  );
  assert.deepEqual([amox.name, amox.strength, amox.frequency, amox.unsure], ['Amoxicillin', '', 'twice a day', { strength: 'missing' }]);
  assert.deepEqual([folic.strength, folic.frequency], ['', ''], '.5 mg is not 5 mg, and "twice" belongs to the first medicine');
  assert.deepEqual([ibu.strength, ibu.duration], ['400 mg', '']);
  assert.deepEqual([invented.name, invented.strength, invented.unsure], ['', '', { name: 'missing', strength: 'missing' }]);
});

test('hard-to-read words are kept but marked', () => {
  const lines = [[...line('Cetirizine'), ...line('10 mg', 40)]];
  const [m] = checkAgainstText([{ ...blank, name: 'Cetirizine', strength: '10 mg' }], lines);
  assert.deepEqual([m.name, m.strength, m.unsure], ['Cetirizine', '10 mg', { strength: 'check' }]);
});

test('a word that reads differently at the two sizes is marked, however sure each reading is', () => {
  const at = (text, x) => ({ text, confidence: 95, box: [x, 0.1, x + 0.1, 0.2] });
  const [words] = markDisagreements([[at('28', 0.1), at('days,', 0.3), at('mg', 0.5)]], [[at('22', 0.1), at('days', 0.3)]]);
  assert.deepEqual(words.map((w) => w.confidence), [50, 95, 50]);
});

test('the same medicine twice keeps each strength', () => {
  const found = checkAgainstText(['5 mg', '10 mg'].map((strength) => ({ ...blank, name: 'Prednisolone', strength })), [line('Prednisolone 5 mg'), line('Prednisolone 10 mg')]);
  assert.deepEqual(found.map((m) => m.strength), ['5 mg', '10 mg']);
});

test('patient details are removed before anything is sent', () => {
  const lines = ['Sample Clinic', 'Patient: Zoë Müller', 'DOB: 04/07/1991', 'Address: 1 High Street', 'Call 01632 960114', 'For Zoe Muller', 'Name: Zoë Müller Cetirizine 10 mg'].map((l) => line(l));
  assert.equal(asText(removePersonalDetails(lines, { fullName: 'Zoë Müller', phone: '01632 960114' })), 'Sample Clinic\nFor\nName: Cetirizine 10 mg');
  assert.equal(asText(removePersonalDetails(lines.slice(0, 3), null)), 'Sample Clinic');
});

test('the key is read from .env each time, and can be missing', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pm-env-')), '.env');
  assert.equal(readSetting('PM_TEST_KEY', file), null);
  fs.writeFileSync(file, '');
  assert.equal(readSetting('PM_TEST_KEY', file), null);
  fs.writeFileSync(file, '\uFEFFPM_TEST_KEY="abc"\r\n');
  assert.equal(readSetting('PM_TEST_KEY', file), 'abc');
  fs.rmSync(path.dirname(file), { recursive: true });
});

test('IFM_API_KEY is used first, then TWIZ_IFM_APIKEY', () => {
  const from = (settings) => findKey((name) => settings[name] ?? null);
  assert.equal(from({ IFM_API_KEY: 'a', TWIZ_IFM_APIKEY: 'b' }), 'a');
  assert.equal(from({ TWIZ_IFM_APIKEY: 'b' }), 'b');
  assert.equal(from({}), null);
});

test('a photo, a typed PDF, a scanned PDF and a turned photo are all read', async () => {
  const jpeg = await sharp(samplePng).jpeg().toBuffer();
  const head = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 650] /Resources << /XObject << /I 5 0 R >> >> /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Length 28 >>\nstream\nq 500 0 0 650 0 0 cm /I Do Q\nendstream\nendobj\n';
  const image = `5 0 obj\n<< /Type /XObject /Subtype /Image /Width 1000 /Height 1300 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`;
  const scanned = Buffer.concat([Buffer.from(head + image, 'latin1'), jpeg, Buffer.from('\nendstream\nendobj\ntrailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF\n')]);
  const turned = await sharp(await sharp(samplePng).rotate(270).toBuffer()).jpeg().withMetadata({ orientation: 6 }).toBuffer();

  for (const [name, type, buffer, expected] of [
    ['photo', 'image/png', samplePng, /Cetirizine 10 mg/],
    ['typed PDF', 'application/pdf', typedPdf, /Omeprazole 20 mg/],
    ['scanned PDF', 'application/pdf', scanned, /Reason: Seasonal allergy[^]*Emollient cream/],
    ['turned photo', 'image/jpeg', turned, /Reason: Seasonal allergy[^]*Emollient cream/],
  ]) {
    assert.match(asText(await textReader.read([{ type, buffer }])), expected, name);
  }
  await assert.rejects(textReader.read([{ type: 'application/pdf', buffer: Buffer.from('%PDF-broken') }]), ReadingError);
});

test('the sample photo is read from start to finish, and only its text is sent', async (t) => {
  const ifm = await fakeIfm(t, () => answer([{ ...blank, name: 'Cetirizine', strength: '10 mg', dose: '7 tablets' }, { ...blank, name: 'Emollient cream', strength: '5%' }]));
  const reader = createReader({ textReader: { ...textReader, close() {} }, extractor: ifm.extractor() });
  const medicines = await reader.read([{ type: 'image/png', buffer: samplePng }], { patient: { fullName: 'Omar Khan', phone: '' } });
  assert.deepEqual(medicines.map((m) => [m.name, m.strength, m.dose]), [['Cetirizine', '10 mg', ''], ['Emollient cream', '', '']], 'values that are not on the page are left out');
  assert.equal(medicines[1].unsure.strength, 'missing');

  const [{ url, headers, body }] = ifm.seen;
  assert.equal(url, '/v1/chat/completions');
  assert.equal(headers.authorization, 'Bearer test-key');
  assert.equal(body.response_format.json_schema.strict, true);
  const sent = JSON.stringify(body.messages[1]);
  assert.match(sent, /Cetirizine/);
  assert.doesNotMatch(sent, /Omar|Khan|1972|image|base64/i);
});

test('every way reading can fail gives a clear reason', async (t) => {
  const cases = [
    [() => ({ status: 401, json: {} }), /didn't accept the API key/],
    [() => ({ status: 429, json: {} }), /usage limit/],
    [() => ({ status: 400, json: {} }), /error 400/],
    [() => ({ status: 503, json: {} }), /isn't available/],
    [() => ({ json: 'not json' }), /reach IFM|couldn't be used/],
    [() => ({ json: { choices: [] } }), /couldn't be used/],
    [() => ({ json: { choices: [{ finish_reason: 'stop', message: { content: '{"medicines":[{"name":5}]}' } }] } }), /couldn't be used/],
    [() => answer([{ ...blank, name: 'Cetirizine' }], 'length'), /incomplete/],
    [() => answer([]), /No medicines were found/],
    [() => answer([{ ...blank, name: 'Warfarin' }]), /couldn't be matched/],
    [() => ({ hang: true }), /took too long/, { timeoutMs: 80 }],
  ];
  const typed = { read: async () => [line('Cetirizine 10 mg once a day')], close() {} };
  for (const [reply, expected, over] of cases) {
    const ifm = await fakeIfm(t, reply);
    await assert.rejects(createReader({ textReader: typed, extractor: ifm.extractor(over) }).read([]), (e) => e instanceof ReadingError && expected.test(e.message), String(expected));
  }
  const ifm = await fakeIfm(t, () => answer([]));
  await assert.rejects(createReader({ textReader: typed, extractor: ifm.extractor({ getKey: () => null }) }).read([]), /isn't set up/);
  await assert.rejects(createReader({ textReader: typed, extractor: createIfmExtractor({ getKey: () => 'k', baseUrl: 'http://127.0.0.1:9/v1' }) }).read([]), /reach IFM/);
  await assert.rejects(createReader({ textReader: { read: async () => [line('~~ x', 20)], close() {} }, extractor: ifm.extractor() }).read([]), /couldn't be read/);
  assert.equal(ifm.seen.length, 0, 'unreadable files and missing keys send nothing');
});

test('the reading route needs a login, checks files, saves nothing and passes on failures', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-test-'));
  const store = await openStore(dir);
  let result = async () => [{ ...blank, name: 'Cetirizine', unsure: {} }];
  const app = await buildApp({ store, reader: { ready: () => true, close() {}, read: (...args) => result(...args) } });
  t.after(async () => { await app.close(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const post = async (cookie, file) => {
    const form = new FormData();
    form.set('data', '{}');
    form.append('files', new Blob([file]), 'x.png');
    const encoded = new Response(form);
    return app.inject({ method: 'POST', url: '/api/read-medicines', payload: Buffer.from(await encoded.arrayBuffer()), headers: { cookie, 'content-type': encoded.headers.get('content-type') } });
  };
  assert.equal((await post('', samplePng)).statusCode, 401);
  const setup = await app.inject({ method: 'POST', url: '/api/setup', payload: { name: 'Dr Test', username: 'tester', password: 'only-for-tests' } });
  const cookie = String(setup.headers['set-cookie']).split(';')[0];
  assert.equal((await post(cookie, Buffer.from('nope'))).statusCode, 415);
  assert.equal((await post(cookie, samplePng)).json().medicines[0].name, 'Cetirizine');
  assert.equal((await store.listPrescriptions()).length, 0);
  assert.equal(fs.readdirSync(path.join(dir, 'files')).length, 0);
  result = async () => { throw new ReadingError('No medicines were found in this file.'); };
  assert.deepEqual((await post(cookie, samplePng)).json(), { error: 'No medicines were found in this file.', code: 'reading_failed' });
  result = async () => { throw new TypeError('secret detail'); };
  const failed = await post(cookie, samplePng);
  assert.deepEqual([failed.statusCode, failed.json().code, failed.body.includes('secret')], [500, 'reading_failed', false]);
});
