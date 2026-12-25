// All database and file access lives here, so the storage can be replaced
// later without touching the routes.
import Datastore from '@seald-io/nedb';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SYNCED_FOLDER = /^(onedrive|dropbox|icloud|google ?drive|my drive|mobile documents)/i;

export const DEFAULT_DATA_DIR = path.join(os.homedir(), 'prescription-manager-data');

export class StaleRecordError extends Error {}

// The parts of a prescription a doctor can correct. Each history entry keeps
// all of them as they were before the change.
export const snapshot = ({ patientId, prescribedOn, prescriber, clinic, reason, notes, medicines }) => ({
  patientId, prescribedOn, prescriber, clinic, reason, notes, medicines,
});

export function assertSafeDataDir(dir) {
  const full = path.resolve(dir);
  const fromProject = path.relative(PROJECT_DIR, full);
  if (!fromProject.startsWith('..') && !path.isAbsolute(fromProject)) {
    throw new Error(`The data folder can't be inside the project folder: ${full}`);
  }
  if (full.split(path.sep).some((part) => SYNCED_FOLDER.test(part))) {
    throw new Error(`The data folder can't be inside a synced folder, because patient records would be copied to the cloud: ${full}`);
  }
  return full;
}

export const normalise = (text) =>
  String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

export const digits = (text) => String(text ?? '').replace(/\D/g, '');

function takeLock(dir) {
  const file = path.join(dir, 'app.lock');
  for (;;) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return () => fs.rmSync(file, { force: true });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const pid = Number(fs.readFileSync(file, 'utf8'));
    let running = false;
    try {
      process.kill(pid, 0);
      running = pid > 0;
    } catch (error) {
      running = error.code === 'EPERM';
    }
    if (running) {
      throw new Error(`The data folder is already in use (process ${pid}). Stop the other copy first. If none is running, delete ${file}`);
    }
    fs.rmSync(file, { force: true });
  }
}

const out = (doc) => {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return { id: _id, ...rest };
};

export async function openStore(dataDir = DEFAULT_DATA_DIR) {
  const dir = assertSafeDataDir(dataDir);
  const filesDir = path.join(dir, 'files');
  fs.mkdirSync(filesDir, { recursive: true });
  const unlock = takeLock(dir);

  const open = async (name) => {
    // Refuse to load a damaged file instead of silently dropping records.
    const db = new Datastore({ filename: path.join(dir, `${name}.db`), corruptAlertThreshold: 0 });
    await db.loadDatabaseAsync();
    return db;
  };

  let users, patients, prescriptions;
  try {
    users = await open('users');
    patients = await open('patients');
    prescriptions = await open('prescriptions');
    await patients.ensureIndexAsync({ fieldName: 'patientNumber', unique: true });
    await prescriptions.ensureIndexAsync({ fieldName: 'requestId', unique: true });
    await prescriptions.ensureIndexAsync({ fieldName: 'patientId' });
    // Records saved before corrections existed start with an empty history.
    await prescriptions.updateAsync({ revision: { $exists: false } }, { $set: { revision: 1, voided: false, history: [] } }, { multi: true });
  } catch (error) {
    unlock();
    throw error;
  }

  let lastNumber = Math.max(0, ...(await patients.findAsync({})).map((p) => Number(p.patientNumber.slice(2))));

  return {
    dir,
    close: unlock,

    getUser: async () => out(await users.findOneAsync({})),
    createUser: async (user) => out(await users.insertAsync({ _id: 'doctor', ...user })),
    removeUser: () => users.removeAsync({}, { multi: true }),

    listPatients: async () => (await patients.findAsync({})).map(out),
    getPatient: async (id) => out(await patients.findOneAsync({ _id: id })),
    async createPatient(data) {
      const patientNumber = `P-${String(++lastNumber).padStart(6, '0')}`;
      const now = new Date().toISOString();
      return out(await patients.insertAsync({ _id: randomUUID(), patientNumber, ...data, revision: 1, createdAt: now, updatedAt: now }));
    },
    async updatePatient(id, revision, data) {
      const { numAffected } = await patients.updateAsync(
        { _id: id, revision },
        { $set: { ...data, revision: revision + 1, updatedAt: new Date().toISOString() } },
      );
      if (!numAffected) throw new StaleRecordError();
      return this.getPatient(id);
    },

    listPrescriptions: async (query = {}) => (await prescriptions.findAsync(query)).map(out),
    getPrescription: async (id) => out(await prescriptions.findOneAsync({ _id: id })),
    findByRequest: async (requestId) => out(await prescriptions.findOneAsync({ requestId })),
    findByFileHashes: async (hashes) => (await prescriptions.findAsync({ 'files.sha256': { $in: hashes } })).map(out),

    // Files are written first and the record last, so a saved prescription
    // always has its originals. There is deliberately no delete.
    async createPrescription(data, uploads) {
      const files = uploads.map((u) => ({
        id: randomUUID(),
        name: u.name,
        type: u.type,
        size: u.buffer.length,
        sha256: hashOf(u.buffer),
      }));
      const written = [];
      try {
        for (const [i, file] of files.entries()) {
          const target = path.join(filesDir, file.id);
          written.push(target);
          await fs.promises.writeFile(target, uploads[i].buffer, { flag: 'wx' });
        }
        return out(await prescriptions.insertAsync({ _id: randomUUID(), ...data, files, savedAt: new Date().toISOString(), revision: 1, voided: false, history: [] }));
      } catch (error) {
        await Promise.all(written.map((target) => fs.promises.rm(target, { force: true })));
        throw error;
      }
    },

    // The change and its history entry are one write, so neither can exist
    // without the other. A stale revision or a voided record matches nothing.
    async changePrescription(current, { action, why, by, set }) {
      const entry = { action, why, by, at: new Date().toISOString(), before: snapshot(current) };
      const { numAffected } = await prescriptions.updateAsync(
        { _id: current.id, revision: current.revision, voided: false },
        { $set: { ...set, revision: current.revision + 1 }, $push: { history: entry } },
      );
      if (!numAffected) throw new StaleRecordError();
    },

    async readFile(id) {
      const owner = await prescriptions.findOneAsync({ 'files.id': id });
      const file = owner?.files.find((f) => f.id === id);
      return file ? { ...file, buffer: await fs.promises.readFile(path.join(filesDir, file.id)) } : null;
    },
  };
}

export const hashOf = (buffer) => createHash('sha256').update(buffer).digest('hex');
