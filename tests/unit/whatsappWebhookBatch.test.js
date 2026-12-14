import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ db: null }));
vi.stubEnv('WHATSAPP_APP_SECRET', 'batch-test-secret');
vi.stubEnv('WHATSAPP_EMPRESA_ID', 'empresa-batch-test');
vi.stubEnv('WHATSAPP_TOKEN', 'wa-test-token');
vi.stubEnv('PHONE_NUMBER_ID', 'wa-phone-test');
vi.mock('../../api/_auth.js', () => ({ getAdminDb: () => mocks.db }));
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: vi.fn(() => ({ serverTimestamp: true })) },
  Timestamp: {
    now: vi.fn(() => new Date('2026-12-07T12:00:00.000Z')),
    fromMillis: vi.fn((millis) => ({ toMillis: () => millis })),
  },
}));

const { default: handler } = await import('../../api/whatsapp-webhook.js');

function deepMerge(anterior, novo) {
  const resultado = { ...anterior };
  for (const [chave, valor] of Object.entries(novo)) {
    resultado[chave] = valor && typeof valor === 'object' && !Array.isArray(valor)
      ? deepMerge(resultado[chave] || {}, valor)
      : valor;
  }
  return resultado;
}

function criarFirestoreFake({ falharCriacaoContatoEvento } = {}) {
  const documentos = new Map();
  const leiturasReserva = new Map();
  let sequencia = 0;
  const ref = (colecao, id) => ({
    colecao,
    id,
    path: `${colecao}/${id}`,
    get: async () => snapshot(ref(colecao, id)),
    set: async (dados, opcoes) => {
      const existente = documentos.get(`${colecao}/${id}`) || {};
      documentos.set(`${colecao}/${id}`, opcoes?.merge ? deepMerge(existente, dados) : dados);
    },
    update: async (dados) => {
      const chave = `${colecao}/${id}`;
      if (!documentos.has(chave)) throw new Error('Documento ausente para update');
      documentos.set(chave, deepMerge(documentos.get(chave), dados));
    },
  });
  const snapshot = (documentRef) => {
    const dados = documentos.get(documentRef.path);
    return {
      id: documentRef.id,
      ref: documentRef,
      exists: Boolean(dados),
      data: () => dados,
    };
  };
  const query = (colecao, filtros = []) => ({
    where: (campo, operador, valor) => query(colecao, [...filtros, [campo, operador, valor]]),
    limit: () => query(colecao, filtros),
    get: async () => {
      const docs = [...documentos.entries()]
        .filter(([chave, dados]) => chave.startsWith(`${colecao}/`) &&
          filtros.every(([campo, operador, valor]) => operador !== '==' || dados[campo] === valor))
        .map(([chave]) => snapshot(ref(colecao, chave.slice(colecao.length + 1))));
      return { docs, empty: docs.length === 0, size: docs.length };
    },
  });

  const db = {
    collection: (colecao) => ({
      doc: (id) => ref(colecao, id || `auto-${++sequencia}`),
      where: (campo, operador, valor) => query(colecao, [[campo, operador, valor]]),
      limit: () => query(colecao),
      get: () => query(colecao).get(),
      add: async (dados) => {
        const docRef = ref(colecao, `auto-${++sequencia}`);
        documentos.set(docRef.path, dados);
        return docRef;
      },
    }),
    runTransaction: async (callback) => callback({
      get: async (documentRef) => {
        if (documentRef.colecao === 'webhook_eventos') {
          leiturasReserva.set(documentRef.id, (leiturasReserva.get(documentRef.id) || 0) + 1);
        }
        return snapshot(documentRef);
      },
      set: (documentRef, dados, opcoes) => {
        const existente = documentos.get(documentRef.path) || {};
        documentos.set(documentRef.path, opcoes?.merge ? deepMerge(existente, dados) : dados);
      },
      create: (documentRef, dados) => {
        if (falharCriacaoContatoEvento && documentRef.path === falharCriacaoContatoEvento) {
          throw new Error('Falha simulada ao criar contato CRM');
        }
        if (documentos.has(documentRef.path)) throw new Error('Documento já existe');
        documentos.set(documentRef.path, dados);
      },
      update: (documentRef, dados) => {
        documentos.set(documentRef.path, deepMerge(documentos.get(documentRef.path) || {}, dados));
      },
    }),
    documentos,
    leiturasReserva,
  };
  return db;
}

function criarPayload(mensagens) {
  const porEntrada = new Map();
  for (const { entryId, message } of mensagens) {
    if (!porEntrada.has(entryId)) porEntrada.set(entryId, []);
    porEntrada.get(entryId).push(message);
  }
  return {
    object: 'whatsapp_business_account',
    entry: [...porEntrada.entries()].map(([entryId, mensagensDaEntrada]) => ({
      id: entryId,
      changes: mensagensDaEntrada.map((message) => ({
        field: 'messages',
        value: {
          messaging_product: 'whatsapp',
          contacts: [{ wa_id: message.from, profile: { name: `Cliente ${message.from}` } }],
          messages: [message],
        },
      })),
    })),
  };
}

function criarReq(payload) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  const assinatura = crypto.createHmac('sha256', 'batch-test-secret').update(rawBody).digest('hex');
  return {
    method: 'POST',
    rawBody,
    headers: { 'x-hub-signature-256': `sha256=${assinatura}` },
  };
}

function criarRes() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
  };
}

function eventDocId(eventoId) {
  const hash = crypto.createHash('sha256').update(`empresa-batch-test:${eventoId}`).digest('hex');
  return `whatsapp_${hash}`;
}

beforeEach(() => {
  mocks.db = null;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ messages: [{ id: 'wamid-outbound-test' }] }),
  }));
});
afterAll(() => vi.unstubAllEnvs());

describe('orquestração em lote do handler WhatsApp', () => {
  it('reserva e processa cada mensagem; duplicata não bloqueia as seguintes e falha não interrompe o lote', async () => {
    const eventoComFalha = 'wamid-falha';
    const falharCriacaoContatoEvento = `contatos/wa_${crypto.createHash('sha256')
      .update(`contatos:empresa-batch-test:${eventoComFalha}`).digest('hex')}`;
    const db = criarFirestoreFake({ falharCriacaoContatoEvento });
    mocks.db = db;

    const mensagens = [
      { entryId: 'phone-a', message: { id: 'wamid-1', from: '5511999000001', timestamp: '1701', text: { body: 'Quero orçamento do produto A' } } },
      { entryId: 'phone-a', message: { id: 'wamid-1', from: '5511999000001', timestamp: '1701', text: { body: 'Quero orçamento do produto A' } } },
      { entryId: 'phone-a', message: { id: eventoComFalha, from: '5511999000002', timestamp: '1702', text: { body: 'Quero orçamento do produto B' } } },
      { entryId: 'phone-b', message: { id: 'wamid-3', from: '5511999000003', timestamp: '1703', text: { body: 'Quero orçamento do produto C' } } },
    ];
    const res = criarRes();
    await handler(criarReq(criarPayload(mensagens)), res);

    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({ status: 'retry', processed: 2, duplicated: 1, ignored: 0 });
    expect(res.body.results.map((resultado) => resultado.status)).toEqual([
      'processado', 'duplicado', 'erro', 'processado',
    ]);
    expect(db.leiturasReserva.get(eventDocId('wamid-1'))).toBe(7);
    expect(db.leiturasReserva.get(eventDocId(eventoComFalha))).toBe(2);
    expect(db.leiturasReserva.get(eventDocId('wamid-3'))).toBe(5);
    expect([...db.documentos.keys()].filter((key) => key.startsWith('contatos/'))).toHaveLength(2);
    expect([...db.documentos.keys()].filter((key) => key.startsWith('negocios/'))).toHaveLength(2);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('retorna contadores corretos quando todas as mensagens do lote processam', async () => {
    const db = criarFirestoreFake();
    mocks.db = db;
    const mensagens = [
      { entryId: 'phone-a', message: { id: 'wamid-a', from: '5511888000001', timestamp: '1801', text: { body: 'Quero comprar produto A' } } },
      { entryId: 'phone-b', message: { id: 'wamid-b', from: '5511888000002', timestamp: '1802', text: { body: 'Quero comprar produto B' } } },
    ];
    const res = criarRes();
    await handler(criarReq(criarPayload(mensagens)), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ status: 'processed', processed: 2, duplicated: 0, ignored: 0 });
    expect(res.body.results.map((resultado) => resultado.status)).toEqual(['processado', 'processado']);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(db.leiturasReserva.get(eventDocId('wamid-a'))).toBe(5);
    expect(db.leiturasReserva.get(eventDocId('wamid-b'))).toBe(5);
  });
});
