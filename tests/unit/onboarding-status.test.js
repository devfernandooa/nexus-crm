import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { deriveIdentityKey } from '../../api/_identity.js';

const mocks = vi.hoisted(() => ({
  exigir: vi.fn(), ensure: vi.fn(), getAuth: vi.fn(), db: null, user: null,
}));
vi.mock('../../api/_auth.js', () => ({
  exigirUsuarioAutenticado: mocks.exigir,
  ensureAdminApp: mocks.ensure,
  getAdminDb: () => mocks.db,
}));
vi.mock('firebase-admin/auth', () => ({ getAuth: mocks.getAuth }));

import handler from '../../api/onboarding-status.js';

const secret = Buffer.alloc(32, 4).toString('base64url');
const keyConfig = { secret, keyVersion: 2 };
const UID = 'uid-status';
const email = 'alice+owner@example.test';

function grant(overrides = {}) {
  return {
    schemaVersion: 1, uid: UID, grantId: 'grant-status-000001', purpose: 'company_owner',
    status: 'granted', source: 'admin', grantedBy: 'onboarding_admin',
    grantedAt: new Date('2026-01-01T00:00:00Z'), expiresAt: new Date('2036-01-01T00:00:00Z'),
    identityKeyId: deriveIdentityKey(email, keyConfig), hmacKeyVersion: 2, ...overrides,
  };
}

function dbWith({ profile = null, provisioning = null, onboarding = null } = {}) {
  const values = { usuarios: profile, provisionamentos: provisioning, identityOnboarding: onboarding };
  const gets = [];
  const db = { writes: 0, collection: vi.fn((name) => ({ doc: vi.fn(() => ({ get: vi.fn(async () => {
    gets.push(name);
    const value = values[name];
    return { exists: value !== null, data: () => value };
  }) })) })) };
  return { db, gets };
}

async function invoke(method = 'GET') {
  const res = {
    statusCode: 200, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ method, headers: {} }, res);
  return res;
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXUS_IDENTITY_HMAC_SECRET = secret;
  process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION = '2';
  mocks.ensure.mockReturnValue({});
  mocks.exigir.mockResolvedValue({ uid: UID, superAdmin: false, currentCustomClaims: {} });
  mocks.user = { uid: UID, email, emailVerified: true, disabled: false, customClaims: {} };
  mocks.getAuth.mockReturnValue({ getUser: vi.fn(async () => mocks.user) });
});
describe('GET /api/onboarding-status', () => {
  it('exige GET e não inicializa a consulta sem sessão válida', async () => {
    const { db } = dbWith(); mocks.db = db;
    const res = await invoke('POST');
    expect(res.statusCode).toBe(405);
    expect(mocks.exigir).not.toHaveBeenCalled();
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('retorna owner_ready sem expor HMAC ou documentos', async () => {
    const { db } = dbWith({ onboarding: grant() }); mocks.db = db;
    const res = await invoke();
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ status: 'owner_ready' });
    expect(JSON.stringify(res.body)).not.toContain('identityKeyId');
    expect(JSON.stringify(res.body)).not.toContain('grant-status');
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('exige verificacao de e-mail antes de classificar o proprietario como pronto', async () => {
    mocks.user.emailVerified = false;
    const { db } = dbWith({ onboarding: grant() }); mocks.db = db;
    const res = await invoke();
    expect(res.body).toEqual({ status: 'email_verification_required' });
  });

  it.each([
    [null, 'pending_authorization'],
    [grant({ expiresAt: new Date('2026-01-02T00:00:00Z') }), 'blocked'],
    [grant({ status: 'revoked', revokedAt: new Date('2026-01-02T00:00:00Z') }), 'blocked'],
    [grant({ purpose: 'invite_only', empresaId: 'tenant', conviteId: 'invite' }), 'invite_required'],
    [grant({ uid: 'uid-divergente' }), 'review_required'],
    [grant({ identityKeyId: 'v2_' + '0'.repeat(64) }), 'review_required'],
  ])('respeita a concessão de conta não verificada (%#)', async (onboarding, status) => {
    mocks.user.emailVerified = false;
    const { db } = dbWith({ onboarding }); mocks.db = db;
    expect((await invoke()).body).toEqual({ status });
    expect(db.writes).toBe(0);
  });

  it('reconhece provisionamento consistente sem expor o tenant', async () => {
    const { db } = dbWith({
      profile: { uid: UID, empresaId: 'tenant-1', ativo: true },
      provisioning: { status: 'concluido', empresaId: 'tenant-1' },
    }); mocks.db = db;
    const res = await invoke();
    expect(res.body).toEqual({ status: 'already_provisioned' });
  });

  it('envia estados incompletos para revisao e concessoes vencidas para bloqueio', async () => {
    const incomplete = dbWith({ profile: { uid: UID } }); mocks.db = incomplete.db;
    expect((await invoke()).body).toEqual({ status: 'review_required' });

    const expired = dbWith({ onboarding: grant({ expiresAt: new Date('2026-01-02T00:00:00Z') }) });
    mocks.db = expired.db;
    expect((await invoke()).body).toEqual({ status: 'blocked' });
  });

  it.each([
    [{}, 'pending_authorization'],
    [{ onboarding: grant({ purpose: 'invite_only', empresaId: 'tenant', conviteId: 'invite' }) }, 'invite_required'],
    [{ onboarding: grant({ status: 'revoked', revokedAt: new Date('2026-01-02T00:00:00Z') }) }, 'blocked'],
  ])('classifica o estado sem gravar %#', async (data, expected) => {
    const { db } = dbWith(data); mocks.db = db;
    const res = await invoke();
    expect(res.body).toEqual({ status: expected });
    expect(db.writes).toBe(0);
  });

  it('trata ROOT separadamente', async () => {
    mocks.exigir.mockResolvedValueOnce({ uid: UID, superAdmin: true, currentCustomClaims: { superAdmin: true } });
    const { db } = dbWith({ onboarding: grant() }); mocks.db = db;
    const res = await invoke();
    expect(res.body).toEqual({ status: 'blocked', reason: 'root' });
  });

  it('não aceita UID ou finalidade do cliente', async () => {
    const { db } = dbWith({ onboarding: grant() }); mocks.db = db;
    await handler({ method: 'GET', query: { uid: 'outro', purpose: 'company_owner' }, headers: {} }, {
      setHeader() {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; },
    });
    expect(mocks.db.collection).toHaveBeenCalledWith('identityOnboarding');
    expect(mocks.db.collection().doc).not.toHaveBeenCalledWith('outro');
  });
});
