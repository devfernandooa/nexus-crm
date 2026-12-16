import { createHash, randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertNewOnboardingGrant,
  assertOnboardingRecord,
  closeOnboardingGrant,
  ONBOARDING_COLLECTION,
  ONBOARDING_PURPOSE,
  ONBOARDING_SCHEMA_VERSION,
  ONBOARDING_STATUS,
} from '../api/_onboarding.js';
import {
  IDENTITY_COVERAGE_COLLECTION,
  IDENTITY_COVERAGE_DOCUMENT,
  deriveIdentityKey,
  identityEmailKeyReference,
  loadIdentityKeyConfig,
  normalizeIdentityEmail,
} from '../api/_identity.js';
import { HOMOLOG_PROJECT_ID, validateAdminEnvironment } from './homolog-identity-bootstrap.mjs';

export { HOMOLOG_PROJECT_ID };

export const EMULATOR_PROJECT_ID = 'demo-nexus-e2e';
export const RECOMMENDED_GRANT_HOURS = 24;
export const MAX_GRANT_HOURS = 72;
export const WRITE_CONFIRMATION = '--confirm-write';
export const EMULATOR_WRITE_CONFIRMATION = '--confirm-emulator-write';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VALID_MODES = new Set(['homolog', 'emulator']);

function validId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/u.test(value) &&
    value !== '.' && value !== '..' && !/^__.*__$/u.test(value);
}
function millis(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.getTime();
  if (typeof value?.toMillis === 'function') return value.toMillis();
  if (typeof value?.seconds === 'number') return value.seconds * 1000;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : NaN;
}

function parseOption(args, name) {
  const prefix = `${name}=`;
  const value = args.find((argument) => argument.startsWith(prefix));
  return value === undefined ? undefined : value.slice(prefix.length);
}

export function parseOnboardingArgs(args = []) {
  const allowed = new Set([
    '--inspect', '--reconcile', '--grant-owner', '--grant-invite', '--revoke',
    '--dry-run', '--mode=homolog', '--mode=emulator', '--confirm-write',
    '--confirm-emulator-write', '--confirm-project=nexus-crm-homolog',
    '--confirm-project=demo-nexus-e2e', '--confirm-operation=grant-owner',
    '--confirm-operation=grant-invite', '--confirm-operation=revoke',
    '--confirm-operation=inspect', '--confirm-operation=reconcile',
  ]);
  const valueOptions = ['--uid=', '--empresa-id=', '--convite-id=', '--grant-id=', '--expires-in-hours=', '--expires-at='];
  if (args.some((argument) => {
    if (allowed.has(argument)) return false;
    return !valueOptions.some((prefix) => argument.startsWith(prefix));
  })) throw new Error('Argumento desconhecido ou não autorizado.');

  const selected = args.filter((argument) => ['--inspect', '--reconcile', '--grant-owner', '--grant-invite', '--revoke'].includes(argument));
  if (selected.length > 1) throw new Error('Selecione somente uma operação.');
  const operation = selected[0]?.slice(2) || 'inspect';
  const mode = parseOption(args, '--mode') || 'homolog';
  if (!VALID_MODES.has(mode)) throw new Error('Modo inválido; use homolog ou emulator.');
  const writesRequested = ['grant-owner', 'grant-invite', 'revoke'].includes(operation) && !args.includes('--dry-run');
  const projectConfirmation = parseOption(args, '--confirm-project');
  const operationConfirmation = parseOption(args, '--confirm-operation');
  const expectedProject = mode === 'emulator' ? EMULATOR_PROJECT_ID : HOMOLOG_PROJECT_ID;
  const writes = writesRequested && args.includes(WRITE_CONFIRMATION) &&
    (mode !== 'emulator' || args.includes(EMULATOR_WRITE_CONFIRMATION)) &&
    projectConfirmation === expectedProject && operationConfirmation === operation;
  if (writesRequested && writes && args.includes('--dry-run')) throw new Error('Dry-run e escrita não podem ser combinados.');
  if (operation === 'grant-owner' || operation === 'grant-invite') {
    if (!parseOption(args, '--uid')) throw new Error('Concessão exige --uid.');
    const hasHours = parseOption(args, '--expires-in-hours') !== undefined;
    const hasDate = parseOption(args, '--expires-at') !== undefined;
    if (hasHours === hasDate) throw new Error('Concessão exige exatamente uma validade explícita.');
  }
  if (operation === 'grant-invite' && (!parseOption(args, '--empresa-id') || !parseOption(args, '--convite-id'))) {
    throw new Error('Concessão invite_only exige --empresa-id e --convite-id.');
  }
  if (operation === 'revoke' && (!parseOption(args, '--uid') || !parseOption(args, '--grant-id'))) {
    throw new Error('Revogação exige --uid e --grant-id.');
  }
  return Object.freeze({
    operation,
    mode,
    writes,
    dryRun: !writes,
    uid: parseOption(args, '--uid'),
    empresaId: parseOption(args, '--empresa-id'),
    conviteId: parseOption(args, '--convite-id'),
    grantId: parseOption(args, '--grant-id'),
    expiresInHours: parseOption(args, '--expires-in-hours'),
    expiresAt: parseOption(args, '--expires-at'),
    expectedProject,
  });
}

export function parseGrantExpiry(options, now = new Date()) {
  const hasHours = options?.expiresInHours !== undefined;
  const hasDate = options?.expiresAt !== undefined;
  if (hasHours === hasDate) throw new Error('Validade explícita ausente ou ambígua.');
  const start = now.getTime();
  const end = hasHours
    ? start + Number(options.expiresInHours) * 60 * 60 * 1000
    : new Date(options.expiresAt).getTime();
  if (!Number.isFinite(end) || end <= start) throw new Error('Validade deve ser futura.');
  if (end - start > MAX_GRANT_HOURS * 60 * 60 * 1000) {
    throw new Error(`Validade máxima para homologação: ${MAX_GRANT_HOURS} horas.`);
  }
  return Object.freeze({ grantedAt: new Date(start), expiresAt: new Date(end) });
}

export function validateToolEnvironment({ env = process.env, credential, mode = 'homolog' } = {}) {
  if (!VALID_MODES.has(mode)) throw new Error('Modo operacional inválido.');
  if (mode === 'homolog') {
    validateAdminEnvironment({ ...env, FIREBASE_PROJECT_ID: HOMOLOG_PROJECT_ID }, credential);
    if (env.FIREBASE_PROJECT_ID !== HOMOLOG_PROJECT_ID) throw new Error('Projeto remoto divergente.');
    if (env.FIREBASE_AUTH_EMULATOR_HOST || env.FIRESTORE_EMULATOR_HOST) throw new Error('Emulator não permitido no modo homolog.');
    if (env.VERCEL || env.VERCEL_ENV === 'production' || env.VERCEL_GIT_COMMIT_REF === 'main') {
      throw new Error('Contexto de produção não permitido na ferramenta de homologação.');
    }
    return Object.freeze({ mode, projectId: HOMOLOG_PROJECT_ID });
  }
  if (env.FIREBASE_PROJECT_ID !== EMULATOR_PROJECT_ID ||
      env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
      env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080') {
    throw new Error('Modo Emulator exige demo-nexus-e2e e endpoints loopback autorizados.');
  }
  if (env.VERCEL || env.VERCEL_ENV || env.VERCEL_GIT_COMMIT_REF) throw new Error('Emulator não pode executar em contexto Vercel.');
  if (env.GOOGLE_APPLICATION_CREDENTIALS && !env.NEXUS_E2E_SYNTHETIC_CREDENTIALS_PATH) {
    throw new Error('Credencial implícita não permitida no Emulator.');
  }
  return Object.freeze({ mode, projectId: EMULATOR_PROJECT_ID });
}

export function createOnboardingGrant({ uid, email, purpose, empresaId, conviteId, keyConfig, grantedAt, expiresAt, grantId = `grant-${randomUUID()}` } = {}) {
  if (!validId(uid) || !validId(grantId) || grantId.length < 16) throw new Error('UID ou grantId inválido.');
  if (![ONBOARDING_PURPOSE.OWNER, ONBOARDING_PURPOSE.INVITE].includes(purpose)) throw new Error('Finalidade inválida.');
  if (purpose === ONBOARDING_PURPOSE.INVITE && (!validId(empresaId) || !validId(conviteId))) {
    throw new Error('Concessão invite_only exige empresa e convite válidos.');
  }
  const record = {
    schemaVersion: ONBOARDING_SCHEMA_VERSION,
    uid,
    grantId,
    purpose,
    status: ONBOARDING_STATUS.GRANTED,
    source: 'admin',
    grantedBy: 'onboarding_admin',
    grantedAt,
    expiresAt,
    identityKeyId: deriveIdentityKey(email, keyConfig),
    hmacKeyVersion: keyConfig.keyVersion,
    ...(purpose === ONBOARDING_PURPOSE.INVITE ? { conviteId, empresaId } : {}),
  };
  assertOnboardingRecord(record);
  return Object.freeze(record);
}

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function inviteLockId(empresaId, email) {
  return sha256(`${empresaId}\0${email}`);
}

function assertCoverage(snapshot, keyConfig) {
  if (!snapshot?.exists) throw new Error('Cobertura HMAC ausente.');
  const coverage = snapshot.data() || {};
  if (coverage.status !== 'complete' || coverage.inventoryReconciled !== true || coverage.writersBlocked !== true ||
      coverage.hmacKeyVersion !== keyConfig.keyVersion || coverage.maintenanceLock != null) {
    throw new Error('Cobertura HMAC incompleta ou lock administrativo ativo.');
  }
  return coverage;
}

function assertAuthEligible(authUser, profileSnapshot) {
  if (!authUser?.uid || authUser.disabled === true) throw new Error('Identidade inexistente ou desabilitada.');
  if (authUser.customClaims?.superAdmin === true) throw new Error('ROOT não recebe finalidade empresarial.');
  if (profileSnapshot?.exists) throw new Error('Identidade já possui perfil; concessão exige reconciliação.');
  normalizeIdentityEmail(authUser.email);
}

function assertInviteEligible({ companySnapshot, inviteSnapshot, lockSnapshot, empresaId, conviteId, email, now }) {
  if (!companySnapshot?.exists) throw new Error('Empresa do convite não existe.');
  if (!inviteSnapshot?.exists) throw new Error('Convite não existe.');
  const invite = inviteSnapshot.data() || {};
  if (invite.status !== 'pendente' || String(invite.empresaId || '').trim() !== empresaId ||
      String(invite.email || '').trim().toLowerCase() !== email) {
    throw new Error('Convite inválido, divergente ou já encerrado.');
  }
  const expires = millis(invite.expiraEm);
  if (!Number.isFinite(expires) || expires <= now.getTime()) throw new Error('Convite expirado.');
  if (lockSnapshot?.exists) {
    const lock = lockSnapshot.data() || {};
    if (lock.conviteId !== conviteId || lock.empresaId !== empresaId || lock.email !== email) {
      throw new Error('Lock de convite divergente.');
    }
  }
  return invite;
}

export function buildSafeReport({ projectId, mode, operation, status, uid, purpose, grantStatus, issues = [] } = {}) {
  return Object.freeze({
    projectId,
    mode,
    operation,
    status,
    ...(uid ? { uid } : {}),
    ...(purpose ? { purpose } : {}),
    ...(grantStatus ? { grantStatus } : {}),
    issues: [...new Set(issues)].map((issue) => String(issue)),
  });
}

export async function grantOnboarding({ auth, db, options, keyConfig, now = new Date(), write = false } = {}) {
  const authUser = await auth.getUser(options.uid);
  const email = normalizeIdentityEmail(authUser.email);
  const expiry = parseGrantExpiry(options, now);
  const purpose = options.operation === 'grant-owner' ? ONBOARDING_PURPOSE.OWNER : ONBOARDING_PURPOSE.INVITE;
  const grantId = options.grantId || `grant-${randomUUID()}`;
  const onboardingRef = db.collection(ONBOARDING_COLLECTION).doc(authUser.uid);
  const profileRef = db.collection('usuarios').doc(authUser.uid);
  const provisioningRef = db.collection('provisionamentos').doc(authUser.uid);
  const coverageRef = db.collection(IDENTITY_COVERAGE_COLLECTION).doc(IDENTITY_COVERAGE_DOCUMENT);
  const identityRef = identityEmailKeyReference(db, email, keyConfig);
  const companyRef = purpose === ONBOARDING_PURPOSE.INVITE ? db.collection('empresas').doc(options.empresaId) : null;
  const inviteRef = purpose === ONBOARDING_PURPOSE.INVITE ? db.collection('convites').doc(options.conviteId) : null;
  const lockRef = purpose === ONBOARDING_PURPOSE.INVITE
    ? db.collection('conviteLocks').doc(inviteLockId(options.empresaId, email)) : null;
  const proposed = createOnboardingGrant({ uid: authUser.uid, email, purpose, empresaId: options.empresaId, conviteId: options.conviteId, keyConfig, ...expiry, grantId });
  const execute = async (transaction) => {
    const refs = [coverageRef, profileRef, provisioningRef, identityRef, onboardingRef];
    if (companyRef) refs.push(companyRef, inviteRef, lockRef);
    const snapshots = [];
    for (const ref of refs) snapshots.push(await transaction.get(ref));
    const [coverageSnapshot, profileSnapshot, provisioningSnapshot, identitySnapshot, existingSnapshot, companySnapshot, inviteSnapshot, lockSnapshot] = snapshots;
    assertCoverage(coverageSnapshot, keyConfig);
    assertAuthEligible(authUser, profileSnapshot);
    if (provisioningSnapshot.exists) throw new Error('Identidade já possui provisionamento; concessão exige reconciliação.');
    if (identitySnapshot.exists) throw new Error('Reserva HMAC já existe para esta identidade.');
    if (existingSnapshot.exists) throw new Error('Concessão existente; sobrescrita silenciosa recusada.');
    if (purpose === ONBOARDING_PURPOSE.INVITE) {
      assertInviteEligible({ companySnapshot, inviteSnapshot, lockSnapshot, empresaId: options.empresaId, conviteId: options.conviteId, email, now });
      if (expiry.expiresAt.getTime() > millis(inviteSnapshot.data()?.expiraEm)) {
        throw new Error('Validade da concessão não pode exceder a validade do convite.');
      }
    }
    assertNewOnboardingGrant(proposed, {
      uid: authUser.uid,
      grantId: proposed.grantId,
      now,
      email,
      emailVerified: authUser.emailVerified === true,
      keyConfig,
      issuer: 'onboarding_admin',
      isRoot: false,
      disabled: authUser.disabled === true,
      hasProfile: false,
      hasProvisioning: false,
      invitation: purpose === ONBOARDING_PURPOSE.INVITE ? { empresaId: options.empresaId, conviteId: options.conviteId } : undefined,
    }, null);
    if (!write) return { status: 'dry_run', record: proposed };
    const auditRef = db.collection('audit_logs').doc();
    transaction.create(onboardingRef, proposed);
    transaction.create(auditRef, {
      empresaId: purpose === ONBOARDING_PURPOSE.INVITE ? options.empresaId : null,
      modulo: 'onboarding',
      acao: 'conceder_finalidade',
      entidadeId: authUser.uid,
      usuarioId: authUser.uid,
      finalidade: purpose,
      grantId: proposed.grantId,
      conviteId: purpose === ONBOARDING_PURPOSE.INVITE ? options.conviteId : null,
      dataCriacao: new Date(),
    });
    return { status: 'granted', record: proposed };
  };
  const result = await db.runTransaction(execute);
  return buildSafeReport({ projectId: options.projectId, mode: options.mode, operation: options.operation, status: result.status, uid: authUser.uid, purpose, grantStatus: result.record.status });
}

export async function revokeOnboarding({ auth, db, options, now = new Date(), write = false } = {}) {
  const authUser = await auth.getUser(options.uid);
  const onboardingRef = db.collection(ONBOARDING_COLLECTION).doc(authUser.uid);
  const result = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(onboardingRef);
    if (!snapshot.exists) throw new Error('Concessão não encontrada.');
    const record = snapshot.data() || {};
    assertOnboardingRecord(record);
    if (record.uid !== authUser.uid || record.grantId !== options.grantId) throw new Error('UID ou grantId divergente.');
    if (record.status === ONBOARDING_STATUS.CONSUMED) throw new Error('Concessão consumida não pode ser revogada.');
    if (record.status === ONBOARDING_STATUS.REVOKED || record.status === ONBOARDING_STATUS.EXPIRED) {
      return { status: 'idempotent', record };
    }
    const targetStatus = now.getTime() >= millis(record.expiresAt) ? ONBOARDING_STATUS.EXPIRED : ONBOARDING_STATUS.REVOKED;
    const closed = closeOnboardingGrant(record, { issuer: 'onboarding_admin', uid: authUser.uid, grantId: record.grantId, now }, targetStatus);
    if (!write) return { status: 'dry_run', record: closed };
    const auditRef = db.collection('audit_logs').doc();
    transaction.update(onboardingRef, closed);
    transaction.create(auditRef, {
      empresaId: closed.empresaId || null,
      modulo: 'onboarding',
      acao: 'revogar_finalidade',
      entidadeId: authUser.uid,
      usuarioId: authUser.uid,
      finalidade: closed.purpose,
      grantId: closed.grantId,
      dataCriacao: new Date(),
    });
    return { status: 'revoked', record: closed };
  });
  return buildSafeReport({ projectId: options.projectId, mode: options.mode, operation: options.operation, status: result.status, uid: authUser.uid, purpose: result.record.purpose, grantStatus: result.record.status });
}

export async function reconcileOnboarding({ auth, db, options, keyConfig } = {}) {
  const authUser = await auth.getUser(options.uid);
  const email = normalizeIdentityEmail(authUser.email);
  const [profileSnapshot, provisioningSnapshot, grantSnapshot, identitySnapshot, coverageSnapshot] = await Promise.all([
    db.collection('usuarios').doc(authUser.uid).get(),
    db.collection('provisionamentos').doc(authUser.uid).get(),
    db.collection(ONBOARDING_COLLECTION).doc(authUser.uid).get(),
    identityEmailKeyReference(db, email, keyConfig).get(),
    db.collection(IDENTITY_COVERAGE_COLLECTION).doc(IDENTITY_COVERAGE_DOCUMENT).get(),
  ]);
  const issues = [];
  if (authUser.disabled === true) issues.push('auth_disabled');
  if (authUser.customClaims?.superAdmin === true) issues.push('root_identity');
  if (profileSnapshot.exists) issues.push('profile_present');
  if (provisioningSnapshot.exists) issues.push('provisioning_present');
  if (identitySnapshot.exists) issues.push('reservation_present');
  if (!coverageSnapshot.exists || coverageSnapshot.data()?.status !== 'complete') issues.push('coverage_incomplete');
  let purpose;
  let grantStatus;
  if (grantSnapshot.exists) {
    const grant = grantSnapshot.data() || {};
    purpose = grant.purpose;
    grantStatus = grant.status;
    try {
      assertOnboardingRecord(grant);
      if (grant.hmacKeyVersion !== keyConfig.keyVersion || grant.identityKeyId !== deriveIdentityKey(email, keyConfig)) {
        issues.push('grant_hmac_mismatch');
      }
    } catch { issues.push('grant_invalid'); }
  } else {
    issues.push('grant_absent');
  }
  const status = !grantSnapshot.exists ? 'blocked' : issues.length ? 'review_required' : 'consistent';
  return buildSafeReport({ projectId: options.projectId, mode: options.mode, operation: options.operation, status, uid: authUser.uid, purpose, grantStatus, issues });
}

export async function inspectOnboarding({ auth, db, options } = {}) {
  const grants = await db.collection(ONBOARDING_COLLECTION).get();
  let authUsers = 0;
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    authUsers += page.users.length;
    pageToken = page.pageToken;
  } while (pageToken);
  return Object.freeze({
    projectId: options.projectId,
    mode: options.mode,
    operation: 'inspect',
    status: 'inspected',
    counts: Object.freeze({ authUsers, onboardingGrants: grants.size }),
  });
}

async function readCredential(env) {
  const configured = String(env.NEXUS_HOMOLOG_ADMIN_CREDENTIAL_FILE || '').trim();
  if (!path.isAbsolute(configured)) throw new Error('Credencial exige caminho absoluto explícito.');
  const resolved = await realpath(configured);
  const relative = path.relative(REPOSITORY_ROOT, resolved);
  if (!relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Credencial deve ficar fora do repositório.');
  if (!(await stat(resolved)).isFile()) throw new Error('Credencial não aponta para arquivo regular.');
  try { return JSON.parse(await readFile(resolved, 'utf8')); } catch { throw new Error('Credencial administrativa inválida.'); }
}

async function main() {
  const options = parseOnboardingArgs(process.argv.slice(2));
  const env = process.env;
  const { cert, getApps, initializeApp, deleteApp } = await import('firebase-admin/app');
  let credential;
  let projectId = options.expectedProject;
  if (options.mode === 'homolog') {
    credential = await readCredential(env);
    validateToolEnvironment({ env, credential, mode: options.mode });
  } else {
    const { assertLocalEmulatorEnvironment, initializeGuardedAdminApp } = await import('./_localEmulatorGuard.mjs');
    assertLocalEmulatorEnvironment({ projectId: EMULATOR_PROJECT_ID, requireAuth: true, allowSyntheticE2ECredential: true });
    if (options.writes && !process.argv.includes(EMULATOR_WRITE_CONFIRMATION)) throw new Error('Escrita no Emulator exige confirmação explícita.');
    if (getApps().length) throw new Error('Instância Admin preexistente detectada.');
    const app = initializeGuardedAdminApp({ projectId: EMULATOR_PROJECT_ID, requireAuth: true, operation: options.writes ? 'write' : 'read', confirmationFlag: options.writes ? EMULATOR_WRITE_CONFIRMATION : undefined, args: process.argv.slice(2), allowSyntheticE2ECredential: true, useSyntheticE2ECredential: true, name: `homolog-onboarding-${randomUUID()}` });
    try { await executeWithApp(app, options, projectId); } finally { await deleteApp(app); }
    return;
  }
  if (getApps().length) throw new Error('Instância Admin preexistente detectada.');
  const app = initializeApp({ projectId: HOMOLOG_PROJECT_ID, credential: cert(credential) }, `homolog-onboarding-${randomUUID()}`);
  try { await executeWithApp(app, options, projectId); } finally { await deleteApp(app); }
}

async function executeWithApp(app, options, projectId) {
  const { getAuth } = await import('firebase-admin/auth');
  const { getFirestore } = await import('firebase-admin/firestore');
  const auth = getAuth(app);
  const db = getFirestore(app);
  const keyConfig = loadIdentityKeyConfig(process.env);
  let result;
  if (options.operation === 'inspect') {
    result = await inspectOnboarding({ auth, db, options: { ...options, projectId } });
  } else if (options.operation === 'grant-owner' || options.operation === 'grant-invite') {
    result = await grantOnboarding({ auth, db, options: { ...options, projectId }, keyConfig, write: options.writes });
  } else if (options.operation === 'revoke') {
    result = await revokeOnboarding({ auth, db, options: { ...options, projectId }, write: options.writes });
  } else {
    result = await reconcileOnboarding({ auth, db, options: { ...options, projectId }, keyConfig });
  }
  console.log(JSON.stringify(result));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Operação interrompida.');
    process.exitCode = 1;
  });
}
