#!/usr/bin/env node
/**
 * Migración de consistencia multitenant para CRM Campaign.
 *
 * - Asigna el `tenantId` correcto a los documentos históricos que quedaron con
 *   `0000000`, vacío o ausente.
 * - Corrige los snapshots de campaña embebidos en líderes, multinivel y eventos.
 * - Normaliza la identidad de idempotencia (antes era global).
 * - Elimina índices únicos globales/por empresa que impedían aislar por tenant.
 *
 * Uso:
 *   node scripts/migrate-multitenant.js \
 *     --company=BPONET --tenant=901620548-2
 *
 * Variables equivalentes:
 *   MIGRATION_COMPANY, MIGRATION_TENANT_ID y MONGO_URI.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const result = {};
  for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index <= 0) continue;
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

function readArgs(argv) {
  const args = {};
  for (const arg of argv.slice(2)) {
    if (!arg.startsWith('--')) continue;
    const [key, ...rest] = arg.slice(2).split('=');
    args[key] = rest.length ? rest.join('=') : 'true';
  }
  return args;
}

const args = readArgs(process.argv);
const env = loadEnvFile(path.resolve(process.cwd(), '.env'));

const uri =
  process.env.MONGO_URI || args.uri || env.MONGO_URI ||
  'mongodb://127.0.0.1:27017/crm-campaign';
const company =
  process.env.MIGRATION_COMPANY || args.company || env.MIGRATION_COMPANY;
const tenantId =
  process.env.MIGRATION_TENANT_ID ||
  args.tenant ||
  env.MIGRATION_TENANT_ID;

if (!company || !tenantId) {
  console.error(
    'Faltan datos de destino. Usa --company=<empresa> --tenant=<tenantId>.',
  );
  process.exit(1);
}

const TENANT_COLLECTIONS = [
  'leaders',
  'multilevels',
  'campaigns',
  'campaignconfigs',
  'events',
  'digitalcards',
  'userlocals',
  'populations',
];

const LEGACY_INDEXES = {
  leaders: [
    'numeroDocumento_1',
    'celular_1',
    'email_1',
    'company_1_numeroDocumento_1',
    'company_1_celular_1',
    'company_1_email_1',
  ],
  multilevels: [
    'whatsapp_1',
    'email_1',
    'company_1_whatsapp_1',
    'company_1_email_1',
  ],
  campaigns: ['name_1', 'company_1_name_1'],
  campaignconfigs: ['company_1'],
  digitalcards: ['company_1'],
  populations: ['numeroDocumento_1', 'company_1_numeroDocumento_1'],
  idempotency_keys: ['key_1', 'key_1_method_1_path_1'],
};

async function migrateTenantField(db, collectionName) {
  const collection = db.collection(collectionName);
  const filter = {
    company,
    $or: [
      { tenantId: { $exists: false } },
      { tenantId: null },
      { tenantId: '' },
      { tenantId: '0000000' },
      { tenantId: company },
    ],
  };
  const result = await collection.updateMany(filter, {
    $set: { tenantId },
  });
  return result.modifiedCount;
}

async function migrateCampaignSnapshots(db, collectionName) {
  const collection = db.collection(collectionName);
  const filter = {
    company,
    'campaign.company': company,
    $or: [
      { 'campaign.tenantId': { $exists: false } },
      { 'campaign.tenantId': null },
      { 'campaign.tenantId': '' },
      { 'campaign.tenantId': '0000000' },
      { 'campaign.tenantId': company },
    ],
  };
  const result = await collection.updateMany(filter, {
    $set: { 'campaign.tenantId': tenantId },
  });
  return result.modifiedCount;
}

async function migrateIdempotency(db) {
  const collection = db.collection('idempotency_keys');
  const docs = await collection.find({}).toArray();
  let updated = 0;

  for (const doc of docs) {
    const inferredCompany =
      doc.company ||
      doc.response?.data?.[0]?.company ||
      doc.response?.company ||
      null;
    if (inferredCompany && inferredCompany !== company) continue;

    const currentTenant = String(doc.tenantId || '').trim();
    const nextTenant =
      currentTenant && currentTenant !== '0000000' && currentTenant !== 'public'
        ? currentTenant
        : tenantId;

    const set = {};
    if (!doc.company || doc.company === 'public') set.company = company;
    if (doc.tenantId !== nextTenant) set.tenantId = nextTenant;
    if (Object.keys(set).length === 0) continue;

    await collection.updateOne({ _id: doc._id }, { $set: set });
    updated += 1;
  }

  return updated;
}

async function dropLegacyIndexes(db) {
  const dropped = [];
  for (const [collectionName, indexes] of Object.entries(LEGACY_INDEXES)) {
    const exists = await db
      .listCollections({ name: collectionName }, { nameOnly: true })
      .hasNext();
    if (!exists) continue;

    const collection = db.collection(collectionName);
    const current = await collection.indexes();
    const names = new Set(current.map((index) => index.name));

    for (const indexName of indexes) {
      if (!names.has(indexName)) continue;
      await collection.dropIndex(indexName);
      dropped.push(`${collectionName}.${indexName}`);
    }
  }
  return dropped;
}

async function verify(db) {
  const problems = [];
  for (const collectionName of TENANT_COLLECTIONS) {
    const exists = await db
      .listCollections({ name: collectionName }, { nameOnly: true })
      .hasNext();
    if (!exists) continue;

    const collection = db.collection(collectionName);
    const total = await collection.countDocuments();
    const invalid = await collection.countDocuments({
      $or: [
        { tenantId: { $exists: false } },
        { tenantId: null },
        { tenantId: '' },
        { tenantId: '0000000' },
      ],
    });
    if (invalid > 0) {
      problems.push(`${collectionName}: ${invalid}/${total} sin tenant válido`);
    }
  }
  return problems;
}

async function main() {
  console.log(`Conectando a ${uri}`);
  console.log(`Destino: company=${company} tenantId=${tenantId}`);
  await mongoose.connect(uri);
  const db = mongoose.connection.db;

  for (const collectionName of TENANT_COLLECTIONS) {
    const exists = await db
      .listCollections({ name: collectionName }, { nameOnly: true })
      .hasNext();
    if (!exists) {
      console.log(`- ${collectionName}: no existe, se omite`);
      continue;
    }
    const updated = await migrateTenantField(db, collectionName);
    console.log(`- ${collectionName}: ${updated} documentos con tenant corregido`);
  }

  for (const collectionName of ['leaders', 'multilevels', 'events']) {
    const exists = await db
      .listCollections({ name: collectionName }, { nameOnly: true })
      .hasNext();
    if (!exists) continue;
    const updated = await migrateCampaignSnapshots(db, collectionName);
    console.log(
      `- ${collectionName}: ${updated} snapshots de campaña con tenant corregido`,
    );
  }

  const idempotencyUpdated = await migrateIdempotency(db);
  console.log(
    `- idempotency_keys: ${idempotencyUpdated} claves normalizadas por tenant`,
  );

  const dropped = await dropLegacyIndexes(db);
  console.log(
    dropped.length
      ? `- índices legacy eliminados: ${dropped.join(', ')}`
      : '- no había índices legacy por eliminar',
  );

  const problems = await verify(db);
  if (problems.length) {
    console.error('Verificación con pendientes:');
    for (const problem of problems) console.error(`  * ${problem}`);
    process.exitCode = 2;
  } else {
    console.log('Verificación OK: todas las colecciones tienen tenant válido.');
  }

  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error('Error en la migración:', error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
