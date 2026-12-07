import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubEnv('WHATSAPP_TOKEN', 'token-test');
vi.stubEnv('PHONE_NUMBER_ID', 'phone-id-test');
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP') },
  Timestamp: { fromMillis: vi.fn((millis) => ({ toMillis: () => millis })) },
}));
vi.mock('../../api/_auth.js', () => ({ getAdminDb: vi.fn() }));
vi.mock('../../api/_webhookGuard.js', () => ({ validarAssinaturaMeta: vi.fn() }));

const {
  atualizarReservaWhatsApp,
  criarDocumentoCRMEvento,
  entregarRespostaWhatsApp,
  marcarEfeitosCRMConcluidos,
  reservarEventoWhatsApp,
} = await import('../../api/whatsapp-webhook.js');

function criarFirestoreFake() {
  const documentos = new Map();
  let transacaoAtual = 0;
  let falharNaTransacao = 0;
  const criarRef = (colecao, id) => ({ colecao, id, path: `${colecao}/${id}` });
  return {
    collection: (colecao) => ({ doc: (id) => criarRef(colecao, id) }),
    runTransaction: async (callback) => {
      transacaoAtual += 1;
      if (transacaoAtual === falharNaTransacao) throw new Error('falha simulada ao gravar estado');
      const tx = {
        get: async (ref) => ({ exists: documentos.has(ref.path), data: () => documentos.get(ref.path) }),
        set: (ref, dados, options) => {
          const anterior = documentos.get(ref.path) || {};
          documentos.set(ref.path, options?.merge ? { ...anterior, ...dados } : dados);
        },
        create: (ref, dados) => {
          if (documentos.has(ref.path)) throw new Error('documento existente');
          documentos.set(ref.path, dados);
        },
      };
      return callback(tx);
    },
    falharNaTransacao: (numero) => { falharNaTransacao = transacaoAtual + numero; },
    contar: (colecao) => [...documentos.keys()].filter((key) => key.startsWith(`${colecao}/`)).length,
    dados: (ref) => documentos.get(ref.path),
  };
}

async function prepararEvento(db, eventoId = 'wamid-reply-1') {
  const reserva = await reservarEventoWhatsApp(db, 'empresa-1', eventoId);
  await marcarEfeitosCRMConcluidos(db, reserva, { para: '5511999999999', texto: 'Recebi seu pedido.' });
  await atualizarReservaWhatsApp(db, reserva, 'concluido');
  return reserva.ref;
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});
afterAll(() => vi.unstubAllEnvs());

describe('entrega de respostas do webhook WhatsApp', () => {
  it('registra envio bem-sucedido e o ID da mensagem Meta', async () => {
    const db = criarFirestoreFake();
    const ref = await prepararEvento(db);
    fetch.mockResolvedValue({ ok: true, json: async () => ({ messages: [{ id: 'wamid-out-1' }] }) });

    await expect(entregarRespostaWhatsApp(db, ref)).resolves.toEqual({ status: 'enviada' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(db.dados(ref).respostaWhatsApp).toMatchObject({ status: 'enviada', messageId: 'wamid-out-1' });
  });

  it('registra falha da Graph API como reenvio pendente', async () => {
    const db = criarFirestoreFake();
    const ref = await prepararEvento(db);
    fetch.mockResolvedValue({ ok: false, status: 503, text: async () => 'temporarily unavailable' });

    await expect(entregarRespostaWhatsApp(db, ref)).resolves.toEqual({ status: 'falhou' });
    expect(db.dados(ref).respostaWhatsApp).toMatchObject({ status: 'falhou', tentativas: 1 });
  });

  it('repete apenas a resposta após falha da Graph API, sem recriar CRM', async () => {
    const db = criarFirestoreFake();
    const reserva = await reservarEventoWhatsApp(db, 'empresa-1', 'wamid-reply-1');
    await criarDocumentoCRMEvento(db, 'contatos', 'empresa-1', 'wamid-reply-1', { telefone: '5511999999999' });
    await marcarEfeitosCRMConcluidos(db, reserva, { para: '5511999999999', texto: 'Recebi seu pedido.' });
    await atualizarReservaWhatsApp(db, reserva, 'concluido');
    fetch.mockResolvedValueOnce({ ok: false, status: 503, text: async () => 'temporary' })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [{ id: 'wamid-out-2' }] }) });

    await entregarRespostaWhatsApp(db, reserva.ref);
    const repeticao = await reservarEventoWhatsApp(db, 'empresa-1', 'wamid-reply-1');
    expect(repeticao.status).toBe('crm_concluido');
    await entregarRespostaWhatsApp(db, repeticao.ref);

    expect(db.contar('contatos')).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(db.dados(reserva.ref).respostaWhatsApp.status).toBe('enviada');
  });

  it('não envia novamente se a Meta confirmou, mas falhou a gravação do estado enviado', async () => {
    const db = criarFirestoreFake();
    const ref = await prepararEvento(db);
    fetch.mockResolvedValue({ ok: true, json: async () => ({ messages: [{ id: 'wamid-out-3' }] }) });
    db.falharNaTransacao(2);

    await expect(entregarRespostaWhatsApp(db, ref)).resolves.toEqual({ status: 'indeterminada' });
    await expect(entregarRespostaWhatsApp(db, ref)).resolves.toEqual({ status: 'indeterminada' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(db.dados(ref).respostaWhatsApp.status).toBe('enviando');
  });

  it('evento com CRM concluído retoma a entrega sem executar novamente o CRM', async () => {
    const db = criarFirestoreFake();
    const reserva = await reservarEventoWhatsApp(db, 'empresa-1', 'wamid-reply-1');
    await criarDocumentoCRMEvento(db, 'negocios', 'empresa-1', 'wamid-reply-1', { titulo: 'Pedido' });
    await marcarEfeitosCRMConcluidos(db, reserva, { para: '5511999999999', texto: 'Resposta pronta.' });
    await atualizarReservaWhatsApp(db, reserva, 'concluido');
    fetch.mockResolvedValue({ ok: true, json: async () => ({ messages: [{ id: 'wamid-out-4' }] }) });

    const repeticao = await reservarEventoWhatsApp(db, 'empresa-1', 'wamid-reply-1');
    expect(repeticao.status).toBe('crm_concluido');
    await entregarRespostaWhatsApp(db, repeticao.ref);

    expect(db.contar('negocios')).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
