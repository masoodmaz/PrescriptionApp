import { parseArgs } from 'node:util';
import { buildApp } from './app.js';
import { findKey } from './reading.js';
import { DEFAULT_DATA_DIR, openStore } from './store.js';

const { values } = parseArgs({ options: { port: { type: 'string' }, data: { type: 'string' } } });
const port = Number(values.port ?? process.env.PORT ?? 3000);
const dataDir = values.data ?? process.env.DATA_DIR ?? DEFAULT_DATA_DIR;

try {
  const store = await openStore(dataDir);
  process.on('exit', store.close);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(0));

  const app = await buildApp({ store });
  await app.listen({ port, host: '127.0.0.1' });
  console.log(`Prescription Manager is running at http://localhost:${port}`);
  console.log(`Records are kept in ${store.dir}`);
  console.log(`Automatic reading is ${findKey() ? 'on' : 'off: no IFM key was found'}`);
} catch (error) {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. Try: npm start -- --port 3001` : error.message);
  process.exit(1);
}
