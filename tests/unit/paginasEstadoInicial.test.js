import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

const sessao = vi.hoisted(() => ({
  user: { uid: 'teste', email: 'operador@example.invalid' },
  dadosUsuario: { uid: 'teste', nome: 'Operador', empresaId: 'empresa-a', role: 'admin' },
  dadosEmpresa: { nome: 'Empresa A' },
  cadastroEmpresaCompleto: true,
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => sessao }));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light' }) }));
vi.mock('@/hooks/useEscalaFonte', () => ({ useEscalaFonte: () => ({ escalaPct: 100 }) }));
vi.mock('@/firebase-config', () => ({ auth: {}, db: {} }));
afterEach(() => vi.unstubAllGlobals());

it.each([
  ['Configuracoes', sessao.user.email],
  ['Contatos', 'Gerencie os leads'],
  ['ControleChamados', 'Controle de Chamados'],
  // Antes do primeiro snapshot, o painel exibe apenas o esqueleto de carregamento.
  ['Dashboard', 'animate-pulse'],
  ['LandingPage', 'Nexus'],
  ['Negocios', 'Kanban'],
  ['Produtos', 'Produtos e Serviços'],
  ['Tarefas', 'Lembretes'],
])('renderiza %s sem depender de efeitos ou serviços remotos', async (nome, texto) => {
  const { default: Pagina } = await import(`../../src/pages/${nome}.jsx`);
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.stubGlobal('window', { innerWidth: 390, matchMedia: () => ({ matches: true }) });
  const html = renderToStaticMarkup(createElement(MemoryRouter, {
    initialEntries: ['/?aba=conta&leadId=teste'],
  }, createElement(Pagina)));
  expect(html).toContain(texto);
});
