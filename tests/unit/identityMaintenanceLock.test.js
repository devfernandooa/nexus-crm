import { describe, expect, it } from 'vitest';
import {
  acquireIdentityMaintenanceLock,
  assertIdentityCoverageInTransaction,
  beginIdentityBackfill,
  IDENTITY_COVERAGE_COLLECTION,
  IDENTITY_COVERAGE_DOCUMENT,
  IdentityReservationError,
  recoverAbandonedIdentityMaintenanceLock,
  releaseIdentityMaintenanceLock,
} from '../../api/_identity.js';

const keyConfig = { keyVersion: 1 };
const validCoverage = () => ({
  schemaVersion: 1,
  status: 'complete',
  attestationVersion: 1,
  hmacKeyVersion: 1,
  legacyProfileCount: 0,
  indexedLegacyProfileCount: 0,
  collisionCount: 0,
  unresolvedCount: 0,
  writersBlocked: true,
  inventoryReconciled: true,
  inventoryDigest: 'a'.repeat(64),
  runId: 'legacy-run-identity-lock',
  completedAt: new Date('2026-01-01T00:00:00.000Z'),
});

function makeDb(initial = validCoverage()) {
  const path = `${IDENTITY_COVERAGE_COLLECTION}/${IDENTITY_COVERAGE_DOCUMENT}`;
  const ref = { path };
  const docs = new Map([[path, initial]]);
  let queue = Promise.resolve();
  const db = {
    collection: (name) => ({ doc: (id) => ({ path: `${name}/${id}` }) }),
    runTransaction: (callback) => {
      const current = queue.then(async () => {
        const writes = [];
        const result = await callback({
          get: async (target) => ({ exists: docs.has(target.path), data: () => docs.get(target.path) }),
          update: (target, value) => writes.push({ target, value }),
          set: (target, value) => writes.push({ target, value, replace: true }),
        });
        for (const write of writes) docs.set(write.target.path, write.replace
          ? write.value
          : { ...docs.get(write.target.path), ...write.value });
        return result;
      });
      queue = current.catch(() => {});
      return current;
    },
  };
  return { db, docs, ref, path };
}

const owner = (ownerId, runId) => ({ ownerId, runId, operation: 'seed' });

describe('lock de manutenção de identidade', () => {
  it('serializa aquisições concorrentes e identifica owner e run', async () => {
    const fake = makeDb();
    const first = owner('seed-a', '11111111-1111-4111-8111-111111111111');
    const second = owner('seed-b', '22222222-2222-4222-8222-222222222222');

    const results = await Promise.allSettled([
      acquireIdentityMaintenanceLock(fake.db, keyConfig, first),
      acquireIdentityMaintenanceLock(fake.db, keyConfig, second),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')[0].reason)
      .toMatchObject({ code: 'maintenance_lock_conflict' });
    expect(fake.docs.get(fake.path).maintenanceLock).toMatchObject({ ownerId: first.ownerId, runId: first.runId });
  });

  it('aceita a operação de bootstrap somente como tipo de lock explícito', async () => {
    const fake = makeDb();
    const bootstrap = {
      ownerId: 'homolog-identity-bootstrap:synthetic',
      runId: '77777777-7777-4777-8777-777777777777',
      operation: 'identity_bootstrap',
    };
    await expect(acquireIdentityMaintenanceLock(fake.db, keyConfig, bootstrap)).resolves.toMatchObject(bootstrap);
    expect(fake.docs.get(fake.path).maintenanceLock).toMatchObject(bootstrap);
  });

  it('bloqueia writers quando lock está vencido ou inválido', async () => {
    const fake = makeDb({ ...validCoverage(), maintenanceLock: {
      ...owner('seed-a', '11111111-1111-4111-8111-111111111111'),
      lockedAt: new Date('2026-01-01T00:00:00.000Z'),
      leaseExpiresAt: new Date('2026-01-01T00:01:00.000Z'),
    } });
    const tx = {
      get: async (ref) => ({ exists: fake.docs.has(ref.path), data: () => fake.docs.get(ref.path) }),
      create() {},
    };

    await expect(assertIdentityCoverageInTransaction(tx, fake.db, keyConfig))
      .rejects.toMatchObject({ code: 'maintenance_lock_active' });
    await expect(acquireIdentityMaintenanceLock(fake.db, keyConfig,
      owner('seed-b', '22222222-2222-4222-8222-222222222222')))
      .rejects.toMatchObject({ code: 'maintenance_lock_conflict' });
    expect(fake.docs.get(fake.path).maintenanceLock.ownerId).toBe('seed-a');
  });

  it('não adquire lock quando a atestação de cobertura é incompleta', async () => {
    const fake = makeDb({ ...validCoverage(), status: 'pending' });

    await expect(acquireIdentityMaintenanceLock(fake.db, keyConfig,
      owner('seed-a', '11111111-1111-4111-8111-111111111111')))
      .rejects.toMatchObject({ code: 'coverage_unproven' });
    expect(fake.docs.get(fake.path).maintenanceLock).toBeUndefined();
  });

  it('fenceia cada execução do backfill e exige recuperação antes da retomada', async () => {
    const fake = makeDb();
    const runId = '33333333-3333-4333-8333-333333333333';
    const first = await beginIdentityBackfill(fake.db, {
      runId, executionId: '44444444-4444-4444-8444-444444444444', keyVersion: 1,
    });
    expect(fake.docs.get(fake.path)).toMatchObject({ status: 'in_progress', maintenanceLock: first });

    await expect(beginIdentityBackfill(fake.db, {
      runId, executionId: '55555555-5555-4555-8555-555555555555', keyVersion: 1, resume: true,
    })).rejects.toMatchObject({ code: 'maintenance_lock_conflict' });

    await recoverAbandonedIdentityMaintenanceLock(fake.db, {
      ownerId: first.ownerId, runId, confirmation: true,
    });
    const resumed = await beginIdentityBackfill(fake.db, {
      runId, executionId: '66666666-6666-4666-8666-666666666666', keyVersion: 1, resume: true,
    });
    expect(resumed.ownerId).not.toBe(first.ownerId);
    expect(fake.docs.get(fake.path)).toMatchObject({ status: 'in_progress', maintenanceLock: resumed });
  });

  it('recusa liberação por outro owner e exige confirmação explícita para recuperar lock', async () => {
    const fake = makeDb();
    const active = owner('seed-a', '11111111-1111-4111-8111-111111111111');
    await acquireIdentityMaintenanceLock(fake.db, keyConfig, active);

    await expect(releaseIdentityMaintenanceLock(fake.db, owner('seed-b', active.runId)))
      .rejects.toMatchObject({ code: 'maintenance_lock_owner_mismatch' });
    await expect(recoverAbandonedIdentityMaintenanceLock(fake.db, {
      ownerId: active.ownerId, runId: active.runId, confirmation: false,
    })).rejects.toMatchObject({ code: 'invalid_maintenance_request' });
    await recoverAbandonedIdentityMaintenanceLock(fake.db, {
      ownerId: active.ownerId, runId: active.runId, confirmation: true,
    });

    expect(fake.docs.get(fake.path)).toMatchObject({
      status: 'blocked', maintenanceLock: null,
      lastMaintenance: { status: 'recovery_authorized_reconciliation_required' },
    });
    await expect(assertIdentityCoverageInTransaction(
      {
        get: async (ref) => ({ exists: fake.docs.has(ref.path), data: () => fake.docs.get(ref.path) }),
        create() {},
      },
      fake.db, keyConfig,
    )).rejects.toMatchObject({ code: 'coverage_unproven' });
  });

  it('libera somente pelo owner e requer reconciliação; retry não libera cobertura', async () => {
    const fake = makeDb();
    const active = owner('seed-a', '11111111-1111-4111-8111-111111111111');
    await acquireIdentityMaintenanceLock(fake.db, keyConfig, active);

    await expect(releaseIdentityMaintenanceLock(fake.db, active)).resolves.toEqual({ repeated: false });
    await expect(releaseIdentityMaintenanceLock(fake.db, active)).resolves.toEqual({ repeated: true });
    expect(fake.docs.get(fake.path)).toMatchObject({ status: 'blocked', maintenanceLock: null });
    await expect(acquireIdentityMaintenanceLock(fake.db, keyConfig,
      owner('seed-b', '22222222-2222-4222-8222-222222222222')))
      .rejects.toBeInstanceOf(IdentityReservationError);
  });
});
