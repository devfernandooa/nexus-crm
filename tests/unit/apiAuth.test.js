import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import process from 'node:process';

const mocks = vi.hoisted(() => ({
  apps: [],
  getApps: vi.fn(() => mocks.apps),
  initializeApp: vi.fn(),
  cert: vi.fn((credential) => credential),
  verifyIdToken: vi.fn(),
  getUser: vi.fn(),
  getFirestore: vi.fn(),
}));

vi.mock('firebase-admin/app', () => ({
  getApps: mocks.getApps,
  initializeApp: mocks.initializeApp,
  cert: mocks.cert,
}));
vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({ verifyIdToken: mocks.verifyIdToken, getUser: mocks.getUser }),
}));
vi.mock('firebase-admin/firestore', () => ({ getFirestore: mocks.getFirestore }));

import { exigirUsuarioAutenticado, resolverContextoAutenticado } from '../../api/_auth.js';

const APP = { name: '[DEFAULT]', options: { projectId: 'api-auth-test' } };
const ENV_NAMES = [
  'FIREBASE_PROJECT_ID', 'FIREBASE_SERVICE_ACCOUNT_JSON', 'GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT',
  'NODE_ENV', 'FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST',
];
let originalEnv;

function criarResposta() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function criarDb(perfil, { falhar = false, empresaExiste = true } = {}) {
  return {
    collection: vi.fn((name) => ({
      doc: vi.fn((uid) => ({
        get: vi.fn(async () => {
          if (falhar) throw new Error('private firestore detail');
          const existe = name === 'usuarios' ? perfil !== undefined : empresaExiste;
          return { exists: existe, data: () => name === 'usuarios' ? perfil : { nome: 'Empresa' }, id: uid };
        }),
      })),
    })),
  };
}

function configurar({ tokenClaims = {}, authUser = {}, perfil, firestoreFalha = false, empresaExiste = true } = {}) {
  mocks.apps = [APP];
  mocks.getApps.mockReturnValue(mocks.apps);
  mocks.verifyIdToken.mockResolvedValue({ uid: 'user-1', email: 'user@example.com', ...tokenClaims });
  mocks.getUser.mockResolvedValue({ uid: 'user-1', email: 'user@example.com', customClaims: {}, ...authUser });
  mocks.getFirestore.mockReturnValue(criarDb(perfil, { falhar: firestoreFalha, empresaExiste }));
}

function req(authorization = 'Bearer id-token') {
  return { headers: { authorization } };
}

beforeEach(() => {
  originalEnv = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));
  for (const name of ENV_NAMES) delete process.env[name];
  process.env.FIREBASE_PROJECT_ID = 'api-auth-test';
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
    project_id: 'api-auth-test',
    client_email: 'test@api-auth-test.iam.gserviceaccount.com',
    private_key: 'synthetic-key',
  });
  mocks.getApps.mockClear();
  mocks.verifyIdToken.mockReset();
  mocks.getUser.mockReset();
  mocks.getFirestore.mockReset();
});

afterEach(() => {
  for (const name of ENV_NAMES) {
    if (originalEnv[name] === undefined) delete process.env[name];
    else process.env[name] = originalEnv[name];
  }
});

describe('autorização compartilhada das APIs', () => {
  it('retorna 401 sem token sem verificar identidade', async () => {
    configurar();
    const res = criarResposta();
    await exigirUsuarioAutenticado(req(''), res);
    expect(res.statusCode).toBe(401);
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
  });

  it('exige perfil existente e ativo explicitamente para usuário de tenant', async () => {
    for (const perfil of [undefined, { empresaId: 'tenant-a', role: 'admin' }, { empresaId: 'tenant-a', role: 'admin', ativo: false }]) {
      configurar({ perfil });
      const res = criarResposta();
      const contexto = await resolverContextoAutenticado(req(), res);
      expect(contexto).toBeNull();
      expect(res.statusCode).toBe(403);
    }
  });

  it('resolve tenant apenas do perfil ativo do servidor e verifica token com revogação', async () => {
    configurar({ perfil: { empresaId: 'tenant-a', role: 'admin', ativo: true } });
    const res = criarResposta();
    const contexto = await resolverContextoAutenticado(req(), res);
    expect(contexto).toMatchObject({ uid: 'user-1', empresaId: 'tenant-a', role: 'admin', isSuperAdmin: false });
    expect(mocks.verifyIdToken).toHaveBeenCalledWith('id-token', true);
    expect(res.statusCode).toBeNull();
  });

  it('recusa perfil ativo que aponta para empresa inexistente', async () => {
    configurar({ perfil: { empresaId: 'tenant-removido', role: 'admin', ativo: true }, empresaExiste: false });
    const res = criarResposta();
    expect(await resolverContextoAutenticado(req(), res)).toBeNull();
    expect(res.statusCode).toBe(403);
  });

  it('mantém Root ativo independente de empresa e rejeita claims divergentes', async () => {
    configurar({
      tokenClaims: { superAdmin: true },
      authUser: { customClaims: { superAdmin: true } },
      perfil: { ativo: true, role: 'superadmin', superAdmin: true },
    });
    const rootRes = criarResposta();
    const root = await resolverContextoAutenticado(req(), rootRes);
    expect(root).toMatchObject({ empresaId: '', role: 'superadmin', isSuperAdmin: true });

    configurar({
      tokenClaims: { superAdmin: true },
      authUser: { customClaims: { superAdmin: true } },
      perfil: { empresaId: 'tenant-a', ativo: true, role: 'admin', superAdmin: true },
    });
    const vinculadoRes = criarResposta();
    expect(await resolverContextoAutenticado(req(), vinculadoRes)).toBeNull();
    expect(vinculadoRes.statusCode).toBe(403);

    configurar({
      authUser: { customClaims: { superAdmin: true } },
      perfil: { empresaId: 'tenant-a', ativo: true, role: 'admin' },
    });
    const divergenteRes = criarResposta();
    expect(await exigirUsuarioAutenticado(req(), divergenteRes)).toBeNull();
    expect(divergenteRes.statusCode).toBe(403);
  });

  it.each([
    ['preenchido', 'tenant-a'],
    ['somente espacos', '   '],
    ['null', null],
    ['valor nao textual', 123],
  ])('rejeita Root com empresaId %s', async (_caso, empresaId) => {
    configurar({
      tokenClaims: { superAdmin: true },
      authUser: { customClaims: { superAdmin: true } },
      perfil: { empresaId, ativo: true, role: 'superadmin', superAdmin: true },
    });
    const res = criarResposta();

    expect(await resolverContextoAutenticado(req(), res)).toBeNull();
    expect(res.statusCode).toBe(403);
  });

  it('aceita Root ativo com empresaId ausente ou string vazia', async () => {
    for (const perfil of [
      { ativo: true, role: 'superadmin', superAdmin: true },
      { empresaId: '', ativo: true, role: 'superadmin', superAdmin: true },
    ]) {
      configurar({
        tokenClaims: { superAdmin: true },
        authUser: { customClaims: { superAdmin: true } },
        perfil,
      });
      const res = criarResposta();

      expect(await resolverContextoAutenticado(req(), res)).toMatchObject({
        empresaId: '',
        isSuperAdmin: true,
      });
      expect(res.statusCode).toBeNull();
    }
  });

  it('recusa conta desabilitada e trata falha de perfil como indisponibilidade', async () => {
    configurar({ authUser: { disabled: true }, perfil: { empresaId: 'tenant-a', role: 'admin', ativo: true } });
    const disabledRes = criarResposta();
    expect(await resolverContextoAutenticado(req(), disabledRes)).toBeNull();
    expect(disabledRes.statusCode).toBe(403);

    configurar({ firestoreFalha: true });
    const firestoreRes = criarResposta();
    expect(await resolverContextoAutenticado(req(), firestoreRes)).toBeNull();
    expect(firestoreRes.statusCode).toBe(503);
    expect(JSON.stringify(firestoreRes.body)).not.toContain('private firestore detail');
  });
});
