import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getAdminDb: vi.fn(),
  validarSecretTokenTelegram: vi.fn(),
  processarSessoesOciosas: vi.fn(),
}));

vi.mock('../../api/_auth.js', () => ({ getAdminDb: mocks.getAdminDb }));
vi.mock('../../api/_webhookGuard.js', () => ({ validarSecretTokenTelegram: mocks.validarSecretTokenTelegram }));
vi.mock('../../api/telegram-webhook.js', () => ({ processarSessoesOciosas: mocks.processarSessoesOciosas }));

import handler from '../../api/telegram-idle.js';

const SECRET = 'synthetic-telegram-idle-secret';

function criarReqRes({ method = 'POST', headers = {}, body = { empresaId: 'cliente-escolheu' } } = {}) {
  return {
    req: { method, headers, body },
    res: {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    },
  };
}

async function chamar(options) {
  const { req, res } = criarReqRes(options);
  await handler(req, res);
  return res;
}

describe('api/telegram-idle', () => {
  beforeEach(() => {
    vi.stubEnv('TELEGRAM_IDLE_SECRET', SECRET);
    vi.stubEnv('TELEGRAM_EMPRESA_ID', 'tenant-autorizado');
    vi.stubEnv('DEFAULT_EMPRESA_ID', 'tenant-fallback-nao-autorizado');
    mocks.getAdminDb.mockReset().mockReturnValue({ firestore: 'mock-db' });
    mocks.validarSecretTokenTelegram.mockReset().mockReturnValue(true);
    mocks.processarSessoesOciosas.mockReset().mockResolvedValue(2);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('recusa método inválido antes de validar segredo ou inicializar Admin', async () => {
    const res = await chamar({ method: 'GET' });
    expect(res.statusCode).toBe(405);
    expect(mocks.validarSecretTokenTelegram).not.toHaveBeenCalled();
    expect(mocks.getAdminDb).not.toHaveBeenCalled();
  });

  it('recusa segredo ausente sem inicializar Admin', async () => {
    vi.stubEnv('TELEGRAM_IDLE_SECRET', '');
    const res = await chamar({ headers: { 'x-idle-secret': SECRET } });
    expect(res.statusCode).toBe(503);
    expect(mocks.getAdminDb).not.toHaveBeenCalled();
    expect(mocks.processarSessoesOciosas).not.toHaveBeenCalled();
  });

  it('recusa segredo incorreto antes de qualquer operação Admin', async () => {
    mocks.validarSecretTokenTelegram.mockReturnValue(false);
    const res = await chamar({ headers: { 'x-idle-secret': 'wrong-secret' } });
    expect(res.statusCode).toBe(401);
    expect(mocks.getAdminDb).not.toHaveBeenCalled();
    expect(mocks.processarSessoesOciosas).not.toHaveBeenCalled();
  });

  it('em produção recusa tenant ausente e ignora DEFAULT_EMPRESA_ID', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TELEGRAM_EMPRESA_ID', '');
    const res = await chamar({ headers: { 'x-idle-secret': SECRET } });
    expect(res.statusCode).toBe(503);
    expect(mocks.getAdminDb).not.toHaveBeenCalled();
  });

  it.each(['tenant/injetado', '   ', 'x'.repeat(1501)])(
    'recusa tenant inválido configurado pelo servidor (%s)', async (empresaId) => {
      vi.stubEnv('TELEGRAM_EMPRESA_ID', empresaId);
      const res = await chamar({ headers: { 'x-idle-secret': SECRET } });
      expect(res.statusCode).toBe(503);
      expect(mocks.getAdminDb).not.toHaveBeenCalled();
    },
  );

  it('em produção processa somente o tenant configurado no servidor e ignora empresaId do request', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const res = await chamar({ headers: { 'x-idle-secret': SECRET } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true, sessoesEncerradas: 2 });
    expect(mocks.getAdminDb).toHaveBeenCalledOnce();
    expect(mocks.processarSessoesOciosas).toHaveBeenCalledWith(
      { firestore: 'mock-db' },
      'tenant-autorizado',
    );
  });

  it('responde erro genérico sem expor detalhes da exceção', async () => {
    mocks.processarSessoesOciosas.mockRejectedValue(new Error('private internal detail'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await chamar({ headers: { 'x-idle-secret': SECRET } });
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('private internal detail');
    expect(log).toHaveBeenCalledWith('Falha interna no endpoint de ociosidade do Telegram.');
  });
});
