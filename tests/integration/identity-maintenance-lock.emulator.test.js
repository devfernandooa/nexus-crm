import { randomBytes, randomUUID } from 'node:crypto';
import process from 'node:process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  acquireIdentityMaintenanceLock,
  assertIdentityCoverageInTransaction,
  assertIdentityMaintenanceOwnerInTransaction,
  beginIdentityBackfill,
  identityEmailKeyReference,
  loadIdentityKeyConfig,
  recoverAbandonedIdentityMaintenanceLock,
  releaseIdentityMaintenanceLock,
  reserveIdentityInTransaction,
} from '../../api/_identity.js';
import { initializeGuardedAdminApp, LOCAL_FIREBASE_PROJECT_ID } from '../../scripts/_localEmulatorGuard.mjs';

const RUN_ID = randomUUID();
const CONFIRMATION = '--confirm-emulator-integration-writes';
const E2E_CREDENTIAL_MODE = Boolean(process.env.NEXUS_E2E_RUN_ID);
const originalEnv = {
  project: process.env.FIREBASE_PROJECT_ID,
  secret: process.env.NEXUS_IDENTITY_HMAC_SECRET,
  version: process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION,
};
let app;
let db;
let auth;
let keyConfig;
let coverageRef;
let previousCoverage;
let coverageExisted = false;
let coverageSnapshotCaptured = false;
const createdAuthUids = [];
const createdProfileRefs = [];
const createdIdentityRefs = [];

function completeCoverage() {
  return {
    schemaVersion: 1, status: 'complete', attestationVersion: 1,
    hmacKeyVersion: keyConfig.keyVersion, legacyProfileCount: 0,
    indexedLegacyProfileCount: 0, collisionCount: 0, unresolvedCount: 0,
    writersBlocked: true, inventoryReconciled: true, inventoryDigest: 'a'.repeat(64),
    runId: `lock-test-${RUN_ID}`, completedAt: Timestamp.now(), testRunId: RUN_ID,
  };
}

async function resumeBackfillAndReconcile(runId) {
  const owner = await beginIdentityBackfill(db, {
    runId,
    executionId: randomUUID(),
    keyVersion: keyConfig.keyVersion,
    resume: true,
  });
  await db.runTransaction(async (transaction) => {
    const snapshot = await assertIdentityMaintenanceOwnerInTransaction(transaction, db, owner);
    transaction.set(coverageRef, {
      ...completeCoverage(),
      runId,
      maintenanceLock: null,
      lastMaintenance: snapshot.data()?.lastMaintenance || null,
      lastBackfill: { ...owner, status: 'complete', completedAt: Timestamp.now() },
    });
  });
}

beforeAll(async () => {
  process.env.FIREBASE_PROJECT_ID = LOCAL_FIREBASE_PROJECT_ID;
  process.env.NEXUS_IDENTITY_HMAC_SECRET = randomBytes(32).toString('base64url');
  process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION = '31';
  keyConfig = loadIdentityKeyConfig(process.env);
  app = initializeGuardedAdminApp({
    projectId: LOCAL_FIREBASE_PROJECT_ID,
    requireAuth: true,
    operation: 'write',
    confirmationFlag: CONFIRMATION,
    args: [...process.argv, CONFIRMATION],
    allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
    useSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
    name: `identity-maintenance-${RUN_ID}`,
  });
  db = getFirestore(app);
  auth = getAuth(app);
  coverageRef = db.collection('identityEmailKeyCoverage').doc('legacyProfiles');
  const existingCoverage = await coverageRef.get();
  coverageSnapshotCaptured = true;
  coverageExisted = existingCoverage.exists;
  previousCoverage = existingCoverage.data();
  await coverageRef.set(completeCoverage());
}, 30_000);

afterAll(async () => {
  if (db) {
    const batch = db.batch();
    [...createdProfileRefs, ...createdIdentityRefs].forEach((ref) => batch.delete(ref));
    await batch.commit().catch(() => {});
    if (coverageRef && coverageSnapshotCaptured) {
      if (coverageExisted) await coverageRef.set(previousCoverage);
      else await coverageRef.delete();
    }
  }
  for (const uid of createdAuthUids) await auth?.deleteUser(uid).catch(() => {});
  if (app) await deleteApp(app);
  if (originalEnv.project === undefined) delete process.env.FIREBASE_PROJECT_ID;
  else process.env.FIREBASE_PROJECT_ID = originalEnv.project;
  if (originalEnv.secret === undefined) delete process.env.NEXUS_IDENTITY_HMAC_SECRET;
  else process.env.NEXUS_IDENTITY_HMAC_SECRET = originalEnv.secret;
  if (originalEnv.version === undefined) delete process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION;
  else process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION = originalEnv.version;
});

describe('coordenação de manutenção de identidade no Emulator', () => {
  it('serializa owners concorrentes e bloqueia reservas e backfill durante o lock administrativo', async () => {
    const ownerA = { ownerId: 'synthetic-seed-a', runId: randomUUID(), operation: 'seed' };
    const ownerB = { ownerId: 'synthetic-seed-b', runId: randomUUID(), operation: 'seed' };
    const results = await Promise.allSettled([
      acquireIdentityMaintenanceLock(db, keyConfig, ownerA),
      acquireIdentityMaintenanceLock(db, keyConfig, ownerB),
    ]);
    const winner = results.find((result) => result.status === 'fulfilled')?.value;
    const loser = results.find((result) => result.status === 'rejected');
    expect(winner).toBeTruthy();
    expect(loser?.reason).toMatchObject({ code: 'maintenance_lock_conflict' });

    const uid = `lock-blocked-${RUN_ID}`;
    const email = `lock-blocked-${RUN_ID}@example.test`;
    const profile = {
      uid, tipoIdentidade: 'auth', email, emailNormalizado: email,
      empresaId: `tenant-${RUN_ID}`, role: 'vendedor', ativo: true, superAdmin: false,
    };
    await expect(db.runTransaction((tx) => reserveIdentityInTransaction(tx, db, {
      email, keyConfig, candidate: { uid, empresaId: profile.empresaId, isRoot: false }, profile,
    }))).rejects.toMatchObject({ code: 'maintenance_lock_active' });

    await expect(beginIdentityBackfill(db, {
      runId: randomUUID(), executionId: randomUUID(), keyVersion: keyConfig.keyVersion,
    })).rejects.toMatchObject({ code: 'maintenance_lock_conflict' });
    expect((await coverageRef.get()).data()).toMatchObject({ status: 'complete', maintenanceLock: { runId: winner.runId } });
    expect((await db.collection('usuarios').doc(uid).get()).exists).toBe(false);
  }, 40_000);

  it('não libera lock expirado, recusa owner incorreto e exige recuperação confirmada seguida de reconciliação', async () => {
    const owner = { ownerId: 'synthetic-auth-maintenance', runId: randomUUID(), operation: 'set_super_admin' };
    await coverageRef.update({ status: 'in_progress', inventoryReconciled: false });
    await expect(acquireIdentityMaintenanceLock(db, keyConfig, owner))
      .rejects.toMatchObject({ code: 'coverage_unproven' });
    await coverageRef.set(completeCoverage());
    await acquireIdentityMaintenanceLock(db, keyConfig, owner);
    await coverageRef.update({ 'maintenanceLock.leaseExpiresAt': new Date(Date.now() - 60_000) });

    await expect(db.runTransaction((tx) => assertIdentityCoverageInTransaction(tx, db, keyConfig)))
      .rejects.toMatchObject({ code: 'maintenance_lock_active' });
    await expect(releaseIdentityMaintenanceLock(db, { ...owner, ownerId: 'wrong-owner' }))
      .rejects.toMatchObject({ code: 'maintenance_lock_owner_mismatch' });
    await expect(recoverAbandonedIdentityMaintenanceLock(db, {
      ownerId: owner.ownerId, runId: owner.runId, confirmation: false,
    })).rejects.toMatchObject({ code: 'invalid_maintenance_request' });

    await recoverAbandonedIdentityMaintenanceLock(db, {
      ownerId: owner.ownerId, runId: owner.runId, confirmation: true,
    });
    expect((await coverageRef.get()).data()).toMatchObject({
      status: 'blocked', maintenanceLock: null,
      lastMaintenance: { status: 'recovery_authorized_reconciliation_required' },
    });
    await resumeBackfillAndReconcile(owner.runId);
    expect((await coverageRef.get()).data()).toMatchObject({ status: 'complete', runId: owner.runId });
  }, 60_000);

  it('preserva o lock diante de efeito parcial no Auth e libera uso normal somente após reconciliação', async () => {
    const email = `root-${RUN_ID}@example.test`;
    const user = await auth.createUser({ email, password: 'Synthetic-only-123!' });
    createdAuthUids.push(user.uid);
    const owner = { ownerId: 'synthetic-set-super-admin', runId: randomUUID(), operation: 'set_super_admin' };
    await acquireIdentityMaintenanceLock(db, keyConfig, owner);

    await auth.setCustomUserClaims(user.uid, { superAdmin: true });
    const profile = {
      uid: user.uid, tipoIdentidade: 'root', email, emailNormalizado: email,
      role: 'superadmin', ativo: true, superAdmin: true,
    };
    const profileRef = db.collection('usuarios').doc(user.uid);
    createdProfileRefs.push(profileRef);
    const identityRef = identityEmailKeyReference(db, email, keyConfig);
    createdIdentityRefs.push(identityRef);
    await db.runTransaction((tx) => reserveIdentityInTransaction(tx, db, {
      email, keyConfig, candidate: { uid: user.uid, isRoot: true }, profile, maintenanceOwner: owner,
    }));

    // Simulates a process failure after the Auth side effect; no automatic rollback or unlock occurs.
    expect((await auth.getUser(user.uid)).customClaims?.superAdmin).toBe(true);
    expect((await coverageRef.get()).data()).toMatchObject({ maintenanceLock: { ownerId: owner.ownerId, runId: owner.runId } });
    await expect(db.runTransaction((tx) => assertIdentityCoverageInTransaction(tx, db, keyConfig)))
      .rejects.toMatchObject({ code: 'maintenance_lock_active' });

    await recoverAbandonedIdentityMaintenanceLock(db, {
      ownerId: owner.ownerId, runId: owner.runId, confirmation: true,
    });
    await resumeBackfillAndReconcile(owner.runId);
    await expect(db.runTransaction((tx) => assertIdentityCoverageInTransaction(tx, db, keyConfig)))
      .resolves.toBeTruthy();

    const normalUid = `normal-${RUN_ID}`;
    const normalEmail = `normal-${RUN_ID}@example.test`;
    await auth.createUser({ uid: normalUid, email: normalEmail, password: 'Synthetic-only-123!' });
    createdAuthUids.push(normalUid);
    const normalTenant = `tenant-${RUN_ID}`;
    const normalProfile = {
      uid: normalUid, tipoIdentidade: 'auth', email: normalEmail, emailNormalizado: normalEmail,
      empresaId: normalTenant, role: 'admin', ativo: true, superAdmin: false,
    };
    const normalProfileRef = db.collection('usuarios').doc(normalUid);
    const normalIdentityRef = identityEmailKeyReference(db, normalEmail, keyConfig);
    const normalCompanyRef = db.collection('empresas').doc(normalTenant);
    createdProfileRefs.push(normalProfileRef);
    createdIdentityRefs.push(normalIdentityRef);
    createdProfileRefs.push(normalCompanyRef);
    await db.runTransaction(async (tx) => {
      await tx.get(normalCompanyRef);
      await reserveIdentityInTransaction(tx, db, {
        email: normalEmail,
        keyConfig,
        candidate: { uid: normalUid, empresaId: normalProfile.empresaId, isRoot: false },
        profile: normalProfile,
      });
      tx.create(normalCompanyRef, { nome: 'Synthetic normal-operation tenant', ownerId: normalUid });
    });
    expect((await normalProfileRef.get()).exists).toBe(true);
    expect((await normalIdentityRef.get()).exists).toBe(true);
  }, 60_000);
});
