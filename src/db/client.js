import { MongoClient, GridFSBucket } from 'mongodb';
import { config } from '../config.js';

let client;
let db;

export async function connect(uri = config.mongoUri, dbName = config.mongoDb) {
  if (db) return db;
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  db = client.db(dbName);
  return db;
}

export function getDb() {
  if (!db) throw new Error('MongoDB не подключена');
  return db;
}

export function getClient() {
  return client;
}

/** Файловое хранилище (GridFS): оригиналы PDF, CMS, переводы, отчёты. */
export function bucket() {
  return new GridFSBucket(getDb(), { bucketName: 'storage' });
}

export async function disconnect() {
  if (client) await client.close();
  client = undefined;
  db = undefined;
}
