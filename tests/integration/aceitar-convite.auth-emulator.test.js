import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import process from 'node:process';
import { deleteApp as deleteAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { deleteApp as deleteClientApp, initializeApp as initializeClientApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth as getClientAuth,
  reload,
  sendEmailVerification,
  signOut,
} from 'firebase/auth';
import { assertLocalEmulatorEnvironment, initializeGuardedAdminApp } from '../../scripts/_localEmulatorGuard.mjs';
import { deriveIdentityKey, loadIdentityKeyConfig } from '../../api/_identity.js';
import aceitarConviteHandler from '../../api/aceitar-convite.js';

const PROJECT_ID = process.env.NEXUS_E2E_RUN_ID ? 'demo-nexus-e2e' : 'nexus-crm-convites-emulator-test';
const E2E_CREDENTIAL_MODE = Boolean(process.env.NEXUS_E2E_RUN_ID);
const ORIGINAL_FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
const CONFIRMATION = '--confirm-emulator-integration-writes';
const IDENTITY_SECRET = 'dGVzdC1vbmx5LW5leHVzLWlkZW50aXR5LWtleS0zMi1ieXRlcyE';
const AUTH_EMULATOR_AVAILABLE = process.env.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:9099';
let adminApp;
let clientApp;
let db;
let adminAuth;
let clientAuth;

async function invoke(token, body) {
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  await aceitarConviteHandler({
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body,
  }, response);
  return response;
}

beforeAll(async () => {
  if (!AUTH_EMULATOR_AVAILABLE) return;
  assertLocalEmulatorEnvironment({
    projectId: PROJECT_ID,
    requireAuth: true,
    allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
  });
  process.env.FIREBASE_PROJECT_ID = PROJECT_ID;
  adminApp = initializeGuardedAdminApp({
    projectId: PROJECT_ID,
    requireAuth: true,
    confirmationFlag: CONFIRMATION,
    args: [...process.argv, CONFIRMATION],
    allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
    useSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
  });
  db = getFirestore(adminApp);
  adminAuth = getAdminAuth(adminApp);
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
    inventoryReconciled: true, inventoryDigest: 'a'.repeat(64), runId: 'auth-emulator-test-run-0001',
    completedAt: new Date(),
  });

  clientApp = initializeClientApp({
    apiKey: 'emulator-api-key',
    authDomain: 'localhost',
    projectId: PROJECT_ID,
    appId: 'emulator-invite-auth-test',
  }, `invite-auth-${randomUUID()}`);
  clientAuth = getClientAuth(clientApp);
  connectAuthEmulator(clientAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
});

afterAll(async () => {
  if (clientAuth) await signOut(clientAuth).catch(() => undefined);
  if (clientApp) await deleteClientApp(clientApp);
  if (db) await db.collection('identityEmailKeyCoverage').doc('legacyProfiles').delete();
  if (adminApp) await deleteAdminApp(adminApp);
  delete process.env.NEXUS_IDENTITY_HMAC_SECRET;
  delete process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION;
  if (ORIGINAL_FIREBASE_PROJECT_ID === undefined) delete process.env.FIREBASE_PROJECT_ID;
  else process.env.FIREBASE_PROJECT_ID = ORIGINAL_FIREBASE_PROJECT_ID;
});

describe.skipIf(!AUTH_EMULATOR_AVAILABLE)('aceite de convite com Firebase Auth e Firestore Emulators', () => {
  it('exige e-mail verificado e permite retry idempotente do mesmo UID', async () => {
    const suffix = randomUUID();
    const uidEmpresa = `invite-auth-empresa-${suffix}`;
    const inviteId = `invite-auth-${suffix}`;
    const email = `invite-${suffix}@example.test`;
    const inviteToken = `invite-token-${suffix}`;
    const hash = createHash('sha256').update(inviteToken, 'utf8').digest('hex');
    let uid;

    try {
      const credential = await createUserWithEmailAndPassword(clientAuth, email, 'senha-teste-123');
      uid = credential.user.uid;
      const unverifiedIdToken = await credential.user.getIdToken(true);
      await sendEmailVerification(credential.user);

      const seedBatch = db.batch();
      seedBatch.set(db.collection('empresas').doc(uidEmpresa), { nome: 'Tenant sintético' });
      seedBatch.set(db.collection('convites').doc(inviteId), {
        email,
        empresaId: uidEmpresa,
        role: 'vendedor',
        tokenHash: hash,
        status: 'pendente',
        expiraEm: new Date(Date.now() + 60_000),
      });
      await seedBatch.commit();
      await db.collection('identityOnboarding').doc(uid).set({
        schemaVersion: 1,
        uid,
        grantId: `auth-invite-grant-${suffix}`,
        purpose: 'invite_only',
        status: 'granted',
        source: 'admin',
        grantedBy: 'onboarding_admin',
        grantedAt: new Date(),
        expiresAt: new Date(Date.now() + 3_600_000),
        identityKeyId: deriveIdentityKey(email, {
          secret: IDENTITY_SECRET, keyVersion: 2,
        }),
        hmacKeyVersion: 2,
        empresaId: uidEmpresa,
        conviteId: inviteId,
      });

      const bloqueado = await invoke(unverifiedIdToken, { nome: 'Membro Teste', tokenConvite: inviteToken });
      expect(bloqueado.statusCode).toBe(403);
      expect(bloqueado.body.erro).toBe('email_nao_verificado');

      await adminAuth.updateUser(uid, { emailVerified: true });
      await reload(credential.user);
      const verifiedIdToken = await credential.user.getIdToken(true);
      const accepted = await invoke(verifiedIdToken, { nome: 'Membro Teste', tokenConvite: inviteToken });
      expect(accepted.statusCode).toBe(200);
      expect(accepted.body).toMatchObject({ sucesso: true, empresaId: uidEmpresa, role: 'vendedor', repetido: false });

      const retry = await invoke(verifiedIdToken, { nome: 'Membro Teste', tokenConvite: inviteToken });
      expect(retry.statusCode).toBe(200);
      expect(retry.body).toMatchObject({ sucesso: true, repetido: true, empresaId: uidEmpresa });

      const [profile, invite, audits] = await Promise.all([
        db.collection('usuarios').doc(uid).get(),
        db.collection('convites').doc(inviteId).get(),
        db.collection('audit_logs').where('entidadeId', '==', uid).get(),
      ]);
      expect(profile.data()).toMatchObject({ empresaId: uidEmpresa, role: 'vendedor', ativo: true, superAdmin: false });
      expect(invite.data()).toMatchObject({ status: 'aceito', aceitoPorUid: uid });
      expect(audits.size).toBe(1);
    } finally {
      const cleanup = db.batch();
      cleanup.delete(db.collection('empresas').doc(uidEmpresa));
      cleanup.delete(db.collection('convites').doc(inviteId));
      if (uid) cleanup.delete(db.collection('identityOnboarding').doc(uid));
      if (uid) {
        cleanup.delete(db.collection('usuarios').doc(uid));
        cleanup.delete(db.collection('identityEmailKeys').doc(deriveIdentityKey(email, loadIdentityKeyConfig({
          NEXUS_IDENTITY_HMAC_SECRET: IDENTITY_SECRET,
          NEXUS_IDENTITY_HMAC_KEY_VERSION: '2',
        }))));
        const audits = await db.collection('audit_logs').where('entidadeId', '==', uid).get();
        audits.docs.forEach((doc) => cleanup.delete(doc.ref));
        await adminAuth.deleteUser(uid).catch(() => undefined);
      }
      await cleanup.commit();
    }
  });
});
