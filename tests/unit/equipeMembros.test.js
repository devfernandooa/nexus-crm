import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Buffer } from 'node:buffer';
import process from 'node:process';

const mocks = vi.hoisted(() => ({
  ensureAdminApp: vi.fn(),
  exigirUsuarioAutenticado: vi.fn(),
  getAuth: vi.fn(),
  getFirestore: vi.fn(),
  auth: { getUserByEmail: vi.fn() },
  state: null,
}));

vi.mock('../../api/_auth.js', () => ({
  ensureAdminApp: mocks.ensureAdminApp,
  exigirUsuarioAutenticado: mocks.exigirUsuarioAutenticado,
}));
vi.mock('firebase-admin/auth', () => ({ getAuth: mocks.getAuth }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: mocks.getFirestore,
  FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' },
}));

import handler from '../../api/equipe-membros.js';

const UID = 'admin-1';
const EMAIL = 'membro@example.com';
const KEY = Buffer.from(Array.from({ length: 32 }, (_, index) => index)).toString('base64url');

function fakeDb({ role = 'admin', tenant = 'tenant-a', coverage = true, existingCompany = true } = {}) {
  const state = {
    usuarios: new Map([[UID, {
      uid: UID, nome: 'Admin', email: 'admin@example.com', role, ativo: true,
      superAdmin: false, empresaId: tenant,
    }]]),
    solicitacoesDesbloqueio: new Map(),
    empresas: new Map(existingCompany ? [[tenant, { nome: 'Empresa A' }]] : []),
    identityEmailKeys: new Map(),
    identityEmailKeyCoverage: new Map(coverage ? [['legacyProfiles', {
      schemaVersion: 1, status: 'complete', hmacKeyVersion: 1,
      legacyProfileCount: 0, indexedLegacyProfileCount: 0,
      attestationVersion: 1, collisionCount: 0, unresolvedCount: 0, writersBlocked: true,
      inventoryReconciled: true, inventoryDigest: 'a'.repeat(64), runId: 'synthetic-run-team',
      completedAt: { toDate: () => new Date('2026-01-01T00:00:00.000Z') },
    }]] : []),
    audit_logs: new Map(),
  };
  let nextId = 0;
  const collections = new Map();
  const ref = (collection, id) => ({ collection, id, path: `${collection}/${id}` });
  const collection = vi.fn((name) => {
    if (!collections.has(name)) {
      collections.set(name, { doc: vi.fn((id) => ref(name, id || `generated-${++nextId}`)) });
    }
    return collections.get(name);
  });
  const db = {
    collection,
    runTransaction: vi.fn(async (callback) => {
      const pending = [];
      const tx = {
        get: vi.fn(async (target) => {
          const value = state[target.collection]?.get(target.id);
          return { exists: value !== undefined, id: target.id, ref: target, data: () => value && { ...value } };
        }),
        create: vi.fn((target, value) => pending.push({ type: 'create', target, value })),
        update: vi.fn((target, value) => pending.push({ type: 'update', target, value })),
      };
      const result = await callback(tx);
      for (const write of pending) {
        const bucket = state[write.target.collection];
        if (write.type === 'create' && bucket.has(write.target.id)) throw Object.assign(new Error('exists'), { code: 'already-exists' });
      }
      for (const write of pending) {
        const bucket = state[write.target.collection];
        if (write.type === 'create') bucket.set(write.target.id, write.value);
        else bucket.set(write.target.id, { ...bucket.get(write.target.id), ...write.value });
      }
      return result;
    }),
  };
  return { db, state };
}

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

async function invoke(body) {
  const response = makeResponse();
  await handler({ method: 'POST', headers: { authorization: 'Bearer token' }, body }, response);
  return response;
}

describe('api/equipe-membros (unit)', () => {
  let state;
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tokenResult = undefined;
    process.env.NEXUS_IDENTITY_HMAC_SECRET = KEY;
    process.env.NEXUS_IDENTITY_HMAC_KEY_VERSION = '1';
    const fake = fakeDb();
    state = fake.state;
    mocks.ensureAdminApp.mockReturnValue({ name: 'test-app' });
    mocks.exigirUsuarioAutenticado.mockImplementation(async () => {
      if (mocks.tokenResult) return mocks.tokenResult;
      return { uid: UID, superAdmin: false, currentCustomClaims: {} };
    });
    mocks.getAuth.mockReturnValue(mocks.auth);
    mocks.auth.getUserByEmail.mockRejectedValue(Object.assign(new Error('not found'), { code: 'auth/user-not-found' }));
    mocks.getFirestore.mockReturnValue(fake.db);
  });

  it('cria placeholder com reserva global, sem UID, ativo para operação e inativo para autenticação', async () => {
    const response = await invoke({
      action: 'createPlaceholder', nome: ' Pessoa ', email: '  Membro@Example.com ',
      telefone: ' 123 ', cargo: ' Consultor ', role: 'vendedor',
    });
    expect(response.statusCode).toBe(201);
    const profile = [...state.usuarios.entries()].find(([id]) => id !== UID)?.[1];
    const identity = [...state.identityEmailKeys.values()][0];
    expect(profile).toMatchObject({
      tipoIdentidade: 'placeholder', nome: 'Pessoa', email: EMAIL, emailNormalizado: EMAIL,
      empresaId: 'tenant-a', role: 'vendedor', ativo: false, statusEquipe: 'ativo',
      superAdmin: false, criadoPor: UID,
    });
    expect(profile).not.toHaveProperty('uid');
    expect(identity).toMatchObject({ state: 'placeholder', emailNormalizado: EMAIL, empresaId: 'tenant-a' });
    expect(state.audit_logs.size).toBe(1);
  });

  it('nega usuário sem papel admin', async () => {
    state.usuarios.get(UID).role = 'vendedor';
    const response = await invoke({ action: 'createPlaceholder', nome: 'Pessoa', email: EMAIL });
    expect(response.statusCode).toBe(403);
    expect(state.identityEmailKeys.size).toBe(0);
  });

  it('rejeita tenant escolhido pelo cliente e outros campos privilegiados', async () => {
    const response = await invoke({ action: 'createPlaceholder', nome: 'Pessoa', email: EMAIL, empresaId: 'tenant-b' });
    expect(response.statusCode).toBe(400);
    expect(state.usuarios.size).toBe(1);
  });

  it('nega Root sem tentar resolver tenant empresarial', async () => {
    mocks.tokenResult = { uid: UID, superAdmin: true, currentCustomClaims: { superAdmin: true } };
    const response = await invoke({ action: 'createPlaceholder', nome: 'Pessoa', email: EMAIL });
    expect(response.statusCode).toBe(403);
    expect(mocks.getFirestore).not.toHaveBeenCalled();
  });

  it('nega endereço já ligado a conta Firebase Auth', async () => {
    mocks.auth.getUserByEmail.mockResolvedValue({ uid: 'auth-existing' });
    const response = await invoke({ action: 'createPlaceholder', nome: 'Pessoa', email: EMAIL });
    expect(response.statusCode).toBe(409);
    expect(state.identityEmailKeys.size).toBe(0);
  });

  it('falha fechado sem cobertura global completa', async () => {
    const fake = fakeDb({ coverage: false });
    mocks.getFirestore.mockReturnValue(fake.db);
    const response = await invoke({ action: 'createPlaceholder', nome: 'Pessoa', email: EMAIL });
    expect(response.statusCode).toBe(503);
    expect(fake.state.usuarios.size).toBe(1);
    expect(fake.state.identityEmailKeys.size).toBe(0);
    expect(fake.state.audit_logs.size).toBe(0);
  });

  it('bloqueia alteração de perfil enquanto o inventário de identidade está em andamento', async () => {
    state.identityEmailKeyCoverage.get('legacyProfiles').status = 'in_progress';
    state.usuarios.set('member-1', {
      uid: 'member-1', empresaId: 'tenant-a', role: 'vendedor', ativo: true, superAdmin: false,
    });

    const response = await invoke({ action: 'updateMember', memberId: 'member-1', role: 'admin' });

    expect(response.statusCode).toBe(503);
    expect(state.usuarios.get('member-1').role).toBe('vendedor');
    expect(state.audit_logs.size).toBe(0);
  });

  it('altera status operacional de placeholder sem ativar autorização Auth e mantém reserva ao remover', async () => {
    state.usuarios.set('placeholder-1', {
      tipoIdentidade: 'placeholder', empresaId: 'tenant-a', role: 'vendedor',
      email: EMAIL, ativo: false, statusEquipe: 'ativo', superAdmin: false,
    });
    const status = await invoke({ action: 'setStatus', memberId: 'placeholder-1', ativo: false });
    expect(status.statusCode).toBe(200);
    expect(state.usuarios.get('placeholder-1')).toMatchObject({ ativo: false, statusEquipe: 'inativo' });
    await invoke({ action: 'retireMember', memberId: 'placeholder-1' });
    expect(state.usuarios.get('placeholder-1')).toMatchObject({ ativo: false, statusEquipe: 'removido' });
    expect(state.identityEmailKeys.size).toBe(0);
  });

  it('aprova desbloqueio no servidor com perfil, solicitação e auditoria na mesma transação', async () => {
    state.usuarios.set('member-1', {
      uid: 'member-1', nome: 'Membro', email: EMAIL, empresaId: 'tenant-a',
      role: 'vendedor', ativo: false, superAdmin: false, tipoIdentidade: 'auth',
    });
    state.solicitacoesDesbloqueio.set('unlock-1', {
      usuarioId: 'member-1', empresaId: 'tenant-a', status: 'pendente', nome: 'Membro',
    });

    const response = await invoke({ action: 'approveUnlock', solicitacaoId: 'unlock-1' });

    expect(response.statusCode).toBe(200);
    expect(state.usuarios.get('member-1')).toMatchObject({ ativo: true, statusEquipe: 'ativo' });
    expect(state.solicitacoesDesbloqueio.get('unlock-1')).toMatchObject({ status: 'aprovada' });
    expect(state.audit_logs.size).toBe(1);
    expect([...state.audit_logs.values()][0]).toMatchObject({
      acao: 'aprovar_desbloqueio', autorUid: UID, autorPerfil: 'admin',
    });
  });

  it('não permite aprovar solicitação de outro tenant, placeholder ou membro removido', async () => {
    state.usuarios.set('member-1', {
      uid: 'member-1', empresaId: 'tenant-a', role: 'vendedor', ativo: false,
      superAdmin: false, tipoIdentidade: 'auth',
    });
    state.solicitacoesDesbloqueio.set('unlock-other', {
      usuarioId: 'member-1', empresaId: 'tenant-b', status: 'pendente',
    });
    expect((await invoke({ action: 'approveUnlock', solicitacaoId: 'unlock-other' })).statusCode).toBe(404);

    state.usuarios.set('placeholder-1', {
      empresaId: 'tenant-a', role: 'vendedor', ativo: false, superAdmin: false,
      tipoIdentidade: 'placeholder',
    });
    state.solicitacoesDesbloqueio.set('unlock-placeholder', {
      usuarioId: 'placeholder-1', empresaId: 'tenant-a', status: 'pendente',
    });
    expect((await invoke({ action: 'approveUnlock', solicitacaoId: 'unlock-placeholder' })).statusCode).toBe(404);

    state.usuarios.set('removed-1', {
      uid: 'removed-1', empresaId: 'tenant-a', role: 'vendedor', ativo: false,
      superAdmin: false, tipoIdentidade: 'auth', statusEquipe: 'removido',
    });
    state.solicitacoesDesbloqueio.set('unlock-removed', {
      usuarioId: 'removed-1', empresaId: 'tenant-a', status: 'pendente',
    });
    expect((await invoke({ action: 'approveUnlock', solicitacaoId: 'unlock-removed' })).statusCode).toBe(404);
    expect(state.audit_logs.size).toBe(0);
  });

  it('retoma repetição idempotente de aprovação já concluída', async () => {
    state.usuarios.set('member-1', {
      uid: 'member-1', empresaId: 'tenant-a', role: 'vendedor', ativo: true, superAdmin: false,
    });
    state.solicitacoesDesbloqueio.set('unlock-1', {
      usuarioId: 'member-1', empresaId: 'tenant-a', status: 'aprovada',
    });

    const response = await invoke({ action: 'approveUnlock', solicitacaoId: 'unlock-1' });

    expect(response.statusCode).toBe(200);
    expect(response.body.repetido).toBe(true);
    expect(state.audit_logs.size).toBe(0);
  });
});
