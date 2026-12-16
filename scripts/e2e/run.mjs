import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertLocalEmulatorArtifacts,
  attachRedactedOutput,
  parseHarnessOptions,
  removeOwnedSandbox as removeOwnedSandboxSafely,
  stopOwnedChild,
} from './harness-utils.mjs';

const PROJECT_ID = 'demo-nexus-e2e';
const IDENTITY_HMAC_SECRET = randomBytes(32).toString('base64url');
const AUTH_HOST = '127.0.0.1';
const AUTH_PORT = 9099;
const FIRESTORE_HOST = '127.0.0.1';
const FIRESTORE_PORT = 8080;
const VERCEL_HOST = '127.0.0.1';
const VERCEL_PORT = 4178;
const RUN_ID = randomUUID();
const HARNESS_OPTIONS = parseHarnessOptions(process.argv.slice(2));
const CONCURRENCY_RUNS = HARNESS_OPTIONS.skipConcurrency ? '0' : '10';
const BOOTSTRAP_ONLY = HARNESS_OPTIONS.bootstrapOnly;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIREBASE_CACHE = path.join(os.homedir(), '.cache', 'firebase', 'emulators');
const PORTS = [
  [AUTH_HOST, AUTH_PORT, 'Firebase Auth Emulator'],
  [FIRESTORE_HOST, FIRESTORE_PORT, 'Firestore Emulator'],
  ['127.0.0.1', 4400, 'Firebase Emulator Hub'],
  ['127.0.0.1', 4500, 'Firebase Emulator Logging'],
  ['127.0.0.1', 9150, 'Firestore Emulator WebSocket'],
  [VERCEL_HOST, VERCEL_PORT, 'Vercel Dev'],
  ['127.0.0.1', 4782, 'Vercel Queues'],
  ['127.0.0.1', 4783, 'Vercel Runtime Cache'],
  ['127.0.0.1', 4784, 'Vercel Schedules'],
];
const SENSITIVE_ENV = [
  'FIREBASE_SERVICE_ACCOUNT_JSON', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_APPLICATION_CREDENTIALS_JSON',
  'GOOGLE_CLOUD_KEYFILE_JSON', 'GCLOUD_KEYFILE', 'VERCEL_TOKEN',
];

let sandboxRoot;
let sandboxHome;
let sandboxOwnerMarker;
let childProcesses = [];
let stopping = false;
let shutdownPromise;
let credentialBroker;
let processesStopped = true;

function fail(message) {
  throw new Error(message);
}

function validateParentEnvironment() {
  for (const name of SENSITIVE_ENV) {
    if (process.env[name]) fail(`Execução abortada: variável sensível/incompatível presente (${name}).`);
  }
  const expected = new Map([
    ['FIREBASE_PROJECT_ID', PROJECT_ID], ['VITE_FIREBASE_PROJECT_ID', PROJECT_ID],
    ['VITE_FIREBASE_AUTH_DOMAIN', AUTH_HOST], ['GCLOUD_PROJECT', PROJECT_ID],
    ['GOOGLE_CLOUD_PROJECT', PROJECT_ID],
    ['FIREBASE_AUTH_EMULATOR_HOST', `${AUTH_HOST}:${AUTH_PORT}`],
    ['FIRESTORE_EMULATOR_HOST', `${FIRESTORE_HOST}:${FIRESTORE_PORT}`],
    ['VITE_AUTH_EMULATOR_URL', `http://${AUTH_HOST}:${AUTH_PORT}`],
    ['VITE_FIRESTORE_EMULATOR_HOST', FIRESTORE_HOST],
    ['VITE_FIRESTORE_EMULATOR_PORT', String(FIRESTORE_PORT)],
    ['FIREBASE_DATABASE_EMULATOR_HOST', '127.0.0.1:9000'],
    ['FIREBASE_STORAGE_EMULATOR_HOST', '127.0.0.1:9199'],
  ]);
  for (const [name, value] of expected) {
    if (process.env[name] && process.env[name] !== value) {
      fail(`Execução abortada: configuração incompatível em ${name}.`);
    }
  }
  for (const name of Object.keys(process.env)) {
    if (/^(FIREBASE|GOOGLE|GCLOUD)_.+(PRIVATE_KEY|SERVICE_ACCOUNT|CREDENTIALS|KEYFILE)$/i.test(name) && process.env[name]) {
      fail(`Execução abortada: variável de credencial não permitida (${name}).`);
    }
  }
}

function within(parent, candidate) {
  const rel = path.relative(parent, candidate);
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}

function excluded(relativePath, entry) {
  const name = entry.name.toLowerCase();
  const parts = relativePath.split(path.sep).map((part) => part.toLowerCase());
  if (['.git', '.vercel', '.firebase', '.codex', '.agents', 'node_modules', 'dist', 'coverage', '.vite', 'test-results', 'playwright-report', 'firebase.json'].includes(name)) return true;
  if (name.startsWith('.env') || name === '.firebaserc' || name === '.npmrc') return true;
  if (name === 'service-account.json' || name === 'serviceaccountkey.json' || name.includes('credential')) return true;
  if (/\.(pem|p12|pfx|key|keystore)$/i.test(name)) return true;
  if (name === 'firebase-debug.log' || name === 'firestore-debug.log' || name === 'ui-debug.log') return true;
  if (parts.includes('scripts') && name.endsWith('.json')) return true;
  return false;
}

async function copySanitizedTree(source, destination, relative = '') {
  await mkdir(destination, { recursive: true });
  const entries = await readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    const childRelative = relative ? path.join(relative, entry.name) : entry.name;
    if (excluded(childRelative, entry)) continue;
    const sourcePath = path.join(source, entry.name);
    const destinationPath = path.join(destination, entry.name);
    const info = await lstat(sourcePath);
    if (info.isSymbolicLink()) continue;
    if (info.isDirectory()) await copySanitizedTree(sourcePath, destinationPath, childRelative);
    else if (info.isFile()) await copyFile(sourcePath, destinationPath);
  }
}

async function configureIsolatedViteCaches(projectCopy) {
  for (const configName of ['vite.config.js', 'vitest.config.js']) {
    const configPath = path.join(projectCopy, configName);
    const originalPath = path.join(projectCopy, configName.replace('.js', '.e2e-original.js'));
    if (!(await exists(configPath))) continue;
    await rename(configPath, originalPath);
    await writeFile(configPath, [
      `import original from './${path.basename(originalPath)}';`,
      "import { mergeConfig } from 'vite';",
      'export default mergeConfig(original, { cacheDir: process.env.NEXUS_E2E_VITE_CACHE_DIR });',
      '',
    ].join('\n'), { flag: 'wx' });
  }
}

async function prepareSandbox() {
  const sourceNodeModules = path.join(ROOT, 'node_modules');
  const firestoreJar = path.join(FIREBASE_CACHE, 'cloud-firestore-emulator-v1.22.0.jar');
  if (!(await exists(sourceNodeModules))) fail('node_modules não está disponível; a harness não instalará dependências.');
  if (!(await exists(firestoreJar))) fail('Firestore Emulator v1.22.0 não está no cache esperado; nenhum download será iniciado.');

  const sourceFirebaseConfig = path.join(ROOT, 'firebase.json');
  if (!(await exists(sourceFirebaseConfig))) fail('firebase.json local ausente; configuração do Emulator não pode ser comprovada.');
  const originalConfig = JSON.parse(await readFile(sourceFirebaseConfig, 'utf8'));
  const rulesPath = originalConfig?.firestore?.rules;
  if (typeof rulesPath !== 'string' || path.isAbsolute(rulesPath) || !within(ROOT, path.resolve(ROOT, rulesPath))) {
    fail('Configuração local de Firestore Rules ausente ou fora do workspace.');
  }

  sandboxRoot = await mkdtemp(path.join(os.tmpdir(), 'nexus-crm-e2e-'));
  if (!within(os.tmpdir(), sandboxRoot) || !path.basename(sandboxRoot).startsWith('nexus-crm-e2e-')) {
    fail('Caminho temporário fora do isolamento esperado.');
  }
  sandboxHome = path.join(sandboxRoot, '.runtime-home');
  const marker = { projectId: PROJECT_ID, runId: RUN_ID, sandboxRoot };
  sandboxOwnerMarker = path.join(os.tmpdir(), `${path.basename(sandboxRoot)}.owner.json`);
  try {
    await writeFile(sandboxOwnerMarker, JSON.stringify(marker), { flag: 'wx' });
  } catch (error) {
    await rm(sandboxRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }).catch(() => {});
    throw error;
  }
  await mkdir(sandboxHome, { recursive: true });

  const projectCopy = path.join(sandboxRoot, 'project');
  await copySanitizedTree(ROOT, projectCopy);
  // The junction is retained for dependency resolution; writable tool caches are redirected below.
  await symlink(sourceNodeModules, path.join(projectCopy, 'node_modules'), 'junction');
  await configureIsolatedViteCaches(projectCopy);

  const firebaseConfig = {
    firestore: { rules: rulesPath },
    emulators: {
      host: '127.0.0.1',
      auth: { host: AUTH_HOST, port: AUTH_PORT },
      firestore: { host: FIRESTORE_HOST, port: FIRESTORE_PORT },
      hub: { host: '127.0.0.1', port: 4400 },
      logging: { host: '127.0.0.1', port: 4500 },
      ui: { enabled: false, host: '127.0.0.1', port: 4000 },
    },
  };
  await writeFile(path.join(projectCopy, 'firebase.json'), `${JSON.stringify(firebaseConfig, null, 2)}\n`, { flag: 'wx' });
  await writeFile(path.join(projectCopy, '.nexus-e2e-run.json'), JSON.stringify(marker), { flag: 'wx' });

  const vercelConfigPath = path.join(projectCopy, 'vercel.json');
  if (await exists(vercelConfigPath)) {
    const vercelConfig = JSON.parse(await readFile(vercelConfigPath, 'utf8'));
    delete vercelConfig.rewrites;
    await writeFile(vercelConfigPath, `${JSON.stringify(vercelConfig, null, 2)}\n`);
  }
  for (const forbiddenName of ['.env', '.env.local', '.env.emulator', '.vercel', '.firebaserc', 'scripts/service-account.json']) {
    if (await exists(path.join(projectCopy, forbiddenName))) {
      fail(`Arquivo local sensível encontrado na cópia temporária (${forbiddenName}).`);
    }
  }
  return projectCopy;
}

async function exists(filePath) {
  try { await lstat(filePath); return true; } catch { return false; }
}

async function startCredentialBroker() {
  const server = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/token') {
      response.writeHead(404).end();
      return;
    }
    let bodySize = 0;
    request.on('data', (chunk) => {
      bodySize += chunk.length;
      if (bodySize > 1024 * 1024) request.destroy();
    });
    request.on('end', () => {
      if (response.destroyed) return;
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify({ access_token: `demo-nexus-e2e-${RUN_ID}`, expires_in: 3600, token_type: 'Bearer' }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  credentialBroker = server;
  return `http://127.0.0.1:${server.address().port}/token`;
}

function createSyntheticCredential(tokenUri) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return JSON.stringify({
    type: 'service_account',
    project_id: PROJECT_ID,
    private_key_id: RUN_ID.replaceAll('-', ''),
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    client_email: `e2e-emulator@${PROJECT_ID}.iam.gserviceaccount.com`,
    client_id: '000000000000000000000',
    auth_uri: 'http://127.0.0.1:9099',
    token_uri: tokenUri,
    auth_provider_x509_cert_url: 'http://127.0.0.1:9099',
  });
}

function requireFile(filePath) {
  return readFileSync(filePath, 'utf8');
}

function buildChildConfiguration(projectCopy, syntheticCredential) {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR;
  const appData = process.env.APPDATA;
  if (!systemRoot || !appData) fail('Windows SystemRoot ou diretório global do npm não pôde ser determinado.');

  const globalModules = path.join(appData, 'npm', 'node_modules');
  const firebasePackage = path.join(globalModules, 'firebase-tools');
  const vercelPackage = path.join(globalModules, 'vercel');
  const firebaseMetadata = JSON.parse(requireFile(path.join(firebasePackage, 'package.json')));
  const vercelMetadata = JSON.parse(requireFile(path.join(vercelPackage, 'package.json')));
  const firebaseEntry = typeof firebaseMetadata.bin === 'string' ? firebaseMetadata.bin : firebaseMetadata.bin?.firebase;
  const vercelEntry = typeof vercelMetadata.bin === 'string' ? vercelMetadata.bin : vercelMetadata.bin?.vercel;
  if (!firebaseEntry || !vercelEntry) fail('Entradas locais da Firebase CLI ou Vercel CLI não foram encontradas.');
  assertLocalEmulatorArtifacts({
    firestoreJarPath: path.join(FIREBASE_CACHE, 'cloud-firestore-emulator-v1.22.0.jar'),
    authEmulatorEntryPath: path.join(firebasePackage, 'lib', 'emulator', 'auth', 'server.js'),
  });

  const javaLookup = spawnSync(path.join(systemRoot, 'System32', 'where.exe'), ['java.exe'], {
    encoding: 'utf8', windowsHide: true,
  });
  const javaPath = String(javaLookup.stdout || '').split(/\r?\n/).map((value) => value.trim())
    .find((candidate) => candidate && existsSync(candidate));
  if (!javaPath) fail('Java não pôde ser localizado; nenhum componente será instalado.');
  const javaBin = path.dirname(javaPath);
  const javaHome = path.basename(javaBin).toLowerCase() === 'bin' ? path.dirname(javaBin) : javaBin;
  const temp = path.join(sandboxRoot, 'tmp');
  const viteCacheDir = path.join(projectCopy, '.e2e-cache', 'vite');
  const globalConfig = path.join(sandboxRoot, '.vercel-global');
  const vercelCli = path.join(vercelPackage, vercelEntry);
  const baseEnv = {
    PATH: [path.dirname(process.execPath), path.join(appData, 'npm'), javaBin, path.join(systemRoot, 'System32'), systemRoot].join(path.delimiter),
    SystemRoot: systemRoot,
    WINDIR: systemRoot,
    COMSPEC: path.join(systemRoot, 'System32', 'cmd.exe'),
    JAVA_HOME: javaHome,
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    TEMP: temp,
    TMP: temp,
    HOME: sandboxHome,
    USERPROFILE: sandboxHome,
    APPDATA: path.join(sandboxHome, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(sandboxHome, 'AppData', 'Local'),
    XDG_CONFIG_HOME: path.join(sandboxHome, '.config'),
    CI: 'true',
    NEXUS_E2E_VERCEL_CLI: vercelCli,
    NEXUS_E2E_VERCEL_GLOBAL_CONFIG: globalConfig,
    NEXUS_E2E_VITE_CACHE_DIR: viteCacheDir,
    NEXUS_E2E_CONCURRENCY_RUNS: CONCURRENCY_RUNS,
    NEXUS_E2E_BOOTSTRAP_ONLY: BOOTSTRAP_ONLY ? '1' : '0',
    NEXUS_E2E_PLAYWRIGHT_FAILED_SCENARIO: HARNESS_OPTIONS.playwrightFailedScenario ? '1' : '0',
  };
  const localRuntime = {
    FIREBASE_PROJECT_ID: PROJECT_ID,
    GCLOUD_PROJECT: PROJECT_ID,
    GOOGLE_CLOUD_PROJECT: PROJECT_ID,
    FIREBASE_AUTH_EMULATOR_HOST: `${AUTH_HOST}:${AUTH_PORT}`,
    FIRESTORE_EMULATOR_HOST: `${FIRESTORE_HOST}:${FIRESTORE_PORT}`,
    FIREBASE_SERVICE_ACCOUNT_JSON: syntheticCredential,
    NEXUS_IDENTITY_HMAC_SECRET: IDENTITY_HMAC_SECRET,
    NEXUS_IDENTITY_HMAC_KEY_VERSION: '2',
    GOOGLE_APPLICATION_CREDENTIALS: path.join(sandboxHome, 'e2e-admin-credentials.json'),
    NEXUS_E2E_SYNTHETIC_CREDENTIALS_PATH: path.join(sandboxHome, 'e2e-admin-credentials.json'),
    NEXUS_E2E_SANDBOX_ROOT: sandboxRoot,
    E2E_PROJECT_ID: PROJECT_ID,
    E2E_AUTH_HOST: AUTH_HOST,
    E2E_AUTH_PORT: String(AUTH_PORT),
    E2E_FIRESTORE_HOST: FIRESTORE_HOST,
    E2E_FIRESTORE_PORT: String(FIRESTORE_PORT),
    E2E_BASE_URL: `http://${VERCEL_HOST}:${VERCEL_PORT}`,
    E2E_RUN_ID: RUN_ID,
    PLAYWRIGHT_BROWSERS_PATH: '0',
    NEXUS_E2E_VITE_CACHE_DIR: viteCacheDir,
  };
  return {
    firebaseCli: path.join(firebasePackage, firebaseEntry),
    vercelVersion: vercelMetadata.version,
    firebaseEnv: {
      ...baseEnv,
      ...localRuntime,
      FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true',
      FIREBASE_EMULATORS_PATH: FIREBASE_CACHE,
    },
    globalConfig,
    baseEnv,
  };
}

async function assertPortsFree() {
  for (const [host, port, label] of PORTS) {
    await new Promise((resolve, reject) => {
      const server = net.createServer();
      server.once('error', (error) => {
        if (error.code === 'EADDRINUSE') reject(new Error(`${label} não será iniciado: ${host}:${port} já está ocupado.`));
        else reject(error);
      });
      server.listen(port, host, () => server.close((error) => error ? reject(error) : resolve()));
    });
  }
}

function startProcess(name, executable, args, cwd, env) {
  const child = spawn(executable, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.once('close', () => { child.closed = true; });
  child.label = name;
  childProcesses.push(child);
  attachRedactedOutput(name, child.stdout, process.stdout);
  attachRedactedOutput(name, child.stderr, process.stderr);
  child.on('error', (error) => process.stderr.write(`[${name}] falha ao iniciar: ${error.message}\n`));
  return child;
}

async function stopProcesses() {
  if (stopping) return shutdownPromise;
  stopping = true;
  shutdownPromise = (async () => {
    for (const child of [...childProcesses].reverse()) {
      const stopped = await stopOwnedChild(child, {
        terminateGracefully: (pid) => process.platform === 'win32'
          ? terminateOwnedWindowsTree(pid, false)
          : child.kill('SIGTERM'),
        terminateTree: (pid) => terminateOwnedWindowsTree(pid, true),
      });
      if (!stopped) {
        processesStopped = false;
        process.stderr.write('[cleanup] owned process ' + child.pid + ' did not confirm shutdown; sandbox preserved.\n');
      }
    }
    childProcesses = [];
  })();
  return shutdownPromise;
}

function terminateOwnedWindowsTree(pid, force) {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const taskkill = path.join(systemRoot, 'System32', 'taskkill.exe');
  const args = ['/PID', String(pid), '/T', ...(force ? ['/F'] : [])];
  const result = spawnSync(taskkill, args, {
    encoding: 'utf8', windowsHide: true,
    env: { SystemRoot: systemRoot, WINDIR: systemRoot, PATH: path.join(systemRoot, 'System32') },
  });
  if (result.error || result.status !== 0 || force) {
    try { process.kill(pid, force ? 'SIGKILL' : 'SIGTERM'); }
    catch (error) {
      if (error?.code !== 'ESRCH') {
        process.stderr.write('[cleanup] direct stop failed for owned process ' + pid + ': ' + (error?.code || 'error') + '\n');
      }
    }
  }
}

function findListeningPorts() {
  if (process.platform !== 'win32') return [];
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const result = spawnSync(path.join(systemRoot, 'System32', 'netstat.exe'), ['-ano', '-p', 'tcp'], {
    encoding: 'utf8', windowsHide: true,
    env: { SystemRoot: systemRoot, WINDIR: systemRoot, PATH: path.join(systemRoot, 'System32') },
  });
  if (result.status !== 0) return [];
  const ports = new Set(PORTS.map(([, port]) => port));
  return String(result.stdout || '').split(/\r?\n/).flatMap((line) => {
    const match = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)$/i);
    return match && ports.has(Number(match[1])) ? [{ port: Number(match[1]), pid: Number(match[2]) }] : [];
  });
}

function reportResidualListeners() {
  const listeners = findListeningPorts();
  if (!listeners.length) return false;
  const details = listeners.map(({ port, pid }) => `127.0.0.1:${port} (PID ${pid})`).join(', ');
  console.error(`[cleanup] listener permaneceu após emulators:exec: ${details}. Nenhum processo independente foi encerrado.`);
  return true;
}

async function removeCurrentSandbox() {
  if (!processesStopped) return;
  if (!sandboxRoot || !sandboxOwnerMarker) return;
  const result = await removeOwnedSandboxSafely({
    sandboxRoot,
    markerPath: sandboxOwnerMarker,
    runId: RUN_ID,
    projectId: PROJECT_ID,
  });
  if (!result.removed && result.reason !== 'marcador-ou-copia-ausente') {
    console.error(`[cleanup] cópia temporária preservada (${result.reason}) em ${result.path || sandboxRoot}.`);
  } else if (result.removed && result.reason === 'marcador-residual') {
    console.error(`[cleanup] cópia removida; owner marker residual (${result.markerError}) em ${result.markerPath}.`);
  }
}

async function main() {
  validateParentEnvironment();
  await assertPortsFree();
  const projectCopy = await prepareSandbox();
  const tokenUri = await startCredentialBroker();
  const syntheticCredential = createSyntheticCredential(tokenUri);
  await writeFile(path.join(sandboxHome, 'e2e-admin-credentials.json'), syntheticCredential, { flag: 'wx', mode: 0o600 });
  const config = buildChildConfiguration(projectCopy, syntheticCredential);
  for (const directory of [
    config.baseEnv.TEMP,
    config.baseEnv.APPDATA,
    config.baseEnv.LOCALAPPDATA,
    config.baseEnv.XDG_CONFIG_HOME,
    config.globalConfig,
    path.dirname(config.baseEnv.NEXUS_E2E_VITE_CACHE_DIR),
  ]) await mkdir(directory, { recursive: true });

  const updateCache = path.join(config.baseEnv.LOCALAPPDATA, 'com.vercel.cli', 'Cache', 'package-updates', 'vercel-latest.json');
  await mkdir(path.dirname(updateCache), { recursive: true });
  await writeFile(updateCache, JSON.stringify({
    expireAt: Date.now() + 24 * 60 * 60 * 1000,
    notifyAt: Date.now() + 24 * 60 * 60 * 1000,
    version: config.vercelVersion,
  }), { flag: 'wx' });

  console.log(`Projeto Firebase isolado: ${PROJECT_ID}`);
  console.log(`Cópia temporária desta execução: ${projectCopy}`);
  console.log('Emulators: 127.0.0.1:9099 e 127.0.0.1:8080; Vercel Dev: 127.0.0.1:4178.');

  const innerCommand = `"${process.execPath}" "${path.join(projectCopy, 'scripts/e2e/execute.mjs')}"`;
  const firebase = startProcess('firebase-emulators-exec', process.execPath, [
    config.firebaseCli,
    'emulators:exec',
    '--only', 'auth,firestore',
    '--project', PROJECT_ID,
    '--config', path.join(projectCopy, 'firebase.json'),
    '--non-interactive',
    innerCommand,
  ], projectCopy, config.firebaseEnv);
  firebase.once('exit', (code, signal) => {
    console.log(`[firebase-emulators-exec] processo principal encerrou (exit: ${code ?? 'null'}, sinal: ${signal || 'nenhum'}).`);
  });
  firebase.once('close', (code, signal) => {
    console.log(`[firebase-emulators-exec] streams encerrados (close: ${code ?? 'null'}, sinal: ${signal || 'nenhum'}).`);
  });
  const exitCode = await new Promise((resolve) => {
    if (firebase.exitCode !== null) return resolve(firebase.exitCode);
    firebase.once('error', () => resolve(1));
    firebase.once('close', (code, signal) => resolve(signal ? 1 : (code ?? 1)));
  });
  if (exitCode !== 0) {
    process.exitCode = exitCode;
    console.error(`Firebase emulators:exec terminou com código ${exitCode}.`);
  }
  if (reportResidualListeners()) {
    process.exitCode = process.exitCode || 1;
    processesStopped = false;
  }
}

process.once('SIGINT', () => { process.exitCode = 130; void stopProcesses(); });
process.once('SIGTERM', () => { process.exitCode = 143; void stopProcesses(); });

try {
  await main();
} catch (error) {
  console.error(`Harness E2E abortada: ${error?.message || 'erro interno'}`);
  process.exitCode = 1;
} finally {
  console.log('[cleanup] encerrando processos da harness.');
  await stopProcesses();
  console.log('[cleanup] processos encerrados.');
  if (credentialBroker?.listening) {
    credentialBroker.closeAllConnections?.();
    await new Promise((resolve) => credentialBroker.close(resolve));
  }
  console.log('[cleanup] broker de credenciais encerrado.');
  if (reportResidualListeners()) {
    process.exitCode = process.exitCode || 1;
    processesStopped = false;
  }
  await removeCurrentSandbox();
  console.log('[cleanup] sandbox processado.');
}
