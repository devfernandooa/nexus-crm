import { spawn, spawnSync } from 'node:child_process';
import { lstat, readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { attachRedactedOutput, parseConcurrencyRuns, selectEnvironment, stopOwnedChild, validateSyntheticAdminCredential } from './harness-utils.mjs';

const PROJECT_ID = 'demo-nexus-e2e';
const HOST = '127.0.0.1';
const FIRESTORE_PORT = 8080;
const AUTH_PORT = 9099;
const VERCEL_PORT = 4178;
const VERCEL_AUX_PORTS = [4782, 4783, 4784];
const BASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const SANDBOX_ROOT = process.env.NEXUS_E2E_SANDBOX_ROOT;
const SYNTHETIC_CREDENTIALS_PATH = process.env.NEXUS_E2E_SYNTHETIC_CREDENTIALS_PATH;
const BASE_ENV_KEYS = [
  'PATH', 'SystemRoot', 'WINDIR', 'COMSPEC', 'JAVA_HOME', 'PATHEXT', 'TEMP', 'TMP',
  'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'CI',
];

let children = [];
let stopping = false;
let stopPromise;

function fail(message) {
  throw new Error(message);
}

function buildBaseEnv() {
  return selectEnvironment(process.env, BASE_ENV_KEYS);
}

async function validateRuntime() {
  const expected = {
    FIREBASE_PROJECT_ID: PROJECT_ID,
    GCLOUD_PROJECT: PROJECT_ID,
    GOOGLE_CLOUD_PROJECT: PROJECT_ID,
    FIREBASE_AUTH_EMULATOR_HOST: `${HOST}:${AUTH_PORT}`,
    FIRESTORE_EMULATOR_HOST: `${HOST}:${FIRESTORE_PORT}`,
    E2E_PROJECT_ID: PROJECT_ID,
    E2E_AUTH_HOST: HOST,
    E2E_AUTH_PORT: String(AUTH_PORT),
    E2E_FIRESTORE_HOST: HOST,
    E2E_FIRESTORE_PORT: String(FIRESTORE_PORT),
    E2E_BASE_URL: `http://${HOST}:${VERCEL_PORT}`,
  };
  for (const [name, value] of Object.entries(expected)) {
    if (process.env[name] !== value) fail(`Execução E2E abortada: ambiente local incompatível (${name}).`);
  }
  const identitySecret = process.env.NEXUS_IDENTITY_HMAC_SECRET;
  let identitySecretBytes;
  try { identitySecretBytes = Buffer.from(identitySecret || '', 'base64url'); } catch {}
  if (process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION !== '2' ||
      !identitySecret || identitySecretBytes?.length < 32 ||
      identitySecretBytes.toString('base64url') !== identitySecret) {
    fail('ExecuÃ§Ã£o E2E abortada: chave sintÃ©tica de identidade ausente ou invÃ¡lida.');
  }
  for (const name of ['FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY']) {
    if (process.env[name]) fail(`Execução E2E abortada: variável Admin externa presente (${name}).`);
  }
  if (!validateSyntheticAdminCredential(process.env.FIREBASE_SERVICE_ACCOUNT_JSON, PROJECT_ID, HOST)) {
    fail('Execução E2E abortada: credencial Admin sintética não comprovada.');
  }
  if (!SANDBOX_ROOT || !SYNTHETIC_CREDENTIALS_PATH ||
      path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS || '') !== path.resolve(SYNTHETIC_CREDENTIALS_PATH) ||
      path.dirname(path.resolve(SYNTHETIC_CREDENTIALS_PATH)) !== path.resolve(SANDBOX_ROOT, '.runtime-home')) {
    fail('Execução E2E abortada: credencial ADC sintética fora do sandbox esperado.');
  }
  const credentialStat = await lstat(SYNTHETIC_CREDENTIALS_PATH);
  const credentialFile = await readFile(SYNTHETIC_CREDENTIALS_PATH, 'utf8');
  if (!credentialStat.isFile() || credentialStat.isSymbolicLink() ||
      credentialFile !== process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
      !validateSyntheticAdminCredential(credentialFile, PROJECT_ID, HOST)) {
    fail('Execução E2E abortada: arquivo ADC sintético não comprovado.');
  }
  if (!process.env.NEXUS_E2E_VERCEL_CLI || !process.env.NEXUS_E2E_VERCEL_GLOBAL_CONFIG ||
      !process.env.NEXUS_E2E_VITE_CACHE_DIR) {
    fail('Execução E2E abortada: configuração local de Vercel/cache incompleta.');
  }
}

async function probePort(port) {
  await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, HOST, () => server.close((error) => error ? reject(error) : resolve()));
  });
}

async function assertVercelPortsFree() {
  for (const port of [VERCEL_PORT, ...VERCEL_AUX_PORTS]) {
    try { await probePort(port); } catch (error) {
      if (error?.code === 'EADDRINUSE') fail(`Vercel Dev não será iniciado: ${HOST}:${port} já está ocupado.`);
      throw error;
    }
  }
}

function startChild(name, executable, args, cwd, env) {
  const child = spawn(executable, args, {
    cwd,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.once('close', () => { child.closed = true; });
  child.label = name;
  children.push(child);
  attachRedactedOutput(name, child.stdout, process.stdout);
  attachRedactedOutput(name, child.stderr, process.stderr);
  child.on('error', (error) => process.stderr.write(`[${name}] falha ao iniciar: ${error.message}\n`));
  return child;
}

async function runForeground(name, executable, args, cwd, env) {
  const child = startChild(name, executable, args, cwd, env);
  return new Promise((resolve) => {
    child.once('error', () => resolve(1));
    child.once('close', (code, signal) => resolve(signal ? 1 : (code ?? 1)));
  });
}

function ensureRunning(child) {
  if (child.exitCode !== null) fail(`${child.label} encerrou inesperadamente (código ${child.exitCode}).`);
}

async function waitForHttp(url, label, child, timeoutMs = 90_000, expectedStatus = null) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    ensureRunning(child);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (expectedStatus === response.status || (expectedStatus === null && response.status < 500)) return response;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) { lastError = error; }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  fail(`${label} indisponível em ${url}: ${lastError?.message || 'timeout'}`);
}

async function stopChildren() {
  if (stopping) return stopPromise;
  stopping = true;
  stopPromise = (async () => {
    for (const child of [...children].reverse()) {
      const stopped = await stopOwnedChild(child, {
        terminateGracefully: (pid) => process.platform === 'win32'
          ? terminateOwnedWindowsTree(pid, false)
          : child.kill('SIGTERM'),
        terminateTree: (pid) => terminateOwnedWindowsTree(pid, true),
      });
      if (!stopped) {
        process.stderr.write('[cleanup] owned process ' + child.pid + ' did not confirm shutdown.\n');
        process.exitCode = process.exitCode || 1;
      }
    }
    children = [];
  })();
  return stopPromise;
}

function terminateOwnedWindowsTree(pid, force) {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const taskkill = path.join(systemRoot, 'System32', 'taskkill.exe');
  const args = ['/PID', String(pid), '/T', ...(force ? ['/F'] : [])];
  const result = spawnSync(taskkill, args, {
    windowsHide: true,
    encoding: 'utf8',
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

function findListeningPids(ports) {
  if (process.platform !== 'win32') return [];
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const result = spawnSync(path.join(systemRoot, 'System32', 'netstat.exe'), ['-ano', '-p', 'tcp'], {
    encoding: 'utf8', windowsHide: true,
    env: { SystemRoot: systemRoot, WINDIR: systemRoot, PATH: path.join(systemRoot, 'System32') },
  });
  if (result.status !== 0) return [];
  const listeners = [];
  for (const line of String(result.stdout || '').split(/\r?\n/)) {
    const match = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)$/i);
    if (match && ports.includes(Number(match[1]))) listeners.push({ port: Number(match[1]), pid: Number(match[2]) });
  }
  return listeners;
}

async function assertNoOwnedPortsRemain() {
  const ports = [VERCEL_PORT, ...VERCEL_AUX_PORTS];
  const listeners = findListeningPids(ports);
  if (listeners.length) {
    const details = listeners.map(({ port, pid }) => `${HOST}:${port} (PID ${pid})`).join(', ');
    fail(`Vercel Dev encerrou, mas ainda há listener em porta da aplicação: ${details}. Nenhum processo desconhecido foi encerrado.`);
  }
}

async function main() {
  await validateRuntime();
  const baseEnv = buildBaseEnv();
  await assertVercelPortsFree();

  const projectId = process.env.E2E_PROJECT_ID;
  const testEnv = {
    ...baseEnv,
    CI: 'true',
    FIREBASE_PROJECT_ID: projectId,
    GCLOUD_PROJECT: projectId,
    GOOGLE_CLOUD_PROJECT: projectId,
    FIREBASE_AUTH_EMULATOR_HOST: `${HOST}:${AUTH_PORT}`,
    FIRESTORE_EMULATOR_HOST: `${HOST}:${FIRESTORE_PORT}`,
    FIREBASE_SERVICE_ACCOUNT_JSON: process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
    NEXUS_IDENTITY_HMAC_SECRET: process.env.NEXUS_IDENTITY_HMAC_SECRET,
    NEXUS_IDENTITY_HMAC_KEY_VERSION: process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION,
    NEXUS_IDENTITY_BACKFILL_TEST: '1',
    GOOGLE_APPLICATION_CREDENTIALS: SYNTHETIC_CREDENTIALS_PATH,
    NEXUS_E2E_SYNTHETIC_CREDENTIALS_PATH: SYNTHETIC_CREDENTIALS_PATH,
    NEXUS_E2E_SANDBOX_ROOT: SANDBOX_ROOT,
    E2E_PROJECT_ID: projectId,
    E2E_AUTH_HOST: HOST,
    E2E_AUTH_PORT: String(AUTH_PORT),
    E2E_FIRESTORE_HOST: HOST,
    E2E_FIRESTORE_PORT: String(FIRESTORE_PORT),
    E2E_BASE_URL: `http://${HOST}:${VERCEL_PORT}`,
    E2E_RUN_ID: process.env.E2E_RUN_ID,
    NEXUS_E2E_RUN_ID: process.env.E2E_RUN_ID,
    PLAYWRIGHT_BROWSERS_PATH: '0',
  };
  const vercelEnv = {
    ...baseEnv,
    NODE_ENV: 'development',
    VERCEL_TELEMETRY_DISABLED: '1',
    VERCEL_DISABLE_TELEMETRY: '1',
    FIREBASE_PROJECT_ID: projectId,
    GCLOUD_PROJECT: projectId,
    GOOGLE_CLOUD_PROJECT: projectId,
    FIREBASE_SERVICE_ACCOUNT_JSON: process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
    NEXUS_IDENTITY_HMAC_SECRET: process.env.NEXUS_IDENTITY_HMAC_SECRET,
    NEXUS_IDENTITY_HMAC_KEY_VERSION: process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION,
    GOOGLE_APPLICATION_CREDENTIALS: SYNTHETIC_CREDENTIALS_PATH,
    FIREBASE_AUTH_EMULATOR_HOST: `${HOST}:${AUTH_PORT}`,
    FIRESTORE_EMULATOR_HOST: `${HOST}:${FIRESTORE_PORT}`,
    VITE_FIREBASE_PROJECT_ID: projectId,
    VITE_FIREBASE_API_KEY: 'demo-nexus-e2e-public-key',
    VITE_FIREBASE_AUTH_DOMAIN: HOST,
    VITE_FIREBASE_STORAGE_BUCKET: `${projectId}.appspot.com`,
    VITE_FIREBASE_MESSAGING_SENDER_ID: '0',
    VITE_FIREBASE_APP_ID: '1:0:web:e2e-local-only',
    VITE_USE_FIREBASE_EMULATOR: 'true',
    VITE_AUTH_EMULATOR_URL: `http://${HOST}:${AUTH_PORT}`,
    VITE_FIRESTORE_EMULATOR_HOST: HOST,
    VITE_FIRESTORE_EMULATOR_PORT: String(FIRESTORE_PORT),
    NEXUS_E2E_VITE_CACHE_DIR: process.env.NEXUS_E2E_VITE_CACHE_DIR,
  };
  const vercelCli = process.env.NEXUS_E2E_VERCEL_CLI;
  const globalConfig = process.env.NEXUS_E2E_VERCEL_GLOBAL_CONFIG;
  const appRoot = path.resolve(BASE_DIR, '../..');
  const failures = [];

  const authReady = await fetch(`http://${HOST}:${AUTH_PORT}/`, { signal: AbortSignal.timeout(2_000) });
  const firestoreReady = await fetch(`http://${HOST}:${FIRESTORE_PORT}/`, { signal: AbortSignal.timeout(2_000) });
  if (authReady.status >= 500 || firestoreReady.status >= 500) fail('Firebase Emulators não responderam localmente.');

  if (process.env.NEXUS_E2E_PLAYWRIGHT_FAILED_SCENARIO === '1') {
    const vercel = startChild('vercel-dev', process.execPath, [
      vercelCli, 'dev', '--local', '--yes', '--listen', `${HOST}:${VERCEL_PORT}`,
      '--queue-port', '4782', '--runtime-cache-port', '4783', '--schedules-port', '4784',
      '--global-config', globalConfig, '--cwd', appRoot,
    ], appRoot, vercelEnv);
    try {
      await waitForHttp(`http://${HOST}:${VERCEL_PORT}/cadastro`, 'Frontend e API locais', vercel, 90_000, 200);
      const playwrightEntry = path.join(appRoot, 'node_modules', 'playwright', 'cli.js');
      const e2eCode = await runForeground('playwright-failed-scenario', process.execPath, [
        playwrightEntry, 'test', '--config', path.join(appRoot, 'playwright.config.js'),
        '--grep', 'cadastro, verificação real, provisionamento, retry, sessão, tenants e regras usam exclusivamente os emuladores',
      ], appRoot, testEnv);
      if (e2eCode !== 0) failures.push(`Playwright isolado: código ${e2eCode}`);
    } finally {
      await stopChildren();
    }
    if (failures.length) {
      failures.forEach((failure) => console.error(`- ${failure}`));
      process.exitCode = 1;
    } else console.log('Cenário Playwright anteriormente falho concluído em infraestrutura isolada.');
    return;
  }

  const vitestEntry = path.join(appRoot, 'node_modules', 'vitest', 'vitest.mjs');
  const bootstrapCode = await runForeground('homolog-identity-bootstrap-emulator', process.execPath, [
    vitestEntry, 'run', '--no-file-parallelism', 'tests/integration/homolog-identity-bootstrap.emulator.test.js',
  ], appRoot, { ...testEnv, NEXUS_HOMOLOG_BOOTSTRAP_TEST: '1' });
  if (bootstrapCode !== 0) failures.push(`Bootstrap de identidade no Emulator: cÃ³digo ${bootstrapCode}`);
  if (process.env.NEXUS_E2E_BOOTSTRAP_ONLY === '1') {
    if (failures.length) {
      failures.forEach((failure) => console.error(`- ${failure}`));
      process.exitCode = 1;
    } else console.log('Teste isolado de bootstrap concluído no Auth/Firestore Emulator.');
    return;
  }

  const backfillCode = await runForeground('identity-backfill-emulator', process.execPath, [
    vitestEntry, 'run', '--no-file-parallelism', 'tests/integration/identity-inventory-backfill.emulator.test.js',
  ], appRoot, testEnv);
  if (backfillCode !== 0) failures.push(`Backfill no Emulator: código ${backfillCode}`);

  const maintenanceCode = await runForeground('identity-maintenance-emulator', process.execPath, [
    vitestEntry, 'run', '--no-file-parallelism', 'tests/integration/identity-maintenance-lock.emulator.test.js',
  ], appRoot, testEnv);
  if (maintenanceCode !== 0) failures.push(`Lock de manutenção no Emulator: código ${maintenanceCode}`);

  const concurrencyRuns = parseConcurrencyRuns(process.env.NEXUS_E2E_CONCURRENCY_RUNS);
  if (concurrencyRuns === 0) console.log('Concorrência repetida ignorada por solicitação; evidência histórica 10/10 permanece registrada.');
  const concurrencyScenarios = [
    {
      label: 'bootstrap-vs-identity-writers',
      file: 'tests/integration/homolog-identity-bootstrap.emulator.test.js',
      pattern: 'valida dry-run',
      env: { ...testEnv, NEXUS_HOMOLOG_BOOTSTRAP_TEST: '1' },
    },
    {
      label: 'administrative-locks-and-recovery',
      file: 'tests/integration/identity-maintenance-lock.emulator.test.js',
      pattern: 'serializa owners concorrentes|lock expirado',
      env: testEnv,
    },
    {
      label: 'global-identity-reservation',
      file: 'tests/integration/identity-reservation.emulator.test.js',
      pattern: 'concorrentes',
      env: testEnv,
    },
    {
      label: 'team-placeholder-races',
      file: 'tests/integration/equipe-membros.emulator.test.js',
      pattern: 'serializa',
      env: testEnv,
    },
    {
      label: 'invite-provisioning-races',
      file: 'tests/integration/provisionar-empresa.emulator.test.js',
      pattern: 'concorrentes|serializes',
      env: testEnv,
    },
  ];
  for (let run = 1; run <= concurrencyRuns; run += 1) {
    console.log(`=== ITERAÇÃO DE CONCORRÊNCIA ${run}/${concurrencyRuns} ===`);
    for (const scenario of concurrencyScenarios) {
      const concurrencyCode = await runForeground(`concurrency-${scenario.label}-${run}`, process.execPath, [
        vitestEntry, 'run', '--no-file-parallelism', scenario.file,
        '--testNamePattern', scenario.pattern,
      ], appRoot, scenario.env);
      if (concurrencyCode !== 0) failures.push(`Concorrência ${scenario.label} (${run}/${concurrencyRuns}): código ${concurrencyCode}`);
    }
  }

  const suiteEnv = { ...testEnv };
  delete suiteEnv.NEXUS_IDENTITY_BACKFILL_TEST;
  const vitestCode = await runForeground('vitest', process.execPath, [
    vitestEntry, 'run', '--config', 'vitest.e2e.config.mjs', '--no-file-parallelism',
    '--exclude', 'tests/integration/identity-inventory-backfill.emulator.test.js',
    '--exclude', 'tests/integration/identity-maintenance-lock.emulator.test.js',
    '--exclude', 'tests/integration/homolog-identity-bootstrap.emulator.test.js',
  ], appRoot, suiteEnv);
  if (vitestCode !== 0) failures.push(`Suíte unitária/Rules/integração: código ${vitestCode}`);

  const eslintEntry = path.join(appRoot, 'node_modules', 'eslint', 'bin', 'eslint.js');
  const lintCode = await runForeground('eslint', process.execPath, [
    eslintEntry, 'playwright.config.js', 'scripts/e2e', 'tests/e2e', 'tests/unit/e2eHarness.test.js',
  ], appRoot, baseEnv);
  if (lintCode !== 0) failures.push(`ESLint direcionado: código ${lintCode}`);

  const viteEntry = path.join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  const buildEnv = {
    ...baseEnv,
    FIREBASE_PROJECT_ID: projectId,
    GCLOUD_PROJECT: projectId,
    GOOGLE_CLOUD_PROJECT: projectId,
    VITE_FIREBASE_PROJECT_ID: projectId,
    VITE_FIREBASE_API_KEY: 'demo-nexus-e2e-public-key',
    VITE_FIREBASE_AUTH_DOMAIN: HOST,
    VITE_FIREBASE_STORAGE_BUCKET: `${projectId}.appspot.com`,
    VITE_FIREBASE_MESSAGING_SENDER_ID: '0',
    VITE_FIREBASE_APP_ID: '1:0:web:e2e-local-only',
    VITE_USE_FIREBASE_EMULATOR: 'true',
    VITE_AUTH_EMULATOR_URL: `http://${HOST}:${AUTH_PORT}`,
    VITE_FIRESTORE_EMULATOR_HOST: HOST,
    VITE_FIRESTORE_EMULATOR_PORT: String(FIRESTORE_PORT),
    NEXUS_E2E_VITE_CACHE_DIR: process.env.NEXUS_E2E_VITE_CACHE_DIR,
  };
  const buildCode = await runForeground('vite-build', process.execPath, [viteEntry, 'build'], appRoot, buildEnv);
  if (buildCode !== 0) failures.push(`Build isolado: código ${buildCode}`);

  if (failures.length) {
    console.error('\nPreflight falhou; Vercel Dev e Playwright não serão iniciados.');
    failures.forEach((failure) => console.error(`- ${failure}`));
    process.exitCode = 1;
    return;
  }

  const vercel = startChild('vercel-dev', process.execPath, [
    vercelCli,
    'dev', '--local', '--yes',
    '--listen', `${HOST}:${VERCEL_PORT}`,
    '--queue-port', '4782', '--runtime-cache-port', '4783', '--schedules-port', '4784',
    '--global-config', globalConfig,
    '--cwd', appRoot,
  ], appRoot, vercelEnv);
  try {
    await waitForHttp(`http://${HOST}:${VERCEL_PORT}/cadastro`, 'Frontend e API locais', vercel, 90_000, 200);
    const playwrightEntry = path.join(appRoot, 'node_modules', 'playwright', 'cli.js');
    const e2eCode = await runForeground('playwright-e2e', process.execPath, [
      playwrightEntry, 'test', '--config', path.join(appRoot, 'playwright.config.js'),
    ], appRoot, testEnv);
    if (e2eCode !== 0) failures.push(`Playwright E2E: código ${e2eCode}`);
  } finally {
    await stopChildren();
  }

  if (failures.length) {
    console.error('\nValidações com falha:');
    failures.forEach((failure) => console.error(`- ${failure}`));
    process.exitCode = 1;
  } else {
    console.log('\nValidações E2E, unitárias/Rules/integração, ESLint e build concluídas.');
  }
}

process.once('SIGINT', () => { process.exitCode = 130; void stopChildren(); });
process.once('SIGTERM', () => { process.exitCode = 143; void stopChildren(); });

try {
  await main();
} catch (error) {
  console.error(`Execução interna E2E falhou: ${error?.message || 'erro interno'}`);
  process.exitCode = 1;
} finally {
  await stopChildren();
  await assertNoOwnedPortsRemain().catch((error) => {
    console.error(`[cleanup] ${error?.message || 'não foi possível verificar listeners do Emulator'}`);
    process.exitCode = process.exitCode || 1;
  });
}
