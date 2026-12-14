import process from 'node:process';
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAdminDb: vi.fn(),
  validarSecretTokenTelegram: vi.fn(),
  reservarEventoTelegram: vi.fn(),
  concluirEventoTelegram: vi.fn(),
  liberarReservaEventoTelegram: vi.fn(),
  adquirirLockSessao: vi.fn(),
  liberarLockSessao: vi.fn(),
}));

vi.mock("../../api/_auth.js", () => ({ getAdminDb: mocks.getAdminDb }));
vi.mock("../../api/_webhookGuard.js", () => ({
  validarSecretTokenTelegram: mocks.validarSecretTokenTelegram,
  reservarEventoTelegram: mocks.reservarEventoTelegram,
  concluirEventoTelegram: mocks.concluirEventoTelegram,
  liberarReservaEventoTelegram: mocks.liberarReservaEventoTelegram,
  adquirirLockSessao: mocks.adquirirLockSessao,
  liberarLockSessao: mocks.liberarLockSessao,
}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: vi.fn(() => "MOCK_TIMESTAMP") },
}));
vi.mock("node:crypto", () => ({
  createHash: () => ({
    update: () => ({ digest: () => ({ slice: () => "abc123" }) }),
  }),
}));

import telegramWebhook from "../../api/telegram-webhook.js";
import { processarSessoesOciosas } from "../../api/telegram-webhook.js";

const criarReqRes = (method = "POST", headers = {}, body = {}, query = {}) => ({
  req: { method, headers, body, query },
  res: { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() },
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.validarSecretTokenTelegram.mockReturnValue(true);
  mocks.reservarEventoTelegram.mockResolvedValue({
    status: "reservado",
    token: "token-evento",
  });
  mocks.concluirEventoTelegram.mockResolvedValue(true);
  mocks.liberarReservaEventoTelegram.mockResolvedValue(true);
  mocks.adquirirLockSessao.mockResolvedValue({
    status: "adquirido",
    token: "token-sessao",
  });
  mocks.liberarLockSessao.mockResolvedValue(true);

  process.env.TELEGRAM_EMPRESA_ID = "emp-1";
  process.env.TELEGRAM_WEBHOOK_SECRET = "secret";
  process.env.TELEGRAM_BOT_TOKEN = "fake-bot-token"; // CORREÇÃO: Previne erro de token não configurado

  const mockDoc = {
    id: "mock-doc-id",
    get: vi.fn().mockResolvedValue({
      exists: true,
      data: () => ({
        statusOperacao: "processando",
        operacaoToken: "token-sessao",
        operacaoExpiraEm: { toMillis: () => Date.now() + 60000 },
        empresaId: "emp-1",
        contatoId: "contato-1",
        itensRascunho: [{ produto: "Item A", quantidade: 1, preco: 10 }],
      }),
    }),
    set: vi.fn().mockResolvedValue(),
  };

  const mockCollection = {
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    get: vi.fn().mockResolvedValue({ docs: [] }),
    doc: vi.fn().mockReturnValue(mockDoc),
    add: vi.fn().mockResolvedValue({ id: "new-doc-id" }),
  };

  const mockDb = {
    collection: vi.fn().mockReturnValue(mockCollection),
    runTransaction: vi.fn().mockImplementation(async (cb) => {
      const tx = {
        get: vi.fn().mockResolvedValue({
          exists: true,
          data: () => ({
            statusOperacao: "processando",
            operacaoToken: "token-sessao",
            operacaoExpiraEm: { toMillis: () => Date.now() + 60000 },
            empresaId: "emp-1",
            contatoId: "contato-1",
            itensRascunho: [{ produto: "Item A", quantidade: 1, preco: 10 }],
          }),
        }),
        set: vi.fn(),
        update: vi.fn(),
      };
      return cb(tx);
    }),
  };
  mocks.getAdminDb.mockReturnValue(mockDb);

  // CORREÇÃO: Mock do fetch para simular envio de mensagem bem-sucedido
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: vi.fn().mockResolvedValue({}),
    text: vi.fn().mockResolvedValue(""),
  });
});

describe("telegram-webhook", () => {
  it("deve abortar gravação se o lock for perdido durante o processamento", async () => {
    const mockDbOriginal = mocks.getAdminDb();
    mocks.getAdminDb.mockReturnValue({
      ...mockDbOriginal,
      runTransaction: vi.fn().mockImplementation(async (cb) => {
        const tx = {
          get: vi.fn().mockResolvedValue({
            exists: true,
            data: () => ({
              statusOperacao: "processando",
              operacaoToken: "token-diferente",
              operacaoExpiraEm: { toMillis: () => Date.now() + 60000 },
            }),
          }),
          set: vi.fn(),
        };
        return cb(tx);
      }),
    });

    const { req, res } = criarReqRes(
      "POST",
      { "x-telegram-bot-api-secret-token": "secret" },
      {
        update_id: 123,
        message: {
          chat: { id: 456 },
          text: "Quero finalizar",
          from: { first_name: "João" },
        },
      },
    );
    await telegramWebhook(req, res);

    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ aborted: "lock_lost" }),
    );
  });

  it("deve permitir gravação se o token do lock for válido", async () => {
    const { req, res } = criarReqRes(
      "POST",
      { "x-telegram-bot-api-secret-token": "secret" },
      {
        update_id: 123,
        message: {
          chat: { id: 456 },
          text: "Olá",
          from: { first_name: "João" },
        },
      },
    );
    await telegramWebhook(req, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true }),
    );
  });
});

describe("processarSessoesOciosas", () => {
  it("deve incrementar contador apenas se a finalização for bem-sucedida", async () => {
    const mockDb = mocks.getAdminDb();

    // CORREÇÃO: Mock robusto que suporta .where().limit().get() E .doc()
    const mockCollection = {
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      get: vi.fn().mockResolvedValue({
        docs: [
          {
            data: () => ({
              chatId: "456",
              ultimaInteracaoMs: Date.now() - 70000,
              aguardandoResposta: true,
              empresaId: "emp-1",
              contatoId: "c1",
              itensRascunho: [{ produto: "A", quantidade: 1 }],
            }),
            ref: {
              id: "doc1",
              set: vi.fn(),
              get: vi
                .fn()
                .mockResolvedValue({
                  exists: true,
                  data: () => ({
                    statusOperacao: "processando",
                    operacaoToken: "token-sessao",
                    operacaoExpiraEm: { toMillis: () => Date.now() + 60000 },
                    empresaId: "emp-1",
                    contatoId: "c1",
                    itensRascunho: [{ produto: "A", quantidade: 1 }],
                  }),
                }),
            },
          },
        ],
      }),
      doc: vi.fn().mockReturnValue({
        get: vi
          .fn()
          .mockResolvedValue({
            exists: true,
            data: () => ({
              statusOperacao: "processando",
              operacaoToken: "token-sessao",
              operacaoExpiraEm: { toMillis: () => Date.now() + 60000 },
              empresaId: "emp-1",
              contatoId: "c1",
              itensRascunho: [{ produto: "A", quantidade: 1 }],
            }),
          }),
        set: vi.fn(),
      }),
    };
    mockDb.collection.mockReturnValue(mockCollection);

    mockDb.runTransaction.mockResolvedValue({
      success: true,
      resumoProdutos: "1x Item A",
    });

    const resultado = await processarSessoesOciosas(mockDb, "emp-1");
    expect(resultado).toBe(1);
  });

  it("NÃO deve incrementar contador se o lock for perdido", async () => {
    const mockDb = mocks.getAdminDb();

    const mockCollection = {
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      get: vi.fn().mockResolvedValue({
        docs: [
          {
            data: () => ({
              chatId: "456",
              ultimaInteracaoMs: Date.now() - 70000,
              aguardandoResposta: true,
              empresaId: "emp-1",
              contatoId: "c1",
              itensRascunho: [{ produto: "A", quantidade: 1 }],
            }),
            ref: {
              id: "doc1",
              set: vi.fn(),
              get: vi
                .fn()
                .mockResolvedValue({
                  exists: true,
                  data: () => ({
                    statusOperacao: "processando",
                    operacaoToken: "token-sessao",
                    operacaoExpiraEm: { toMillis: () => Date.now() + 60000 },
                    empresaId: "emp-1",
                    contatoId: "c1",
                    itensRascunho: [{ produto: "A", quantidade: 1 }],
                  }),
                }),
            },
          },
        ],
      }),
      doc: vi.fn().mockReturnValue({
        get: vi
          .fn()
          .mockResolvedValue({
            exists: true,
            data: () => ({
              statusOperacao: "processando",
              operacaoToken: "token-sessao",
              operacaoExpiraEm: { toMillis: () => Date.now() + 60000 },
              empresaId: "emp-1",
              contatoId: "c1",
              itensRascunho: [{ produto: "A", quantidade: 1 }],
            }),
          }),
        set: vi.fn(),
      }),
    };
    mockDb.collection.mockReturnValue(mockCollection);

    mockDb.runTransaction.mockResolvedValue({
      success: false,
      reason: "LOCK_LOST",
    });

    const resultado = await processarSessoesOciosas(mockDb, "emp-1");
    expect(resultado).toBe(0);
  });
});
