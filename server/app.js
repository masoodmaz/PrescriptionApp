import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import serveStatic from '@fastify/static';
import Fastify from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { checkPassword, codeMatches, createLoginLimiter, createSessions, hashPassword } from './auth.js';
import { ReadingError, createReader } from './reading.js';
import { StaleRecordError, digits, hashOf, normalise, snapshot } from './store.js';
import { correctionSchema, fileType, loginSchema, patientSchema, prescriptionSchema, searchSchema, setupSchema, voidSchema } from './validate.js';
import { whatsappNumber } from './whatsapp.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const PREACT = fs.readFileSync(fileURLToPath(import.meta.resolve('htm/preact/standalone')));
const COOKIE = 'pm_session';
const OPEN_ROUTES = new Set(['/api/status', '/api/setup', '/api/login']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const MB = 1024 * 1024;
const PAGE_POLICY =
  "default-src 'self'; img-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

class HttpError extends Error {
  constructor(statusCode, message, extra = {}) {
    super(message);
    this.statusCode = statusCode;
    this.extra = extra;
  }
}

function parse(schema, input) {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  const fields = {};
  for (const issue of result.error.issues) fields[issue.path.join('.')] ??= issue.message;
  throw new HttpError(400, 'Check the highlighted fields.', { fields });
}

const identity = ({ id, fullName, dateOfBirth, patientNumber }) => ({ id, fullName, dateOfBirth, patientNumber });
const newestFirst = (a, b) => b.prescribedOn.localeCompare(a.prescribedOn) || b.savedAt.localeCompare(a.savedAt);

// The address people type to reach the app, such as https://demo.example.com. Null when the app is only on this computer.
export function publicOriginFrom(value) {
  if (!value) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('PUBLIC_URL must be a full address, such as https://demo.example.com');
  }
  if (url.protocol !== 'https:' && !LOCAL_HOSTS.has(url.hostname)) throw new Error('PUBLIC_URL must start with https://');
  return url.origin;
}

export async function buildApp({ store, idleMs = 15 * 60_000, reader = createReader(), publicUrl = null, setupCode = null }) {
  const app = Fastify({ logger: false, bodyLimit: MB });
  const sessions = createSessions(idleMs);
  const limiter = createLoginLimiter();
  const publicOrigin = publicOriginFrom(publicUrl);
  const publicHost = publicOrigin ? new URL(publicOrigin).hostname : null;
  const secureCookies = publicOrigin?.startsWith('https:') ?? false;

  app.addHook('onClose', () => reader.close());
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 10 * MB, files: 5, fields: 1, fieldSize: MB } });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('Referrer-Policy', 'no-referrer');
    if (!LOCAL_HOSTS.has(req.hostname) && req.hostname !== publicHost) throw new HttpError(403, 'This app only answers at its own address.');

    const { origin, host } = req.headers;
    if (req.method !== 'GET' && origin && origin !== `http://${host}` && origin !== publicOrigin) {
      throw new HttpError(403, 'Request blocked because it came from another site.');
    }

    const route = req.url.split('?')[0];
    if (!req.routeOptions.url?.startsWith('/api/') && !route.startsWith('/api')) {
      reply.header('Content-Security-Policy', PAGE_POLICY);
      return;
    }
    reply.header('Cache-Control', 'no-store');
    if (!OPEN_ROUTES.has(req.routeOptions.url) && !sessions.touch(req.cookies[COOKIE])) {
      throw new HttpError(401, 'Log in to continue.');
    }
  });

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.message, ...error.extra });
    if (error.code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: 'Each file must be 10 MB or smaller.' });
    if (error.code === 'FST_FILES_LIMIT') return reply.code(413).send({ error: 'Add up to 5 files per prescription.' });
    if (error.statusCode < 500) return reply.code(error.statusCode).send({ error: "That request couldn't be read." });
    // Name the route, not the request: requests contain patient details.
    console.error(`${req.method} ${req.routeOptions.url} failed: ${error.code ?? error.name}`);
    return reply.code(500).send({ error: 'Something went wrong and nothing was saved. Try again.' });
  });
  app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: 'Not found.' }));

  const logIn = (reply) =>
    reply.setCookie(COOKIE, sessions.start(), { path: '/', httpOnly: true, sameSite: 'strict', secure: secureCookies });

  // ---- Login ----
  app.get('/api/status', async (req) => {
    const user = await store.getUser();
    const loggedIn = Boolean(user) && sessions.touch(req.cookies[COOKIE]);
    return { needsSetup: !user, needsSetupCode: !user && Boolean(setupCode), loggedIn, name: loggedIn ? user.name : null };
  });

  app.post('/api/setup', async (req, reply) => {
    if (limiter.blocked(req.ip)) throw new HttpError(429, 'Too many wrong attempts. Wait a minute and try again.');
    const data = parse(setupSchema, req.body);
    if (await store.getUser()) throw new HttpError(409, 'An account already exists. Log in instead.');
    if (setupCode && !codeMatches(data.setupCode, setupCode)) {
      limiter.failed(req.ip);
      throw new HttpError(403, 'That setup code is not right.');
    }
    const passwordHash = await hashPassword(data.password);
    await store.createUser({ name: data.name, username: data.username, passwordHash });
    logIn(reply);
    return { name: data.name };
  });

  app.post('/api/login', async (req, reply) => {
    if (limiter.blocked(req.ip)) throw new HttpError(429, 'Too many wrong attempts. Wait a minute and try again.');
    const { username, password } = parse(loginSchema, req.body);
    const user = await store.getUser();
    const passwordOk = user && (await checkPassword(password, user.passwordHash));
    if (!passwordOk || normalise(username) !== normalise(user.username)) {
      limiter.failed(req.ip);
      throw new HttpError(400, 'Wrong username or password.');
    }
    limiter.succeeded(req.ip);
    logIn(reply);
    return { name: user.name };
  });

  app.post('/api/logout', async (req, reply) => {
    sessions.end(req.cookies[COOKIE]);
    reply.clearCookie(COOKIE, { path: '/', secure: secureCookies });
    return { ok: true };
  });

  app.get('/api/ping', async () => ({ ok: true }));

  // ---- Patients ----
  const requirePatient = async (id) => {
    const patient = await store.getPatient(id);
    if (!patient) throw new HttpError(404, 'Patient not found.');
    return patient;
  };

  async function lookalikes(data) {
    const name = normalise(data.fullName);
    const words = name.split(' ').filter((w) => w.length > 1);
    const phone = digits(data.phone);
    return (await store.listPatients()).filter((p) => {
      const other = normalise(p.fullName);
      if (other === name) return true;
      const sharesWord = other.split(' ').some((w) => words.includes(w));
      return sharesWord && (p.dateOfBirth === data.dateOfBirth || (phone.length > 5 && digits(p.phone) === phone));
    });
  }

  app.post('/api/patients', async (req) => {
    const data = parse(patientSchema, req.body);
    if (req.body.allowLookalike !== true) {
      const matches = await lookalikes(data);
      if (matches.length) {
        throw new HttpError(409, 'This may be an existing patient.', { code: 'lookalike', matches: matches.map(identity) });
      }
    }
    return store.createPatient(data);
  });

  app.put('/api/patients/:id', async (req) => {
    const data = parse(patientSchema, req.body);
    await requirePatient(req.params.id);
    try {
      return await store.updatePatient(req.params.id, Number(req.body.revision), data);
    } catch (error) {
      if (!(error instanceof StaleRecordError)) throw error;
      throw new HttpError(409, 'This patient was changed in another window. Reload the page, then make your change again.');
    }
  });

  app.get('/api/patients/:id', async (req) => {
    const patient = await requirePatient(req.params.id);
    const [prescriptions, left] = await Promise.all([
      store.listPrescriptions({ patientId: patient.id }),
      store.listPrescriptions({ 'history.before.patientId': patient.id }),
    ]);
    // Prescriptions that were filed here by mistake and moved to someone else.
    const movedAway = await Promise.all(
      left.filter((rx) => rx.patientId !== patient.id).map(async (rx) => {
        const { at, why } = rx.history.findLast((h) => h.before.patientId === patient.id);
        return { id: rx.id, prescribedOn: rx.prescribedOn, at, why, patient: identity(await store.getPatient(rx.patientId)) };
      }),
    );
    return { patient, prescriptions: prescriptions.sort(newestFirst), movedAway, whatsapp: whatsappNumber(patient.phone) };
  });

  // ---- Prescriptions. They can be corrected or voided, never deleted. ----
  async function checkPatientAndDate({ patientId, prescribedOn }) {
    const patient = await store.getPatient(patientId);
    if (!patient) throw new HttpError(400, 'Check the highlighted fields.', { fields: { patientId: 'Choose a patient' } });
    if (prescribedOn < patient.dateOfBirth) {
      throw new HttpError(400, 'Check the highlighted fields.', { fields: { prescribedOn: "This is before the patient's date of birth" } });
    }
  }

  async function receive(req) {
    let form = {};
    const uploads = [];
    for await (const part of req.parts()) {
      if (part.type === 'file') uploads.push({ name: path.basename(part.filename || 'prescription').slice(0, 200), buffer: await part.toBuffer() });
      else if (part.fieldname === 'data') {
        try {
          form = JSON.parse(part.value);
        } catch {
          throw new HttpError(400, "That request couldn't be read.");
        }
      }
    }
    return { form, uploads };
  }

  function checkFiles(uploads) {
    if (!uploads.length) throw new HttpError(400, 'Add a photo or PDF of the prescription.', { fields: { files: 'Add a photo or PDF of the prescription' } });
    for (const upload of uploads) {
      upload.type = fileType(upload.buffer);
      if (upload.type === 'heic') throw new HttpError(415, `${upload.name} is a HEIC photo, which can't be shown here. Save it as JPEG and add it again.`);
      if (!upload.type) throw new HttpError(415, `${upload.name} isn't a JPEG, PNG, WebP or PDF file.`);
    }
  }

  app.get('/api/reading', async () => ({ ready: reader.ready() }));

  // Reads the medicines to fill in the form. It saves nothing.
  app.post('/api/read-medicines', async (req, reply) => {
    const { form, uploads } = await receive(req);
    checkFiles(uploads);
    const patient = typeof form.patientId === 'string' ? await store.getPatient(form.patientId) : null;
    const cancel = new AbortController();
    reply.raw.on('close', () => cancel.abort());
    try {
      return { medicines: await reader.read(uploads, { patient, signal: cancel.signal }) };
    } catch (error) {
      if (cancel.signal.aborted) return reply.hijack();
      if (error instanceof ReadingError) throw new HttpError(error.statusCode, error.message, { code: 'reading_failed' });
      console.error(`Reading failed: ${error.code ?? error.name}`);
      throw new HttpError(500, "The medicines couldn't be read.", { code: 'reading_failed' });
    }
  });

  app.post('/api/prescriptions', async (req) => {
    const { form, uploads } = await receive(req);
    const data = parse(prescriptionSchema, form);
    // A repeat of a save that already worked, for example after a lost reply.
    const earlier = await store.findByRequest(data.requestId);
    if (earlier) return { id: earlier.id };

    checkFiles(uploads);
    await checkPatientAndDate(data);

    if (form.allowDuplicateFile !== true) {
      const matches = await store.findByFileHashes(uploads.map((u) => hashOf(u.buffer)));
      if (matches.length) {
        throw new HttpError(409, 'This file was saved before.', {
          code: 'duplicate_file',
          matches: await Promise.all(
            matches.map(async (m) => ({ id: m.id, prescribedOn: m.prescribedOn, voided: m.voided, patient: identity(await store.getPatient(m.patientId)) })),
          ),
        });
      }
    }

    const user = await store.getUser();
    const saved = await store.createPrescription({ ...data, savedBy: user.name }, uploads);
    return { id: saved.id };
  });

  const requirePrescription = async (id) => {
    const prescription = await store.getPrescription(id);
    if (!prescription) throw new HttpError(404, 'Prescription not found.');
    return prescription;
  };

  app.get('/api/prescriptions/:id', async (req) => {
    const prescription = await requirePrescription(req.params.id);
    const ids = new Set([prescription.patientId, ...prescription.history.map((h) => h.before.patientId)]);
    const patients = {};
    for (const id of ids) patients[id] = identity(await store.getPatient(id));
    return { prescription, patient: await store.getPatient(prescription.patientId), patients };
  });

  async function change(req, build) {
    const current = await requirePrescription(req.params.id);
    if (current.voided) throw new HttpError(409, "This prescription was voided, so it can't be changed.");
    const stale = new HttpError(409, 'This prescription was changed in another window. Open it again to see the latest version, then make your change.');
    if (Number(req.body?.revision) !== current.revision) throw stale;
    const { name } = await store.getUser();
    try {
      await store.changePrescription(current, { by: name, ...(await build(current)) });
    } catch (error) {
      throw error instanceof StaleRecordError ? stale : error;
    }
    return { id: current.id };
  }

  app.put('/api/prescriptions/:id', async (req) => {
    const { why, ...data } = parse(correctionSchema, req.body);
    return change(req, async (current) => {
      await checkPatientAndDate(data);
      if (isDeepStrictEqual(snapshot(data), snapshot(current))) throw new HttpError(400, 'Nothing has changed, so there is nothing to save.');
      return { action: 'corrected', why, set: snapshot(data) };
    });
  });

  app.post('/api/prescriptions/:id/void', async (req) => {
    const { why } = parse(voidSchema, req.body);
    return change(req, async () => ({ action: 'voided', why, set: { voided: true } }));
  });

  app.get('/api/files/:id', async (req, reply) => {
    const file = await store.readFile(req.params.id);
    if (!file) throw new HttpError(404, 'File not found.');
    return reply
      .type(file.type)
      .header('X-Frame-Options', 'SAMEORIGIN')
      .header('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`)
      .send(file.buffer);
  });

  // ---- Search. POST keeps patient details out of the address. ----
  app.post('/api/search', async (req) => {
    const q = normalise(parse(searchSchema, req.body).q);
    const [patients, prescriptions] = await Promise.all([store.listPatients(), store.listPrescriptions()]);
    const lastActivity = new Map(patients.map((p) => [p.id, p.createdAt]));
    for (const rx of prescriptions) {
      if (rx.savedAt > lastActivity.get(rx.patientId)) lastActivity.set(rx.patientId, rx.savedAt);
    }

    const words = q.split(' ');
    const number = /^[\d\s()+-]+$/.test(q) ? digits(q) : '';
    const foundPatients = patients
      .filter((p) => {
        const name = normalise(p.fullName);
        return (
          words.every((w) => name.includes(w)) ||
          p.patientNumber.toLowerCase().includes(q) ||
          (number.length >= 3 && digits(p.phone).includes(number))
        );
      })
      .sort((a, b) => lastActivity.get(b.id).localeCompare(lastActivity.get(a.id)));

    const byId = new Map(patients.map((p) => [p.id, p]));
    const foundPrescriptions = q.length < 2 ? [] : prescriptions
      .filter((rx) => !rx.voided)
      .map((rx) => ({ rx, medicines: rx.medicines.filter((m) => normalise(m.name).includes(q)) }))
      .filter(({ medicines }) => medicines.length)
      .sort((a, b) => newestFirst(a.rx, b.rx));

    return {
      patientCount: foundPatients.length,
      patients: foundPatients.slice(0, 25),
      prescriptionCount: foundPrescriptions.length,
      prescriptions: foundPrescriptions.slice(0, 25).map(({ rx, medicines }) => ({
        id: rx.id,
        prescribedOn: rx.prescribedOn,
        medicines: medicines.map((m) => [m.name, m.strength].filter(Boolean).join(' ')),
        patient: identity(byId.get(rx.patientId)),
      })),
    };
  });

  // ---- Screens ----
  app.get('/vendor/preact.js', (req, reply) => reply.type('text/javascript').send(PREACT));
  await app.register(serveStatic, { root: PUBLIC_DIR });

  return app;
}
