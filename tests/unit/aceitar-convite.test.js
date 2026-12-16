import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import process from 'node:process';
import { deriveIdentityKey } from '../../api/_identity.js';

const mocks = vi.hoisted(() => ({
  app: { name: 'firebase-admin-test-app', options: { projectId: 'test-project' } },
  getApps: vi.fn(),
  initializeApp: vi.fn(),
  cert: vi.fn((value) => ({ mockCredential: value })),
  getAuth: vi.fn(),
  verifyIdToken: vi.fn(),
  getUser: vi.fn(),
  getFirestore: vi.fn(),
  serverTimestamp: vi.fn(() => 'MOCK_SERVER_TIMESTAMP'),
}));

vi.mock('firebase-admin/app', () => ({
  getApps: mocks.getApps,
  initializeApp: mocks.initializeApp,
  cert: mocks.cert,
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: mocks.getAuth,
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: mocks.getFirestore,
  FieldValue: { serverTimestamp: mocks.serverTimestamp },
}));

import aceitarConvite from '../../api/aceitar-convite.js';

const ID_TOKEN = 'id-token-de-teste';
const TOKEN_CONVITE = 'segredo-do-convite-para-teste';
const EMAIL = 'membro@example.com';
const UID = 'uid-membro';
const TENANT = 'empresa-a';

function hashToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function criarFirestoreFake() {
  const documentos = new Map();
  const gravacoesConfirmadas = [];
  let proximoId = 0;
  let filaTransacoes = Promise.resolve();
  let antesDaProximaTransacao = null;
  let falharProximoGetTransacional = null;

  documentos.set('identityEmailKeyCoverage/legacyProfiles', {
    schemaVersion: 1,
    status: 'complete',
    attestationVersion: 1,
    hmacKeyVersion: 2,
    legacyProfileCount: 0,
    indexedLegacyProfileCount: 0,
    collisionCount: 0, unresolvedCount: 0, writersBlocked: true,
    inventoryReconciled: true, inventoryDigest: 'a'.repeat(64), runId: 'synthetic-run-invite',
    completedAt: { toDate: () => new Date('2026-01-01T00:00:00.000Z') },
  });

  function criarRef(colecao, id) {
    return { collection: colecao, id, path: `${colecao}/${id}` };
  }

  function criarConsulta(colecao, filtros = [], limite = Infinity) {
    const consulta = {
      consultaFirestoreFake: true,
      collection: colecao,
      filtros,
      limite,
      where(campo, operador, valor) {
        if (operador !== '==') throw new Error(`Operador Firestore não suportado pelo fake: ${operador}`);
        return criarConsulta(colecao, [...filtros, [campo, valor]], limite);
      },
      limit(valor) {
        return criarConsulta(colecao, filtros, valor);
      },
    };
    return consulta;
  }

  function snapshotDoc(ref, data) {
    return {
      id: ref.id,
      ref,
      exists: data !== undefined,
      data: () => (data === undefined ? undefined : { ...data }),
    };
  }

  function lerConsulta(consulta) {
    const docs = [];
    for (const [path, data] of documentos.entries()) {
      if (!path.startsWith(`${consulta.collection}/`)) continue;
      const corresponde = consulta.filtros.every(([campo, valor]) => data?.[campo] === valor);
      if (!corresponde) continue;
      const id = path.slice(consulta.collection.length + 1);
      docs.push(snapshotDoc(criarRef(consulta.collection, id), data));
      if (docs.length >= consulta.limite) break;
    }
    return { empty: docs.length === 0, size: docs.length, docs };
  }

  const db = {
    collection(colecao) {
      return {
        doc(id) {
          const documentId = id || `auto-${++proximoId}`;
          return criarRef(colecao, documentId);
        },
        where(campo, operador, valor) {
          return criarConsulta(colecao, [[campo, valor]]);
        },
      };
    },
    runTransaction(callback) {
      const executar = async () => {
        if (antesDaProximaTransacao) {
          const alterar = antesDaProximaTransacao;
          antesDaProximaTransacao = null;
          alterar();
        }

        const operacoes = [];
        const tx = {
          async get(alvo) {
            if (falharProximoGetTransacional) {
              const erro = falharProximoGetTransacional;
              falharProximoGetTransacional = null;
              throw erro;
            }
            if (alvo?.consultaFirestoreFake) return lerConsulta(alvo);
            const dados = documentos.get(alvo.path);
            return snapshotDoc(alvo, dados);
          },
          create(ref, data) {
            operacoes.push({ tipo: 'create', ref, data: { ...data } });
          },
          update(ref, data) {
            operacoes.push({ tipo: 'update', ref, data: { ...data } });
          },
          set(ref, data, options) {
            operacoes.push({ tipo: 'set', ref, data: { ...data }, merge: options?.merge === true });
          },
        };

        const resultado = await callback(tx);
        // Simula o commit atômico: operações pendentes só são aplicadas se o
        // callback terminar normalmente; exceções descartam todas as gravações.
        for (const operacao of operacoes) {
          const atual = documentos.get(operacao.ref.path);
          if (operacao.tipo === 'create') {
            if (atual !== undefined) throw new Error(`Documento já existe: ${operacao.ref.path}`);
            documentos.set(operacao.ref.path, operacao.data);
          } else if (operacao.tipo === 'update') {
            if (atual === undefined) throw new Error(`Documento ausente: ${operacao.ref.path}`);
            documentos.set(operacao.ref.path, { ...atual, ...operacao.data });
          } else {
            documentos.set(
              operacao.ref.path,
              operacao.merge && atual ? { ...atual, ...operacao.data } : operacao.data,
            );
          }
          gravacoesConfirmadas.push({ ...operacao, data: { ...operacao.data } });
        }
        return resultado;
      };

      const execucao = filaTransacoes.then(executar);
      filaTransacoes = execucao.catch(() => undefined);
      return execucao;
    },
    semear(colecao, id, data) {
      if (data === undefined) documentos.delete(`${colecao}/${id}`);
      else documentos.set(`${colecao}/${id}`, { ...data });
    },
    ler(colecao, id) {
      const data = documentos.get(`${colecao}/${id}`);
      return data === undefined ? undefined : { ...data };
    },
    listar(colecao) {
      return [...documentos.entries()]
        .filter(([path]) => path.startsWith(`${colecao}/`))
        .map(([path, data]) => ({ id: path.slice(colecao.length + 1), ...data }));
    },
    gravacoes() {
      return gravacoesConfirmadas.map((item) => ({ ...item, data: { ...item.data } }));
    },
    falharConsultaTransacional(error) {
      falharProximoGetTransacional = error;
    },
    mudarAntesDaProximaTransacao(callback) {
      antesDaProximaTransacao = callback;
    },
  };

  return db;
}

function criarConvite(overrides = {}) {
  return {
    email: EMAIL,
    empresaId: TENANT,
    role: 'vendedor',
    tokenHash: hashToken(TOKEN_CONVITE),
    status: 'pendente',
    expiraEm: new Date(Date.now() + 60_000),
    ...overrides,
  };
}

function criarReqRes({ method = 'POST', authorization = `Bearer ${ID_TOKEN}`, body = {} } = {}) {
  const resposta = { status: null, body: null };
  const res = {
    status: vi.fn(function status(statusCode) {
      resposta.status = statusCode;
      return this;
    }),
    json: vi.fn(function json(payload) {
      resposta.body = payload;
      return this;
    }),
  };
  return {
    req: { method, headers: authorization ? { authorization } : {}, body },
    res,
    resposta,
  };
}

function configurarRequisicao(db, claims = {}) {
  mocks.getApps.mockReturnValue([mocks.app]);
  mocks.getFirestore.mockReturnValue(db);
  mocks.getAuth.mockReturnValue({ verifyIdToken: mocks.verifyIdToken, getUser: mocks.getUser });
  mocks.verifyIdToken.mockResolvedValue({
    uid: UID,
    email: EMAIL,
    email_verified: true,
    name: 'Nome do token',
    ...claims,
  });
  mocks.getUser.mockResolvedValue({
    uid: UID,
    email: EMAIL,
    emailVerified: true,
    displayName: 'Nome Auth',
    customClaims: {},
  });
}

function semearConvite(db, overrides = {}, id = 'convite-1') {
  db.semear('empresas', TENANT, { nome: 'Empresa A' });
  const convite = criarConvite(overrides);
  db.semear('convites', id, convite);
  db.semear('identityOnboarding', UID, {
    schemaVersion: 1,
    uid: UID,
    grantId: 'synthetic-invite-grant-001',
    purpose: 'invite_only',
    status: 'granted',
    source: 'admin',
    grantedBy: 'onboarding_admin',
    grantedAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: new Date('2036-01-01T00:00:00.000Z'),
    identityKeyId: deriveIdentityKey(EMAIL, {
      secret: process.env.NEXUS_IDENTITY_HMAC_SECRET,
      keyVersion: 2,
    }),
    hmacKeyVersion: 2,
    empresaId: convite.empresaId,
    conviteId: id,
  });
}

async function executarAceite(db, options = {}) {
  const chamada = criarReqRes({ body: { tokenConvite: TOKEN_CONVITE, nome: 'Nome informado' }, ...options });
  await aceitarConvite(chamada.req, chamada.res);
  return chamada;
}

beforeEach(() => {
  vi.clearAllMocks();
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
  mocks.getApps.mockReturnValue([mocks.app]);
  mocks.initializeApp.mockReturnValue(mocks.app);
  mocks.getAuth.mockReturnValue({ verifyIdToken: mocks.verifyIdToken, getUser: mocks.getUser });
  mocks.verifyIdToken.mockResolvedValue({
    uid: UID,
    email: EMAIL,
    email_verified: true,
    name: 'Nome do token',
  });
  mocks.getUser.mockResolvedValue({
    uid: UID,
    email: EMAIL,
    emailVerified: true,
    displayName: 'Nome Auth',
    customClaims: {},
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('handler real de aceite de convite', () => {
  it('1. retorna 405 para método diferente de POST sem acessar Firebase', async () => {
    const { req, res, resposta } = criarReqRes({ method: 'GET' });

    await aceitarConvite(req, res);

    expect(resposta).toEqual({
      status: 405,
      body: { sucesso: false, erro: 'method_not_allowed', mensagem: 'Método não permitido.' },
    });
    expect(mocks.getApps).not.toHaveBeenCalled();
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
  });

  it('2. retorna 401 quando falta o Bearer token', async () => {
    const { req, res, resposta } = criarReqRes({ authorization: '' });

    await aceitarConvite(req, res);

    expect(resposta.status).toBe(401);
    expect(resposta.body.erro).toBe('unauthenticated');
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
  });

  it('3. retorna 401 para ID Token inválido e solicita checagem de revogação', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    mocks.verifyIdToken.mockRejectedValue(Object.assign(new Error('token inválido privado'), { code: 'auth/invalid-id-token' }));
    const { req, res, resposta } = criarReqRes();
    const erroLog = vi.spyOn(console, 'error').mockImplementation(() => {});

    await aceitarConvite(req, res);

    expect(resposta.status).toBe(401);
    expect(resposta.body).toMatchObject({ sucesso: false, erro: 'invalid_token' });
    expect(resposta.body.mensagem).not.toContain('privado');
    expect(mocks.verifyIdToken).toHaveBeenCalledWith(ID_TOKEN, true);
    expect(db.gravacoes()).toHaveLength(0);
    expect(erroLog).not.toHaveBeenCalled();
  });

  it('4. retorna 401 para token revogado e confirma revocation check', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    mocks.verifyIdToken.mockRejectedValue(Object.assign(new Error('token revogado'), { code: 'auth/id-token-revoked' }));
    const { req, res, resposta } = criarReqRes();

    await aceitarConvite(req, res);

    expect(resposta.status).toBe(401);
    expect(resposta.body.erro).toBe('invalid_token');
    expect(mocks.verifyIdToken).toHaveBeenCalledWith(ID_TOKEN, true);
    expect(db.gravacoes()).toHaveLength(0);
  });

  it('5. trata falhas de inicialização e serviços Firebase sem expor detalhes', async () => {
    const erroInterno = 'credencial ou serviço interno secreto';
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getApps.mockReturnValue([]);
    mocks.initializeApp.mockImplementation(() => { throw new Error(erroInterno); });
    let chamada = criarReqRes();
    await aceitarConvite(chamada.req, chamada.res);
    expect(chamada.resposta.status).toBe(503);
    expect(JSON.stringify(chamada.resposta.body)).not.toContain(erroInterno);

    const dbFalhaAuth = criarFirestoreFake();
    configurarRequisicao(dbFalhaAuth);
    mocks.verifyIdToken.mockRejectedValue(Object.assign(new Error(erroInterno), { code: 'auth/internal-error' }));
    chamada = criarReqRes();
    await aceitarConvite(chamada.req, chamada.res);
    expect(chamada.resposta.status).toBe(503);
    expect(JSON.stringify(chamada.resposta.body)).not.toContain(erroInterno);

    const dbFalhaInicializacaoFirestore = criarFirestoreFake();
    configurarRequisicao(dbFalhaInicializacaoFirestore);
    mocks.getFirestore.mockImplementation(() => { throw new Error(erroInterno); });
    chamada = criarReqRes();
    await aceitarConvite(chamada.req, chamada.res);
    expect(chamada.resposta.status).toBe(503);
    expect(JSON.stringify(chamada.resposta.body)).not.toContain(erroInterno);

    const dbFalhaFirestore = criarFirestoreFake();
    configurarRequisicao(dbFalhaFirestore);
    dbFalhaFirestore.falharConsultaTransacional(Object.assign(new Error(erroInterno), { code: 'unavailable' }));
    chamada = await executarAceite(dbFalhaFirestore);
    expect(chamada.resposta.status).toBe(503);
    expect(JSON.stringify(chamada.resposta.body)).not.toContain(erroInterno);
    expect(log).toHaveBeenCalled();
  });

  it('6. exige e-mail atual verificado pelo Firebase Auth Admin SDK', async () => {
    const dbSemEmail = criarFirestoreFake();
    configurarRequisicao(dbSemEmail, { email: '' });
    mocks.getUser.mockResolvedValueOnce({ uid: UID, email: '', emailVerified: true, customClaims: {} });
    const semEmail = await executarAceite(dbSemEmail);
    expect(semEmail.resposta.status).toBe(400);
    expect(semEmail.resposta.body.erro).toBe('email_ausente');
    expect(dbSemEmail.gravacoes()).toHaveLength(0);

    const dbEmailNaoVerificado = criarFirestoreFake();
    configurarRequisicao(dbEmailNaoVerificado);
    mocks.getUser.mockResolvedValueOnce({ uid: UID, email: EMAIL, emailVerified: false, customClaims: {} });
    semearConvite(dbEmailNaoVerificado);
    const naoVerificado = await executarAceite(dbEmailNaoVerificado);
    expect(naoVerificado.resposta.status).toBe(403);
    expect(naoVerificado.resposta.body.erro).toBe('email_nao_verificado');
    expect(dbEmailNaoVerificado.gravacoes()).toHaveLength(0);
  });

  it('rejects nonexistent tenant and client-supplied tenant/role fields', async () => {
    const semEmpresa = criarFirestoreFake();
    configurarRequisicao(semEmpresa);
    semEmpresa.semear('convites', 'convite-1', criarConvite({ empresaId: 'tenant-ausente' }));
    const resultadoSemEmpresa = await executarAceite(semEmpresa);
    expect(resultadoSemEmpresa.resposta.status).toBe(400);
    expect(resultadoSemEmpresa.resposta.body.erro).toBe('convite_invalido');
    expect(semEmpresa.gravacoes()).toHaveLength(0);

    const db = criarFirestoreFake();
    configurarRequisicao(db);
    semearConvite(db);
    const adulterado = await executarAceite(db, {
      body: { tokenConvite: TOKEN_CONVITE, nome: 'Pessoa', empresaId: 'tenant-forjado', role: 'admin', ativo: true, superAdmin: true },
    });
    expect(adulterado.resposta.status).toBe(400);
    expect(adulterado.resposta.body.erro).toBe('campo_nao_permitido');
    expect(db.gravacoes()).toHaveLength(0);
  });

  it('7. aceita convite válido para usuário novo e grava tenant, papel, convite e auditoria', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    semearConvite(db, { role: 'leitor' });

    const { resposta } = await executarAceite(db);

    expect(resposta).toEqual({
      status: 200,
      body: { sucesso: true, empresaId: TENANT, role: 'leitor', conviteId: 'convite-1', repetido: false },
    });
    expect(mocks.verifyIdToken).toHaveBeenCalledWith(ID_TOKEN, true);
    expect(db.ler('usuarios', UID)).toMatchObject({
      uid: UID,
      email: EMAIL,
      emailNormalizado: EMAIL,
      tipoIdentidade: 'auth',
      nome: 'Nome informado',
      empresaId: TENANT,
      role: 'leitor',
      superAdmin: false,
      ativo: true,
      conviteId: 'convite-1',
    });
    expect(db.ler('convites', 'convite-1')).toMatchObject({ status: 'aceito', aceitoPorUid: UID });
    expect(db.listar('audit_logs')).toHaveLength(1);
    expect(db.gravacoes().filter((write) => write.tipo === 'create')).toHaveLength(2);
    expect(db.ler('identityOnboarding', UID)).toMatchObject({
      purpose: 'invite_only', status: 'consumed', empresaId: TENANT, conviteId: 'convite-1',
    });
  });

  it('8. preserva integralmente o perfil de usuário ativo já vinculado ao mesmo tenant', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    semearConvite(db, { role: 'leitor' });
    db.semear('identityOnboarding', UID, undefined);
    const usuarioOriginal = {
      uid: UID,
      email: EMAIL,
      emailNormalizado: EMAIL,
      tipoIdentidade: 'auth',
      nome: 'Nome preservado',
      empresaId: TENANT,
      role: 'admin',
      superAdmin: false,
      ativo: true,
      marcador: 'não alterar',
    };
    db.semear('usuarios', UID, usuarioOriginal);
    const identitySecret = process.env.NEXUS_IDENTITY_HMAC_SECRET;
    const identityKey = deriveIdentityKey(EMAIL, { secret: identitySecret, keyVersion: 2 });
    db.semear('identityEmailKeys', identityKey, {
      schemaVersion: 1,
      state: 'auth',
      emailNormalizado: EMAIL,
      uid: UID,
      profileId: UID,
      empresaId: TENANT,
    });

    const { resposta } = await executarAceite(db);

    expect(resposta.status).toBe(200);
    expect(resposta.body.role).toBe('admin');
    expect(db.ler('usuarios', UID)).toEqual(usuarioOriginal);
    expect(db.ler('convites', 'convite-1').status).toBe('aceito');
    expect(db.listar('audit_logs')).toHaveLength(1);
    expect(db.gravacoes().some((write) => write.ref.path === `usuarios/${UID}`)).toBe(false);
  });

  it('9. retorna conflito para usuário vinculado a outro tenant sem consumir o convite', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    semearConvite(db);
    const usuarioOriginal = { empresaId: 'empresa-b', role: 'vendedor', ativo: true, superAdmin: false };
    db.semear('usuarios', UID, usuarioOriginal);

    const { resposta } = await executarAceite(db);

    expect(resposta.status).toBe(409);
    expect(resposta.body.erro).toBe('CONTA_OUTRO_TENANT');
    expect(db.ler('usuarios', UID)).toEqual(usuarioOriginal);
    expect(db.ler('convites', 'convite-1').status).toBe('pendente');
    expect(db.listar('audit_logs')).toHaveLength(0);
    expect(db.gravacoes()).toHaveLength(0);
  });

  it('10. recusa superadmin, conta inativa e vínculo inconsistente sem gravar', async () => {
    const casos = [
      {
        nome: 'superAdmin no documento',
        usuario: { empresaId: TENANT, role: 'admin', superAdmin: true, ativo: true },
        erro: 'CONTA_ADMINISTRATIVA',
      },
      {
        nome: 'role superadmin no documento',
        usuario: { empresaId: TENANT, role: 'superadmin', ativo: true },
        erro: 'CONTA_ADMINISTRATIVA',
      },
      {
        nome: 'conta inativa',
        usuario: { empresaId: TENANT, role: 'vendedor', superAdmin: false, ativo: false },
        erro: 'CONTA_INATIVA',
      },
      {
        nome: 'atividade ausente',
        usuario: { empresaId: TENANT, role: 'vendedor', superAdmin: false },
        erro: 'CONTA_INATIVA',
      },
      {
        nome: 'documento existente sem tenant',
        usuario: { role: 'vendedor', superAdmin: false, ativo: true },
        erro: 'CONTA_SEM_VINCULO',
      },
    ];

    for (const caso of casos) {
      const db = criarFirestoreFake();
      configurarRequisicao(db);
      semearConvite(db);
      db.semear('usuarios', UID, caso.usuario);

      const { resposta } = await executarAceite(db);

      expect(resposta.status, caso.nome).toBe(409);
      expect(resposta.body.erro, caso.nome).toBe(caso.erro);
      expect(db.ler('convites', 'convite-1').status, caso.nome).toBe('pendente');
      expect(db.ler('usuarios', UID), caso.nome).toEqual(caso.usuario);
      expect(db.gravacoes(), caso.nome).toHaveLength(0);
    }

    const dbClaimAdmin = criarFirestoreFake();
    configurarRequisicao(dbClaimAdmin, { superAdmin: true });
    semearConvite(dbClaimAdmin);
    const claimAdmin = await executarAceite(dbClaimAdmin);
    expect(claimAdmin.resposta.status).toBe(403);
    expect(claimAdmin.resposta.body.erro).toBe('conta_administrativa');
    expect(dbClaimAdmin.gravacoes()).toHaveLength(0);
  });

  it('11. recusa convites expirados, usados, revogados, divergentes ou inválidos sem gravações', async () => {
    const casos = [
      { nome: 'expirado', convite: criarConvite({ expiraEm: new Date(Date.now() - 1) }) },
      { nome: 'já utilizado', convite: criarConvite({ status: 'aceito' }) },
      { nome: 'revogado', convite: criarConvite({ status: 'revogado' }) },
      { nome: 'e-mail divergente', convite: criarConvite({ email: 'outro@example.com' }) },
      { nome: 'tenant ausente', convite: criarConvite({ empresaId: '' }) },
      { nome: 'token hash inválido', convite: criarConvite({ tokenHash: 'hash-divergente' }) },
      { nome: 'token legado em claro', convite: criarConvite({ token: TOKEN_CONVITE }) },
      { nome: 'papel fora da allowlist', convite: criarConvite({ role: 'admin' }) },
    ];

    for (const caso of casos) {
      const db = criarFirestoreFake();
      configurarRequisicao(db);
      semearConvite(db, caso.convite);

      const { resposta } = await executarAceite(db);

      expect(resposta.status, caso.nome).toBe(400);
      expect(resposta.body.erro, caso.nome).toBe('convite_invalido');
      expect(db.ler('usuarios', UID), caso.nome).toBeUndefined();
      expect(db.ler('convites', 'convite-1').status, caso.nome).toBe(caso.convite.status);
      expect(db.listar('audit_logs'), caso.nome).toHaveLength(0);
      expect(db.gravacoes(), caso.nome).toHaveLength(0);
    }

    const dbTokenDesconhecido = criarFirestoreFake();
    configurarRequisicao(dbTokenDesconhecido);
    const desconhecido = await executarAceite(dbTokenDesconhecido, { body: { tokenConvite: 'token-que-nao-existe', nome: 'Pessoa' } });
    expect(desconhecido.resposta.status).toBe(400);
    expect(desconhecido.resposta.body.erro).toBe('convite_invalido');
    expect(dbTokenDesconhecido.gravacoes()).toHaveLength(0);

    const dbTokenObrigatorio = criarFirestoreFake();
    configurarRequisicao(dbTokenObrigatorio);
    const semToken = await executarAceite(dbTokenObrigatorio, { body: { nome: 'Pessoa' } });
    expect(semToken.resposta.status).toBe(403);
    expect(semToken.resposta.body.erro).toBe('token_obrigatorio');
    expect(dbTokenObrigatorio.gravacoes()).toHaveLength(0);
  });

  it('exige concessao invite_only valida para novo ingresso', async () => {
    const semConcessao = criarFirestoreFake();
    configurarRequisicao(semConcessao);
    semearConvite(semConcessao);
    semConcessao.semear('identityOnboarding', UID, undefined);
    const bloqueado = await executarAceite(semConcessao);
    expect(bloqueado.resposta.status).toBe(403);
    expect(bloqueado.resposta.body.erro).toBe('finalidade_indisponivel');
    expect(semConcessao.gravacoes()).toHaveLength(0);

    const owner = criarFirestoreFake();
    configurarRequisicao(owner);
    semearConvite(owner);
    const ownerGrant = owner.ler('identityOnboarding', UID);
    delete ownerGrant.empresaId;
    delete ownerGrant.conviteId;
    owner.semear('identityOnboarding', UID, { ...ownerGrant, purpose: 'company_owner' });
    const ownerAttempt = await executarAceite(owner);
    expect(ownerAttempt.resposta.status).toBe(403);
    expect(ownerAttempt.resposta.body.erro).toBe('finalidade_indisponivel');
    expect(owner.gravacoes()).toHaveLength(0);
  });

  it('exige revisao para concessao consumida sem aceite correspondente', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    semearConvite(db);
    db.semear('identityOnboarding', UID, {
      ...db.ler('identityOnboarding', UID),
      status: 'consumed', empresaId: TENANT, consumedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    const resposta = await executarAceite(db);
    expect(resposta.resposta.status).toBe(409);
    expect(resposta.resposta.body.erro).toBe('revisao_necessaria');
    expect(db.gravacoes()).toHaveLength(0);
  });

  it('recusa concessao expirada, revogada ou divergente do ingresso', async () => {
    const casos = [
      { status: 'granted', grantedAt: new Date('2019-01-01T00:00:00.000Z'), expiresAt: new Date('2020-01-01T00:00:00.000Z') },
      { status: 'revoked', revokedAt: new Date('2026-01-02T00:00:00.000Z') },
      { identityKeyId: `v2_${'0'.repeat(64)}` },
      { empresaId: 'empresa-divergente' },
      { uid: 'uid-divergente' },
    ];
    for (const alteracao of casos) {
      const db = criarFirestoreFake();
      configurarRequisicao(db);
      semearConvite(db);
      db.semear('identityOnboarding', UID, { ...db.ler('identityOnboarding', UID), ...alteracao });
      const resposta = await executarAceite(db);
      expect(resposta.resposta.status, JSON.stringify(alteracao)).toBe(403);
      expect(resposta.resposta.body.erro, JSON.stringify(alteracao)).toBe('finalidade_indisponivel');
      expect(db.gravacoes(), JSON.stringify(alteracao)).toHaveLength(0);
    }
  });

  it('blocks an existing legacy profile with the same email from a second tenant', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    semearConvite(db);
    db.semear('usuarios', 'legacy-auto-id', {
      email: EMAIL,
      empresaId: 'empresa-antiga',
      role: 'vendedor',
      ativo: true,
      superAdmin: false,
    });

    const { resposta } = await executarAceite(db);

    expect(resposta.status).toBe(409);
    expect(resposta.body.erro).toBe('CONTA_EMAIL_EXISTENTE');
    expect(db.ler('usuarios', UID)).toBeUndefined();
    expect(db.ler('convites', 'convite-1').status).toBe('pendente');
    expect(db.gravacoes()).toHaveLength(0);
  });

  it('fails closed when the legacy index coverage marker is missing or invalid', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    semearConvite(db);
    db.semear('identityEmailKeyCoverage', 'legacyProfiles', { schemaVersion: 1, status: 'pending' });

    const { resposta } = await executarAceite(db);

    expect(resposta.status).toBe(503);
    expect(db.ler('usuarios', UID)).toBeUndefined();
    expect(db.ler('convites', 'convite-1').status).toBe('pendente');
    expect(db.gravacoes()).toHaveLength(0);
  });

  it('fails closed when the shared HMAC configuration is unavailable', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    semearConvite(db);
    delete process.env.NEXUS_IDENTITY_HMAC_SECRET;

    const { resposta } = await executarAceite(db);

    expect(resposta.status).toBe(503);
    expect(db.ler('usuarios', UID)).toBeUndefined();
    expect(db.ler('convites', 'convite-1').status).toBe('pendente');
    expect(db.gravacoes()).toHaveLength(0);
  });

  it('12. detecta convite alterado para revogado antes da leitura na transação', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    semearConvite(db);
    db.mudarAntesDaProximaTransacao(() => {
      const convite = db.ler('convites', 'convite-1');
      db.semear('convites', 'convite-1', { ...convite, status: 'revogado' });
    });

    const { resposta } = await executarAceite(db);

    expect(resposta.status).toBe(400);
    expect(resposta.body.erro).toBe('convite_invalido');
    expect(db.ler('convites', 'convite-1').status).toBe('revogado');
    expect(db.ler('usuarios', UID)).toBeUndefined();
    expect(db.gravacoes()).toHaveLength(0);
  });

  it('13. serializa duas chamadas concorrentes e consome o convite uma única vez', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    semearConvite(db);
    const primeira = criarReqRes({ body: { tokenConvite: TOKEN_CONVITE, nome: 'Pessoa' } });
    const segunda = criarReqRes({ body: { tokenConvite: TOKEN_CONVITE, nome: 'Pessoa' } });

    await Promise.all([
      aceitarConvite(primeira.req, primeira.res),
      aceitarConvite(segunda.req, segunda.res),
    ]);

    const respostas = [primeira.resposta, segunda.resposta];
    expect(respostas.filter((resposta) => resposta.status === 200)).toHaveLength(2);
    expect(mocks.verifyIdToken).toHaveBeenCalledTimes(2);
    expect(mocks.verifyIdToken).toHaveBeenNthCalledWith(1, ID_TOKEN, true);
    expect(mocks.verifyIdToken).toHaveBeenNthCalledWith(2, ID_TOKEN, true);
    expect(db.listar('usuarios')).toHaveLength(1);
    expect(db.listar('audit_logs')).toHaveLength(1);
    expect(db.ler('convites', 'convite-1')).toMatchObject({ status: 'aceito', aceitoPorUid: UID });
    expect(db.gravacoes().filter((write) => write.tipo === 'create')).toHaveLength(2);
    expect(db.gravacoes().filter((write) => write.ref.path === 'convites/convite-1' && write.tipo === 'update')).toHaveLength(1);
  });

  it('permite repetir aceite pelo mesmo UID sem novas gravações', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    semearConvite(db, { status: 'aceito', aceitoPorUid: UID });
    db.semear('identityOnboarding', UID, undefined);
    db.semear('usuarios', UID, {
      email: EMAIL, nome: 'Pessoa', empresaId: TENANT, role: 'vendedor', ativo: true, superAdmin: false,
    });
    const { resposta } = await executarAceite(db);
    expect(resposta).toMatchObject({ status: 200, body: { sucesso: true, repetido: true, empresaId: TENANT } });
    expect(db.gravacoes()).toHaveLength(0);
    expect(db.listar('audit_logs')).toHaveLength(0);
  });

  it('nega reutilizacao de convite consumido por UID diferente', async () => {
    const db = criarFirestoreFake();
    configurarRequisicao(db);
    semearConvite(db, { status: 'aceito', aceitoPorUid: 'uid-original' });
    mocks.verifyIdToken.mockResolvedValue({ uid: 'uid-diferente', email: EMAIL, email_verified: true });
    mocks.getUser.mockResolvedValue({ uid: 'uid-diferente', email: EMAIL, emailVerified: true, customClaims: {} });
    const { resposta } = await executarAceite(db);
    expect(resposta.status).toBe(400);
    expect(resposta.body.erro).toBe('convite_invalido');
    expect(db.gravacoes()).toHaveLength(0);
  });
});
