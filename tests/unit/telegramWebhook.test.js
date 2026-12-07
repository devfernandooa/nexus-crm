import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getAdminDb: vi.fn(),
    validarSecretTokenTelegram: vi.fn(),
    reservarEventoTelegram: vi.fn(),
    concluirEventoTelegram: vi.fn(),
    liberarReservaEventoTelegram: vi.fn(),
}));

vi.mock('../../api/_auth.js', () => ({
    getAdminDb: mocks.getAdminDb,
}));

vi.mock('../../api/_webhookGuard.js', () => ({
    validarSecretTokenTelegram: mocks.validarSecretTokenTelegram,
    reservarEventoTelegram: mocks.reservarEventoTelegram,
    concluirEventoTelegram: mocks.concluirEventoTelegram,
    liberarReservaEventoTelegram: mocks.liberarReservaEventoTelegram,
}));

vi.mock('firebase-admin/firestore', () => ({
    FieldValue: {
        serverTimestamp: vi.fn(() => 'MOCK_TIMESTAMP'),
    },
}));
import telegramWebhook from '../../api/telegram-webhook.js';

describe('telegram-webhook', () => {
    it('deve exportar um handler como função', () => {
        expect(telegramWebhook).toBeTypeOf('function');
    });

    it('deve rejeitar requisições que não sejam POST', async () => {
        const req = {
            method: 'PUT',
            headers: {},
            query: {},
        };

        const res = {
            status: vi.fn().mockReturnThis(),
            json: vi.fn().mockReturnThis(),
        };

        await telegramWebhook(req, res);

        expect(res.status).toHaveBeenCalledWith(405);
        expect(mocks.getAdminDb).not.toHaveBeenCalled();
    });

    it('deve rejeitar GET sem acessar o banco', async () => {
        const req = {
            method: 'GET',
            headers: {},
            query: {},
        };

        const res = {
            status: vi.fn().mockReturnThis(),
            json: vi.fn().mockReturnThis(),
        };

        await telegramWebhook(req, res);

        expect(res.status).toHaveBeenCalledWith(405);
        expect(mocks.getAdminDb).not.toHaveBeenCalled();
    });


});
