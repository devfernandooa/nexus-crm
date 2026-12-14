import { createHmac } from 'node:crypto';

export const IDENTITY_STATE = Object.freeze({
  AUTH: 'auth',
  PLACEHOLDER: 'placeholder',
  ROOT: 'root',
  CONFLICT: 'conflict',
});

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const SCHEMA_VERSION = 1;
const MIN_SECRET_BYTES = 32;
const ROLES_TENANT = new Set(['admin', 'vendedor', 'leitor']);
const ROLES_PLACEHOLDER = new Set(['admin', 'vendedor', 'leitor']);
const IDENTITY_CONFLICT_REASONS = new Set([
  'different_uid',
  'different_tenant',
  'different_uid+different_tenant',
  'placeholder_requires_manual_link',
  'root_identity',
  'tenant_identity_cannot_become_root',
]);
const MAINTENANCE_OPERATIONS = new Set(['identity_backfill', 'identity_bootstrap', 'seed', 'seed_emulator', 'set_super_admin']);
const MAINTENANCE_LEASE_MS = 30 * 60 * 1000;

export const IDENTITY_EMAIL_KEYS_COLLECTION = 'identityEmailKeys';
export const IDENTITY_COVERAGE_COLLECTION = 'identityEmailKeyCoverage';
export const IDENTITY_COVERAGE_DOCUMENT = 'legacyProfiles';

export class IdentityError extends Error {
  constructor(code) {
    const messages = {
      invalid_email: 'E-mail inválido para identidade.',
      invalid_hmac_configuration: 'Configuração HMAC de identidade inválida.',
    };
    super(messages[code] || 'Falha de validação de identidade.');
    this.name = 'IdentityError';
    this.code = code;
  }
}

export class IdentityReservationError extends Error {
  constructor(code, conflictReason = null) {
    const messages = {
      invalid_firestore_context: 'Identity reservation requires a Firestore transaction.',
      invalid_candidate: 'Identity reservation candidate is invalid.',
      coverage_unproven: 'Legacy identity index coverage is not proven; reservation refused.',
      maintenance_lock_active: 'Identity maintenance is active; operation refused.',
      maintenance_lock_invalid: 'Identity maintenance lock is invalid; operation refused.',
      maintenance_lock_conflict: 'Another identity maintenance operation is active.',
      maintenance_lock_owner_mismatch: 'Identity maintenance lock owner does not match.',
      invalid_maintenance_request: 'Identity maintenance request is invalid.',
      profile_unindexed: 'An existing profile is missing its identity index record.',
      invalid_identity_record: 'Existing identity record or profile is inconsistent.',
      identity_conflict: 'Identity is already reserved for an incompatible account or tenant.',
    };
    super(messages[code] || 'Identity reservation failed.');
    this.name = 'IdentityReservationError';
    this.code = code;
    this.conflictReason = conflictReason;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function parseVersion(version) {
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new IdentityError('invalid_hmac_configuration');
  }
  return `v${version}`;
}

function decodeSecret(secret) {
  if (typeof secret !== 'string' || secret.trim() !== secret || !secret) {
    throw new IdentityError('invalid_hmac_configuration');
  }

  let bytes;
  try {
    bytes = Buffer.from(secret, 'base64url');
  } catch {
    throw new IdentityError('invalid_hmac_configuration');
  }

  if (
    bytes.length < MIN_SECRET_BYTES ||
    bytes.toString('base64url') !== secret
  ) {
    throw new IdentityError('invalid_hmac_configuration');
  }
  return bytes;
}

/** Canonicaliza somente espaços externos e caixa; não altera aliases de provedores. */
export function normalizeIdentityEmail(value) {
  if (typeof value !== 'string') throw new IdentityError('invalid_email');
  const normalized = value.trim().toLowerCase();
  if (normalized.length > 254 || !EMAIL_REGEX.test(normalized)) {
    throw new IdentityError('invalid_email');
  }
  return normalized;
}

/** Lê configuração explicitamente fornecida; não há segredo ou versão padrão. */
export function loadIdentityKeyConfig(env) {
  if (!isRecord(env)) throw new IdentityError('invalid_hmac_configuration');
  const secret = env.NEXUS_IDENTITY_HMAC_SECRET;
  const rawVersion = env.NEXUS_IDENTITY_HMAC_KEY_VERSION;
  if (typeof rawVersion !== 'string' || !/^[1-9]\d*$/u.test(rawVersion)) {
    throw new IdentityError('invalid_hmac_configuration');
  }
  const keyVersion = Number(rawVersion);
  parseVersion(keyVersion);
  decodeSecret(secret);
  return Object.freeze({ secret, keyVersion });
}

/** Retorna um ID opaco e versionado. O e-mail e o segredo nunca entram na mensagem de erro. */
export function deriveIdentityKey(email, config) {
  const normalizedEmail = normalizeIdentityEmail(email);
  if (!isRecord(config)) throw new IdentityError('invalid_hmac_configuration');
  const version = parseVersion(config.keyVersion);
  const secretBytes = decodeSecret(config.secret);
  const digest = createHmac('sha256', secretBytes)
    .update(`nexus:identity-email:${version}\0${normalizedEmail}`, 'utf8')
    .digest('hex');
  return `${version}_${digest}`;
}

function invalidRecord(reason, state = null) {
  return Object.freeze({ valid: false, state, reason });
}

function validateProfileEmail(profile) {
  try {
    const normalizedEmail = normalizeIdentityEmail(profile.email);
    if (profile.emailNormalizado !== normalizedEmail) return null;
    return normalizedEmail;
  } catch {
    return null;
  }
}

/** Valida coerência local entre o registro global, o caminho e o perfil Firestore. */
export function validateIdentityRecord(record, profile, profileId) {
  if (!isRecord(record) || !isRecord(profile) || typeof profileId !== 'string' || !profileId.trim()) {
    return invalidRecord('invalid_record');
  }
  if (record.schemaVersion !== SCHEMA_VERSION) {
    return invalidRecord('unsupported_schema_version', record.state || null);
  }
  if (!Object.values(IDENTITY_STATE).includes(record.state)) {
    return invalidRecord('unknown_state', record.state || null);
  }
  if (record.state === IDENTITY_STATE.CONFLICT) return invalidRecord('ambiguous_identity', record.state);

  const normalizedEmail = validateProfileEmail(profile);
  if (!normalizedEmail || record.emailNormalizado !== normalizedEmail) {
    return invalidRecord('email_mismatch', record.state);
  }

  if (record.state === IDENTITY_STATE.AUTH) {
    if (
      !requireNonEmptyString(record.uid) ||
      !requireNonEmptyString(record.empresaId) ||
      record.profileId !== record.uid ||
      profileId !== record.uid ||
      profile.uid !== record.uid ||
      profile.tipoIdentidade !== IDENTITY_STATE.AUTH ||
      profile.empresaId !== record.empresaId ||
      profile.ativo !== true ||
      profile.superAdmin !== false ||
      !ROLES_TENANT.has(String(profile.role || '').trim().toLowerCase())
    ) return invalidRecord('auth_profile_mismatch', record.state);
    return Object.freeze({ valid: true, state: record.state, uid: record.uid, empresaId: record.empresaId });
  }

  if (record.state === IDENTITY_STATE.PLACEHOLDER) {
    if (
      !requireNonEmptyString(record.profileId) ||
      !requireNonEmptyString(record.empresaId) ||
      (record.uid !== undefined && record.uid !== null) ||
      profileId !== record.profileId ||
      profile.tipoIdentidade !== IDENTITY_STATE.PLACEHOLDER ||
      (profile.uid !== undefined && profile.uid !== null) ||
      profile.empresaId !== record.empresaId ||
      profile.ativo !== false ||
      profile.superAdmin !== false ||
      !ROLES_PLACEHOLDER.has(String(profile.role || '').trim().toLowerCase())
    ) return invalidRecord('placeholder_profile_mismatch', record.state);
    return Object.freeze({ valid: true, state: record.state, profileId: record.profileId, empresaId: record.empresaId });
  }

  if (record.state === IDENTITY_STATE.ROOT) {
    const recordHasTenant = Object.prototype.hasOwnProperty.call(record, 'empresaId');
    const profileHasTenant = Object.prototype.hasOwnProperty.call(profile, 'empresaId');
    if (
      !requireNonEmptyString(record.uid) ||
      record.profileId !== record.uid ||
      profileId !== record.uid ||
      profile.uid !== record.uid ||
      (recordHasTenant && record.empresaId !== '') ||
      (profileHasTenant && profile.empresaId !== '') ||
      profile.tipoIdentidade !== IDENTITY_STATE.ROOT ||
      profile.ativo !== true ||
      profile.superAdmin !== true ||
      String(profile.role || '').trim().toLowerCase() !== 'superadmin'
    ) return invalidRecord('root_profile_mismatch', record.state);
    return Object.freeze({ valid: true, state: record.state, uid: record.uid, empresaId: '' });
  }

  return invalidRecord('unknown_state', record.state);
}

function validateCandidate(candidate) {
  if (!isRecord(candidate)) return false;
  if (candidate.isRoot === true) {
    return requireNonEmptyString(candidate.uid) &&
      (candidate.empresaId === '' || candidate.empresaId === undefined) &&
      candidate.isPlaceholder !== true;
  }
  if (candidate.isPlaceholder === true) {
    return candidate.isRoot === false &&
      !Object.prototype.hasOwnProperty.call(candidate, 'uid') &&
      validDocumentId(candidate.profileId) &&
      requireNonEmptyString(candidate.empresaId);
  }
  return candidate.isRoot === false && requireNonEmptyString(candidate.uid) && requireNonEmptyString(candidate.empresaId);
}

/** Classifica vínculo sem jamais escolher automaticamente um placeholder ou colisão. */
export function classifyIdentityConflict(identity, candidate) {
  if (!validateCandidate(candidate)) {
    return Object.freeze({ compatible: false, reason: 'invalid_candidate' });
  }
  if (identity === null || identity === undefined) {
    return Object.freeze({ compatible: true, outcome: 'unclaimed' });
  }
  if (!isRecord(identity)) return Object.freeze({ compatible: false, reason: 'invalid_record' });

  const validation = validateIdentityRecord(identity.record, identity.profile, identity.profileId);
  if (!validation.valid) return Object.freeze({ compatible: false, reason: validation.reason });

  if (validation.state === IDENTITY_STATE.PLACEHOLDER) {
    const samePlaceholder = candidate.isPlaceholder === true &&
      candidate.profileId === validation.profileId &&
      candidate.empresaId === validation.empresaId;
    if (samePlaceholder) return Object.freeze({ compatible: true, outcome: 'same_placeholder' });
    return Object.freeze({ compatible: false, reason: 'placeholder_requires_manual_link' });
  }

  if (validation.state === IDENTITY_STATE.ROOT) {
    const sameRoot = candidate.isRoot === true && candidate.uid === validation.uid;
    return sameRoot
      ? Object.freeze({ compatible: true, outcome: 'same_root' })
      : Object.freeze({ compatible: false, reason: 'root_identity' });
  }

  if (candidate.isRoot === true) {
    return Object.freeze({ compatible: false, reason: 'tenant_identity_cannot_become_root' });
  }

  const conflicts = [];
  if (candidate.uid !== validation.uid) conflicts.push('different_uid');
  if (candidate.empresaId !== validation.empresaId) conflicts.push('different_tenant');
  if (conflicts.length) {
    return Object.freeze({ compatible: false, reason: conflicts.join('+') });
  }
  return Object.freeze({ compatible: true, outcome: 'same_identity' });
}

function requireFirestoreDb(db) {
  if (!isRecord(db) || typeof db.collection !== 'function') {
    throw new IdentityReservationError('invalid_firestore_context');
  }
}

function requireTransaction(transaction) {
  if (
    !isRecord(transaction) ||
    typeof transaction.get !== 'function' ||
    typeof transaction.create !== 'function'
  ) {
    throw new IdentityReservationError('invalid_firestore_context');
  }
}

function validDocumentId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 1500 && !value.includes('/');
}

function timestampIsValid(value) {
  try {
    const date = value instanceof Date ? value : value?.toDate?.();
    return date instanceof Date && Number.isFinite(date.getTime());
  } catch {
    return false;
  }
}

function validMaintenanceLock(lock) {
  return isRecord(lock) &&
    typeof lock.ownerId === 'string' && lock.ownerId.length > 0 && lock.ownerId.length <= 160 &&
    typeof lock.runId === 'string' && /^[0-9a-f-]{36}$/iu.test(lock.runId) &&
    MAINTENANCE_OPERATIONS.has(lock.operation) &&
    timestampIsValid(lock.lockedAt) && timestampIsValid(lock.leaseExpiresAt);
}

function maintenanceOwnerMatches(lock, owner) {
  return validMaintenanceLock(lock) && isRecord(owner) &&
    lock.ownerId === owner.ownerId && lock.runId === owner.runId;
}

function coverageIsProven(snapshot, keyVersion) {
  if (!snapshot?.exists) return false;
  const coverage = snapshot.data();
  return isRecord(coverage) &&
    coverage.schemaVersion === SCHEMA_VERSION &&
    coverage.status === 'complete' &&
    coverage.attestationVersion === 1 &&
    coverage.hmacKeyVersion === keyVersion &&
    Number.isSafeInteger(coverage.legacyProfileCount) &&
    coverage.legacyProfileCount >= 0 &&
    Number.isSafeInteger(coverage.indexedLegacyProfileCount) &&
    coverage.indexedLegacyProfileCount === coverage.legacyProfileCount &&
    Number.isSafeInteger(coverage.collisionCount) && coverage.collisionCount >= 0 &&
    coverage.unresolvedCount === 0 &&
    coverage.writersBlocked === true &&
    coverage.inventoryReconciled === true &&
    /^[a-f0-9]{64}$/u.test(coverage.inventoryDigest || '') &&
    typeof coverage.runId === 'string' && coverage.runId.length >= 16 &&
    timestampIsValid(coverage.completedAt);
}

/** Checks the legacy-index barrier inside the caller's transaction. */
export async function assertIdentityCoverageInTransaction(transaction, db, keyConfig, { maintenanceOwner } = {}) {
  requireTransaction(transaction);
  requireFirestoreDb(db);
  const coverageSnapshot = await transaction.get(identityCoverageReference(db));
  if (!coverageIsProven(coverageSnapshot, keyConfig?.keyVersion)) {
    throw new IdentityReservationError('coverage_unproven');
  }
  const coverage = coverageSnapshot.data();
  const lock = coverage.maintenanceLock;
  if (lock !== undefined && lock !== null) {
    if (!validMaintenanceLock(lock)) throw new IdentityReservationError('maintenance_lock_invalid');
    if (!maintenanceOwnerMatches(lock, maintenanceOwner)) {
      throw new IdentityReservationError('maintenance_lock_active');
    }
  }
  return coverageSnapshot;
}

/** Acquires a cross-service maintenance lock; expiry never releases it automatically. */
export async function acquireIdentityMaintenanceLock(db, keyConfig, { ownerId, runId, operation } = {}) {
  requireFirestoreDb(db);
  if (typeof ownerId !== 'string' || !ownerId.trim() || ownerId.length > 160 ||
      typeof runId !== 'string' || !/^[0-9a-f-]{36}$/iu.test(runId) ||
      !MAINTENANCE_OPERATIONS.has(operation)) {
    throw new IdentityReservationError('invalid_maintenance_request');
  }
  const coverageRef = identityCoverageReference(db);
  const now = new Date();
  const lock = {
    ownerId: ownerId.trim(), runId, operation,
    lockedAt: now,
    leaseExpiresAt: new Date(now.getTime() + MAINTENANCE_LEASE_MS),
  };
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(coverageRef);
    if (!coverageIsProven(snapshot, keyConfig?.keyVersion)) {
      throw new IdentityReservationError('coverage_unproven');
    }
    const coverage = snapshot.data();
    const currentLock = coverage.maintenanceLock;
    if (currentLock !== undefined && currentLock !== null) {
      if (!validMaintenanceLock(currentLock)) throw new IdentityReservationError('maintenance_lock_invalid');
      throw new IdentityReservationError('maintenance_lock_conflict');
    }
    transaction.update(coverageRef, {
      maintenanceLock: lock,
      lastMaintenance: { ...lock, status: 'active' },
    });
  });
  return Object.freeze({ ownerId: ownerId.trim(), runId, operation });
}

/** Starts a fenced backfill execution; a retry must first recover an abandoned lock. */
export async function beginIdentityBackfill(db, { runId, executionId, keyVersion, resume = false } = {}) {
  requireFirestoreDb(db);
  if (typeof runId !== 'string' || !/^[0-9a-f-]{36}$/iu.test(runId) ||
      typeof executionId !== 'string' || !/^[0-9a-f-]{36}$/iu.test(executionId) ||
      !Number.isSafeInteger(keyVersion) || keyVersion < 1) {
    throw new IdentityReservationError('invalid_maintenance_request');
  }
  const coverageRef = identityCoverageReference(db);
  const owner = { ownerId: `identity-backfill:${executionId}`, runId, operation: 'identity_backfill' };
  const now = new Date();
  const maintenanceLock = {
    ...owner,
    lockedAt: now,
    leaseExpiresAt: new Date(now.getTime() + MAINTENANCE_LEASE_MS),
  };
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(coverageRef);
    const previous = snapshot.exists ? snapshot.data() || {} : {};
    if (previous.maintenanceLock !== undefined && previous.maintenanceLock !== null) {
      if (!validMaintenanceLock(previous.maintenanceLock)) throw new IdentityReservationError('maintenance_lock_invalid');
      throw new IdentityReservationError('maintenance_lock_conflict');
    }
    if (resume) {
      if (!snapshot.exists || previous.status !== 'blocked' || previous.runId !== runId) {
        throw new IdentityReservationError('coverage_unproven');
      }
    } else if (snapshot.exists && ['in_progress', 'blocked'].includes(previous.status)) {
      throw new IdentityReservationError('coverage_unproven');
    }
    transaction.set(coverageRef, {
      schemaVersion: SCHEMA_VERSION,
      status: 'in_progress',
      runId,
      hmacKeyVersion: keyVersion,
      startedAt: previous.startedAt || now,
      writersBlocked: true,
      inventoryReconciled: false,
      maintenanceLock,
      lastMaintenance: previous.lastMaintenance || null,
      lastBackfill: { ...maintenanceLock, status: 'active' },
      ...(previous.testRunId ? { testRunId: previous.testRunId } : {}),
      updatedAt: now,
    });
  });
  return Object.freeze(owner);
}

/** Requires that a write transaction still owns the exact maintenance execution fence. */
export async function assertIdentityMaintenanceOwnerInTransaction(transaction, db, owner) {
  requireTransaction(transaction);
  requireFirestoreDb(db);
  const snapshot = await transaction.get(identityCoverageReference(db));
  if (!snapshot.exists) throw new IdentityReservationError('maintenance_lock_invalid');
  const lock = snapshot.data()?.maintenanceLock;
  if (!validMaintenanceLock(lock)) throw new IdentityReservationError('maintenance_lock_invalid');
  if (!maintenanceOwnerMatches(lock, owner)) throw new IdentityReservationError('maintenance_lock_owner_mismatch');
  return snapshot;
}

/** Successful maintenance releases ownership but blocks normal writes pending inventory reconciliation. */
export async function releaseIdentityMaintenanceLock(db, owner) {
  requireFirestoreDb(db);
  if (!isRecord(owner) || typeof owner.ownerId !== 'string' || typeof owner.runId !== 'string') {
    throw new IdentityReservationError('invalid_maintenance_request');
  }
  const coverageRef = identityCoverageReference(db);
  let repeated = false;
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(coverageRef);
    if (!snapshot.exists) throw new IdentityReservationError('coverage_unproven');
    const coverage = snapshot.data() || {};
    const lock = coverage.maintenanceLock;
    if (lock === undefined || lock === null) {
      const last = coverage.lastMaintenance;
      if (last?.ownerId === owner.ownerId && last?.runId === owner.runId &&
          last.status === 'completed_awaiting_reconciliation') {
        repeated = true;
        return;
      }
      throw new IdentityReservationError('maintenance_lock_owner_mismatch');
    }
    if (!validMaintenanceLock(lock)) throw new IdentityReservationError('maintenance_lock_invalid');
    if (!maintenanceOwnerMatches(lock, owner)) throw new IdentityReservationError('maintenance_lock_owner_mismatch');
    transaction.update(coverageRef, {
      status: 'blocked', writersBlocked: true, inventoryReconciled: false,
      runId: lock.runId, maintenanceLock: null,
      lastMaintenance: { ...lock, status: 'completed_awaiting_reconciliation', releasedAt: new Date() },
    });
  });
  return Object.freeze({ repeated });
}

/** Explicit recovery fences an abandoned owner and leaves all normal writes blocked. */
export async function recoverAbandonedIdentityMaintenanceLock(db, { ownerId, runId, confirmation } = {}) {
  requireFirestoreDb(db);
  if (confirmation !== true || typeof ownerId !== 'string' || !ownerId.trim() ||
      typeof runId !== 'string' || !/^[0-9a-f-]{36}$/iu.test(runId)) {
    throw new IdentityReservationError('invalid_maintenance_request');
  }
  const coverageRef = identityCoverageReference(db);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(coverageRef);
    if (!snapshot.exists) throw new IdentityReservationError('coverage_unproven');
    const coverage = snapshot.data() || {};
    const lock = coverage.maintenanceLock;
    if (!validMaintenanceLock(lock)) throw new IdentityReservationError('maintenance_lock_invalid');
    if (lock.ownerId !== ownerId.trim() || lock.runId !== runId) {
      throw new IdentityReservationError('maintenance_lock_owner_mismatch');
    }
    transaction.update(coverageRef, {
      status: 'blocked', writersBlocked: true, inventoryReconciled: false,
      runId: lock.runId, maintenanceLock: null,
      ...(lock.operation === 'identity_backfill'
        ? { lastBackfill: { ...lock, status: 'recovery_authorized_reconciliation_required', releasedAt: new Date() } }
        : { lastMaintenance: { ...lock, status: 'recovery_authorized_reconciliation_required', releasedAt: new Date() } }),
    });
  });
  return Object.freeze({ runId });
}

/** Derives the private global registry reference using the configured HMAC key. */
export function identityEmailKeyReference(db, email, keyConfig) {
  requireFirestoreDb(db);
  const identityKey = deriveIdentityKey(email, keyConfig);
  return db.collection(IDENTITY_EMAIL_KEYS_COLLECTION).doc(identityKey);
}

/** Returns the trusted coverage-attestation reference required before reserving. */
export function identityCoverageReference(db) {
  requireFirestoreDb(db);
  return db.collection(IDENTITY_COVERAGE_COLLECTION).doc(IDENTITY_COVERAGE_DOCUMENT);
}

/**
 * Reserves an Auth or Root identity and creates its profile in the caller's transaction.
 * Call only after any caller-owned transaction reads and before any caller-owned writes.
 * Coverage must be attested by a controlled legacy-index process; a missing identity row
 * alone is never treated as proof that an email is available.
 */
export async function reserveIdentityInTransaction(
  transaction,
  db,
  { email, keyConfig, candidate, profile, maintenanceOwner } = {}
) {
  requireTransaction(transaction);
  requireFirestoreDb(db);

  if (!validateCandidate(candidate) ||
      !validDocumentId(candidate.isPlaceholder === true ? candidate.profileId : candidate.uid) ||
      !isRecord(profile)) {
    throw new IdentityReservationError('invalid_candidate');
  }

  const normalizedEmail = normalizeIdentityEmail(email);
  const isRoot = candidate.isRoot === true;
  const isPlaceholder = candidate.isPlaceholder === true;
  const profileId = isPlaceholder ? candidate.profileId : candidate.uid;
  const identityRef = identityEmailKeyReference(db, normalizedEmail, keyConfig);
  const proposedRecord = {
    schemaVersion: SCHEMA_VERSION,
    state: isRoot ? IDENTITY_STATE.ROOT : isPlaceholder ? IDENTITY_STATE.PLACEHOLDER : IDENTITY_STATE.AUTH,
    emailNormalizado: normalizedEmail,
    profileId,
  };
  if (!isPlaceholder) proposedRecord.uid = candidate.uid;
  if (!isRoot) proposedRecord.empresaId = candidate.empresaId;

  const proposedValidation = validateIdentityRecord(proposedRecord, profile, profileId);
  if (!proposedValidation.valid) {
    throw new IdentityReservationError('invalid_candidate', proposedValidation.reason);
  }

  // All registry/profile reads happen before either create() below.
  await assertIdentityCoverageInTransaction(transaction, db, keyConfig, { maintenanceOwner });

  const identitySnapshot = await transaction.get(identityRef);
  const storedRecord = identitySnapshot.exists ? identitySnapshot.data() : null;
  const storedProfileId = identitySnapshot.exists ? storedRecord?.profileId : profileId;
  if (!validDocumentId(storedProfileId)) {
    throw new IdentityReservationError('invalid_identity_record');
  }

  const storedProfileRef = db.collection('usuarios').doc(storedProfileId);
  const storedProfileSnapshot = await transaction.get(storedProfileRef);

  if (identitySnapshot.exists) {
    if (!storedProfileSnapshot.exists) {
      throw new IdentityReservationError('invalid_identity_record');
    }
    const storedProfile = storedProfileSnapshot.data();
    let storedNormalizedEmail;
    try {
      storedNormalizedEmail = normalizeIdentityEmail(storedProfile.email);
    } catch {
      throw new IdentityReservationError('invalid_identity_record');
    }
    if (storedRecord.emailNormalizado !== normalizedEmail || storedNormalizedEmail !== normalizedEmail) {
      throw new IdentityReservationError('invalid_identity_record');
    }
    const compatibility = classifyIdentityConflict({
      record: storedRecord,
      profile: storedProfile,
      profileId: storedProfileId,
    }, candidate);
    if (!compatibility.compatible) {
      const code = compatibility.reason === 'invalid_candidate'
        ? 'invalid_candidate'
        : IDENTITY_CONFLICT_REASONS.has(compatibility.reason)
          ? 'identity_conflict'
          : 'invalid_identity_record';
      throw new IdentityReservationError(code, compatibility.reason);
    }
    return Object.freeze({ status: 'idempotent', identityRef, profileRef: storedProfileRef });
  }

  if (storedProfileSnapshot.exists) {
    throw new IdentityReservationError('profile_unindexed');
  }

  transaction.create(identityRef, proposedRecord);
  transaction.create(storedProfileRef, profile);
  return Object.freeze({ status: 'reserved', identityRef, profileRef: storedProfileRef });
}
