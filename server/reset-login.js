// For a forgotten password. Removes the login only; patients and prescriptions stay.
import { DEFAULT_DATA_DIR, openStore } from './store.js';

try {
  const store = await openStore(process.env.DATA_DIR ?? DEFAULT_DATA_DIR);
  await store.removeUser();
  store.close();
  console.log('Login removed. Start the app and open it to create a new one.');
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
