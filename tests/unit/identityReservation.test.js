import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  IDENTITY_COVERAGE_COLLECTION,
  IDENTITY_COVERAGE_DOCUMENT,
  IDENTITY_EMAIL_KEYS_COLLECTION,
  IDENTITY_STATE,
  IdentityError,
  identityCoverageReference,
  identityEmailKeyReference,
  reserveIdentityInTransaction,
} from '../../api/_identity.js';

const keyConfig = {
  secret: Buffer.from(Array.from({ length: 32 }, (_, index) => index)).toString('base64url'),
  keyVersion: 1,
};
const coverage = {
  schemaVersion: 1,
  status: 'complete',
  attestationVersion: 1,
  hmacKeyVersion: 1,
  legacyProfileCount: 1,
  indexedLegacyProfileCount: 1,
  collisionCount: 0,
  unresolvedCount: 0,
  writersBlocked: true,
  inventoryReconciled: true,
  inventoryDigest: 'a'.repeat(64),
  runId: 'synthetic-run-identity',
  completedAt: { toDate: () => new Date('2026-01-01T00:00:00.000Z') },
};

function authCandidate({ email = 'member@example.com', uid = 'uid-1', empresaId = 'tenant-a' } = {}) {
  return {
    email,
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
    },
  };
}

function rootCandidate({ email = 'root@example.com', uid = 'root-uid' } = {}) {
  return {
    email,
    candidate: { uid, isRoot: true },
    profile: {
      uid,
      tipoIdentidade: IDENTITY_STATE.ROOT,
      email,
      emailNormalizado: email.trim().toLowerCase(),
      role: 'superadmin',
      ativo: true,
      superAdmin: true,
    },
  };
}

function placeholderCandidate({ email = ' Member@example.com ', profileId = 'placeholder-1', empresaId = 'tenant-a' } = {}) {
  const normalized = email.trim().toLowerCase();
  return {
    email,
    candidate: { isRoot: false, isPlaceholder: true, profileId, empresaId },
    profile: {
      tipoIdentidade: IDENTITY_STATE.PLACEHOLDER,
      email: normalized,
      emailNormalizado: normalized,
      empresaId,
      role: 'vendedor',
      ativo: false,
      statusEquipe: 'ativo',
      superAdmin: false,
    },
  };
}

function createFakeFirestore(seed = {}) {
  const docs = new Map(Object.entries(seed));
  const operations = [];
  const db = {
    collection(collectionName) {
      return {
        doc(documentId) {
          const path = `${collectionName}/${documentId}`;
          return { id: documentId, path };
        },
      };
    },
  };
  const transaction = {
    pending: new Map(),
    async get(ref) {
      operations.push({ type: 'get', path: ref.path });
      const exists = docs.has(ref.path);
      return { exists, data: () => docs.get(ref.path) };
    },
    create(ref, data) {
      operations.push({ type: 'create', path: ref.path });
      if (docs.has(ref.path) || this.pending.has(ref.path)) {
        throw new Error('already exists');
      }
      this.pending.set(ref.path, data);
      return this;
    },
  };
  return {
    db,
    docs,
    operations,
    transaction,
    commit() {
      for (const [path, data] of transaction.pending) docs.set(path, data);
    },
  };
}

function coverageEntry(data = coverage) {
  return { [`${IDENTITY_COVERAGE_COLLECTION}/${IDENTITY_COVERAGE_DOCUMENT}`]: data };
}

async function reserve(fake, values) {
  return reserveIdentityInTransaction(fake.transaction, fake.db, {
    keyConfig,
    ...values,
  });
}

describe('reserva transacional de identidade (unit)', () => {
  it('deriva referências estáveis do e-mail normalizado e separa o marcador de cobertura', () => {
    const fake = createFakeFirestore();
    const lower = identityEmailKeyReference(fake.db, 'member@example.com', keyConfig);
    const mixed = identityEmailKeyReference(fake.db, ' Member@Example.COM ', keyConfig);

    expect(lower.path).toBe(mixed.path);
    expect(lower.path).toMatch(new RegExp(`^${IDENTITY_EMAIL_KEYS_COLLECTION}/v1_[a-f0-9]{64}$`, 'u'));
    expect(identityCoverageReference(fake.db).path)
      .toBe(`${IDENTITY_COVERAGE_COLLECTION}/${IDENTITY_COVERAGE_DOCUMENT}`);
    expect(lower.path).not.toContain('member@example.com');
  });

  it('reserva identidade e perfil em uma única transação, com leituras antes das gravações', async () => {
    const fake = createFakeFirestore(coverageEntry());
    const input = authCandidate();
    const result = await reserve(fake, input);
    fake.commit();

    expect(result.status).toBe('reserved');
    expect(fake.operations.map(({ type }) => type)).toEqual(['get', 'get', 'get', 'create', 'create']);
    expect(fake.docs.get(result.identityRef.path)).toMatchObject({
      schemaVersion: 1,
      state: IDENTITY_STATE.AUTH,
      emailNormalizado: 'member@example.com',
      uid: 'uid-1',
      empresaId: 'tenant-a',
      profileId: 'uid-1',
    });
    expect(fake.docs.get(result.profileRef.path)).toEqual(input.profile);
  });

  it('reserva placeholder sem UID Auth e com acesso autenticado inativo', async () => {
    const fake = createFakeFirestore(coverageEntry());
    const input = placeholderCandidate();
    const result = await reserve(fake, input);
    fake.commit();

    expect(result.status).toBe('reserved');
    expect(fake.operations.map(({ type }) => type)).toEqual(['get', 'get', 'get', 'create', 'create']);
    expect(fake.docs.get(result.identityRef.path)).toMatchObject({
      schemaVersion: 1, state: IDENTITY_STATE.PLACEHOLDER, emailNormalizado: 'member@example.com',
      profileId: 'placeholder-1', empresaId: 'tenant-a',
    });
    const profile = fake.docs.get(result.profileRef.path);
    expect(profile).toMatchObject({ tipoIdentidade: 'placeholder', ativo: false, statusEquipe: 'ativo' });
    expect(profile).not.toHaveProperty('uid');
  });

  it.each([
    ['ausente', undefined],
    ['incompleto', { ...coverage, status: 'processing' }],
    ['contagens divergentes', { ...coverage, indexedLegacyProfileCount: 0 }],
    ['versão HMAC divergente', { ...coverage, hmacKeyVersion: 2 }],
  ])('falha fechado quando o índice está %s', async (_label, marker) => {
    const fake = createFakeFirestore(marker ? coverageEntry(marker) : {});
    await expect(reserve(fake, authCandidate())).rejects.toMatchObject({
      name: 'IdentityReservationError',
      code: 'coverage_unproven',
    });
    expect(fake.operations.map(({ type }) => type)).toEqual(['get']);
    expect(fake.transaction.pending.size).toBe(0);
  });

  it('não aceita marcador legado completo sustentado apenas por contagens iguais', async () => {
    const legacyMarker = {
      schemaVersion: 1, status: 'complete', hmacKeyVersion: 1,
      legacyProfileCount: 0, indexedLegacyProfileCount: 0,
      completedAt: { toDate: () => new Date('2026-01-01T00:00:00.000Z') },
    };
    const fake = createFakeFirestore(coverageEntry(legacyMarker));
    await expect(reserve(fake, authCandidate())).rejects.toMatchObject({
      name: 'IdentityReservationError', code: 'coverage_unproven',
    });
    expect(fake.transaction.pending.size).toBe(0);
  });

  it('reconhece repetição idempotente para o mesmo UID e tenant sem sobrescrever perfil', async () => {
    const fake = createFakeFirestore(coverageEntry());
    const input = authCandidate();
    const first = await reserve(fake, input);
    fake.commit();
    fake.operations.length = 0;
    fake.transaction.pending.clear();

    const repeated = await reserve(fake, input);

    expect(repeated.status).toBe('idempotent');
    expect(fake.operations.map(({ type }) => type)).toEqual(['get', 'get', 'get']);
    expect(fake.transaction.pending.size).toBe(0);
    expect(repeated.identityRef.path).toBe(first.identityRef.path);
  });

  it.each([
    ['UID', { uid: 'uid-2' }, 'different_uid'],
    ['tenant', { empresaId: 'tenant-b' }, 'different_tenant'],
  ])('rejeita conflito de %s', async (_label, candidateChanges, reason) => {
    const fake = createFakeFirestore(coverageEntry());
    const original = authCandidate();
    await reserve(fake, original);
    fake.commit();

    const conflicting = authCandidate({ ...candidateChanges });
    await expect(reserve(fake, conflicting)).rejects.toMatchObject({
      name: 'IdentityReservationError',
      code: 'identity_conflict',
      conflictReason: reason,
    });
  });

  it('impede conversão de Root em conta empresarial', async () => {
    const fake = createFakeFirestore(coverageEntry());
    const root = rootCandidate();
    await reserve(fake, root);
    fake.commit();

    await expect(reserve(fake, authCandidate({ email: root.email }))).rejects.toMatchObject({
      code: 'identity_conflict',
      conflictReason: 'root_identity',
    });
  });

  it('não associa placeholder automaticamente', async () => {
    const placeholderEmail = 'placeholder@example.com';
    const fake = createFakeFirestore(coverageEntry());
    const indexRef = identityEmailKeyReference(fake.db, placeholderEmail, keyConfig);
    const record = {
      schemaVersion: 1,
      state: IDENTITY_STATE.PLACEHOLDER,
      emailNormalizado: placeholderEmail,
      profileId: 'legacy-placeholder',
      empresaId: 'tenant-a',
    };
    fake.docs.set(indexRef.path, record);
    fake.docs.set('usuarios/legacy-placeholder', {
      tipoIdentidade: IDENTITY_STATE.PLACEHOLDER,
      email: placeholderEmail,
      emailNormalizado: placeholderEmail,
      empresaId: 'tenant-a',
      role: 'vendedor',
      ativo: false,
      superAdmin: false,
    });

    await expect(reserve(fake, authCandidate({ email: placeholderEmail }))).rejects.toMatchObject({
      code: 'identity_conflict',
      conflictReason: 'placeholder_requires_manual_link',
    });
  });

  it('rejeita registro existente inconsistente e perfil sem registro de índice', async () => {
    const input = authCandidate();
    const fake = createFakeFirestore(coverageEntry());
    const indexRef = identityEmailKeyReference(fake.db, input.email, keyConfig);
    fake.docs.set(indexRef.path, {
      schemaVersion: 1,
      state: IDENTITY_STATE.AUTH,
      emailNormalizado: 'other@example.com',
      uid: 'uid-1',
      empresaId: 'tenant-a',
      profileId: 'uid-1',
    });
    fake.docs.set('usuarios/uid-1', input.profile);
    await expect(reserve(fake, input)).rejects.toMatchObject({ code: 'invalid_identity_record' });

    const unindexed = createFakeFirestore({
      ...coverageEntry(),
      'usuarios/uid-1': input.profile,
    });
    await expect(reserve(unindexed, input)).rejects.toMatchObject({ code: 'profile_unindexed' });
  });

  it('não persiste reserva quando a transação é abortada depois da preparação', async () => {
    const fake = createFakeFirestore(coverageEntry());
    const input = authCandidate();
    let result;
    await expect((async () => {
      result = await reserve(fake, input);
      throw new Error('synthetic transaction abort');
    })()).rejects.toThrow('synthetic transaction abort');

    expect(fake.docs.has(result.identityRef.path)).toBe(false);
    expect(fake.docs.has(result.profileRef.path)).toBe(false);
    expect(fake.transaction.pending.size).toBe(2);
  });

  it('falha sem configuração HMAC antes de consultar ou gravar no Firestore', async () => {
    const fake = createFakeFirestore(coverageEntry());
    const input = authCandidate();
    await expect(reserveIdentityInTransaction(fake.transaction, fake.db, {
      ...input,
      keyConfig: { keyVersion: 1 },
    })).rejects.toBeInstanceOf(IdentityError);
    expect(fake.operations).toEqual([]);
    expect(fake.transaction.pending.size).toBe(0);
  });
});
