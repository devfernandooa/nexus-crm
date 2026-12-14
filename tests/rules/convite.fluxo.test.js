import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';

const ROLES_CONVITE_PERMITIDOS = new Set(['vendedor', 'leitor']);
const hashToken = (token) => createHash('sha256').update(token, 'utf8').digest('hex');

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
    if (!Number.isFinite(expiraMs) || expiraMs <= agoraMs) {
        return { valido: false, erro: 'CONVITE_EXPIRADO' };
    }
    if (!tokenInformado || Object.prototype.hasOwnProperty.call(convite, 'token')) {
        return { valido: false, erro: 'TOKEN_INVALIDO' };
    }
    if (typeof convite.tokenHash !== 'string' || hashToken(tokenInformado) !== convite.tokenHash) {
        return { valido: false, erro: 'TOKEN_INVALIDO' };
    }

    const roleSeguro = String(convite.role || '').trim().toLowerCase();
    if (!ROLES_CONVITE_PERMITIDOS.has(roleSeguro)) {
        return { valido: false, erro: 'ROLE_CONVITE_INVALIDA' };
    }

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
                tokenHash: hashToken('token-valido-123'),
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
                tokenHash: hashToken('token-valido-123'),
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
                tokenHash: hashToken('token-valido-123'),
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
                tokenHash: hashToken('token-correto'),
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

  it('rejeita convite sem token secreto mesmo com e-mail verificado', () => {
    const res = validarConviteParaAceite(
      {
        email: 'membro@empresa.com',
        empresaId: 'empresa-123',
        role: 'vendedor',
        status: 'pendente',
        tokenHash: hashToken('token-corretamente-gerado'),
        expiraEm: agora + 60_000,
      },
      { emailAutenticado: 'membro@empresa.com', tokenInformado: '', agoraMs: agora }
    );
    expect(res).toEqual({ valido: false, erro: 'TOKEN_INVALIDO' });
  });

  it('rejeita papéis que não pertencem à política de criação de convites', () => {
    const res = validarConviteParaAceite(
      {
        email: 'membro@empresa.com',
        empresaId: 'empresa-123',
        role: 'superAdmin',
        status: 'pendente',
        tokenHash: hashToken('token-valido-123'),
        expiraEm: agora + 60_000,
      },
      { emailAutenticado: 'membro@empresa.com', tokenInformado: 'token-valido-123', agoraMs: agora }
    );
    expect(res).toEqual({ valido: false, erro: 'ROLE_CONVITE_INVALIDA' });
  });
});
