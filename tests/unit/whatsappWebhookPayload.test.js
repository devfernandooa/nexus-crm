import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP') },
  Timestamp: { fromMillis: vi.fn((millis) => ({ toMillis: () => millis })) },
}));
vi.mock('../../api/_auth.js', () => ({ getAdminDb: vi.fn() }));

import {
  coletarMensagensWhatsApp,
  criarEventoIdWhatsApp,
  obterPayloadMeta,
} from '../../api/whatsapp-webhook.js';

describe('payloads assinados do webhook WhatsApp', () => {
  it('rejeita req.rawBody ausente mesmo quando req.body já está interpretado', async () => {
    const payloadInterpretado = { entry: [{ changes: [{ value: { messages: [{ id: 'wamid.1' }] } }] }] };
    await expect(obterPayloadMeta({ body: payloadInterpretado, headers: {} }, 'secret'))
      .resolves.toBeNull();
  });

  it('valida HMAC e interpreta o corpo lido do fluxo original', async () => {
    const secret = 'meta-secret';
    const rawBody = Buffer.from('{ "entry": [{"changes": []}] }');
    const signature = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
    const req = Readable.from([rawBody]);
    req.headers = { 'x-hub-signature-256': signature };
    await expect(obterPayloadMeta(req, secret)).resolves.toEqual({
      entry: [{ changes: [] }],
    });
  });

  it('coleta todas as mensagens em múltiplas entradas e mudanças', () => {
    const payload = {
      entry: [
        { id: 'phone-a', changes: [{ value: { messages: [{ id: 'm1' }, { id: 'm2' }] } }] },
        { id: 'phone-b', changes: [{ value: { messages: [{ id: 'm3' }] } }] },
      ],
    };
    const eventos = coletarMensagensWhatsApp(payload);
    expect(eventos.map(({ message }) => message.id)).toEqual(['m1', 'm2', 'm3']);
    expect(eventos.map(({ entryId }) => entryId)).toEqual(['phone-a', 'phone-a', 'phone-b']);
  });

  it('gera chaves de fallback determinísticas e distintas por mensagem', () => {
    const primeira = { timestamp: '1700', from: '5511999999999', type: 'text', text: { body: 'Oi' } };
    const segunda = { ...primeira, text: { body: 'Olá' } };
    expect(criarEventoIdWhatsApp('phone-a', primeira, primeira.from))
      .not.toBe(criarEventoIdWhatsApp('phone-a', segunda, segunda.from));
    expect(criarEventoIdWhatsApp('phone-a', primeira, primeira.from))
      .toBe(criarEventoIdWhatsApp('phone-a', primeira, primeira.from));
  });

  it('usa IDs independentes fornecidos pela Meta para cada mensagem', () => {
    const primeira = { id: 'wamid.1', from: '5511999999999' };
    const segunda = { id: 'wamid.2', from: '5511999999999' };
    expect(criarEventoIdWhatsApp('phone-a', primeira, primeira.from)).toBe('wamid.1');
    expect(criarEventoIdWhatsApp('phone-a', primeira, primeira.from))
      .not.toBe(criarEventoIdWhatsApp('phone-a', segunda, segunda.from));
  });
});
