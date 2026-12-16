import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: { currentUser: null },
  createUserWithEmailAndPassword: vi.fn(),
  sendEmailVerification: vi.fn(),
  updateProfile: vi.fn(),
  reload: vi.fn(),
  reauthenticateWithCredential: vi.fn(),
  updatePassword: vi.fn(),
  signOut: vi.fn(),
  credential: vi.fn(),
}));

vi.mock('@/firebase-config', () => ({ auth: mocks.auth }));
vi.mock('firebase/auth', () => ({
  createUserWithEmailAndPassword: mocks.createUserWithEmailAndPassword,
  sendEmailVerification: mocks.sendEmailVerification,
  updateProfile: mocks.updateProfile,
  reload: mocks.reload,
  reauthenticateWithCredential: mocks.reauthenticateWithCredential,
  updatePassword: mocks.updatePassword,
  signOut: mocks.signOut,
  EmailAuthProvider: { credential: mocks.credential },
}));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));

import {
  concluirProvisionamentoPublico,
  consultarOnboardingStatus,
  criarContaComEmpresa,
  obterCadastroPendente,
  reenviarEmailVerificacao,
  retomarCadastroEmpresarial,
  retomarAceiteConvite,
} from '@/services/authService';

const EMAIL = 'nova@example.com';
const PASSWORD = 'senha-segura-123';
const PENDING_KEY = `nexus:cadastro-publico:v1:${encodeURIComponent('uid-publico')}`;
let user;
let armazenamento;

function criarUsuario(overrides = {}) {
  return {
    uid: 'uid-publico',
    email: EMAIL,
    emailVerified: false,
    getIdToken: vi.fn().mockResolvedValue('fresh-id-token'),
    delete: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function lerRegistroPendente() {
  return JSON.parse(armazenamento.get(PENDING_KEY));
}

async function iniciarCadastro() {
  mocks.createUserWithEmailAndPassword.mockResolvedValue({ user });
  return criarContaComEmpresa('Empresa Nova', 'Pessoa Nova', 'Outros', EMAIL, PASSWORD);
}

beforeEach(() => {
  vi.clearAllMocks();
  user = criarUsuario();
  mocks.auth.currentUser = null;
  armazenamento = new Map();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key) => armazenamento.get(key) || null,
      setItem: (key, value) => armazenamento.set(key, String(value)),
      removeItem: (key) => armazenamento.delete(key),
    },
  });
  vi.stubGlobal('fetch', vi.fn());
  mocks.sendEmailVerification.mockResolvedValue(undefined);
  mocks.updateProfile.mockImplementation(async (target, profile) => { target.displayName = profile.displayName; });
  mocks.reload.mockImplementation(async (target) => target);
});

afterEach(() => vi.unstubAllGlobals());

describe('authService cadastro público', () => {
  it('cria Auth e envia verificação sem gravar empresa ou perfil no cliente', async () => {
    const resultado = await iniciarCadastro();

    expect(resultado).toMatchObject({ sucesso: true, etapa: 'verificacao' });
    expect(mocks.createUserWithEmailAndPassword).toHaveBeenCalledWith(expect.anything(), EMAIL, PASSWORD);
    expect(mocks.sendEmailVerification).toHaveBeenCalledWith(user);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    const registro = lerRegistroPendente();
    expect(registro).toMatchObject({ uid: user.uid, nome: 'Pessoa Nova', nomeEmpresa: 'Empresa Nova', segmento: 'Outros' });
    expect(registro.idempotencyKey).toMatch(/^[A-Za-z0-9._:-]{16,128}$/);
    expect(registro).not.toHaveProperty('email');
    expect(registro).not.toHaveProperty('senha');
    expect(JSON.stringify(registro)).not.toContain('fresh-id-token');
  });

  it('reutiliza a sessão e a chave pendente em vez de criar outra conta', async () => {
    await iniciarCadastro();
    const chaveOriginal = lerRegistroPendente().idempotencyKey;
    mocks.auth.currentUser = user;

    const resultado = await criarContaComEmpresa('Empresa Nova', 'Pessoa Nova', 'Outros', EMAIL, PASSWORD);

    expect(resultado).toMatchObject({ sucesso: true, etapa: 'verificacao' });
    expect(mocks.createUserWithEmailAndPassword).toHaveBeenCalledTimes(1);
    expect(lerRegistroPendente().idempotencyKey).toBe(chaveOriginal);
  });

  it('não chama o provisionamento enquanto reload ainda indica e-mail não verificado', async () => {
    await iniciarCadastro();

    const resultado = await concluirProvisionamentoPublico(user);

    expect(resultado).toMatchObject({ sucesso: false, status: 403, erro: 'email_nao_verificado' });
    expect(mocks.reload).toHaveBeenCalledWith(user);
    expect(user.getIdToken).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('renova o token e envia apenas o contrato permitido com Bearer e chave estável', async () => {
    await iniciarCadastro();
    user.emailVerified = true;
    globalThis.fetch.mockResolvedValue({
      status: 201,
      json: async () => ({ sucesso: true, estado: 'concluido', empresaId: 'tenant-novo', repetido: false }),
    });
    const chave = lerRegistroPendente().idempotencyKey;

    const resultado = await concluirProvisionamentoPublico(user);

    expect(resultado).toEqual({ sucesso: true, empresaId: 'tenant-novo', repetido: false });
    expect(user.getIdToken).toHaveBeenCalledWith(true);
    expect(globalThis.fetch).toHaveBeenCalledWith('/api/provisionar-empresa', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer fresh-id-token', 'Idempotency-Key': chave }),
      body: JSON.stringify({ nome: 'Pessoa Nova', nomeEmpresa: 'Empresa Nova', segmento: 'Outros' }),
    }));
    expect(armazenamento.has(PENDING_KEY)).toBe(false);
  });

  it('reutiliza a mesma chave e payload após 503 e aceita recuperação idempotente 200', async () => {
    await iniciarCadastro();
    user.emailVerified = true;
    const chave = lerRegistroPendente().idempotencyKey;
    globalThis.fetch
      .mockResolvedValueOnce({ status: 503, json: async () => ({ sucesso: false, erro: 'servico_indisponivel', mensagem: 'Tente novamente.' }) })
      .mockResolvedValueOnce({ status: 200, json: async () => ({ sucesso: true, estado: 'concluido', empresaId: 'tenant-novo', repetido: true }) });

    const primeira = await concluirProvisionamentoPublico(user);
    const segunda = await concluirProvisionamentoPublico(user);

    expect(primeira).toMatchObject({ sucesso: false, status: 503 });
    expect(segunda).toEqual({ sucesso: true, empresaId: 'tenant-novo', repetido: true });
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    expect(globalThis.fetch.mock.calls.map(([, init]) => init.headers['Idempotency-Key'])).toEqual([chave, chave]);
  });

  it.each([
    [401, 'invalid_token'],
    [403, 'email_nao_verificado'],
    [409, 'provisionamento_existente'],
    [500, 'erro_interno'],
    [503, 'servico_indisponivel'],
  ])('mantém Auth e dados pendentes em resposta HTTP %s', async (status, erro) => {
    await iniciarCadastro();
    user.emailVerified = true;
    globalThis.fetch.mockResolvedValue({ status, json: async () => ({ sucesso: false, erro, mensagem: 'Falha segura.' }) });

    const resultado = await concluirProvisionamentoPublico(user);

    expect(resultado).toMatchObject({ sucesso: false, status, erro });
    expect(user.delete).not.toHaveBeenCalled();
    expect(obterCadastroPendente(user.uid)).toBeTruthy();
  });

  it('preserva a conta e a chave após timeout de rede', async () => {
    await iniciarCadastro();
    user.emailVerified = true;
    globalThis.fetch.mockRejectedValue(new Error('network detail'));

    const resultado = await concluirProvisionamentoPublico(user);

    expect(resultado).toMatchObject({ sucesso: false, erro: 'falha_rede' });
    expect(user.delete).not.toHaveBeenCalled();
    expect(obterCadastroPendente(user.uid).idempotencyKey).toBeTruthy();
    expect(resultado.mensagem).not.toContain('network detail');
  });

  it('não envia e-mail em intervalo menor que 60 segundos', async () => {
    await iniciarCadastro();
    mocks.sendEmailVerification.mockClear();

    const resultado = await reenviarEmailVerificacao(user);

    expect(resultado).toMatchObject({ sucesso: false, erro: 'aguarde_reenvio' });
    expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
  });

  it('mantém a conta e os dados quando o envio inicial de verificação falha', async () => {
    mocks.createUserWithEmailAndPassword.mockResolvedValue({ user });
    mocks.sendEmailVerification.mockRejectedValueOnce(Object.assign(new Error('private mail detail'), { code: 'auth/too-many-requests' }));

    const resultado = await criarContaComEmpresa('Empresa Nova', 'Pessoa Nova', 'Outros', EMAIL, PASSWORD);

    expect(resultado).toMatchObject({ sucesso: false, etapa: 'verificacao' });
    expect(user.delete).not.toHaveBeenCalled();
    expect(obterCadastroPendente(user.uid)).toBeTruthy();
  });

  it('não envia verificação se não puder persistir os dados de retomada', async () => {
    mocks.createUserWithEmailAndPassword.mockResolvedValue({ user });
    window.localStorage.setItem = () => { throw new Error('storage unavailable'); };

    const resultado = await criarContaComEmpresa('Empresa Nova', 'Pessoa Nova', 'Outros', EMAIL, PASSWORD);

    expect(resultado).toMatchObject({ sucesso: false, erro: 'persistencia_indisponivel' });
    expect(user.delete).not.toHaveBeenCalled();
    expect(mocks.sendEmailVerification).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('não cria outra conta quando uma sessão ativa pertence a outro e-mail', async () => {
    mocks.auth.currentUser = criarUsuario({ uid: 'uid-diferente', email: 'outro@example.com' });

    const resultado = await criarContaComEmpresa('Empresa Nova', 'Pessoa Nova', 'Outros', EMAIL, PASSWORD);

    expect(resultado).toMatchObject({ sucesso: false, erro: 'conta_autenticada_diferente' });
    expect(mocks.createUserWithEmailAndPassword).not.toHaveBeenCalled();
  });

  it('solicita verificacao para convidado novo sem chamar a API antes da confirmacao', async () => {
    mocks.createUserWithEmailAndPassword.mockResolvedValue({ user });
    const resultado = await criarContaComEmpresa('', 'Pessoa Convidada', 'Outros', EMAIL, PASSWORD, 'token-convite');
    expect(resultado).toMatchObject({ sucesso: true, etapa: 'verificacao_convite', emailVerificado: false });
    expect(mocks.sendEmailVerification).toHaveBeenCalledWith(user);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(user.delete).not.toHaveBeenCalled();
  });

  it('aceita convite apos verificacao sem criar conta Auth duplicada', async () => {
    user.emailVerified = true;
    globalThis.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ sucesso: true }) });
    const resultado = await retomarAceiteConvite(user, 'Pessoa', 'token-convite');
    expect(resultado).toMatchObject({ sucesso: true, convite: true });
    expect(mocks.createUserWithEmailAndPassword).not.toHaveBeenCalled();
    expect(globalThis.fetch).toHaveBeenCalledWith('/api/aceitar-convite', expect.objectContaining({
      body: JSON.stringify({ nome: 'Pessoa', tokenConvite: 'token-convite' }),
    }));
  });

  it('retoma convite da conta Auth existente na sessao atual', async () => {
    user.emailVerified = true;
    mocks.auth.currentUser = user;
    globalThis.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ sucesso: true }) });
    const resultado = await criarContaComEmpresa('', 'Pessoa', 'Outros', EMAIL, PASSWORD, 'token-convite');
    expect(resultado).toMatchObject({ sucesso: true, convite: true });
    expect(mocks.createUserWithEmailAndPassword).not.toHaveBeenCalled();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('preserva Auth e permite repetir apos resultado de rede incerto', async () => {
    user.emailVerified = true;
    globalThis.fetch.mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ sucesso: true }) });
    const primeira = await retomarAceiteConvite(user, 'Pessoa', 'token-convite');
    const segunda = await retomarAceiteConvite(user, 'Pessoa', 'token-convite');
    expect(primeira).toMatchObject({ sucesso: false, erro: 'falha_rede' });
    expect(segunda).toMatchObject({ sucesso: true, convite: true });
    expect(user.delete).not.toHaveBeenCalled();
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('consulta a elegibilidade com cache no-store e renova o token após 401', async () => {
    const autenticado = criarUsuario({ uid: 'uid-status', emailVerified: true });
    autenticado.getIdToken
      .mockResolvedValueOnce('token-expirado')
      .mockResolvedValueOnce('token-renovado');
    globalThis.fetch
      .mockResolvedValueOnce({ status: 401, json: async () => ({ error: 'invalid_token' }) })
      .mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ status: 'owner_ready' }) });

    const resultado = await consultarOnboardingStatus(autenticado);

    expect(resultado).toEqual({ sucesso: true, status: 200, estado: 'owner_ready' });
    expect(autenticado.getIdToken).toHaveBeenNthCalledWith(1, false);
    expect(autenticado.getIdToken).toHaveBeenNthCalledWith(2, true);
    expect(globalThis.fetch).toHaveBeenLastCalledWith('/api/onboarding-status', expect.objectContaining({ method: 'GET', cache: 'no-store' }));
  });

  it('descarta resposta de elegibilidade quando a identidade muda durante a requisição', async () => {
    const autenticado = criarUsuario({ uid: 'uid-anterior', emailVerified: true });
    let resolver;
    globalThis.fetch.mockImplementation(() => new Promise((resolve) => { resolver = resolve; }));
    const consulta = consultarOnboardingStatus(autenticado);
    await Promise.resolve();
    mocks.auth.currentUser = criarUsuario({ uid: 'uid-atual' });
    resolver({ status: 200, ok: true, json: async () => ({ status: 'owner_ready' }) });

    await expect(consulta).resolves.toMatchObject({ sucesso: false, status: 401, erro: 'sessao_divergente' });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('retoma identidade Auth sem chamar criação de conta, sem localStorage', async () => {
    const autenticado = criarUsuario({ uid: 'uid-retomada-sem-storage', emailVerified: true });
    mocks.auth.currentUser = autenticado;
    window.localStorage.getItem = () => { throw new Error('storage unavailable'); };
    window.localStorage.setItem = () => { throw new Error('storage unavailable'); };
    globalThis.fetch
      .mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ status: 'owner_ready' }) })
      .mockResolvedValueOnce({ status: 201, ok: true, json: async () => ({ sucesso: true, estado: 'concluido', empresaId: 'tenant-retomado', repetido: false }) });

    const resultado = await retomarCadastroEmpresarial(autenticado, {
      nome: 'Pessoa Retomada', nomeEmpresa: 'Empresa Retomada', segmento: 'Outros',
    });

    expect(resultado).toEqual({ sucesso: true, empresaId: 'tenant-retomado', repetido: false });
    expect(mocks.createUserWithEmailAndPassword).not.toHaveBeenCalled();
    expect(globalThis.fetch).toHaveBeenNthCalledWith(2, '/api/provisionar-empresa', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ 'Idempotency-Key': expect.stringMatching(/^[A-Za-z0-9._:-]{16,128}$/) }),
      body: JSON.stringify({ nome: 'Pessoa Retomada', nomeEmpresa: 'Empresa Retomada', segmento: 'Outros' }),
    }));
  });

  it('reconcilia vínculo já concluído antes de reenviar e não faz novo POST', async () => {
    const autenticado = criarUsuario({ uid: 'uid-ja-provisionado', emailVerified: true });
    globalThis.fetch.mockResolvedValue({ status: 200, ok: true, json: async () => ({ status: 'already_provisioned' }) });

    const resultado = await retomarCadastroEmpresarial(autenticado, {
      nome: 'Pessoa', nomeEmpresa: 'Empresa', segmento: 'Outros',
    });

    expect(resultado).toEqual({ sucesso: true, jaProvisionado: true });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('preserva payload e chave quando a resposta do provisionamento é perdida', async () => {
    const autenticado = criarUsuario({ uid: 'uid-retry-sem-storage', emailVerified: true });
    globalThis.fetch
      .mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ status: 'owner_ready' }) })
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ status: 'owner_ready' }) })
      .mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ sucesso: true, estado: 'concluido', empresaId: 'tenant-retry', repetido: true }) });

    const primeira = await retomarCadastroEmpresarial(autenticado, {
      nome: 'Nome Original', nomeEmpresa: 'Empresa Original', segmento: 'Outros',
    });
    const segunda = await retomarCadastroEmpresarial(autenticado, {
      nome: 'Nome Alterado', nomeEmpresa: 'Empresa Alterada', segmento: 'Outros',
    });

    expect(primeira).toMatchObject({ sucesso: false, erro: 'falha_rede' });
    expect(segunda).toEqual({ sucesso: true, empresaId: 'tenant-retry', repetido: true });
    const primeiraPost = globalThis.fetch.mock.calls[1][1];
    const segundaPost = globalThis.fetch.mock.calls[3][1];
    expect(segundaPost.headers['Idempotency-Key']).toBe(primeiraPost.headers['Idempotency-Key']);
    expect(segundaPost.body).toBe(primeiraPost.body);
  });

  it('não envia provisionamento enquanto a verificação de e-mail estiver pendente', async () => {
    const autenticado = criarUsuario({ uid: 'uid-email-pendente', emailVerified: false });

    const resultado = await retomarCadastroEmpresarial(autenticado, {
      nome: 'Pessoa', nomeEmpresa: 'Empresa', segmento: 'Outros',
    });

    expect(resultado).toMatchObject({ status: 403, erro: 'email_nao_verificado' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mocks.createUserWithEmailAndPassword).not.toHaveBeenCalled();
  });
});
