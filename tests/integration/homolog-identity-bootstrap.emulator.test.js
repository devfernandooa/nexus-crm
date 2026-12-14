import { createHash, randomUUID } from 'node:crypto';
import process from 'node:process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp as deleteClientApp, initializeApp as initializeClientApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth as getClientAuth, signOut } from 'firebase/auth';
import { deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  createDryRunReport,
  finalizeRoot,
  HOMOLOG_PROJECT_ID,
  initializeCoverage,
  inventory,
  verifyHmacRotationFirebaseState,
  startRoot,
  assertPublicSignupFrozen,
  assertRootSetupWindow,
} from '../../scripts/homolog-identity-bootstrap.mjs';
import {
  IDENTITY_COVERAGE_COLLECTION,
  IDENTITY_COVERAGE_DOCUMENT,
  identityEmailKeyReference,
  loadIdentityKeyConfig,
  reserveIdentityInTransaction,
} from '../../api/_identity.js';
import { initializeGuardedAdminApp, LOCAL_FIREBASE_PROJECT_ID } from '../../scripts/_localEmulatorGuard.mjs';

const enabled = process.env.NEXUS_HOMOLOG_BOOTSTRAP_TEST === '1';
const e2eCredentialMode = Boolean(process.env.NEXUS_E2E_RUN_ID);
const confirmationFlag = '--confirm-synthetic-bootstrap-integration-writes';
const runId = randomUUID();
const email = `root-${runId}@example.test`;
const rawKey = createHash('sha256').update(`synthetic-root-${runId}`).digest('base64url');
const keyConfig = loadIdentityKeyConfig({ NEXUS_IDENTITY_HMAC_SECRET: rawKey, NEXUS_IDENTITY_HMAC_KEY_VERSION: '71' });
const sharedAuthControls = { client: { permissions: { disabledUserSignup: true, disabledUserDeletion: true } },
  emailPrivacyConfig: { enableImprovedEmailPrivacy: true } };
const configFrozen = { ...sharedAuthControls, signIn: {
  email: { enabled: false }, allowDuplicateEmails: false,
} };
const configRootWindow = { ...sharedAuthControls, signIn: {
  email: { enabled: true }, allowDuplicateEmails: false,
} };
const providerReader = async (_auth, _app, { stage } = {}) => {
  const config = stage === 'root_setup' ? configRootWindow : configFrozen;
  if (stage === 'root_setup') assertRootSetupWindow(config, []);
  else assertPublicSignupFrozen(config, []);
  return { config, providerPages: [] };
};
const rootFinalizationReader = async (...args) => {
  if (args[2]?.stage !== 'root_setup') throw new Error('Finalização deve preservar E-mail/senha para login do Root.');
  return providerReader(...args);
};
const authApiBase = `http://127.0.0.1:${process.env.E2E_AUTH_PORT || '9099'}/identitytoolkit.googleapis.com/v1`;
const owner = { ownerId: `homolog-identity-bootstrap:${runId}`, runId, operation: 'identity_bootstrap' };
let coverageRunId = runId;
let app;
let auth;
let db;
let clientApp;
let clientAuth;
let coverageRef;
let identityRef;
let rootUid;
let outsiderUid;

async function noRecords() {
  const state = await inventory(auth, db);
  return state.users.length === 0 && state.profiles.length === 0 && state.companies.length === 0 &&
    state.identityKeys.length === 0 && state.coverages.length === 0;
}

if (enabled) describe('bootstrap inicial completo em Auth/Firestore Emulator', () => {
  beforeAll(async () => {
    if (process.env.E2E_PROJECT_ID !== 'demo-nexus-e2e' || process.env.FIREBASE_PROJECT_ID !== 'demo-nexus-e2e') {
      throw new Error('Integração do bootstrap exige exclusivamente o projeto demo-nexus-e2e.');
    }
    app = initializeGuardedAdminApp({
      projectId: LOCAL_FIREBASE_PROJECT_ID, requireAuth: true, operation: 'write',
      allowSyntheticE2ECredential: e2eCredentialMode, useSyntheticE2ECredential: e2eCredentialMode,
      confirmationFlag, args: [confirmationFlag], name: `homolog-bootstrap-${runId}`,
    });
    auth = getAuth(app);
    db = getFirestore(app);
    clientApp = initializeClientApp({ apiKey: 'demo-nexus-e2e-public-key', authDomain: '127.0.0.1', projectId: 'demo-nexus-e2e' }, `bootstrap-client-${runId}`);
    clientAuth = getClientAuth(clientApp);
    connectAuthEmulator(clientAuth, `http://127.0.0.1:${process.env.E2E_AUTH_PORT || '9099'}`, { disableWarnings: true });
    coverageRef = db.collection(IDENTITY_COVERAGE_COLLECTION).doc(IDENTITY_COVERAGE_DOCUMENT);
    if (!(await noRecords())) throw new Error('Teste exige inventário vazio no Emulator sintético isolado.');
  }, 30_000);

  it('verifies the HMAC Firebase preflight with an empty emulator and omitted provider objects', async () => {
    const readAuthConfig = async () => ({
      config: { client: { permissions: { disabledUserSignup: true } }, signIn: { email: { enabled: false } } },
      providerPages: [],
    });
    await expect(verifyHmacRotationFirebaseState({ auth, db, readAuthConfig })).resolves.toMatchObject({
      projectId: HOMOLOG_PROJECT_ID,
      mode: 'hmac-rotation-preflight',
      status: 'blocked-pending-external-gates',
      publicSignupBlocked: true,
      counts: { authUsers: 0, profiles: 0, companies: 0, identityKeys: 0, coverageDocs: 0, maintenanceLocks: 0 },
      externalGates: 'not-verified-by-this-command',
    });
  });

  afterAll(async () => {
    if (rootUid) {
      await db?.collection('usuarios').doc(rootUid).delete().catch(() => {});
      if (identityRef) await identityRef.delete().catch(() => {});
      await auth?.deleteUser(rootUid).catch(() => {});
    }
    if (outsiderUid) await auth?.deleteUser(outsiderUid).catch(() => {});
    if (coverageRef) {
      const current = await coverageRef.get().catch(() => null);
      if (current?.data()?.bootstrapOperation?.runId === coverageRunId) await coverageRef.delete().catch(() => {});
    }
    if (clientAuth) await signOut(clientAuth).catch(() => {});
    if (clientApp) await deleteClientApp(clientApp);
    if (app) await deleteApp(app);
  });

  it('valida dry-run, concorrência, recuperação, verificação, reserva, claim e idempotência', async () => {
    const beforeDryRun = await inventory(auth, db);
    expect(createDryRunReport(beforeDryRun)).toMatchObject({ projectId: HOMOLOG_PROJECT_ID, mode: 'dry-run' });
    expect(await noRecords()).toBe(true);

    const contenders = [owner, { ownerId: `${owner.ownerId}:race`, runId: randomUUID(), operation: 'identity_bootstrap' }];
    const starts = await Promise.allSettled(contenders.map((candidate) => initializeCoverage({
      db, auth, keyConfig, owner: candidate, confirmation: true, readAuthProjectConfig: providerReader,
    })));
    expect(starts.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(starts.filter((result) => result.status === 'rejected')).toHaveLength(1);
    owner.ownerId = contenders[starts[0].status === 'fulfilled' ? 0 : 1].ownerId;
    owner.runId = contenders[starts[0].status === 'fulfilled' ? 0 : 1].runId;
    coverageRunId = owner.runId;

    const blockedWriterUid = `writer-${runId}`;
    await expect(db.runTransaction((transaction) => reserveIdentityInTransaction(transaction, db, {
      email: `writer-${runId}@example.test`,
      keyConfig,
      candidate: { uid: blockedWriterUid, empresaId: `tenant-${runId}`, isRoot: false },
      profile: {
        uid: blockedWriterUid, tipoIdentidade: 'auth', email: `writer-${runId}@example.test`,
        emailNormalizado: `writer-${runId}@example.test`, empresaId: `tenant-${runId}`,
        role: 'vendedor', ativo: true, superAdmin: false,
      },
    }))).rejects.toMatchObject({ code: 'maintenance_lock_active' });
    await expect(db.collection('usuarios').doc(blockedWriterUid).get()).resolves.toMatchObject({ exists: false });

    const incompatibleRef = db.collection('empresas').doc(`unexpected-${runId}`);
    await incompatibleRef.set({ nome: 'synthetic-incompatible-inventory' });
    const incompatibleOwner = { ownerId: `${owner.ownerId}:incompatible`, runId: randomUUID(), operation: 'identity_bootstrap' };
    await expect(initializeCoverage({ db, auth, keyConfig, owner: incompatibleOwner, confirmation: true,
      readAuthProjectConfig: providerReader })).rejects.toThrow(/inventário contém registros/);
    await incompatibleRef.delete();

    outsiderUid = (await auth.createUser({ email: `existing-${runId}@example.test` })).uid;
    await expect(startRoot({ auth, db, keyConfig, owner, apiKey: 'demo-e2e-key', email: `existing-${runId}@example.test`,
      readAuthProjectConfig: providerReader, authApiBase })).rejects.toThrow(/preexistente/);
    await auth.deleteUser(outsiderUid);
    outsiderUid = undefined;

    const signupOpenReader = async (_auth, _app, { stage } = {}) => {
      const config = stage === 'root_setup'
        ? { ...configRootWindow, client: { permissions: { ...sharedAuthControls.client.permissions, disabledUserSignup: false } } }
        : configFrozen;
      if (stage === 'root_setup') assertRootSetupWindow(config, []);
      else assertPublicSignupFrozen(config, []);
      return { config, providerPages: [] };
    };
    await expect(startRoot({ auth, db, keyConfig, owner, apiKey: 'demo-e2e-key', email,
      readAuthProjectConfig: signupOpenReader, authApiBase })).rejects.toThrow(/auto-cadastro bloqueado/);
    await expect(auth.getUserByEmail(email)).rejects.toMatchObject({ code: 'auth/user-not-found' });
    expect((await coverageRef.get()).data().bootstrapOperation.rootUid).toBeNull();

    const failAfterAuthCreate = async () => { throw new Error('synthetic transport interruption'); };
    await expect(startRoot({ auth, db, keyConfig, owner, apiKey: 'demo-e2e-key', email,
      readAuthProjectConfig: providerReader, authApiBase, exchangeCustomTokenFn: failAfterAuthCreate })).rejects.toThrow();
    const pending = (await coverageRef.get()).data().bootstrapOperation;
    rootUid = pending.rootUid;
    expect(pending.status).toBe('auth_creation_pending');
    const createdAuthUser = await auth.getUser(rootUid);
    expect(createdAuthUser).toMatchObject({ email, emailVerified: false });
    expect(createdAuthUser.customClaims?.superAdmin).not.toBe(true);
    await expect(db.collection('usuarios').doc(rootUid).get()).resolves.toMatchObject({ exists: false });

    const emulatorOobCodesUrl = `http://127.0.0.1:${process.env.E2E_AUTH_PORT || '9099'}/emulator/v1/projects/demo-nexus-e2e/oobCodes`;
    await expect(startRoot({ auth, db, keyConfig, owner, apiKey: 'demo-e2e-key', email,
      readAuthProjectConfig: providerReader, authApiBase }))
      .resolves.toMatchObject({ uid: rootUid, status: 'awaiting_email_verification' });
    const oobResponse = await fetch(emulatorOobCodesUrl);
    expect(oobResponse.ok).toBe(true);
    const { oobCodes } = await oobResponse.json();
    const passwordCode = oobCodes.find((item) => item.email === email && item.requestType === 'PASSWORD_RESET')?.oobCode;
    const verifyCode = oobCodes.find((item) => item.email === email && item.requestType === 'VERIFY_EMAIL')?.oobCode;
    expect(typeof passwordCode).toBe('string');
    expect(typeof verifyCode).toBe('string');
    const resetResponse = await fetch(`${authApiBase}/accounts:resetPassword?key=demo-e2e-key`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ oobCode: passwordCode, newPassword: 'Synthetic-only-1234!' }),
    });
    expect(resetResponse.ok).toBe(true);
    const verifyResponse = await fetch(`${authApiBase}/accounts:update?key=demo-e2e-key`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ oobCode: verifyCode }),
    });
    expect(verifyResponse.ok).toBe(true);
    const verifiedAuthUser = await auth.getUser(rootUid);
    expect(verifiedAuthUser.emailVerified).toBe(true);
    expect(verifiedAuthUser.customClaims?.superAdmin).not.toBe(true);

    await expect(finalizeRoot({ auth, db, keyConfig: loadIdentityKeyConfig({
      NEXUS_IDENTITY_HMAC_SECRET: createHash('sha256').update('wrong-resume-key').digest('base64url'),
      NEXUS_IDENTITY_HMAC_KEY_VERSION: '72',
    }), owner, email, readAuthProjectConfig: rootFinalizationReader })).rejects.toThrow();
    expect((await coverageRef.get()).data().maintenanceLock.ownerId).toBe(owner.ownerId);

    const ref = identityEmailKeyReference(db, email, keyConfig);
    identityRef = ref;
    outsiderUid = (await createUserWithEmailAndPassword(clientAuth, `race-${runId}@example.test`, 'Synthetic-only-1234!')).user.uid;
    await expect(finalizeRoot({ auth, db, keyConfig, owner, email, readAuthProjectConfig: rootFinalizationReader }))
      .rejects.toThrow(/Inventário Root divergente/);
    expect((await auth.getUser(rootUid)).customClaims?.superAdmin).not.toBe(true);
    expect((await coverageRef.get()).data().maintenanceLock.ownerId).toBe(owner.ownerId);
    await auth.deleteUser(outsiderUid);
    outsiderUid = undefined;

    const authBeforeClaimFailure = new Proxy(auth, {
      get(target, property) {
        if (property === 'setCustomUserClaims') return async () => { throw new Error('synthetic claim transport failure'); };
        const value = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    await expect(finalizeRoot({ auth: authBeforeClaimFailure, db, keyConfig, owner, email, readAuthProjectConfig: rootFinalizationReader }))
      .rejects.toThrow(/synthetic claim transport failure/);
    expect((await db.collection('usuarios').doc(rootUid).get()).exists).toBe(true);
    expect((await identityRef.get()).exists).toBe(true);
    expect((await auth.getUser(rootUid)).customClaims?.superAdmin).not.toBe(true);
    expect((await coverageRef.get()).data().maintenanceLock.ownerId).toBe(owner.ownerId);

    let claimApplied = false;
    const authWithLostClaimResponse = new Proxy(auth, {
      get(target, property) {
        if (property === 'setCustomUserClaims') return async (...args) => {
          await target.setCustomUserClaims(...args);
          if (!claimApplied) {
            claimApplied = true;
            throw new Error('synthetic response lost after claim commit');
          }
        };
        const value = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    await expect(finalizeRoot({ auth: authWithLostClaimResponse, db, keyConfig, owner, email, readAuthProjectConfig: rootFinalizationReader }))
      .rejects.toThrow(/synthetic response lost/);
    expect((await auth.getUser(rootUid)).customClaims?.superAdmin).toBe(true);
    expect((await coverageRef.get()).data().maintenanceLock.ownerId).toBe(owner.ownerId);

    await expect(finalizeRoot({ auth, db, keyConfig, owner, email, readAuthProjectConfig: rootFinalizationReader }))
      .resolves.toMatchObject({ uid: rootUid, status: 'complete' });
    await expect(auth.getUser(rootUid)).resolves.toMatchObject({ emailVerified: true, customClaims: { superAdmin: true } });
    const profile = await db.collection('usuarios').doc(rootUid).get();
    expect(profile.data()).toMatchObject({ uid: rootUid, tipoIdentidade: 'root', role: 'superadmin', ativo: true, superAdmin: true });
    expect(Object.hasOwn(profile.data(), 'empresaId')).toBe(false);
    expect((await ref.get()).data()).toMatchObject({ uid: rootUid, state: 'root', emailNormalizado: email });
    expect((await coverageRef.get()).data()).toMatchObject({ maintenanceLock: null, bootstrapOperation: { status: 'complete' } });

    const afterComplete = await inventory(auth, db);
    const completedCoverageSnapshot = await coverageRef.get();
    const completedProfileSnapshot = await db.collection('usuarios').doc(rootUid).get();
    const completedIdentitySnapshot = await ref.get();
    await expect(finalizeRoot({ auth, db, keyConfig, owner, email, readAuthProjectConfig: rootFinalizationReader }))
      .resolves.toMatchObject({ uid: rootUid, status: 'complete' });
    const repeated = await inventory(auth, db);
    expect(createDryRunReport(repeated).counts).toEqual(createDryRunReport(afterComplete).counts);
    expect((await coverageRef.get()).updateTime.isEqual(completedCoverageSnapshot.updateTime)).toBe(true);
    expect((await db.collection('usuarios').doc(rootUid).get()).updateTime.isEqual(completedProfileSnapshot.updateTime)).toBe(true);
    expect((await ref.get()).updateTime.isEqual(completedIdentitySnapshot.updateTime)).toBe(true);
  }, 60_000);
});
else describe('bootstrap inicial completo em Auth/Firestore Emulator', () => {
  it.skip('exige habilitação explícita para executar no Emulator sintético isolado', () => {});
});
