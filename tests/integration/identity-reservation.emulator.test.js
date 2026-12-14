import { createHash, randomUUID } from 'node:crypto';
import process from 'node:process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp } from 'firebase-admin/app';
import { Timestamp, getFirestore } from 'firebase-admin/firestore';
import {
  IDENTITY_EMAIL_KEYS_COLLECTION,
  IDENTITY_STATE,
  IdentityError,
  identityCoverageReference,
  identityEmailKeyReference,
  reserveIdentityInTransaction,
} from '../../api/_identity.js';
import {
  assertLocalEmulatorEnvironment,
  initializeGuardedAdminApp,
  LOCAL_FIREBASE_PROJECT_ID,
} from '../../scripts/_localEmulatorGuard.mjs';

const PROJECT_ID = LOCAL_FIREBASE_PROJECT_ID;
const E2E_CREDENTIAL_MODE = Boolean(process.env.NEXUS_E2E_RUN_ID);
const TEST_WRITE_FLAG = '--confirm-emulator-integration-writes';
const RUN_ID = randomUUID().replaceAll('-', '');
const KEY_CONFIG = {
  secret: createHash('sha256').update(`synthetic-identity-emulator-key:${RUN_ID}`, 'utf8').digest('base64url'),
  keyVersion: 1,
};
const ORIGINAL_FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
const ownedRefs = new Map();

let app;
let db;
let coverageRef;
let coverageMarker;
let ownsCoverageMarker = false;

function emailFor(label) {
  return `identity-${RUN_ID}-${label}@example.com`;
}

function authInput(label, overrides = {}) {
  const email = overrides.email || emailFor(label);
  const uid = overrides.uid || `identity-${RUN_ID}-${label}`;
  const empresaId = overrides.empresaId || `tenant-${RUN_ID}-${label}`;
  return {
    email,
    keyConfig: KEY_CONFIG,
    candidate: { uid, empresaId, isRoot: false },
    profile: {
      uid,
      tipoIdentidade: IDENTITY_STATE.AUTH,
      email,
      emailNormalizado: email.trim().toLowerCase(),
      empresaId,
      role: 'vendedor',
      ativo: true,
      superAdmin: false,
      nome: 'Synthetic Emulator User',
    },
  };
}

function rootInput(label, email = emailFor(label)) {
  const uid = `identity-root-${RUN_ID}-${label}`;
  return {
    email,
    keyConfig: KEY_CONFIG,
    candidate: { uid, isRoot: true },
    profile: {
      uid,
      tipoIdentidade: IDENTITY_STATE.ROOT,
      email,
      emailNormalizado: email.trim().toLowerCase(),
      role: 'superadmin',
      ativo: true,
      superAdmin: true,
      nome: 'Synthetic Root',
    },
  };
}

function track(input) {
  ownedRefs.set(identityEmailKeyReference(db, input.email, KEY_CONFIG).path,
    identityEmailKeyReference(db, input.email, KEY_CONFIG));
  ownedRefs.set(db.collection('usuarios').doc(input.candidate.uid).path,
    db.collection('usuarios').doc(input.candidate.uid));
}

function reserve(transaction, input) {
  return reserveIdentityInTransaction(transaction, db, input);
}

async function reserveOnce(input) {
  track(input);
  return db.runTransaction((transaction) => reserve(transaction, input), { maxAttempts: 5 });
}

async function cleanupOwnedDocuments() {
  const refs = [...ownedRefs.values()];
  for (let offset = 0; offset < refs.length; offset += 450) {
    const batch = db.batch();
    refs.slice(offset, offset + 450).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
  ownedRefs.clear();
}

async function expectReservationConflict(promise, reason) {
  await expect(promise).rejects.toMatchObject({
    name: 'IdentityReservationError',
    code: 'identity_conflict',
    conflictReason: reason,
  });
}

beforeAll(async () => {
  assertLocalEmulatorEnvironment({ projectId: PROJECT_ID, allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE });
  process.env.FIREBASE_PROJECT_ID = PROJECT_ID;
  app = initializeGuardedAdminApp({
    projectId: PROJECT_ID,
    name: `identity-reservation-${RUN_ID}`,
    confirmationFlag: TEST_WRITE_FLAG,
    args: [...process.argv, TEST_WRITE_FLAG],
    allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
    useSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
  });
  db = getFirestore(app);
  coverageRef = identityCoverageReference(db);
  const existingCoverage = await coverageRef.get();
  if (existingCoverage.exists) {
    const data = existingCoverage.data() || {};
    if (data.schemaVersion !== 1 || data.status !== 'complete' || data.hmacKeyVersion !== KEY_CONFIG.keyVersion ||
        data.legacyProfileCount !== data.indexedLegacyProfileCount || !data.completedAt?.toDate) {
      throw new Error('demo-nexus-e2e contains invalid identity coverage metadata; test refused to overwrite it.');
    }
    coverageMarker = data;
  } else {
    coverageMarker = {
      schemaVersion: 1,
      status: 'complete',
      attestationVersion: 1,
      hmacKeyVersion: KEY_CONFIG.keyVersion,
      legacyProfileCount: 0,
      indexedLegacyProfileCount: 0,
      collisionCount: 0, unresolvedCount: 0, writersBlocked: true,
      inventoryReconciled: true, inventoryDigest: 'a'.repeat(64), runId: RUN_ID,
      completedAt: Timestamp.now(),
      testRunId: RUN_ID,
    };
    await coverageRef.create(coverageMarker);
    ownsCoverageMarker = true;
  }
});

afterAll(async () => {
  try {
    if (db) await cleanupOwnedDocuments();
  } finally {
    try {
      if (ownsCoverageMarker && coverageRef) {
        const current = await coverageRef.get();
        if (current.data()?.testRunId === RUN_ID) await coverageRef.delete();
      }
    } finally {
      try {
        if (app) await deleteApp(app);
      } finally {
        if (ORIGINAL_FIREBASE_PROJECT_ID === undefined) delete process.env.FIREBASE_PROJECT_ID;
        else process.env.FIREBASE_PROJECT_ID = ORIGINAL_FIREBASE_PROJECT_ID;
      }
    }
  }
});

describe('reserva global de identidade no Firestore Emulator', () => {
  it('reserva identidade e perfil atomicamente quando a cobertura legada está comprovada', async () => {
    const input = authInput('available');
    const result = await reserveOnce(input);
    const [identity, profile] = await Promise.all([
      result.identityRef.get(),
      result.profileRef.get(),
    ]);

    expect(result.status).toBe('reserved');
    expect(identity.data()).toMatchObject({
      state: IDENTITY_STATE.AUTH,
      emailNormalizado: input.profile.emailNormalizado,
      uid: input.candidate.uid,
      empresaId: input.candidate.empresaId,
      profileId: input.candidate.uid,
    });
    expect(profile.data()).toEqual(input.profile);
  });

  it('bloqueia reserva se a cobertura estiver ausente ou incompleta', async () => {
    const input = authInput('coverage-missing');
    track(input);
    try {
      await coverageRef.delete();
      await expect(db.runTransaction((transaction) => reserve(transaction, input)))
        .rejects.toMatchObject({ code: 'coverage_unproven' });
      expect((await identityEmailKeyReference(db, input.email, KEY_CONFIG).get()).exists).toBe(false);
      expect((await db.collection('usuarios').doc(input.candidate.uid).get()).exists).toBe(false);

      await coverageRef.create({ ...coverageMarker, status: 'processing' });
      await expect(db.runTransaction((transaction) => reserve(transaction, input)))
        .rejects.toMatchObject({ code: 'coverage_unproven' });
    } finally {
      await coverageRef.set(coverageMarker);
    }
  });

  it('retorna idempotente para mesmo UID/tenant e normaliza e-mails equivalentes', async () => {
    const input = authInput('normalized');
    input.email = `  ${input.email.toUpperCase()}  `;
    const first = await reserveOnce(input);
    const repeated = await reserveOnce({
      ...input,
      email: input.profile.emailNormalizado,
    });

    expect(first.status).toBe('reserved');
    expect(repeated.status).toBe('idempotent');
    expect(repeated.identityRef.path).toBe(first.identityRef.path);
  });

  it('rejeita UID e tenant diferentes para identidade Auth existente', async () => {
    const original = authInput('auth-conflicts');
    await reserveOnce(original);

    await expectReservationConflict(reserveOnce(authInput('auth-conflicts-other-uid', {
      email: original.email,
      empresaId: original.candidate.empresaId,
    })), 'different_uid');
    await expectReservationConflict(reserveOnce(authInput('auth-conflicts-other-tenant', {
      email: original.email,
      uid: original.candidate.uid,
      empresaId: `other-${RUN_ID}`,
    })), 'different_tenant');
  });

  it('impede conversão entre Root e identidade empresarial', async () => {
    const root = rootInput('root-existing');
    await reserveOnce(root);
    await expectReservationConflict(reserveOnce(authInput('root-conversion', { email: root.email })), 'root_identity');

    const tenant = authInput('tenant-existing');
    await reserveOnce(tenant);
    const attemptedRoot = rootInput('tenant-conversion', tenant.email);
    await expectReservationConflict(reserveOnce(attemptedRoot), 'tenant_identity_cannot_become_root');
  });

  it('rejeita placeholder existente sem associação automática', async () => {
    const input = authInput('placeholder-attempt');
    const identityRef = identityEmailKeyReference(db, input.email, KEY_CONFIG);
    const profileId = `legacy-${RUN_ID}`;
    const profileRef = db.collection('usuarios').doc(profileId);
    ownedRefs.set(identityRef.path, identityRef);
    ownedRefs.set(profileRef.path, profileRef);
    await identityRef.create({
      schemaVersion: 1,
      state: IDENTITY_STATE.PLACEHOLDER,
      emailNormalizado: input.profile.emailNormalizado,
      profileId,
      empresaId: input.candidate.empresaId,
    });
    await profileRef.create({
      tipoIdentidade: IDENTITY_STATE.PLACEHOLDER,
      email: input.profile.email,
      emailNormalizado: input.profile.emailNormalizado,
      empresaId: input.candidate.empresaId,
      role: 'vendedor',
      ativo: false,
      superAdmin: false,
    });

    await expectReservationConflict(reserveOnce(input), 'placeholder_requires_manual_link');
  });

  it('rejeita registro de identidade incompatível sem criar perfil', async () => {
    const input = authInput('invalid-record');
    const identityRef = identityEmailKeyReference(db, input.email, KEY_CONFIG);
    const profileRef = db.collection('usuarios').doc(input.candidate.uid);
    ownedRefs.set(identityRef.path, identityRef);
    ownedRefs.set(profileRef.path, profileRef);
    await identityRef.create({
      schemaVersion: 1,
      state: IDENTITY_STATE.AUTH,
      emailNormalizado: 'wrong@example.com',
      uid: input.candidate.uid,
      empresaId: input.candidate.empresaId,
      profileId: input.candidate.uid,
    });
    await profileRef.create({
      ...input.profile,
      email: 'wrong@example.com',
      emailNormalizado: 'wrong@example.com',
    });

    await expect(db.runTransaction((transaction) => reserve(transaction, input)))
      .rejects.toMatchObject({ code: 'invalid_identity_record' });
    expect((await profileRef.get()).data().emailNormalizado).toBe('wrong@example.com');
  });

  it('não aceita perfil preexistente sem registro no índice declarado completo', async () => {
    const input = authInput('unindexed-profile');
    track(input);
    await db.collection('usuarios').doc(input.candidate.uid).create(input.profile);

    await expect(db.runTransaction((transaction) => reserve(transaction, input)))
      .rejects.toMatchObject({ code: 'profile_unindexed' });
    expect((await identityEmailKeyReference(db, input.email, KEY_CONFIG).get()).exists).toBe(false);
  });

  it('duas transações concorrentes do mesmo UID/tenant convergem para uma reserva idempotente', async () => {
    const input = authInput('concurrent-same');
    track(input);
    const callbackAttempts = [0, 0];
    const execute = (index) => db.runTransaction(async (transaction) => {
      callbackAttempts[index] += 1;
      return reserve(transaction, input);
    }, { maxAttempts: 5 });

    const results = await Promise.all([execute(0), execute(1)]);
    expect(results.map((result) => result.status).sort()).toEqual(['idempotent', 'reserved']);
    expect(callbackAttempts.some((attempts) => attempts > 1)).toBe(true);
    expect((await db.collection(IDENTITY_EMAIL_KEYS_COLLECTION)
      .where('uid', '==', input.candidate.uid).get()).size).toBe(1);
    expect((await db.collection('usuarios').doc(input.candidate.uid).get()).exists).toBe(true);
  }, 30_000);

  it('transações concorrentes com UIDs/tenants distintos deixam apenas o vencedor', async () => {
    const email = emailFor('concurrent-different');
    const first = authInput('concurrent-first', { email });
    const second = authInput('concurrent-second', { email });
    track(first);
    track(second);
    const outcomes = await Promise.allSettled([
      db.runTransaction((transaction) => reserve(transaction, first), { maxAttempts: 5 }),
      db.runTransaction((transaction) => reserve(transaction, second), { maxAttempts: 5 }),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === 'rejected');
    expect(rejected.reason).toMatchObject({ code: 'identity_conflict' });
    const [profileOne, profileTwo, identity] = await Promise.all([
      db.collection('usuarios').doc(first.candidate.uid).get(),
      db.collection('usuarios').doc(second.candidate.uid).get(),
      identityEmailKeyReference(db, email, KEY_CONFIG).get(),
    ]);
    expect(Number(profileOne.exists) + Number(profileTwo.exists)).toBe(1);
    expect(identity.exists).toBe(true);
    expect(identity.data().uid).toBe(profileOne.exists ? first.candidate.uid : second.candidate.uid);
  }, 30_000);

  it('rollback após reserva não deixa índice nem perfil órfãos', async () => {
    const input = authInput('rollback');
    track(input);
    await expect(db.runTransaction(async (transaction) => {
      await reserve(transaction, input);
      throw new Error('synthetic-abort');
    })).rejects.toThrow('synthetic-abort');

    expect((await identityEmailKeyReference(db, input.email, KEY_CONFIG).get()).exists).toBe(false);
    expect((await db.collection('usuarios').doc(input.candidate.uid).get()).exists).toBe(false);
  });

  it('repetição após commit não duplica perfil ou reserva', async () => {
    const input = authInput('post-commit-retry');
    const first = await reserveOnce(input);
    const retry = await reserveOnce(input);

    expect(first.status).toBe('reserved');
    expect(retry.status).toBe('idempotent');
    expect((await first.identityRef.get()).exists).toBe(true);
    expect((await first.profileRef.get()).exists).toBe(true);
  });

  it('falha com configuração HMAC ausente sem iniciar gravações', async () => {
    const input = authInput('missing-hmac');
    await expect(db.runTransaction((transaction) => reserveIdentityInTransaction(transaction, db, {
      ...input,
      keyConfig: undefined,
    }))).rejects.toBeInstanceOf(IdentityError);
    expect((await db.collection('usuarios').doc(input.candidate.uid).get()).exists).toBe(false);
  });
});
