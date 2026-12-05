import { describe, it, expect } from 'vitest';
import {
  resolverEmpresaId,
  exigirContextoTenant,
  verificarPertencimentoTenant,
  resultadoServico,
} from '@/services/serviceContext';

describe('serviceContext', () => {
  it('resolve empresaId explícito ou do ator com trim', () => {
    expect(resolverEmpresaId('  emp-1  ', { empresaId: 'emp-2' })).toBe('emp-1');
    expect(resolverEmpresaId('', { empresaId: '  emp-2  ' })).toBe('emp-2');
    expect(resolverEmpresaId('', null)).toBe('');
  });

  it('exige empresaId resolvido e ator autenticado válido', () => {
    expect(() => exigirContextoTenant('', null)).toThrow();
    expect(() => exigirContextoTenant('emp-1', null)).toThrow();
    expect(() => exigirContextoTenant('emp-1', {})).toThrow();

    expect(
      exigirContextoTenant('', { uid: 'u1', empresaId: 'emp-1', role: 'admin' })
    ).toBe('emp-1');
  });

  it('bloqueia operação fora do tenant do usuário comum, mas permite superAdmin', () => {
    expect(() =>
      exigirContextoTenant('emp-2', { uid: 'u1', empresaId: 'emp-1', role: 'admin' })
    ).toThrow(/fora da empresa/i);

    expect(
      exigirContextoTenant('emp-2', {
        uid: 'sa1',
        empresaId: 'emp-1',
        superAdmin: true,
      })
    ).toBe('emp-2');
  });

  it('valida pertencimento de documento ao tenant', () => {
    expect(() => verificarPertencimentoTenant({ empresaId: 'emp-2' }, 'emp-1')).toThrow();
    expect(() => verificarPertencimentoTenant({}, 'emp-1')).toThrow();
    expect(() =>
      verificarPertencimentoTenant({}, 'emp-1', { permitirSemEmpresaId: true })
    ).not.toThrow();
    expect(() => verificarPertencimentoTenant({ empresaId: 'emp-1' }, 'emp-1')).not.toThrow();
  });

  it('padroniza objeto de retorno com resultadoServico', () => {
    expect(resultadoServico(true, { ok: 1 }, null)).toEqual({
      sucesso: true,
      dados: { ok: 1 },
      erro: null,
    });
  });
});