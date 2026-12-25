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

// Failed logins are counted per address, so one person guessing cannot lock everyone else out.
export function createLoginLimiter(now = Date.now) {
  const attempts = new Map();
  const MAX_ADDRESSES = 10_000;
  return {
    blocked(address) {
      const entry = attempts.get(address);
      return Boolean(entry && now() < entry.blockedUntil);
    },
    failed(address) {
      const entry = attempts.get(address) ?? { failures: 0, blockedUntil: 0 };
      if (++entry.failures >= MAX_FAILURES) {
        entry.blockedUntil = now() + LOCKOUT_MS;
        entry.failures = 0;
      }
      attempts.set(address, entry);
      if (attempts.size > MAX_ADDRESSES) {
        for (const [key, seen] of attempts) if (seen.blockedUntil <= now()) attempts.delete(key);
      }
    },
    succeeded: (address) => attempts.delete(address),
  };
}

// Compares a typed code with the configured one, without stopping early on a partial match.
export function codeMatches(typed, expected) {
  const given = Buffer.from(String(typed ?? ''));
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
