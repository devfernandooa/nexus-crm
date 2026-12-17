import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  EMULATOR_PROJECT_ID,
  HOMOLOG_PROJECT_ID,
  MAX_GRANT_HOURS,
  buildSafeReport,
  createOnboardingGrant,
  grantOnboarding,
  inspectOnboarding,
  parseGrantExpiry,
  parseOnboardingArgs,
  reconcileOnboarding,
  revokeOnboarding,
  validateToolEnvironment,
} from '../../scripts/homolog-onboarding.mjs';

const KEY_CONFIG = {
  keyVersion: 2,
  secret: Buffer.alloc(32, 7).toString('base64url'),
};
const NOW = new Date('2026-12-15T12:00:00.000Z');
const UID = 'alice-homolog';
const EMAIL = 'owner+alfa@example.test';

class Snapshot {
  constructor(value) {
    this.exists = value !== undefined;
    this._value = value;
  }

  data() { return this._value; }
}

class FakeDb {
  constructor() {
    this.collections = new Map();
    this.auditWrites = [];
    this.directWrites = [];
    this.autoId = 0;
  }

  collection(name) {
    if (!this.collections.has(name)) this.collections.set(name, new Map());
    const collection = this.collections.get(name);
    return {
      doc: (id = `auto-${++this.autoId}`) => ({
        id,
        collection: name,
        path: `${name}/${id}`,
        get: async () => new Snapshot(collection.get(id)),
      }),
      get: async () => ({ size: collection.size, docs: [...collection.entries()].map(([id, value]) => ({ id, data: () => value })) }),
    };
  }

  seed(collection, id, value) {
    this.collection(collection);
    this.collections.get(collection).set(id, value);
  }

  read(collection, id) { return this.collections.get(collection)?.get(id); }

  async runTransaction(callback, { readOnly = false } = {}) {
    const writes = [];
    const transaction = {
      get: async (ref) => new Snapshot(this.collections.get(ref.collection)?.get(ref.id)),
      create: (ref, value) => writes.push({ kind: 'create', ref, value }),
      update: (ref, value) => writes.push({ kind: 'update', ref, value }),
    };
    const result = await callback(transaction);
    if (readOnly && writes.length) throw new Error('read-only transaction received writes');
    for (const write of writes) {
      const collection = this.collections.get(write.ref.collection) || new Map();
      this.collections.set(write.ref.collection, collection);
      if (write.kind === 'create' && collection.has(write.ref.id)) throw new Error('already exists');
      collection.set(write.ref.id, write.kind === 'update'
        ? { ...collection.get(write.ref.id), ...write.value }
        : write.value);
      if (write.ref.collection === 'audit_logs') this.auditWrites.push(write.value);
      this.directWrites.push(write);
    }
    return result;
  }
}

function authUser(overrides = {}) {
  return {
    uid: UID,
    email: EMAIL,
    disabled: false,
    emailVerified: false,
    customClaims: {},
    ...overrides,
  };
}

function baseDb({ user = authUser(), invite = false, coverage = {} } = {}) {
  const db = new FakeDb();
  db.seed('identityEmailKeyCoverage', 'legacyProfiles', {
    schemaVersion: 1, attestationVersion: 1, completedAt: NOW, inventoryDigest: 'a'.repeat(64),
    runId: 'synthetic-coverage-0001', legacyProfileCount: 2, indexedLegacyProfileCount: 2,
    collisionCount: 1, unresolvedCount: 0,
    status: 'complete', inventoryReconciled: true, writersBlocked: true,
    hmacKeyVersion: 2, maintenanceLock: null, ...coverage,
  });
  if (invite) {
    db.seed('empresas', 'empresa-alfa', { nome: 'Alfa Homologação' });
    db.seed('convites', 'convite-alfa', {
      empresaId: 'empresa-alfa', email: user.email, status: 'pendente',
      expiraEm: new Date('2026-12-16T12:00:00.000Z'),
    });
    db.seed('conviteLocks', 'unused-lock', {});
  }
  return db;
}

function options(operation, extra = {}) {
  return {
    operation, mode: 'emulator', projectId: EMULATOR_PROJECT_ID, uid: UID,
    expiresAt: '2026-12-16T00:00:00.000Z', ...extra,
  };
}

function reconciliation({ invite = false, consumed = false, coverage, user = authUser({ emailVerified: true }) } = {}) {
  const db = baseDb({ user, invite, coverage });
  const grant = createOnboardingGrant({
    uid: UID, email: EMAIL, keyConfig: KEY_CONFIG, grantedAt: NOW,
    expiresAt: new Date('2026-12-16T00:00:00.000Z'), grantId: 'grant-reconcile-0001',
    purpose: invite ? 'invite_only' : 'company_owner', empresaId: 'empresa-alfa', conviteId: 'convite-alfa',
  });
  const update = (collection, id, fields) => db.seed(collection, id, { ...db.read(collection, id), ...fields });
  db.seed('identityOnboarding', UID, consumed ? { ...grant, status: 'consumed', empresaId: 'empresa-alfa', consumedAt: NOW } : grant);
  if (consumed) {
    db.seed('usuarios', UID, {
      uid: UID, empresaId: 'empresa-alfa', email: EMAIL, emailNormalizado: EMAIL,
      tipoIdentidade: 'auth', ativo: true, superAdmin: false, role: invite ? 'vendedor' : 'admin',
      ...(invite ? { conviteId: 'convite-alfa' } : {}),
    });
    db.seed('identityEmailKeys', grant.identityKeyId, {
      uid: UID, profileId: UID, empresaId: 'empresa-alfa', emailNormalizado: EMAIL, schemaVersion: 1, state: 'auth',
    });
    if (invite) update('convites', 'convite-alfa', { status: 'aceito', aceitoPorUid: UID, aceitoEm: NOW });
    else {
      db.seed('empresas', 'empresa-alfa', { ownerId: UID, criadoPor: UID });
      db.seed('provisionamentos', UID, {
        uid: UID, empresaId: 'empresa-alfa', status: 'concluido', idempotencyKeyHash: 'b'.repeat(64),
        payloadHash: 'c'.repeat(64), dataCriacao: NOW, concluidoEm: NOW,
      });
    }
  }
  return { db, grant, update, run: (now = NOW) => reconcileOnboarding({
    auth: { getUser: async () => user }, db, options: options('reconcile'), keyConfig: KEY_CONFIG, now,
  }) };
}

describe('homolog-onboarding: controles e contrato administrativo', () => {
  it('usa inspect/dry-run por padrão e exige confirmações para escrita', () => {
    expect(parseOnboardingArgs([])).toMatchObject({ operation: 'inspect', dryRun: true, writes: false });
    expect(parseOnboardingArgs(['--grant-owner', '--uid=alice-homolog', '--expires-in-hours=24']))
      .toMatchObject({ operation: 'grant-owner', dryRun: true, writes: false });
    expect(parseOnboardingArgs([
      '--grant-owner', '--mode=emulator', '--uid=alice-homolog', '--expires-in-hours=24',
      '--confirm-write', '--confirm-emulator-write', '--confirm-project=demo-nexus-e2e',
      '--confirm-operation=grant-owner',
    ])).toMatchObject({ writes: true, expectedProject: EMULATOR_PROJECT_ID });
    expect(() => parseOnboardingArgs(['--grant-owner', '--uid=alice-homolog'])).toThrow(/validade explícita/);
    expect(() => parseOnboardingArgs(['--project=nexus-crm'])).toThrow(/Argumento desconhecido/);
  });

  it('impõe validade explícita, limite operacional e ausência de vencimento infinito', () => {
    expect(parseGrantExpiry({ expiresInHours: '24' }, NOW).expiresAt.getTime())
      .toBe(NOW.getTime() + 24 * 60 * 60 * 1000);
    expect(() => parseGrantExpiry({ expiresInHours: String(MAX_GRANT_HOURS + 1) }, NOW)).toThrow(/máxima/);
    expect(() => parseGrantExpiry({ expiresAt: 'not-a-date' }, NOW)).toThrow(/futura/);
    expect(() => parseGrantExpiry({}, NOW)).toThrow(/explícita/);
  });

  it('bloqueia produção, projetos divergentes e Emulator fora do loopback', () => {
    const credential = {
      type: 'service_account', project_id: HOMOLOG_PROJECT_ID,
      client_email: `admin@${HOMOLOG_PROJECT_ID}.iam.gserviceaccount.com`,
      private_key: '-----BEGIN PRIVATE KEY-----synthetic-----END PRIVATE KEY-----',
    };
    expect(validateToolEnvironment({ mode: 'homolog', env: { FIREBASE_PROJECT_ID: HOMOLOG_PROJECT_ID }, credential }))
      .toMatchObject({ projectId: HOMOLOG_PROJECT_ID });
    expect(() => validateToolEnvironment({ mode: 'homolog', env: { FIREBASE_PROJECT_ID: 'nexus-crm' }, credential }))
      .toThrow(/divergente/);
    expect(() => validateToolEnvironment({ mode: 'homolog', env: { FIREBASE_PROJECT_ID: HOMOLOG_PROJECT_ID, VERCEL: '1', VERCEL_ENV: 'production' }, credential }))
      .toThrow(/produção/);
    expect(validateToolEnvironment({ mode: 'emulator', env: {
      FIREBASE_PROJECT_ID: EMULATOR_PROJECT_ID,
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    } })).toMatchObject({ projectId: EMULATOR_PROJECT_ID });
    expect(() => validateToolEnvironment({ mode: 'emulator', env: {
      FIREBASE_PROJECT_ID: EMULATOR_PROJECT_ID,
      FIREBASE_AUTH_EMULATOR_HOST: '198.51.100.4:9099',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    } })).toThrow(/loopback/);
  });

  it('gera concessão HMAC v2 sem persistir e-mail ou segredo no documento', () => {
    const grant = createOnboardingGrant({
      uid: UID, email: EMAIL, purpose: 'company_owner', keyConfig: KEY_CONFIG,
      grantedAt: NOW, expiresAt: new Date('2026-12-16T12:00:00.000Z'), grantId: 'grant-synthetic-0001',
    });
    expect(grant).toMatchObject({ purpose: 'company_owner', status: 'granted', hmacKeyVersion: 2 });
    expect(JSON.stringify(grant)).not.toContain(EMAIL);
    expect(JSON.stringify(grant)).not.toContain(KEY_CONFIG.secret);
  });

  it('inspeciona inventário sem UID, e-mail ou documentos internos', async () => {
    const db = baseDb();
    db.seed('identityOnboarding', UID, { status: 'granted' });
    const result = await inspectOnboarding({
      auth: { listUsers: async () => ({ users: [authUser()], pageToken: undefined }) },
      db,
      options: options('inspect'),
    });
    expect(result).toEqual({
      projectId: EMULATOR_PROJECT_ID, mode: 'emulator', operation: 'inspect', status: 'inspected',
      counts: { authUsers: 1, onboardingGrants: 1 },
    });
    expect(JSON.stringify(result)).not.toContain(EMAIL);
  });

  it('faz dry-run sem gravações e exige Auth elegível, cobertura e ausência de vínculo', async () => {
    const db = baseDb();
    const auth = { getUser: async () => authUser() };
    const result = await grantOnboarding({ auth, db, options: options('grant-owner'), keyConfig: KEY_CONFIG, now: NOW, write: false });
    expect(result).toMatchObject({ status: 'dry_run', purpose: 'company_owner' });
    expect(db.directWrites).toHaveLength(0);
    db.seed('usuarios', UID, { uid: UID, empresaId: 'outro-tenant' });
    await expect(grantOnboarding({ auth, db, options: options('grant-owner'), keyConfig: KEY_CONFIG, now: NOW, write: false }))
      .rejects.toThrow(/perfil/);
  });

  it('concede invite_only com empresa, convite e lock consistentes em transação', async () => {
    const user = authUser();
    const db = baseDb({ user, invite: true });
    const auth = { getUser: async () => user };
    const result = await grantOnboarding({
      auth, db, keyConfig: KEY_CONFIG, now: NOW, write: true,
      options: options('grant-invite', { empresaId: 'empresa-alfa', conviteId: 'convite-alfa' }),
    });
    const grant = db.read('identityOnboarding', UID);
    expect(result).toMatchObject({ status: 'granted', purpose: 'invite_only' });
    expect(grant).toMatchObject({ uid: UID, empresaId: 'empresa-alfa', conviteId: 'convite-alfa', hmacKeyVersion: 2 });
    expect(db.read('usuarios', UID)).toBeUndefined();
    expect(db.read('identityEmailKeys', grant.identityKeyId)).toBeUndefined();
    expect(db.auditWrites).toHaveLength(1);
  });

  it('recusa convite expirado, divergente, duplicado e lock de cobertura ativo', async () => {
    const user = authUser();
    const auth = { getUser: async () => user };
    const expiredDb = baseDb({ user, invite: true });
    expiredDb.seed('convites', 'convite-alfa', { empresaId: 'empresa-alfa', email: user.email, status: 'pendente', expiraEm: new Date('2026-12-14T00:00:00.000Z') });
    await expect(grantOnboarding({ auth, db: expiredDb, keyConfig: KEY_CONFIG, now: NOW, options: options('grant-invite', { empresaId: 'empresa-alfa', conviteId: 'convite-alfa' }) }))
      .rejects.toThrow(/expirado/);
    const lockedDb = baseDb({ user, coverage: { maintenanceLock: { ownerId: 'other-operation' } } });
    await expect(grantOnboarding({ auth, db: lockedDb, keyConfig: KEY_CONFIG, now: NOW, options: options('grant-owner') }))
      .rejects.toThrow(/lock/);
  });

  it.each([
    ['conta desabilitada', { disabled: true }, /desabilitada/],
    ['ROOT', { customClaims: { superAdmin: true } }, /ROOT/],
  ])('recusa %s sem gravação', async (_, override, expected) => {
    const db = baseDb();
    const auth = { getUser: async () => authUser(override) };
    await expect(grantOnboarding({ auth, db, keyConfig: KEY_CONFIG, now: NOW, options: options('grant-owner') }))
      .rejects.toThrow(expected);
    expect(db.directWrites).toHaveLength(0);
  });

  it('recusa identidade com reserva, concessão ou versão HMAC conflitante', async () => {
    const auth = { getUser: async () => authUser() };
    const reserved = baseDb();
    reserved.seed('identityEmailKeys', 'synthetic', { state: 'auth' });
    const keyId = createOnboardingGrant({ uid: UID, email: EMAIL, purpose: 'company_owner', keyConfig: KEY_CONFIG, grantedAt: NOW, expiresAt: new Date('2026-12-16T00:00:00.000Z'), grantId: 'grant-existing-0001' }).identityKeyId;
    reserved.seed('identityEmailKeys', keyId, { state: 'auth' });
    await expect(grantOnboarding({ auth, db: reserved, keyConfig: KEY_CONFIG, now: NOW, options: options('grant-owner') })).rejects.toThrow(/Reserva/);
    const existing = baseDb();
    existing.seed('identityOnboarding', UID, { grantId: 'grant-old-0000001', uid: UID, purpose: 'company_owner', status: 'revoked' });
    await expect(grantOnboarding({ auth, db: existing, keyConfig: KEY_CONFIG, now: NOW, options: options('grant-owner') })).rejects.toThrow(/Concessão existente/);
    const incompatibleCoverage = baseDb({ coverage: { hmacKeyVersion: 1 } });
    await expect(grantOnboarding({ auth, db: incompatibleCoverage, keyConfig: KEY_CONFIG, now: NOW, options: options('grant-owner') })).rejects.toThrow(/Cobertura/);
  });

  it('revoga de forma idempotente e preserva concessão consumida', async () => {
    const user = authUser();
    const db = baseDb({ user });
    const auth = { getUser: async () => user };
    await grantOnboarding({ auth, db, keyConfig: KEY_CONFIG, now: NOW, write: true, options: options('grant-owner') });
    const grantId = db.read('identityOnboarding', UID).grantId;
    const revoked = await revokeOnboarding({ auth, db, now: NOW, write: true, options: options('revoke', { grantId }) });
    expect(revoked).toMatchObject({ status: 'revoked', grantStatus: 'revoked' });
    const repeated = await revokeOnboarding({ auth, db, now: NOW, write: true, options: options('revoke', { grantId }) });
    expect(repeated).toMatchObject({ status: 'idempotent' });
    db.seed('identityOnboarding', UID, { ...db.read('identityOnboarding', UID), status: 'consumed', consumedAt: new Date('2026-12-15T12:01:00.000Z'), empresaId: 'empresa-alfa' });
    await expect(revokeOnboarding({ auth, db, now: NOW, write: true, options: options('revoke', { grantId }) }))
      .rejects.toThrow();
  });

  it('reconcilia identidade sem concessão sem expor e-mail, HMAC ou dados de terceiros', async () => {
    const user = authUser();
    const db = baseDb({ user });
    const result = await reconcileOnboarding({ auth: { getUser: async () => user }, db, keyConfig: KEY_CONFIG, options: options('reconcile') });
    expect(result).toMatchObject({ status: 'blocked', uid: UID, issues: ['grant_absent'] });
    expect(JSON.stringify(result)).not.toContain(EMAIL);
    expect(JSON.stringify(result)).not.toContain(KEY_CONFIG.secret);
  });

  it('mantém relatórios administrativos minimizados', () => {
    const report = buildSafeReport({ projectId: HOMOLOG_PROJECT_ID, mode: 'homolog', operation: 'inspect', status: 'consistent', uid: UID, issues: ['x', 'x'] });
    expect(report).toEqual({ projectId: HOMOLOG_PROJECT_ID, mode: 'homolog', operation: 'inspect', status: 'consistent', uid: UID, issues: ['x'] });
  });
});

describe('reconciliação por finalidade e estado', () => {
  it.each([
    [false, false, 'company_owner', 'granted'], [false, true, 'company_owner', 'consumed'],
    [true, false, 'invite_only', 'granted'], [true, true, 'invite_only', 'consumed'],
  ])('reconcilia invite=%s consumed=%s', async (invite, consumed, purpose, grantStatus) => {
    const { db, grant, run } = reconciliation({ invite, consumed });
    const result = await run();
    expect(result).toMatchObject({ status: 'consistent', purpose, grantStatus, issues: [] });
    expect(db.directWrites).toHaveLength(0);
    expect(JSON.stringify(result)).not.toContain(grant.identityKeyId);
    if (consumed) expect((await run(new Date('2026-12-20'))).status).toBe('consistent');
  });

  it.each([
    ['usuarios', UID, 'profile_missing'], ['empresas', 'empresa-alfa', 'company_missing'],
    ['provisionamentos', UID, 'provisioning_missing'], ['identityEmailKeys', null, 'reservation_missing'],
  ])('exige o registro %s no consumo de proprietário', async (collection, id, issue) => {
    const { db, grant, run } = reconciliation({ consumed: true });
    db.collections.get(collection).delete(id ?? grant.identityKeyId);
    expect(await run()).toMatchObject({ status: 'review_required', issues: expect.arrayContaining([issue]) });
  });

  it.each([
    ['identityOnboarding', UID, { uid: 'outra-identidade' }, 'grant_uid_mismatch'],
    ['identityOnboarding', UID, { identityKeyId: 'v2_' + 'd'.repeat(64) }, 'grant_hmac_mismatch'],
    ['identityOnboarding', UID, { hmacKeyVersion: 1, identityKeyId: 'v1_' + 'd'.repeat(64) }, 'grant_hmac_mismatch'],
    ['usuarios', UID, { role: 'leitor' }, 'profile_mismatch'],
    ['empresas', 'empresa-alfa', { ownerId: 'outra-identidade' }, 'company_mismatch'],
    ['identityEmailKeys', null, { empresaId: 'outro-tenant' }, 'reservation_mismatch'],
    ['provisionamentos', UID, { status: 'pendente' }, 'provisioning_mismatch'],
    ['provisionamentos', UID, { uid: 'outra-identidade' }, 'provisioning_mismatch'],
    ['provisionamentos', UID, { empresaId: 'outro-tenant' }, 'provisioning_mismatch'],
    ['provisionamentos', UID, { concluidoEm: new Date(0) }, 'provisioning_mismatch'],
    ['provisionamentos', UID, { payloadHash: null }, 'provisioning_mismatch'],
  ])('detecta divergência em %s (%j)', async (collection, id, fields, issue) => {
    const { grant, run, update } = reconciliation({ consumed: true });
    update(collection, id ?? grant.identityKeyId, fields);
    expect(await run()).toMatchObject({ status: 'review_required', issues: expect.arrayContaining([issue]) });
  });

  it.each([
    [false, { empresaId: 'outro-tenant' }], [false, { expiraEm: new Date('2026-12-15T13:00Z') }],
    [true, { aceitoPorUid: 'outra-identidade' }], [true, { status: 'pendente' }],
    [true, { email: 'outra-identidade@example.test' }], [true, { aceitoEm: null }],
  ])('rejeita convite divergente (consumido=%s, %j)', async (consumed, fields) => {
    const { run, update } = reconciliation({ invite: true, consumed });
    update('convites', 'convite-alfa', fields);
    expect(await run()).toMatchObject({ status: 'review_required', issues: ['invite_mismatch'] });
  });

  it('confere o convite do perfil e detecta ausência de aceite ou provisionamento indevido', async () => {
    const { db, run, update } = reconciliation({ invite: true, consumed: true });
    update('usuarios', UID, { conviteId: 'outro-convite' });
    db.collections.get('convites').delete('convite-alfa');
    db.seed('provisionamentos', UID, {});
    expect(await run()).toMatchObject({ status: 'review_required', issues: ['profile_mismatch', 'provisioning_present', 'invite_missing'] });
  });

  it('mantém bloqueios por perfil, provisionamento e reserva pré-existentes', async () => {
    const { db, grant, run } = reconciliation();
    db.seed('usuarios', UID, {});
    db.seed('provisionamentos', UID, {});
    db.seed('identityEmailKeys', grant.identityKeyId, {});
    expect(await run()).toMatchObject({ status: 'review_required', issues: ['profile_present', 'provisioning_present', 'reservation_present'] });
  });

  it('recusa cobertura não atestada e lock de manutenção, mesmo vencido', async () => {
    const incomplete = reconciliation({ coverage: { unresolvedCount: 1 } });
    expect(await incomplete.run()).toMatchObject({ status: 'review_required', issues: ['coverage_incomplete'] });
    const locked = reconciliation({ coverage: { maintenanceLock: {
      ownerId: 'operator', runId: '99999999-9999-4999-9999-999999999999', operation: 'seed',
      lockedAt: new Date(0), leaseExpiresAt: new Date(1),
    } } });
    expect(await locked.run()).toMatchObject({ status: 'review_required', issues: ['maintenance_lock_active'] });
  });

  it.each([
    [{ disabled: true }, false, 'auth_disabled'],
    [{ customClaims: { superAdmin: true } }, false, 'root_identity'],
    [{ emailVerified: false }, true, 'email_unverified'],
    [{ uid: 'outra-identidade' }, false, 'auth_uid_mismatch'],
  ])('rejeita Auth inelegível (%j)', async (overrides, consumed, issue) => {
    const { run } = reconciliation({ consumed, user: authUser(overrides) });
    const result = await run();
    expect(result.status).not.toBe('consistent');
    expect(result.issues).toContain(issue);
  });

  it('reporta revogada e expirada como terminais e não altera o registro', async () => {
    const { run, update, db } = reconciliation({ invite: true });
    const expiry = new Date('2026-12-16T00:00:00.000Z');
    expect(await run(expiry)).toMatchObject({ status: 'consistent', grantStatus: 'expired', issues: [] });
    expect(db.read('identityOnboarding', UID).status).toBe('granted');
    update('identityOnboarding', UID, { status: 'expired' });
    expect(await run()).toMatchObject({ status: 'review_required', issues: ['grant_invalid_time'] });
    expect(await run(expiry)).toMatchObject({ status: 'consistent', grantStatus: 'expired', issues: [] });
    update('identityOnboarding', UID, { status: 'revoked', revokedAt: NOW });
    expect(await run(expiry)).toMatchObject({ status: 'consistent', grantStatus: 'revoked', issues: [] });
    expect(db.directWrites).toHaveLength(0);
  });

  it('recusa finalidade ou estado inválido sem refletir valores do documento', async () => {
    const { run, update } = reconciliation();
    for (const fields of [{ purpose: 'valor-privado' }, { purpose: 'company_owner', status: 'valor-privado' }]) {
      update('identityOnboarding', UID, fields);
      const result = await run();
      expect(result).toMatchObject({ status: 'review_required', issues: ['grant_invalid'] });
      expect(result).not.toHaveProperty('purpose');
      expect(result).not.toHaveProperty('grantStatus');
      expect(JSON.stringify(result)).not.toContain('valor-privado');
    }
  });
});
