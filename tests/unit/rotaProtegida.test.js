import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolverEstadoSessao } from '@/utils/authSession';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), pathname: '/app' }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: mocks.auth }));
vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: mocks.pathname }),
  Navigate: ({ to }) => React.createElement('div', { 'data-navigation': to }),
}));

import RotaProtegida from '@/components/RotaProtegida';

function renderRoute(authState) {
  mocks.auth.mockReturnValue(authState);
  return renderToStaticMarkup(React.createElement(
    RotaProtegida,
    null,
    React.createElement('main', null, 'CONTEUDO_PRIVADO')
  ));
}

const authorizedState = {
  user: { uid: 'uid-test' },
  dadosUsuario: { empresaId: 'empresa-a', role: 'admin', ativo: true },
  loading: false,
  authStatus: 'authenticated',
  pendingSignup: false,
    onboardingStatus: null,
    onboardingLoading: false,
    onboardingError: false,
    refreshOnboardingStatus: vi.fn(),
  retryProfile: vi.fn(),
  handleLogout: vi.fn(),
};

describe('RotaProtegida', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pathname = '/app';
  });

  function sessao(profile, superAdminClaim) {
    const authStatus = resolverEstadoSessao({
      user: authorizedState.user, profile, profileLoaded: true, superAdminClaim,
      empresaIdCarregada: 'empresa-a', empresaLoaded: true, empresaExists: true,
    });
    return { ...authorizedState, dadosUsuario: profile, authStatus,
      isSuperAdmin: authStatus === 'authenticated' && superAdminClaim === true };
  }

  const root = { uid: 'uid-test', role: 'superadmin', tipoIdentidade: 'root', ativo: true, superAdmin: true };

  it.each(['/app', '/app/', '/app/contatos', '/app/equipe', '/app/configuracoes', '/app/auditoria'])(
    'não monta o layout nem inicia consultas empresariais para ROOT em %s', (path) => {
      mocks.pathname = path;
      mocks.auth.mockReturnValue(sessao(root, true));
      const layout = vi.fn(() => 'Minha Empresa');
      const html = renderToStaticMarkup(React.createElement(RotaProtegida, null, React.createElement(layout)));
      expect(layout).not.toHaveBeenCalled();
      expect(html).not.toMatch(/Minha Empresa|Carregando|animate-pulse/);
      if (path === '/app' || path === '/app/') {
        expect(html).toContain('Administração global');
        expect(html).toContain('Sair');
      } else expect(html).toContain('data-navigation="/app"');
    });

  it.each([[root, false], [{ ...root, ativo: false }, true], [{ ...root, role: 'admin' }, true],
    [{ ativo: true, role: 'vendedor' }, false]])('bloqueia sessão sem acesso válido %j', (profile, claim) => {
    expect(renderRoute(sessao(profile, claim))).not.toMatch(/Administração global|CONTEUDO_PRIVADO/);
  });

  it.each(['admin', 'vendedor', 'leitor'])('preserva o painel empresarial para %s', (role) => {
    expect(renderRoute(sessao({ ...authorizedState.dadosUsuario, role }, false))).toContain('CONTEUDO_PRIVADO');
  });

  it('remonta a árvore empresarial ao trocar de empresa ou usuário', () => {
    const key = (uid, empresaId) => {
      mocks.auth.mockReturnValue({ ...authorizedState, user: { uid }, dadosUsuario: { empresaId } });
      return RotaProtegida({ children: 'painel' }).key;
    };
    expect(new Set([key('a', '1'), key('a', '2'), key('b', '2')]).size).toBe(3);
  });

  it('não renderiza conteúdo protegido enquanto o estado inicial carrega', () => {
    const markup = renderRoute({ ...authorizedState, loading: true, authStatus: 'loading' });
    expect(markup).toContain('Carregando sessão');
    expect(markup).not.toContain('CONTEUDO_PRIVADO');
  });

  it('redireciona usuário não autenticado para a página pública', () => {
    const markup = renderRoute({ ...authorizedState, user: null, authStatus: 'unauthenticated' });
    expect(markup).toContain('data-navigation="/"');
    expect(markup).not.toContain('CONTEUDO_PRIVADO');
  });

  it('envia cadastro recuperável para retomada, sem criar perfil na rota', () => {
    const markup = renderRoute({ ...authorizedState, authStatus: 'pending_provisioning', pendingSignup: true });
    expect(markup).toContain('data-navigation="/cadastro?retomar=1"');
    expect(markup).not.toContain('CONTEUDO_PRIVADO');
  });

  it('mantém bloqueado o cadastro pendente sem dados locais recuperáveis', () => {
    const markup = renderRoute({ ...authorizedState, authStatus: 'pending_provisioning', pendingSignup: false, onboardingError: true });
    expect(markup).toContain('Não foi possível validar o estado do cadastro');
    expect(markup).not.toContain('CONTEUDO_PRIVADO');
  });

  it('oferece retomada autenticada quando o backend retorna owner_ready', () => {
    const markup = renderRoute({ ...authorizedState, authStatus: 'pending_provisioning', onboardingStatus: 'owner_ready' });
    expect(markup).toContain('data-navigation="/cadastro?retomar=1"');
  });

  it('não transforma falha de elegibilidade em autorização', () => {
    const markup = renderRoute({ ...authorizedState, authStatus: 'pending_provisioning', onboardingError: true });
    expect(markup).toContain('Não foi possível validar o estado do cadastro');
    expect(markup).not.toContain('data-navigation="/cadastro?retomar=1"');
  });

  it('bloqueia identidade invite_only na rota empresarial', () => {
    const markup = renderRoute({ ...authorizedState, authStatus: 'pending_provisioning', onboardingStatus: 'invite_required' });
    expect(markup).toContain('deve acessar a empresa por um convite válido');
    expect(markup).not.toContain('CONTEUDO_PRIVADO');
  });

  it.each(['pending_authorization', 'already_provisioned', 'blocked', 'review_required'])('mantém estado %s sem montar a aplicação', (status) => {
    const markup = renderRoute({ ...authorizedState, authStatus: 'pending_provisioning', onboardingStatus: status });
    expect(markup).not.toContain('CONTEUDO_PRIVADO');
    expect(markup).not.toContain('CONTEUDO_PRIVADO');
  });

  it('oferece nova tentativa quando a leitura do perfil falha', () => {
    const markup = renderRoute({ ...authorizedState, authStatus: 'error' });
    expect(markup).toContain('Tentar novamente');
    expect(markup).not.toContain('CONTEUDO_PRIVADO');
  });

  it('direciona perfis inativos para a tela de bloqueio', () => {
    const markup = renderRoute({ ...authorizedState, authStatus: 'inactive' });
    expect(markup).toContain('data-navigation="/conta-bloqueada"');
    expect(markup).not.toContain('CONTEUDO_PRIVADO');
  });

  it('nega perfil inconsistente sem redirecionamento para uma rota protegida', () => {
    const markup = renderRoute({ ...authorizedState, authStatus: 'invalid_profile' });
    expect(markup).toContain('perfil desta conta está incompleto ou inconsistente');
    expect(markup).not.toContain('CONTEUDO_PRIVADO');
  });

  it('renderiza o conteúdo somente após validação de perfil ativo', () => {
    expect(renderRoute(authorizedState)).toContain('CONTEUDO_PRIVADO');
  });
});
