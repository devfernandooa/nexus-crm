import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import process from 'node:process';
import { deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { assertLocalEmulatorEnvironment, initializeGuardedAdminApp } from '../../scripts/_localEmulatorGuard.mjs';
import { deriveIdentityKey, loadIdentityKeyConfig } from '../../api/_identity.js';

const authMock = vi.hoisted(() => ({ verifyIdToken: vi.fn(), getUser: vi.fn() }));

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({ verifyIdToken: authMock.verifyIdToken, getUser: authMock.getUser }),
}));

import handler from '../../api/convites.js';
import aceitarConviteHandler from '../../api/aceitar-convite.js';

const PROJECT_ID = process.env.NEXUS_E2E_RUN_ID ? 'demo-nexus-e2e' : 'nexus-crm-convites-emulator-test';
const ORIGINAL_FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
const ORIGINAL_GCLOUD_PROJECT = process.env.GCLOUD_PROJECT;
const ORIGINAL_GOOGLE_CLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT;
const E2E_CREDENTIAL_MODE = Boolean(process.env.NEXUS_E2E_RUN_ID);
const TEST_WRITE_FLAG = '--confirm-emulator-integration-writes';
const ADMIN_UID = 'emulator-admin';
const EMPRESA_ID = 'emulator-empresa';
const AUTH_TOKEN = 'emulator-id-token';
const ACCEPT_TOKEN = 'synthetic-invite-token-for-emulator';
const ACCEPT_UID = 'emulator-invite-member';
const EMAIL = 'convidado@example.com';
const FUTURE = new Date('2099-01-01T00:00:00.000Z');
const COLLECTIONS = ['usuarios', 'empresas', 'convites', 'conviteLocks', 'conviteIndexMigracoes', 'audit_logs', 'identityEmailKeys', 'identityOnboarding'];
const IDENTITY_SECRET = 'dGVzdC1vbmx5LW5leHVzLWlkZW50aXR5LWtleS0zMi1ieXRlcyE';

let app;
let db;

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

function lockId(email) {
  const normalized = String(email).trim().toLowerCase();
  return createHash('sha256').update(`${EMPRESA_ID}\0${normalized}`, 'utf8').digest('hex');
}

function request(body) {
  return {
    method: 'POST',
    headers: { authorization: `Bearer ${AUTH_TOKEN}` },
    body,
  };
}

async function invoke(body) {
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  await handler(request(body), res);
  return res;
}

async function invokeAceite(uid = ACCEPT_UID, email = 'novo-membro@example.com') {
  const tokenHash = createHash('sha256').update(ACCEPT_TOKEN, 'utf8').digest('hex');
  const inviteSnapshot = await db.collection('convites').where('tokenHash', '==', tokenHash).limit(1).get();
  if (!inviteSnapshot.empty) {
    const invite = inviteSnapshot.docs[0];
    const onboardingRef = db.collection('identityOnboarding').doc(uid);
    if (!(await onboardingRef.get()).exists) {
      await onboardingRef.create({
        schemaVersion: 1, uid, grantId: `synthetic-invite-${uid}-${Date.now()}`,
        purpose: 'invite_only', status: 'granted', source: 'admin', grantedBy: 'onboarding_admin',
        grantedAt: new Date(), expiresAt: new Date(Date.now() + 3_600_000),
        identityKeyId: deriveIdentityKey(email, loadIdentityKeyConfig({
          NEXUS_IDENTITY_HMAC_SECRET: IDENTITY_SECRET, NEXUS_IDENTITY_HMAC_KEY_VERSION: '2',
        })),
        hmacKeyVersion: 2, empresaId: invite.data().empresaId, conviteId: invite.id,
      }).catch((error) => {
        if (error?.code !== 6 && error?.code !== 'already-exists') throw error;
      });
    }
  }
  authMock.verifyIdToken.mockResolvedValue({ uid, email, email_verified: true });
  authMock.getUser.mockResolvedValue({ uid, email, emailVerified: true, customClaims: {} });
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  await aceitarConviteHandler({
    method: 'POST',
    headers: { authorization: `Bearer ${AUTH_TOKEN}` },
    body: { nome: 'Novo Membro', tokenConvite: ACCEPT_TOKEN },
  }, res);
  return res;
}

async function clearEmulatorData() {
  for (const name of COLLECTIONS) {
    const collection = db.collection(name);
    let snapshot = await collection.limit(450).get();
    while (!snapshot.empty) {
      const batch = db.batch();
      for (const doc of snapshot.docs) batch.delete(doc.ref);
      await batch.commit();
      snapshot = await collection.limit(450).get();
    }
  }
}

async function seedTenant({ migration = { status: 'concluido', cursor: null, processados: 0, conflitos: 0 } } = {}) {
  const batch = db.batch();
  batch.set(db.collection('usuarios').doc(ADMIN_UID), {
    empresaId: EMPRESA_ID,
    role: 'admin',
    ativo: true,
    email: 'admin@example.com',
    nome: 'Admin Emulator',
  });
  batch.set(db.collection('empresas').doc(EMPRESA_ID), { nome: 'Empresa Emulator' });
  if (migration !== null) {
    batch.set(db.collection('conviteIndexMigracoes').doc(EMPRESA_ID), {
      empresaId: EMPRESA_ID,
      processados: 0,
      conflitos: 0,
      cursor: null,
      ...migration,
    });
  }
  await batch.commit();
}

async function seedInvites(entries) {
  const batch = db.batch();
  for (const { id, data } of entries) batch.set(db.collection('convites').doc(id), data);
  await batch.commit();
}

function legacyInvite(email, overrides = {}) {
  return {
    email,
    empresaId: EMPRESA_ID,
    role: 'vendedor',
    status: 'pendente',
    expiraEm: FUTURE,
    token: 'legado-em-texto-puro',
    ...overrides,
  };
}

async function callMigration() {
  return invoke({ action: 'migrateIndex' });
}

async function getLock(email) {
  const snapshot = await db.collection('conviteLocks').doc(lockId(email)).get();
  return snapshot.exists ? snapshot.data() : null;
}

beforeAll(async () => {
  assertLocalEmulatorEnvironment({
    projectId: PROJECT_ID,
    allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
  });
  process.env.FIREBASE_PROJECT_ID = PROJECT_ID;
  app = initializeGuardedAdminApp({
    projectId: PROJECT_ID,
    confirmationFlag: TEST_WRITE_FLAG,
    args: [...process.argv, TEST_WRITE_FLAG],
    allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
    useSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
  });
  process.env.GCLOUD_PROJECT = PROJECT_ID;
  process.env.GOOGLE_CLOUD_PROJECT = PROJECT_ID;
  db = getFirestore(app);
  process.env.NEXUS_IDENTITY_HMAC_SECRET = IDENTITY_SECRET;
  process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION = '2';
  await db.collection('identityEmailKeyCoverage').doc('legacyProfiles').set({
    schemaVersion: 1,
    status: 'complete',
    attestationVersion: 1,
    hmacKeyVersion: 2,
    legacyProfileCount: 0,
    indexedLegacyProfileCount: 0,
    collisionCount: 0, unresolvedCount: 0, writersBlocked: true,
    inventoryReconciled: true, inventoryDigest: 'a'.repeat(64), runId: 'convites-emulator-test-run-001',
    completedAt: new Date(),
  });
});

afterAll(async () => {
  try {
    if (app) await deleteApp(app);
    if (db) await db.collection('identityEmailKeyCoverage').doc('legacyProfiles').delete();
  } finally {
    if (ORIGINAL_FIREBASE_PROJECT_ID === undefined) delete process.env.FIREBASE_PROJECT_ID;
    else process.env.FIREBASE_PROJECT_ID = ORIGINAL_FIREBASE_PROJECT_ID;
    if (ORIGINAL_GCLOUD_PROJECT === undefined) delete process.env.GCLOUD_PROJECT;
    else process.env.GCLOUD_PROJECT = ORIGINAL_GCLOUD_PROJECT;
    if (ORIGINAL_GOOGLE_CLOUD_PROJECT === undefined) delete process.env.GOOGLE_CLOUD_PROJECT;
    else process.env.GOOGLE_CLOUD_PROJECT = ORIGINAL_GOOGLE_CLOUD_PROJECT;
    delete process.env.NEXUS_IDENTITY_HMAC_SECRET;
    delete process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION;
  }
});

beforeEach(async () => {
  await clearEmulatorData();
  authMock.verifyIdToken.mockReset().mockResolvedValue({
    uid: ADMIN_UID,
    email: 'admin@example.com',
    email_verified: true,
  });
  authMock.getUser.mockReset().mockResolvedValue({
    uid: ADMIN_UID,
    email: 'admin@example.com',
    emailVerified: true,
    customClaims: {},
  });
  await seedTenant();
});

describe('api/convites com Firestore Emulator real', () => {
  it('faz backfill de múltiplos lotes em ordem de ID e cria todos os locks elegíveis', async () => {
    const ids = Array.from({ length: 205 }, (_, index) => `invite-${index}`);
    const orderedIds = [...ids].sort();
    await db.collection('conviteIndexMigracoes').doc(EMPRESA_ID).delete();
    await seedTenant({ migration: null });
    await seedInvites([...ids].reverse().map((id, index) => ({
      id,
      data: legacyInvite(` pessoa${index}@example.com `),
    })));

    const first = await callMigration();
    expect(first.statusCode).toBe(200);
    expect(first.body.migracao).toMatchObject({ status: 'migrando', processados: 100, cursor: orderedIds[99] });
    const second = await callMigration();
    expect(second.body.migracao).toMatchObject({ status: 'migrando', processados: 200, cursor: orderedIds[199] });
    const third = await callMigration();
    expect(third.body).toMatchObject({ concluido: true, migracao: { status: 'concluido', processados: 205, cursor: orderedIds[204] } });

    const locks = await db.collection('conviteLocks').get();
    expect(locks.size).toBe(205);
    for (const [index, id] of orderedIds.entries()) {
      const email = `pessoa${ids.length - 1 - ids.indexOf(id)}@example.com`;
      const lock = await getLock(email);
      expect(lock?.conviteId).toBe(id);
      expect(lock?.email).toBe(email);
      expect(index).toBeLessThan(205);
    }
    const migration = (await db.collection('conviteIndexMigracoes').doc(EMPRESA_ID).get()).data();
    expect(migration.status).toBe('concluido');
  });

  it('retoma após interrupção entre lotes sem perder locks nem concluir cedo', async () => {
    const entries = Array.from({ length: 120 }, (_, index) => ({
      id: `resume-${String(index).padStart(3, '0')}`,
      data: legacyInvite(`resume${index}@example.com`),
    }));
    await db.collection('conviteIndexMigracoes').doc(EMPRESA_ID).delete();
    await seedTenant({ migration: null });
    await seedInvites(entries);

    const interrupted = await callMigration();
    expect(interrupted.body.migracao).toMatchObject({ status: 'migrando', processados: 100, cursor: 'resume-099' });
    expect((await db.collection('conviteIndexMigracoes').doc(EMPRESA_ID).get()).data().status).toBe('migrando');
    expect((await db.collection('conviteLocks').get()).size).toBe(100);

    const resumed = await callMigration();
    expect(resumed.body.migracao).toMatchObject({ status: 'concluido', processados: 120, cursor: 'resume-119' });
    expect((await db.collection('conviteLocks').get()).size).toBe(120);
  });

  it('serializa criações concorrentes para a mesma chave e mantém um convite ativo', async () => {
    const results = await Promise.all([
      invoke({ action: 'create', email: ` ${EMAIL.toUpperCase()} `, role: 'vendedor' }),
      invoke({ action: 'create', email: EMAIL, role: 'leitor' }),
    ]);

    expect(results.map((result) => result.statusCode).sort()).toEqual([201, 409]);
    const active = await db.collection('convites').where('empresaId', '==', EMPRESA_ID).where('status', '==', 'pendente').get();
    expect(active.size).toBe(1);
    expect(active.docs[0].data().email).toBe(EMAIL);
    expect((await getLock(EMAIL)).conviteId).toBe(active.docs[0].id);
  });

  it('bloqueia criação concorrente com o lote final e só permite resultado consistente', async () => {
    await db.collection('conviteIndexMigracoes').doc(EMPRESA_ID).set({
      empresaId: EMPRESA_ID,
      status: 'migrando',
      cursor: 'a-previous',
      processados: 1,
      conflitos: 0,
      exemplosConflitos: [],
    });
    await seedInvites([
      { id: 'a-previous', data: legacyInvite('previous@example.com', { status: 'cancelado' }) },
      { id: 'z-target', data: legacyInvite(EMAIL) },
    ]);

    const [migration, creation] = await Promise.all([
      callMigration(),
      invoke({ action: 'create', email: EMAIL, role: 'vendedor' }),
    ]);

    expect(migration.statusCode).toBe(200);
    expect(migration.body.migracao.status).toBe('concluido');
    expect(creation.statusCode).toBe(409);
    expect(['indice_nao_pronto', 'convite_duplicado']).toContain(creation.body.erro);
    expect((await getLock(EMAIL)).conviteId).toBe('z-target');
    const active = await db.collection('convites').where('empresaId', '==', EMPRESA_ID).where('status', '==', 'pendente').get();
    expect(active.docs.filter((doc) => doc.data().email.trim().toLowerCase() === EMAIL)).toHaveLength(1);
  });

  it('aceita chamadas de migração simultâneas sem pular páginas nem perder locks', async () => {
    const entries = Array.from({ length: 150 }, (_, index) => ({
      id: `parallel-${String(index).padStart(3, '0')}`,
      data: legacyInvite(`parallel${index}@example.com`),
    }));
    await db.collection('conviteIndexMigracoes').doc(EMPRESA_ID).delete();
    await seedTenant({ migration: null });
    await seedInvites(entries);

    const results = await Promise.all([callMigration(), callMigration()]);
    expect(results.every((result) => result.statusCode === 200)).toBe(true);
    let migration = (await db.collection('conviteIndexMigracoes').doc(EMPRESA_ID).get()).data();
    for (let attempt = 0; migration.status !== 'concluido' && attempt < 3; attempt += 1) {
      await callMigration();
      migration = (await db.collection('conviteIndexMigracoes').doc(EMPRESA_ID).get()).data();
    }

    expect(migration).toMatchObject({ status: 'concluido', processados: 150, cursor: 'parallel-149' });
    expect((await db.collection('conviteLocks').get()).size).toBe(150);
    const locks = await db.collection('conviteLocks').get();
    expect(new Set(locks.docs.map((doc) => doc.data().conviteId)).size).toBe(150);
  });

  it('preserva o lock enquanto o status muda concorrentemente e substitui referência cancelada', async () => {
    await db.collection('conviteIndexMigracoes').doc(EMPRESA_ID).delete();
    await seedInvites([{ id: 'status-race', data: legacyInvite(EMAIL) }]);
    await db.collection('conviteLocks').doc(lockId(EMAIL)).set({
      empresaId: EMPRESA_ID,
      email: EMAIL,
      conviteId: 'status-race',
    });
    const inviteRef = db.collection('convites').doc('status-race');
    const migrationPromise = callMigration();
    const statusPromise = db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(inviteRef);
      if (snapshot.exists) transaction.update(inviteRef, { status: 'cancelado' });
    });
    const [migration] = await Promise.all([migrationPromise, statusPromise]);

    expect(migration.statusCode).toBe(200);
    const currentInvite = (await inviteRef.get()).data();
    expect(currentInvite.status).toBe('cancelado');
    expect((await getLock(EMAIL)).conviteId).toBe('status-race');
    const creation = await invoke({ action: 'create', email: EMAIL, role: 'vendedor' });
    expect(creation.statusCode).toBe(201);
    expect((await getLock(EMAIL)).conviteId).toBe(creation.body.conviteId);
  });

  it('aceita convite validado no servidor e grava perfil no tenant do convite', async () => {
    const tokenHash = createHash('sha256').update(ACCEPT_TOKEN, 'utf8').digest('hex');
    await db.collection('convites').doc('accept-valid').set({
      email: 'novo-membro@example.com',
      empresaId: EMPRESA_ID,
      role: 'leitor',
      tokenHash,
      status: 'pendente',
      expiraEm: new Date(Date.now() + 60_000),
    });

    const result = await invokeAceite();
    const [profile, invite, audits] = await Promise.all([
      db.collection('usuarios').doc(ACCEPT_UID).get(),
      db.collection('convites').doc('accept-valid').get(),
      db.collection('audit_logs').where('entidadeId', '==', ACCEPT_UID).get(),
    ]);

    expect(result.statusCode).toBe(200);
    expect(profile.data()).toMatchObject({
      empresaId: EMPRESA_ID,
      role: 'leitor',
      ativo: true,
      superAdmin: false,
      email: 'novo-membro@example.com',
    });
    expect(invite.data().status).toBe('aceito');
    expect(audits.size).toBe(1);

    const repetido = await invokeAceite();
    expect(repetido.statusCode).toBe(200);
    expect(repetido.body).toMatchObject({ sucesso: true, repetido: true, empresaId: EMPRESA_ID });
    const [profileAfterRetry, auditsAfterRetry] = await Promise.all([
      db.collection('usuarios').doc(ACCEPT_UID).get(),
      db.collection('audit_logs').where('entidadeId', '==', ACCEPT_UID).get(),
    ]);
    expect(profileAfterRetry.data()).toEqual(profile.data());
    expect(auditsAfterRetry.size).toBe(1);

    const otherUid = await invokeAceite('outro-uid', 'novo-membro@example.com');
    expect(otherUid.statusCode).toBe(409);
    expect(otherUid.body.erro).toBe('CONTA_EMAIL_EXISTENTE');
    expect((await db.collection('usuarios').doc('outro-uid').get()).exists).toBe(false);
  });

  it('recusa aceitar em tenant inexistente sem criar perfil nem consumir convite', async () => {
    const tokenHash = createHash('sha256').update(ACCEPT_TOKEN, 'utf8').digest('hex');
    await db.collection('convites').doc('accept-orphan').set({
      email: 'novo-membro@example.com',
      empresaId: 'empresa-ausente',
      role: 'vendedor',
      tokenHash,
      status: 'pendente',
      expiraEm: new Date(Date.now() + 60_000),
    });

    const result = await invokeAceite();
    const profile = await db.collection('usuarios').doc(ACCEPT_UID).get();
    const invite = await db.collection('convites').doc('accept-orphan').get();

    expect(result.statusCode).toBe(400);
    expect(result.body.erro).toBe('convite_invalido');
    expect(profile.exists).toBe(false);
    expect(invite.data().status).toBe('pendente');
  });

  it('serializa aceite concorrente do mesmo UID no Firestore Emulator sem duplicar perfil/auditoria', async () => {
    const tokenHash = createHash('sha256').update(ACCEPT_TOKEN, 'utf8').digest('hex');
    await db.collection('convites').doc('accept-concurrent').set({
      email: 'novo-membro@example.com',
      empresaId: EMPRESA_ID,
      role: 'vendedor',
      tokenHash,
      status: 'pendente',
      expiraEm: new Date(Date.now() + 60_000),
    });

    const results = await Promise.all([invokeAceite(), invokeAceite()]);
    expect(results.map((result) => result.statusCode)).toEqual([200, 200]);
    expect(results.filter((result) => result.body.repetido === true)).toHaveLength(1);
    const [profiles, audits, invite] = await Promise.all([
      db.collection('usuarios').where('email', '==', 'novo-membro@example.com').get(),
      db.collection('audit_logs').where('entidadeId', '==', ACCEPT_UID).get(),
      db.collection('convites').doc('accept-concurrent').get(),
    ]);
    expect(profiles.size).toBe(1);
    expect(audits.size).toBe(1);
    expect(invite.data()).toMatchObject({ status: 'aceito', aceitoPorUid: ACCEPT_UID });
  });

  it.each([
    ['expirado', { status: 'pendente', expiraEm: new Date('2000-01-01T00:00:00.000Z') }],
    ['cancelado', { status: 'cancelado' }],
    ['utilizado', { status: 'aceito' }],
  ])('substitui lock que aponta para convite %s', async (_label, overrides) => {
    const stale = legacyInvite(EMAIL, overrides);
    await seedInvites([{ id: 'stale-invite', data: stale }]);
    await db.collection('conviteLocks').doc(lockId(EMAIL)).set({
      empresaId: EMPRESA_ID,
      email: EMAIL,
      conviteId: 'stale-invite',
    });

    const result = await invoke({ action: 'create', email: EMAIL, role: 'vendedor' });

    expect(result.statusCode).toBe(201);
    expect((await getLock(EMAIL)).conviteId).toBe(result.body.conviteId);
    expect((await db.collection('convites').doc('stale-invite').get()).data().status).toBe(overrides.status);
  });
});
