import { randomUUID } from 'node:crypto';
import { deriveIdentityKey, loadIdentityKeyConfig } from '../../api/_identity.js';
import process from 'node:process';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { deleteApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { initializeApp as initializeClientApp, deleteApp as deleteClientApp } from 'firebase/app';
import { validateSyntheticAdminCredential } from '../../scripts/e2e/harness-utils.mjs';
import { initializeGuardedAdminApp } from '../../scripts/_localEmulatorGuard.mjs';
import { createOnboardingGrant } from '../../scripts/homolog-onboarding.mjs';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  getIdTokenResult,
  sendEmailVerification,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDoc,
  getFirestore,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

const PROJECT_ID = process.env.E2E_PROJECT_ID;
const AUTH_HOST = process.env.E2E_AUTH_HOST;
const AUTH_PORT = Number(process.env.E2E_AUTH_PORT);
const FIRESTORE_HOST = process.env.E2E_FIRESTORE_HOST;
const FIRESTORE_PORT = Number(process.env.E2E_FIRESTORE_PORT);
const RUN_ID = process.env.E2E_RUN_ID;
const BASE_URL = process.env.E2E_BASE_URL;
const PASSWORD = 'NexusE2E!LocalOnly2026';
const AUTH_URL = `http://${AUTH_HOST}:${AUTH_PORT}`;
const EXECUTION_TAG = RUN_ID;
const createdEmails = new Set();
const clientApps = [];
const IDENTITY_COVERAGE_RUN_ID = `e2e-${RUN_ID}`;
if (
  PROJECT_ID !== 'demo-nexus-e2e' ||
  AUTH_HOST !== '127.0.0.1' || AUTH_PORT !== 9099 ||
  FIRESTORE_HOST !== '127.0.0.1' || FIRESTORE_PORT !== 8080 ||
  !RUN_ID || !BASE_URL?.startsWith('http://127.0.0.1:4178') ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== `${AUTH_HOST}:${AUTH_PORT}` ||
  process.env.FIRESTORE_EMULATOR_HOST !== `${FIRESTORE_HOST}:${FIRESTORE_PORT}` ||
  path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS || '') !== path.resolve(process.env.NEXUS_E2E_SYNTHETIC_CREDENTIALS_PATH || '') ||
  path.dirname(path.resolve(process.env.NEXUS_E2E_SYNTHETIC_CREDENTIALS_PATH || '')) !== path.resolve(process.env.NEXUS_E2E_SANDBOX_ROOT || '', '.runtime-home') ||
  process.env.FIREBASE_CLIENT_EMAIL || process.env.FIREBASE_PRIVATE_KEY ||
  !validateSyntheticAdminCredential(process.env.FIREBASE_SERVICE_ACCOUNT_JSON, PROJECT_ID)
) {
  throw new Error('Playwright abortado: projeto, host ou porta E2E incompatível.');
}

const clientConfig = {
  apiKey: 'demo-nexus-e2e-public-key',
  authDomain: '127.0.0.1',
  projectId: PROJECT_ID,
  storageBucket: `${PROJECT_ID}.appspot.com`,
  messagingSenderId: '0',
  appId: '1:0:web:e2e-local-only',
};

const adminApp = initializeGuardedAdminApp({
  projectId: PROJECT_ID,
  requireAuth: true,
  confirmationFlag: '--confirm-emulator-e2e-writes',
  args: [...process.argv, '--confirm-emulator-e2e-writes'],
  allowSyntheticE2ECredential: true,
  useSyntheticE2ECredential: true,
  name: `e2e-admin-${RUN_ID}`,
});
const adminAuth = getAdminAuth(adminApp);
const adminDb = getAdminFirestore(adminApp);
const IDENTITY_COVERAGE_REF = adminDb.collection('identityEmailKeyCoverage').doc('legacyProfiles');
const IDENTITY_KEY_CONFIG = loadIdentityKeyConfig(process.env);

function criarEmail(rotulo) {
  const email = `e2e-${EXECUTION_TAG}-${rotulo}@example.test`.toLowerCase();
  createdEmails.add(email);
  return email;
}

async function obterLinkVerificacao(email) {
  const endpoint = `${AUTH_URL}/emulator/v1/projects/${PROJECT_ID}/oobCodes`;
  const limite = Date.now() + 15_000;
  let ultimaResposta;
  while (Date.now() < limite) {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(3_000) });
    if (!response.ok) throw new Error(`Auth Emulator oobCodes respondeu HTTP ${response.status}.`);
    ultimaResposta = await response.json();
    const entry = (ultimaResposta.oobCodes || []).find((item) =>
      String(item.email || '').toLowerCase() === email &&
      String(item.requestType || '').toUpperCase() === 'VERIFY_EMAIL'
    );
    if (entry?.oobLink) {
      const link = new URL(entry.oobLink);
      if (link.hostname !== AUTH_HOST || link.port !== String(AUTH_PORT) || link.protocol !== 'http:') {
        throw new Error('Auth Emulator retornou link de verificação fora do loopback esperado.');
      }
      return entry.oobLink;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Link real de verificação não apareceu no Auth Emulator para ${email}.`);
}

async function habilitarSomenteLoopback(page) {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const local = url.hostname === '127.0.0.1' && ['4178', '9099', '8080'].includes(url.port);
    if (local || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    return route.abort('blockedbyclient');
  });
}

async function cadastrarVerificarEProvisionar(context, rotulo) {
  const page = await context.newPage();
  const authContextCompanyErrors = [];
  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'error' && text.startsWith('Erro ao buscar empresa:')) {
      authContextCompanyErrors.push({ source: 'AuthContext', message: text });
    }
  });
  await habilitarSomenteLoopback(page);
  const email = criarEmail(rotulo);
  const nome = `Usuário E2E ${rotulo}`;
  const nomeEmpresa = `Empresa E2E ${rotulo} ${EXECUTION_TAG}`;

  await page.goto('/cadastro');
  await page.getByPlaceholder('Seu nome completo').fill(nome);
  await page.getByPlaceholder('Nome da sua empresa').fill(nomeEmpresa);
  await page.getByPlaceholder('seu@email.com').fill(email);
  const passwords = page.locator('input[type="password"]');
  await passwords.nth(0).fill(PASSWORD);
  await passwords.nth(1).fill(PASSWORD);
  await page.getByRole('button', { name: 'CRIAR CONTA' }).click();
  await expect(page.getByRole('heading', { name: 'Confirme seu e-mail' })).toBeVisible();

  const oobLink = await obterLinkVerificacao(email);
  await page.goto(oobLink, { waitUntil: 'domcontentloaded' });
  await expect.poll(async () => (await adminAuth.getUserByEmail(email)).emailVerified).toBe(true);
  const accountAfterVerification = await adminAuth.getUserByEmail(email);
  await adminDb.collection('identityOnboarding').doc(accountAfterVerification.uid).set(createOnboardingGrant({
    uid: accountAfterVerification.uid,
    email,
    purpose: 'company_owner',
    keyConfig: IDENTITY_KEY_CONFIG,
    grantedAt: new Date(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    grantId: `grant-public-${RUN_ID}-${rotulo}-0001`,
  }));

  await page.goto('/cadastro?retomar=1');
  await expect(page.getByRole('button', { name: /JÁ CONFIRMEI O E-MAIL/i })).toBeVisible();

  await page.route('**/api/provisionar-empresa', (route) => route.abort('failed'), { times: 1 });
  await page.getByRole('button', { name: /JÁ CONFIRMEI O E-MAIL/i }).click();
  await expect(page.getByRole('status')).toContainText('Tente novamente');
  await page.unroute('**/api/provisionar-empresa');

  const responsePromise = page.waitForResponse((response) =>
    response.url().endsWith('/api/provisionar-empresa') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: /JÁ CONFIRMEI O E-MAIL/i }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(201);
  const request = response.request();
  const headers = await request.allHeaders();
  const idToken = String(headers.authorization || '').replace(/^Bearer\s+/i, '');
  const idempotencyKey = headers['idempotency-key'];
  const payload = JSON.parse(request.postData() || '{}');
  expect(idToken.length).toBeGreaterThan(50);
  expect(idempotencyKey).toMatch(/^[A-Za-z0-9._:-]{16,128}$/);
  expect(payload).toEqual({ nome, nomeEmpresa, segmento: 'Outros' });

  const account = await adminAuth.getUserByEmail(email);
  const provisionamento = await adminDb.collection('provisionamentos').doc(account.uid).get();
  expect(provisionamento.exists).toBe(true);
  const empresaId = response.json ? (await response.json()).empresaId : '';
  const empresa = await adminDb.collection('empresas').doc(empresaId).get();
  const perfil = await adminDb.collection('usuarios').doc(account.uid).get();
  const auditoria = await adminDb.collection('audit_logs').where('autorUid', '==', account.uid).get();
  expect(empresa.data()).toMatchObject({ ownerId: account.uid, criadoPor: account.uid, nome: nomeEmpresa });
  expect(perfil.data()).toMatchObject({
    uid: account.uid,
    emailNormalizado: email,
    tipoIdentidade: 'auth',
    empresaId,
    role: 'admin',
    ativo: true,
    superAdmin: false,
  });
  expect(provisionamento.data()).toMatchObject({ uid: account.uid, empresaId, status: 'concluido' });
  expect(auditoria.size).toBe(1);
  expect(auditoria.docs[0].data()).toMatchObject({ empresaId, modulo: 'provisionamento', autorUid: account.uid });

  await expect(page).toHaveURL(/\/app\/?$/);
  await page.reload();
  await expect(page).toHaveURL(/\/app\/?$/);
  await expect(page.getByText(/O perfil desta conta está incompleto/i)).toHaveCount(0);

  const apiURL = `${BASE_URL}/api/provisionar-empresa`;
  const apiHeaders = { authorization: `Bearer ${idToken}`, 'Idempotency-Key': idempotencyKey };
  const repeated = await page.request.post(apiURL, { headers: apiHeaders, data: payload });
  expect(repeated.status()).toBe(200);
  expect(await repeated.json()).toMatchObject({ sucesso: true, empresaId, repetido: true });
  const concurrent = await Promise.all([
    page.request.post(apiURL, { headers: apiHeaders, data: payload }),
    page.request.post(apiURL, { headers: apiHeaders, data: payload }),
  ]);
  expect(concurrent.map((item) => item.status())).toEqual([200, 200]);
  expect((await adminDb.collection('audit_logs').where('autorUid', '==', account.uid).get()).size).toBe(1);
  const divergent = await page.request.post(apiURL, {
    headers: apiHeaders,
    data: { ...payload, nomeEmpresa: `${nomeEmpresa} divergente` },
  });
  expect(divergent.status()).toBe(409);
  expect((await divergent.json()).erro).toBe('idempotency_conflict');
  const invalidToken = await page.request.post(apiURL, {
    headers: { authorization: 'Bearer token-e2e-invalido', 'Idempotency-Key': randomUUID() },
    data: payload,
  });
  expect(invalidToken.status()).toBe(401);

  return { account, empresaId, email, page, authContextCompanyErrors };
}

async function criarUsuarioNaoVerificado(rotulo) {
  const app = initializeClientApp(clientConfig, `e2e-unverified-${RUN_ID}-${rotulo}`);
  clientApps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, AUTH_URL, { disableWarnings: true });
  const credential = await createUserWithEmailAndPassword(auth, criarEmail(rotulo), PASSWORD);
  const idToken = await credential.user.getIdToken(true);
  const response = await fetch(`${BASE_URL}/api/provisionar-empresa`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${idToken}`,
      'Idempotency-Key': randomUUID(),
      'content-type': 'application/json',
    },
    body: JSON.stringify({ nome: 'Usuário não verificado', nomeEmpresa: 'Empresa não criada' }),
  });
  expect(response.status).toBe(403);
  expect((await response.json()).erro).toBe('email_nao_verificado');
  expect((await adminDb.collection('empresas').where('ownerId', '==', credential.user.uid).get()).empty).toBe(true);
  return credential.user.uid;
}

async function criarAppClient(nome) {
  const app = initializeClientApp(clientConfig, `e2e-client-${RUN_ID}-${nome}`);
  clientApps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, AUTH_URL, { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, FIRESTORE_HOST, FIRESTORE_PORT);
  return { app, auth, db };
}

async function diagnosticarLeituraTenant(client, tenant, rotulo) {
  const authUser = client.auth.currentUser;
  const tokenResult = authUser ? await getIdTokenResult(authUser, true) : null;
  const diagnostico = {
    rotulo,
    projectIdClient: client.app.options.projectId,
    projectIdAdmin: adminApp.options.projectId,
    authEmulator: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    firestoreEmulator: process.env.FIRESTORE_EMULATOR_HOST,
    authAtiva: Boolean(authUser),
    authUid: authUser?.uid || null,
    tokenUid: tokenResult?.claims?.sub || null,
    uidEsperado: tenant.account.uid,
    caminhoPerfil: `usuarios/${tenant.account.uid}`,
    caminhoEmpresa: `empresas/${tenant.empresaId}`,
  };
  console.info(`[e2e:rules-context] ${JSON.stringify(diagnostico)}`);

  expect(diagnostico.projectIdClient).toBe(PROJECT_ID);
  expect(diagnostico.projectIdAdmin).toBe(PROJECT_ID);
  expect(diagnostico.authAtiva).toBe(true);
  expect(diagnostico.authUid).toBe(tenant.account.uid);
  expect(diagnostico.tokenUid).toBe(tenant.account.uid);

  let perfilSnapshot;
  try {
    perfilSnapshot = await getDoc(doc(client.db, 'usuarios', tenant.account.uid));
  } catch (error) {
    console.error(`[e2e:rules-profile-read] ${JSON.stringify({ ...diagnostico, code: error?.code || 'unknown' })}`);
    throw new Error(`Leitura Client SDK do perfil negada (${error?.code || 'erro Firestore'}).`, {
      cause: error,
    });
  }
  const perfil = perfilSnapshot.exists() ? perfilSnapshot.data() : null;
  const perfilDiagnostic = {
    ...diagnostico,
    perfilExiste: perfilSnapshot.exists(),
    perfilUid: perfil?.uid || null,
    perfilEmpresaId: perfil?.empresaId || null,
    ativo: perfil?.ativo === true,
    role: perfil?.role || null,
    superAdmin: perfil?.superAdmin === true,
  };
  console.info(`[e2e:rules-profile] ${JSON.stringify(perfilDiagnostic)}`);
  expect(perfilSnapshot.exists()).toBe(true);
  expect(perfilDiagnostic.perfilUid).toBe(tenant.account.uid);
  expect(perfilDiagnostic.perfilEmpresaId).toBe(tenant.empresaId);
  expect(perfilDiagnostic.ativo).toBe(true);

  try {
    const empresa = await getDoc(doc(client.db, 'empresas', tenant.empresaId));
    console.info(`[e2e:rules-company-read] ${JSON.stringify({ ...diagnostico, permitido: true, existe: empresa.exists() })}`);
    return empresa;
  } catch (error) {
    console.error(`[e2e:rules-company-read] ${JSON.stringify({
      ...perfilDiagnostic,
      permitido: false,
      code: error?.code || 'unknown',
    })}`);
    throw new Error(`Leitura Client SDK de ${diagnostico.caminhoEmpresa} negada (${error?.code || 'erro Firestore'}).`, {
      cause: error,
    });
  }
}

async function assertPermissionDenied(operation) {
  await expect(operation).rejects.toMatchObject({ code: 'permission-denied' });
}

test.beforeAll(async () => {
  await IDENTITY_COVERAGE_REF.set({
    schemaVersion: 1,
    status: 'complete',
    attestationVersion: 1,
    hmacKeyVersion: IDENTITY_KEY_CONFIG.keyVersion,
    legacyProfileCount: 0,
    indexedLegacyProfileCount: 0,
    collisionCount: 0, unresolvedCount: 0, writersBlocked: true,
    inventoryReconciled: true, inventoryDigest: 'a'.repeat(64), runId: IDENTITY_COVERAGE_RUN_ID,
    completedAt: new Date(),
    testRunId: IDENTITY_COVERAGE_RUN_ID,
  });
});

test('diagnóstico isolado: provisionamento via API e leitura de tenant via Client SDK', async () => {
  const email = criarEmail('read-isolated');
  const account = await adminAuth.createUser({
    email,
    password: PASSWORD,
    displayName: 'Usuário E2E diagnóstico isolado',
    emailVerified: true,
  });
  await adminDb.collection('identityOnboarding').doc(account.uid).set(createOnboardingGrant({
    uid: account.uid,
    email,
    purpose: 'company_owner',
    keyConfig: IDENTITY_KEY_CONFIG,
    grantedAt: new Date(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    grantId: `grant-isolated-${RUN_ID}-0001`,
  }));
  const client = await criarAppClient('rules-isolated');
  const signedIn = await signInWithEmailAndPassword(client.auth, email, PASSWORD);
  const idToken = await signedIn.user.getIdToken(true);
  const response = await fetch(`${BASE_URL}/api/provisionar-empresa`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${idToken}`,
      'Idempotency-Key': randomUUID(),
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      nome: 'Usuário E2E diagnóstico isolado',
      nomeEmpresa: `Empresa E2E diagnóstico ${RUN_ID}`,
      segmento: 'Outros',
    }),
  });
  expect(response.status).toBe(201);
  const payload = await response.json();
  const perfilAdmin = await adminDb.collection('usuarios').doc(account.uid).get();
  expect(perfilAdmin.exists).toBe(true);
  expect(perfilAdmin.data()).toMatchObject({ uid: account.uid, empresaId: payload.empresaId, ativo: true });

  const empresa = await diagnosticarLeituraTenant(client, { account, empresaId: payload.empresaId }, 'isolated');
  expect(empresa.exists()).toBe(true);

  const deniedEmail = criarEmail('read-isolated-no-grant');
  const deniedAccount = await adminAuth.createUser({
    email: deniedEmail,
    password: PASSWORD,
    displayName: 'Usuário E2E sem concessão',
    emailVerified: true,
  });
  const deniedClient = await criarAppClient('rules-isolated-no-grant');
  const deniedSession = await signInWithEmailAndPassword(deniedClient.auth, deniedEmail, PASSWORD);
  const deniedResponse = await fetch(`${BASE_URL}/api/provisionar-empresa`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await deniedSession.user.getIdToken(true)}`,
      'Idempotency-Key': randomUUID(),
      'content-type': 'application/json',
    },
    body: JSON.stringify({ nome: 'Usuário E2E sem concessão', nomeEmpresa: 'Não deve criar', segmento: 'Outros' }),
  });
  expect(deniedResponse.status).toBe(403);
  expect((await deniedResponse.json()).erro).toBe('finalidade_indisponivel');
  expect((await adminDb.collection('usuarios').doc(deniedAccount.uid).get()).exists).toBe(false);
  expect((await adminDb.collection('provisionamentos').doc(deniedAccount.uid).get()).exists).toBe(false);
  expect((await adminDb.collection('empresas').where('ownerId', '==', deniedAccount.uid).get()).empty).toBe(true);
});

test('cadastro, verificação real, provisionamento, retry, sessão, tenants e regras usam exclusivamente os emuladores', async ({ browser }) => {
  const firstContext = await browser.newContext();
  const secondContext = await browser.newContext();
  try {
    const tenantA = await cadastrarVerificarEProvisionar(firstContext, 'a');
    const tenantB = await cadastrarVerificarEProvisionar(secondContext, 'b');
    expect(tenantA.empresaId).not.toBe(tenantB.empresaId);

    const clientA = await criarAppClient('rules-a');
    const clientB = await criarAppClient('rules-b');
    await signInWithEmailAndPassword(clientA.auth, tenantA.email, PASSWORD);
    await signInWithEmailAndPassword(clientB.auth, tenantB.email, PASSWORD);
    expect(clientA.auth.currentUser?.uid).toBe(tenantA.account.uid);
    expect(clientB.auth.currentUser?.uid).toBe(tenantB.account.uid);

    const ownCompanyA = await diagnosticarLeituraTenant(clientA, tenantA, 'tenant-a');
    const ownCompanyB = await diagnosticarLeituraTenant(clientB, tenantB, 'tenant-b');
    expect(ownCompanyA.exists()).toBe(true);
    expect(ownCompanyB.exists()).toBe(true);
    console.info(`[e2e:auth-context-company-reads] ${JSON.stringify([
      ...tenantA.authContextCompanyErrors,
      ...tenantB.authContextCompanyErrors,
    ])}`);
    await assertPermissionDenied(getDoc(doc(clientA.db, 'empresas', tenantB.empresaId)));
    await assertPermissionDenied(getDoc(doc(clientB.db, 'empresas', tenantA.empresaId)));
    await assertPermissionDenied(updateDoc(doc(clientA.db, 'empresas', tenantB.empresaId), { nome: 'cross-tenant' }));
    await assertPermissionDenied(updateDoc(doc(clientB.db, 'empresas', tenantA.empresaId), { nome: 'cross-tenant' }));

    await assertPermissionDenied(setDoc(doc(clientA.db, 'empresas', `e2e-forbidden-${RUN_ID}`), {
      nome: 'Criação direta proibida', ownerId: tenantA.account.uid,
    }));
    const forbiddenProfiles = await adminDb.collection('empresas').doc(`e2e-forbidden-${RUN_ID}`).get()
      .then((snapshot) => snapshot.exists);
    expect(forbiddenProfiles).toBe(false);

    const unverifiedUid = await criarUsuarioNaoVerificado('unverified');
    const incompleteProfileEmail = criarEmail('profile-missing');
    const missingProfilePassword = PASSWORD;
    const missingApp = await criarAppClient('missing-profile');
    const missingUser = await createUserWithEmailAndPassword(missingApp.auth, incompleteProfileEmail, missingProfilePassword);
    const missingPage = await firstContext.newPage();
    await habilitarSomenteLoopback(missingPage);
    await missingPage.goto('/login');
    await missingPage.getByPlaceholder('seu@email.com').fill(incompleteProfileEmail);
    await missingPage.locator('input[type="password"]').fill(missingProfilePassword);
    await missingPage.getByRole('button', { name: 'ENTRAR' }).click();
    await expect(missingPage.getByText(/O cadastro empresarial aguarda autoriza[çc][ãa]o/i)).toBeVisible();
    await expect(missingPage.getByRole('button', { name: 'CONCLUIR CADASTRO', exact: true })).toHaveCount(0);

    await adminDb.collection('usuarios').doc(missingUser.user.uid).set({
      uid: missingUser.user.uid,
      empresaId: tenantA.empresaId,
      role: 'proprietario-invalido',
      ativo: true,
    });
    const invalidProfileEmail = criarEmail('profile-invalid');
    const invalidApp = await criarAppClient('invalid-profile');
    const invalidUser = await createUserWithEmailAndPassword(invalidApp.auth, invalidProfileEmail, PASSWORD);
    await adminDb.collection('usuarios').doc(invalidUser.user.uid).set({
      uid: 'uid-incompatível',
      empresaId: tenantA.empresaId,
      role: 'admin',
      ativo: true,
    });
    const invalidPage = await firstContext.newPage();
    await habilitarSomenteLoopback(invalidPage);
    await invalidPage.goto('/login');
    await invalidPage.getByPlaceholder('seu@email.com').fill(invalidProfileEmail);
    await invalidPage.locator('input[type="password"]').fill(PASSWORD);
    await invalidPage.getByRole('button', { name: 'ENTRAR' }).click();
    await expect(invalidPage.getByText(/O perfil desta conta est[aá] incompleto ou inconsistente/i)).toBeVisible();

    await adminAuth.updateUser(unverifiedUid, { disabled: true });
    await expect(tenantA.page).toHaveURL(/\/app\/?$/);
    await expect(tenantB.page).toHaveURL(/\/app\/?$/);
  } finally {
    await firstContext.close();
    await secondContext.close();
  }
});

test('contas administrativas preexistentes: primeiro convite sem migração e aceite verificado', async ({ page }) => {
  test.setTimeout(180_000);
  await habilitarSomenteLoopback(page);
  // Simula a política do projeto apenas no navegador deste cenário.
  let inscricoes = 0;
  await page.route(/^http:\/\/127\.0\.0\.1:9099\/.*accounts:signUp/, (route) => {
    inscricoes++;
    return route.fulfill({ status: 400, json: { error: { code: 400, message: 'ADMIN_ONLY_OPERATION' } } });
  });
  async function entrar(pagina, email) {
    const conta = await adminAuth.createUser({ email, password: PASSWORD, emailVerified: false });
    expect(conta.customClaims?.superAdmin).toBeFalsy();
    await pagina.goto('/login');
    await pagina.locator('input[type=email]').fill(email);
    await pagina.locator('input[type=password]').fill(PASSWORD);
    await pagina.getByRole('button', { name: 'ENTRAR', exact: true }).click();
    await expect(pagina.getByText(/O cadastro empresarial aguarda autoriza[çc][ãa]o/i)).toBeVisible();
    await expect(pagina.getByRole('button', { name: 'CONCLUIR CADASTRO', exact: true })).toHaveCount(0);
    return conta.uid;
  }
  async function verificar(email, uid) {
    const aba = await page.context().newPage();
    await habilitarSomenteLoopback(aba);
    await aba.goto(await obterLinkVerificacao(email), { waitUntil: 'domcontentloaded' });
    await expect.poll(async () => (await adminAuth.getUser(uid)).emailVerified).toBe(true);
    await aba.close();
  }
  const emailAdmin = criarEmail('admin-previo');
  const uidAdmin = await entrar(page, emailAdmin);
  await adminDb.collection('identityOnboarding').doc(uidAdmin).set(createOnboardingGrant({
    uid: uidAdmin,
    email: emailAdmin,
    purpose: 'company_owner',
    keyConfig: IDENTITY_KEY_CONFIG,
    grantedAt: new Date(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    grantId: `grant-admin-previo-${RUN_ID}-0001`,
  }));
  const verificationClient = await criarAppClient('admin-previo-verificacao');
  const verificationSession = await signInWithEmailAndPassword(verificationClient.auth, emailAdmin, PASSWORD);
  await sendEmailVerification(verificationSession.user);
  await page.reload();
  await expect(page.getByText(/Confirme o e-mail de/)).toBeVisible();
  await verificar(emailAdmin, uidAdmin);
  const provisionamento = page.waitForResponse((r) => r.url().endsWith('/api/provisionar-empresa') && r.request().method() === 'POST');
  await page.goto('/cadastro?retomar=1');
  await expect(page.getByRole('button', { name: 'CONCLUIR CADASTRO', exact: true })).toBeVisible();
  await expect(page.locator('input[aria-readonly="true"]')).toHaveValue(emailAdmin);
  await page.locator('input[autocomplete="name"]').fill('Admin Local');
  await page.locator('input[autocomplete="organization"]').fill('Empresa Local');
  await page.getByRole('button', { name: 'CONCLUIR CADASTRO', exact: true }).click();
  const resposta = await provisionamento;
  expect(resposta.status()).toBe(201);
  const { empresaId } = await resposta.json();
  const indice = await adminDb.collection('conviteIndexMigracoes').doc(empresaId).get();
  expect(indice.data()).toMatchObject({ empresaId, status: 'concluido', processados: 0, conflitos: 0 });
  const cliente = await criarAppClient('senha-preservada');
  const login = await signInWithEmailAndPassword(cliente.auth, emailAdmin, PASSWORD);
  expect(login.user.uid).toBe(uidAdmin);
  expect(login.user.emailVerified).toBe(true);
  const emailMembro = criarEmail('membro-previo');
  const convite = await page.request.post('/api/convites', {
    headers: { authorization: 'Bearer ' + await login.user.getIdToken(true) },
    data: { action: 'create', email: emailMembro, role: 'vendedor' },
  });
  expect(convite.status()).toBe(201);
  const { conviteId, token } = await convite.json();
  await expect(page).toHaveURL(/\/app\/?$/);
  await page.getByTitle('Sair', { exact: true }).click();
  await page.getByRole('button', { name: 'Sim, sair' }).click();
  await expect(page).not.toHaveURL(/\/app\/?$/);
  const uidMembro = await entrar(page, emailMembro);
  await adminDb.collection('identityOnboarding').doc(uidMembro).set(createOnboardingGrant({
    uid: uidMembro,
    email: emailMembro,
    purpose: 'invite_only',
    empresaId,
    conviteId,
    keyConfig: IDENTITY_KEY_CONFIG,
    grantedAt: new Date(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    grantId: `grant-invite-previo-${RUN_ID}-0001`,
  }));
  await page.goto('/cadastro?token=' + encodeURIComponent(token));
  await expect(page.getByText('Nome para o perfil', { exact: true })).toBeVisible();
  await page.getByPlaceholder('Seu nome completo').fill('Membro Local');
  await page.getByRole('button', { name: 'REENVIAR E-MAIL DE VERIFICAÇÃO' }).click();
  await expect(page.getByRole('status')).toContainText('Solicitação de verificação enviada');
  await verificar(emailMembro, uidMembro);
  await expect(page.getByPlaceholder('Seu nome completo')).toHaveValue('Membro Local');
  const aceite = page.waitForRequest((r) => r.url().endsWith('/api/aceitar-convite') && r.method() === 'POST');
  await page.getByRole('button', { name: 'CONTINUAR COM O CONVITE' }).click();
  const pedido = await aceite;
  const bearer = await pedido.headerValue('authorization');
  const claims = await adminAuth.verifyIdToken(bearer?.replace(/^Bearer /, ''));
  expect(claims.uid).toBe(uidMembro);
  expect(claims.email_verified).toBe(true);
  const resultado = await pedido.response();
  expect(resultado).not.toBeNull();
  expect(resultado.status()).toBe(200);
  expect(await resultado.json()).toMatchObject({ sucesso: true, empresaId, conviteId, role: 'vendedor', repetido: false });
  await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/app\/?$/);
  for (const [colecao, total] of [['usuarios', 2], ['identityEmailKeys', 2], ['convites', 1], ['provisionamentos', 1], ['conviteIndexMigracoes', 1]]) {
    const registros = await adminDb.collection(colecao).where('empresaId', '==', empresaId).get();
    expect(registros.size, colecao).toBe(total);
  }
  expect((await adminDb.collection('convites').doc(conviteId).get()).data())
    .toMatchObject({ empresaId, status: 'aceito', aceitoPorUid: uidMembro });
  for (const [uid, endereco, role] of [[uidAdmin, emailAdmin, 'admin'], [uidMembro, emailMembro, 'vendedor']]) {
    const perfil = await adminDb.collection('usuarios').doc(uid).get();
    expect(perfil.data()).toMatchObject({ uid, empresaId, role, ativo: true, superAdmin: false });
    const reservas = await adminDb.collection('identityEmailKeys').where('emailNormalizado', '==', endereco).get();
    expect(reservas.size).toBe(1);
    expect(reservas.docs[0].id === deriveIdentityKey(endereco, IDENTITY_KEY_CONFIG)).toBe(true);
    expect(reservas.docs[0].data()).toMatchObject({ uid, profileId: uid, empresaId, state: 'auth' });
  }
  expect(inscricoes).toBe(0);
});

test('retomada autenticada de Alice usa concessão server-side e nunca chama accounts:signUp', async ({ browser }) => {
  test.setTimeout(180_000);
  const email = criarEmail('alice-retomada');
  const password = PASSWORD;
  const empresaNome = `Alfa Homologação ${EXECUTION_TAG}`;
  const conta = await adminAuth.createUser({
    email,
    password,
    displayName: 'Alice Alfa',
    emailVerified: true,
  });
  const grant = createOnboardingGrant({
    uid: conta.uid,
    email,
    purpose: 'company_owner',
    keyConfig: IDENTITY_KEY_CONFIG,
    grantedAt: new Date(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    grantId: `grant-alice-${EXECUTION_TAG}-0001`,
  });
  await adminDb.collection('identityOnboarding').doc(conta.uid).set(grant);

  const context = await browser.newContext();
  const page = await context.newPage();
  let signUpCalls = 0;
  page.on('request', (request) => {
    if (request.url().includes('accounts:signUp')) signUpCalls += 1;
  });
  try {
    await habilitarSomenteLoopback(page);
    await page.goto('/login');
    await page.getByPlaceholder('seu@email.com').fill(email);
    await page.locator('input[type=password]').fill(password);
    await page.getByRole('button', { name: 'ENTRAR', exact: true }).click();

    await expect(page.getByRole('button', { name: 'CONCLUIR CADASTRO', exact: true })).toBeVisible();
    await expect(page.locator('input[aria-readonly="true"]')).toHaveValue(email);
    await expect(page.locator('input[type=password]')).toHaveCount(0);

    await page.locator('input[autocomplete="name"]').fill('Alice Alfa');
    await page.locator('input[autocomplete="organization"]').fill(empresaNome);
    const provisionResponse = page.waitForResponse((response) =>
      response.url().endsWith('/api/provisionar-empresa') && response.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'CONCLUIR CADASTRO', exact: true }).click();
    const response = await provisionResponse;
    expect(response.status()).toBe(201);
    await expect(page).toHaveURL(/\/app\/?$/);

    expect(signUpCalls).toBe(0);
    const [profile, provisioning, grants, reservations, companies] = await Promise.all([
      adminDb.collection('usuarios').doc(conta.uid).get(),
      adminDb.collection('provisionamentos').doc(conta.uid).get(),
      adminDb.collection('identityOnboarding').doc(conta.uid).get(),
      adminDb.collection('identityEmailKeys').where('uid', '==', conta.uid).get(),
      adminDb.collection('empresas').where('ownerId', '==', conta.uid).get(),
    ]);
    expect(profile.exists).toBe(true);
    expect(provisioning.exists).toBe(true);
    expect(grants.data()).toMatchObject({ uid: conta.uid, status: 'consumed', purpose: 'company_owner' });
    expect(reservations.size).toBe(1);
    expect(companies.size).toBe(1);

    await page.reload();
    await expect(page).toHaveURL(/\/app\/?$/);
    expect(signUpCalls).toBe(0);
  } finally {
    await context.close();
    const provisioning = await adminDb.collection('provisionamentos').doc(conta.uid).get();
    const empresaId = provisioning.exists ? provisioning.data()?.empresaId : null;
    const cleanup = adminDb.batch();
    cleanup.delete(adminDb.collection('usuarios').doc(conta.uid));
    cleanup.delete(adminDb.collection('provisionamentos').doc(conta.uid));
    cleanup.delete(adminDb.collection('identityOnboarding').doc(conta.uid));
    cleanup.delete(adminDb.collection('identityEmailKeys').doc(deriveIdentityKey(email, IDENTITY_KEY_CONFIG)));
    if (empresaId) cleanup.delete(adminDb.collection('empresas').doc(empresaId));
    const audits = await adminDb.collection('audit_logs').where('autorUid', '==', conta.uid).get();
    audits.docs.forEach((item) => cleanup.delete(item.ref));
    await cleanup.commit();
    await adminAuth.deleteUser(conta.uid);
  }
});

test.afterAll(async () => {
  try {
    for (const email of createdEmails) {
      let user;
      try { user = await adminAuth.getUserByEmail(email); } catch (error) {
        if (error?.code === 'auth/user-not-found') continue;
        throw error;
      }
      const uid = user.uid;
      const provisionRef = adminDb.collection('provisionamentos').doc(uid);
      const provision = await provisionRef.get();
      const empresaId = provision.exists ? provision.data()?.empresaId : null;
      const audits = await adminDb.collection('audit_logs').where('autorUid', '==', uid).get();
      const batch = adminDb.batch();
      batch.delete(adminDb.collection('usuarios').doc(uid));
      batch.delete(provisionRef);
      batch.delete(adminDb.collection('identityOnboarding').doc(uid));
      batch.delete(adminDb.collection('identityEmailKeys').doc(deriveIdentityKey(user.email, IDENTITY_KEY_CONFIG)));
      if (typeof empresaId === 'string' && empresaId) {
        batch.delete(adminDb.collection('empresas').doc(empresaId));
        batch.delete(adminDb.collection('conviteIndexMigracoes').doc(empresaId));
        for (const nome of ['convites', 'conviteLocks', 'audit_logs']) {
          const docs = await adminDb.collection(nome).where('empresaId', '==', empresaId).get();
          docs.forEach((item) => {
            if (nome !== 'audit_logs' || item.data().autorUid !== uid) batch.delete(item.ref);
          });
        }
      }
      audits.docs.forEach((audit) => batch.delete(audit.ref));
      await batch.commit();
      await adminAuth.deleteUser(uid);
    }
  } finally {
    const currentCoverage = await IDENTITY_COVERAGE_REF.get();
    if (currentCoverage.data()?.testRunId === IDENTITY_COVERAGE_RUN_ID) await IDENTITY_COVERAGE_REF.delete();
    for (const app of clientApps) await deleteClientApp(app).catch(() => {});
    await deleteApp(adminApp);
  }
});
