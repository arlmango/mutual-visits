// Создаёт коллекции с валидаторами $jsonSchema, индексы, настройки и шаблон v1 (идемпотентно).
import { bootstrap } from '../src/server.js';
import { disconnect } from '../src/db/client.js';

const db = await bootstrap();
console.log('Коллекции:', (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort().join(', '));
await disconnect();
