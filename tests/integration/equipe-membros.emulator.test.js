import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { assertLocalEmulatorEnvironment, initializeGuardedAdminApp, LOCAL_FIREBASE_PROJECT_ID } from '../../scripts/_localEmulatorGuard.mjs';
import { deriveIdentityKey, identityEmailKeyReference } from '../../api/_identity.js';

const authMock = vi.hoisted(() => ({ getUserByEmail: vi.fn(), verifyIdToken: vi.fn(), getUser: vi.fn() }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => authMock }));
vi.mock('../../api/_auth.js', () => ({
  ensureAdminApp: () => globalThis.__nexusTeamMembersApp,
  exigirUsuarioAutenticado: async (req) => ({
    uid: req.headers['x-test-uid'], superAdmin: false, currentCustomClaims: {},
  }),
}));

import handler from '../../api/equipe-membros.js';
import provisionarEmpresaHandler from '../../api/provisionar-empresa.js';
import aceitarConviteHandler from '../../api/aceitar-convite.js';

const PROJECT_ID = LOCAL_FIREBASE_PROJECT_ID;
const E2E_CREDENTIAL_MODE = Boolean(process.env.NEXUS_E2E_RUN_ID);
const WRITE_CONFIRMATION = '--confirm-emulator-integration-writes';
const RUN_ID = `equipe-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const KEY_CONFIG = {
  secret: Buffer.from(`synthetic-${RUN_ID}-identity-reservation-key-32-bytes`).toString('base64url'),
  keyVersion: 1,
};
const originalProject = process.env.FIREBASE_PROJECT_ID;
const originalSecret = process.env.NEXUS_IDENTITY_HMAC_SECRET;
const originalVersion = process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION;
let app;
let db;
let coverageRef;
let ownsCoverage = false;
const owned = new Set();
const ownerUids = new Set();
const testEmails = new Set();

function authEnv() {
  process.env.NEXUS_IDENTITY_HMAC_SECRET = KEY_CONFIG.secret;
  process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION = String(KEY_CONFIG.keyVersion);
}

function invoke(uid, body) {
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    setHeader() {},
    json(value) { this.body = value; return this; },
  };
  return handler({ method: 'POST', headers: { 'x-test-uid': uid }, body }, response).then(() => response);
}

function makeResponse() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    setHeader() {},
    json(value) { this.body = value; return this; },
  };
}

async function invokeProvisioning(uid, email) {
  await db.collection('identityOnboarding').doc(uid).set({
    schemaVersion: 1,
    uid,
    grantId: `team-owner-grant-${RUN_ID}-${uid}`,
    purpose: 'company_owner',
    status: 'granted',
    source: 'admin',
    grantedBy: 'onboarding_admin',
    grantedAt: new Date(),
    expiresAt: new Date(Date.now() + 3_600_000),
    identityKeyId: deriveIdentityKey(email, KEY_CONFIG),
    hmacKeyVersion: KEY_CONFIG.keyVersion,
  });
  owned.add(`identityOnboarding/${uid}`);
  authMock.verifyIdToken.mockResolvedValue({ uid });
  authMock.getUser.mockResolvedValue({
    uid, email, emailVerified: true, disabled: false, displayName: 'Admin inicial', customClaims: {},
  });
  const response = makeResponse();
  await provisionarEmpresaHandler({
    method: 'POST',
    headers: { authorization: 'Bearer token', 'idempotency-key': `team-provision-${RUN_ID}-0001` },
    body: { nome: 'Pessoa', nomeEmpresa: 'Empresa provisionada' },
  }, response);
  return response;
}

async function invokeInvite(uid, email, tenant, inviteId, token) {
  const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
  await db.collection('empresas').doc(tenant).set({ nome: 'Tenant do convite' });
  await db.collection('convites').doc(inviteId).set({
    email, empresaId: tenant, role: 'vendedor', tokenHash, status: 'pendente',
    expiraEm: new Date(Date.now() + 60_000),
  });
  owned.add(`empresas/${tenant}`);
  owned.add(`convites/${inviteId}`);
  await db.collection('identityOnboarding').doc(uid).set({
    schemaVersion: 1,
    uid,
    grantId: `team-invite-grant-${RUN_ID}-${uid}`,
    purpose: 'invite_only',
    status: 'granted',
    source: 'admin',
    grantedBy: 'onboarding_admin',
    grantedAt: new Date(),
    expiresAt: new Date(Date.now() + 3_600_000),
    identityKeyId: deriveIdentityKey(email, KEY_CONFIG),
    hmacKeyVersion: KEY_CONFIG.keyVersion,
    empresaId: tenant,
    conviteId: inviteId,
  });
  owned.add(`identityOnboarding/${uid}`);
  authMock.verifyIdToken.mockResolvedValue({ uid });
  authMock.getUser.mockResolvedValue({ uid, email, emailVerified: true, disabled: false, customClaims: {} });
  const response = makeResponse();
  await aceitarConviteHandler({
    method: 'POST', headers: { authorization: 'Bearer token' },
    body: { nome: 'Pessoa convidada', tokenConvite: token },
  }, response);
  return response;
}

async function writeAdmin(uid, tenant) {
  const batch = db.batch();
  batch.set(db.collection('empresas').doc(tenant), { nome: 'Tenant sintético' });
  batch.set(db.collection('usuarios').doc(uid), {
    uid, nome: 'Admin sintético', email: `${uid}@example.test`, empresaId: tenant,
    role: 'admin', ativo: true, superAdmin: false,
  });
  await batch.commit();
  owned.add(`empresas/${tenant}`);
  owned.add(`usuarios/${uid}`);
}

beforeAll(async () => {
  assertLocalEmulatorEnvironment({
    projectId: PROJECT_ID,
    allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
  });
  process.env.FIREBASE_PROJECT_ID = PROJECT_ID;
  authEnv();
  app = initializeGuardedAdminApp({
    projectId: PROJECT_ID,
    name: RUN_ID,
    confirmationFlag: WRITE_CONFIRMATION,
    args: [...process.argv, WRITE_CONFIRMATION],
    allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
    useSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
  });
  globalThis.__nexusTeamMembersApp = app;
  db = getFirestore(app);
  authMock.getUserByEmail.mockRejectedValue(Object.assign(new Error('not found'), { code: 'auth/user-not-found' }));
  coverageRef = db.collection('identityEmailKeyCoverage').doc('legacyProfiles');
  const coverage = await coverageRef.get();
  const coverageData = coverage.data() || {};
  if (coverage.exists && (coverageData.schemaVersion !== 1 || coverageData.status !== 'complete' ||
      coverageData.hmacKeyVersion !== KEY_CONFIG.keyVersion ||
      coverageData.legacyProfileCount !== coverageData.indexedLegacyProfileCount ||
      typeof coverageData.completedAt?.toDate !== 'function')) {
    throw new Error('Emulator sem marcador sintético de cobertura completa; não será criado automaticamente por este teste.');
  }
  if (!coverage.exists) {
    await coverageRef.create({
      schemaVersion: 1,
      status: 'complete',
      attestationVersion: 1,
      hmacKeyVersion: KEY_CONFIG.keyVersion,
      legacyProfileCount: 0,
      indexedLegacyProfileCount: 0,
      collisionCount: 0, unresolvedCount: 0, writersBlocked: true,
      inventoryReconciled: true, inventoryDigest: 'a'.repeat(64), runId: 'team-emulator-test-run-0001',
      completedAt: Timestamp.now(),
      testRunId: RUN_ID,
    });
    ownsCoverage = true;
  }
});

afterAll(async () => {
  try {
    if (db && (owned.size || testEmails.size)) {
      const profilesByEmail = await Promise.all([...testEmails].map((email) =>
        db.collection('usuarios').where('emailNormalizado', '==', email).get()));
      const ownerIds = [...ownerUids];
      const [audits, companies] = await Promise.all([
        ownerIds.length ? db.collection('audit_logs').where('autorUid', 'in', ownerIds).get() : { docs: [] },
        ownerIds.length ? db.collection('empresas').where('ownerId', 'in', ownerIds).get() : { docs: [] },
      ]);
      const refs = new Map();
      for (const path of owned) {
        const [collection, id] = path.split('/');
        refs.set(path, db.collection(collection).doc(id));
      }
      profilesByEmail.flatMap((result) => result.docs).forEach((doc) => refs.set(doc.ref.path, doc.ref));
      audits.docs.forEach((doc) => refs.set(doc.ref.path, doc.ref));
      companies.docs.forEach((doc) => refs.set(doc.ref.path, doc.ref));
      for (const email of testEmails) {
        const keyRef = identityEmailKeyReference(db, email, KEY_CONFIG);
        refs.set(keyRef.path, keyRef);
      }
      const batch = db.batch();
      for (const ref of refs.values()) batch.delete(ref);
      await batch.commit();
    }
  } finally {
    if (ownsCoverage && coverageRef) await coverageRef.delete();
    if (app) await deleteApp(app);
    delete globalThis.__nexusTeamMembersApp;
    if (originalProject === undefined) delete process.env.FIREBASE_PROJECT_ID;
    else process.env.FIREBASE_PROJECT_ID = originalProject;
    if (originalSecret === undefined) delete process.env.NEXUS_IDENTITY_HMAC_SECRET;
    else process.env.NEXUS_IDENTITY_HMAC_SECRET = originalSecret;
    if (originalVersion === undefined) delete process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION;
    else process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION = originalVersion;
  }
});

describe('api/equipe-membros com Firestore Emulator', () => {
  it('bloqueia alterações de perfil enquanto o backfill mantém os escritores bloqueados', async () => {
    const adminUid = `team-barrier-admin-${RUN_ID}`;
    const memberUid = `team-barrier-member-${RUN_ID}`;
    const tenant = `team-barrier-tenant-${RUN_ID}`;
    ownerUids.add(adminUid);
    await writeAdmin(adminUid, tenant);
    await db.collection('usuarios').doc(memberUid).set({
      uid: memberUid, email: `barrier-${RUN_ID}@example.test`, empresaId: tenant,
      role: 'vendedor', ativo: true, superAdmin: false, tipoIdentidade: 'auth',
    });
    owned.add(`usuarios/${memberUid}`);
    const completeCoverage = (await coverageRef.get()).data();
    await coverageRef.update({ status: 'in_progress', inventoryReconciled: false });
    try {
      const response = await invoke(adminUid, { action: 'updateMember', memberId: memberUid, role: 'admin' });
      expect(response.statusCode).toBe(503);
      expect((await db.collection('usuarios').doc(memberUid).get()).data()?.role).toBe('vendedor');
      expect((await db.collection('audit_logs').where('entidadeId', '==', memberUid).get()).size).toBe(0);
    } finally {
      await coverageRef.set(completeCoverage);
    }
  });

  it('bloqueia endpoint de equipe enquanto existe lock administrativo compartilhado', async () => {
    const adminUid = `team-lock-admin-${RUN_ID}`;
    const memberUid = `team-lock-member-${RUN_ID}`;
    const tenant = `team-lock-tenant-${RUN_ID}`;
    ownerUids.add(adminUid);
    await writeAdmin(adminUid, tenant);
    const memberRef = db.collection('usuarios').doc(memberUid);
    await memberRef.set({
      uid: memberUid, email: `team-lock-${RUN_ID}@example.test`, empresaId: tenant,
      role: 'vendedor', ativo: true, superAdmin: false, tipoIdentidade: 'auth',
    });
    owned.add(memberRef.path);
    const completeCoverage = (await coverageRef.get()).data();
    await coverageRef.update({ maintenanceLock: {
      ownerId: 'synthetic-admin-maintenance', runId: `33333333-3333-4333-8333-${RUN_ID.slice(-12)}`,
      operation: 'seed', lockedAt: new Date(), leaseExpiresAt: new Date(Date.now() + 60_000),
    } });
    try {
      const response = await invoke(adminUid, { action: 'updateMember', memberId: memberUid, role: 'admin' });
      expect(response.statusCode).toBe(503);
      expect((await memberRef.get()).data()?.role).toBe('vendedor');
    } finally {
      await coverageRef.set(completeCoverage);
    }
  });

  it('aprova desbloqueio atomicamente e repete a resposta sem auditoria duplicada', async () => {
    const adminUid = `team-unlock-admin-${RUN_ID}`;
    const memberUid = `team-unlock-member-${RUN_ID}`;
    const tenant = `team-unlock-tenant-${RUN_ID}`;
    const requestId = `team-unlock-request-${RUN_ID}`;
    ownerUids.add(adminUid);
    await writeAdmin(adminUid, tenant);
    await db.collection('usuarios').doc(memberUid).set({
      uid: memberUid,
      nome: 'Membro sintético',
      email: `unlock-${RUN_ID}@example.test`,
      empresaId: tenant,
      role: 'vendedor',
      ativo: false,
      superAdmin: false,
      tipoIdentidade: 'auth',
    });
    await db.collection('solicitacoesDesbloqueio').doc(requestId).set({
      usuarioId: memberUid,
      empresaId: tenant,
      nome: 'Membro sintético',
      status: 'pendente',
    });
    owned.add(`usuarios/${memberUid}`);
    owned.add(`solicitacoesDesbloqueio/${requestId}`);

    const approved = await invoke(adminUid, { action: 'approveUnlock', solicitacaoId: requestId });
    const repeated = await invoke(adminUid, { action: 'approveUnlock', solicitacaoId: requestId });

    expect(approved.statusCode).toBe(200);
    expect(approved.body).toMatchObject({ sucesso: true, repetido: false });
    expect(repeated.statusCode).toBe(200);
    expect(repeated.body).toMatchObject({ sucesso: true, repetido: true });
    expect((await db.collection('usuarios').doc(memberUid).get()).data()).toMatchObject({
      ativo: true, statusEquipe: 'ativo',
    });
    expect((await db.collection('solicitacoesDesbloqueio').doc(requestId).get()).data()?.status).toBe('aprovada');
    const audits = await db.collection('audit_logs').where('autorUid', '==', adminUid).get();
    expect(audits.size).toBe(1);
  });

  it('serializa a criação de placeholders concorrentes entre tenants diferentes', async () => {
    const email = `placeholder-${RUN_ID}@example.test`;
    const adminA = `team-admin-a-${RUN_ID}`;
    const adminB = `team-admin-b-${RUN_ID}`;
    const tenantA = `team-tenant-a-${RUN_ID}`;
    const tenantB = `team-tenant-b-${RUN_ID}`;
    ownerUids.add(adminA);
    ownerUids.add(adminB);
    testEmails.add(email);
    owned.add(identityEmailKeyReference(db, email, KEY_CONFIG).path);
    await writeAdmin(adminA, tenantA);
    await writeAdmin(adminB, tenantB);

    const [first, second] = await Promise.all([
      invoke(adminA, { action: 'createPlaceholder', nome: 'Pessoa Sintética', email, role: 'vendedor' }),
      invoke(adminB, { action: 'createPlaceholder', nome: 'Pessoa Sintética', email: ` ${email.toUpperCase()} `, role: 'leitor' }),
    ]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([201, 409]);

    const [profiles, keys] = await Promise.all([
      db.collection('usuarios').where('emailNormalizado', '==', email).get(),
      db.collection('identityEmailKeys').where('emailNormalizado', '==', email).get(),
    ]);
    expect(profiles.size).toBe(1);
    expect(keys.size).toBe(1);
    expect(profiles.docs[0].data()).toMatchObject({ tipoIdentidade: 'placeholder', ativo: false, superAdmin: false });
    owned.add(profiles.docs[0].ref.path);
    owned.add(keys.docs[0].ref.path);

    const audit = await db.collection('audit_logs').where('entidadeId', '==', profiles.docs[0].id).get();
    expect(audit.size).toBe(1);
    audit.docs.forEach((doc) => owned.add(doc.ref.path));
  }, 30_000);

  it('serializa reserva de placeholder contra provisionamento público do mesmo e-mail', async () => {
    const email = `placeholder-provision-${RUN_ID}@example.test`;
    const adminUid = `team-admin-provision-${RUN_ID}`;
    const authUid = `team-auth-provision-${RUN_ID}`;
    const tenant = `team-tenant-provision-${RUN_ID}`;
    ownerUids.add(adminUid);
    ownerUids.add(authUid);
    testEmails.add(email);
    await writeAdmin(adminUid, tenant);

    const [placeholder, provision] = await Promise.all([
      invoke(adminUid, { action: 'createPlaceholder', nome: 'Pessoa', email, role: 'vendedor' }),
      invokeProvisioning(authUid, email),
    ]);
    expect([placeholder.statusCode, provision.statusCode].sort()).toEqual([201, 409]);
    const [profiles, keys, companies] = await Promise.all([
      db.collection('usuarios').where('emailNormalizado', '==', email).get(),
      db.collection('identityEmailKeys').where('emailNormalizado', '==', email).get(),
      db.collection('empresas').where('ownerId', '==', authUid).get(),
    ]);
    expect(profiles.size).toBe(1);
    expect(keys.size).toBe(1);
    expect(companies.size).toBe(provision.statusCode === 201 ? 1 : 0);
  }, 30_000);

  it('serializa reserva de placeholder contra aceite de convite do mesmo e-mail', async () => {
    const email = `placeholder-invite-${RUN_ID}@example.test`;
    const adminUid = `team-admin-invite-${RUN_ID}`;
    const authUid = `team-auth-invite-${RUN_ID}`;
    const tenant = `team-tenant-invite-${RUN_ID}`;
    const inviteId = `team-invite-${RUN_ID}`;
    const inviteToken = `synthetic-invite-${RUN_ID}`;
    ownerUids.add(adminUid);
    ownerUids.add(authUid);
    testEmails.add(email);
    await writeAdmin(adminUid, `team-admin-tenant-invite-${RUN_ID}`);

    const [placeholder, invite] = await Promise.all([
      invoke(adminUid, { action: 'createPlaceholder', nome: 'Pessoa', email, role: 'vendedor' }),
      invokeInvite(authUid, email, tenant, inviteId, inviteToken),
    ]);
    const [profiles, keys] = await Promise.all([
      db.collection('usuarios').where('emailNormalizado', '==', email).get(),
      db.collection('identityEmailKeys').where('emailNormalizado', '==', email).get(),
    ]);
    expect(profiles.size).toBe(1);
    expect(keys.size).toBe(1);
    if (placeholder.statusCode === 201) {
      expect(invite.statusCode).toBe(409);
      expect((await db.collection('convites').doc(inviteId).get()).data()?.status).toBe('pendente');
    } else {
      expect(placeholder.statusCode).toBe(409);
      expect(invite.statusCode).toBe(200);
      expect((await db.collection('convites').doc(inviteId).get()).data()?.status).toBe('aceito');
    }
  });
});
