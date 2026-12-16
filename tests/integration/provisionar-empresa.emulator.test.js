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

import handler from '../../api/provisionar-empresa.js';
import aceitarConviteHandler from '../../api/aceitar-convite.js';

const PROJECT_ID = process.env.NEXUS_E2E_RUN_ID ? 'demo-nexus-e2e' : 'nexus-provisionamento-emulator-test';
const ORIGINAL_FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
const ORIGINAL_GCLOUD_PROJECT = process.env.GCLOUD_PROJECT;
const ORIGINAL_GOOGLE_CLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT;
const E2E_CREDENTIAL_MODE = Boolean(process.env.NEXUS_E2E_RUN_ID);
const TEST_WRITE_FLAG = '--confirm-emulator-integration-writes';
const IDENTITY_SECRET = 'dGVzdC1vbmx5LW5leHVzLWlkZW50aXR5LWtleS0zMi1ieXRlcyE';
const TOKEN = 'emulator-id-token';
const KEY = 'emulator-key-00000001';
const PREFIX = 'provision-test-' + Date.now() + '-';
const created = { uid: '', empresaIds: [], auditIds: [], extraRefs: [] };
let app;
let db;
let coverageRef;
let ownsCoverage = false;
const coverageRunId = `provision-test-coverage-${Date.now()}`;

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

function request(uid, key = KEY) {
  return {
    method: 'POST',
    headers: { authorization: 'Bearer ' + TOKEN, 'Idempotency-Key': key },
    body: { nome: 'Admin Emulator', nomeEmpresa: 'Empresa Emulator' },
    uid,
  };
}

async function invoke(req) {
  const email = req.uid + '@example.com';
  const onboardingRef = db.collection('identityOnboarding').doc(req.uid);
  if (!(await onboardingRef.get()).exists) {
    await onboardingRef.create({
      schemaVersion: 1,
      uid: req.uid,
      grantId: `${PREFIX}grant-${req.uid}`,
      purpose: 'company_owner',
      status: 'granted',
      source: 'admin',
      grantedBy: 'onboarding_admin',
      grantedAt: new Date(),
      expiresAt: new Date(Date.now() + 3_600_000),
      identityKeyId: deriveIdentityKey(email, loadIdentityKeyConfig({
        NEXUS_IDENTITY_HMAC_SECRET: IDENTITY_SECRET,
        NEXUS_IDENTITY_HMAC_KEY_VERSION: '2',
      })),
      hmacKeyVersion: 2,
    }).catch((error) => {
      if (error?.code !== 6 && error?.code !== 'already-exists') throw error;
    });
  }
  created.extraRefs.push(onboardingRef);
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  authMock.verifyIdToken.mockResolvedValue({ uid: req.uid });
  authMock.getUser.mockResolvedValue({
    uid: req.uid,
    email: req.uid + '@example.com',
    displayName: 'Admin Emulator',
    emailVerified: true,
    customClaims: {},
  });
  await handler(req, res);
  if (res.body?.empresaId) created.empresaIds.push(res.body.empresaId);
  return res;
}

async function invokeInvite(uid, email, tenant, token) {
  const inviteHash = createHash('sha256').update(token, 'utf8').digest('hex');
  authMock.verifyIdToken.mockResolvedValue({ uid });
  authMock.getUser.mockResolvedValue({ uid, email, emailVerified: true, customClaims: {} });
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  const inviteId = `${PREFIX}cross-route-invite`;
  created.extraRefs.push(db.collection('convites').doc(inviteId));
  created.extraRefs.push(db.collection('empresas').doc(tenant));
  await db.collection('empresas').doc(tenant).set({ nome: 'Tenant do convite' });
  await db.collection('convites').doc(inviteId).set({
    email,
    empresaId: tenant,
    role: 'vendedor',
    tokenHash: inviteHash,
    status: 'pendente',
    expiraEm: new Date(Date.now() + 60_000),
  });
  await aceitarConviteHandler({
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}` },
    body: { nome: 'Admin Emulator', tokenConvite: token },
  }, response);
  return response;
}

async function removeOwnedDocs() {
  const refs = [];
  if (created.uid) {
    refs.push(db.collection('usuarios').doc(created.uid));
    refs.push(db.collection('provisionamentos').doc(created.uid));
    refs.push(db.collection('identityOnboarding').doc(created.uid));
    refs.push(db.collection('identityEmailKeys').doc(deriveIdentityKey(`${created.uid}@example.com`, loadIdentityKeyConfig({
      NEXUS_IDENTITY_HMAC_SECRET: IDENTITY_SECRET,
      NEXUS_IDENTITY_HMAC_KEY_VERSION: '2',
    }))));
    const [byAuthor, byEntity] = await Promise.all([
      db.collection('audit_logs').where('autorUid', '==', created.uid).get(),
      db.collection('audit_logs').where('entidadeId', '==', created.uid).get(),
    ]);
    [...byAuthor.docs, ...byEntity.docs].forEach((doc) => refs.push(doc.ref));
  }
  for (const id of new Set(created.empresaIds)) {
    refs.push(db.collection('empresas').doc(id), db.collection('conviteIndexMigracoes').doc(id));
  }
  for (const id of new Set(created.auditIds)) refs.push(db.collection('audit_logs').doc(id));
  refs.push(...created.extraRefs);
  if (refs.length) {
    const batch = db.batch();
    refs.forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
  created.uid = '';
  created.empresaIds = [];
  created.auditIds = [];
  created.extraRefs = [];
}

beforeAll(async () => {
  assertLocalEmulatorEnvironment({
    projectId: PROJECT_ID,
    allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
  });
  process.env.FIREBASE_PROJECT_ID = PROJECT_ID;
  app = initializeGuardedAdminApp({
    projectId: PROJECT_ID,
    name: 'provision-test-' + Date.now(),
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
  coverageRef = db.collection('identityEmailKeyCoverage').doc('legacyProfiles');
  const existingCoverage = await coverageRef.get();
  if (existingCoverage.exists) {
    const coverage = existingCoverage.data() || {};
    if (coverage.schemaVersion !== 1 || coverage.status !== 'complete' || coverage.hmacKeyVersion !== 2 ||
        coverage.legacyProfileCount !== coverage.indexedLegacyProfileCount || !coverage.completedAt?.toDate) {
      throw new Error('Emulator sem cobertura sintÃ©tica compatÃ­vel; o teste recusou sobrescrever o marcador.');
    }
  } else {
    await coverageRef.create({
      schemaVersion: 1,
      status: 'complete',
      attestationVersion: 1,
      hmacKeyVersion: 2,
      legacyProfileCount: 0,
      indexedLegacyProfileCount: 0,
      collisionCount: 0, unresolvedCount: 0, writersBlocked: true,
      inventoryReconciled: true, inventoryDigest: 'a'.repeat(64), runId: coverageRunId,
      completedAt: new Date(), testRunId: coverageRunId,
    });
    ownsCoverage = true;
  }
});

afterAll(async () => {
  try {
    if (db) await removeOwnedDocs();
    if (ownsCoverage && coverageRef) {
      const current = await coverageRef.get();
      if (current.data()?.testRunId === coverageRunId) await coverageRef.delete();
    }
  } finally {
    try {
      if (app) await deleteApp(app);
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
  }
});

beforeEach(async () => {
  await removeOwnedDocs();
  authMock.verifyIdToken.mockReset();
  authMock.getUser.mockReset();
});

describe('api/provisionar-empresa com Firestore Emulator', () => {
  it.each(['conviteIndexMigracoes', 'convites', 'conviteLocks', 'audit_logs'])(
    'atomicidade: preserva %s preexistente sem gravar nenhum vínculo', async (nome) => {
      const uid = PREFIX + nome;
      created.uid = uid;
      const empresaId = PREFIX + 'empresa-' + nome;
      const anterior = db.collection(nome).doc(empresaId);
      // Na auditoria, force colisão apenas no último create para testar o rollback do commit.
      const dados = { empresaId: nome === 'audit_logs' ? 'outra' : empresaId, status: 'anterior' };
      await anterior.create(dados);
      created.extraRefs.push(anterior);
      const proto = Object.getPrototypeOf(db.collection('empresas'));
      const original = proto.doc;
      const spy = vi.spyOn(proto, 'doc').mockImplementation(function (...args) {
        if (!args.length && (this.id === 'empresas' || (nome === 'audit_logs' && this.id === nome))) {
          return original.call(this, empresaId);
        }
        return original.apply(this, args);
      });
      let res;
      try { res = await invoke(request(uid)); } finally { spy.mockRestore(); }
      if (nome === 'audit_logs') expect(res.statusCode).toBeGreaterThanOrEqual(500);
      else expect(res.body.erro).toBe('empresa_em_conflito');
      expect((await anterior.get()).data()).toEqual(dados);
      for (const col of ['empresas', 'conviteIndexMigracoes', 'usuarios', 'provisionamentos', 'identityEmailKeys', 'audit_logs']) {
        if (col !== nome) expect((await db.collection(col).where('empresaId', '==', empresaId).get()).empty).toBe(true);
      }
      expect((await db.collection('empresas').doc(empresaId).get()).exists).toBe(false);
      expect((await db.collection('usuarios').doc(uid).get()).exists).toBe(false);
    });

  it('grava empresa, primeiro admin, controle e auditoria consistentemente', async () => {
    const uid = PREFIX + 'atomic';
    created.uid = uid;
    const res = await invoke(request(uid));
    expect(res.statusCode).toBe(201);

    const [empresa, usuario, controle, audit] = await Promise.all([
      db.collection('empresas').doc(res.body.empresaId).get(),
      db.collection('usuarios').doc(uid).get(),
      db.collection('provisionamentos').doc(uid).get(),
      db.collection('audit_logs').where('autorUid', '==', uid).get(),
    ]);
    created.auditIds.push(...audit.docs.map((doc) => doc.id));
    expect(empresa.exists).toBe(true);
    expect(usuario.data()).toMatchObject({
      uid,
      empresaId: res.body.empresaId,
      emailNormalizado: uid + '@example.com',
      tipoIdentidade: 'auth',
      role: 'admin',
      ativo: true,
      superAdmin: false,
      email: uid + '@example.com',
    });
    expect(controle.data()).toMatchObject({ empresaId: res.body.empresaId, status: 'concluido' });
    const indice = await db.collection('conviteIndexMigracoes').doc(res.body.empresaId).get();
    expect(indice.data()).toMatchObject({ empresaId: res.body.empresaId, iniciadoPorUid: uid,
      status: 'concluido', conflitos: 0, processados: 0, cursor: null, exemplosConflitos: [] });
    expect(indice.createTime.isEqual(empresa.createTime)).toBe(true);
    expect(audit.size).toBe(1);
    expect(audit.docs[0].data()).toMatchObject({
      empresaId: res.body.empresaId,
      modulo: 'provisionamento',
      acao: 'criar_empresa_inicial',
      autorUid: uid,
      autorNome: 'Admin Emulator',
      autorEmail: uid + '@example.com',
      autorPerfil: 'admin',
    });
    expect(audit.docs[0].data().criadoEm.toDate()).toBeInstanceOf(Date);
    expect(audit.docs[0].data()).not.toHaveProperty('usuarioId');
    expect(audit.docs[0].data()).not.toHaveProperty('dataCriacao');
  });

  it('retorna o mesmo resultado após repetição depois do commit', async () => {
    const uid = PREFIX + 'retry';
    created.uid = uid;
    const first = await invoke(request(uid));
    const retry = await invoke(request(uid));
    expect(first.statusCode).toBe(201);
    expect(retry.statusCode).toBe(200);
    expect(retry.body.empresaId).toBe(first.body.empresaId);
    expect((await db.collection('empresas').doc(first.body.empresaId).get()).exists).toBe(true);
    const audit = await db.collection('audit_logs').where('autorUid', '==', uid).get();
    created.auditIds.push(...audit.docs.map((doc) => doc.id));
    expect(audit.size).toBe(1);
  });

  it.each([1, 2, 3])('permite uma única criação em chamadas concorrentes com a mesma chave (%i)', async (rodada) => {
    const uid = PREFIX + 'same-key-' + rodada;
    created.uid = uid;
    const results = await Promise.all([invoke(request(uid)), invoke(request(uid))]);
    expect(results.map((result) => result.statusCode).sort()).toEqual([200, 201]);
    const empresaId = results.find((result) => result.body?.empresaId).body.empresaId;
    const [profile, company, audit] = await Promise.all([
      db.collection('usuarios').doc(uid).get(),
      db.collection('empresas').doc(empresaId).get(),
      db.collection('audit_logs').where('autorUid', '==', uid).get(),
    ]);
    created.auditIds.push(...audit.docs.map((doc) => doc.id));
    expect(profile.exists).toBe(true);
    expect(company.exists).toBe(true);
    for (const col of ['identityEmailKeys', 'conviteIndexMigracoes']) {
      expect((await db.collection(col).where('empresaId', '==', empresaId).get()).size).toBe(1);
    }
    expect(audit.size).toBe(1);
  });

  it('não cria empresas duplicadas em chamadas concorrentes com chaves distintas', async () => {
    const uid = PREFIX + 'different-keys';
    created.uid = uid;
    const results = await Promise.all([
      invoke(request(uid, 'emulator-key-00000002')),
      invoke(request(uid, 'emulator-key-00000003')),
    ]);
    expect([[200, 409], [201, 409]]).toContainEqual(results.map((result) => result.statusCode).sort());
    const profile = await db.collection('usuarios').doc(uid).get();
    const audit = await db.collection('audit_logs').where('autorUid', '==', uid).get();
    created.auditIds.push(...audit.docs.map((doc) => doc.id));
    expect(profile.exists).toBe(true);
    expect(audit.size).toBe(1);
    expect(new Set(results.filter((result) => result.body?.empresaId).map((result) => result.body.empresaId)).size).toBe(1);
  });

  it('não cria empresa ou perfil quando há controle de provisionamento incompleto', async () => {
    const uid = PREFIX + 'incomplete';
    created.uid = uid;
    await db.collection('provisionamentos').doc(uid).set({
      uid,
      status: 'processando',
      idempotencyKeyHash: 'different-key',
      payloadHash: 'existing-payload',
    });
    const res = await invoke(request(uid));
    expect(res.statusCode).toBe(409);
    expect((await db.collection('usuarios').doc(uid).get()).exists).toBe(false);
    expect((await db.collection('empresas').where('ownerId', '==', uid).get()).empty).toBe(true);
  });

  it('serializa revogaÃ§Ã£o concorrente com o consumo da finalidade', async () => {
    const uid = PREFIX + 'revoke-race';
    created.uid = uid;
    const onboardingRef = db.collection('identityOnboarding').doc(uid);
    await onboardingRef.get();
    const revocation = db.runTransaction(async (tx) => {
      const snapshot = await tx.get(onboardingRef);
      if (!snapshot.exists || snapshot.data()?.status !== 'granted') return false;
      tx.update(onboardingRef, { status: 'revoked', revokedAt: new Date() });
      return true;
    });
    const provisioning = invoke(request(uid));
    const [revoked, result] = await Promise.all([revocation, provisioning]);
    if (result.statusCode === 201) {
      expect(revoked).toBe(false);
      expect((await onboardingRef.get()).data()?.status).toBe('consumed');
    } else {
      expect(revoked).toBe(true);
      expect(result.statusCode).toBe(403);
      expect((await db.collection('usuarios').doc(uid).get()).exists).toBe(false);
    }
  });

  it('serializes the same email across invite acceptance and public provisioning', async () => {
    const uid = PREFIX + 'cross-route';
    const email = `${uid}@example.com`;
    const inviteTenant = `${PREFIX}invite-tenant`;
    const inviteToken = `${PREFIX}invite-token`;
    created.uid = uid;

    const results = await Promise.all([
      invoke(request(uid)),
      invokeInvite(uid, email, inviteTenant, inviteToken),
    ]);

    expect([[200, 403], [200, 409], [201, 403], [201, 409]]).toContainEqual(results.map((result) => result.statusCode).sort());
    const [profiles, identityKeys, ownedCompanies] = await Promise.all([
      db.collection('usuarios').where('email', '==', email).get(),
      db.collection('identityEmailKeys').where('emailNormalizado', '==', email).get(),
      db.collection('empresas').where('ownerId', '==', uid).get(),
    ]);
    expect(profiles.size).toBe(1);
    expect(identityKeys.size).toBe(1);
    const provisioningWon = results[0].statusCode === 201;
    expect(ownedCompanies.size).toBe(provisioningWon ? 1 : 0);
    expect(profiles.docs[0].data()).toMatchObject({ uid, emailNormalizado: email, tipoIdentidade: 'auth', ativo: true, superAdmin: false });
    expect(profiles.docs[0].data().empresaId).toBe(provisioningWon ? results[0].body.empresaId : inviteTenant);
  });
});
