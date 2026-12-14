import { createHash, randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deriveIdentityKey,
  IDENTITY_COVERAGE_COLLECTION,
  IDENTITY_COVERAGE_DOCUMENT,
  IDENTITY_EMAIL_KEYS_COLLECTION,
  IDENTITY_STATE,
  identityCoverageReference,
  identityEmailKeyReference,
  loadIdentityKeyConfig,
  normalizeIdentityEmail,
  reserveIdentityInTransaction,
  validateIdentityRecord,
} from '../api/_identity.js';

export const HOMOLOG_PROJECT_ID = 'nexus-crm-homolog';
const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OAUTH_SCOPE = 'https://www.googleapis.com/auth/identitytoolkit';
const AUTH_CONFIG_BASE = 'https://identitytoolkit.googleapis.com/admin/v2';
const AUTH_PUBLIC_BASE = 'https://identitytoolkit.googleapis.com/v1';
const FORBIDDEN_ENV = [
  'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_APPLICATION_CREDENTIALS_JSON',
  'GOOGLE_CLOUD_CREDENTIALS', 'GOOGLE_CLOUD_KEYFILE_JSON', 'CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE',
  'GCLOUD_KEYFILE', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIRESTORE_EMULATOR_HOST',
  'FIREBASE_DATABASE_EMULATOR_HOST', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy',
];
const MUTATING_FLAGS = new Set(['--initialize-coverage', '--start-root', '--finalize-root']);
const READ_ONLY_FLAGS = new Set(['--dry-run', '--verify-hmac-rotation']);

export function parseBootstrapArgs(args) {
  const allowed = new Set([
    ...READ_ONLY_FLAGS, ...MUTATING_FLAGS, '--confirm-project=nexus-crm-homolog',
    '--confirm-operation=initialize-coverage', '--confirm-operation=start-root',
    '--confirm-operation=finalize-root',
  ]);
  if (args.some((argument) => argument === '--force' || !allowed.has(argument))) {
    throw new Error('Argumento desconhecido ou não autorizado; o destino é fixo e não aceita override.');
  }
  const selected = args.filter((argument) => MUTATING_FLAGS.has(argument));
  const readOnly = args.filter((argument) => READ_ONLY_FLAGS.has(argument));
  if (selected.length > 1 || readOnly.length > 1 || (readOnly.length && selected.length)) {
    throw new Error('Selecione somente uma operação; dry-run é o padrão sem flags.');
  }
  const operation = selected[0]?.slice(2) || readOnly[0]?.slice(2) || 'dry-run';
  if (selected.length > 0 &&
      (!args.includes('--confirm-project=nexus-crm-homolog') ||
       !args.includes(`--confirm-operation=${operation}`))) {
    throw new Error('Gravação bloqueada: confirme explicitamente projeto e operação.');
  }
  return Object.freeze({ operation, writes: selected.length > 0 });
}

export function validateAdminEnvironment(env, credential) {
  if (!env || typeof env !== 'object' || Array.isArray(env)) throw new Error('Ambiente operacional inválido.');
  if (env.FIREBASE_PROJECT_ID !== HOMOLOG_PROJECT_ID || credential?.project_id !== HOMOLOG_PROJECT_ID) {
    throw new Error('Projeto ou credencial divergente; SDK não inicializado.');
  }
  for (const name of ['GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT', 'CLOUDSDK_CORE_PROJECT']) {
    if (env[name] && env[name] !== HOMOLOG_PROJECT_ID) throw new Error('Configuração Firebase contraditória; SDK não inicializado.');
  }
  if (FORBIDDEN_ENV.some((name) => String(env[name] || '').trim())) {
    throw new Error('Emulator, ADC externo ou proxy detectado; execução operacional recusada.');
  }
  if (env.FIREBASE_SERVICE_ACCOUNT_JSON || env.FIREBASE_CLIENT_EMAIL || env.FIREBASE_PRIVATE_KEY) {
    throw new Error('Use exclusivamente o arquivo explícito de credencial administrativa.');
  }
  if (String(env.FIREBASE_CONFIG || '').trim() || String(env.FIREBASE_DATABASE_URL || '').trim()) {
    throw new Error('Configuração Firebase paralela não é aceita na ferramenta operacional.');
  }
  if (credential?.type !== 'service_account' ||
      !String(credential.client_email || '').endsWith(`@${HOMOLOG_PROJECT_ID}.iam.gserviceaccount.com`) ||
      typeof credential.private_key !== 'string' || !credential.private_key.includes('BEGIN PRIVATE KEY')) {
    throw new Error('Credencial administrativa explícita inválida para o projeto autorizado.');
  }
  return credential;
}

export function validateBootstrapEnvironment(env, credential) {
  validateAdminEnvironment(env, credential);
  if (env.NEXUS_IDENTITY_HMAC_SECRET === undefined || env.NEXUS_IDENTITY_HMAC_KEY_VERSION === undefined) {
    throw new Error('HMAC de identidade e versão precisam ser fornecidos explicitamente.');
  }
  return loadIdentityKeyConfig(env);
}

/** Validates canonical evidence gathered separately from Firebase and Vercel read-only inspections. */
export function assertHmacRotationPreconditions({ projectConfig, inventorySnapshot, operationalState, vercelScope } = {}) {
  if (projectConfig?.client?.permissions?.disabledUserSignup !== true) {
    throw new Error('Rotacao HMAC bloqueada: disabledUserSignup nao esta explicitamente ativo.');
  }
  if (!inventorySnapshot || inventorySnapshot.complete !== true ||
      !Array.isArray(inventorySnapshot.users) || !Array.isArray(inventorySnapshot.profiles) ||
      !Array.isArray(inventorySnapshot.companies) || !Array.isArray(inventorySnapshot.identityKeys) ||
      !Array.isArray(inventorySnapshot.coverages) ||
      inventorySnapshot.users.length || inventorySnapshot.profiles.length ||
      inventorySnapshot.companies.length || inventorySnapshot.identityKeys.length ||
      inventorySnapshot.coverages.length || inventorySnapshot.maintenanceLocks !== 0) {
    throw new Error('Rotacao HMAC bloqueada: inventario incompleto, inconsistente ou nao vazio.');
  }
  if (operationalState?.adminWritersQuiesced !== true || operationalState?.oldKeyConsumersQuiesced !== true) {
    throw new Error('Rotacao HMAC bloqueada: escritores Admin ou consumidores da chave anterior nao foram comprovadamente suspensos.');
  }
  const secretVariables = Array.isArray(vercelScope?.variables)
    ? vercelScope.variables.filter((variable) => variable.name === 'NEXUS_IDENTITY_HMAC_SECRET') : [];
  const versionVariables = Array.isArray(vercelScope?.variables)
    ? vercelScope.variables.filter((variable) => variable.name === 'NEXUS_IDENTITY_HMAC_KEY_VERSION') : [];
  const exactPreviewVariable = (variable, type) => variable?.type === type &&
    Array.isArray(variable.target) && variable.target.length === 1 && variable.target[0] === 'preview' &&
    variable.gitBranch === 'developer';
  if (vercelScope?.project !== 'devfernandooa/nexus-crm' || vercelScope?.environment !== 'Preview' ||
      vercelScope?.gitBranch !== 'developer' || secretVariables.length !== 1 || versionVariables.length !== 1 ||
      !exactPreviewVariable(secretVariables[0], 'Secret') || !exactPreviewVariable(versionVariables[0], 'Config')) {
    throw new Error('Rotacao HMAC bloqueada: projeto, ambiente, branch ou metadados Vercel fora do escopo autorizado.');
  }
  return true;
}

export function assertPublicSignupFrozen(projectConfig, providerConfigs, oidcConfigs = [], samlConfigs = []) {
  const signIn = projectConfig?.signIn;
  if (!assertPublicRegistrationControls(projectConfig) || !isRecord(signIn)) {
    throw new Error('Cobertura bloqueada: configuraÃ§Ã£o de login pÃºblico ausente ou habilitada.');
  }
  // Email/password may remain enabled so the provisioned Root can sign in;
  // the explicit project-wide signup block is what prevents public account creation.
  signInEnabled(signIn, 'email');
  if (isSignInProviderExplicitlyEnabled(signIn, 'phoneNumber') ||
      isSignInProviderExplicitlyEnabled(signIn, 'anonymous') ||
      documentedBoolean(signIn.allowDuplicateEmails, 'signIn.allowDuplicateEmails') !== false) {
    throw new Error('Cobertura bloqueada: configuração de login público ausente ou habilitada.');
  }
  for (const provider of [...(providerConfigs || []), ...(oidcConfigs || []), ...(samlConfigs || [])]) {
    if (provider?.enabled !== false) throw new Error('Cobertura bloqueada: existe provedor público habilitado ou não verificável.');
  }
  return true;
}

export function assertRootSetupWindow(projectConfig, providerConfigs) {
  const signIn = projectConfig?.signIn;
  if (!assertPublicRegistrationControls(projectConfig) || !isRecord(signIn) ||
      signInEnabled(signIn, 'email') !== true ||
      isSignInProviderExplicitlyEnabled(signIn, 'phoneNumber') ||
      isSignInProviderExplicitlyEnabled(signIn, 'anonymous') ||
      documentedBoolean(signIn.allowDuplicateEmails, 'signIn.allowDuplicateEmails') !== false ||
      (providerConfigs || []).some((provider) => provider?.enabled !== false)) {
    throw new Error('Criação Auth do Root exige janela controlada: auto-cadastro bloqueado e somente e-mail/senha habilitado.');
  }
  return true;
}

// These Identity Platform fields are proto3 scalar booleans: omitted defaults
// to false. Only this explicit allowlist uses that documented behavior.
function documentedBoolean(value, field) {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') throw new Error(`Configuração Auth inválida em ${field}; operação bloqueada.`);
  return value;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function signInEnabled(signIn, provider) {
  const section = signIn[provider];
  if (!isRecord(section)) throw new Error(`Configuração Auth ausente ou inválida em signIn.${provider}; operação bloqueada.`);
  return documentedBoolean(section.enabled, `signIn.${provider}.enabled`);
}

function isSignInProviderExplicitlyEnabled(signIn, provider) {
  const section = signIn[provider];
  // The API omits these message objects in the observed project response. Keep
  // absence unknown; disabledUserSignup is the independent global account-creation gate.
  if (section === undefined) return false;
  if (!isRecord(section)) throw new Error(`Auth configuration invalid at signIn.${provider}; operation blocked.`);
  return documentedBoolean(section.enabled, `signIn.${provider}.enabled`);
}

function assertPublicRegistrationControls(projectConfig) {
  return projectConfig?.client?.permissions?.disabledUserSignup === true &&
    projectConfig?.client?.permissions?.disabledUserDeletion === true &&
    projectConfig?.emailPrivacyConfig?.enableImprovedEmailPrivacy === true;
}

export function assertRootAccountReady(user, { uid, email }) {
  if (!user || user.uid !== uid || user.email !== email || user.disabled !== false || user.emailVerified !== true) {
    throw new Error('Conta Root deve corresponder à operação, estar habilitada e verificada pelo Firebase Auth.');
  }
  return true;
}

export function createDryRunReport(snapshot) {
  return Object.freeze({
    projectId: HOMOLOG_PROJECT_ID,
    mode: 'dry-run',
    counts: Object.freeze({
      authUsers: snapshot.users.length,
      profiles: snapshot.profiles.length,
      companies: snapshot.companies.length,
      identityKeys: snapshot.identityKeys.length,
      coverageDocs: snapshot.coverages.length,
      maintenanceLocks: snapshot.maintenanceLocks,
    }),
  });
}

export function assertEmptyInitialInventory(inventory) {
  const countFields = ['authUsers', 'profiles', 'companies', 'identityKeys', 'coverageDocs', 'maintenanceLocks'];
  if (!inventory || countFields.some((field) => inventory[field] !== 0)) {
    throw new Error('Bootstrap inicial recusado: o inventário contém registros ou não está completo.');
  }
  if (inventory.complete !== true) {
    throw new Error('Bootstrap inicial recusado: inventário paginado não foi concluído.');
  }
}

function inventoryDigest(projectId, authUids, profileIds, companyIds, identityIds) {
  const canonical = JSON.stringify({
    projectId,
    authUids: [...authUids].sort(),
    profileIds: [...profileIds].sort(),
    companyIds: [...companyIds].sort(),
    identityIds: [...identityIds].sort(),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function namespacedError() {
  return new Error('Operação de bootstrap interrompida; estado preservado para reconciliação manual. Consulte o inventário sem expor credenciais.');
}

async function readCredential(env) {
  const configured = String(env.NEXUS_HOMOLOG_ADMIN_CREDENTIAL_FILE || '').trim();
  if (!path.isAbsolute(configured)) throw new Error('Informe caminho absoluto e explícito para credencial exclusiva de homologação.');
  const resolved = await realpath(configured);
  const relative = path.relative(REPOSITORY_ROOT, resolved);
  if (!relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('A credencial deve ficar fora do repositório.');
  const metadata = await stat(resolved);
  if (!metadata.isFile()) throw new Error('O caminho da credencial não aponta para arquivo regular.');
  try {
    return JSON.parse(await readFile(resolved, 'utf8'));
  } catch {
    throw new Error('Arquivo de credencial inválido; conteúdo omitido.');
  }
}

async function getAuthProjectConfiguration(auth, app, { stage = 'frozen', fetchImpl = fetch } = {}) {
  const credential = app.options.credential;
  if (typeof credential?.getAccessToken !== 'function') throw new Error('Credencial não permite verificação explícita de configuração Auth.');
  const access = await credential.getAccessToken();
  if (!access?.access_token) throw new Error('Não foi possível obter autorização administrativa para ler configuração Auth.');
  const request = async (url) => {
    const response = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${access.access_token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error('Configuração Auth não pôde ser verificada; operação bloqueada.');
    return response.json();
  };
  const config = await request(`${AUTH_CONFIG_BASE}/projects/${HOMOLOG_PROJECT_ID}/config`);
  if (stage === 'hmac_rotation') {
    if (config?.client?.permissions?.disabledUserSignup !== true) {
      throw new Error('RotaÃ§Ã£o HMAC bloqueada: disabledUserSignup nÃ£o estÃ¡ explicitamente ativo.');
    }
    return { config, providerPages: [] };
  }
  const providerPages = [];
  for (const collection of ['defaultSupportedIdpConfigs']) {
    let pageToken = '';
    const seenTokens = new Set();
    do {
      const url = new URL(`${AUTH_CONFIG_BASE}/projects/${HOMOLOG_PROJECT_ID}/${collection}`);
      url.searchParams.set('pageSize', '100');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const page = await request(url);
      if ((page?.[collection] !== undefined && !Array.isArray(page[collection])) ||
          (page.nextPageToken != null && typeof page.nextPageToken !== 'string')) {
        throw new Error('Paginação de provedores Auth inconsistente; operação bloqueada.');
      }
      providerPages.push(...(page[collection] || []));
      pageToken = page.nextPageToken || '';
      if (pageToken && seenTokens.has(pageToken)) throw new Error('Paginação de provedores Auth repetida; operação bloqueada.');
      if (pageToken) seenTokens.add(pageToken);
    } while (pageToken);
  }
  for (const type of ['oidc', 'saml']) {
    let pageToken;
    const seenTokens = new Set();
    do {
      const page = await auth.listProviderConfigs({ type, maxResults: 100, pageToken });
      if (!Array.isArray(page?.providerConfigs) || (page.pageToken != null && typeof page.pageToken !== 'string')) {
        throw new Error('Paginação de provedores Auth inconsistente; operação bloqueada.');
      }
      providerPages.push(...page.providerConfigs);
      pageToken = page.pageToken || undefined;
      if (pageToken && seenTokens.has(pageToken)) throw new Error('Paginação de provedores Auth repetida; operação bloqueada.');
      if (pageToken) seenTokens.add(pageToken);
    } while (pageToken);
  }
  if (stage === 'root_setup') assertRootSetupWindow(config, providerPages);
  else assertPublicSignupFrozen(config, providerPages);
  return { config, providerPages };
}

async function listAuth(auth) {
  const users = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return users;
}

async function listCollection(db, name) {
  const results = [];
  let cursor = null;
  do {
    let query = db.collection(name).orderBy('__name__').limit(250);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    results.push(...page.docs);
    cursor = page.docs.at(-1) || null;
    if (page.size < 250) break;
  } while (cursor);
  return results;
}

export async function inventory(auth, db) {
  const [users, profiles, companies, identityKeys, coverages] = await Promise.all([
    listAuth(auth), listCollection(db, 'usuarios'), listCollection(db, 'empresas'),
    listCollection(db, IDENTITY_EMAIL_KEYS_COLLECTION), listCollection(db, IDENTITY_COVERAGE_COLLECTION),
  ]);
  return {
    users, profiles, companies, identityKeys, coverages,
    maintenanceLocks: coverages.filter((doc) => doc.data()?.maintenanceLock).length,
    complete: true,
    digest: inventoryDigest(HOMOLOG_PROJECT_ID, users.map((x) => x.uid), profiles.map((x) => x.id), companies.map((x) => x.id), identityKeys.map((x) => x.id)),
  };
}

export async function verifyHmacRotationFirebaseState({ auth, db, readAuthConfig = getAuthProjectConfiguration } = {}) {
  const { config } = await readAuthConfig(auth, auth.app, { stage: 'hmac_rotation' });
  if (config?.client?.permissions?.disabledUserSignup !== true) {
    throw new Error('RotaÃ§Ã£o HMAC bloqueada: disabledUserSignup nÃ£o estÃ¡ explicitamente ativo.');
  }
  const currentInventory = await inventory(auth, db);
  assertEmptyInitialInventory({
    authUsers: currentInventory.users.length,
    profiles: currentInventory.profiles.length,
    companies: currentInventory.companies.length,
    identityKeys: currentInventory.identityKeys.length,
    coverageDocs: currentInventory.coverages.length,
    maintenanceLocks: currentInventory.maintenanceLocks,
    complete: currentInventory.complete,
  });
  return Object.freeze({
    projectId: HOMOLOG_PROJECT_ID,
    mode: 'hmac-rotation-preflight',
    status: 'blocked-pending-external-gates',
    publicSignupBlocked: true,
    counts: createDryRunReport(currentInventory).counts,
    externalGates: 'not-verified-by-this-command',
  });
}

async function requestAuthOob(apiKey, requestType, idTokenOrEmail, { baseUrl = AUTH_PUBLIC_BASE, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`${baseUrl}/accounts:sendOobCode?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(requestType === 'PASSWORD_RESET'
      ? { requestType, email: idTokenOrEmail }
      : { requestType, idToken: idTokenOrEmail }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('Firebase Auth não aceitou o envio protegido de e-mail operacional.');
  return response.json();
}

async function exchangeCustomToken(apiKey, token, { baseUrl = AUTH_PUBLIC_BASE, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`${baseUrl}/accounts:signInWithCustomToken?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, returnSecureToken: true }),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('Sessão temporária de verificação não pôde ser criada.');
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('Resposta Auth de verificação inválida.');
  }
  if (!result || typeof result.idToken !== 'string' || !result.idToken.trim()) {
    throw new Error('Resposta Auth de verificação incompleta.');
  }
  return { idToken: result.idToken };
}

export async function initializeCoverage({ db, auth, keyConfig, owner, confirmation, readAuthProjectConfig = getAuthProjectConfiguration }) {
  if (confirmation !== true) throw new Error('Confirmação de escrita ausente.');
  await readAuthProjectConfig(auth, auth.app);
  const initial = await inventory(auth, db);
  assertEmptyInitialInventory({
    authUsers: initial.users.length, profiles: initial.profiles.length, companies: initial.companies.length,
    identityKeys: initial.identityKeys.length, coverageDocs: initial.coverages.length, maintenanceLocks: initial.maintenanceLocks,
    complete: initial.complete,
  });
  await readAuthProjectConfig(auth, auth.app);
  const reconciled = await inventory(auth, db);
  if (reconciled.digest !== initial.digest || reconciled.users.length || reconciled.profiles.length ||
      reconciled.companies.length || reconciled.identityKeys.length || reconciled.coverages.length) {
    throw new Error('Inventário mudou durante a inicialização; cobertura e escritores não serão liberados.');
  }
  const reference = identityCoverageReference(db);
  const now = new Date();
  const lock = {
    ownerId: owner.ownerId, runId: owner.runId, operation: 'identity_bootstrap',
    lockedAt: now, leaseExpiresAt: new Date(now.getTime() + 30 * 60 * 1000),
  };
  await db.runTransaction(async (transaction) => {
    const current = await transaction.get(reference);
    if (current.exists) throw new Error('Cobertura apareceu durante o inventário; bootstrap abortado.');
    transaction.create(reference, {
      schemaVersion: 1, status: 'complete', attestationVersion: 1, runId: owner.runId,
      hmacKeyVersion: keyConfig.keyVersion, legacyProfileCount: 0, indexedLegacyProfileCount: 0,
      collisionCount: 0, unresolvedCount: 0, writersBlocked: true, inventoryReconciled: true,
      inventoryDigest: initial.digest, completedAt: now, maintenanceLock: lock,
      bootstrapOperation: { ownerId: owner.ownerId, runId: owner.runId, status: 'coverage_locked', rootUid: null, emailNormalizado: null, createdAt: now },
    });
  });
  const afterLock = await inventory(auth, db);
  if (afterLock.users.length || afterLock.profiles.length || afterLock.companies.length ||
      afterLock.identityKeys.length || afterLock.digest !== initial.digest) {
    await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      if (snapshot.data()?.maintenanceLock?.ownerId !== owner.ownerId) return;
      transaction.update(reference, { status: 'blocked', inventoryReconciled: false, unresolvedCount: 1 });
    });
    throw new Error('Inventário mudou após a aquisição do lock; escritores permanecem bloqueados para revisão.');
  }
  return { operationId: owner.runId, inventoryDigest: initial.digest };
}

export async function startRoot({ auth, db, keyConfig, owner, apiKey, email, authApiBase = AUTH_PUBLIC_BASE, fetchImpl = fetch,
  readAuthProjectConfig = getAuthProjectConfiguration, exchangeCustomTokenFn = exchangeCustomToken,
  requestAuthOobFn = requestAuthOob }) {
  const normalizedEmail = normalizeIdentityEmail(email);
  const coverageRef = identityCoverageReference(db);
  const coverageSnapshot = await coverageRef.get();
  const operation = coverageSnapshot.data()?.bootstrapOperation;
  if (!coverageSnapshot.exists || coverageSnapshot.data()?.status !== 'complete' ||
      coverageSnapshot.data()?.hmacKeyVersion !== keyConfig.keyVersion ||
      operation?.ownerId !== owner.ownerId || operation?.runId !== owner.runId ||
      coverageSnapshot.data()?.maintenanceLock?.ownerId !== owner.ownerId) {
    throw new Error('Operação de bootstrap não pertence ao proprietário atual.');
  }
  await readAuthProjectConfig(auth, auth.app, { stage: 'root_setup' });
  if (operation.rootUid) {
    let existing;
    try {
      existing = await auth.getUser(operation.rootUid);
    } catch (error) {
      if (error?.code !== 'auth/user-not-found') throw error;
      try {
        await auth.getUserByEmail(normalizedEmail);
        throw new Error('E-mail vinculado a UID diferente; retomada recusada.');
      } catch (emailError) {
        if (emailError?.code !== 'auth/user-not-found') throw emailError;
      }
      await readAuthProjectConfig(auth, auth.app, { stage: 'root_setup' });
      existing = await auth.createUser({ uid: operation.rootUid, email: normalizedEmail, emailVerified: false, disabled: false });
    }
    if (existing.email !== normalizedEmail) throw new Error('Conta Auth de retomada não corresponde à operação pendente.');
    if (!existing.emailVerified) {
      await readAuthProjectConfig(auth, auth.app, { stage: 'root_setup' });
      const customToken = await auth.createCustomToken(existing.uid);
      const signedIn = await exchangeCustomTokenFn(apiKey, customToken, { baseUrl: authApiBase, fetchImpl });
      const verifiedSession = await auth.verifyIdToken(signedIn.idToken);
      if (verifiedSession.uid !== existing.uid) throw new Error('A identidade temporária Auth divergiu da operação.');
      await requestAuthOobFn(apiKey, 'PASSWORD_RESET', normalizedEmail, { baseUrl: authApiBase, fetchImpl });
      await requestAuthOobFn(apiKey, 'VERIFY_EMAIL', signedIn.idToken, { baseUrl: authApiBase, fetchImpl });
    }
    await coverageRef.update({ 'bootstrapOperation.status': existing.emailVerified ? 'email_verified' : 'awaiting_email_verification' });
    return { uid: existing.uid, status: existing.emailVerified ? 'email_verified' : 'awaiting_email_verification' };
  }
  try {
    await auth.getUserByEmail(normalizedEmail);
    throw new Error('E-mail já pertence a conta Auth; promoção de conta preexistente recusada.');
  } catch (error) {
    if (error?.code !== 'auth/user-not-found') throw error;
  }
  const uid = randomUUID();
  await db.runTransaction(async (transaction) => {
    const current = await transaction.get(coverageRef);
    if (current.data()?.maintenanceLock?.ownerId !== owner.ownerId || current.data()?.bootstrapOperation?.rootUid) {
      throw new Error('Lock ou operação de Root alterados; operação recusada.');
    }
    transaction.update(coverageRef, { 'bootstrapOperation.rootUid': uid, 'bootstrapOperation.emailNormalizado': normalizedEmail, 'bootstrapOperation.status': 'auth_creation_pending' });
  });
  try {
    await readAuthProjectConfig(auth, auth.app, { stage: 'root_setup' });
    await auth.createUser({ uid, email: normalizedEmail, emailVerified: false, disabled: false });
  } catch (error) {
    // The persisted random UID makes this retry attributable; no email-based adoption is allowed.
    throw namespacedError(error);
  }
  await readAuthProjectConfig(auth, auth.app, { stage: 'root_setup' });
  const customToken = await auth.createCustomToken(uid);
  const signedIn = await exchangeCustomTokenFn(apiKey, customToken, { baseUrl: authApiBase, fetchImpl });
  const verifiedSession = await auth.verifyIdToken(signedIn.idToken);
  if (verifiedSession.uid !== uid) throw new Error('A identidade temporária Auth divergiu da operação.');
  await requestAuthOobFn(apiKey, 'PASSWORD_RESET', normalizedEmail, { baseUrl: authApiBase, fetchImpl });
  await requestAuthOobFn(apiKey, 'VERIFY_EMAIL', signedIn.idToken, { baseUrl: authApiBase, fetchImpl });
  await coverageRef.update({ 'bootstrapOperation.status': 'awaiting_email_verification' });
  return { uid, status: 'awaiting_email_verification' };
}

export async function finalizeRoot({ auth, db, keyConfig, owner, email, readAuthProjectConfig = getAuthProjectConfiguration }) {
  const normalizedEmail = normalizeIdentityEmail(email);
  await readAuthProjectConfig(auth, auth.app, { stage: 'root_setup' });
  const coverageRef = identityCoverageReference(db);
  const current = (await coverageRef.get()).data();
  const operation = current?.bootstrapOperation;
  if (current?.status === 'complete' && current.maintenanceLock == null &&
      operation?.status === 'complete' && operation?.ownerId === owner.ownerId &&
      operation?.runId === owner.runId && operation?.emailNormalizado === normalizedEmail && operation?.rootUid) {
    const [existingUser, existingProfile, existingIdentity] = await Promise.all([
      auth.getUser(operation.rootUid),
      db.collection('usuarios').doc(operation.rootUid).get(),
      identityEmailKeyReference(db, normalizedEmail, keyConfig).get(),
    ]);
    const identity = existingIdentity.data();
    if (existingUser.emailVerified && existingUser.customClaims?.superAdmin === true &&
        existingProfile.exists && existingProfile.data().tipoIdentidade === IDENTITY_STATE.ROOT &&
        existingProfile.data().ativo === true && existingProfile.data().superAdmin === true &&
        existingProfile.data().empresaId == null && identity?.state === IDENTITY_STATE.ROOT &&
        identity.uid === operation.rootUid && identity.emailNormalizado === normalizedEmail) {
      return { uid: operation.rootUid, status: 'complete' };
    }
    throw new Error('Marcador concluído diverge do Auth, perfil ou reserva; requer reconciliação manual.');
  }
  if (!current || current.status !== 'complete' || current.hmacKeyVersion !== keyConfig.keyVersion ||
      current.maintenanceLock?.ownerId !== owner.ownerId || operation?.ownerId !== owner.ownerId ||
      operation?.runId !== owner.runId || operation?.emailNormalizado !== normalizedEmail || !operation.rootUid) {
    throw new Error('Operação de Root não corresponde ao registro em andamento.');
  }
  const user = await auth.getUser(operation.rootUid);
  assertRootAccountReady(user, { uid: operation.rootUid, email: normalizedEmail });
  const identityRef = identityEmailKeyReference(db, normalizedEmail, keyConfig);
  const profileRef = db.collection('usuarios').doc(user.uid);
  const profile = {
    uid: user.uid, tipoIdentidade: IDENTITY_STATE.ROOT, email: user.email,
    emailNormalizado: normalizedEmail, role: 'superadmin', ativo: true, superAdmin: true,
  };
  await db.runTransaction((transaction) => reserveIdentityInTransaction(transaction, db, {
    email: normalizedEmail, keyConfig, candidate: { uid: user.uid, isRoot: true }, profile,
    maintenanceOwner: owner,
  }));

  const afterProfile = await auth.getUser(user.uid);
  const storedProfile = await profileRef.get();
  const reservation = await identityRef.get();
  const reservationData = reservation.data();
  if (!storedProfile.exists || !reservation.exists ||
      !validateIdentityRecord(reservationData, storedProfile.data(), user.uid).valid ||
      afterProfile.emailVerified !== true || afterProfile.disabled === true ||
      reservationData.state !== IDENTITY_STATE.ROOT || reservationData.uid !== user.uid ||
      reservationData.profileId !== user.uid || reservationData.emailNormalizado !== normalizedEmail) {
    throw new Error('Perfil e reserva Root não reconciliam; custom claim não concedida.');
  }
  const authBeforeClaim = await listAuth(auth);
  const profilesBeforeClaim = await listCollection(db, 'usuarios');
  const companiesBeforeClaim = await listCollection(db, 'empresas');
  const keysBeforeClaim = await listCollection(db, IDENTITY_EMAIL_KEYS_COLLECTION);
  const profileBeforeClaim = profilesBeforeClaim[0]?.data();
  const identityBeforeClaim = keysBeforeClaim[0]?.data();
  if (authBeforeClaim.length !== 1 || authBeforeClaim[0].uid !== user.uid ||
      profilesBeforeClaim.length !== 1 || profilesBeforeClaim[0].id !== user.uid ||
      companiesBeforeClaim.length !== 0 || keysBeforeClaim.length !== 1 || keysBeforeClaim[0].id !== identityRef.id) {
    throw new Error('Inventário Root divergente; custom claim não concedida e cobertura segue bloqueada.');
  }
  if (!validateIdentityRecord(identityBeforeClaim, profileBeforeClaim, user.uid).valid) {
    throw new Error('Perfil/reserva não passam na validação de identidade; custom claim não concedida.');
  }
  await readAuthProjectConfig(auth, auth.app, { stage: 'root_setup' });
  await auth.setCustomUserClaims(user.uid, { ...(afterProfile.customClaims || {}), superAdmin: true });

  const finalUser = await auth.getUser(user.uid);
  await readAuthProjectConfig(auth, auth.app, { stage: 'root_setup' });
  const allAuth = await listAuth(auth);
  const profiles = await listCollection(db, 'usuarios');
  const companies = await listCollection(db, 'empresas');
  const identityKeys = await listCollection(db, IDENTITY_EMAIL_KEYS_COLLECTION);
  if (allAuth.length !== 1 || allAuth[0].uid !== user.uid || profiles.length !== 1 || profiles[0].id !== user.uid ||
      companies.length !== 0 || identityKeys.length !== 1 || identityKeys[0].id !== deriveIdentityKey(normalizedEmail, keyConfig) ||
      finalUser.customClaims?.superAdmin !== true || finalUser.emailVerified !== true ||
      !validateIdentityRecord(identityKeys[0].data(), profiles[0].data(), user.uid).valid) {
    throw new Error('Inventário final divergente; cobertura segue bloqueada e claim não será removida automaticamente.');
  }
  const digest = inventoryDigest(HOMOLOG_PROJECT_ID, [user.uid], [user.uid], [], [identityKeys[0].id]);
  await db.runTransaction(async (transaction) => {
    const coverage = await transaction.get(coverageRef);
    if (coverage.data()?.maintenanceLock?.ownerId !== owner.ownerId || coverage.data()?.bootstrapOperation?.rootUid !== user.uid) {
      throw new Error('Lock de bootstrap perdido; cobertura não concluída.');
    }
    transaction.update(coverageRef, {
      status: 'complete', attestationVersion: 1, legacyProfileCount: 0, indexedLegacyProfileCount: 0,
      collisionCount: 0, unresolvedCount: 0, writersBlocked: true, inventoryReconciled: true,
      inventoryDigest: digest, completedAt: new Date(), maintenanceLock: null,
      bootstrapOperation: { ...coverage.data().bootstrapOperation, status: 'complete', completedAt: new Date() },
      lastMaintenance: { ...coverage.data().maintenanceLock, status: 'complete', completedAt: new Date() },
    });
  });
  return { uid: user.uid, status: 'complete' };
}

async function main() {
  const parsed = parseBootstrapArgs(process.argv.slice(2));
  const credential = await readCredential(process.env);
  validateAdminEnvironment(process.env, credential);
  const keyConfig = parsed.operation === 'verify-hmac-rotation'
    ? null
    : validateBootstrapEnvironment(process.env, credential);
  const { cert, getApps, initializeApp, deleteApp } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');
  const { getFirestore } = await import('firebase-admin/firestore');
  if (getApps().length) throw new Error('Instância Firebase Admin preexistente detectada; processo isolado obrigatório.');
  const app = initializeApp({ projectId: HOMOLOG_PROJECT_ID, credential: cert(credential) }, `homolog-bootstrap-${randomUUID()}`);
  try {
    const auth = getAuth(app);
    const db = getFirestore(app);
    if (parsed.operation === 'verify-hmac-rotation') {
      const result = await verifyHmacRotationFirebaseState({ auth, db });
      console.log(JSON.stringify(result));
      return;
    }
    if (!parsed.writes) {
      await getAuthProjectConfiguration(auth, app);
      const snapshot = await inventory(auth, db);
      console.log(JSON.stringify(createDryRunReport(snapshot)));
      return;
    }
    const ownerId = `homolog-identity-bootstrap:${randomUUID()}`;
    const owner = { ownerId, runId: randomUUID(), operation: 'identity_bootstrap' };
    if (parsed.operation === 'initialize-coverage') {
      const result = await initializeCoverage({ db, auth, keyConfig, owner, confirmation: true });
      console.log(JSON.stringify({ projectId: HOMOLOG_PROJECT_ID, operationId: result.operationId, status: 'coverage_locked' }));
      return;
    }
    const apiKey = parsed.operation === 'start-root'
      ? String(process.env.NEXUS_HOMOLOG_FIREBASE_WEB_API_KEY || '').trim()
      : '';
    if (parsed.operation === 'start-root' && !apiKey) {
      throw new Error('Web API key pública de homologação ausente; nenhuma conta Auth será criada.');
    }
    const coverage = (await identityCoverageReference(db).get()).data();
    const storedOwner = coverage?.maintenanceLock?.ownerId || coverage?.bootstrapOperation?.ownerId;
    const storedRunId = coverage?.bootstrapOperation?.runId;
    if (!storedOwner || !storedRunId) throw new Error('Bootstrap não iniciado; cobertura permanece sem alteração.');
    const resumedOwner = { ownerId: storedOwner, runId: storedRunId, operation: 'identity_bootstrap' };
    const email = String(process.env.NEXUS_HOMOLOG_ROOT_EMAIL || '').trim();
    if (!email) throw new Error('E-mail operacional Root ausente; informe somente por ambiente seguro, nunca por argumento.');
    const result = parsed.operation === 'start-root'
      ? await startRoot({ auth, db, keyConfig, owner: resumedOwner, apiKey, email })
      : await finalizeRoot({ auth, db, keyConfig, owner: resumedOwner, email });
    console.log(JSON.stringify({ projectId: HOMOLOG_PROJECT_ID, operation: parsed.operation, status: result.status }));
  } catch {
    throw namespacedError();
  } finally {
    await deleteApp(app);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Bootstrap interrompido.');
    process.exitCode = 1;
  });
}

export const bootstrapInternals = Object.freeze({
  AUTH_CONFIG_BASE,
  assertEmptyInitialInventory,
  assertHmacRotationPreconditions,
  assertPublicSignupFrozen,
  assertRootAccountReady,
  createDryRunReport,
  exchangeCustomToken,
  assertRootSetupWindow,
  getAuthProjectConfiguration,
  inventoryDigest,
  validateBootstrapEnvironment,
  validateAdminEnvironment,
  verifyHmacRotationFirebaseState,
});
