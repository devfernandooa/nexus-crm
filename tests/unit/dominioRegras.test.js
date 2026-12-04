import { describe, it, expect, vi } from 'vitest';

vi.mock('@/firebase-config', () => ({
  db: {},
}));

import { normalizarTelefoneSemDDI } from '@/services/contatoService';
import { normalizarPedidos } from '@/services/negocioService';
import { construirAlertasTarefas } from '@/services/tarefaService';

describe('Normalizadores e regras de domínio', () => {
  it('remove DDI 55 de telefones brasileiros de 12 ou 13 dígitos', () => {
    expect(normalizarTelefoneSemDDI('+55 (75) 99999-8888')).toBe('75999998888');
    expect(normalizarTelefoneSemDDI('557532214455')).toBe('7532214455');
    expect(normalizarTelefoneSemDDI('75999998888')).toBe('75999998888');
  });

  it('normaliza pedidos evitando NaN e calculando subtotal', () => {
    const itens = normalizarPedidos([
      { nome: 'Plano Pro', quantidade: 2, preco: 150 },
      { nome: 'Item Sem Preço', quantidade: 'invalido', preco: undefined },
    ]);

    expect(itens).toHaveLength(2);
    expect(itens[0]).toMatchObject({
      produto: 'Plano Pro',
      quantidade: 2,
      valorUnitario: 150,
      subtotal: 300,
    });
    expect(itens[1]).toMatchObject({
      produto: 'Item Sem Preço',
      quantidade: 1,
      valorUnitario: 0,
      subtotal: 0,
    });
  });

  it('gera alerta de tarefa vencida e ignora tarefas concluídas', () => {
    const agora = new Date(2026, 11, 4, 15, 0, 0); // 04/12/2026
    const alertas = construirAlertasTarefas(
      [
        {
          id: 't1',
          titulo: 'Ligar para cliente',
          dataVencimento: '2026-12-01',
          concluida: false,
        },
        {
          id: 't2',
          titulo: 'Tarefa já feita',
          dataVencimento: '2026-12-01',
          concluida: true,
        },
      ],
      agora
    );

    expect(alertas).toHaveLength(1);
    expect(alertas[0]).toMatchObject({
      tarefaId: 't1',
      tipo: 'vencida',
    });
  });
});