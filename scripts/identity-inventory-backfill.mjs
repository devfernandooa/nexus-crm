import { createHash, randomUUID } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import {
  deriveIdentityKey,
  IDENTITY_COVERAGE_DOCUMENT,
  IDENTITY_COVERAGE_COLLECTION,
  IDENTITY_EMAIL_KEYS_COLLECTION,
  IDENTITY_STATE,
  assertIdentityMaintenanceOwnerInTransaction,
  beginIdentityBackfill,
  loadIdentityKeyConfig,
  normalizeIdentityEmail,
} from '../api/_identity.js';
import { initializeGuardedAdminApp, LOCAL_FIREBASE_PROJECT_ID } from './_localEmulatorGuard.mjs';

const APPLY = process.argv.includes('--apply');
const RESUME = process.argv.find((arg) => arg.startsWith('--resume='))?.slice(9);
const WRITE_CONFIRMATION = '--confirm-emulator-write';
const RUN_ID = RESUME || randomUUID();
const EXECUTION_ID = randomUUID();
const PAGE_SIZE = 250;
const MAX_BATCH = 400;
const keyConfig = loadIdentityKeyConfig(process.env);

if (APPLY && !process.argv.includes(WRITE_CONFIRMATION)) {
  throw new Error(`Backfill bloqueado: --apply exige ${WRITE_CONFIRMATION}.`);
}
if (RESUME && !/^[0-9a-f-]{36}$/iu.test(RESUME)) throw new Error('Identificador de retomada inválido.');

const app = initializeGuardedAdminApp({
  projectId: LOCAL_FIREBASE_PROJECT_ID,
  requireAuth: true,
  operation: APPLY ? 'write' : 'read',
  allowSyntheticE2ECredential: Boolean(process.env.NEXUS_E2E_RUN_ID),
  useSyntheticE2ECredential: Boolean(process.env.NEXUS_E2E_RUN_ID),
  ...(APPLY ? { confirmationFlag: WRITE_CONFIRMATION } : {}),
  args: process.argv,
  name: `identity-inventory-${RUN_ID}`,
});
const db = getFirestore(app);
const auth = getAuth(app);
const coverageRef = db.collection(IDENTITY_COVERAGE_COLLECTION).doc(IDENTITY_COVERAGE_DOCUMENT);

function classifyProfile(id, profile, authByUid) {
  let email;
  try { email = normalizeIdentityEmail(profile.email); } catch { return { kind: 'manual_review', reason: 'email_missing_or_invalid' }; }
  const rawEmailNormalized = profile.emailNormalizado;
  const needsNormalization = rawEmailNormalized !== email;
  const rawEmailDivergent = profile.email !== email;
  const role = String(profile.role || '').trim().toLowerCase();
  const tenant = typeof profile.empresaId === 'string' && profile.empresaId.trim() ? profile.empresaId : null;

  if (profile.superAdmin === true || role === 'superadmin' || profile.tipoIdentidade === IDENTITY_STATE.ROOT) {
    const validRoot = profile.uid === id && !tenant && profile.ativo === true && profile.superAdmin === true && role === 'superadmin';
    return validRoot && authByUid.has(id)
      && authByUid.get(id).customClaims?.superAdmin === true
      ? { kind: 'root', email, needsNormalization, rawEmailDivergent, record: { state: IDENTITY_STATE.ROOT, uid: id, profileId: id } }
      : { kind: 'manual_review', reason: 'invalid_root_identity', email };
  }
  if (profile.tipoIdentidade === IDENTITY_STATE.PLACEHOLDER || !profile.uid) {
    const valid = profile.tipoIdentidade === IDENTITY_STATE.PLACEHOLDER && !profile.uid && tenant &&
      profile.ativo === false && profile.superAdmin === false && ['admin', 'vendedor', 'leitor'].includes(role);
    return valid
      ? { kind: 'placeholder', email, needsNormalization, rawEmailDivergent, record: { state: IDENTITY_STATE.PLACEHOLDER, profileId: id, empresaId: tenant } }
      : { kind: 'manual_review', reason: 'placeholder_requires_review', email };
  }
  if (profile.uid !== id || !tenant || profile.ativo !== true || profile.superAdmin !== false ||
      !['admin', 'vendedor', 'leitor'].includes(role) || profile.tipoIdentidade !== IDENTITY_STATE.AUTH ||
      !authByUid.has(id) || authByUid.get(id).customClaims?.superAdmin === true) {
    return { kind: 'manual_review', reason: 'auth_profile_or_tenant_inconsistent', email };
  }
  return { kind: 'auth', email, needsNormalization, rawEmailDivergent, record: { state: IDENTITY_STATE.AUTH, uid: id, profileId: id, empresaId: tenant } };
}

function safeIdentityKey(value) {
  try { return deriveIdentityKey(value, keyConfig); } catch { return null; }
}

async function listAuthUsers() {
  const users = new Map();
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const user of page.users) users.set(user.uid, user);
    pageToken = page.pageToken;
  } while (pageToken);
  return users;
}

async function listProfiles() {
  const profiles = [];
  let cursor = null;
  while (true) {
    let query = db.collection('usuarios').orderBy('__name__').limit(PAGE_SIZE);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    if (page.empty) break;
    profiles.push(...page.docs.map((doc) => ({ id: doc.id, ref: doc.ref, data: doc.data() })));
    cursor = page.docs.at(-1);
    if (page.size < PAGE_SIZE) break;
  }
  return profiles;
}

async function listReservations() {
  const entries = [];
  let cursor = null;
  while (true) {
    let query = db.collection(IDENTITY_EMAIL_KEYS_COLLECTION).orderBy('__name__').limit(PAGE_SIZE);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    if (page.empty) break;
    entries.push(...page.docs.map((doc) => ({ id: doc.id, data: doc.data() })));
    cursor = page.docs.at(-1);
    if (page.size < PAGE_SIZE) break;
  }
  return entries;
}

async function listCompanies() {
  const companies = [];
  let cursor = null;
  while (true) {
    let query = db.collection('empresas').orderBy('__name__').limit(PAGE_SIZE);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    if (page.empty) break;
    companies.push(...page.docs.map((doc) => ({ id: doc.id, data: doc.data() || {} })));
    cursor = page.docs.at(-1);
    if (page.size < PAGE_SIZE) break;
  }
  return companies;
}

async function inventory() {
  const [profiles, authByUid, reservations, companies] = await Promise.all([
    listProfiles(), listAuthUsers(), listReservations(), listCompanies(),
  ]);
  const tenantIds = [...new Set(profiles.map((entry) => entry.data.empresaId).filter((id) => typeof id === 'string' && id.trim()))];
  const existingTenants = new Set();
  await Promise.all(tenantIds.map(async (id) => {
    if ((await db.collection('empresas').doc(id).get()).exists) existingTenants.add(id);
  }));
  const groups = new Map();
  const classified = profiles.map((entry) => {
    const result = classifyProfile(entry.id, entry.data, authByUid);
    if (result.kind !== 'manual_review' && entry.data.empresaId && !existingTenants.has(entry.data.empresaId)) {
      result.kind = 'manual_review';
      result.reason = 'tenant_not_found';
    }
    if (result.kind !== 'manual_review' && authByUid.has(entry.id)) {
      const authEmail = authByUid.get(entry.id).email;
      let normalizedAuthEmail;
      try { normalizedAuthEmail = normalizeIdentityEmail(authEmail); } catch { normalizedAuthEmail = null; }
      if (normalizedAuthEmail !== result.email || authByUid.get(entry.id).disabled === true) {
        result.kind = 'manual_review';
        result.reason = 'auth_identity_mismatch';
      }
    }
    if (result.email) {
      const key = deriveIdentityKey(result.email, keyConfig);
      const group = groups.get(key) || [];
      group.push({ ...entry, ...result, key });
      groups.set(key, group);
    }
    return { ...entry, ...result };
  });
  const collisions = [...groups.values()].filter((group) => group.length > 1);
  const collisionEntries = new Set(collisions.flat());
  const profileIds = new Set(profiles.map((profile) => profile.id));
  const orphanAuthUids = [...authByUid.keys()].filter((uid) => !profileIds.has(uid));
  const orphanAuthCount = orphanAuthUids.length;
  const unresolved = [
    ...classified.filter((entry) => entry.kind === 'manual_review'),
    ...orphanAuthUids.map((uid) => ({ id: uid, kind: 'manual_review', reason: 'auth_account_without_profile' })),
  ];
  const activeAdminUidsByTenant = new Map();
  for (const entry of classified) {
    if (entry.kind !== 'auth' || String(entry.data.role || '').trim().toLowerCase() !== 'admin') continue;
    const uids = activeAdminUidsByTenant.get(entry.data.empresaId) || new Set();
    uids.add(entry.id);
    activeAdminUidsByTenant.set(entry.data.empresaId, uids);
  }
  const orphanCompanies = companies.filter((company) => {
    const admins = activeAdminUidsByTenant.get(company.id) || new Set();
    const owners = [company.data.ownerId, company.data.responsavelAdministradorId]
      .filter((owner) => owner !== undefined && owner !== null && owner !== '');
    return admins.size === 0 || owners.some((owner) => typeof owner !== 'string' || !admins.has(owner));
  });
  unresolved.push(...orphanCompanies.map((company) => ({
    id: company.id, kind: 'manual_review', reason: 'company_without_valid_active_admin',
  })));
  const existingReservations = new Map(reservations.map((entry) => [entry.id, entry.data]));
  const incompatible = [];
  for (const [key, group] of groups) {
    const existing = existingReservations.get(key);
    if (!existing) continue;
    const expected = group.length === 1 ? group[0].record : null;
    const compatible = existing.state === 'conflict'
      ? existing.schemaVersion === 1 && (!existing.hmacKeyVersion || existing.hmacKeyVersion === keyConfig.keyVersion) &&
        group.length > 1 && existing.emailKey === key && JSON.stringify(existing.profileIds) === JSON.stringify(group.map((entry) => entry.id).sort())
      : expected && existing.schemaVersion === 1 && (!existing.hmacKeyVersion || existing.hmacKeyVersion === keyConfig.keyVersion) &&
        existing.state === expected.state && existing.profileId === expected.profileId &&
        (expected.uid === undefined || existing.uid === expected.uid) &&
        (expected.empresaId === undefined || existing.empresaId === expected.empresaId) &&
        existing.emailNormalizado === group[0].email;
    if (!compatible) incompatible.push(key);
  }
  for (const [key] of existingReservations) {
    if (!groups.has(key)) incompatible.push(key);
  }
  const records = [];
  for (const [key, group] of groups) {
    if (group.length > 1) records.push({ key, collision: true, entries: group });
    else if (!existingReservations.get(key)) records.push({ key, entry: group[0] });
  }
  const fingerprint = {
    profiles: classified.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      reason: entry.reason || null,
      key: entry.email ? deriveIdentityKey(entry.email, keyConfig) : null,
      rawEmailDivergent: entry.rawEmailDivergent === true,
      uid: entry.data.uid || null,
      empresaId: entry.data.empresaId || null,
      role: entry.data.role || null,
      ativo: entry.data.ativo === true,
      superAdmin: entry.data.superAdmin === true,
      tipoIdentidade: entry.data.tipoIdentidade || null,
    })).sort((a, b) => a.id.localeCompare(b.id)),
    auth: [...authByUid.values()].map((user) => ({
      uid: user.uid,
      emailKey: user.email ? safeIdentityKey(user.email) : null,
      disabled: user.disabled === true,
      superAdmin: user.customClaims?.superAdmin === true,
    })).sort((a, b) => a.uid.localeCompare(b.uid)),
    companies: companies.map((company) => ({
      id: company.id,
      ownerId: company.data.ownerId || null,
      responsavelAdministradorId: company.data.responsavelAdministradorId || null,
      validAdminUids: [...(activeAdminUidsByTenant.get(company.id) || new Set())].sort(),
    })).sort((a, b) => a.id.localeCompare(b.id)),
  };
  const digest = createHash('sha256').update(JSON.stringify(fingerprint)).digest('hex');
  return { profiles, authByUid, groups, classified, collisions, collisionEntries, unresolved, orphanAuthCount, orphanCompanies, incompatible, records, digest };
}

function summarize(scan, coverageSnapshot) {
  const counts = (kind) => scan.classified.filter((item) => item.kind === kind).length;
  const existingCoverage = coverageSnapshot.exists ? coverageSnapshot.data() : null;
  return {
    profilesAnalyzed: scan.profiles.length,
    authAccounts: scan.authByUid.size,
    authProfiles: counts('auth'),
    placeholders: counts('placeholder'),
    validRootProfiles: counts('root'),
    invalidOrMissingEmails: scan.classified.filter((item) => item.reason === 'email_missing_or_invalid').length,
    normalizationRequired: scan.classified.filter((item) => item.needsNormalization).length,
    storedEmailWhitespaceOrCaseDivergence: scan.classified.filter((item) => item.rawEmailDivergent).length,
    collisions: scan.collisions.length,
    inconsistentProfiles: scan.classified.filter((item) => item.kind === 'manual_review').length,
    unresolvedIdentityRecords: scan.unresolved.length,
    incompatibleReservations: scan.incompatible.length,
    reservationsToCreate: scan.records.filter((item) => !item.collision).length,
    collisionBlocksToCreate: scan.records.filter((item) => item.collision).length,
    authAccountsWithoutUidProfile: scan.orphanAuthCount,
    companiesWithoutValidActiveAdmin: scan.orphanCompanies.length,
    authAccountsEmailMatchingExistingProfiles: [...scan.authByUid.values()].filter((user) => {
      if (scan.profiles.some((profile) => profile.id === user.uid)) return false;
      try {
        const key = deriveIdentityKey(user.email, keyConfig);
        return scan.groups.has(key);
      } catch { return false; }
    }).length,
    runId: RUN_ID,
    coverage: existingCoverage?.status || 'missing',
    inventoryDigest: scan.digest,
    writes: APPLY,
  };
}

async function bloquearCobertura(maintenanceOwner, details) {
  await db.runTransaction(async (tx) => {
    const current = await assertIdentityMaintenanceOwnerInTransaction(tx, db, maintenanceOwner);
    if (current.data()?.status !== 'in_progress' || current.data()?.runId !== maintenanceOwner.runId) {
      throw new Error('Barreira de escritores perdida; cobertura não pôde ser bloqueada com segurança.');
    }
    tx.update(coverageRef, { status: 'blocked', writersBlocked: true, inventoryReconciled: false,
      unresolvedCount: details.unresolved.length,
      incompatibleReservationCount: details.incompatible.length,
      inventoryDigest: details.digest,
      maintenanceLock: null, blockedReason: 'unresolved_or_changed_inventory',
      lastBackfill: { ...maintenanceOwner, status: 'blocked', releasedAt: FieldValue.serverTimestamp() },
      updatedAt: FieldValue.serverTimestamp() });
  });
}

async function applyBackfill(scan, previousCoverage, maintenanceOwner) {
  const runId = maintenanceOwner.runId;
  let writeCount = 0;
  for (const item of scan.classified) {
    if (item.kind === 'manual_review') continue;
    if (!item.email) continue;
    const key = deriveIdentityKey(item.email, keyConfig);
    const group = scan.groups.get(key) || [];
    const keyRef = db.collection(IDENTITY_EMAIL_KEYS_COLLECTION).doc(key);
    if (group.length > 1) {
      const profileIds = group.map((entry) => entry.id).sort();
      await db.runTransaction(async (tx) => {
        const coverage = await assertIdentityMaintenanceOwnerInTransaction(tx, db, maintenanceOwner);
        const existing = await tx.get(keyRef);
        if (coverage.data()?.status !== 'in_progress' || coverage.data()?.runId !== runId) {
          throw new Error('Barreira de escritores perdida; backfill interrompido.');
        }
        if (existing.exists) {
          const value = existing.data();
          if (value.state === 'conflict' && value.emailKey === key && JSON.stringify(value.profileIds) === JSON.stringify(profileIds)) return;
          throw new Error('Reserva existente incompatível; conflito preservado para revisão.');
        }
        tx.create(keyRef, { schemaVersion: 1, state: IDENTITY_STATE.CONFLICT, emailKey: key, reason: 'normalized_email_collision', profileIds, collisionCount: profileIds.length, hmacKeyVersion: keyConfig.keyVersion, createdAt: FieldValue.serverTimestamp() });
      });
      writeCount += 1;
      continue;
    }
    const entry = group[0];
    if (!entry || !entry.record) continue;
    await db.runTransaction(async (tx) => {
      const coverage = await assertIdentityMaintenanceOwnerInTransaction(tx, db, maintenanceOwner);
      const [profileSnap, keySnap] = await Promise.all([tx.get(entry.ref), tx.get(keyRef)]);
      if (coverage.data()?.status !== 'in_progress' || coverage.data()?.runId !== runId) {
        throw new Error('Barreira de escritores perdida; backfill interrompido.');
      }
      if (!profileSnap.exists) throw new Error('Perfil mudou durante o backfill; execução interrompida.');
      const current = profileSnap.data();
        if (current.uid !== entry.data.uid || current.empresaId !== entry.data.empresaId || current.role !== entry.data.role || current.ativo !== entry.data.ativo || current.email !== entry.data.email || current.superAdmin !== entry.data.superAdmin || current.tipoIdentidade !== entry.data.tipoIdentidade) {
        throw new Error('Perfil mudou durante o backfill; execução interrompida.');
      }
      if (keySnap.exists) {
        const existing = keySnap.data();
        const matches = existing.state === entry.record.state && existing.profileId === entry.record.profileId &&
          (entry.record.uid === undefined || existing.uid === entry.record.uid) &&
          (entry.record.empresaId === undefined || existing.empresaId === entry.record.empresaId) && existing.emailNormalizado === entry.email;
        if (!matches || existing.schemaVersion !== 1 || (existing.hmacKeyVersion && existing.hmacKeyVersion !== keyConfig.keyVersion)) {
          throw new Error('Reserva existente incompatível; execução interrompida.');
        }
      } else {
        const reservation = { schemaVersion: 1, ...entry.record, emailNormalizado: entry.email, hmacKeyVersion: keyConfig.keyVersion, createdAt: FieldValue.serverTimestamp() };
        tx.create(keyRef, reservation);
      }
      if (current.emailNormalizado !== entry.email) tx.update(entry.ref, { emailNormalizado: entry.email });
    });
    writeCount += 1;
  }

  const verified = await inventory();
  if (verified.digest !== scan.digest || verified.incompatible.length || verified.unresolved.length) {
    await bloquearCobertura(maintenanceOwner, verified);
    throw new Error(`Inventário não reconciliado; cobertura bloqueada (digestDivergente=${verified.digest !== scan.digest}, reservasIncompatíveis=${verified.incompatible.length}, registrosParaRevisão=${verified.unresolved.length}).`);
  }
  const indexedCount = verified.classified.filter((item) => item.kind !== 'manual_review').length;
  const collisionCount = verified.collisions.length;
  const completion = {
    schemaVersion: 1, status: 'complete', attestationVersion: 1, runId,
    hmacKeyVersion: keyConfig.keyVersion,
    legacyProfileCount: verified.profiles.length,
    indexedLegacyProfileCount: indexedCount,
    collisionCount, unresolvedCount: verified.unresolved.length, writersBlocked: true,
    inventoryReconciled: true, inventoryDigest: verified.digest,
    completedAt: Timestamp.now(), backfillWrites: writeCount,
    lastMaintenance: previousCoverage.data()?.lastMaintenance || null,
    lastBackfill: { ...maintenanceOwner, status: 'complete', completedAt: Timestamp.now() },
    maintenanceLock: null,
    ...(previousCoverage.data()?.testRunId ? { testRunId: previousCoverage.data().testRunId } : {}),
  };
  await db.runTransaction(async (tx) => {
    const current = await assertIdentityMaintenanceOwnerInTransaction(tx, db, maintenanceOwner);
    if (current.data()?.status !== 'in_progress' || current.data()?.runId !== runId) {
      throw new Error('Barreira de escritores perdida antes da atestação final; cobertura não concluída.');
    }
    tx.set(coverageRef, completion);
  });
}

try {
  let before = await coverageRef.get();
  let maintenanceOwner = null;
  if (APPLY) {
    maintenanceOwner = await beginIdentityBackfill(db, {
      runId: RUN_ID, executionId: EXECUTION_ID, keyVersion: keyConfig.keyVersion, resume: Boolean(RESUME),
    });
    before = await coverageRef.get();
  }
  const scan = await inventory();
  const report = summarize(scan, before);
  console.log(JSON.stringify(report, null, 2));
  if (APPLY) await applyBackfill(scan, before, maintenanceOwner);
} finally {
  // This tool does not modify Auth accounts. The process owns only this guarded Admin app.
  const { deleteApp } = await import('firebase-admin/app');
  await deleteApp(app);
}
