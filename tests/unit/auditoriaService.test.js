import { describe, it, expect, vi, beforeEach } from 'vitest';

const addDocMock = vi.fn();
const collectionMock = vi.fn(() => 'colecao-audit-logs');
const serverTimestampMock = vi.fn(() => 'SERVER_TIMESTAMP');

vi.mock('@/firebase-config', () => ({
  db: {},
}));

vi.mock('firebase/firestore', () => ({
  collection: (...args) => collectionMock(...args),
  addDoc: (...args) => addDocMock(...args),
  query: vi.fn(),
  where: vi.fn(),
  limit: vi.fn(),
  onSnapshot: vi.fn(),
  serverTimestamp: () => serverTimestampMock(),
}));

import { extrairDiferencas, registrarAuditoria } from '@/services/auditoriaService';

describe('auditoriaService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    addDocMock.mockResolvedValue({ id: 'log-123' });
  });

  describe('extrairDiferencas', () => {
    it('retorna apenas campos alterados e ignora timestamps voláteis', () => {
      const antes = {
        nome: 'Lead Inicial',
        status: 'Novo',
        atualizadoEm: '2026-12-01T10:00:00.000Z',
      };
      const depois = {
        nome: 'Lead Inicial',
        status: 'Em Atendimento',
        atualizadoEm: '2026-12-04T15:00:00.000Z',
      };

      const diff = extrairDiferencas(antes, depois);
      expect(diff.camposAlterados).toEqual(['status']);
      expect(diff.antesFiltrado).toEqual({ status: 'Novo' });
      expect(diff.depoisFiltrado).toEqual({ status: 'Em Atendimento' });
    });

    it('detecta alterações em campos como apiKey e token no diff', () => {
      const diff = extrairDiferencas(
        { nome: 'Integração', apiKey: 'segredo-antigo', token: 'tok-1' },
        { nome: 'Integração', apiKey: 'segredo-novo', token: 'tok-2' }
      );

      expect(diff.camposAlterados).toEqual(['apiKey', 'token']);
      expect(diff.antesFiltrado).toEqual({
        apiKey: 'segredo-antigo',
        token: 'tok-1',
      });
      expect(diff.depoisFiltrado).toEqual({
        apiKey: 'segredo-novo',
        token: 'tok-2',
      });
    });
  });

  describe('registrarAuditoria', () => {
    it('grava log com antes, depois e metadados no audit_logs', async () => {
      const res = await registrarAuditoria({
        empresaId: 'emp-1',
        modulo: 'integracoes',
        acao: 'atualizar',
        entidadeId: 'int-1',
        entidadeNome: 'WhatsApp Cloud',
        usuario: {
          uid: 'u-admin',
          nome: 'Fernando',
          email: 'fernando@empresa.com',
          empresaId: 'emp-1',
          role: 'admin',
        },
        antes: {
          nome: 'WhatsApp Cloud',
          status: 'inativo',
        },
        depois: {
          nome: 'WhatsApp Cloud',
          status: 'ativo',
        },
        metadados: {
          origem: 'painel',
        },
      });

      expect(res).toEqual({ sucesso: true, id: 'log-123' });
      expect(addDocMock).toHaveBeenCalledTimes(1);

      const [, payloadGravado] = addDocMock.mock.calls[0];
      expect(payloadGravado.empresaId).toBe('emp-1');
      expect(payloadGravado.antes).toEqual({ status: 'inativo' });
      expect(payloadGravado.depois).toEqual({ status: 'ativo' });
      expect(payloadGravado.metadados).toEqual({ origem: 'painel' });
    });

    it('bloqueia tentativa de registrar auditoria fora do tenant do usuário comum', async () => {
      const res = await registrarAuditoria({
        empresaId: 'emp-2',
        modulo: 'contatos',
        acao: 'criar',
        entidadeId: 'c-1',
        usuario: {
          uid: 'u-1',
          empresaId: 'emp-1',
          role: 'admin',
        },
        depois: { nome: 'Contato Teste' },
      });

      expect(res.sucesso).toBe(false);
      expect(res.erro).toMatch(/fora do tenant/i);
      expect(addDocMock).not.toHaveBeenCalled();
    });

    it('ignora gravação quando atualização não altera nenhum campo relevante', async () => {
      const res = await registrarAuditoria({
        empresaId: 'emp-1',
        modulo: 'contatos',
        acao: 'atualizar',
        entidadeId: 'c-1',
        antes: { nome: 'João', atualizadoEm: '2026-12-01' },
        depois: { nome: 'João', atualizadoEm: '2026-12-04' },
      });

      expect(res).toEqual({ sucesso: true });
      expect(addDocMock).not.toHaveBeenCalled();
    });
  });
});