import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { deleteApp as deleteAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { deleteApp as deleteClientApp, initializeApp as initializeClientApp } from 'firebase/app';
import { applyActionCode, connectAuthEmulator, getAuth as getClientAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { expect, it, vi } from 'vitest';
import { initializeGuardedAdminApp } from '../../scripts/_localEmulatorGuard.mjs';
import { createOnboardingGrant } from '../../scripts/homolog-onboarding.mjs';
import onboardingStatus from '../../api/onboarding-status.js';
import { atualizarVerificacaoRetomada, consultarOnboardingStatus, solicitarVerificacaoRetomada } from '@/services/authService';

const PROJECT_ID = 'demo-nexus-e2e';
const EMULATORS = process.env.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:9099' &&
  process.env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8080';
const KEY_CONFIG = { keyVersion: 2, secret: Buffer.alloc(32, 9).toString('base64url') };
let adminApp;
let db;
let clientAuth;

vi.mock('@/firebase-config', () => ({ auth: { get currentUser() { return clientAuth?.currentUser; } } }));
vi.mock('../../api/_auth.js', () => ({
  ensureAdminApp: () => adminApp,
  getAdminDb: () => db,
  exigirUsuarioAutenticado: (req) => getAdminAuth(adminApp).verifyIdToken(req.headers.authorization.slice(7), true),
}));

it.skipIf(!EMULATORS)('verifica conta administrativa por código OOB e revalida a concessão com o token renovado', async () => {
  const e2eMode = Boolean(process.env.NEXUS_E2E_RUN_ID);
  const confirmationFlag = '--confirm-emulator-onboarding-verification';
  adminApp = initializeGuardedAdminApp({ projectId: PROJECT_ID, requireAuth: true, confirmationFlag,
    args: [confirmationFlag], allowSyntheticE2ECredential: e2eMode, useSyntheticE2ECredential: e2eMode });
  const adminAuth = getAdminAuth(adminApp);
  db = getFirestore(adminApp);
  const clientApp = initializeClientApp({ projectId: PROJECT_ID, apiKey: 'demo-nexus-e2e-public-key' });
  const auth = getClientAuth(clientApp);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  clientAuth = auth;
  const email = `onboarding-${randomUUID()}@example.test`;
  const password = 'Synthetic-onboarding-2026!';
  const realFetch = globalThis.fetch;
  const statusTokens = [];
  let user;
  let grantRef;
  try {
    vi.stubEnv('NEXUS_IDENTITY_HMAC_KEY_VERSION', String(KEY_CONFIG.keyVersion));
    vi.stubEnv('NEXUS_IDENTITY_HMAC_SECRET', KEY_CONFIG.secret);
    const requests = vi.fn(async (url, options) => {
      if (url !== '/api/onboarding-status') return realFetch(url, options);
      const authorization = options.headers.Authorization;
      statusTokens.push(authorization.slice(7));
      const res = { statusCode: 200, setHeader() {},
        status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
      await onboardingStatus({ method: options.method, headers: { authorization } }, res);
      return { ok: res.statusCode === 200, status: res.statusCode, json: async () => res.body };
    });
    vi.stubGlobal('fetch', requests);
    user = await adminAuth.createUser({ email, password });
    const session = (await signInWithEmailAndPassword(auth, email, password)).user;
    grantRef = db.collection('identityOnboarding').doc(user.uid);
    expect(await solicitarVerificacaoRetomada(session)).toMatchObject({ estado: 'pending_authorization' });
    const grant = createOnboardingGrant({ uid: user.uid, email, purpose: 'company_owner', keyConfig: KEY_CONFIG,
      grantedAt: new Date(), expiresAt: new Date(Date.now() + 3_600_000) });
    await grantRef.create(grant);
    expect(await atualizarVerificacaoRetomada(session)).toMatchObject({ emailVerificado: false });
    expect(await consultarOnboardingStatus(session)).toMatchObject({ estado: 'email_verification_required' });

    expect(await solicitarVerificacaoRetomada(session)).toMatchObject({ enviado: true });
    expect(await solicitarVerificacaoRetomada(session)).toMatchObject({ erro: 'aguarde_reenvio' });
    const ledger = await realFetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT_ID}/oobCodes`);
    expect(ledger.ok).toBe(true);
    const { oobCodes } = await ledger.json();
    const codes = oobCodes.filter(code => code.email === email && code.requestType === 'VERIFY_EMAIL');
    expect(codes.length).toBe(1);
    await applyActionCode(auth, codes[0].oobCode);

    expect(await atualizarVerificacaoRetomada(session)).toMatchObject({ emailVerificado: true });
    expect(await consultarOnboardingStatus(session)).toMatchObject({ estado: 'owner_ready' });
    expect((await adminAuth.verifyIdToken(statusTokens[0])).email_verified).toBe(false);
    expect((await adminAuth.verifyIdToken(statusTokens.at(-1))).email_verified).toBe(true);
    expect(requests.mock.calls.some(([url]) => String(url).includes('accounts:signUp'))).toBe(false);
    expect((await grantRef.get()).data().status).toBe('granted');
    expect((await db.collection('provisionamentos').doc(user.uid).get()).exists).toBe(false);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    if (grantRef) await grantRef.delete();
    if (user) await adminAuth.deleteUser(user.uid);
    await deleteClientApp(clientApp);
    await deleteAdminApp(adminApp);
  }
}, 25_000);
