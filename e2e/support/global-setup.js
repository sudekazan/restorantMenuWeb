import { disconnectDb, resetDb } from './db.js';

/** Testlerden önce yalnız e2e test veritabanını boşaltır. */
export default async function globalSetup() {
  await resetDb();
  await disconnectDb();
}
