import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, expect, it, vi } from 'vitest';
import pacote from '../../package.json';

vi.mock('@/firebase-config', () => ({ auth: {} }));
vi.mock('@/services/authService', () => ({ obterCadastroPendente: vi.fn() }));
vi.mock('@/services/usuarioService', () => ({ atualizarPerfilUsuario: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: {}, dadosUsuario: {} }) }));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light' }) }));
vi.mock('@/components/NotificacoesLeads', () => ({ default: () => null }));

vi.stubGlobal('__APP_VERSION__', pacote.version);
afterAll(() => vi.unstubAllGlobals());

it.each([
  ['login', () => import('@/pages/Login.jsx')],
  ['layout autenticado com menu lateral', () => import('@/components/layouts/Layout.jsx')],
])('exibe a versão do build uma única vez no %s', async (_, carregar) => {
  const { default: Tela } = await carregar();
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Tela)));
  expect(html).toContain('Versão ' + pacote.version);
  expect(html.split(pacote.version)).toHaveLength(2);
  expect(html).not.toContain('Nexus Hub v1.0');
});
