import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const MAX_FAILURES = 5;
const LOCKOUT_MS = 60_000;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, 64, COST);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function checkPassword(password, stored) {
  const [salt, key] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(key, await scrypt(password.normalize('NFKC'), salt, 64, COST));
}

// Sessions are kept in memory, so restarting the app logs everyone out.
export function createSessions(idleMs) {
  const sessions = new Map();
  return {
    start() {
      const token = randomBytes(32).toString('hex');
      sessions.set(token, Date.now());
      return token;
    },
    touch(token) {
      const lastSeen = sessions.get(token);
      if (lastSeen === undefined) return false;
      if (Date.now() - lastSeen > idleMs) {
        sessions.delete(token);
        return false;
      }
      sessions.set(token, Date.now());
      return true;
    },
    end: (token) => sessions.delete(token),
  };
}

export function createLoginLimiter() {
  let failures = 0;
  let blockedUntil = 0;
  return {
    blocked: () => Date.now() < blockedUntil,
    failed() {
      if (++failures >= MAX_FAILURES) {
        blockedUntil = Date.now() + LOCKOUT_MS;
        failures = 0;
      }
    },
    succeeded() {
      failures = 0;
    },
  };
}
