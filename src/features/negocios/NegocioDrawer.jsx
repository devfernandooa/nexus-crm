/**
 * @fileoverview Drawer lateral de detalhes, histórico de compras anteriores, timeline de atividades,
 * follow-ups e gestão de produtos de um negócio no funil Kanban/Lista do Nexus Hub.
 *
 * @module features/negocios/NegocioDrawer
 */

import { useState, useEffect, useMemo } from 'react';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '@/firebase-config';
import {
  X,
  Calendar,
  Briefcase,
  User,
  Package,
  CheckCircle,
  Clock,
  Pencil,
  MessageSquare,
  Phone,
  Video,
  Mail,
  StickyNote,
  Plus,
  Minus,
  Send,
  Trash2,
  CheckSquare,
  Sparkles,
  FileDown,
  Repeat,
  History,
  Eye,
  Receipt,
} from 'lucide-react';
import {
  escutarTarefas,
  adicionarTarefa,
  atualizarTarefa,
  deletarTarefa,
} from '@/services/tarefaService';
import {
  escutarAtividadesNegocio,
  adicionarAtividadeNegocio,
  deletarAtividadeNegocio,
} from '@/services/negocioAtividadeService';
import { escutarProdutos } from '@/services/produtoService';
import { atualizarNegocio, verificarPrimeiroPedido } from '@/services/negocioService';
import { gerarComprovanteVendaPdf } from '@/utils/gerarComprovanteVendaPdf';
import Modal from '@/components/ui/Modal';
import { useAuth } from '@/hooks/useAuth';
import toast from 'react-hot-toast';

/**
 * Catálogo de tipos de interação rápida exibidos no compositor e na timeline.
 * @type {Array<{id: string, label: string, icon: import('react').ComponentType, badge: string}>}
 */
const TIPOS_ATIVIDADE = [
  {
    id: 'nota',
    label: 'Nota',
    icon: StickyNote,
    badge: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    icon: MessageSquare,
    badge: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  },
  {
    id: 'ligacao',
    label: 'Ligação',
    icon: Phone,
    badge: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  },
  {
    id: 'reuniao',
    label: 'Reunião',
    icon: Video,
    badge: 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
  },
  {
    id: 'email',
    label: 'E-mail',
    icon: Mail,
    badge: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  },
];

/**
 * Converte entradas numéricas de forma segura impedindo propagação de `NaN`.
 *
 * @param {unknown} v - Valor numérico ou string.
 * @returns {number}
 */
function toNumeroSeguro(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Formata valores numéricos em moeda brasileira (BRL).
 *
 * @param {number|string} v - Valor monetário.
 * @returns {string}
 */
function fmtMoney(v) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    toNumeroSeguro(v)
  );
}

/**
 * Formata timestamps do Firestore, objetos `{ seconds }` ou strings ISO para exibição em PT-BR.
 *
 * @param {any} d - Data/Timestamp a ser formatada.
 * @returns {string}
 */
function fmtDateTime(d) {
  if (!d) return 'Data não informada';
  if (typeof d?.toDate === 'function') {
    return d.toDate().toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  if (d?.seconds) {
    return new Date(d.seconds * 1000).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  const parsed = new Date(d);
  return Number.isNaN(parsed.getTime()) ? String(d) : parsed.toLocaleDateString('pt-BR');
}

/**
 * Normaliza a lista de itens/pedidos de qualquer negócio (atual ou anterior) para exibição.
 *
 * @param {Object} docNegocio - Documento de negócio.
 * @returns {Array<{id: string, nome: string, tipo: string, quantidade: number, precoUnitario: number, subtotal: number}>}
 */
function extrairItensNegocio(docNegocio) {
  const raw =
    Array.isArray(docNegocio?.produtos) && docNegocio.produtos.length > 0
      ? docNegocio.produtos
      : Array.isArray(docNegocio?.pedidos)
        ? docNegocio.pedidos
        : [];

  return raw.map((p, idx) => {
    if (typeof p === 'string') {
      return {
        id: `item_${idx}`,
        nome: p,
        tipo: 'Item',
        quantidade: 1,
        precoUnitario: 0,
        subtotal: 0,
      };
    }
    const qtd = Math.max(1, Math.floor(toNumeroSeguro(p?.quantidade)) || 1);
    const precoUnit = toNumeroSeguro(p?.valorUnitario ?? p?.preco ?? p?.precoUnitario);
    const subtotal =
      p?.subtotal !== undefined && p?.subtotal !== null
        ? toNumeroSeguro(p.subtotal)
        : Number((qtd * precoUnit).toFixed(2));

    return {
      id: p?.id || p?.pedidoId || `item_${idx}`,
      nome: p?.nome || p?.produto || 'Produto/Serviço',
      tipo: p?.tipo || 'Serviço',
      quantidade: qtd,
      precoUnitario: precoUnit,
      subtotal,
    };
  });
}

/**
 * Painel lateral deslizante para inspeção e operação completa de um negócio,
 * incluindo histórico de compras anteriores do contato com abertura em modal ou PDF.
 *
 * @param {Object} props
 * @param {Object|null} props.negocio - Objeto do negócio selecionado no Kanban ou Lista.
 * @param {boolean} props.isOpen - Controla a visibilidade do drawer.
 * @param {function(): void} props.onClose - Callback executado ao fechar o drawer.
 * @param {function(Object): void} [props.onEdit] - Callback executado ao clicar em Editar.
 * @returns {JSX.Element|null}
 */
export default function NegocioDrawer({ negocio, isOpen, onClose, onEdit }) {
  const { dadosUsuario, user } = useAuth();
  const [activeTab, setActiveTab] = useState('visao');
  const [negocioLocal, setNegocioLocal] = useState(negocio);

  const uidAtual = user?.uid || dadosUsuario?.uid || '';
  const empresaId = dadosUsuario?.empresaId || negocio?.empresaId || '';
  const roleAtual = String(dadosUsuario?.role || '').trim().toLowerCase();
  const podeEditarItens = roleAtual !== 'leitor';

  // Diagnóstico e histórico de compras/negócios anteriores do contato
  const [diagnosticoPedido, setDiagnosticoPedido] = useState(null);
  const [comprasAnteriores, setComprasAnteriores] = useState([]);
  const [carregandoHistorico, setCarregandoHistorico] = useState(false);
  const [pedidoModalSelecionado, setPedidoModalSelecionado] = useState(null);

  // Estados da aba Atividades
  const [atividades, setAtividades] = useState([]);
  const [tarefasVinculadas, setTarefasVinculadas] = useState([]);
  const [filtroAtividades, setFiltroAtividades] = useState('todas');

  // Estados da aba Produtos
  const [produtosCatalogo, setProdutosCatalogo] = useState([]);
  const [produtoParaAdicionarId, setProdutoParaAdicionarId] = useState('');
  const [salvandoProdutos, setSalvandoProdutos] = useState(false);

  // Composer de interação rápida
  const [tipoAtividade, setTipoAtividade] = useState('nota');
  const [descricaoAtividade, setDescricaoAtividade] = useState('');
  const [registrandoAtividade, setRegistrandoAtividade] = useState(false);

  // Composer de follow-up (tarefa vinculada)
  const [mostrarFormTarefa, setMostrarFormTarefa] = useState(false);
  const [tituloTarefa, setTituloTarefa] = useState('');
  const [dataVencimentoTarefa, setDataVencimentoTarefa] = useState(() => {
    const amanha = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return amanha.toISOString().slice(0, 10);
  });
  const [horaVencimentoTarefa, setHoraVencimentoTarefa] = useState('09:00');
  const [salvandoTarefa, setSalvandoTarefa] = useState(false);

  // Sincroniza o espelho local do negócio via microtask quando a prop `negocio` muda
  useEffect(() => {
    let ativo = true;
    queueMicrotask(() => {
      if (ativo) setNegocioLocal(negocio);
    });
    return () => {
      ativo = false;
    };
  }, [negocio]);

  const negocioAtivo = negocioLocal || negocio;

  useEffect(() => {
    if (!isOpen || !negocioAtivo?.id) return;

    const unsubAtividades = escutarAtividadesNegocio(negocioAtivo.id, setAtividades);
    const unsubTarefas =
      empresaId && uidAtual
        ? escutarTarefas(empresaId, uidAtual, (lista) => {
          setTarefasVinculadas(lista.filter((t) => t.negocioId === negocioAtivo.id));
        })
        : () => { };

    const unsubProdutos = empresaId
      ? escutarProdutos(empresaId, setProdutosCatalogo)
      : () => { };

    return () => {
      unsubAtividades();
      unsubTarefas();
      unsubProdutos();
    };
  }, [isOpen, negocioAtivo?.id, empresaId, uidAtual]);

  // Busca diagnóstico e lista de compras/negócios anteriores vinculados ao mesmo contatoId
  useEffect(() => {
    let ativo = true;

    async function carregarHistoricoCompras() {
      const contatoId = negocioAtivo?.contatoId;
      if (!isOpen || !empresaId || !contatoId) {
        if (ativo) {
          setDiagnosticoPedido(null);
          setComprasAnteriores([]);
        }
        return;
      }

      setCarregandoHistorico(true);
      try {
        const [diagnostico, snapNegocios] = await Promise.all([
          verificarPrimeiroPedido(empresaId, contatoId),
          getDocs(
            query(
              collection(db, 'negocios'),
              where('empresaId', '==', empresaId),
              where('contatoId', '==', contatoId)
            )
          ),
        ]);

        if (!ativo) return;

        const anteriores = snapNegocios.docs
          .filter((d) => d.id !== negocioAtivo.id)
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort(
            (a, b) =>
              (b.dataCriacao?.toMillis?.() || b.dataCriacao?.seconds * 1000 || 0) -
              (a.dataCriacao?.toMillis?.() || a.dataCriacao?.seconds * 1000 || 0)
          );

        setDiagnosticoPedido(diagnostico);
        setComprasAnteriores(anteriores);
      } catch (err) {
        console.warn('Falha ao carregar compras anteriores do contato:', err);
        if (ativo) {
          setDiagnosticoPedido(null);
          setComprasAnteriores([]);
        }
      } finally {
        if (ativo) setCarregandoHistorico(false);
      }
    }

    carregarHistoricoCompras();
    return () => {
      ativo = false;
    };
  }, [isOpen, empresaId, negocioAtivo?.id, negocioAtivo?.contatoId]);

  /**
   * Formata datas simples (`YYYY-MM-DD`) ou timestamps para exibição em PT-BR.
   *
   * @param {any} iso - Data em formato ISO ou timestamp.
   * @returns {string}
   */
  const fmtDataSimples = (iso) => {
    if (!iso) return 'Sem prazo';
    if (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso)) {
      const [a, m, d] = iso.split('-');
      return `${d}/${m}/${a}`;
    }
    return fmtDateTime(iso);
  };

  const timelineUnificada = useMemo(() => {
    if (!negocioAtivo) return [];

    const itens = atividades.map((a) => ({
      id: a.id,
      origem: 'atividade',
      tipo: a.tipo || 'nota',
      descricao: a.descricao,
      autorNome: a.autorNome || 'Equipe',
      timestampMs:
        a.dataCriacao?.toMillis?.() ??
        (a.dataCriacao?.seconds ? a.dataCriacao.seconds * 1000 : 0),
      dataExibicao: fmtDateTime(a.dataCriacao),
      podeExcluir: true,
    }));

    if (negocioAtivo.observacoes) {
      itens.push({
        id: 'obs-inicial',
        origem: 'sistema',
        tipo: 'nota',
        descricao: negocioAtivo.observacoes,
        autorNome: 'Observação do Negócio',
        timestampMs: (negocioAtivo.dataCriacao?.toMillis?.() || 0) + 1,
        dataExibicao: fmtDateTime(negocioAtivo.dataCriacao),
        podeExcluir: false,
      });
    }

    if (negocioAtivo.dataCriacao) {
      itens.push({
        id: 'criacao-negocio',
        origem: 'sistema',
        tipo: 'sistema',
        descricao: `Negócio criado na etapa "${negocioAtivo.status || 'Inicial'}" (${fmtMoney(
          negocioAtivo.valor ?? negocioAtivo.valorTotal
        )}).`,
        autorNome: negocioAtivo.responsavelNome || 'Sistema',
        timestampMs: negocioAtivo.dataCriacao?.toMillis?.() || 0,
        dataExibicao: fmtDateTime(negocioAtivo.dataCriacao),
        podeExcluir: false,
      });
    }

    return itens.sort((a, b) => b.timestampMs - a.timestampMs);
  }, [atividades, negocioAtivo]);

  if (!isOpen || !negocioAtivo) return null;

  const itensNormalizados = extrairItensNegocio(negocioAtivo);
  const subtotalItens = itensNormalizados.reduce((acc, item) => acc + item.subtotal, 0);
  const valorTotalSeguro =
    itensNormalizados.length > 0 && subtotalItens > 0
      ? toNumeroSeguro(negocioAtivo.valor ?? subtotalItens)
      : toNumeroSeguro(negocioAtivo.valor ?? negocioAtivo.valorTotal);

  const tarefasPendentesCount = tarefasVinculadas.filter((t) => !t.concluida).length;

  const isRecompra =
    negocioAtivo.tipoNegocio === 'recompra' ||
    negocioAtivo.ehPrimeiroPedido === false ||
    comprasAnteriores.length > 0 ||
    Boolean(diagnosticoPedido?.jaEhCliente);

  /**
   * Gera e baixa o comprovante PDF de um pedido/negócio.
   *
   * @param {Object} pedidoObj - Documento de negócio ou pedido.
   * @returns {void}
   */
  const handleBaixarPdfPedido = (pedidoObj) => {
    gerarComprovanteVendaPdf(pedidoObj, dadosUsuario?.empresaNome || 'Nexus Hub');
    toast.success('Comprovante PDF gerado!');
  };

  /**
   * Persiste a lista atualizada de produtos no Firestore recalculando valores e desconto PIX,
   * repassando `dadosUsuario` para registrar a alteração na trilha de auditoria.
   *
   * @async
   * @param {Array<Object>} novaLista - Lista atualizada de itens do negócio.
   * @returns {Promise<void>}
   */
  const persistirListaProdutos = async (novaLista) => {
    if (!negocioAtivo?.id || !podeEditarItens) return;
    setSalvandoProdutos(true);

    try {
      const novoBruto = novaLista.reduce((acc, item) => {
        const qtd = Math.max(1, Math.floor(toNumeroSeguro(item.quantidade)) || 1);
        const unit = toNumeroSeguro(item.valorUnitario ?? item.preco ?? item.precoUnitario);
        return acc + qtd * unit;
      }, 0);

      const forma = String(negocioAtivo.formaPagamento || 'cartao').toLowerCase();
      const percentual =
        forma === 'pix'
          ? Math.min(100, Math.max(0, toNumeroSeguro(negocioAtivo.descontoPixPercentual)))
          : 0;
      const desconto =
        forma === 'pix' ? Number((novoBruto * (percentual / 100)).toFixed(2)) : 0;
      const novoValorFinal = Math.max(0, Number((novoBruto - desconto).toFixed(2)));

      const atualizacaoCampos = {
        produtos: novaLista,
        pedidos: novaLista,
        valorBruto: Number(novoBruto.toFixed(2)),
        valorDesconto: desconto,
        valor: novoValorFinal,
        valorTotal: Number(novoBruto.toFixed(2)),
      };

      const res = await atualizarNegocio(negocioAtivo.id, atualizacaoCampos, dadosUsuario);

      if (res.sucesso) {
        setNegocioLocal((prev) => (prev ? { ...prev, ...atualizacaoCampos } : prev));
        toast.success('Itens do negócio atualizados!');
      } else {
        toast.error(res.erro || 'Erro ao atualizar itens.');
      }
    } finally {
      setSalvandoProdutos(false);
    }
  };

  /**
   * Adiciona um produto/serviço selecionado do catálogo ao negócio atual.
   *
   * @async
   * @param {import('react').FormEvent} e
   * @returns {Promise<void>}
   */
  const handleAdicionarProdutoRapido = async (e) => {
    e.preventDefault();
    if (!produtoParaAdicionarId) return;

    const selecionado = produtosCatalogo.find((p) => p.id === produtoParaAdicionarId);
    if (!selecionado) return;

    const itensAtuais =
      Array.isArray(negocioAtivo.produtos) && negocioAtivo.produtos.length > 0
        ? negocioAtivo.produtos
        : Array.isArray(negocioAtivo.pedidos)
          ? negocioAtivo.pedidos
          : [];

    const preco = toNumeroSeguro(selecionado.preco ?? selecionado.valor ?? 0);
    const existenteIdx = itensAtuais.findIndex(
      (item) =>
        typeof item === 'object' &&
        (item.id === selecionado.id ||
          String(item.nome || item.produto || '').toLowerCase() ===
          String(selecionado.nome || '').toLowerCase())
    );

    let atualizados;
    if (existenteIdx >= 0) {
      atualizados = itensAtuais.map((item, idx) => {
        if (idx !== existenteIdx) return item;
        const novaQtd = Math.max(1, Math.floor(toNumeroSeguro(item.quantidade)) || 1) + 1;
        const unit = toNumeroSeguro(item.valorUnitario ?? item.preco ?? preco);
        return {
          ...item,
          quantidade: novaQtd,
          valorUnitario: unit,
          preco: unit,
          subtotal: Number((novaQtd * unit).toFixed(2)),
        };
      });
    } else {
      atualizados = [
        ...itensAtuais,
        {
          id: selecionado.id,
          nome: selecionado.nome,
          tipo: selecionado.tipo || 'Produto',
          quantidade: 1,
          preco,
          valorUnitario: preco,
          subtotal: preco,
        },
      ];
    }

    setProdutoParaAdicionarId('');
    await persistirListaProdutos(atualizados);
  };

  /**
   * Incrementa ou decrementa a quantidade de um item do negócio.
   *
   * @async
   * @param {number} index - Índice do item na lista.
   * @param {number} delta - Variação da quantidade (`1` ou `-1`).
   * @returns {Promise<void>}
   */
  const handleAlterarQuantidadeItem = async (index, delta) => {
    const itensAtuais =
      Array.isArray(negocioAtivo.produtos) && negocioAtivo.produtos.length > 0
        ? negocioAtivo.produtos
        : Array.isArray(negocioAtivo.pedidos)
          ? negocioAtivo.pedidos
          : [];
    const alvo = itensAtuais[index];
    if (!alvo) return;

    const qtdAtual = Math.max(1, Math.floor(toNumeroSeguro(alvo.quantidade)) || 1);
    const novaQtd = qtdAtual + delta;

    if (novaQtd <= 0) {
      await handleRemoverItem(index);
      return;
    }

    const unit = toNumeroSeguro(alvo.valorUnitario ?? alvo.preco ?? alvo.precoUnitario);
    const atualizados = itensAtuais.map((item, idx) =>
      idx === index
        ? {
          ...(typeof item === 'object' ? item : { nome: String(item) }),
          quantidade: novaQtd,
          valorUnitario: unit,
          preco: unit,
          subtotal: Number((novaQtd * unit).toFixed(2)),
        }
        : item
    );

    await persistirListaProdutos(atualizados);
  };

  /**
   * Remove um item da lista de produtos do negócio.
   *
   * @async
   * @param {number} index - Índice do item a ser removido.
   * @returns {Promise<void>}
   */
  const handleRemoverItem = async (index) => {
    const itensAtuais =
      Array.isArray(negocioAtivo.produtos) && negocioAtivo.produtos.length > 0
        ? negocioAtivo.produtos
        : Array.isArray(negocioAtivo.pedidos)
          ? negocioAtivo.pedidos
          : [];
    const atualizados = itensAtuais.filter((_, idx) => idx !== index);
    await persistirListaProdutos(atualizados);
  };

  /**
   * Encaminha o negócio atual para o modal de edição e fecha o drawer.
   *
   * @returns {void}
   */
  const handleEditClick = () => {
    if (onEdit) onEdit(negocioAtivo);
    onClose();
  };

  /**
   * Registra uma nova atividade (nota, WhatsApp, ligação, reunião, e-mail) na timeline.
   *
   * @async
   * @param {import('react').FormEvent} e
   * @returns {Promise<void>}
   */
  const handleRegistrarAtividade = async (e) => {
    e.preventDefault();
    if (!descricaoAtividade.trim()) return;
    setRegistrandoAtividade(true);

    try {
      const res = await adicionarAtividadeNegocio(
        negocioAtivo.id,
        { tipo: tipoAtividade, descricao: descricaoAtividade },
        empresaId,
        {
          uid: uidAtual,
          nome: dadosUsuario?.nome || dadosUsuario?.displayName,
          email: dadosUsuario?.email,
        }
      );

      if (res.sucesso) {
        setDescricaoAtividade('');
        toast.success('Atividade registrada!');
      } else {
        toast.error(res.erro || 'Erro ao registrar atividade.');
      }
    } finally {
      setRegistrandoAtividade(false);
    }
  };

  /**
   * Remove um registro de atividade da timeline do negócio.
   *
   * @async
   * @param {string} atividadeId - ID da atividade.
   * @returns {Promise<void>}
   */
  const handleExcluirAtividade = async (atividadeId) => {
    const res = await deletarAtividadeNegocio(negocioAtivo.id, atividadeId);
    if (res.sucesso) {
      toast.success('Registro removido.');
    } else {
      toast.error('Não foi possível remover.');
    }
  };

  /**
   * Cria uma tarefa de follow-up vinculada ao negócio atual.
   *
   * @async
   * @param {import('react').FormEvent} e
   * @returns {Promise<void>}
   */
  const handleCriarTarefaNegocio = async (e) => {
    e.preventDefault();
    if (!tituloTarefa.trim()) return;
    setSalvandoTarefa(true);

    try {
      const res = await adicionarTarefa(
        {
          titulo: tituloTarefa.trim(),
          descricao: `Negócio: ${negocioAtivo.titulo}${negocioAtivo.contato ? ` • Contato: ${negocioAtivo.contato}` : ''
            }`,
          dataVencimento: dataVencimentoTarefa,
          horaVencimento: horaVencimentoTarefa || '',
          lembreteMinutos: 15,
          prioridade: 'media',
          negocioId: negocioAtivo.id,
          negocioTitulo: negocioAtivo.titulo || '',
          ...(negocioAtivo.contatoId ? { contatoId: negocioAtivo.contatoId } : {}),
        },
        empresaId,
        uidAtual
      );

      if (res.sucesso) {
        setTituloTarefa('');
        setMostrarFormTarefa(false);
        toast.success('Follow-up agendado em Tarefas!');
      } else {
        toast.error(res.erro || 'Erro ao agendar follow-up.');
      }
    } finally {
      setSalvandoTarefa(false);
    }
  };

  /**
   * Alterna o estado de conclusão de um follow-up vinculado.
   *
   * @async
   * @param {Object} tarefa - Documento de tarefa.
   * @returns {Promise<void>}
   */
  const handleAlternarTarefa = async (tarefa) => {
    const res = await atualizarTarefa(tarefa.id, { concluida: !tarefa.concluida });
    if (res.sucesso) {
      toast.success(!tarefa.concluida ? 'Follow-up concluído!' : 'Tarefa reaberta.');
    } else {
      toast.error('Erro ao atualizar tarefa.');
    }
  };

  /**
   * Exclui um follow-up vinculado ao negócio.
   *
   * @async
   * @param {string} tarefaId - ID da tarefa.
   * @returns {Promise<void>}
   */
  const handleExcluirTarefa = async (tarefaId) => {
    const res = await deletarTarefa(tarefaId);
    if (res.sucesso) {
      toast.success('Tarefa excluída.');
    } else {
      toast.error('Erro ao excluir tarefa.');
    }
  };

  /**
   * Renderiza o conteúdo correspondente à aba ativa do drawer.
   *
   * @returns {JSX.Element|null}
   */
  const renderContent = () => {
    switch (activeTab) {
      case 'visao':
        return (
          <div className="space-y-6 p-5">
            {/* Card Financeiro */}
            <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200 dark:border-slate-700/50">
              <h3 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3">
                Resumo Financeiro
              </h3>
              <div className="flex justify-between items-end mb-3">
                <span className="text-xs text-slate-500 font-medium">Valor Total</span>
                <span className="font-bold text-xl text-slate-900 dark:text-white tracking-tight">
                  {fmtMoney(valorTotalSeguro)}
                </span>
              </div>
              <div className="flex justify-between items-center pt-3 border-t border-slate-200 dark:border-slate-700/50">
                <span className="text-xs text-slate-500 font-medium">Etapa Atual</span>
                <span className="px-2.5 py-0.5 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold uppercase tracking-wide rounded-full border border-emerald-200/80 dark:border-emerald-500/30">
                  {negocioAtivo.status}
                </span>
              </div>
            </div>

            {/* Informações do Contato + Classificação do Pedido */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                  Informações do Contato
                </h3>
                {negocioAtivo.contatoId && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border ${isRecompra
                      ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/30'
                      : 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-500/30'
                      }`}
                  >
                    {isRecompra ? (
                      <>
                        <Repeat size={10} /> Recompra / Cliente
                      </>
                    ) : (
                      <>
                        <Sparkles size={10} /> 1.º Pedido
                      </>
                    )}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3 p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700/50 shadow-sm">
                <div className="p-2 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/70 dark:border-emerald-500/25 rounded-lg">
                  <User size={16} className="text-emerald-700 dark:text-emerald-300" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {negocioAtivo.contato || negocioAtivo.contatoNome || 'Não informado'}
                  </p>
                  <p className="text-[10px] text-slate-500 font-medium uppercase tracking-wide mt-0.5">
                    {negocioAtivo.contatoId
                      ? isRecompra
                        ? 'Cliente Recorrente Vinculado'
                        : 'Contato Vinculado • Primeira Oportunidade'
                      : 'Sem vínculo direto com cadastro'}
                  </p>
                </div>
              </div>
            </div>

            {/* Compras / Pedidos Anteriores do Contato */}
            {negocioAtivo.contatoId && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                    <History size={12} /> Compras Anteriores ({comprasAnteriores.length})
                  </h3>
                </div>

                {carregandoHistorico ? (
                  <div className="p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700/50 text-xs text-slate-400">
                    Carregando histórico de pedidos...
                  </div>
                ) : comprasAnteriores.length === 0 ? (
                  <div className="p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700/50 text-xs text-slate-400">
                    Nenhuma compra ou pedido anterior registrado para este contato.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {comprasAnteriores.map((ant) => {
                      const itensAnt = extrairItensNegocio(ant);
                      const valorAnt = toNumeroSeguro(ant.valor ?? ant.valorTotal);

                      return (
                        <div
                          key={ant.id}
                          className="p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700/60 shadow-2xs space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                                {ant.titulo || 'Pedido anterior'}
                              </p>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                {fmtDateTime(ant.dataCriacao)} •{' '}
                                <span className="font-semibold text-slate-600 dark:text-slate-300">
                                  {ant.status || 'Sem etapa'}
                                </span>
                              </p>
                            </div>
                            <span className="text-xs sm:text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                              {fmtMoney(valorAnt)}
                            </span>
                          </div>

                          {itensAnt.length > 0 && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              Itens:{' '}
                              {itensAnt
                                .map((it) =>
                                  it.quantidade > 1 ? `${it.quantidade}x ${it.nome}` : it.nome
                                )
                                .join(', ')}
                            </p>
                          )}

                          <div className="flex items-center justify-end gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-700/50">
                            <button
                              type="button"
                              onClick={() => setPedidoModalSelecionado(ant)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-700/70 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors"
                            >
                              <Eye size={12} /> Ver pedido
                            </button>
                            <button
                              type="button"
                              onClick={() => handleBaixarPdfPedido(ant)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/30 transition-colors"
                            >
                              <FileDown size={12} /> PDF
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Responsável pelo Atendimento */}
            <div className="space-y-2">
              <h3 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                Responsável
              </h3>
              <div className="flex items-center gap-3 p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700/50 shadow-sm">
                <div className="p-2 bg-slate-100 dark:bg-slate-700/60 border border-slate-200/80 dark:border-slate-600/50 rounded-lg">
                  <User size={16} className="text-slate-700 dark:text-slate-200" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {negocioAtivo.responsavelNome || negocioAtivo.vendedorNome || 'Não atribuído'}
                  </p>
                  <p className="text-[10px] text-slate-500 font-medium uppercase tracking-wide mt-0.5">
                    Vendedor / Responsável
                  </p>
                </div>
              </div>
            </div>

            {/* Produtos e Serviços do Negócio Atual */}
            {itensNormalizados.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                  Produtos / Serviços ({itensNormalizados.length})
                </h3>
                <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700/50 shadow-sm overflow-hidden">
                  {itensNormalizados.map((p, i) => (
                    <div
                      key={p.id}
                      className={`flex justify-between items-center p-3 ${i !== itensNormalizados.length - 1
                        ? 'border-b border-slate-100 dark:border-slate-700/50'
                        : ''
                        }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className="p-1.5 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/70 dark:border-emerald-500/25 rounded-md">
                          <Package size={14} className="text-emerald-700 dark:text-emerald-300" />
                        </div>
                        <div>
                          <p className="text-sm font-medium text-slate-900 dark:text-white">
                            {p.quantidade > 1 ? `${p.quantidade}x ${p.nome}` : p.nome}
                          </p>
                          <p className="text-[10px] text-slate-500">{p.tipo}</p>
                        </div>
                      </div>
                      <span className="font-semibold text-sm text-slate-900 dark:text-white">
                        {fmtMoney(p.subtotal)}
                      </span>
                    </div>
                  ))}
                  <div className="bg-slate-50 dark:bg-slate-800/80 p-3 flex justify-between items-center border-t border-slate-200 dark:border-slate-700/50">
                    <span className="text-xs font-bold text-slate-500 uppercase">Total</span>
                    <span className="font-bold text-base text-emerald-700 dark:text-emerald-400">
                      {fmtMoney(valorTotalSeguro)}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        );

      case 'atividades':
        return (
          <div className="p-4 space-y-5">
            <form
              onSubmit={handleRegistrarAtividade}
              className="bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700/70 space-y-3"
            >
              <div className="flex flex-wrap gap-1.5">
                {TIPOS_ATIVIDADE.map((item) => {
                  const Icone = item.icon;
                  const selecionado = tipoAtividade === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTipoAtividade(item.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all ${selecionado
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                        }`}
                    >
                      <Icone size={12} />
                      {item.label}
                    </button>
                  );
                })}
              </div>

              <textarea
                rows={2}
                value={descricaoAtividade}
                onChange={(e) => setDescricaoAtividade(e.target.value)}
                placeholder="Registre uma ligação, conversa no WhatsApp, reunião ou observação..."
                className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none"
              />

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setMostrarFormTarefa((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/30 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 transition-colors"
                >
                  <Plus size={13} />
                  {mostrarFormTarefa ? 'Fechar follow-up' : 'Agendar follow-up'}
                </button>

                <button
                  type="submit"
                  disabled={registrandoAtividade || !descricaoAtividade.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 transition-colors"
                >
                  <Send size={12} />
                  {registrandoAtividade ? 'Salvando...' : 'Registrar'}
                </button>
              </div>
            </form>

            {mostrarFormTarefa && (
              <form
                onSubmit={handleCriarTarefaNegocio}
                className="bg-emerald-50/60 dark:bg-emerald-950/25 p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800/60 space-y-2.5"
              >
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                  Novo Follow-up / Tarefa Vinculada
                </p>

                <input
                  type="text"
                  value={tituloTarefa}
                  onChange={(e) => setTituloTarefa(e.target.value)}
                  placeholder="Ex: Retornar proposta comercial ao cliente"
                  required
                  className="w-full px-3 py-1.5 text-xs sm:text-sm rounded-lg border border-emerald-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />

                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={dataVencimentoTarefa}
                    onChange={(e) => setDataVencimentoTarefa(e.target.value)}
                    required
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-emerald-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  />
                  <input
                    type="time"
                    value={horaVencimentoTarefa}
                    onChange={(e) => setHoraVencimentoTarefa(e.target.value)}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-emerald-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={salvandoTarefa}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
                  >
                    {salvandoTarefa ? 'Agendando...' : 'Salvar Follow-up'}
                  </button>
                </div>
              </form>
            )}

            <div className="flex items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2.5">
              {[
                {
                  id: 'todas',
                  label: `Tudo (${timelineUnificada.length + tarefasVinculadas.length})`,
                },
                { id: 'tarefas', label: `Follow-ups (${tarefasVinculadas.length})` },
                { id: 'interacoes', label: `Histórico (${timelineUnificada.length})` },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFiltroAtividades(f.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${filtroAtividades === f.id
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {(filtroAtividades === 'todas' || filtroAtividades === 'tarefas') && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                    <CheckSquare size={12} /> Follow-ups Agendados
                  </h4>
                  {tarefasPendentesCount > 0 && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                      {tarefasPendentesCount}{' '}
                      {tarefasPendentesCount === 1 ? 'pendente' : 'pendentes'}
                    </span>
                  )}
                </div>

                {tarefasVinculadas.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-2">
                    Nenhum follow-up agendado para este negócio.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {tarefasVinculadas.map((t) => (
                      <div
                        key={t.id}
                        className="flex items-start gap-2.5 p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700/70"
                      >
                        <button
                          type="button"
                          onClick={() => handleAlternarTarefa(t)}
                          title={t.concluida ? 'Reabrir tarefa' : 'Marcar como concluída'}
                          className={`mt-0.5 p-1 rounded-full transition-colors ${t.concluida
                            ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300'
                            : 'bg-slate-100 text-slate-400 hover:text-emerald-600 dark:bg-slate-700'
                            }`}
                        >
                          {t.concluida ? <CheckCircle size={14} /> : <Clock size={14} />}
                        </button>

                        <div className="flex-1 min-w-0">
                          <p
                            className={`text-xs sm:text-sm font-medium ${t.concluida
                              ? 'line-through text-slate-400'
                              : 'text-slate-900 dark:text-white'
                              }`}
                          >
                            {t.titulo}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Prazo: {fmtDataSimples(t.dataVencimento)}
                            {t.horaVencimento ? ` às ${t.horaVencimento}` : ''}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleExcluirTarefa(t.id)}
                          title="Excluir follow-up"
                          className="p-1 text-slate-400 hover:text-red-500 transition-colors"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {(filtroAtividades === 'todas' || filtroAtividades === 'interacoes') && (
              <div className="space-y-2.5">
                <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                  Linha do Tempo
                </h4>

                {timelineUnificada.length === 0 ? (
                  <div className="text-center py-6 text-slate-500">
                    <Clock size={28} className="mx-auto mb-2 opacity-40" />
                    <p className="text-xs">Nenhuma interação registrada ainda.</p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {timelineUnificada.map((item) => {
                      const metaTipo =
                        TIPOS_ATIVIDADE.find((t) => t.id === item.tipo) || {
                          label: 'Sistema',
                          icon: Sparkles,
                          badge:
                            'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
                        };
                      const Icone = metaTipo.icon;

                      return (
                        <div
                          key={item.id}
                          className="p-3 bg-white dark:bg-slate-800/90 rounded-xl border border-slate-200 dark:border-slate-700/70 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${metaTipo.badge}`}
                            >
                              <Icone size={11} />
                              {metaTipo.label}
                            </span>

                            <div className="flex items-center gap-2">
                              <span className="text-[10px] text-slate-400 tabular-nums">
                                {item.dataExibicao}
                              </span>
                              {item.podeExcluir && (
                                <button
                                  type="button"
                                  onClick={() => handleExcluirAtividade(item.id)}
                                  title="Excluir registro"
                                  className="text-slate-400 hover:text-red-500 transition-colors"
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          </div>

                          <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-100 whitespace-pre-line leading-relaxed">
                            {item.descricao}
                          </p>

                          <p className="text-[10px] text-slate-400 font-medium">
                            Por {item.autorNome}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        );

      case 'produtos':
        return (
          <div className="p-4 sm:p-5 space-y-4">
            {podeEditarItens && (
              <form
                onSubmit={handleAdicionarProdutoRapido}
                className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700/70 flex items-center gap-2"
              >
                <select
                  value={produtoParaAdicionarId}
                  onChange={(e) => setProdutoParaAdicionarId(e.target.value)}
                  disabled={salvandoProdutos}
                  aria-label="Selecionar produto ou serviço para vincular"
                  className="flex-1 min-w-0 px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="">+ Vincular produto ou serviço...</option>
                  {produtosCatalogo.map((prod) => (
                    <option key={prod.id} value={prod.id}>
                      {prod.nome} ({fmtMoney(prod.preco ?? prod.valor ?? 0)})
                    </option>
                  ))}
                </select>

                <button
                  type="submit"
                  disabled={!produtoParaAdicionarId || salvandoProdutos}
                  className="px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 transition-colors shrink-0 inline-flex items-center gap-1"
                >
                  <Plus size={14} />
                  {salvandoProdutos ? '...' : 'Adicionar'}
                </button>
              </form>
            )}

            {itensNormalizados.length > 0 ? (
              <div className="space-y-3">
                <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700/50 shadow-sm overflow-hidden">
                  {itensNormalizados.map((p, i) => (
                    <div
                      key={p.id}
                      className={`p-3 flex flex-col gap-2 ${i !== itensNormalizados.length - 1
                        ? 'border-b border-slate-100 dark:border-slate-700/50'
                        : ''
                        }`}
                    >
                      <div className="flex justify-between items-start gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="p-1.5 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/70 dark:border-emerald-500/25 rounded-md mt-0.5 shrink-0">
                            <Package size={14} className="text-emerald-700 dark:text-emerald-300" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                              {p.nome}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {p.tipo} • {fmtMoney(p.precoUnitario)} un.
                            </p>
                          </div>
                        </div>

                        <span className="font-semibold text-sm text-slate-900 dark:text-white tabular-nums shrink-0">
                          {fmtMoney(p.subtotal)}
                        </span>
                      </div>

                      {podeEditarItens && (
                        <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 dark:border-slate-700/40">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={salvandoProdutos}
                              onClick={() => handleAlterarQuantidadeItem(i, -1)}
                              title="Diminuir quantidade"
                              className="w-6 h-6 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center disabled:opacity-50"
                            >
                              <Minus size={12} />
                            </button>
                            <span className="text-xs font-bold px-2 tabular-nums text-slate-800 dark:text-slate-100">
                              {p.quantidade} un.
                            </span>
                            <button
                              type="button"
                              disabled={salvandoProdutos}
                              onClick={() => handleAlterarQuantidadeItem(i, 1)}
                              title="Aumentar quantidade"
                              className="w-6 h-6 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center disabled:opacity-50"
                            >
                              <Plus size={12} />
                            </button>
                          </div>

                          <button
                            type="button"
                            disabled={salvandoProdutos}
                            onClick={() => handleRemoverItem(i)}
                            title="Remover item"
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-red-600 transition-colors disabled:opacity-50"
                          >
                            <Trash2 size={13} /> Remover
                          </button>
                        </div>
                      )}
                    </div>
                  ))}

                  <div className="bg-slate-50 dark:bg-slate-800/80 p-3 space-y-1.5 border-t border-slate-200 dark:border-slate-700/50 text-xs">
                    <div className="flex justify-between text-slate-500 dark:text-slate-400">
                      <span>Subtotal dos itens</span>
                      <span className="font-semibold tabular-nums">{fmtMoney(subtotalItens)}</span>
                    </div>

                    {String(negocioAtivo.formaPagamento || '').toLowerCase() === 'pix' &&
                      toNumeroSeguro(negocioAtivo.valorDesconto) > 0 && (
                        <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                          <span>
                            Desconto PIX ({toNumeroSeguro(negocioAtivo.descontoPixPercentual)}%)
                          </span>
                          <span className="font-semibold tabular-nums">
                            - {fmtMoney(negocioAtivo.valorDesconto)}
                          </span>
                        </div>
                      )}

                    <div className="flex justify-between items-center pt-1.5 border-t border-slate-200/80 dark:border-slate-700/50">
                      <span className="text-xs font-bold text-slate-600 dark:text-slate-300 uppercase">
                        Total do Negócio
                      </span>
                      <span className="font-bold text-base text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {fmtMoney(valorTotalSeguro)}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleBaixarPdfPedido(negocioAtivo)}
                  className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/70 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <FileDown size={14} /> Baixar Comprovante PDF
                </button>
              </div>
            ) : (
              <div className="text-center py-8 text-slate-500">
                <Package size={32} className="mx-auto mb-2 opacity-50" />
                <p className="text-xs sm:text-sm">Nenhum produto ou serviço vinculado</p>
                {podeEditarItens && produtosCatalogo.length > 0 && (
                  <p className="text-xs text-slate-400 mt-1">
                    Selecione um item no campo acima para vincular ao negócio.
                  </p>
                )}
              </div>
            )}
          </div>
        );

      default:
        return null;
    }
  };

  const itensPedidoModal = pedidoModalSelecionado
    ? extrairItensNegocio(pedidoModalSelecionado)
    : [];

  return (
    <>
      {/* Overlay */}
      <div
        className="fixed inset-0 bg-black/60 z-40 transition-opacity backdrop-blur-[2px]"
        onClick={onClose}
      />

      {/* Painel Lateral */}
      <div className="fixed inset-y-0 right-0 w-full md:w-[450px] bg-white dark:bg-slate-900 shadow-2xl z-50 transform transition-transform duration-300 flex flex-col border-l border-slate-200 dark:border-slate-800">
        {/* Header do Drawer */}
        <div className="p-4 border-b border-emerald-100 dark:border-emerald-900/50 flex justify-between items-center bg-emerald-50/70 dark:bg-emerald-950/30 shrink-0">
          <div className="flex items-center gap-3 flex-1 min-w-0 pr-3">
            <span className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-500/20 border border-emerald-200/80 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <Briefcase size={17} />
            </span>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white leading-tight truncate">
              {negocioAtivo.titulo}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 hover:bg-emerald-100/70 dark:hover:bg-emerald-500/15 rounded-lg transition-colors text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-300 shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        {/* Navegação por Abas */}
        <div className="flex border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 shrink-0">
          {[
            { id: 'visao', label: 'Visão Geral', icon: <Briefcase size={14} /> },
            {
              id: 'atividades',
              label: `Atividades${atividades.length + tarefasVinculadas.length > 0
                ? ` (${atividades.length + tarefasVinculadas.length})`
                : ''
                }`,
              icon: <Calendar size={14} />,
            },
            {
              id: 'produtos',
              label: `Produtos${itensNormalizados.length > 0 ? ` (${itensNormalizados.length})` : ''}`,
              icon: <Package size={14} />,
            },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 flex items-center justify-center gap-2 py-3 text-xs font-bold uppercase tracking-wide transition-colors border-b-2 
                ${activeTab === tab.id
                  ? 'border-emerald-600 dark:border-emerald-400 text-emerald-700 dark:text-emerald-300 bg-emerald-50/50 dark:bg-emerald-500/10'
                  : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/50'
                }`}
            >
              {tab.icon}
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Conteúdo Scrollável */}
        <div className="flex-1 overflow-y-auto scrollbar-thin scrollbar-thumb-slate-300 dark:scrollbar-thumb-slate-700">
          {renderContent()}
        </div>

        {/* Rodapé */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 flex gap-3">
          <button
            type="button"
            onClick={handleEditClick}
            className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 rounded-xl font-semibold text-sm transition-colors shadow-sm"
          >
            <Pencil size={16} /> Editar
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 bg-white dark:bg-transparent border border-emerald-300 dark:border-emerald-700/70 text-emerald-700 dark:text-emerald-300 rounded-xl font-semibold text-sm hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition-colors"
          >
            Fechar
          </button>
        </div>
      </div>

      {/* Modal de Detalhes de Compra / Pedido Anterior */}
      <Modal
        isOpen={Boolean(pedidoModalSelecionado)}
        onClose={() => setPedidoModalSelecionado(null)}
        title={pedidoModalSelecionado?.titulo || 'Detalhes do Pedido Anterior'}
        icon={<Receipt size={18} />}
        size="md"
        footer={
          <div className="flex items-center justify-between gap-3 w-full">
            <button
              type="button"
              onClick={() => handleBaixarPdfPedido(pedidoModalSelecionado)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
            >
              <FileDown size={15} /> Baixar PDF
            </button>
            <button
              type="button"
              onClick={() => setPedidoModalSelecionado(null)}
              className="px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              Fechar
            </button>
          </div>
        }
      >
        {pedidoModalSelecionado && (
          <div className="space-y-4 text-xs sm:text-sm">
            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60">
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Data</p>
                <p className="font-semibold text-slate-800 dark:text-white mt-0.5">
                  {fmtDateTime(pedidoModalSelecionado.dataCriacao)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Etapa / Status</p>
                <p className="font-semibold text-slate-800 dark:text-white mt-0.5">
                  {pedidoModalSelecionado.status || '—'}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Pagamento</p>
                <p className="font-semibold text-slate-800 dark:text-white uppercase mt-0.5">
                  {pedidoModalSelecionado.formaPagamento || 'Não informado'}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Valor Total</p>
                <p className="font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {fmtMoney(
                    pedidoModalSelecionado.valor ?? pedidoModalSelecionado.valorTotal
                  )}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Itens do Pedido ({itensPedidoModal.length})
              </p>
              {itensPedidoModal.length === 0 ? (
                <p className="text-xs text-slate-400 italic">
                  Nenhum item detalhado registrado neste pedido.
                </p>
              ) : (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 divide-y divide-slate-100 dark:divide-slate-700/50 overflow-hidden">
                  {itensPedidoModal.map((it) => (
                    <div
                      key={it.id}
                      className="p-2.5 flex items-center justify-between gap-2 bg-white dark:bg-slate-900"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-800 dark:text-white truncate">
                          {it.quantidade > 1 ? `${it.quantidade}x ${it.nome}` : it.nome}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {it.tipo} • {fmtMoney(it.precoUnitario)} un.
                        </p>
                      </div>
                      <span className="font-semibold text-slate-900 dark:text-white tabular-nums shrink-0">
                        {fmtMoney(it.subtotal)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {pedidoModalSelecionado.observacoes && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/50">
                <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Observações
                </p>
                <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line">
                  {pedidoModalSelecionado.observacoes}
                </p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}