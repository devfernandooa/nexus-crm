import { beforeEach, describe, expect, it, vi } from 'vitest';
import process from 'node:process';
import { deriveIdentityKey } from '../../api/_identity.js';

const mocks = vi.hoisted(() => ({
  getApps: vi.fn(),
  initializeApp: vi.fn(),
  cert: vi.fn((value) => value),
  getAuth: vi.fn(),
  verifyIdToken: vi.fn(),
  getUser: vi.fn(),
  getFirestore: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
  state: null,
}));

vi.mock('firebase-admin/app', () => ({
  getApps: mocks.getApps,
  initializeApp: mocks.initializeApp,
  cert: mocks.cert,
}));
vi.mock('firebase-admin/auth', () => ({ getAuth: mocks.getAuth }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: mocks.getFirestore,
  FieldValue: { serverTimestamp: mocks.serverTimestamp },
}));

import handler from '../../api/provisionar-empresa.js';

const UID = 'new-user-1';
const EMAIL = 'verified@example.com';
const BODY = { nome: 'Pessoa Nova', nomeEmpresa: 'Empresa Nova' };
const KEY = 'request-key-00000001';

function createDb(state) {
  let nextId = 0;
  const collections = new Map();
  const ref = (collection, id) => ({ collection, id });
  const collection = vi.fn((name) => {
    if (!collections.has(name)) {
      const coll = { doc: vi.fn((id) => ref(name, id || `generated-${++nextId}`)) };
      coll.where = vi.fn((field, operator, value) => ({
        collection: name,
        filters: [[field, operator, value]],
        limit: vi.fn(function (count) { this.max = count; return this; }),
      }));
      collections.set(name, coll);
    }
    return collections.get(name);
  });
  let tail = Promise.resolve();
  const runTransaction = vi.fn(async (callback) => {
    let release;
    const previous = tail;
    tail = new Promise((resolve) => { release = resolve; });
    await previous;
    const pending = [];
    const tx = {
      get: vi.fn(async (target) => {
        if (target.filters) {
          const matches = [...state[target.collection].entries()]
            .filter(([, data]) => target.filters.every(([field, operator, value]) => operator === '==' && data[field] === value))
            .slice(0, target.max || Infinity)
            .map(([id, data]) => ({ id, exists: true, data: () => ({ ...data }) }));
          return { empty: matches.length === 0, docs: matches };
        }
        const data = state[target.collection].get(target.id);
        return { exists: data !== undefined, id: target.id, ref: target, data: () => data && { ...data } };
      }),
      create: vi.fn((target, data) => pending.push({ target, data })),
      update: vi.fn((target, data) => pending.push({ target, data, update: true })),
    };
    try {
      const result = await callback(tx);
      for (const write of pending) {
        if (!write.update && state[write.target.collection].has(write.target.id)) {
          throw Object.assign(new Error('already exists'), { code: 'already-exists' });
        }
      }
      for (const write of pending) {
        if (write.update) state[write.target.collection].set(write.target.id, {
          ...(state[write.target.collection].get(write.target.id) || {}), ...write.data,
        });
        else state[write.target.collection].set(write.target.id, write.data);
      }
      return result;
    } finally {
      release();
    }
  });
  return { collection, runTransaction };
}

function setup(options = {}) {
  const state = {
    usuarios: new Map(options.userProfile ? [[UID, options.userProfile]] : []),
    provisionamentos: new Map(),
    empresas: new Map(),
    conviteIndexMigracoes: new Map(),
    convites: new Map(),
    conviteLocks: new Map(),
    ...Object.fromEntries(['contatos', 'negocios', 'produtos', 'tarefas', 'chamados',
      'solicitacoes_compra', 'solicitacoesDesbloqueio', 'whatsapp_sessoes', 'sessoes_telegram',
      'webhook_eventos'].map((nome) => [nome, new Map()])),
    audit_logs: new Map(),
    identityEmailKeys: new Map(),
    identityOnboarding: new Map(),
    identityEmailKeyCoverage: new Map([['legacyProfiles', {
      schemaVersion: 1,
      status: 'complete',
      attestationVersion: 1,
      hmacKeyVersion: 2,
      legacyProfileCount: 0,
      indexedLegacyProfileCount: 0,
      collisionCount: 0, unresolvedCount: 0, writersBlocked: true,
      inventoryReconciled: true, inventoryDigest: 'a'.repeat(64), runId: 'synthetic-run-provision',
      completedAt: { toDate: () => new Date('2026-01-01T00:00:00.000Z') },
    }]]),
  };
  const db = createDb(state);
  mocks.state = state;
  mocks.getApps.mockReturnValue(options.existingApp ? [{ name: 'existing', options: { projectId: 'test-project' } }] : []);
  mocks.initializeApp.mockReturnValue({ name: 'admin-app', options: { projectId: 'test-project' } });
  mocks.getAuth.mockReturnValue({ verifyIdToken: mocks.verifyIdToken, getUser: mocks.getUser });
  mocks.getFirestore.mockReturnValue(db);
  mocks.verifyIdToken.mockResolvedValue({ uid: UID });
  mocks.getUser.mockResolvedValue({
    uid: UID,
    email: EMAIL,
    displayName: 'Nome verificado no Auth',
    emailVerified: true,
    customClaims: {},
  });
  if (options.onboarding !== false) {
    const onboardingEmail = options.onboardingEmail || EMAIL;
    const keyConfig = { secret: process.env.NEXUS_IDENTITY_HMAC_SECRET, keyVersion: 2 };
    state.identityOnboarding.set(UID, {
      schemaVersion: 1,
      uid: UID,
      grantId: 'synthetic-grant-000001',
      purpose: options.onboardingPurpose || 'company_owner',
      status: options.onboardingStatus || 'granted',
      source: 'admin',
      grantedBy: 'onboarding_admin',
      grantedAt: new Date('2026-01-01T00:00:00.000Z'),
      expiresAt: new Date('2036-01-01T00:00:00.000Z'),
      identityKeyId: deriveIdentityKey(onboardingEmail, keyConfig),
      hmacKeyVersion: 2,
      ...(options.onboardingPurpose === 'invite_only' ? { empresaId: 'tenant-invite', conviteId: 'invite-1' } : {}),
      ...(options.onboardingStatus === 'consumed' ? {
        empresaId: 'tenant-consumed', consumedAt: new Date('2026-01-02T00:00:00.000Z'),
      } : {}),
      ...(options.onboardingStatus === 'revoked' ? { revokedAt: new Date('2026-01-02T00:00:00.000Z') } : {}),
    });
  }
  return { state, db };
}

function request({ method = 'POST', body = BODY, token = 'valid-token', key = KEY, claims = {} } = {}) {
  return {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body,
    claims,
  };
}

async function invoke(req = request()) {
  const res = {
    status: vi.fn(function (code) { this.statusCode = code; return this; }),
    json: vi.fn(function (body) { this.body = body; return this; }),
  };
  await handler(req, res);
  return res;
}

function expectNoWrites(state) {
  expect(state.conviteIndexMigracoes.size).toBe(0);
  expect(state.identityEmailKeys.size).toBe(0);
  expect(state.empresas.size).toBe(0);
  expect(state.usuarios.size).toBe(0);
  expect(state.provisionamentos.size).toBe(0);
  expect(state.audit_logs.size).toBe(0);
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.FIREBASE_PROJECT_ID;
  delete process.env.VITE_FIREBASE_PROJECT_ID;
  delete process.env.FIREBASE_CLIENT_EMAIL;
  delete process.env.FIREBASE_PRIVATE_KEY;
  process.env.FIREBASE_PROJECT_ID = 'test-project';
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
    project_id: 'test-project',
    client_email: 'unit-test@test-project.iam.gserviceaccount.com',
    private_key: 'synthetic-private-key',
  });
  process.env.NEXUS_IDENTITY_HMAC_SECRET = 'dGVzdC1vbmx5LW5leHVzLWlkZW50aXR5LWtleS0zMi1ieXRlcyE';
  process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION = '2';
  delete process.env.GCLOUD_PROJECT;
  delete process.env.GOOGLE_CLOUD_PROJECT;
});

describe('api/provisionar-empresa', () => {
  it('rejeita métodos diferentes de POST sem inicializar Firebase', async () => {
    setup();
    const res = await invoke(request({ method: 'GET' }));
    expect(res.statusCode).toBe(405);
    expect(mocks.initializeApp).not.toHaveBeenCalled();
  });

  it('exige bearer e chave de idempotência válidos', async () => {
    setup();
    expect((await invoke(request({ token: '' }))).statusCode).toBe(401);
    expect((await invoke(request({ key: 'short' }))).statusCode).toBe(400);
  });

  it('rejeita token inválido ou revogado usando checkRevoked', async () => {
    setup();
    mocks.verifyIdToken.mockRejectedValueOnce(Object.assign(new Error('secret detail'), { code: 'auth/id-token-revoked' }));
    const res = await invoke();
    expect(res.statusCode).toBe(401);
    expect(res.body.mensagem).not.toContain('secret detail');
    expect(mocks.verifyIdToken).toHaveBeenCalledWith('valid-token', true);
  });

  it('classifica auth/id-token-expired como 401 sem expor detalhes internos', async () => {
    setup();
    mocks.verifyIdToken.mockRejectedValueOnce(Object.assign(new Error('expired token detail'), { code: 'auth/id-token-expired' }));
    const res = await invoke();
    expect(res.statusCode).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain('expired token detail');
  });

  it('classifica token inválido como 401 sem expor detalhes internos', async () => {
    setup();
    mocks.verifyIdToken.mockRejectedValueOnce(Object.assign(new Error('sensitive token detail'), { code: 'auth/invalid-id-token' }));
    const res = await invoke();
    expect(res.statusCode).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain('sensitive token detail');
  });

  it.each(['auth/internal-error', 'auth/quota-exceeded', 'auth/too-many-requests'])('classifica %s como indisponibilidade temporária', async (code) => {
    setup();
    mocks.verifyIdToken.mockRejectedValueOnce(Object.assign(new Error('private upstream detail'), { code }));
    const res = await invoke();
    expect(res.statusCode).toBe(503);
    expect(JSON.stringify(res.body)).not.toContain('private upstream detail');
  });

  it('classifica conta desabilitada como 403', async () => {
    setup();
    mocks.verifyIdToken.mockRejectedValueOnce(Object.assign(new Error('private disabled detail'), { code: 'auth/user-disabled' }));
    const res = await invoke();
    expect(res.statusCode).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain('private disabled detail');
  });

  it('classifica erro inesperado do Admin Auth como 500 sem expor detalhes', async () => {
    setup();
    mocks.verifyIdToken.mockRejectedValueOnce(Object.assign(new Error('private unexpected detail'), { code: 'auth/unexpected-error' }));
    const res = await invoke();
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('private unexpected detail');
  });

  it('consulta Auth e rejeita e-mail não verificado', async () => {
    const { state } = setup();
    mocks.getUser.mockResolvedValueOnce({ uid: UID, email: EMAIL, emailVerified: false });
    const res = await invoke();
    expect(res.statusCode).toBe(403);
    expectNoWrites(state);
  });

  it('recusa conta Auth inexistente', async () => {
    setup();
    mocks.getUser.mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'auth/user-not-found' }));
    expect((await invoke()).statusCode).toBe(403);
  });

  it('recusa Root por claim no token e por custom claim atual', async () => {
    setup();
    mocks.verifyIdToken.mockResolvedValueOnce({ uid: UID, superAdmin: true });
    expect((await invoke()).statusCode).toBe(403);
    setup();
    mocks.getUser.mockResolvedValueOnce({ uid: UID, email: EMAIL, emailVerified: true, customClaims: { superAdmin: true } });
    expect((await invoke()).statusCode).toBe(403);
  });

  it('rejeita perfil preexistente sem alterar documentos', async () => {
    const { state } = setup({ userProfile: { empresaId: 'tenant-old', role: 'vendedor', ativo: true } });
    const res = await invoke();
    expect(res.statusCode).toBe(409);
    expect(state.usuarios.size).toBe(1);
    expect(state.usuarios.get(UID)).toMatchObject({ empresaId: 'tenant-old', role: 'vendedor' });
    expect(state.empresas.size).toBe(0);
    expect(state.provisionamentos.size).toBe(0);
    expect(state.audit_logs.size).toBe(0);
  });

  it('recusa vínculo legado encontrado pelo e-mail mesmo com outro ID de documento', async () => {
    const { state } = setup();
    state.usuarios.set('legacy-auto-id', { email: EMAIL, empresaId: 'tenant-old', role: 'vendedor', ativo: true });
    const res = await invoke();
    expect(res.statusCode).toBe(409);
    expect(state.empresas.size).toBe(0);
    expect(state.provisionamentos.size).toBe(0);
    expect(state.audit_logs.size).toBe(0);
  });

  it('rejeita corpo inválido e campos privilegiados', async () => {
    setup();
    expect((await invoke(request({ body: '{' }))).statusCode).toBe(400);
    const res = await invoke(request({ body: { ...BODY, empresaId: 'chosen-tenant' } }));
    expect(res.statusCode).toBe(400);
    expect(res.body.erro).toBe('campo_nao_permitido');
  });

  it.each(['empresas', 'conviteIndexMigracoes', 'convites', 'conviteLocks', 'usuarios',
    'identityEmailKeys', 'provisionamentos', 'audit_logs', 'contatos', 'tarefas'])(
    'não certifica ID com histórico em %s', async (nome) => {
      const { state } = setup();
      const empresaId = 'generated-1';
      const id = ['empresas', 'conviteIndexMigracoes'].includes(nome) ? empresaId : 'anterior';
      state[nome].set(id, { empresaId, status: 'conflitos' });
      const anterior = Object.values(state).map((map) => [...map]);
      expect((await invoke()).statusCode).toBe(409);
      expect(Object.values(state).map((map) => [...map])).toEqual(anterior);
    });

  it('não certifica legado sem índice ao repetir provisionamento', async () => {
    const { state } = setup();
    const first = await invoke();
    state.conviteIndexMigracoes.delete(first.body.empresaId);
    expect((await invoke()).body.repetido).toBe(true);
    expect(state.conviteIndexMigracoes.size).toBe(0);
  });

  it('cria empresa, admin, controle e auditoria de forma consistente', async () => {
    const { state } = setup();
    const res = await invoke();
    expect(res.statusCode).toBe(201);
    const empresaId = res.body.empresaId;
    expect(state.conviteIndexMigracoes.get(empresaId)).toEqual({
      empresaId, status: 'concluido', cursor: null, processados: 0, conflitos: 0,
      exemplosConflitos: [], iniciadoPorUid: UID, atualizadoEm: 'SERVER_TIMESTAMP', concluidoEm: 'SERVER_TIMESTAMP',
    });
    expect(state.empresas.get(empresaId)).toMatchObject({ nome: 'Empresa Nova', ownerId: UID, criadoPor: UID });
    expect(state.usuarios.get(UID)).toMatchObject({
      uid: UID, email: EMAIL, emailNormalizado: EMAIL, tipoIdentidade: 'auth', empresaId, role: 'admin', ativo: true, superAdmin: false,
    });
    expect(state.identityEmailKeys.size).toBe(1);
    expect(state.provisionamentos.get(UID)).toMatchObject({ empresaId, status: 'concluido' });
    expect(state.audit_logs.size).toBe(1);
    const audit = [...state.audit_logs.values()][0];
    expect(audit).toMatchObject({
      empresaId,
      modulo: 'provisionamento',
      acao: 'criar_empresa_inicial',
      autorUid: UID,
      autorNome: 'Nome verificado no Auth',
      autorEmail: EMAIL,
      autorPerfil: 'admin',
      criadoEm: 'SERVER_TIMESTAMP',
    });
    expect(audit).not.toHaveProperty('usuarioId');
    expect(audit).not.toHaveProperty('usuarioEmail');
    expect(audit).not.toHaveProperty('usuarioNome');
    expect(audit).not.toHaveProperty('dataCriacao');
  });

  it('retorna o resultado anterior para repetição e conflita com payload divergente', async () => {
    const { state } = setup();
    const first = await invoke();
    const second = await invoke();
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(200);
    expect(second.body.empresaId).toBe(first.body.empresaId);
    expect(state.empresas.size).toBe(1);
    expect(state.audit_logs.size).toBe(1);
    const conflict = await invoke(request({ body: { ...BODY, nomeEmpresa: 'Outra' } }));
    expect(conflict.statusCode).toBe(409);
  });

  it('bloqueia sem marcador de cobertura completo e sem configuração HMAC', async () => {
    const cobertura = setup();
    cobertura.state.identityEmailKeyCoverage.set('legacyProfiles', { schemaVersion: 1, status: 'pending' });
    const semCobertura = await invoke();
    expect(semCobertura.statusCode).toBe(503);
    expectNoWrites(cobertura.state);

    const hmac = setup();
    delete process.env.NEXUS_IDENTITY_HMAC_SECRET;
    const semHmac = await invoke();
    expect(semHmac.statusCode).toBe(503);
    expectNoWrites(hmac.state);
  });

  it('exige finalidade company_owner para a primeira criação', async () => {
    const { state } = setup({ onboarding: false });
    const res = await invoke();
    expect(res.statusCode).toBe(403);
    expect(res.body.erro).toBe('finalidade_indisponivel');
    expectNoWrites(state);
  });

  it('recusa finalidade invite_only, expirada ou revogada', async () => {
    for (const onboardingStatus of ['granted', 'expired', 'revoked']) {
      const { state } = setup({ onboardingPurpose: 'invite_only', onboardingStatus });
      const res = await invoke();
      expect(res.statusCode).toBe(403);
      expectNoWrites(state);
    }
  });

  it('exige reconciliação para finalidade consumida sem provisionamento', async () => {
    const { state } = setup({ onboardingStatus: 'consumed' });
    const res = await invoke();
    expect(res.statusCode).toBe(409);
    expect(res.body.erro).toBe('revisao_necessaria');
    expectNoWrites(state);
  });

  it('consome a finalidade na mesma transação da criação', async () => {
    const { state } = setup();
    const res = await invoke();
    expect(res.statusCode).toBe(201);
    expect(state.identityOnboarding.get(UID)).toMatchObject({
      uid: UID, purpose: 'company_owner', status: 'consumed', empresaId: res.body.empresaId,
    });
  });

  it('serializa chamadas concorrentes com chaves diferentes para o mesmo UID', async () => {
    const { state } = setup();
    const [a, b] = await Promise.all([
      invoke(),
      invoke(request({ key: 'request-key-00000002' })),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
    expect(state.empresas.size).toBe(1);
    expect(state.usuarios.size).toBe(1);
    expect(state.audit_logs.size).toBe(1);
  });

  it('não deixa gravações parciais quando a transação falha', async () => {
    const { state, db } = setup();
    db.runTransaction.mockRejectedValueOnce(Object.assign(new Error('secret firestore error'), { code: 'unavailable' }));
    const res = await invoke();
    expect(res.statusCode).toBe(503);
    expect(res.body.mensagem).not.toContain('secret firestore error');
    expectNoWrites(state);
  });
});
