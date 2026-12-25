import { parseArgs } from 'node:util';
import { buildApp, publicOriginFrom } from './app.js';
import { findKey, readSetting } from './reading.js';
import { DEFAULT_DATA_DIR, openStore } from './store.js';

const { values } = parseArgs({ options: { port: { type: 'string' }, data: { type: 'string' } } });
const port = Number(values.port ?? process.env.PORT ?? 3000);
const dataDir = values.data ?? process.env.DATA_DIR ?? DEFAULT_DATA_DIR;
// Both come from .env (or the environment). PUBLIC_URL is the address people use to reach the app over the internet.
const publicUrl = readSetting('PUBLIC_URL');
const setupCode = readSetting('SETUP_CODE');

try {
  if (publicUrl && !setupCode) throw new Error('PUBLIC_URL is set, so SETUP_CODE must be set in .env too. Choose a code only you know.');
  const store = await openStore(dataDir);
  process.on('exit', store.close);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(0));

  const app = await buildApp({ store, publicUrl, setupCode });
  await app.listen({ port, host: '127.0.0.1' });
  console.log(`Prescription Manager is running at http://localhost:${port}`);
  if (publicUrl) console.log(`Public address: ${publicOriginFrom(publicUrl)}. Anyone who can reach it can see the log-in page.`);
  console.log(`Records are kept in ${store.dir}`);
  console.log(`Automatic reading is ${findKey() ? 'on' : 'off: no IFM key was found'}`);
} catch (error) {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. Try: npm start -- --port 3001` : error.message);
  process.exit(1);
}
