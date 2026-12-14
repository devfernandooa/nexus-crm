import { useCallback, useState } from 'react';

// A lista anterior não pode aparecer durante a troca de empresa, usuário ou papel.
function iniciar(escopo) {
  return { origem: { escopo }, itens: [], carregando: Boolean(escopo) };
}

export function useListaPorEscopo(escopo) {
  const [estado, setEstado] = useState(() => iniciar(escopo));
  const { origem } = estado;
  if (origem.escopo !== escopo) setEstado(iniciar(escopo));

  const atualizar = useCallback((valor) => {
    setEstado((atual) => {
      // Uma assinatura antiga pode responder mesmo após sair e voltar à mesma empresa.
      if (!origem.escopo || atual.origem !== origem) return atual;
      const itens = typeof valor === 'function' ? valor(atual.itens) : valor;
      return { origem, itens, carregando: false };
    });
  }, [origem]);

  return [estado.itens, atualizar, estado.carregando];
}
