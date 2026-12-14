import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { initializeApp as initializeClientApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
} from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';

export const LOCAL_FIREBASE_PROJECT_ID = 'demo-nexus-e2e';

const FIRESTORE_HOST = '127.0.0.1';
const FIRESTORE_PORT = 8080;
const FIRESTORE_EMULATOR_ADDRESS = `${FIRESTORE_HOST}:${FIRESTORE_PORT}`;
const AUTH_HOST = '127.0.0.1';
const AUTH_PORT = 9099;
const AUTH_EMULATOR_ADDRESS = `${AUTH_HOST}:${AUTH_PORT}`;
const AUTH_EMULATOR_URL = `http://${AUTH_EMULATOR_ADDRESS}`;
const SYNTHETIC_TEST_PROJECTS = new Set([
  LOCAL_FIREBASE_PROJECT_ID,
  'nexus-provisionamento-emulator-test',
  'nexus-crm-convites-emulator-test',
]);
const EXTERNAL_CREDENTIAL_ENV = [
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS_JSON',
  'GOOGLE_CLOUD_KEYFILE_JSON',
  'GOOGLE_CLOUD_CREDENTIALS',
  'GOOGLE_OAUTH_ACCESS_TOKEN',
  'CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE',
  'GCLOUD_KEYFILE',
];
const PROXY_ENV = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'];

function exigirIgual(env, nome, esperado) {
  const valor = String(env[nome] || '').trim();
  if (valor !== esperado) {
    throw new Error(`${nome} deve ser exatamente ${esperado}; conexões remotas não são permitidas.`);
  }
}

function exigirProjetoSintetico(projectId) {
  const valor = String(projectId || '').trim();
  if (!SYNTHETIC_TEST_PROJECTS.has(valor)) {
    throw new Error('Projeto Firebase não autorizado. Use somente um ID sintético explicitamente aprovado.');
  }
  return valor;
}

function validarFirebaseConfig(env) {
  const raw = String(env.FIREBASE_CONFIG || '').trim();
  if (!raw) return;

  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw new Error('FIREBASE_CONFIG deve ser JSON local verificável; configuração opaca foi recusada.');
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('FIREBASE_CONFIG inválido; configuração não local foi recusada.');
  }

  const configuredProject = String(config.projectId || config.project_id || '').trim();
  if (configuredProject && !SYNTHETIC_TEST_PROJECTS.has(configuredProject)) {
    throw new Error('FIREBASE_CONFIG aponta para um projeto não autorizado.');
  }

  const emulators = config.emulators || {};
  for (const [name, host, port] of [
    ['firestore', FIRESTORE_HOST, FIRESTORE_PORT],
    ['auth', AUTH_HOST, AUTH_PORT],
  ]) {
    const emulator = emulators[name];
    if (!emulator) continue;
    if (emulator.host && emulator.host !== host) {
      throw new Error(`FIREBASE_CONFIG emulators.${name}.host deve ser ${host}.`);
    }
    if (emulator.port !== undefined && Number(emulator.port) !== port) {
      throw new Error(`FIREBASE_CONFIG emulators.${name}.port deve ser ${port}.`);
    }
  }

  for (const endpointName of ['databaseURL', 'databaseUrl', 'storageBucket']) {
    const endpoint = String(config[endpointName] || '').trim();
    if (endpoint) {
      const cliDemoDatabaseUrl = `https://${LOCAL_FIREBASE_PROJECT_ID}.firebaseio.com`;
      const isExactCliDemoConfig =
        Object.keys(config).sort().join(',') === 'databaseURL,projectId,storageBucket' &&
        config.projectId === LOCAL_FIREBASE_PROJECT_ID &&
        config.storageBucket === `${LOCAL_FIREBASE_PROJECT_ID}.appspot.com`;
      if (
        (endpointName === 'databaseURL' || endpointName === 'databaseUrl') &&
        isExactCliDemoConfig &&
        String(env.GCLOUD_PROJECT || '').trim() === LOCAL_FIREBASE_PROJECT_ID &&
        endpoint === cliDemoDatabaseUrl
      ) {
        // firebase emulators:exec synthesizes this URL when GCLOUD_PROJECT is set
        // and no FIREBASE_CONFIG was supplied. The demo- project has no remote
        // resources; keep rejecting every other non-loopback database endpoint.
        continue;
      }
      if (endpointName === 'storageBucket' && SYNTHETIC_TEST_PROJECTS.has(configuredProject) &&
          [ `${configuredProject}.appspot.com`, `${configuredProject}.firebasestorage.app` ].includes(endpoint)) {
        continue;
      }
      let parsed;
      try { parsed = new URL(endpoint); } catch {
        throw new Error(`FIREBASE_CONFIG contém endpoint não verificável (${endpointName}).`);
      }
      if (parsed.hostname !== '127.0.0.1') {
        throw new Error(`FIREBASE_CONFIG contém endpoint remoto (${endpointName}); operação recusada.`);
      }
    }
  }
}

function validarCredencialSinteticaE2E(env, projectId, cwd = process.cwd()) {
  let credential;
  try {
    credential = JSON.parse(String(env.FIREBASE_SERVICE_ACCOUNT_JSON || ''));
  } catch {
    throw new Error('Credencial Admin E2E sintética inválida.');
  }

  let tokenUri;
  try {
    tokenUri = new URL(credential?.token_uri || '');
  } catch {
    throw new Error('URL do broker OAuth E2E inválida; somente loopback é permitido.');
  }

  if (
    credential?.type !== 'service_account' ||
    credential.project_id !== LOCAL_FIREBASE_PROJECT_ID ||
    projectId !== LOCAL_FIREBASE_PROJECT_ID ||
    credential.client_email !== `e2e-emulator@${LOCAL_FIREBASE_PROJECT_ID}.iam.gserviceaccount.com` ||
    typeof credential.private_key !== 'string' ||
    !credential.private_key.includes('BEGIN PRIVATE KEY') ||
    tokenUri.protocol !== 'http:' ||
    tokenUri.hostname !== '127.0.0.1' ||
    !tokenUri.port ||
    tokenUri.pathname !== '/token'
  ) {
    throw new Error('Credencial Admin E2E não corresponde ao projeto sintético e broker loopback autorizados.');
  }

  const sandboxRoot = String(env.NEXUS_E2E_SANDBOX_ROOT || '').trim();
  const credentialPath = String(env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  const declaredCredentialPath = String(env.NEXUS_E2E_SYNTHETIC_CREDENTIALS_PATH || '').trim();
  const expectedCredentialPath = path.join(sandboxRoot, '.runtime-home', 'e2e-admin-credentials.json');
  if (
    !sandboxRoot ||
    path.resolve(credentialPath) !== path.resolve(expectedCredentialPath) ||
    path.resolve(declaredCredentialPath) !== path.resolve(expectedCredentialPath)
  ) {
    throw new Error('Credencial Admin E2E não está isolada no sandbox temporário esperado.');
  }

  const markerPath = path.join(cwd, '.nexus-e2e-run.json');
  let marker;
  try {
    marker = JSON.parse(readFileSync(markerPath, 'utf8'));
  } catch {
    throw new Error('Marcador de execução E2E ausente ou inválido.');
  }
  if (
    marker?.projectId !== LOCAL_FIREBASE_PROJECT_ID ||
    marker?.runId !== env.NEXUS_E2E_RUN_ID ||
    path.resolve(String(marker?.sandboxRoot || '')) !== path.resolve(sandboxRoot)
  ) {
    throw new Error('Marcador E2E não corresponde ao sandbox/execução atual.');
  }

  return credential;
}

/**
 * Prova que a execução usa apenas o projeto sintético e os dois Emulators locais.
 * O projeto da CLI é sempre demo-nexus-e2e; projectId pode ser outro ID sintético
 * da allowlist para isolar os bancos usados por testes de integração.
 */
export function assertLocalEmulatorEnvironment({
  projectId = LOCAL_FIREBASE_PROJECT_ID,
  requireAuth = false,
  allowSyntheticE2ECredential = false,
  cwd = process.cwd(),
  env = process.env,
} = {}) {
  const authorizedProjectId = exigirProjetoSintetico(projectId);
  exigirIgual(env, 'GCLOUD_PROJECT', LOCAL_FIREBASE_PROJECT_ID);
  exigirIgual(env, 'FIRESTORE_EMULATOR_HOST', FIRESTORE_EMULATOR_ADDRESS);

  const firebaseProjectId = String(env.FIREBASE_PROJECT_ID || '').trim();
  if (firebaseProjectId && !SYNTHETIC_TEST_PROJECTS.has(firebaseProjectId)) {
    throw new Error('FIREBASE_PROJECT_ID aponta para um projeto não autorizado.');
  }
  if (authorizedProjectId === LOCAL_FIREBASE_PROJECT_ID && firebaseProjectId && firebaseProjectId !== authorizedProjectId) {
    throw new Error('FIREBASE_PROJECT_ID diverge do projeto sintético solicitado.');
  }

  for (const [name, expected] of [
    ['VITE_FIREBASE_PROJECT_ID', LOCAL_FIREBASE_PROJECT_ID],
    ['GOOGLE_CLOUD_PROJECT', LOCAL_FIREBASE_PROJECT_ID],
    ['CLOUDSDK_CORE_PROJECT', LOCAL_FIREBASE_PROJECT_ID],
    ['FIRESTORE_EMULATOR_HOST_IP', FIRESTORE_HOST],
    ['FIRESTORE_EMULATOR_PORT', String(FIRESTORE_PORT)],
    ['VITE_FIRESTORE_EMULATOR_HOST', FIRESTORE_HOST],
    ['VITE_FIRESTORE_EMULATOR_PORT', String(FIRESTORE_PORT)],
    ['FIREBASE_AUTH_EMULATOR_HOST', AUTH_EMULATOR_ADDRESS],
    ['FIREBASE_AUTH_EMULATOR_URL', AUTH_EMULATOR_URL],
  ]) {
    const value = String(env[name] || '').trim();
    if (value && value !== expected) {
      throw new Error(`${name} diverge da configuração loopback autorizada.`);
    }
  }

  if (requireAuth) exigirIgual(env, 'FIREBASE_AUTH_EMULATOR_HOST', AUTH_EMULATOR_ADDRESS);
  validarFirebaseConfig(env);

  for (const name of EXTERNAL_CREDENTIAL_ENV) {
    if (String(env[name] || '').trim()) {
      throw new Error(`${name} está presente; credenciais Admin externas não são permitidas.`);
    }
  }
  for (const name of PROXY_ENV) {
    if (String(env[name] || '').trim()) {
      throw new Error(`${name} está presente; proxies podem redirecionar tráfego e não são permitidos.`);
    }
  }

  const hasServiceAccountJson = Boolean(String(env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim());
  const hasApplicationCredentials = Boolean(String(env.GOOGLE_APPLICATION_CREDENTIALS || '').trim());
  if (hasServiceAccountJson || hasApplicationCredentials) {
    if (!allowSyntheticE2ECredential || !hasServiceAccountJson || !hasApplicationCredentials) {
      throw new Error('Credenciais de serviço só são permitidas no fluxo E2E sintético validado.');
    }
    validarCredencialSinteticaE2E(env, LOCAL_FIREBASE_PROJECT_ID, cwd);
  }

  for (const name of [
    'FIREBASE_DATABASE_EMULATOR_HOST',
    'FIREBASE_STORAGE_EMULATOR_HOST',
    'FIREBASE_FUNCTIONS_EMULATOR_HOST',
  ]) {
    if (String(env[name] || '').trim()) {
      throw new Error(`${name} não é usado por estes scripts e foi recusado por segurança.`);
    }
  }

  return Object.freeze({
    projectId: authorizedProjectId,
    firestoreHost: FIRESTORE_HOST,
    firestorePort: FIRESTORE_PORT,
    authHost: AUTH_HOST,
    authPort: AUTH_PORT,
    authUrl: AUTH_EMULATOR_URL,
  });
}

export function assertExplicitOperationConfirmation(
  args = process.argv.slice(2),
  flag = '--confirm-emulator-write'
) {
  if (!args.includes(flag)) {
    throw new Error(`Operação de escrita/destruição bloqueada; informe explicitamente ${flag}.`);
  }
}

// Compatibilidade com testes/utilitários que já usam o nome anterior.
export const assertExplicitDeleteConfirmation = assertExplicitOperationConfirmation;

/** Inicializa Admin SDK somente após validar projeto, Emulators e confirmação. */
export function initializeGuardedAdminApp({
  projectId = LOCAL_FIREBASE_PROJECT_ID,
  requireAuth = false,
  operation = 'write',
  confirmationFlag,
  args = process.argv.slice(2),
  allowSyntheticE2ECredential = false,
  useSyntheticE2ECredential = false,
  cwd = process.cwd(),
  env = process.env,
  name,
  sdk = { getApps, initializeApp },
} = {}) {
  const config = assertLocalEmulatorEnvironment({
    projectId,
    requireAuth,
    allowSyntheticE2ECredential,
    cwd,
    env,
  });
  if (!['read', 'write'].includes(operation)) {
    throw new Error('Inicialização Admin exige declarar operation como read ou write.');
  }
  if (operation === 'write' && (typeof confirmationFlag !== 'string' || !confirmationFlag.trim())) {
    throw new Error('Inicialização Admin exige uma flag explícita de autorização para acesso mutável.');
  }
  if (operation === 'write') assertExplicitOperationConfirmation(args, confirmationFlag);
  else if (confirmationFlag) throw new Error('Inicialização Admin de leitura não aceita flag de escrita.');

  const apps = sdk.getApps();
  if (apps.length) {
    throw new Error('Firebase Admin já foi inicializado antes do guard; execução recusada.');
  }

  const options = { projectId: config.projectId };
  if (useSyntheticE2ECredential) {
    if (!allowSyntheticE2ECredential || config.projectId !== LOCAL_FIREBASE_PROJECT_ID) {
      throw new Error('Credencial sintética somente pode inicializar o projeto E2E autorizado.');
    }
    const credentialData = validarCredencialSinteticaE2E(env, LOCAL_FIREBASE_PROJECT_ID, cwd);
    options.credential = cert(credentialData);
  }
  return name ? sdk.initializeApp(options, name) : sdk.initializeApp(options);
}

/** Inicializa Client SDK e conecta Auth/Firestore aos endpoints loopback fixos. */
export function initializeGuardedClientFirebase({
  requireAuth = false,
  operation,
  confirmationFlag,
  args = process.argv.slice(2),
  env = process.env,
  sdk = {
    initializeApp: initializeClientApp,
    getAuth,
    connectAuthEmulator,
    getFirestore,
    connectFirestoreEmulator,
  },
} = {}) {
  const config = assertLocalEmulatorEnvironment({ requireAuth, env });
  if (!['read', 'write'].includes(operation)) {
    throw new Error('Inicialização Client Firebase exige declarar operation como read ou write.');
  }
  if (operation === 'write') {
    if (typeof confirmationFlag !== 'string' || !confirmationFlag.trim()) {
      throw new Error('Operação Client Firebase mutável exige uma flag explícita de autorização.');
    }
    assertExplicitOperationConfirmation(args, confirmationFlag);
  } else if (confirmationFlag) {
    throw new Error('Leitura Client Firebase não aceita flag de escrita.');
  }
  const app = sdk.initializeApp({
    apiKey: 'demo-nexus-e2e-public-key',
    authDomain: LOCAL_FIREBASE_PROJECT_ID,
    projectId: config.projectId,
    storageBucket: `${config.projectId}.appspot.com`,
    messagingSenderId: '0',
    appId: '1:0:web:local-emulator-only',
  });

  let auth = null;
  if (requireAuth) {
    auth = sdk.getAuth(app);
    sdk.connectAuthEmulator(auth, config.authUrl, { disableWarnings: true });
  }

  const db = sdk.getFirestore(app);
  sdk.connectFirestoreEmulator(db, config.firestoreHost, config.firestorePort);
  return { app, auth, db, projectId: config.projectId };
}
