import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import process from 'node:process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { deriveIdentityKey, recoverAbandonedIdentityMaintenanceLock, reserveIdentityInTransaction } from '../../api/_identity.js';
import { initializeGuardedAdminApp, LOCAL_FIREBASE_PROJECT_ID } from '../../scripts/_localEmulatorGuard.mjs';

const enabled = process.env.NEXUS_IDENTITY_BACKFILL_TEST === '1';
const E2E_CREDENTIAL_MODE = Boolean(process.env.NEXUS_E2E_RUN_ID);
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const RUN_ID = randomUUID();
const TENANT = `identity-backfill-${RUN_ID}`;
const EMAIL = `Backfill-${RUN_ID}@example.test`;
const KEY = {
  secret: createHash('sha256').update(`synthetic-backfill:${RUN_ID}`).digest('base64url'),
  keyVersion: 17,
};
const SECRET = KEY.secret;
const RUN_FLAG = '--confirm-emulator-integration-writes';

let app;
let db;
let auth;
let user;
let root;
let tenantBAdmin;
let profileRef;
let coverageRef;
let createdIds = [];
let backfillRunId;
const ownedBackfillRunIds = new Set();

function execBackfill(args = []) {
  const env = {
    ...process.env,
    GCLOUD_PROJECT: LOCAL_FIREBASE_PROJECT_ID,
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    NEXUS_IDENTITY_HMAC_SECRET: SECRET,
    NEXUS_IDENTITY_HMAC_KEY_VERSION: String(KEY.keyVersion),
  };
  const output = execFileSync(process.execPath, ['scripts/identity-inventory-backfill.mjs', ...args], {
    cwd: PROJECT_ROOT, env, encoding: 'utf8', timeout: 30_000,
  });
  backfillRunId = JSON.parse(output).runId;
  ownedBackfillRunIds.add(backfillRunId);
  return output;
}

if (enabled) describe('inventário e backfill de identidade no Emulator', () => {
  beforeAll(async () => {
    app = initializeGuardedAdminApp({
      projectId: LOCAL_FIREBASE_PROJECT_ID,
      requireAuth: true,
      allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
      useSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
      confirmationFlag: RUN_FLAG,
      args: [RUN_FLAG],
      name: `identity-backfill-test-${RUN_ID}`,
    });
    db = getFirestore(app);
    auth = getAuth(app);
    coverageRef = db.collection('identityEmailKeyCoverage').doc('legacyProfiles');
    if ((await coverageRef.get()).exists) throw new Error('Teste requer Emulator isolado sem marcador de identidade preexistente.');
    user = await auth.createUser({ email: EMAIL.toLowerCase(), password: 'Synthetic-only-123!' });
    root = await auth.createUser({ email: `root-${RUN_ID}@example.test`, password: 'Synthetic-only-123!' });
    createdIds = [user.uid, root.uid];
    await auth.setCustomUserClaims(root.uid, { superAdmin: true });
    await db.collection('empresas').doc(TENANT).set({ nome: 'Synthetic backfill tenant', ownerId: user.uid });
    await db.collection('usuarios').doc(user.uid).set({
      uid: user.uid, tipoIdentidade: 'auth', email: EMAIL, role: 'admin', ativo: true,
      superAdmin: false, empresaId: TENANT,
    });
    await db.collection('usuarios').doc(root.uid).set({
      uid: root.uid, tipoIdentidade: 'root', email: root.email, role: 'superadmin',
      ativo: true, superAdmin: true,
    });
    profileRef = db.collection('usuarios').doc(user.uid);
  }, 30_000);

  afterAll(async () => {
    if (db) {
      const refs = [profileRef, root && db.collection('usuarios').doc(root.uid), tenantBAdmin && db.collection('usuarios').doc(tenantBAdmin.uid), db.collection('usuarios').doc(`placeholder-a-${RUN_ID}`), db.collection('usuarios').doc(`placeholder-b-${RUN_ID}`), db.collection('empresas').doc(TENANT), db.collection('empresas').doc(`${TENANT}-b`), db.collection('empresas').doc(`${TENANT}-writer`), db.collection('empresas').doc(`orphan-company-${RUN_ID}`)];
      const keys = [EMAIL, root?.email, tenantBAdmin?.email, `member-${RUN_ID}@example.test`, `blocked-${RUN_ID}@example.test`].filter(Boolean).map((email) => db.collection('identityEmailKeys').doc(deriveIdentityKey(email, KEY)));
      const batch = db.batch();
      [...refs.filter(Boolean), ...keys].forEach((ref) => batch.delete(ref));
      await batch.commit();
      const current = await coverageRef.get();
      if (ownedBackfillRunIds.has(current.data()?.runId)) await coverageRef.delete();
    }
    for (const uid of createdIds) await auth?.deleteUser(uid).catch(() => {});
    if (app) await deleteApp(app);
  });

  it('dry-run não grava; backfill cria reservas, bloqueia colisões e é idempotente', async () => {
    tenantBAdmin = await auth.createUser({ email: `tenant-b-admin-${RUN_ID}@example.test`, password: 'Synthetic-only-123!' });
    createdIds.push(tenantBAdmin.uid);
    await db.collection('empresas').doc(`${TENANT}-b`).set({ nome: 'Synthetic second tenant', ownerId: tenantBAdmin.uid });
    await db.collection('usuarios').doc(tenantBAdmin.uid).set({
      uid: tenantBAdmin.uid, tipoIdentidade: 'auth', email: tenantBAdmin.email,
      role: 'admin', ativo: true, superAdmin: false, empresaId: `${TENANT}-b`,
    });
    const collisionEmail = `member-${RUN_ID}@example.test`;
    for (const [suffix, tenantId] of [['a', TENANT], ['b', `${TENANT}-b`]]) {
      const ref = db.collection('usuarios').doc(`placeholder-${suffix}-${RUN_ID}`);
      await ref.set({
        tipoIdentidade: 'placeholder', email: collisionEmail, empresaId: tenantId,
        role: 'vendedor', ativo: false, superAdmin: false, statusEquipe: 'ativo',
      });
    }
    const coverageBefore = await coverageRef.get();
    expect(coverageBefore.exists).toBe(false);
    const dryRun = execBackfill();
    expect(dryRun).toContain('"writes": false');
    expect(dryRun).not.toContain(EMAIL);
    expect((await coverageRef.get()).exists).toBe(false);
    expect((await profileRef.get()).data()).not.toHaveProperty('emailNormalizado');
    const collisionKey = db.collection('identityEmailKeys').doc(deriveIdentityKey(collisionEmail, KEY));
    expect((await collisionKey.get()).exists).toBe(false);

    execBackfill(['--apply', '--confirm-emulator-write']);
    const normalizedProfile = (await profileRef.get()).data();
    expect(normalizedProfile.emailNormalizado).toBe(EMAIL.toLowerCase());
    const identityRef = db.collection('identityEmailKeys').doc(deriveIdentityKey(EMAIL, KEY));
    expect((await identityRef.get()).data()).toMatchObject({ state: 'auth', uid: user.uid, empresaId: TENANT });
    expect((await collisionKey.get()).data()).toMatchObject({ state: 'conflict', collisionCount: 2 });
    const complete = (await coverageRef.get()).data();
    expect(complete).toMatchObject({ status: 'complete', attestationVersion: 1, writersBlocked: true, inventoryReconciled: true, unresolvedCount: 0 });
    expect(complete.inventoryDigest).toMatch(/^[a-f0-9]{64}$/u);
    expect(complete.collisionCount).toBe(1);

    const abandonedOwner = `identity-backfill-test:${RUN_ID}`;
    await coverageRef.update({
      status: 'in_progress', writersBlocked: true, inventoryReconciled: false,
      maintenanceLock: {
        ownerId: abandonedOwner, runId: complete.runId, operation: 'identity_backfill',
        lockedAt: new Date(), leaseExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    const blockedUid = `blocked-writer-${RUN_ID}`;
    const blockedEmail = `blocked-${RUN_ID}@example.test`;
    await expect(db.runTransaction((tx) => reserveIdentityInTransaction(tx, db, {
      email: blockedEmail,
      keyConfig: KEY,
      candidate: { uid: blockedUid, empresaId: `${TENANT}-writer`, isRoot: false },
      profile: {
        uid: blockedUid, tipoIdentidade: 'auth', email: blockedEmail,
        emailNormalizado: blockedEmail, empresaId: `${TENANT}-writer`, role: 'vendedor',
        ativo: true, superAdmin: false,
      },
    }))).rejects.toMatchObject({ code: 'coverage_unproven' });
    expect((await db.collection('usuarios').doc(blockedUid).get()).exists).toBe(false);
    await recoverAbandonedIdentityMaintenanceLock(db, {
      ownerId: abandonedOwner, runId: complete.runId, confirmation: true,
    });
    execBackfill(['--apply', '--confirm-emulator-write', `--resume=${complete.runId}`]);

    const reservationBefore = (await identityRef.get()).data();
    execBackfill(['--apply', '--confirm-emulator-write']);
    expect((await identityRef.get()).data()).toMatchObject({ state: reservationBefore.state, uid: reservationBefore.uid, empresaId: reservationBefore.empresaId });
    expect((await coverageRef.get()).data().status).toBe('complete');

    const invalidRoot = await auth.createUser({ email: `invalid-root-${RUN_ID}@example.test`, password: 'Synthetic-only-123!' });
    createdIds.push(invalidRoot.uid);
    await auth.setCustomUserClaims(invalidRoot.uid, { superAdmin: true });
    await db.collection('usuarios').doc(invalidRoot.uid).set({
      uid: invalidRoot.uid, tipoIdentidade: 'root', email: invalidRoot.email,
      role: 'superadmin', ativo: false, superAdmin: true,
    });
    expect(() => execBackfill(['--apply', '--confirm-emulator-write'])).toThrow();
    const blockedCoverage = (await coverageRef.get()).data();
    ownedBackfillRunIds.add(blockedCoverage.runId);
    expect(blockedCoverage).toMatchObject({ status: 'blocked', writersBlocked: true, inventoryReconciled: false });
    expect(blockedCoverage.runId).toBeTruthy();
    await db.collection('usuarios').doc(invalidRoot.uid).delete();
    await auth.deleteUser(invalidRoot.uid);
    execBackfill(['--apply', '--confirm-emulator-write', `--resume=${blockedCoverage.runId}`]);
    expect((await coverageRef.get()).data()).toMatchObject({ status: 'complete', unresolvedCount: 0 });
  }, 90_000);

  it('mantém cobertura bloqueada para Auth sem perfil e permite retomada após reconciliação', async () => {
    const orphan = await auth.createUser({
      email: `orphan-auth-${RUN_ID}@example.test`, password: 'Synthetic-only-123!',
    });
    createdIds.push(orphan.uid);

    expect(() => execBackfill(['--apply', '--confirm-emulator-write'])).toThrow();
    const blocked = (await coverageRef.get()).data();
    ownedBackfillRunIds.add(blocked.runId);
    expect(blocked).toMatchObject({ status: 'blocked', writersBlocked: true, inventoryReconciled: false });
    expect(blocked.unresolvedCount).toBeGreaterThan(0);
    expect((await db.collection('usuarios').doc(orphan.uid).get()).exists).toBe(false);

    await auth.deleteUser(orphan.uid);
    execBackfill(['--apply', '--confirm-emulator-write', `--resume=${blocked.runId}`]);
    expect((await coverageRef.get()).data()).toMatchObject({ status: 'complete', unresolvedCount: 0 });
  }, 60_000);

  it('não atesta empresas sem administrador Auth ativo', async () => {
    const orphanTenant = `orphan-company-${RUN_ID}`;
    await db.collection('empresas').doc(orphanTenant).set({
      nome: 'Synthetic company without an active administrator', ownerId: 'missing-admin-uid',
    });

    expect(() => execBackfill(['--apply', '--confirm-emulator-write'])).toThrow();
    const blocked = (await coverageRef.get()).data();
    ownedBackfillRunIds.add(blocked.runId);
    expect(blocked).toMatchObject({ status: 'blocked', writersBlocked: true, inventoryReconciled: false });
    expect(blocked.unresolvedCount).toBeGreaterThan(0);

    await db.collection('empresas').doc(orphanTenant).delete();
    execBackfill(['--apply', '--confirm-emulator-write', `--resume=${blocked.runId}`]);
    expect((await coverageRef.get()).data()).toMatchObject({ status: 'complete', unresolvedCount: 0 });
  }, 60_000);
});
else describe('inventário e backfill de identidade no Emulator', () => {
  it.skip('exige habilitação explícita para executar o cenário mutável isolado', () => {});
});
