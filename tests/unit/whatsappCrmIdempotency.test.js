import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP') },
  Timestamp: { fromMillis: vi.fn((millis) => ({ toMillis: () => millis })) },
}));
vi.mock('../../api/_auth.js', () => ({ getAdminDb: vi.fn() }));
vi.mock('../../api/_webhookGuard.js', () => ({ validarAssinaturaMeta: vi.fn() }));

import {
  atualizarReservaWhatsApp,
  criarDocumentoCRMEvento,
  marcarEfeitosCRMConcluidos,
  reservarEventoWhatsApp,
} from '../../api/whatsapp-webhook.js';

function criarFirestoreFake() {
  const documentos = new Map();
  let falharProximaTransacao = false;
  const doc = (colecao, id) => ({ colecao, id, path: `${colecao}/${id}` });
  const db = {
    collection: (colecao) => ({ doc: (id) => doc(colecao, id) }),
    runTransaction: async (callback) => {
      if (falharProximaTransacao) {
        falharProximaTransacao = false;
        throw new Error('falha simulada da transação');
      }
      const tx = {
        get: async (ref) => ({
          exists: documentos.has(ref.path),
          data: () => documentos.get(ref.path),
        }),
        create: (ref, data) => {
          if (documentos.has(ref.path)) throw new Error('documento já existe');
          documentos.set(ref.path, data);
        },
        set: (ref, data, options) => {
          const anterior = documentos.get(ref.path) || {};
          documentos.set(ref.path, options?.merge ? { ...anterior, ...data } : data);
        },
      };
      return callback(tx);
    },
    falharProximaTransacao: () => { falharProximaTransacao = true; },
    contar: (colecao) => [...documentos.keys()].filter((path) => path.startsWith(`${colecao}/`)).length,
    ler: (ref) => documentos.get(ref.path),
  };
  return db;
}

const colecoesCRM = ['contatos', 'negocios', 'solicitacoes_compra'];
const dadosCRM = { empresaId: 'empresa-1', telefone: '5511999999999', resumo: 'Pedido semelhante' };

async function gravarRegistrosDoEvento(db, eventoId) {
  const resultados = [];
  for (const colecao of colecoesCRM) {
    resultados.push(await criarDocumentoCRMEvento(db, colecao, 'empresa-1', eventoId, dadosCRM));
  }
  return resultados;
}

beforeEach(() => vi.clearAllMocks());

describe('idempotência das gravações CRM WhatsApp', () => {
  it('cria contato, negócio e solicitação na primeira execução', async () => {
    const db = criarFirestoreFake();
    const resultados = await gravarRegistrosDoEvento(db, 'wamid.1');
    expect(resultados.every((resultado) => resultado.criado)).toBe(true);
    for (const colecao of colecoesCRM) expect(db.contar(colecao)).toBe(1);
  });

  it('repetir o mesmo evento não duplica registros CRM', async () => {
    const db = criarFirestoreFake();
    await gravarRegistrosDoEvento(db, 'wamid.1');
    const repetidos = await gravarRegistrosDoEvento(db, 'wamid.1');
    expect(repetidos.every((resultado) => !resultado.criado)).toBe(true);
    for (const colecao of colecoesCRM) expect(db.contar(colecao)).toBe(1);
  });

  it('não reexecuta efeitos quando a finalização da reserva falha', async () => {
    const db = criarFirestoreFake();
    const reserva = await reservarEventoWhatsApp(db, 'empresa-1', 'wamid.1');
    await gravarRegistrosDoEvento(db, 'wamid.1');
    expect(await marcarEfeitosCRMConcluidos(db, reserva)).toBe(true);

    db.falharProximaTransacao();
    await expect(atualizarReservaWhatsApp(db, reserva, 'concluido')).rejects.toThrow('falha simulada');
    await atualizarReservaWhatsApp(db, reserva, 'pendente');

    const repeticao = await reservarEventoWhatsApp(db, 'empresa-1', 'wamid.1');
    expect(repeticao.status).toBe('crm_concluido');
    for (const colecao of colecoesCRM) expect(db.contar(colecao)).toBe(1);
  });

  it('eventos distintos criam registros distintos mesmo com telefone e dados iguais', async () => {
    const db = criarFirestoreFake();
    await gravarRegistrosDoEvento(db, 'wamid.1');
    await gravarRegistrosDoEvento(db, 'wamid.2');
    for (const colecao of colecoesCRM) expect(db.contar(colecao)).toBe(2);
  });
});
