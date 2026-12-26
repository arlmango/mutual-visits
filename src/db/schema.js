// Коллекции MongoDB: валидаторы $jsonSchema и индексы. Вызывается при старте
// приложения и скриптом `npm run db:init` (идемпотентно: create или collMod).
import { STRUCTURE, ALL_CRITERIA, LANGS } from '../domain/formTemplate.js';
import { ALL_STATUSES } from '../domain/workflow.js';

const oid = { bsonType: 'objectId' };
const oidOrNull = { bsonType: ['objectId', 'null'] };
const date = { bsonType: 'date' };
const dateOrNull = { bsonType: ['date', 'null'] };
const str = (max = 4000) => ({ bsonType: 'string', maxLength: max });
const strOrNull = { bsonType: ['string', 'null'] };
const enumOrNull = (values) => ({ enum: [...values, null] });
const i18nName = {
  bsonType: 'object',
  required: ['ru', 'kz', 'en'],
  properties: { ru: str(300), kz: str(300), en: str(300) },
};

const scoreProps = Object.fromEntries(ALL_CRITERIA.map((c) => [c, { enum: [0, 1, 2, 3, null] }]));

export const COLLECTIONS = {
  users: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['email', 'fullName', 'roles', 'active', 'profileComplete', 'createdAt'],
      properties: {
        oidcSub: strOrNull,
        email: { bsonType: 'string', pattern: '^[^@\\s]+@[^@\\s]+$', maxLength: 254 },
        fullName: str(300),
        iinEnc: strOrNull, // AES-256-GCM, открытым текстом ИИН не хранится
        iinHash: strOrNull, // HMAC-SHA256 для сверки с сертификатом
        iinMasked: strOrNull,
        iinVerified: { bsonType: 'bool' }, // ИИН подтверждён ключом ЭЦП: сменить его может только администратор
        departmentId: oidOrNull,
        headOfDepartmentId: oidOrNull, // зона видимости руководителя
        position: strOrNull,
        roles: { bsonType: 'array', items: { enum: ['teacher', 'head', 'admin'] } },
        active: { bsonType: 'bool' },
        profileComplete: { bsonType: 'bool' },
        uiLang: { enum: [...LANGS, null] },
        lastLoginAt: dateOrNull,
        createdAt: date,
      },
    },
  },
  departments: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['code', 'type', 'name'],
      properties: {
        code: str(50), type: { enum: ['school', 'department'] }, name: i18nName, parentId: oidOrNull,
      },
    },
  },
  periods: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['academicYear', 'semester', 'startDate', 'endDate', 'norm'],
      properties: {
        academicYear: { bsonType: 'string', pattern: '^\\d{4}-\\d{4}$' },
        semester: { enum: [1, 2] },
        startDate: date, endDate: date,
        norm: {
          bsonType: 'object', required: ['conduct', 'receive'],
          properties: { conduct: { bsonType: 'int', minimum: 0 }, receive: { bsonType: 'int', minimum: 0 } },
        },
      },
    },
  },
  templates: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['code', 'version', 'status', 'structure', 'translations', 'createdAt'],
      properties: {
        code: str(50), version: { bsonType: 'int', minimum: 1 },
        status: { enum: ['draft', 'published', 'archived'] },
        structure: { bsonType: 'object' },
        translations: { bsonType: 'object', required: LANGS },
      },
    },
  },
  sheets: {
    $and: [
      {
        $jsonSchema: {
          bsonType: 'object',
          required: ['number', 'templateId', 'templateVersion', 'lang', 'observerId', 'observedId', 'status', 'verifyToken', 'revision', 'createdAt'],
          properties: {
            number: { bsonType: 'string', pattern: '^OBS-\\d{4}-\\d{4,}$' },
            templateId: oid, templateVersion: { bsonType: 'int' }, lang: { enum: LANGS },
            observerId: oid, observedId: oid, periodId: oidOrNull, departmentId: oidOrNull,
            status: { enum: ALL_STATUSES },
            revision: { bsonType: 'int', minimum: 0 },
            general: {
              bsonType: 'object',
              properties: {
                date: dateOrNull, enrolled: { bsonType: ['int', 'null'], minimum: 0 },
                present: { bsonType: ['int', 'null'], minimum: 0 },
                lessonType: enumOrNull(STRUCTURE.lessonTypes),
              },
            },
            purpose: { bsonType: 'object', properties: { visitType: enumOrNull(STRUCTURE.visitTypes) } },
            scores: { bsonType: 'object', properties: scoreProps, additionalProperties: false },
            engagement: {
              bsonType: 'object',
              properties: {
                level: enumOrNull(STRUCTURE.engagementLevels),
                activities: { bsonType: 'array', items: { enum: STRUCTURE.activities } },
              },
            },
            practice: { bsonType: 'array', items: { enum: STRUCTURE.practiceElements } },
            strengths: { bsonType: 'array', maxItems: 3, items: str(2000) },
            recommendations: { bsonType: 'array', maxItems: 3, items: str(2000) },
            conclusion: enumOrNull(STRUCTURE.conclusions),
            contentSha256: strOrNull, // отпечаток содержимого на момент подписи
            dueAt: dateOrNull, overdue: { bsonType: 'bool' },
          },
        },
      },
      // Нельзя посетить самого себя — проверяется и на уровне БД.
      { $expr: { $ne: ['$observerId', '$observedId'] } },
    ],
  },
  signatures: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['sheetId', 'role', 'signerId', 'revision', 'mode', 'legal', 'docSha256', 'status', 'signedAt'],
      properties: {
        sheetId: oid, role: { enum: ['observer', 'observed'] }, signerId: oid,
        revision: { bsonType: 'int' }, mode: { enum: ['demo', 'ncanode'] }, legal: { bsonType: 'bool' },
        docSha256: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' },
        status: { enum: ['valid', 'annulled'] }, signedAt: date,
      },
    },
  },
  statusHistory: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['sheetId', 'from', 'to', 'by', 'at'],
      properties: { sheetId: oid, from: strOrNull, to: str(30), by: oid, at: date, comment: strOrNull },
    },
  },
  notifications: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'type', 'channel', 'createdAt'],
      properties: {
        userId: oid, sheetId: oidOrNull,
        type: { enum: ['submitted', 'returned', 'confirmed', 'withdrawn', 'reminder', 'report_ready'] },
        channel: { enum: ['app', 'email'] }, sentAt: dateOrNull, readAt: dateOrNull,
      },
    },
  },
  reports: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['params', 'authorId', 'status', 'createdAt'],
      properties: { authorId: oid, status: { enum: ['pending', 'ready', 'failed'] } },
    },
  },
  auditLog: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['action', 'at'],
      properties: { userId: oidOrNull, at: date, ip: strOrNull, action: str(60), objectType: strOrNull },
    },
  },
  settings: { $jsonSchema: { bsonType: 'object' } },
  counters: { $jsonSchema: { bsonType: 'object', required: ['seq'], properties: { seq: { bsonType: ['int', 'long'] } } } },
  catalog: {
    $jsonSchema: {
      bsonType: 'object', required: ['kind', 'value'],
      properties: { kind: { enum: ['discipline', 'group'] }, value: str(300) },
    },
  },
};

export const INDEXES = {
  users: [
    [{ oidcSub: 1 }, { unique: true, partialFilterExpression: { oidcSub: { $type: 'string' } } }],
    [{ email: 1 }, { unique: true }],
    // один человек — один профиль: иначе он подписал бы лист за обе стороны
    [{ iinHash: 1 }, { unique: true, partialFilterExpression: { iinHash: { $type: 'string' } } }],
    [{ departmentId: 1, roles: 1, profileComplete: 1, active: 1 }],
    [{ fullName: 1 }],
  ],
  departments: [[{ code: 1 }, { unique: true }], [{ parentId: 1 }]],
  periods: [[{ academicYear: 1, semester: 1 }, { unique: true }], [{ startDate: 1, endDate: 1 }]],
  templates: [[{ code: 1, version: 1 }, { unique: true }]],
  sheets: [
    [{ number: 1 }, { unique: true }],
    [{ verifyToken: 1 }, { unique: true }],
    [{ observerId: 1, status: 1, updatedAt: -1 }],
    [{ observedId: 1, status: 1, updatedAt: -1 }],
    [{ status: 1, dueAt: 1 }],
    [{ periodId: 1, departmentId: 1, status: 1 }],
    [{ 'general.date': 1 }],
  ],
  signatures: [[{ sheetId: 1, role: 1, status: 1 }]],
  statusHistory: [[{ sheetId: 1, at: 1 }]],
  notifications: [[{ userId: 1, readAt: 1, createdAt: -1 }]],
  reports: [[{ createdAt: -1 }]],
  auditLog: [[{ at: -1 }], [{ userId: 1, at: -1 }], [{ objectId: 1 }]],
  catalog: [[{ kind: 1, value: 1 }, { unique: true }]],
};

export async function ensureSchema(db) {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  for (const [name, validator] of Object.entries(COLLECTIONS)) {
    if (existing.has(name)) {
      await db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' });
    } else {
      await db.createCollection(name, { validator, validationLevel: 'strict', validationAction: 'error' });
    }
  }
  for (const [name, list] of Object.entries(INDEXES)) {
    for (const [keys, opts] of list) {
      try {
        await db.collection(name).createIndex(keys, opts ?? {});
      } catch (e) {
        // старая база с повторами ИИН: сервер запускается, повторы разбирает администратор
        if (e.code !== 11000 || !keys.iinHash) throw e;
        console.error('В базе есть профили с одинаковым ИИН. Сбросьте лишний ИИН в разделе «Пользователи».');
      }
    }
  }
}

export const DEFAULT_SETTINGS = {
  _id: 'global',
  allowedDomains: ['example.edu.kz'],
  responseDays: 5,
  reminderDaysBefore: 1,
  holidays: [],
};
