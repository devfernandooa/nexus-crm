import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import process from 'node:process';

const mocks = vi.hoisted(() => ({
  getApps: vi.fn(),
  initializeApp: vi.fn(),
  cert: vi.fn((value) => value),
  getAuth: vi.fn(),
  verifyIdToken: vi.fn(),
  getUser: vi.fn(),
  getFirestore: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
  deleteField: vi.fn(() => '__DELETE_FIELD__'),
  documentId: vi.fn(() => '__name__'),
}));

vi.mock('firebase-admin/app', () => ({
  getApps: mocks.getApps,
  initializeApp: mocks.initializeApp,
  cert: mocks.cert,
}));
vi.mock('firebase-admin/auth', () => ({ getAuth: mocks.getAuth }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: mocks.getFirestore,
  FieldValue: {
    serverTimestamp: mocks.serverTimestamp,
    delete: mocks.deleteField,
  },
  FieldPath: { documentId: mocks.documentId },
}));

import handler from '../../api/convites.js';

const UID = 'admin-uid';
const EMAIL = 'convidado@example.com';
const FUTURE = new Date('2099-01-01T00:00:00.000Z');
const APP = { name: 'test-app', options: { projectId: 'test-project' } };

function snapshot(ref, value) {
  return {
    id: ref.id,
    ref,
    exists: value !== undefined,
    data: () => value === undefined ? undefined : { ...value },
  };
}

function makeDb({ profile = {}, invites = [], failAuditWrite = false, companyExists = true, migrationStatus = 'concluido', seedLocks = true, failMigrationWrite = false } = {}) {
  const state = {
    usuarios: new Map([[UID, { empresaId: 'tenant-a', role: 'admin', ativo: true, ...profile }]]),
    empresas: companyExists ? new Map([['tenant-a', { nome: 'Empresa A' }]]) : new Map(),
    convites: new Map(invites.map(({ id, data }) => [id, { ...data }])),
    conviteLocks: new Map(),
    conviteIndexMigracoes: migrationStatus ? new Map([['tenant-a', {
      empresaId: 'tenant-a', status: migrationStatus, cursor: null, processados: 0, conflitos: 0,
    }]]) : new Map(),
    audit_logs: new Map(),
    writes: [],
    nextId: 0,
    failAuditWrite,
    failMigrationWrite,
    queryCalls: [],
  };
  if (seedLocks) {
    for (const [id, data] of state.convites) {
      const email = String(data.email || '').trim().toLowerCase();
      if (!email) continue;
      const key = createHash('sha256').update(`${data.empresaId}\0${email}`, 'utf8').digest('hex');
      state.conviteLocks.set(key, { empresaId: data.empresaId, email, conviteId: id });
    }
  }
  const ref = (collectionName, id) => ({ collectionName, id });
  const collections = new Map();

  const collection = vi.fn((name) => {
    if (!collections.has(name)) {
      const coll = {
        doc: vi.fn((id) => ref(name, id || `invite-${++state.nextId}`)),
      };
      if (name === 'convites') {
        coll.where = vi.fn((...first) => {
          let filters = [first];
          const query = {
            kind: 'query',
            collectionName: name,
            max: Infinity,
            cursor: null,
            get filters() { return filters; },
            where: vi.fn((...next) => { filters = [...filters, next]; return query; }),
            limit: vi.fn((count) => { query.max = count; return query; }),
            orderBy: vi.fn(() => query),
            startAfter: vi.fn((cursor) => { query.cursor = cursor; return query; }),
            get: vi.fn(async () => {
              state.queryCalls.push(query);
              const docs = [...state.convites.entries()]
                .filter(([, data]) => filters.every(([field, operator, value]) => operator === '==' && data[field] === value))
                .sort(([idA], [idB]) => idA.localeCompare(idB))
                .filter(([id]) => !query.cursor || id.localeCompare(query.cursor) > 0)
                .slice(0, query.max)
                .map(([id, data]) => snapshot(ref('convites', id), data));
              return { empty: docs.length === 0, docs };
            }),
          };
          return query;
        });
      }
      collections.set(name, coll);
    }
    return collections.get(name);
  });

  let transactionTail = Promise.resolve();
  const runTransaction = vi.fn(async (callback) => {
    const previous = transactionTail;
    let release;
    transactionTail = new Promise((resolve) => { release = resolve; });
    await previous;
    const pending = [];
    const tx = {
      get: vi.fn(async (target) => {
        if (target?.kind === 'query') {
          state.queryCalls.push(target);
          const docs = [...state.convites.entries()]
            .filter(([, data]) => target.filters.every(([field, operator, value]) => operator === '==' && data[field] === value))
            .sort(([idA], [idB]) => idA.localeCompare(idB))
            .filter(([id]) => !target.cursor || id.localeCompare(target.cursor) > 0)
            .slice(0, target.max)
            .map(([id, data]) => snapshot(ref('convites', id), data));
          return { empty: docs.length === 0, docs };
        }
        const value = state[target.collectionName]?.get(target.id);
        return snapshot(target, value);
      }),
      create: vi.fn((target, data) => pending.push({ type: 'create', target, data })),
      update: vi.fn((target, data) => pending.push({ type: 'update', target, data })),
      set: vi.fn((target, data) => {
        if (state.failAuditWrite && target.collectionName === 'audit_logs') {
          throw new Error('audit write failed');
        }
        if (state.failMigrationWrite && target.collectionName === 'conviteIndexMigracoes') {
          throw new Error('migration write failed');
        }
        pending.push({ type: 'set', target, data });
      }),
    };

    try {
      const result = await callback(tx);
      for (const write of pending) {
        if (state.failMigrationWrite && write.target.collectionName === 'conviteLocks') {
          throw new Error('migration lock write failed');
        }
        const docs = state[write.target.collectionName];
        if (write.type === 'create' && docs.has(write.target.id)) {
          throw Object.assign(new Error('already exists'), { code: 'already-exists' });
        }
        const next = write.type === 'update' ? { ...(docs.get(write.target.id) || {}) } : {};
        for (const [key, value] of Object.entries(write.data)) {
          if (value === '__DELETE_FIELD__') delete next[key];
          else next[key] = value;
        }
        docs.set(write.target.id, next);
        state.writes.push({ ...write, data: { ...write.data } });
      }
      return result;
    } finally {
      release();
    }
  });

  const db = { collection, runTransaction };
  return { db, state };
}

function setup(options = {}) {
  const fake = makeDb(options);
  mocks.getApps.mockReturnValue([APP]);
  mocks.initializeApp.mockReturnValue(APP);
  mocks.getAuth.mockReturnValue({ verifyIdToken: mocks.verifyIdToken, getUser: mocks.getUser });
  mocks.verifyIdToken.mockResolvedValue({ uid: UID, email: 'admin@example.com', email_verified: true });
  mocks.getUser.mockResolvedValue({ uid: UID, email: 'admin@example.com', customClaims: {}, disabled: false });
  mocks.getFirestore.mockReturnValue(fake.db);
  return fake;
}

function request({ method = 'POST', body = {}, authorization = 'Bearer firebase-id-token' } = {}) {
  return {
    method,
    headers: authorization ? { authorization } : {},
    body,
  };
}

async function invoke(req = request()) {
  const res = {
    setHeader: vi.fn(),
    status: vi.fn(function (statusCode) { this.statusCode = statusCode; return this; }),
    json: vi.fn(function (body) { this.body = body; return this; }),
  };
  await handler(req, res);
  return res;
}

function convitePendente(overrides = {}) {
  return {
    email: EMAIL,
    empresaId: 'tenant-a',
    role: 'leitor',
    token: 'token-antigo-em-texto-puro',
    status: 'pendente',
    expiraEm: FUTURE,
    tokenVersion: 1,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.GCLOUD_PROJECT;
  delete process.env.GOOGLE_CLOUD_PROJECT;
  mocks.getApps.mockReturnValue([APP]);
  mocks.getAuth.mockReturnValue({ verifyIdToken: mocks.verifyIdToken, getUser: mocks.getUser });
  mocks.getUser.mockResolvedValue({ uid: UID, email: 'admin@example.com', customClaims: {}, disabled: false });
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  delete process.env.FIREBASE_PROJECT_ID;
  delete process.env.FIREBASE_CLIENT_EMAIL;
  delete process.env.FIREBASE_PRIVATE_KEY;
  process.env.FIREBASE_PROJECT_ID = 'test-project';
});

afterEach(() => vi.restoreAllMocks());

describe('api/convites', () => {
  it('rejeita requisição sem autenticação', async () => {
    setup();
    const res = await invoke(request({ authorization: '' }));
    expect(res.status).toHaveBeenCalledWith(401);
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
    expect(mocks.getFirestore).not.toHaveBeenCalled();
  });

  it.each([
    ['inválido', 'auth/invalid-id-token'],
    ['revogado', 'auth/id-token-revoked'],
  ])('rejeita Firebase ID Token %s com verificação de revogação', async (_caso, code) => {
    setup();
    mocks.verifyIdToken.mockRejectedValueOnce(Object.assign(new Error('segredo interno'), { code }));
    const res = await invoke();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(mocks.verifyIdToken).toHaveBeenCalledWith('firebase-id-token', true);
    expect(JSON.stringify(res.body)).not.toContain('segredo interno');
  });

  it.each([
    ['inativo', { ativo: false }, 'usuario_inativo'],
    ['sem confirmação explícita de atividade', { ativo: undefined }, 'usuario_inativo'],
    ['sem papel administrativo', { role: 'vendedor' }, 'permissao_negada'],
    ['sem tenant', { empresaId: '' }, 'tenant_invalido'],
  ])('nega perfil %s', async (_caso, profile, error) => {
    setup({ profile });
    const res = await invoke(request({
      body: { action: 'create', email: EMAIL, role: 'vendedor', actorRole: 'admin', uid: UID, empresaId: 'tenant-a' },
    }));
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.body.erro).toBe(error);
  });

  it('recusa Root e perfil com marcador Root mesmo quando role também é admin', async () => {
    setup();
    mocks.verifyIdToken.mockResolvedValueOnce({ uid: UID, superAdmin: true });
    mocks.getUser.mockResolvedValueOnce({ uid: UID, customClaims: { superAdmin: true }, disabled: false });
    const rootToken = await invoke(request({ body: { action: 'list' } }));
    expect(rootToken.statusCode).toBe(403);
    expect(rootToken.body.erro).toBe('root_independente');

    setup({ profile: { superAdmin: true } });
    const rootProfile = await invoke(request({ body: { action: 'list' } }));
    expect(rootProfile.statusCode).toBe(403);
    expect(rootProfile.body.erro).toBe('root_independente');
  });

  it.each([
    ['rotate', { action: 'rotate', conviteId: 'missing', tokenVersion: 1 }],
    ['list', { action: 'list' }],
    ['cancel', { action: 'cancel', conviteId: 'missing' }],
    ['migrateIndex', { action: 'migrateIndex' }],
  ])('nega ação %s quando o tenant do perfil não existe mais', async (_action, body) => {
    const { state } = setup({ companyExists: false });
    const res = await invoke(request({ body }));
    expect(res.statusCode).toBe(404);
    expect(res.body.erro).toBe('empresa_nao_encontrada');
    expect(state.writes).toHaveLength(0);
  });

  it('usa o UID e o tenant do perfil, ignorando valores de autorização enviados pelo cliente', async () => {
    const { state } = setup();
    const res = await invoke(request({
      body: {
        action: 'create', email: EMAIL, role: 'leitor',
        uid: 'uid-forjado', empresaId: 'tenant-forjado', actorRole: 'superAdmin',
      },
    }));
    expect(res.status).toHaveBeenCalledWith(201);
    expect([...state.convites.values()][0]).toMatchObject({
      empresaId: 'tenant-a',
      criadoPorUid: UID,
      role: 'leitor',
    });
    expect([...state.convites.values()][0].empresaId).not.toBe('tenant-forjado');
  });

  it.each(['vendedor', 'leitor'])('cria convite com papel permitido (%s), retorna token uma única vez e persiste apenas hash', async (role) => {
    const { state } = setup();
    const res = await invoke(request({ body: { action: 'create', email: ` ${EMAIL.toUpperCase()} `, role } }));
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.body).toMatchObject({ sucesso: true, tokenVersion: 1 });
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(res.body.token.length).toBeGreaterThanOrEqual(40);
    expect(res.body).not.toHaveProperty('tokenHash');

    const stored = state.convites.get(res.body.conviteId);
    expect(stored).toMatchObject({ email: EMAIL, empresaId: 'tenant-a', role, status: 'pendente', tokenVersion: 1 });
    expect(stored.tokenHash).toBe(createHash('sha256').update(res.body.token).digest('hex'));
    expect(stored).not.toHaveProperty('token');
    expect(JSON.stringify(stored)).not.toContain(res.body.token);
    const audit = [...state.audit_logs.values()][0];
    expect(audit).toMatchObject({ acao: 'criar', entidadeId: res.body.conviteId, usuarioId: UID });
    expect(JSON.stringify(audit)).not.toContain(res.body.token);
    expect(JSON.stringify(audit)).not.toContain(stored.tokenHash);
    expect(state.conviteLocks.size).toBe(1);
  });

  it.each(['admin', 'superAdmin'])('rejeita papel de convite fora da política de aceite (%s)', async (role) => {
    const { state } = setup();
    const res = await invoke(request({ body: { action: 'create', email: EMAIL, role } }));
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.body.erro).toBe('role_invalida');
    expect(state.convites.size).toBe(0);
    expect(state.audit_logs.size).toBe(0);
  });

  it('não emite convite quando a empresa do perfil não existe', async () => {
    const { state } = setup({ companyExists: false });
    const res = await invoke(request({ body: { action: 'create', email: EMAIL, role: 'vendedor' } }));

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.body.erro).toBe('empresa_nao_encontrada');
    expect(state.convites.size).toBe(0);
    expect(state.conviteLocks.size).toBe(0);
    expect(state.audit_logs.size).toBe(0);
    expect(state.writes).toHaveLength(0);
  });

  it('descarta convite e chave unica se a auditoria de criacao falhar', async () => {
    const { state } = setup({ failAuditWrite: true });
    const res = await invoke(request({ body: { action: 'create', email: EMAIL, role: 'vendedor' } }));

    expect(res.status).toHaveBeenCalledWith(500);
    expect(state.convites.size).toBe(0);
    expect(state.conviteLocks.size).toBe(0);
    expect(state.audit_logs.size).toBe(0);
    expect(state.writes).toHaveLength(0);
  });

  it('retorna conflito para convite pendente válido duplicado no mesmo tenant', async () => {
    const { state } = setup({ invites: [{ id: 'existing', data: convitePendente({ token: undefined, tokenHash: 'hash-existente' }) }] });
    const res = await invoke(request({ body: { action: 'create', email: EMAIL, role: 'vendedor' } }));
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.body.erro).toBe('convite_duplicado');
    expect(state.convites.size).toBe(1);
    expect(res.body).not.toHaveProperty('token');
  });

  it('normaliza e-mail legado antes de detectar duplicidade', async () => {
    const legacy = convitePendente({ email: ` ${EMAIL.toUpperCase()} `, token: undefined, tokenHash: 'hash-legacy' });
    const { state } = setup({ invites: [{ id: 'legacy-uppercase', data: legacy }] });
    const res = await invoke(request({ body: { action: 'create', email: EMAIL, role: 'leitor' } }));

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.body.erro).toBe('convite_duplicado');
    expect(state.convites.size).toBe(1);
    expect(state.convites.get('legacy-uppercase')).toEqual(legacy);
    expect(state.writes).toHaveLength(0);
    expect(state.audit_logs.size).toBe(0);
  });

  it('mais de 500 convites expirados não bloqueiam nova emissão pelo índice', async () => {
    const invites = Array.from({ length: 501 }, (_, index) => ({
      id: `pending-${String(index).padStart(3, '0')}`,
      data: convitePendente({ email: `membro${index}@example.com`, expiraEm: new Date('2000-01-01T00:00:00.000Z') }),
    }));
    const { state } = setup({ invites });
    const res = await invoke(request({ body: { action: 'create', email: EMAIL, role: 'vendedor' } }));

    expect(res.status).toHaveBeenCalledWith(201);
    expect(state.convites.size).toBe(502);
    expect(state.audit_logs.size).toBe(1);
    expect(state.queryCalls).toHaveLength(0);
  });

  it('não altera convite pendente expirado e permite nova emissão', async () => {
    const { state } = setup({
      invites: [{ id: 'expired', data: convitePendente({ expiraEm: new Date('2000-01-01T00:00:00.000Z') }) }],
    });
    const res = await invoke(request({ body: { action: 'create', email: EMAIL, role: 'vendedor' } }));
    expect(res.status).toHaveBeenCalledWith(201);
    expect(state.convites.get('expired').status).toBe('pendente');
    expect(state.convites.size).toBe(2);
    expect([...state.convites.values()].filter((item) => item.status === 'pendente')).toHaveLength(2);
    expect(state.writes.filter((write) => write.type === 'update')).toHaveLength(0);
  });

  it.each(['cancelado', 'aceito'])('substitui convite referenciado com estado %s', async (status) => {
    const { state } = setup({ invites: [{ id: 'stale', data: convitePendente({ status }) }] });
    const res = await invoke(request({ body: { action: 'create', email: EMAIL, role: 'vendedor' } }));

    expect(res.status).toHaveBeenCalledWith(201);
    const key = createHash('sha256').update(`tenant-a\0${EMAIL}`).digest('hex');
    expect(state.conviteLocks.get(key).conviteId).toBe(res.body.conviteId);
    expect(state.convites.get('stale').status).toBe(status);
  });

  it('bloqueia criação até o índice do tenant ser validado', async () => {
    const { state } = setup({ migrationStatus: null });
    const res = await invoke(request({ body: { action: 'create', email: EMAIL, role: 'vendedor' } }));

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.body.erro).toBe('indice_nao_pronto');
    expect(state.convites.size).toBe(0);
    expect(state.conviteLocks.size).toBe(0);
    expect(state.audit_logs.size).toBe(0);
  });

  it('executa e retoma o backfill paginado até validar todo o tenant', async () => {
    const invites = Array.from({ length: 205 }, (_, index) => ({
      id: `legacy-${String(index).padStart(3, '0')}`,
      data: convitePendente({ email: ` Legacy${index}@Example.com `, token: 'legacy-raw-token' }),
    }));
    const { state } = setup({ migrationStatus: null, seedLocks: false, invites });

    const first = await invoke(request({ body: { action: 'migrateIndex' } }));
    expect(first.status).toHaveBeenCalledWith(200);
    expect(first.body.migracao).toMatchObject({ status: 'migrando', cursor: 'legacy-099', processados: 100, conflitos: 0 });
    expect(state.conviteLocks.size).toBe(100);
    expect(state.convites.get('legacy-000').token).toBe('legacy-raw-token');

    const second = await invoke(request({ body: { action: 'migrateIndex' } }));
    expect(second.body.migracao).toMatchObject({ status: 'migrando', cursor: 'legacy-199', processados: 200 });
    const third = await invoke(request({ body: { action: 'migrateIndex' } }));
    expect(third.body).toMatchObject({ concluido: true, migracao: { status: 'concluido', cursor: 'legacy-204', processados: 205 } });
    expect(state.conviteLocks.size).toBe(205);

    const writesBeforeRepeat = state.writes.length;
    const repeated = await invoke(request({ body: { action: 'migrateIndex' } }));
    expect(repeated.body.migracao.status).toBe('concluido');
    expect(repeated.body.migracao.processados).toBe(205);
    expect(state.writes).toHaveLength(writesBeforeRepeat);
  });

  it('detecta convites legados ativos duplicados após normalização e não libera o tenant', async () => {
    const { state } = setup({
      migrationStatus: null,
      seedLocks: false,
      invites: [
        { id: 'legacy-a', data: convitePendente({ email: ` ${EMAIL.toUpperCase()} ` }) },
        { id: 'legacy-b', data: convitePendente({ email: EMAIL }) },
      ],
    });
    const res = await invoke(request({ body: { action: 'migrateIndex' } }));

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.body).toMatchObject({ concluido: false, migracao: { status: 'conflitos', conflitos: 1 } });
    expect(res.body.migracao.exemplosConflitos).toContain('legacy-b');
    expect(state.conviteIndexMigracoes.get('tenant-a').status).toBe('conflitos');

    const create = await invoke(request({ body: { action: 'create', email: EMAIL, role: 'vendedor' } }));
    expect(create.status).toHaveBeenCalledWith(409);
    expect(create.body.erro).toBe('indice_nao_pronto');
    expect(state.convites.size).toBe(2);
  });

  it('não sobrescreve lock que já referencia convite ativo durante o backfill', async () => {
    const invites = Array.from({ length: 100 }, (_, index) => ({
      id: `legacy-${String(index).padStart(3, '0')}`,
      data: convitePendente({ email: index === 0 ? EMAIL : `membro${index}@example.com` }),
    }));
    invites.push({ id: 'zz-concurrent', data: convitePendente({ email: EMAIL }) });
    const { state } = setup({ migrationStatus: null, seedLocks: false, invites });
    const key = createHash('sha256').update(`tenant-a\0${EMAIL}`).digest('hex');
    state.conviteLocks.set(key, { empresaId: 'tenant-a', email: EMAIL, conviteId: 'zz-concurrent' });

    const res = await invoke(request({ body: { action: 'migrateIndex' } }));

    expect(state.conviteLocks.get(key).conviteId).toBe('zz-concurrent');
    expect(res.body.concluido).toBe(false);
    expect(res.body.migracao.conflitos).toBeGreaterThan(0);
  });

  it('não libera o tenant nem grava locks parcialmente se a transação do backfill falhar', async () => {
    const { state } = setup({
      migrationStatus: null,
      seedLocks: false,
      failMigrationWrite: true,
      invites: [{ id: 'legacy', data: convitePendente() }],
    });
    const res = await invoke(request({ body: { action: 'migrateIndex' } }));

    expect(res.status).toHaveBeenCalledWith(500);
    expect(state.conviteIndexMigracoes.size).toBe(0);
    expect(state.conviteLocks.size).toBe(0);
    expect(state.writes).toHaveLength(0);
  });

  it('rotaciona token em transação, remove token legado e preserva tenant, status e expiração', async () => {
    const { state } = setup({ invites: [{ id: 'legacy-invite', data: convitePendente() }] });
    const res = await invoke(request({ body: { action: 'rotate', conviteId: 'legacy-invite', tokenVersion: 1 } }));
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body).not.toHaveProperty('tokenHash');
    const stored = state.convites.get('legacy-invite');
    expect(stored).toMatchObject({ empresaId: 'tenant-a', status: 'pendente', tokenVersion: 2 });
    expect(stored.expiraEm).toEqual(FUTURE);
    expect(stored.tokenHash).toBe(createHash('sha256').update(res.body.token).digest('hex'));
    expect(stored.tokenHash).not.toBe(createHash('sha256').update('token-antigo-em-texto-puro').digest('hex'));
    expect(stored).not.toHaveProperty('token');
    expect(state.audit_logs.size).toBe(1);
    const audit = JSON.stringify([...state.audit_logs.values()][0]);
    expect(audit).toContain('atualizar');
    expect(audit).not.toContain(res.body.token);
    expect(audit).not.toContain(stored.tokenHash);
  });

  it.each([
    ['cancelado', convitePendente({ status: 'cancelado' }), 1, 'convite_indisponivel'],
    ['utilizado', convitePendente({ status: 'aceito' }), 1, 'convite_indisponivel'],
    ['expirado', convitePendente({ expiraEm: new Date('2000-01-01T00:00:00.000Z') }), 1, 'convite_expirado'],
    ['de outro tenant', convitePendente({ empresaId: 'tenant-b' }), 1, 'convite_nao_encontrado'],
    ['com papel administrativo proibido', convitePendente({ role: 'admin' }), 1, 'role_invalida'],
    ['com versão desatualizada', convitePendente(), 0, 'versao_desatualizada'],
  ])('não rotaciona convite %s', async (_caso, invite, version, error) => {
    const { state } = setup({ invites: [{ id: 'invite-x', data: invite }] });
    const before = { ...state.convites.get('invite-x') };
    const res = await invoke(request({ body: { action: 'rotate', conviteId: 'invite-x', tokenVersion: version } }));
    expect(res.status).toHaveBeenCalledWith(error === 'convite_nao_encontrado' ? 404 : 409);
    expect(res.body.erro).toBe(error);
    expect(state.convites.get('invite-x')).toEqual(before);
    expect(res.body).not.toHaveProperty('token');
  });

  it('serializa criações concorrentes e cria somente um convite pendente', async () => {
    const { state } = setup();
    const body = { action: 'create', email: EMAIL, role: 'vendedor' };
    const results = await Promise.all([invoke(request({ body })), invoke(request({ body }))]);
    expect(results.map((res) => res.statusCode).sort()).toEqual([201, 409]);
    expect([...state.convites.values()].filter((item) => item.status === 'pendente')).toHaveLength(1);
    expect(state.writes.filter((write) => write.type === 'create')).toHaveLength(1);
    expect(state.writes.filter((write) => write.type === 'set')).toHaveLength(2);
    expect(state.audit_logs.size).toBe(1);
    expect(state.conviteLocks.size).toBe(1);
  });

  it('usa tokenVersion como controle otimista para rotações concorrentes', async () => {
    const { state } = setup({ invites: [{ id: 'invite-race', data: convitePendente() }] });
    const body = { action: 'rotate', conviteId: 'invite-race', tokenVersion: 1 };
    const results = await Promise.all([invoke(request({ body })), invoke(request({ body }))]);
    expect(results.map((res) => res.statusCode).sort()).toEqual([200, 409]);
    expect(state.convites.get('invite-race').tokenVersion).toBe(2);
    expect(state.writes.filter((write) => write.type === 'update')).toHaveLength(1);
    expect(state.writes.filter((write) => write.type === 'set')).toHaveLength(1);
    expect(state.audit_logs.size).toBe(1);
    expect(results.filter((res) => res.body.token)).toHaveLength(1);
  });

  it('descarta rotação se a auditoria falhar na mesma transação', async () => {
    const initial = convitePendente();
    const { state } = setup({
      failAuditWrite: true,
      invites: [{ id: 'rotate-audit-failure', data: initial }],
    });
    const res = await invoke(request({
      body: { action: 'rotate', conviteId: 'rotate-audit-failure', tokenVersion: 1 },
    }));

    expect(res.status).toHaveBeenCalledWith(500);
    expect(state.convites.get('rotate-audit-failure')).toEqual(initial);
    expect(state.audit_logs.size).toBe(0);
    expect(state.writes).toHaveLength(0);
  });

  it.each([
    ['consulta', async (db) => { db.runTransaction.mockRejectedValueOnce(Object.assign(new Error('firestore secret'), { code: 'unavailable' })); }],
    ['inicialização do Firestore', async () => { mocks.getFirestore.mockImplementationOnce(() => { throw Object.assign(new Error('firestore secret'), { code: 'unavailable' }); }); }],
  ])('não expõe erro interno em falha de %s', async (_caso, configurarFalha) => {
    const { db } = setup();
    await configurarFalha(db);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await invoke(request({ body: { action: 'create', email: EMAIL, role: 'vendedor' } }));
    expect(res.status).toHaveBeenCalledWith(503);
    expect(JSON.stringify(res.body)).not.toContain('firestore secret');
  });

  it('cancels a pending invite logically and writes an audit record atomically', async () => {
    const { db, state } = setup({
      profile: { nome: 'Admin da Empresa', email: 'admin@example.com' },
      invites: [{ id: 'invite-cancel', data: convitePendente() }],
    });
    const res = await invoke(request({
      body: { action: 'cancel', conviteId: 'invite-cancel', empresaId: 'tenant-attacker', uid: 'attacker' },
    }));

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.body).toMatchObject({ sucesso: true, conviteId: 'invite-cancel', status: 'cancelado' });
    expect(state.convites.get('invite-cancel')).toMatchObject({ status: 'cancelado', canceladoPorUid: UID });
    expect(state.convites.get('invite-cancel').token).toBe('token-antigo-em-texto-puro');
    expect(state.writes.filter((write) => write.type === 'update')).toHaveLength(1);
    expect(state.writes.filter((write) => write.type === 'set')).toHaveLength(1);
    expect(state.audit_logs.size).toBe(1);
    expect([...state.audit_logs.values()][0]).toMatchObject({
      empresaId: 'tenant-a', modulo: 'equipe', acao: 'cancelar_convite',
      entidadeId: 'invite-cancel', usuarioId: UID, usuarioEmail: 'admin@example.com',
      antes: { status: 'pendente' }, depois: { status: 'cancelado' },
    });
    const audit = JSON.stringify([...state.audit_logs.values()][0]);
    expect(audit).not.toContain('token-antigo-em-texto-puro');
    expect(audit).not.toContain('tokenHash');
    expect(db.runTransaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['missing', [], 404, 'convite_nao_encontrado'],
    ['another tenant', [{ id: 'invite-cancel', data: convitePendente({ empresaId: 'tenant-b' }) }], 404, 'convite_nao_encontrado'],
    ['accepted', [{ id: 'invite-cancel', data: convitePendente({ status: 'aceito' }) }], 409, 'convite_indisponivel'],
    ['cancelled', [{ id: 'invite-cancel', data: convitePendente({ status: 'cancelado' }) }], 409, 'convite_indisponivel'],
    ['expired status', [{ id: 'invite-cancel', data: convitePendente({ status: 'expirado' }) }], 409, 'convite_indisponivel'],
    ['expired date', [{ id: 'invite-cancel', data: convitePendente({ expiraEm: new Date('2000-01-01T00:00:00.000Z') }) }], 409, 'convite_expirado'],
  ])('rejects cancellation for %s invites without writes', async (_case, invites, status, error) => {
    const { state } = setup({ invites });
    const before = new Map([...state.convites.entries()].map(([id, data]) => [id, { ...data }]));
    const res = await invoke(request({ body: { action: 'cancel', conviteId: 'invite-cancel' } }));

    expect(res.status).toHaveBeenCalledWith(status);
    expect(res.body.erro).toBe(error);
    expect(state.convites).toEqual(before);
    expect(state.audit_logs.size).toBe(0);
    expect(state.writes).toHaveLength(0);
  });

  it('rejects cancellation by a profile without admin authorization', async () => {
    const { state } = setup({
      profile: { role: 'vendedor' },
      invites: [{ id: 'invite-cancel', data: convitePendente() }],
    });
    const res = await invoke(request({ body: { action: 'cancel', conviteId: 'invite-cancel' } }));

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.body.erro).toBe('permissao_negada');
    expect(state.convites.get('invite-cancel').status).toBe('pendente');
    expect(state.audit_logs.size).toBe(0);
    expect(state.writes).toHaveLength(0);
  });

  it('serializes concurrent cancellations and commits only one update and audit record', async () => {
    const { db, state } = setup({ invites: [{ id: 'invite-cancel', data: convitePendente() }] });
    const results = await Promise.all([
      invoke(request({ body: { action: 'cancel', conviteId: 'invite-cancel' } })),
      invoke(request({ body: { action: 'cancel', conviteId: 'invite-cancel' } })),
    ]);

    expect(results.map((res) => res.statusCode).sort()).toEqual([200, 409]);
    expect(state.convites.get('invite-cancel').status).toBe('cancelado');
    expect(state.writes.filter((write) => write.type === 'update')).toHaveLength(1);
    expect(state.writes.filter((write) => write.type === 'set')).toHaveLength(1);
    expect(state.audit_logs.size).toBe(1);
    expect(db.runTransaction).toHaveBeenCalledTimes(2);
  });

  it('rolls back the invite update if writing the audit record fails', async () => {
    const { state } = setup({
      failAuditWrite: true,
      invites: [{ id: 'invite-cancel', data: convitePendente() }],
    });
    const res = await invoke(request({ body: { action: 'cancel', conviteId: 'invite-cancel' } }));

    expect(res.status).toHaveBeenCalledWith(500);
    expect(state.convites.get('invite-cancel').status).toBe('pendente');
    expect(state.audit_logs.size).toBe(0);
    expect(state.writes).toHaveLength(0);
  });

  it('lista somente metadados autorizados e nunca retorna token ou tokenHash', async () => {
    const { db, state } = setup({ invites: [{ id: 'legacy-invite', data: convitePendente({ tokenHash: 'hash-secreto' }) }] });
    const res = await invoke(request({ body: { action: 'list', empresaId: 'tenant-atacante' } }));
    expect(res.status).toHaveBeenCalledWith(200);
    expect(db.runTransaction).toHaveBeenCalledTimes(1);
    expect(res.body.convites).toEqual([{
      id: 'legacy-invite',
      email: EMAIL,
      empresaId: 'tenant-a',
      role: 'leitor',
      status: 'pendente',
      expiraEm: FUTURE.toISOString(),
      tokenVersion: 1,
    }]);
    expect(JSON.stringify(res.body)).not.toContain('token-antigo-em-texto-puro');
    expect(JSON.stringify(res.body)).not.toContain('hash-secreto');
    expect(state.convites.size).toBe(1);
  });

  it('omite convites expirados da listagem e limita resultados', async () => {
    const invites = [
      { id: 'expired-first', data: convitePendente({ expiraEm: new Date('2000-01-01T00:00:00.000Z') }) },
      ...Array.from({ length: 105 }, (_, index) => ({
        id: `pending-${String(index).padStart(3, '0')}`,
        data: convitePendente({ email: `membro${index}@example.com` }),
      })),
    ];
    const { state } = setup({ invites });
    const res = await invoke(request({ body: { action: 'list' } }));

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.body.convites).toHaveLength(99);
    expect(res.body.convites.every((invite) => new Date(invite.expiraEm) > new Date())).toBe(true);
    expect(res.body.limiteAplicado).toBe(100);
    expect(res.body.podeHaverMais).toBe(true);
    expect(res.body.convites.some((invite) => invite.id === 'expired-first')).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain('token-antigo-em-texto-puro');
    expect(JSON.stringify(res.body)).not.toContain('tokenHash');
    expect(state.convites.size).toBe(106);
  });

  it('não permite que usuário sem papel administrativo liste convites', async () => {
    const { db, state } = setup({ profile: { role: 'vendedor' } });
    const res = await invoke(request({ body: { action: 'list' } }));
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.body.erro).toBe('permissao_negada');
    expect(db.runTransaction).toHaveBeenCalledTimes(1);
    expect(state.writes).toHaveLength(0);
    expect(JSON.stringify(res.body)).not.toContain('tokenHash');
  });
});
