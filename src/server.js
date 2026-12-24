import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { connect, getDb } from './db/client.js';
import { ensureSchema, DEFAULT_SETTINGS } from './db/schema.js';
import { initialTemplateDoc } from './domain/formTemplate.js';
import { createApp } from './app.js';
import { startScheduler } from './services/scheduler.js';
import { failInterruptedReports } from './services/reports.js';

const { _id: _unused, ...settingsDefaults } = DEFAULT_SETTINGS;

export async function bootstrap() {
  const db = await connect();
  await ensureSchema(db);
  await db.collection('settings').updateOne({ _id: 'global' }, { $setOnInsert: settingsDefaults }, { upsert: true });
  if (!(await db.collection('templates').findOne({ code: 'observation' }))) {
    await db.collection('templates').insertOne(initialTemplateDoc());
  }
  return getDb();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await bootstrap();
  await failInterruptedReports();
  const app = createApp();
  startScheduler();
  app.listen(config.port, config.host, () => {
    console.log(`Сервер: ${config.baseUrl}  (AUTH_MODE=${config.authMode}, SIGNATURE_MODE=${config.signatureMode}, DB=${config.mongoDb})`);
  });
}
