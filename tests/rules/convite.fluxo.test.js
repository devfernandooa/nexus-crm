import { describe, it, expect } from 'vitest';

const ROLES_CONVITE_PERMITIDOS = new Set(['vendedor', 'leitor']);

function validarConviteParaAceite(convite, { emailAutenticado, tokenInformado, agoraMs = Date.now() }) {
    if (!convite) {
        return { valido: false, erro: 'CONVITE_INEXISTENTE' };
    }

    const emailConvite = String(convite.email || '').trim().toLowerCase();
    const emailAuth = String(emailAutenticado || '').trim().toLowerCase();
    const empresaId = String(convite.empresaId || '').trim();
    const expiraMs =
        typeof convite.expiraEm === 'number'
            ? convite.expiraEm
            : convite.expiraEm instanceof Date
                ? convite.expiraEm.getTime()
                : Number.NaN;

    if (!emailAuth || emailConvite !== emailAuth) {
        return { valido: false, erro: 'EMAIL_DIVERGENTE' };
    }
    if (convite.status !== 'pendente') {
        return { valido: false, erro: 'CONVITE_INDISPONIVEL' };
    }
    if (!empresaId) {
        return { valido: false, erro: 'EMPRESA_AUSENTE' };
    }
    if (!Number.isFinite(expiraMs) || expiraMs < agoraMs) {
        return { valido: false, erro: 'CONVITE_EXPIRADO' };
    }
    if (tokenInformado && convite.token !== tokenInformado) {
        return { valido: false, erro: 'TOKEN_INVALIDO' };
    }

    const roleNormalizado = String(convite.role || 'vendedor').trim().toLowerCase();
    const roleSeguro = ROLES_CONVITE_PERMITIDOS.has(roleNormalizado) ? roleNormalizado : 'vendedor';

    return { valido: true, empresaId, role: roleSeguro };
}

describe('Validação do fluxo de aceite de convite', () => {
    const agora = 1_700_000_000_000;

    it('aceita convite válido dentro do prazo e vincula ao tenant correto', () => {
        const res = validarConviteParaAceite(
            {
                email: 'membro@empresa.com',
                empresaId: 'empresa-123',
                role: 'vendedor',
                status: 'pendente',
                token: 'token-valido-123',
                expiraEm: agora + 60_000,
            },
            {
                emailAutenticado: 'membro@empresa.com',
                tokenInformado: 'token-valido-123',
                agoraMs: agora,
            }
        );

        expect(res).toEqual({ valido: true, empresaId: 'empresa-123', role: 'vendedor' });
    });

    it('rejeita convite expirado', () => {
        const res = validarConviteParaAceite(
            {
                email: 'membro@empresa.com',
                empresaId: 'empresa-123',
                role: 'vendedor',
                status: 'pendente',
                token: 'token-valido-123',
                expiraEm: agora - 1,
            },
            {
                emailAutenticado: 'membro@empresa.com',
                tokenInformado: 'token-valido-123',
                agoraMs: agora,
            }
        );

        expect(res).toEqual({ valido: false, erro: 'CONVITE_EXPIRADO' });
    });

    it('rejeita convite já utilizado ou cancelado', () => {
        const res = validarConviteParaAceite(
            {
                email: 'membro@empresa.com',
                empresaId: 'empresa-123',
                role: 'vendedor',
                status: 'aceito',
                token: 'token-valido-123',
                expiraEm: agora + 60_000,
            },
            {
                emailAutenticado: 'membro@empresa.com',
                tokenInformado: 'token-valido-123',
                agoraMs: agora,
            }
        );

        expect(res).toEqual({ valido: false, erro: 'CONVITE_INDISPONIVEL' });
    });

    it('rejeita token divergente', () => {
        const res = validarConviteParaAceite(
            {
                email: 'membro@empresa.com',
                empresaId: 'empresa-123',
                role: 'vendedor',
                status: 'pendente',
                token: 'token-correto',
                expiraEm: agora + 60_000,
            },
            {
                emailAutenticado: 'membro@empresa.com',
                tokenInformado: 'token-errado',
                agoraMs: agora,
            }
        );

        expect(res).toEqual({ valido: false, erro: 'TOKEN_INVALIDO' });
    });
});