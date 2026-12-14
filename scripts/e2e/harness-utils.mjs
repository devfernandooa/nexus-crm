import { lstat, readFile, readdir, rm, rmdir } from 'node:fs/promises';
import { lstatSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OOB_LINK = /https?:\/\/(?:127\.0\.0\.1|localhost):9099\/emulator\/action[^\s"'<>]*/gi;
const BEARER_VALUE = /\bBearer\s+[^\s"',;}]+/gi;
const SENSITIVE_QUERY_VALUE = /\b(authorization|oobCode|oob_code|idToken|id_token|access_token|refresh_token|private_key|client_secret|api_key|token)=([^&\s"'<>]+)/gi;
const SENSITIVE_JSON_VALUE = /(\b(?:authorization|private_key|client_secret|refresh_token|access_token|id_token|oobCode|oob_code|api_key)\b["']?\s*[:=]\s*["']?)(?:Bearer\s+)?([^\s"',;}]+)/gi;

export function selectEnvironment(source, allowedNames) {
  return Object.fromEntries(allowedNames
    .filter((name) => source[name] !== undefined)
    .map((name) => [name, source[name]]));
}

export function parseConcurrencyRuns(value) {
  if (value === undefined || value === '') return 10;
  if (!/^(?:0|[1-9]|10)$/.test(String(value))) {
    throw new Error('NEXUS_E2E_CONCURRENCY_RUNS deve ser um inteiro entre 0 e 10.');
  }
  return Number(value);
}

export function parseHarnessOptions(args) {
  const allowed = new Set(['--skip-concurrency', '--bootstrap-only', '--playwright-failed-scenario']);
  if (!Array.isArray(args) || args.some((arg) => !allowed.has(arg))) {
    throw new Error('Argumento de harness desconhecido.');
  }
  const options = {
    skipConcurrency: args.includes('--skip-concurrency'),
    bootstrapOnly: args.includes('--bootstrap-only'),
    playwrightFailedScenario: args.includes('--playwright-failed-scenario'),
  };
  if (options.playwrightFailedScenario && options.bootstrapOnly) {
    throw new Error('Selecione somente um modo focado da harness.');
  }
  return Object.freeze(options);
}

export function validateSyntheticAdminCredential(rawCredential, projectId, loopbackHost = '127.0.0.1') {
  let credential;
  try { credential = JSON.parse(rawCredential || 'null'); } catch { return false; }
  let tokenUri;
  try { tokenUri = new URL(credential?.token_uri || ''); } catch { return false; }
  return credential?.type === 'service_account' &&
    credential.project_id === projectId &&
    String(credential.client_email || '').startsWith('e2e-emulator@') &&
    typeof credential.private_key === 'string' && credential.private_key.includes('BEGIN PRIVATE KEY') &&
    tokenUri.protocol === 'http:' && tokenUri.hostname === loopbackHost &&
    tokenUri.port !== '' && tokenUri.pathname === '/token';
}

export function assertLocalEmulatorArtifacts({ firestoreJarPath, authEmulatorEntryPath }) {
  for (const [label, candidate] of [
    ['Firestore Emulator', firestoreJarPath],
    ['Auth Emulator', authEmulatorEntryPath],
  ]) {
    let info;
    try {
      info = lstatSync(candidate);
    } catch {
      throw new Error(`${label} indisponível localmente; execução bloqueada sem download automático.`);
    }
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new Error(`${label} não corresponde a um arquivo local regular; execução bloqueada.`);
    }
  }
}

export function redactLogLine(line) {
  return String(line)
    .replace(OOB_LINK, '[link OOB Auth Emulator omitido]')
    .replace(SENSITIVE_QUERY_VALUE, '$1=[redigido]')
    .replace(SENSITIVE_JSON_VALUE, '$1[redigido]')
    .replace(BEARER_VALUE, 'Bearer [redigido]');
}

export function attachRedactedOutput(name, stream, destination) {
  let pending = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    const lines = `${pending}${chunk}`.split(/\r?\n/);
    pending = lines.pop() || '';
    for (const line of lines) destination.write(`[${name}] ${redactLogLine(line)}\n`);
  });
  stream.on('end', () => {
    if (pending) destination.write(`[${name}] ${redactLogLine(pending)}\n`);
  });
}

function waitForChildClose(child, timeoutMs) {
  if (child.closed === true) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (closed) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener('close', onClose);
      child.removeListener('error', onError);
      resolve(closed);
    };
    const onClose = () => finish(true);
    const onError = () => finish(child.closed === true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once('close', onClose);
    child.once('error', onError);
  });
}

/** Gracefully stops one child owned by this harness; force is only a timed fallback. */
export async function stopOwnedChild(child, {
  platform = process.platform,
  gracefulTimeoutMs = 8_000,
  forceTimeoutMs = 5_000,
  terminateGracefully = () => child.kill('SIGTERM'),
  terminateTree = () => {},
} = {}) {
  if (!child?.pid) return true;
  if (child.closed === true) return true;

  if (child.exitCode === null && child.signalCode === null) {
    try { terminateGracefully(child.pid); } catch {}
  }
  if (await waitForChildClose(child, gracefulTimeoutMs)) return true;

  if (platform === 'win32') terminateTree(child.pid, true);
  else {
    try { child.kill('SIGKILL'); } catch {}
  }
  return waitForChildClose(child, forceTimeoutMs);
}

function within(parent, candidate) {
  const rel = path.relative(parent, candidate);
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}

async function removeTreeWithoutFollowingLinks(candidate) {
  const info = await lstat(candidate);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    await rm(candidate, { force: false });
    return;
  }
  let firstFailure;
  for (const entry of await readdir(candidate)) {
    try {
      await removeTreeWithoutFollowingLinks(path.join(candidate, entry));
    } catch (error) {
      firstFailure ||= error;
    }
  }
  if (firstFailure) throw firstFailure;
  await rmdir(candidate);
}

export async function removeOwnedSandbox({ sandboxRoot, markerPath, runId, projectId, tempRoot = os.tmpdir() }) {
  const root = path.resolve(sandboxRoot);
  const marker = path.resolve(markerPath);
  if (!within(path.resolve(tempRoot), root) || !within(path.resolve(tempRoot), marker) ||
      !path.basename(root).startsWith('nexus-crm-e2e-')) {
    return { removed: false, reason: 'caminho-fora-do-escopo' };
  }

  let rootStat;
  let markerStat;
  try {
    [rootStat, markerStat] = await Promise.all([lstat(root), lstat(marker)]);
  } catch (error) {
    if (error?.code === 'ENOENT') return { removed: false, reason: 'marcador-ou-copia-ausente' };
    return { removed: false, reason: error?.code || 'erro-de-leitura', path: root };
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory() || markerStat.isSymbolicLink() || !markerStat.isFile()) {
    return { removed: false, reason: 'tipo-de-caminho-invalido', path: root };
  }

  let ownership;
  try {
    ownership = JSON.parse(await readFile(marker, 'utf8'));
  } catch (error) {
    return { removed: false, reason: error?.code || 'marcador-invalido', path: root };
  }
  if (ownership.runId !== runId || ownership.projectId !== projectId ||
      path.resolve(String(ownership.sandboxRoot || '')) !== root) {
    return { removed: false, reason: 'propriedade-nao-confirmada', path: root };
  }

  try {
    await removeTreeWithoutFollowingLinks(root);
  } catch (error) {
    return { removed: false, reason: error?.code || 'erro-de-remocao', path: error?.path || root };
  }
  try {
    await rm(marker, { force: false, maxRetries: 5, retryDelay: 250 });
  } catch (error) {
    return { removed: true, reason: 'marcador-residual', markerPath: marker, markerError: error?.code || 'erro-de-remocao' };
  }
  return { removed: true };
}
