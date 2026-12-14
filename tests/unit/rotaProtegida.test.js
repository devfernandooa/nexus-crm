import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: mocks.auth }));
vi.mock('react-router-dom', () => ({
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
  loading: false,
  authStatus: 'authenticated',
  pendingSignup: false,
  retryProfile: vi.fn(),
  handleLogout: vi.fn(),
};

describe('RotaProtegida', () => {
  beforeEach(() => vi.clearAllMocks());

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
    const markup = renderRoute({ ...authorizedState, authStatus: 'pending_provisioning', pendingSignup: false });
    expect(markup).toContain('dados necessários para retomá-lo não estão disponíveis');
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
