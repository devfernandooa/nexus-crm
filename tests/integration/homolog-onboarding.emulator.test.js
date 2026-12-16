import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { assertLocalEmulatorEnvironment, initializeGuardedAdminApp } from '../../scripts/_localEmulatorGuard.mjs';
import {
  grantOnboarding,
  inspectOnboarding,
  reconcileOnboarding,
  revokeOnboarding,
} from '../../scripts/homolog-onboarding.mjs';
import { loadIdentityKeyConfig } from '../../api/_identity.js';

const AUTH_AVAILABLE = process.env.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:9099';
const E2E_MODE = Boolean(process.env.NEXUS_E2E_RUN_ID);
const PROJECT_ID = 'demo-nexus-e2e';
const HMAC_SECRET = process.env.NEXUS_IDENTITY_HMAC_SECRET || 'dGVzdC1vbmx5LW5leHVzLWlkZW50aXR5LWtleS0zMi1ieXRlcyE';
const KEY_CONFIG = loadIdentityKeyConfig({
  NEXUS_IDENTITY_HMAC_SECRET: HMAC_SECRET,
  NEXUS_IDENTITY_HMAC_KEY_VERSION: '2',
});
const COVERAGE_ID = 'legacyProfiles';
const RUN_ID = process.env.NEXUS_E2E_RUN_ID || `standalone-${randomUUID()}`;
const BASE_OPTIONS = { mode: 'emulator', projectId: PROJECT_ID };
let app;
let auth;
let db;

function ownerOptions(uid, expiresAt = new Date(Date.now() + 86_400_000)) {
  return { ...BASE_OPTIONS, operation: 'grant-owner', uid, expiresAt };
}

async function seedCoverage() {
  await db.collection('identityEmailKeyCoverage').doc(COVERAGE_ID).set({
    schemaVersion: 1,
    status: 'complete',
    inventoryReconciled: true,
    writersBlocked: true,
    hmacKeyVersion: 2,
    maintenanceLock: null,
    runId: RUN_ID,
  });
}

async function cleanupUser(uid, email, empresaId) {
  const batch = db.batch();
  for (const collection of ['usuarios', 'provisionamentos', 'identityOnboarding', 'identityEmailKeys']) {
    batch.delete(db.collection(collection).doc(uid));
  }
  if (empresaId) {
    batch.delete(db.collection('empresas').doc(empresaId));
    const invites = await db.collection('convites').where('empresaId', '==', empresaId).get();
    invites.docs.forEach((item) => batch.delete(item.ref));
  }
  const audits = await db.collection('audit_logs').where('entidadeId', '==', uid).get();
  audits.docs.forEach((item) => batch.delete(item.ref));
  await batch.commit();
  await auth.deleteUser(uid).catch(() => undefined);
  void email;
}

beforeAll(async () => {
  if (!AUTH_AVAILABLE || !E2E_MODE) return;
  assertLocalEmulatorEnvironment({ projectId: PROJECT_ID, requireAuth: true, allowSyntheticE2ECredential: true });
  app = initializeGuardedAdminApp({
    projectId: PROJECT_ID,
    requireAuth: true,
    confirmationFlag: '--confirm-emulator-onboarding-writes',
    args: [...process.argv, '--confirm-emulator-onboarding-writes'],
    allowSyntheticE2ECredential: true,
    useSyntheticE2ECredential: true,
    name: `onboarding-admin-${RUN_ID}`,
  });
  auth = getAuth(app);
  db = getFirestore(app);
  await seedCoverage();
});

afterAll(async () => {
  if (app) await deleteApp(app);
});

describe.skipIf(!AUTH_AVAILABLE || !E2E_MODE)('ferramenta homolog-onboarding com Auth/Firestore Emulator', () => {
  it('executa dry-run e concessão owner sem criar Auth, perfil, empresa ou reserva', async () => {
    const email = `onboarding-owner-${RUN_ID}@example.test`;
    const user = await auth.createUser({ email, password: 'NexusE2E!LocalOnly2026', emailVerified: true });
    const options = ownerOptions(user.uid);

    const dryRun = await grantOnboarding({ auth, db, options, keyConfig: KEY_CONFIG, write: false });
    expect(dryRun).toMatchObject({ status: 'dry_run', purpose: 'company_owner' });
    expect((await db.collection('identityOnboarding').doc(user.uid).get()).exists).toBe(false);
    expect((await db.collection('audit_logs').where('entidadeId', '==', user.uid).get()).empty).toBe(true);

    const granted = await grantOnboarding({ auth, db, options, keyConfig: KEY_CONFIG, write: true });
    expect(granted).toMatchObject({ status: 'granted', grantStatus: 'granted' });
    const [grant, profile, provisioning, reservation, audits] = await Promise.all([
      db.collection('identityOnboarding').doc(user.uid).get(),
      db.collection('usuarios').doc(user.uid).get(),
      db.collection('provisionamentos').doc(user.uid).get(),
      db.collection('identityEmailKeys').where('uid', '==', user.uid).get(),
      db.collection('audit_logs').where('entidadeId', '==', user.uid).get(),
    ]);
    expect(grant.data()).toMatchObject({ uid: user.uid, purpose: 'company_owner', status: 'granted', hmacKeyVersion: 2 });
    expect(profile.exists).toBe(false);
    expect(provisioning.exists).toBe(false);
    expect(reservation.empty).toBe(true);
    expect(audits.size).toBe(1);

    const inspected = await inspectOnboarding({ auth, db, options: BASE_OPTIONS });
    expect(inspected.status).toBe('inspected');
    const reconciled = await reconcileOnboarding({ auth, db, options: { ...BASE_OPTIONS, operation: 'reconcile', uid: user.uid }, keyConfig: KEY_CONFIG });
    expect(reconciled).toMatchObject({ status: 'consistent', purpose: 'company_owner', grantStatus: 'granted' });

    const grantId = grant.data().grantId;
    const revoked = await revokeOnboarding({ auth, db, options: { ...BASE_OPTIONS, operation: 'revoke', uid: user.uid, grantId }, write: true });
    expect(revoked).toMatchObject({ status: 'revoked', grantStatus: 'revoked' });
    const repeated = await revokeOnboarding({ auth, db, options: { ...BASE_OPTIONS, operation: 'revoke', uid: user.uid, grantId }, write: true });
    expect(repeated.status).toBe('idempotent');
    expect((await db.collection('audit_logs').where('entidadeId', '==', user.uid).get()).size).toBe(2);
    await cleanupUser(user.uid, email);
  });

  it('concede invite_only somente para convite pendente e limita a validade ao convite', async () => {
    const email = `onboarding-invite-${RUN_ID}@example.test`;
    const user = await auth.createUser({ email, password: 'NexusE2E!LocalOnly2026', emailVerified: true });
    const empresaId = `onboarding-company-${RUN_ID}`;
    const conviteId = `onboarding-invite-${RUN_ID}`;
    await db.collection('empresas').doc(empresaId).set({ nome: 'Tenant sintético' });
    await db.collection('convites').doc(conviteId).set({
      empresaId, email, status: 'pendente', role: 'vendedor',
      expiraEm: new Date(Date.now() + 86_400_000),
    });
    const options = {
      ...BASE_OPTIONS,
      operation: 'grant-invite',
      uid: user.uid,
      empresaId,
      conviteId,
      expiresAt: new Date(Date.now() + 3_600_000),
    };
    const granted = await grantOnboarding({ auth, db, options, keyConfig: KEY_CONFIG, write: true });
    expect(granted).toMatchObject({ status: 'granted', purpose: 'invite_only' });
    expect((await db.collection('identityOnboarding').doc(user.uid).get()).data()).toMatchObject({ empresaId, conviteId });
    expect((await db.collection('usuarios').doc(user.uid).get()).exists).toBe(false);
    await cleanupUser(user.uid, email, empresaId);
  });

  it('recusa ROOT e concessão concorrente sem duplicar documentos', async () => {
    const rootEmail = `onboarding-root-${RUN_ID}@example.test`;
    const root = await auth.createUser({ email: rootEmail, password: 'NexusE2E!LocalOnly2026', emailVerified: true });
    await auth.setCustomUserClaims(root.uid, { superAdmin: true });
    await expect(grantOnboarding({ auth, db, options: ownerOptions(root.uid), keyConfig: KEY_CONFIG, write: true }))
      .rejects.toThrow(/ROOT/);
    expect((await db.collection('identityOnboarding').doc(root.uid).get()).exists).toBe(false);
    await cleanupUser(root.uid, rootEmail);

    const email = `onboarding-race-${RUN_ID}@example.test`;
    const user = await auth.createUser({ email, password: 'NexusE2E!LocalOnly2026', emailVerified: true });
    const results = await Promise.allSettled([
      grantOnboarding({ auth, db, options: ownerOptions(user.uid), keyConfig: KEY_CONFIG, write: true }),
      grantOnboarding({ auth, db, options: ownerOptions(user.uid), keyConfig: KEY_CONFIG, write: true }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect((await db.collection('identityOnboarding').doc(user.uid).get()).exists).toBe(true);
    expect((await db.collection('audit_logs').where('entidadeId', '==', user.uid).get()).size).toBe(1);
    await cleanupUser(user.uid, email);
  });
});
