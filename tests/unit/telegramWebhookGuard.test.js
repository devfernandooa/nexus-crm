import { reservarEventoTelegram, concluirEventoTelegram, liberarReservaEventoTelegram } from '../../api/_webhookGuard.js';
import { describe, it, expect, vi, beforeEach } from 'vitest';


const mocks = vi.hoisted(() => ({
    getAdminDb: vi.fn(),
    collection: vi.fn(),
    doc: vi.fn(),
    runTransaction: vi.fn(),
    serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
    timestampFromMillis: vi.fn((millis) => ({
        toMillis: () => millis,
    })),
}));

vi.mock('../../api/_auth.js', () => ({
    getAdminDb: mocks.getAdminDb,
}));

vi.mock('firebase-admin/firestore', () => ({
    FieldValue: {
        serverTimestamp: mocks.serverTimestamp,
    },
    Timestamp: {
        fromMillis: mocks.timestampFromMillis,
    },
}));

const transacao = {
    get: vi.fn(),
    set: vi.fn(),
    update: vi.fn(),
};

beforeEach(() => {
    vi.clearAllMocks();

    mocks.getAdminDb.mockReturnValue({
        collection: mocks.collection,
        runTransaction: mocks.runTransaction,
    });

    mocks.collection.mockReturnValue({
        doc: mocks.doc,
    });

    mocks.doc.mockReturnValue({
        id: 'telegram_emp-1_update-123',
    });

    mocks.runTransaction.mockImplementation(async (callback) => {
        return callback(transacao);
    });

    transacao.get.mockResolvedValue({
        exists: false,
        data: () => undefined,
    });
});




describe('reservarEventoTelegram', () => {
    it('reserva um evento novo e gera um token exclusivo', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-05T12:00:00.000Z'));

        try {
            const resultado = await reservarEventoTelegram('123', 'emp-1');

            expect(resultado.status).toBe('reservado');
            expect(resultado.token).toEqual(expect.any(String));
            expect(resultado.token.length).toBeGreaterThan(0);

            expect(mocks.collection).toHaveBeenCalledWith('webhook_eventos');
            expect(mocks.runTransaction).toHaveBeenCalledTimes(1);
            expect(transacao.set).toHaveBeenCalledTimes(1);

            expect(mocks.timestampFromMillis).toHaveBeenCalledWith(
                Date.now() + 60_000
            );
        } finally {
            vi.useRealTimers();
        }
    });
});

it('identifica um evento já concluído como duplicado', async () => {
    transacao.get.mockResolvedValue({
        exists: true,
        data: () => ({
            status: 'concluido',
        }),
    });

    const resultado = await reservarEventoTelegram('123', 'emp-1');

    expect(resultado).toEqual({
        status: 'duplicado',
    });

    expect(transacao.set).not.toHaveBeenCalled();
});

it('considera eventos antigos sem status como duplicados', async () => {
    transacao.get.mockResolvedValue({
        exists: true,
        data: () => ({
            provedor: 'telegram',
            eventoId: '123',
            empresaId: 'emp-1',
        }),
    });

    const resultado = await reservarEventoTelegram('123', 'emp-1');

    expect(resultado).toEqual({
        status: 'duplicado',
    });

    expect(transacao.set).not.toHaveBeenCalled();
});

it('bloqueia um evento que já possui uma reserva válida', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T12:00:00.000Z'));

    try {
        transacao.get.mockResolvedValue({
            exists: true,
            data: () => ({
                status: 'processando',
                token: 'token-valido',
                expiraEm: {
                    toMillis: () => Date.now() + 30_000,
                },
            }),
        });

        const resultado = await reservarEventoTelegram('123', 'emp-1');

        expect(resultado).toEqual({
            status: 'ocupado',
        });

        expect(transacao.set).not.toHaveBeenCalled();
    } finally {
        vi.useRealTimers();
    }
});

it('recupera um evento cuja reserva já expirou', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T12:00:00.000Z'));

    try {
        transacao.get.mockResolvedValue({
            exists: true,
            data: () => ({
                status: 'processando',
                token: 'token-anterior',
                expiraEm: {
                    toMillis: () => Date.now() - 1_000,
                },
            }),
        });

        const resultado = await reservarEventoTelegram('123', 'emp-1');

        expect(resultado.status).toBe('reservado');
        expect(resultado.token).toEqual(expect.any(String));
        expect(resultado.token).not.toBe('token-anterior');
        expect(transacao.set).toHaveBeenCalledTimes(1);

        expect(mocks.timestampFromMillis).toHaveBeenCalledWith(
            Date.now() + 60_000
        );
    } finally {
        vi.useRealTimers();
    }
});


it('rejeita parâmetros vazios', async () => {
    await expect(
        reservarEventoTelegram('', 'emp-1')
    ).rejects.toMatchObject({
        statusCode: 400,
    });

    await expect(
        reservarEventoTelegram('123', '')
    ).rejects.toMatchObject({
        statusCode: 400,
    });

    expect(mocks.getAdminDb).not.toHaveBeenCalled();
});

describe('concluirEventoTelegram', () => {
    it('conclui um evento quando o token corresponde à reserva', async () => {
        transacao.get.mockResolvedValue({
            exists: true,
            data: () => ({
                status: 'processando',
                token: 'token-valido',
                expiraEm: {
                    toMillis: () => Date.now() + 30_000,
                },
            }),
        });

        const resultado = await concluirEventoTelegram(
            '123',
            'emp-1',
            'token-valido'
        );

        expect(resultado).toBe(true);

        expect(transacao.update).toHaveBeenCalledWith(
            expect.objectContaining({
                id: expect.any(String),
            }),
            expect.objectContaining({
                status: 'concluido',
            })
        );
    });

    it('impede a conclusão quando o token não corresponde à reserva', async () => {
        transacao.get.mockResolvedValue({
            exists: true,
            data: () => ({
                status: 'processando',
                token: 'token-original',
            }),
        });

        const resultado = await concluirEventoTelegram(
            '123',
            'emp-1',
            'token-diferente'
        );

        expect(resultado).toBe(false);
        expect(transacao.update).not.toHaveBeenCalled();
    });

    it('retorna false quando o evento não existe', async () => {
        transacao.get.mockResolvedValue({
            exists: false,
            data: () => undefined,
        });

        const resultado = await concluirEventoTelegram(
            '123',
            'emp-1',
            'token-valido'
        );

        expect(resultado).toBe(false);
        expect(transacao.update).not.toHaveBeenCalled();
    });

    it('impede a conclusão de uma reserva expirada', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-05T12:00:00.000Z'));

        try {
            transacao.get.mockResolvedValue({
                exists: true,
                data: () => ({
                    status: 'processando',
                    token: 'token-valido',
                    expiraEm: {
                        toMillis: () => Date.now() - 1_000,
                    },
                }),
            });

            const resultado = await concluirEventoTelegram(
                '123',
                'emp-1',
                'token-valido'
            );

            expect(resultado).toBe(false);
            expect(transacao.update).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

});



describe('liberarReservaEventoTelegram', () => {
    it('libera uma reserva quando o token corresponde', async () => {
        transacao.get.mockResolvedValue({
            exists: true,
            data: () => ({
                status: 'processando',
                token: 'token-valido',
                expiraEm: { toMillis: () => Date.now() + 30_000 },
            }),
        });

        const resultado = await liberarReservaEventoTelegram(
            '123',
            'emp-1',
            'token-valido'
        );

        expect(resultado).toBe(true);

        expect(transacao.update).toHaveBeenCalledWith(
            expect.objectContaining({
                id: expect.any(String),
            }),
            expect.objectContaining({
                status: 'pendente',
                token: null,
                expiraEm: null,
            })
        );
    });

    it('impede a liberação quando o token não corresponde', async () => {
        transacao.get.mockResolvedValue({
            exists: true,
            data: () => ({
                status: 'processando',
                token: 'token-original',
            }),
        });

        const resultado = await liberarReservaEventoTelegram(
            '123',
            'emp-1',
            'token-diferente'
        );

        expect(resultado).toBe(false);
        expect(transacao.update).not.toHaveBeenCalled();
    });

    it('retorna false quando o evento não existe', async () => {
        transacao.get.mockResolvedValue({
            exists: false,
            data: () => undefined,
        });

        const resultado = await liberarReservaEventoTelegram(
            '123',
            'emp-1',
            'token-valido'
        );

        expect(resultado).toBe(false);
        expect(transacao.update).not.toHaveBeenCalled();
    });
});


it('impede a liberação de uma reserva expirada', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T12:00:00.000Z'));

    try {
        transacao.get.mockResolvedValue({
            exists: true,
            data: () => ({
                status: 'processando',
                token: 'token-valido',
                expiraEm: {
                    toMillis: () => Date.now() - 1_000,
                },
            }),
        });

        const resultado = await liberarReservaEventoTelegram(
            '123',
            'emp-1',
            'token-valido'
        );

        expect(resultado).toBe(false);
        expect(transacao.update).not.toHaveBeenCalled();
    } finally {
        vi.useRealTimers();
    }
});

import telegramWebhook from '../../api/telegram-webhook.js';

describe('telegram-webhook', () => {
    it('deve exportar um handler como função', () => {
        expect(telegramWebhook).toBeTypeOf('function');
    });
});
