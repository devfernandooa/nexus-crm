import { describe, expect, it } from 'vitest';
import { resolverDestinoPosLogin, resolverEstadoSessao } from '@/utils/authSession';

const user = { uid: 'uid-test', emailVerified: true };

function resolve(overrides = {}) {
  return resolverEstadoSessao({
    user,
    profileLoaded: true,
    profile: { ativo: true, empresaId: 'empresa-a', role: 'admin' },
    empresaIdCarregada: 'empresa-a',
    empresaLoaded: true,
    empresaExists: true,
    ...overrides,
  });
}

describe('estado de sessão usado pelo AuthContext', () => {
  it('mantém a sessão em loading até perfil e autenticação terminarem', () => {
    expect(resolve({ profileLoaded: false })).toBe('loading');
  });

  it('distingue usuário não autenticado de perfil ausente', () => {
    expect(resolve({ user: null })).toBe('unauthenticated');
    expect(resolve({ profile: null })).toBe('pending_provisioning');
  });

  it('retoma o cadastro pendente após login e envia usuários comuns ao app', () => {
    expect(resolverDestinoPosLogin({ idempotencyKey: 'key-preservada' })).toBe('/cadastro?retomar=1');
    expect(resolverDestinoPosLogin(null)).toBe('/app');
  });

  it('classifica provisionamento pendente mesmo após verificar o e-mail', () => {
    expect(resolve({
      user: { ...user, emailVerified: true },
      profile: null,
      pendingSignup: true,
    })).toBe('pending_provisioning');
  });

  it('marca cadastro sem e-mail verificado como pendente quando há dados recuperáveis', () => {
    expect(resolve({
      user: { ...user, emailVerified: false },
      profile: null,
      pendingSignup: true,
    })).toBe('pending_verification');
  });

  it('não confunde erro de leitura com perfil inexistente', () => {
    expect(resolve({ profile: null, profileError: true })).toBe('error');
  });

  it.each(['admin', 'vendedor', 'leitor'])('autoriza perfil ativo com papel %s e tenant', (role) => {
    expect(resolve({ profile: { ativo: true, empresaId: 'empresa-a', role } })).toBe('authenticated');
  });

  it('aguarda a validacao do tenant e nega acesso quando a empresa nao existe', () => {
    expect(resolve({ empresaLoaded: false })).toBe('loading');
    expect(resolve({ empresaIdCarregada: 'empresa-b' })).toBe('loading');
    expect(resolve({ empresaExists: false })).toBe('invalid_profile');
  });

  it('mantem acesso bloqueado quando a leitura da empresa falha', () => {
    expect(resolve({ empresaError: true })).toBe('error');
  });

  it('nega perfil sem ativo, inativo ou sem tenant válido', () => {
    expect(resolve({ profile: { empresaId: 'empresa-a', role: 'admin' } })).toBe('inactive');
    expect(resolve({ profile: { ativo: false, empresaId: 'empresa-a', role: 'admin' } })).toBe('inactive');
    expect(resolve({ profile: { ativo: true, role: 'admin' } })).toBe('invalid_profile');
  });

  it('exige claim Root e perfil ativo, sem exigir empresaId para Root', () => {
    const rootProfile = { uid: user.uid, ativo: true, superAdmin: true, role: 'superadmin', tipoIdentidade: 'root' };
    for (const patch of [{ role: 'admin' }, { role: undefined }, { superAdmin: false },
      { uid: 'outro' }, { tipoIdentidade: 'auth' }, { empresaId: false }]) {
      expect(resolve({ profile: { ...rootProfile, ...patch }, superAdminClaim: true })).toBe('invalid_profile');
    }
    expect(resolve({ profile: rootProfile, superAdminClaim: 'true' })).toBe('invalid_profile');
    expect(resolve({ profile: rootProfile })).toBe('invalid_profile');
    expect(resolve({ profile: rootProfile, superAdminClaim: true })).toBe('authenticated');
    expect(resolve({ profile: { ...rootProfile, ativo: false }, superAdminClaim: true })).toBe('inactive');
    expect(resolve({ profile: { ...rootProfile, empresaId: 'empresa-a' }, superAdminClaim: true }))
      .toBe('invalid_profile');
    expect(resolve({
      profile: { ativo: true, superAdmin: true, empresaId: 'empresa-a', role: 'admin' },
    })).toBe('invalid_profile');
  });

  it('nega dados de perfil com UID divergente do usuário autenticado', () => {
    expect(resolve({ profile: { ativo: true, empresaId: 'empresa-a', role: 'admin', uid: 'outro-uid' } }))
      .toBe('invalid_profile');
  });
});
