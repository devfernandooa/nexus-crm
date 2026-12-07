import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
  fromMillis: vi.fn((millis) => ({ toMillis: () => millis })),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: mocks.serverTimestamp },
  Timestamp: { fromMillis: mocks.fromMillis },
}));
vi.mock('../../api/_auth.js', () => ({ getAdminDb: vi.fn() }));
vi.mock('../../api/_webhookGuard.js', () => ({ validarAssinaturaMeta: vi.fn() }));

import { adquirirLockWhatsApp, reservarEventoWhatsApp } from '../../api/whatsapp-webhook.js';

const tx = { get: vi.fn(), set: vi.fn() };
const ref = { id: 'event-or-session' };
const db = {
  collection: vi.fn(() => ({ doc: vi.fn(() => ref) })),
  runTransaction: vi.fn(async (callback) => callback(tx)),
};

beforeEach(() => {
  vi.clearAllMocks();
  tx.get.mockResolvedValue({ exists: false, data: () => undefined });
});

describe('idempotência e lock do webhook WhatsApp', () => {
  it('reserva evento novo com estado processando e token', async () => {
    const resultado = await reservarEventoWhatsApp(db, 'empresa-1', 'wamid.1');
    expect(resultado.status).toBe('reservado');
    expect(resultado.token).toEqual(expect.any(String));
    expect(tx.set).toHaveBeenCalledWith(ref, expect.objectContaining({
      provedor: 'whatsapp', eventoId: 'wamid.1', empresaId: 'empresa-1', status: 'processando',
    }), { merge: true });
  });

  it('não reserva novamente evento concluído', async () => {
    tx.get.mockResolvedValue({ exists: true, data: () => ({ status: 'concluido' }) });
    await expect(reservarEventoWhatsApp(db, 'empresa-1', 'wamid.1')).resolves.toEqual({
      status: 'duplicado',
    });
    expect(tx.set).not.toHaveBeenCalled();
  });

  it('serializa processamento da mesma sessão enquanto o lock está válido', async () => {
    tx.get.mockResolvedValue({
      exists: true,
      data: () => ({ lockToken: 'em-uso', lockExpiraEm: { toMillis: () => Date.now() + 30_000 } }),
    });
    await expect(adquirirLockWhatsApp(db, 'empresa-1', '5511999999999')).resolves.toBeNull();
    expect(tx.set).not.toHaveBeenCalled();
  });
});
