import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: { currentUser: null },
  authState: {
    user: null,
    loading: false,
    onboardingStatus: 'owner_ready',
    onboardingLoading: false,
    onboardingError: false,
    refreshOnboardingStatus: vi.fn(),
  },
  cadastroPendente: null,
  params: new URLSearchParams('retomar=1'),
  navigate: vi.fn(),
}));

vi.mock('@/firebase-config', () => ({ auth: mocks.auth }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => mocks.authState }));
vi.mock('@/services/authService', () => ({
  obterCadastroPendente: vi.fn(() => mocks.cadastroPendente),
  obterEsperaReenvioVerificacao: vi.fn(() => 0),
  obterEsperaVerificacaoRetomada: vi.fn(() => 0),
  solicitarVerificacaoRetomada: vi.fn(),
  atualizarVerificacaoRetomada: vi.fn(),
  criarContaComEmpresa: vi.fn(),
  concluirProvisionamentoPublico: vi.fn(),
  reenviarEmailVerificacao: vi.fn(),
  retomarAceiteConvite: vi.fn(),
  retomarCadastroEmpresarial: vi.fn(),
}));
vi.mock('react-router-dom', () => ({
  useNavigate: () => mocks.navigate,
  useSearchParams: () => [mocks.params],
}));
vi.mock('@/components/layouts/AuthLayout', () => ({
  default: ({ children }) => React.createElement('main', null, children),
}));
vi.mock('lucide-react', () => {
  const Icon = () => null;
  return {
    Mail: Icon, Lock: Icon, Eye: Icon, EyeOff: Icon, Building: Icon, User: Icon,
    CheckCircle2: Icon, AlertCircle: Icon, Ticket: Icon,
  };
});

import Cadastro from '@/pages/Cadastro';

describe('Cadastro: retomada autenticada', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = new URLSearchParams('retomar=1');
    mocks.auth.currentUser = null;
    mocks.cadastroPendente = null;
    mocks.authState.user = {
      uid: 'uid-retomada',
      email: 'alice@example.test',
      emailVerified: true,
      displayName: 'Alice Alfa',
    };
    mocks.authState.loading = false;
    mocks.authState.onboardingStatus = 'owner_ready';
    mocks.authState.onboardingLoading = false;
    mocks.authState.onboardingError = false;
  });

  it('renderiza formulário autenticado sem senha e com e-mail somente leitura', () => {
    const html = renderToStaticMarkup(React.createElement(Cadastro));
    expect(html).toContain('Retomar cadastro empresarial');
    expect(html).toContain('E-mail da sessão');
    expect(html).toContain('readonly');
    expect(html).toContain('CONCLUIR CADASTRO');
    expect(html).not.toContain('Confirmar Senha');
    expect(html).not.toContain('CRIAR CONTA');
  });

  it('não apresenta formulário empresarial quando a identidade exige convite', () => {
    mocks.authState.onboardingStatus = 'invite_required';
    const html = renderToStaticMarkup(React.createElement(Cadastro));
    expect(html).toContain('deve entrar por um convite empresarial');
    expect(html).not.toContain('CONCLUIR CADASTRO');
  });

  it('oferece envio e confirmação à conta administrativa ainda não verificada', () => {
    mocks.authState.user.emailVerified = false;
    mocks.authState.onboardingStatus = 'email_verification_required';
    const html = renderToStaticMarkup(React.createElement(Cadastro));
    expect(html).toContain('Enviar ou reenviar e-mail de confirmação');
    expect(html).toContain('JÁ CONFIRMEI O E-MAIL');
    expect(html).not.toMatch(/CRIAR CONTA|CONCLUIR CADASTRO|Confirmar Senha/u);
  });

  it.each(['blocked', 'pending_authorization', 'already_provisioned', 'invite_required'])('omite as ações de verificação na retomada com estado %s', (estado) => {
    mocks.authState.onboardingStatus = estado;
    const html = renderToStaticMarkup(React.createElement(Cadastro));
    expect(html).not.toMatch(/Enviar ou reenviar|JÁ CONFIRMEI|CONCLUIR CADASTRO|CRIAR CONTA/u);
  });

  it('não renderiza nem submete inscrição pública durante restauração Auth', () => {
    mocks.authState.user = null;
    mocks.authState.loading = true;
    mocks.params = new URLSearchParams();
    const html = renderToStaticMarkup(React.createElement(Cadastro));
    expect(html).toContain('Carregando sessão');
    expect(html).not.toContain('CRIAR CONTA');
  });

  it('prioriza a confirmação de e-mail antes da retomada autenticada', () => {
    mocks.params = new URLSearchParams();
    mocks.cadastroPendente = {
      uid: 'uid-retomada',
      nome: 'Alice Alfa',
      nomeEmpresa: 'Alfa Homologação',
      segmento: 'Outros',
      idempotencyKey: 'synthetic-idempotency-key',
    };
    const html = renderToStaticMarkup(React.createElement(Cadastro));
    expect(html).toContain('Confirme seu e-mail');
    expect(html).not.toContain('Retomar cadastro empresarial');
    expect(html).not.toContain('CONCLUIR CADASTRO');
  });
});
