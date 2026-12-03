/**
 * @fileoverview Página principal do funil de vendas (Negócios) do Nexus Hub.
 *
 * Responsabilidades principais:
 * - Renderizar as visualizações em Kanban (drag-and-drop via `@hello-pangea/dnd` e botões
 *   de movimentação rápida) e Lista ordenável, com KPIs em tempo real, busca textual
 *   e filtro de produtos/serviços mais vendidos.
 * - Gerenciar o modal de criação e edição de negócios com cálculo automático de desconto PIX,
 *   vinculação inteligente de contato/lead (`garantirContatoVinculado`), diagnóstico
 *   automático de histórico comercial (`1.º Pedido` vs. `Recompra`) via `verificarPrimeiroPedido`
 *   e registro de auditoria com `dadosUsuario`.
 * - Exibir atalho de ícone (`ShieldCheck`) para a trilha de auditoria filtrada do negócio
 *   em edição (restrito a administradores).
 * - Integrar o `NegocioDrawer` para inspeção de timeline/follow-ups e o `ModalConfigurarFunil`
 *   para administradores gerenciarem etapas do pipeline.
 *
 * @module pages/Negocios
 */

import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '@/firebase-config';
import { useAuth } from '@/hooks/useAuth';
import { useNegociosKanban } from '@/features/negocios/useNegociosKanban';
import KanbanColumn from '@/features/negocios/KanbanColumn';
import NegocioDrawer from '@/features/negocios/NegocioDrawer';
import { escutarProdutos } from '@/services/produtoService';
import {
  adicionarNegocio,
  atualizarNegocio,
  verificarPrimeiroPedido,
} from '@/services/negocioService';
import { gerarComprovanteVendaPdf } from '@/utils/gerarComprovanteVendaPdf';
import Modal from '@/components/ui/Modal';
import ConfirmModal from '@/components/ui/ConfirmModal';
import SelectProdutos from '@/components/ui/SelectProdutos';
import toast from 'react-hot-toast';
import {
  Plus,
  Briefcase,
  DollarSign,
  TrendingUp,
  Pencil,
  LayoutGrid,
  List,
  Settings,
  UserCheck,
  UserPlus,
  Phone,
  Mail,
  User,
  Filter,
  FileDown,
  Search,
  X,
  Repeat,
  Sparkles,
  ShieldCheck,
} from 'lucide-react';
import { DragDropContext } from '@hello-pangea/dnd';
import ListView from '@/features/negocios/ListView';
import ModalConfigurarFunil from '@/features/negocios/ModalConfigurarFunil';
import { garantirContatoVinculado } from '@/services/negocioContatoService';

/**
 * Hook responsivo para detectar viewports móveis (`< 768px`).
 *
 * @returns {boolean} `true` quando a largura da janela é menor que 768px.
 */
function useIsMobile() {
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  return isMobile;
}

/**
 * Remove todos os caracteres não numéricos de um telefone para comparação segura.
 *
 * @param {string} [tel=''] - Número de telefone formatado ou bruto.
 * @returns {string} Apenas dígitos do telefone.
 */
const normalizarTelefone = (tel = '') => String(tel).replace(/\D/g, '');

/**
 * Verifica se o status informado corresponde a uma etapa ganha/concluída.
 *
 * @param {string} [status=''] - Identificador ou nome da etapa do funil.
 * @returns {boolean}
 */
const ehEtapaGanha = (status = '') => {
  const s = String(status || '').trim().toLowerCase();
  return (
    s === 'ganho' ||
    s === 'ganhos' ||
    s === 'fechado ganho' ||
    s === 'fechado_ganho' ||
    s === 'venda_finalizada' ||
    s === 'concluido' ||
    s.includes('ganh')
  );
};

/**
 * Extrai e normaliza os itens de produtos ou pedidos vinculados a um negócio
 * para cálculo de ranking de mais vendidos e filtragem.
 *
 * @param {Object} negocio - Documento de negócio do Firestore.
 * @returns {Array<{chave: string, nome: string, quantidade: number}>}
 */
const extrairItensDoNegocio = (negocio) => {
  const lista = [];
  if (Array.isArray(negocio.produtos) && negocio.produtos.length > 0) {
    negocio.produtos.forEach((p, idx) => {
      const nome = p?.nome || p?.produto || '';
      const chave = String(p?.id || nome || `prod_${idx}`).trim().toLowerCase();
      if (nome || chave) {
        lista.push({
          chave,
          nome: nome || 'Produto/Serviço',
          quantidade: Number(p?.quantidade) || 1,
        });
      }
    });
  } else if (Array.isArray(negocio.pedidos) && negocio.pedidos.length > 0) {
    negocio.pedidos.forEach((ped, idx) => {
      const nome = ped?.produto || ped?.nome || '';
      const chave = String(ped?.id || nome || `ped_${idx}`).trim().toLowerCase();
      if (nome || chave) {
        lista.push({
          chave,
          nome: nome || 'Produto/Serviço',
          quantidade: Number(ped?.quantidade) || 1,
        });
      }
    });
  }
  return lista;
};

/**
 * Componente principal da tela de Negócios (Pipeline Comercial).
 *
 * @returns {JSX.Element}
 */
export default function Negocios() {
  const navigate = useNavigate();
  const { dadosUsuario, user } = useAuth();
  const isMobile = useIsMobile();

  const roleAtual = String(dadosUsuario?.role || '').trim().toLowerCase();
  const uidAtual = user?.uid || dadosUsuario?.uid || '';
  const isAdmin = roleAtual === 'admin' || roleAtual === 'administrador';
  const isLeitor = roleAtual === 'leitor';

  const [vendedores, setVendedores] = useState([]);

  const {
    negocios,
    loading,
    colunas,
    kpiData,
    handleDragEnd,
    handleMoverBotao,
    handleDeletar,
    isConfirmOpen,
    setIsConfirmOpen,
    confirmarDelecao,
    negocioDetalhes,
    handleOpenDetails,
    handleCloseDetails,
  } = useNegociosKanban(dadosUsuario?.empresaId, roleAtual, uidAtual);

  // Busca por texto e filtro por produto / serviço mais vendido
  const [buscaTexto, setBuscaTexto] = useState('');
  const [filtroProduto, setFiltroProduto] = useState('todos');

  /**
   * Calcula o ranking dos produtos/serviços mais vendidos considerando negócios ganhos.
   */
  const { rankingProdutos, chavesMaisVendidos } = useMemo(() => {
    const mapa = new Map();

    for (const negocio of negocios) {
      if (!ehEtapaGanha(negocio.status)) continue;

      for (const item of extrairItensDoNegocio(negocio)) {
        const atual = mapa.get(item.chave) || {
          chave: item.chave,
          nome: item.nome,
          quantidadeVendida: 0,
          ocorrencias: 0,
        };
        atual.quantidadeVendida += item.quantidade;
        atual.ocorrencias += 1;
        mapa.set(item.chave, atual);
      }
    }

    const ranking = Array.from(mapa.values()).sort(
      (a, b) => b.quantidadeVendida - a.quantidadeVendida || b.ocorrencias - a.ocorrencias
    );

    const topChaves = new Set(ranking.slice(0, 3).map((r) => r.chave));
    return { rankingProdutos: ranking, chavesMaisVendidos: topChaves };
  }, [negocios]);

  const temFiltroAtivo = filtroProduto !== 'todos' || buscaTexto.trim() !== '';

  /**
   * Filtra a lista de negócios por produto/serviço e por termo de busca textual.
   */
  const negociosFiltrados = useMemo(() => {
    const termo = buscaTexto.trim().toLowerCase();

    return negocios.filter((negocio) => {
      const itens = extrairItensDoNegocio(negocio);

      if (filtroProduto !== 'todos') {
        if (!itens.length) return false;
        if (filtroProduto === 'mais-vendidos') {
          if (!itens.some((item) => chavesMaisVendidos.has(item.chave))) return false;
        } else if (!itens.some((item) => item.chave === filtroProduto)) {
          return false;
        }
      }

      if (termo) {
        const tituloStr = String(negocio.titulo || '').toLowerCase();
        const contatoStr = String(negocio.contato || '').toLowerCase();
        const responsavelStr = String(
          negocio.responsavelNome || negocio.vendedorNome || ''
        ).toLowerCase();
        const telefoneStr = String(negocio.telefone || '').toLowerCase();
        const emailStr = String(negocio.email || '').toLowerCase();
        const produtosStr = itens.map((i) => i.nome.toLowerCase()).join(' ');

        const corresponde =
          tituloStr.includes(termo) ||
          contatoStr.includes(termo) ||
          responsavelStr.includes(termo) ||
          telefoneStr.includes(termo) ||
          emailStr.includes(termo) ||
          produtosStr.includes(termo);

        if (!corresponde) return false;
      }

      return true;
    });
  }, [negocios, filtroProduto, buscaTexto, chavesMaisVendidos]);

  /**
   * Aplica o subconjunto filtrado às colunas do Kanban sem perder a estrutura das etapas.
   */
  const colunasFiltradas = useMemo(() => {
    if (!temFiltroAtivo) return colunas;
    const idsPermitidos = new Set(negociosFiltrados.map((n) => n.id));
    return colunas.map((col) => ({
      ...col,
      cards: (col.cards || []).filter((card) => idsPermitidos.has(card.id)),
    }));
  }, [colunas, negociosFiltrados, temFiltroAtivo]);

  const [produtosDisponiveis, setProdutosDisponiveis] = useState([]);
  const [contatosCadastrados, setContatosCadastrados] = useState([]);

  // Estados do Modal de Criação / Edição
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [negocioEditando, setNegocioEditando] = useState(null);
  const [titulo, setTitulo] = useState('');
  const [valor, setValor] = useState('');
  const [formaPagamento, setFormaPagamento] = useState('cartao');
  const [descontoPixPercentual, setDescontoPixPercentual] = useState(5);
  const [status, setStatus] = useState('Aberto');

  const [responsavelId, setResponsavelId] = useState('');

  const [contatoSelecionadoId, setContatoSelecionadoId] = useState('');
  const [contato, setContato] = useState('');
  const [telefone, setTelefone] = useState('');
  const [email, setEmail] = useState('');
  const [diagnosticoPedido, setDiagnosticoPedido] = useState(null);

  const [produtosSelecionados, setProdutosSelecionados] = useState([]);
  const [observacoes, setObservacoes] = useState('');
  const [salvando, setSalvando] = useState(false);

  const [viewMode, setViewMode] = useState(
    () => localStorage.getItem('negocios_view_mode') || 'kanban'
  );
  const [sortConfig, setSortConfig] = useState({ key: 'dataCriacao', direction: 'desc' });
  const [isFunilModalOpen, setIsFunilModalOpen] = useState(false);

  /**
   * Calcula em tempo real o valor bruto, percentual/valor de desconto PIX e total final.
   */
  const resumoFinanceiro = useMemo(() => {
    const bruto = Math.max(0, Number(valor) || 0);
    const percentual =
      formaPagamento === 'pix'
        ? Math.min(100, Math.max(0, Number(descontoPixPercentual) || 0))
        : 0;
    const desconto =
      formaPagamento === 'pix' ? Number((bruto * (percentual / 100)).toFixed(2)) : 0;
    const final = Math.max(0, Number((bruto - desconto).toFixed(2)));
    return { bruto, percentual, desconto, final };
  }, [valor, formaPagamento, descontoPixPercentual]);

  /**
   * Alterna a coluna e a direção de ordenação na visualização em Lista.
   *
   * @param {string} key - Nome do campo para ordenar.
   */
  const handleSort = (key) => {
    setSortConfig((prev) => ({
      key,
      direction: prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc',
    }));
  };

  /**
   * Ordena `negociosFiltrados` conforme `sortConfig` para a `ListView`.
   */
  const sortedNegocios = useMemo(() => {
    const sorted = [...negociosFiltrados];
    sorted.sort((a, b) => {
      let valA = a[sortConfig.key];
      let valB = b[sortConfig.key];

      if (sortConfig.key === 'dataCriacao') {
        valA = valA?.toMillis() || 0;
        valB = valB?.toMillis() || 0;
      } else if (sortConfig.key === 'valor') {
        valA = Number(valA) || 0;
        valB = Number(valB) || 0;
      } else {
        valA = String(valA || '').toLowerCase();
        valB = String(valB || '').toLowerCase();
      }

      if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
      if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
      return 0;
    });
    return sorted;
  }, [negociosFiltrados, sortConfig]);

  useEffect(() => {
    localStorage.setItem('negocios_view_mode', viewMode);
  }, [viewMode]);

  useEffect(() => {
    if (!dadosUsuario?.empresaId) return;
    const unsub = escutarProdutos(dadosUsuario.empresaId, setProdutosDisponiveis);
    return () => unsub();
  }, [dadosUsuario?.empresaId]);

  useEffect(() => {
    if (!dadosUsuario?.empresaId || !isAdmin) {
      setVendedores([]);
      return;
    }

    const q = query(collection(db, 'usuarios'), where('empresaId', '==', dadosUsuario.empresaId));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const users = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        setVendedores(
          users.filter((u) =>
            ['vendedor', 'admin', 'administrador'].includes(
              String(u.role || '').trim().toLowerCase()
            )
          )
        );
      },
      (error) => {
        console.error('Erro ao escutar usuários em Negocios:', error);
      }
    );

    return () => unsub();
  }, [dadosUsuario?.empresaId, isAdmin]);

  useEffect(() => {
    if (!dadosUsuario?.empresaId) return;

    const q = query(collection(db, 'contatos'), where('empresaId', '==', dadosUsuario.empresaId));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const lista = snapshot.docs
          .map((doc) => ({ id: doc.id, ...doc.data() }))
          .sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
        setContatosCadastrados(lista);
      },
      (error) => {
        console.error('Erro ao escutar contatos em Negocios:', error);
      }
    );

    return () => unsub();
  }, [dadosUsuario?.empresaId]);

  /**
   * Identifica automaticamente se os dados digitados ou selecionados correspondem
   * a um contato/cliente já cadastrado na base da empresa (por ID, e-mail, telefone ou nome).
   */
  const contatoCorrespondente = useMemo(() => {
    if (contatoSelecionadoId) {
      return contatosCadastrados.find((c) => c.id === contatoSelecionadoId) || null;
    }

    const emailLimpo = String(email || '').trim().toLowerCase();
    const telLimpo = normalizarTelefone(telefone);
    const nomeLimpo = String(contato || '').trim().toLowerCase();

    if (emailLimpo) {
      const porEmail = contatosCadastrados.find(
        (c) => String(c.email || '').trim().toLowerCase() === emailLimpo
      );
      if (porEmail) return porEmail;
    }

    if (telLimpo.length >= 8) {
      const porTel = contatosCadastrados.find((c) => {
        const telDoc = normalizarTelefone(c.telefone);
        return (
          telDoc &&
          (telDoc === telLimpo || telDoc.endsWith(telLimpo) || telLimpo.endsWith(telDoc))
        );
      });
      if (porTel) return porTel;
    }

    if (nomeLimpo) {
      const porNome = contatosCadastrados.find(
        (c) => String(c.nome || '').trim().toLowerCase() === nomeLimpo
      );
      if (porNome) return porNome;
    }

    return null;
  }, [contatoSelecionadoId, contato, telefone, email, contatosCadastrados]);

  // Consulta no Firestore se o contato correspondente já possui negócios/compras anteriores
  useEffect(() => {
    let ativo = true;

    async function diagnosticarHistoricoContato() {
      const empresaId = dadosUsuario?.empresaId;
      const contatoIdAlvo = contatoCorrespondente?.id || contatoSelecionadoId;

      if (!isFormModalOpen || !empresaId || !contatoIdAlvo) {
        if (ativo) setDiagnosticoPedido(null);
        return;
      }

      try {
        const res = await verificarPrimeiroPedido(empresaId, contatoIdAlvo);
        if (ativo) setDiagnosticoPedido(res);
      } catch (err) {
        console.warn('Falha ao diagnosticar histórico comercial do contato:', err);
        if (ativo) setDiagnosticoPedido(null);
      }
    }

    diagnosticarHistoricoContato();
    return () => {
      ativo = false;
    };
  }, [isFormModalOpen, dadosUsuario?.empresaId, contatoCorrespondente?.id, contatoSelecionadoId]);

  /**
   * Preenche nome, telefone e e-mail ao selecionar um contato cadastrado no dropdown.
   *
   * @param {string} idSelecionado - ID do documento em `contatos`.
   */
  const handleSelecionarContatoExistente = (idSelecionado) => {
    setContatoSelecionadoId(idSelecionado);
    if (!idSelecionado) return;

    const encontrado = contatosCadastrados.find((c) => c.id === idSelecionado);
    if (encontrado) {
      setContato(encontrado.nome || '');
      setTelefone(encontrado.telefone || '');
      setEmail(encontrado.email || '');
    }
  };

  /**
   * Formata valores numéricos em BRL.
   *
   * @param {number} v - Valor monetário.
   * @returns {string}
   */
  const formatarMoeda = (v) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0);

  /**
   * Abre o modal de criação de negócio já posicionado na etapa desejada.
   *
   * @param {string} [stageId='Aberto'] - ID da coluna/etapa inicial.
   */
  const abrirModalCriarComStatus = (stageId = 'Aberto') => {
    if (isLeitor) return;
    setNegocioEditando(null);
    setTitulo('');
    setValor('');
    setFormaPagamento('cartao');
    setDescontoPixPercentual(5);
    setStatus(stageId);
    setResponsavelId(uidAtual);
    setContatoSelecionadoId('');
    setContato('');
    setTelefone('');
    setEmail('');
    setDiagnosticoPedido(null);
    setProdutosSelecionados([]);
    setObservacoes('');
    setIsFormModalOpen(true);
  };

  /**
   * Abre o modal para criação na etapa padrão (`Aberto`).
   */
  const abrirModalCriar = () => abrirModalCriarComStatus('Aberto');

  /**
   * Abre o modal preenchido com os dados de um negócio existente para edição.
   *
   * @param {Object} n - Objeto do negócio a ser editado.
   */
  const handleEditar = (n) => {
    if (isLeitor) return;
    setNegocioEditando(n.id);
    setTitulo(n.titulo || '');
    const brutoInicial =
      n.valorBruto !== undefined && n.valorBruto !== null
        ? n.valorBruto
        : Number(n.valor || 0) + Number(n.valorDesconto || 0);
    setValor(brutoInicial);
    setFormaPagamento(String(n.formaPagamento || 'cartao').toLowerCase());
    setDescontoPixPercentual(n.descontoPixPercentual ?? 5);
    setStatus(n.status || 'Aberto');

    const idResp = n.responsavelId || n.vendedorId || '';
    const vendEncontrado = vendedores.find((v) => v.id === idResp || v.uid === idResp);
    setResponsavelId(
      vendEncontrado ? vendEncontrado.uid || vendEncontrado.id : idResp || uidAtual
    );

    setContatoSelecionadoId(n.contatoId || '');
    setContato(n.contato || '');
    setTelefone(n.telefone || '');
    setEmail(n.email || '');
    setProdutosSelecionados(n.produtos || []);
    setObservacoes(n.observacoes || '');
    setIsFormModalOpen(true);
  };

  /**
   * Fecha o modal de edição/criação e navega para a trilha de auditoria
   * filtrada pelo negócio atualmente em edição.
   *
   * @returns {void}
   */
  const handleVerAuditoriaNegocio = () => {
    if (!negocioEditando) return;
    setIsFormModalOpen(false);
    navigate(
      `/app/auditoria?modulo=negocios&entidadeId=${encodeURIComponent(negocioEditando)}`
    );
  };

  /**
   * Submete o formulário de criação ou atualização de negócio, garantindo o vínculo
   * com `contatos`, classificando entre `primeiro_negocio` e `recompra` e registrando
   * a ação na trilha de auditoria com o usuário autenticado.
   *
   * @async
   * @param {import('react').FormEvent} e
   * @returns {Promise<void>}
   */
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isLeitor) return;
    setSalvando(true);

    try {
      const empresaId = dadosUsuario?.empresaId;
      if (!empresaId) {
        toast.error('Empresa não identificada.');
        return;
      }

      const colunaCorrespondente = (colunas || []).find(
        (col) =>
          String(col.id).toLowerCase() === String(status || '').trim().toLowerCase() ||
          String(col.titulo).toLowerCase() === String(status || '').trim().toLowerCase()
      );

      const statusNormalizado =
        colunaCorrespondente?.id || (colunas?.[0]?.id ?? status) || 'prospeccao';

      const nomeContatoFinal = String(contato || '').trim() || String(titulo || '').trim();
      const telefoneFinal = String(telefone || '').trim();
      const emailFinal = String(email || '').trim();
      const observacoesFinal = String(observacoes || '').trim();
      const jaExiste = Boolean(contatoCorrespondente);

      const resultadoContato = await garantirContatoVinculado({
        empresaId,
        contatoIdSelecionado: contatoCorrespondente?.id || contatoSelecionadoId || null,
        nomeContato: nomeContatoFinal,
        telefone: telefoneFinal,
        email: emailFinal,
        telefoneOuEmail: telefoneFinal || emailFinal,
        observacoes: observacoesFinal,
        tipo: jaExiste ? 'cliente' : 'lead',
      });

      const contatoId =
        typeof resultadoContato === 'string'
          ? resultadoContato
          : resultadoContato?.contatoId || contatoCorrespondente?.id || null;

      // Diagnostica o histórico real do contato no Firestore caso já exista ou tenha sido vinculado
      const diagnosticoFinal = contatoId
        ? await verificarPrimeiroPedido(empresaId, contatoId)
        : {
            ehPrimeiroPedido: !jaExiste,
            quantidadeNegocios: 0,
            jaEhCliente: false,
            tipoNegocio: jaExiste ? 'recompra' : 'primeiro_negocio',
          };

      const responsavelIdFinal = isAdmin ? responsavelId || uidAtual : uidAtual;
      const responsavelSelecionado = vendedores.find(
        (v) => v.id === responsavelIdFinal || v.uid === responsavelIdFinal
      );
      const responsavelNomeFinal =
        responsavelSelecionado?.nome ||
        responsavelSelecionado?.displayName ||
        dadosUsuario?.nome ||
        dadosUsuario?.displayName ||
        dadosUsuario?.email ||
        'Vendedor';

      const dados = {
        titulo,
        valor: resumoFinanceiro.final,
        valorBruto: resumoFinanceiro.bruto,
        formaPagamento,
        descontoPixPercentual: resumoFinanceiro.percentual,
        valorDesconto: resumoFinanceiro.desconto,
        status: statusNormalizado,
        tipoNegocio: diagnosticoFinal.tipoNegocio,
        ehPrimeiroPedido: diagnosticoFinal.ehPrimeiroPedido,
        contato: nomeContatoFinal,
        telefone: telefoneFinal,
        email: emailFinal,
        observacoes: observacoesFinal,
        contatoExistente: jaExiste,
        produtos: produtosSelecionados,
        pedidos: produtosSelecionados,
        responsavelId: responsavelIdFinal,
        responsavelNome: responsavelNomeFinal,
        vendedorId: responsavelIdFinal,
        vendedorNome: responsavelNomeFinal,
        ...(contatoId ? { contatoId } : {}),
      };

      // Repassa dadosUsuario para identificar o autor real na coleção audit_logs
      const res = negocioEditando
        ? await atualizarNegocio(negocioEditando, dados, dadosUsuario)
        : await adicionarNegocio(dados, empresaId, dadosUsuario);

      if (res.sucesso) {
        toast.success(
          negocioEditando
            ? 'Atualizado!'
            : !diagnosticoFinal.ehPrimeiroPedido
              ? 'Recompra registrada e vinculada ao cliente!'
              : jaExiste
                ? '1.º pedido criado e vinculado ao contato existente!'
                : 'Negócio criado e novo lead cadastrado!'
        );
        setIsFormModalOpen(false);
      } else {
        toast.error(res.erro);
      }
    } finally {
      setSalvando(false);
    }
  };

  const modalInputClass =
    'w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900/80 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-all';

  return (
    <div className="w-full h-full flex flex-col overflow-hidden bg-slate-50/70 dark:bg-slate-950 text-left transition-colors">
      {/* 1. ÁREA FIXA SUPERIOR */}
      <div className="shrink-0 px-4 sm:px-6 lg:px-7 py-3.5 sm:py-4 bg-white dark:bg-[#0b192c] border-b border-slate-200/80 dark:border-slate-800/90 z-10 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-lg bg-emerald-600 dark:bg-emerald-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0 shadow-2xs">
              <Briefcase size={18} />
            </span>
            <div className="flex flex-col min-w-0">
              <h1 className="text-lg sm:text-xl font-bold !text-slate-900 dark:!text-white leading-tight truncate m-0">
                Negócios
              </h1>
              <div className="flex items-center gap-2 flex-wrap mt-0.5">
                <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  Arraste os cards ou use as setas para avançar etapas
                </span>
                <span className="text-slate-300 dark:text-slate-700">•</span>
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {negociosFiltrados.length}{' '}
                  {negociosFiltrados.length === 1 ? 'negócio no funil' : 'negócios no funil'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap mr-0.5">
            <div className="flex bg-slate-100 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-all ${
                  viewMode === 'kanban'
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/30 shadow-2xs'
                    : 'border border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutGrid size={15} /> Kanban
              </button>
              <button
                type="button"
                onClick={() => setViewMode('lista')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-all ${
                  viewMode === 'lista'
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/30 shadow-2xs'
                    : 'border border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <List size={15} /> Lista
              </button>
            </div>

            {!isLeitor && (
              <button
                type="button"
                onClick={abrirModalCriar}
                className="bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 px-4 py-2 rounded-lg font-semibold flex items-center gap-1.5 shadow-2xs text-xs sm:text-sm transition-colors"
              >
                <Plus size={16} /> Novo Negócio
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => setIsFunilModalOpen(true)}
                className="bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 px-3.5 py-2 rounded-lg font-semibold flex items-center gap-1.5 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm transition-colors shadow-2xs"
                title="Configurar etapas do funil"
              >
                <Settings size={15} /> Etapas
              </button>
            )}
          </div>
        </div>

        {/* KPIs + Busca + Filtro por Produto / Serviço */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 flex-1 min-w-[280px] max-w-2xl">
            <KPICard
              title="Em Aberto"
              value={formatarMoeda(kpiData.totalAberto)}
              icon={<Briefcase size={16} />}
              color="emerald"
            />
            <KPICard
              title="Ganhos"
              value={formatarMoeda(kpiData.totalGanho)}
              icon={<TrendingUp size={16} />}
              color="emeraldStrong"
            />
            <KPICard
              title="Perdidos"
              value={formatarMoeda(kpiData.totalPerdido)}
              icon={<DollarSign size={16} />}
              color="red"
            />
          </div>

          <div className="flex items-center gap-2.5 flex-wrap flex-1 justify-end min-w-[260px]">
            {/* Campo de Busca Rápida */}
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              />
              <input
                type="text"
                value={buscaTexto}
                onChange={(e) => setBuscaTexto(e.target.value)}
                placeholder="Buscar negócio, cliente, vendedor..."
                aria-label="Buscar negócios"
                className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-colors"
              />
              {buscaTexto && (
                <button
                  type="button"
                  onClick={() => setBuscaTexto('')}
                  aria-label="Limpar busca"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            {/* Filtro por Produto / Serviço */}
            <div className="flex items-center gap-1.5 shrink-0">
              <Filter size={14} className="text-slate-400 shrink-0" />
              <select
                value={filtroProduto}
                onChange={(e) => setFiltroProduto(e.target.value)}
                aria-label="Filtrar por produto ou serviço mais vendido"
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-colors"
              >
                <option value="todos">Todos os produtos / serviços</option>
                {rankingProdutos.length > 0 && (
                  <option value="mais-vendidos">Mais vendidos (Top 3)</option>
                )}
                {rankingProdutos.map((item, idx) => (
                  <option key={item.chave} value={item.chave}>
                    {idx < 3 ? `★ ${item.nome}` : item.nome} ({item.quantidadeVendida} un.)
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* 2. KANBAN / LISTA */}
      <div className="flex-1 min-h-0 overflow-auto scrollbar-thin bg-[#f9fafb] dark:bg-slate-950/60">
        {loading ? (
          <div className="flex items-center justify-center h-64">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600 dark:border-emerald-400" />
          </div>
        ) : viewMode === 'kanban' ? (
          <DragDropContext onDragEnd={isLeitor || temFiltroAtivo ? () => {} : handleDragEnd}>
            <div className="flex flex-col md:flex-row w-full min-h-full items-stretch">
              {colunasFiltradas.map((coluna, index) => (
                <KanbanColumn
                  key={coluna.id}
                  coluna={coluna}
                  negocios={coluna.cards}
                  isMobile={isMobile}
                  onOpenDetails={handleOpenDetails}
                  onMoveStage={isLeitor ? undefined : handleMoverBotao}
                  onEdit={isLeitor ? undefined : handleEditar}
                  onDelete={isLeitor ? undefined : handleDeletar}
                  onQuickCreate={isLeitor ? undefined : abrirModalCriarComStatus}
                  columnIndex={index}
                />
              ))}
            </div>
          </DragDropContext>
        ) : (
          <ListView
            negocios={sortedNegocios}
            onEdit={isLeitor ? undefined : handleEditar}
            onDelete={isLeitor ? undefined : handleDeletar}
            onOpenDetails={handleOpenDetails}
            sortConfig={sortConfig}
            onSort={handleSort}
          />
        )}
      </div>

      <NegocioDrawer
        negocio={negocioDetalhes}
        isOpen={!!negocioDetalhes}
        onClose={handleCloseDetails}
        onEdit={isLeitor ? undefined : handleEditar}
      />

      <Modal
        isOpen={isFormModalOpen}
        onClose={() => setIsFormModalOpen(false)}
        title={negocioEditando ? 'Editar Negócio' : 'Novo Negócio'}
        icon={<Pencil size={18} />}
        size="lg"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3 w-full">
            <button
              type="button"
              onClick={() =>
                gerarComprovanteVendaPdf(
                  {
                    titulo,
                    status,
                    contato: String(contato || '').trim() || String(titulo || '').trim(),
                    telefone,
                    email,
                    produtos: produtosSelecionados,
                    pedidos: produtosSelecionados,
                    formaPagamento,
                    valorBruto: resumoFinanceiro.bruto,
                    descontoPixPercentual: resumoFinanceiro.percentual,
                    valorDesconto: resumoFinanceiro.desconto,
                    valor: resumoFinanceiro.final,
                    observacoes,
                    responsavelNome:
                      vendedores.find((v) => v.id === responsavelId || v.uid === responsavelId)
                        ?.nome ||
                      dadosUsuario?.nome ||
                      'Vendedor',
                  },
                  dadosUsuario?.empresaNome || 'Nexus Hub'
                )
              }
              className="px-3.5 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 transition-colors"
            >
              <FileDown size={15} /> Comprovante PDF
            </button>

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setIsFormModalOpen(false)}
                className="px-4 py-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700/70 bg-white dark:bg-transparent hover:bg-emerald-50 dark:hover:bg-emerald-500/10 rounded-lg transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                form="form-negocio"
                disabled={salvando}
                className="px-4 py-2 text-sm bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 rounded-lg font-semibold transition-colors disabled:opacity-60"
              >
                {salvando ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </div>
        }
      >
        <form id="form-negocio" onSubmit={handleSubmit} className="space-y-4 pb-16">
          {/* Cabeçalho da seção com atalho discreto de ícone para Auditoria na edição */}
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Dados do Negócio
            </span>

            {isAdmin && negocioEditando && (
              <button
                type="button"
                onClick={handleVerAuditoriaNegocio}
                title="Ver auditoria deste negócio"
                aria-label="Ver auditoria deste negócio"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 hover:text-emerald-600 hover:border-emerald-200 hover:bg-emerald-50 dark:text-slate-400 dark:hover:text-emerald-300 dark:hover:border-emerald-500/30 dark:hover:bg-emerald-500/15 transition-colors"
              >
                <ShieldCheck size={15} />
              </button>
            )}
          </div>

          {/* Dados do Negócio */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Título do Negócio *
              </label>
              <input
                type="text"
                value={titulo}
                onChange={(e) => setTitulo(e.target.value)}
                placeholder="Ex: Fornecimento BioBac"
                className={modalInputClass}
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Valor Bruto (R$) *
              </label>
              <input
                type="number"
                step="0.01"
                value={valor}
                onChange={(e) => setValor(e.target.value)}
                placeholder="0,00"
                className={modalInputClass}
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Etapa / Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className={modalInputClass}
              >
                {colunas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.titulo}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Forma de Pagamento e Desconto PIX */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Forma de Pagamento *
                </label>
                <select
                  value={formaPagamento}
                  onChange={(e) => setFormaPagamento(e.target.value)}
                  className={modalInputClass}
                >
                  <option value="cartao">Cartão</option>
                  <option value="boleto">Boleto</option>
                  <option value="pix">PIX (com desconto)</option>
                </select>
              </div>

              {formaPagamento === 'pix' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Desconto PIX (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={descontoPixPercentual}
                    onChange={(e) => setDescontoPixPercentual(e.target.value)}
                    placeholder="Ex: 5"
                    className={modalInputClass}
                  />
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400">Valor Bruto: </span>
                <strong className="text-slate-800 dark:text-slate-200">
                  {formatarMoeda(resumoFinanceiro.bruto)}
                </strong>
              </div>

              {formaPagamento === 'pix' && (
                <div>
                  <span className="text-emerald-700 dark:text-emerald-400">
                    Desconto PIX ({resumoFinanceiro.percentual}%):{' '}
                  </span>
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    - {formatarMoeda(resumoFinanceiro.desconto)}
                  </strong>
                </div>
              )}

              <div>
                <span className="text-slate-500 dark:text-slate-400">Total Final: </span>
                <strong className="text-sm text-emerald-700 dark:text-emerald-400">
                  {formatarMoeda(resumoFinanceiro.final)}
                </strong>
              </div>
            </div>
          </div>

          {/* Seleção de Responsável (Apenas Admin) */}
          {isAdmin && (
            <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Vendedor Responsável
              </label>
              <select
                value={responsavelId}
                onChange={(e) => setResponsavelId(e.target.value)}
                className={modalInputClass}
              >
                <option value="">Selecione um responsável...</option>
                {vendedores.map((v) => {
                  const valorOpcao = v.uid || v.id;
                  return (
                    <option key={v.id} value={valorOpcao}>
                      {v.nome || v.email} ({v.role})
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          {/* Informações do Contato / Cliente + Diagnóstico de Histórico */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Contato / Cliente
              </label>

              <div className="flex items-center gap-1.5 flex-wrap">
                {contatoCorrespondente ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30">
                      <UserCheck size={13} />
                      Já cadastrado ({contatoCorrespondente.nome})
                    </span>

                    {diagnosticoPedido && (
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                          !diagnosticoPedido.ehPrimeiroPedido
                            ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                            : 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30'
                        }`}
                      >
                        {!diagnosticoPedido.ehPrimeiroPedido ? (
                          <>
                            <Repeat size={12} />
                            Recompra (
                            {diagnosticoPedido.quantidadeNegocios > 0
                              ? `${diagnosticoPedido.quantidadeNegocios} ${
                                  diagnosticoPedido.quantidadeNegocios === 1
                                    ? 'negócio anterior'
                                    : 'negócios anteriores'
                                }`
                              : 'Cliente recorrente'}
                            )
                          </>
                        ) : (
                          <>
                            <Sparkles size={12} />
                            1.º Pedido deste contato
                          </>
                        )}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                    <UserPlus size={13} />
                    Novo contato (será criado como lead • 1.º Pedido)
                  </span>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Selecionar Contato / Cliente Existente
              </label>
              <select
                value={contatoSelecionadoId}
                onChange={(e) => handleSelecionarContatoExistente(e.target.value)}
                className={modalInputClass}
              >
                <option value="">— Novo contato ou buscar por nome/telefone/e-mail —</option>
                {contatosCadastrados.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                    {c.empresa ? ` • ${c.empresa}` : ''}
                    {c.telefone ? ` (${c.telefone})` : ''}
                    {c.status ? ` [${c.status}]` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  <User size={13} /> Nome do Contato
                </label>
                <input
                  type="text"
                  value={contato}
                  onChange={(e) => {
                    setContato(e.target.value);
                    if (contatoSelecionadoId) setContatoSelecionadoId('');
                  }}
                  placeholder="Nome do cliente ou lead"
                  className={modalInputClass}
                />
              </div>

              <div>
                <label className="flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  <Phone size={13} /> Telefone
                </label>
                <input
                  type="text"
                  value={telefone}
                  onChange={(e) => {
                    setTelefone(e.target.value);
                    if (contatoSelecionadoId) setContatoSelecionadoId('');
                  }}
                  placeholder="(75) 99999-9999"
                  className={modalInputClass}
                />
              </div>

              <div>
                <label className="flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  <Mail size={13} /> E-mail
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (contatoSelecionadoId) setContatoSelecionadoId('');
                  }}
                  placeholder="cliente@empresa.com"
                  className={modalInputClass}
                />
              </div>
            </div>
          </div>

          {/* Produtos em Verde Esmeralda */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-2">
              Produtos
            </label>
            <div className="[&_[class*='bg-blue-50']]:!bg-emerald-50/80 dark:[&_[class*='bg-blue-50']]:!bg-emerald-500/15 [&_[class*='bg-blue-100']]:!bg-emerald-100 dark:[&_[class*='bg-blue-100']]:!bg-emerald-500/20 [&_[class*='border-blue-']]:!border-emerald-200 dark:[&_[class*='border-blue-']]:!border-emerald-500/30 [&_[class*='text-blue-']]:!text-emerald-700 dark:[&_[class*='text-blue-']]:!text-emerald-300">
              <SelectProdutos
                produtos={produtosDisponiveis}
                produtosSelecionados={produtosSelecionados}
                onAdicionar={(p) => {
                  if (!produtosSelecionados.find((x) => x.id === p.id)) {
                    setProdutosSelecionados([...produtosSelecionados, p]);
                    setValor((v) => Number(v) + Number(p.preco));
                  }
                }}
                onRemover={(id, p) => {
                  setProdutosSelecionados(produtosSelecionados.filter((x) => x.id !== id));
                  setValor((v) => Math.max(0, Number(v) - Number(p)));
                }}
              />
            </div>
          </div>

          {/* Observações */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Observações
            </label>
            <textarea
              rows={3}
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              placeholder="Detalhes do pedido, condições negociadas ou observações do atendimento..."
              className={`${modalInputClass} resize-y min-h-[76px]`}
            />
          </div>
        </form>
      </Modal>

      <ConfirmModal
        isOpen={isConfirmOpen}
        onClose={() => setIsConfirmOpen(false)}
        onConfirm={confirmarDelecao}
        message="Excluir este negócio?"
      />

      <ModalConfigurarFunil
        isOpen={isFunilModalOpen}
        onClose={() => setIsFunilModalOpen(false)}
        empresaId={dadosUsuario?.empresaId}
      />
    </div>
  );
}

/**
 * Cartão compacto de indicador financeiro (KPI) exibido no cabeçalho da tela de Negócios.
 *
 * @param {Object} props
 * @param {string} props.title - Rótulo do indicador (`Em Aberto`, `Ganhos`, `Perdidos`).
 * @param {string} props.value - Valor monetário formatado.
 * @param {JSX.Element} props.icon - Ícone exibido à direita.
 * @param {'emerald'|'emeraldStrong'|'red'} props.color - Esquema semântico de cores.
 * @returns {JSX.Element}
 */
function KPICard({ title, value, icon, color }) {
  const styles = {
    emerald: {
      badge:
        'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25',
      value: 'text-slate-900 dark:text-white',
    },
    emeraldStrong: {
      badge:
        'bg-emerald-100/90 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border border-emerald-300/70 dark:border-emerald-500/30',
      value: 'text-emerald-700 dark:text-emerald-400',
    },
    red: {
      badge:
        'bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 border border-red-200/70 dark:border-red-500/25',
      value: 'text-red-600 dark:text-red-400',
    },
  };

  const current = styles[color] || styles.emerald;

  return (
    <div className="bg-white dark:bg-slate-900/80 rounded-xl border border-slate-200/90 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between gap-2.5 shadow-2xs min-w-0">
      <div className="min-w-0">
        <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate m-0">
          {title}
        </p>
        <p
          className={`text-sm sm:text-base font-bold tabular-nums truncate mt-0.5 m-0 ${current.value}`}
        >
          {value}
        </p>
      </div>
      <div className={`p-2 rounded-lg shrink-0 flex items-center justify-center ${current.badge}`}>
        {icon}
      </div>
    </div>
  );
}