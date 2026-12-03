/**
 * @fileoverview Página principal de gestão de Contatos (Leads e Clientes) do Nexus Hub.
 *
 * Responsabilidades principais:
 * - Listar, filtrar (Todos, Leads, Clientes) e paginar os contatos da empresa em tempo real.
 * - Destacar visualmente leads novos (`Novo Lead`) e clientes com solicitações de recompra
 *   (`Novo Pedido`), emitindo alerta sonoro e toast quando surge nova demanda.
 * - Permitir criação, edição, exclusão, assunção de atendimento e importação em lote via CSV ou PDF,
 *   preservando o status/perfil de cliente em contatos já convertidos.
 *
 * @module pages/Contatos
 */

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useSearchParams, useLocation } from 'react-router-dom';
import ModalImportarContatosCsv from '@/features/negocios/ModalImportarContatosCsv';
import ModalImportarContatosPdf from '@/features/negocios/ModalImportarContatosPdf';
import { useAuth } from '@/hooks/useAuth';
import {
  escutarContatos,
  adicionarContato,
  atualizarContato,
  deletarContato,
  assumirAtendimentoContato,
  normalizarTelefoneSemDDI,
} from '@/services/contatoService';
import ConfirmModal from '@/components/ui/ConfirmModal';
import PageHeader from '@/components/ui/PageHeader';
import ModalContatoForm from '@/features/negocios/ModalContatoForm';
import toast from 'react-hot-toast';
import {
  Plus,
  Search,
  Users,
  UserCheck,
  Pencil,
  Trash2,
  X,
  Mail,
  Phone,
  Building2,
  ChevronLeft,
  ChevronRight,
  Tag,
  FileSpreadsheet,
  FileText,
} from 'lucide-react';
import { FaWhatsapp } from 'react-icons/fa';

/**
 * Opções disponíveis para quantidade de registros por página na tabela.
 * @type {number[]}
 */
const OPCOES_ITENS_POR_PAGINA = [10, 25, 50, 100];

/**
 * Classes padrão para botões principais e secundários alinhados à altura `h-9` dos controles.
 */
const BOTAO_PRIMARIO_CLASS =
  'h-9 px-3.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 ' +
  'bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 ' +
  'text-white dark:text-slate-950 transition-colors shadow-2xs shrink-0 cursor-pointer';

const BOTAO_SECUNDARIO_CLASS =
  'h-9 px-3.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 ' +
  'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 ' +
  'text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 ' +
  'transition-colors shadow-2xs shrink-0 cursor-pointer';

/**
 * Remove todos os caracteres não numéricos de uma string.
 *
 * @param {string} [valor=''] - Texto contendo dígitos e máscaras.
 * @returns {string} Sequência contendo apenas dígitos.
 */
function somenteDigitos(valor = '') {
  return String(valor || '').replace(/\D/g, '');
}

/**
 * Aplica máscara padrão de CPF (`000.000.000-00`).
 *
 * @param {string} [valor=''] - CPF bruto ou parcialmente formatado.
 * @returns {string} CPF formatado.
 */
function formatarCpf(valor = '') {
  const d = somenteDigitos(valor).slice(0, 11);
  return d
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
}

/**
 * Aplica máscara padrão de CNPJ (`00.000.000/0000-00`).
 *
 * @param {string} [valor=''] - CNPJ bruto ou parcialmente formatado.
 * @returns {string} CNPJ formatado.
 */
function formatarCnpj(valor = '') {
  const d = somenteDigitos(valor).slice(0, 14);
  return d
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d{1,2})$/, '$1-$2');
}

/**
 * Formata CPF ou CNPJ de acordo com o tipo de pessoa (`PF` ou `PJ`).
 *
 * @param {string} [valor=''] - Documento numérico ou mascarado.
 * @param {'PF'|'PJ'} [tipoPessoa='PF'] - Tipo de cadastro fiscal.
 * @returns {string} Documento formatado.
 */
function formatarDocumentoPorTipo(valor = '', tipoPessoa = 'PF') {
  return tipoPessoa === 'PJ' ? formatarCnpj(valor) : formatarCpf(valor);
}

/**
 * Formata números de telefone brasileiros (10 ou 11 dígitos) removendo DDI `55` quando presente.
 *
 * @param {string} telefone - Número bruto ou com DDI.
 * @returns {string} Telefone no formato `(DD) 99999-9999` ou `(DD) 9999-9999`.
 */
function formatarTelefoneExibicao(telefone) {
  let limpo = somenteDigitos(telefone);
  if ((limpo.length === 12 || limpo.length === 13) && limpo.startsWith('55')) {
    limpo = limpo.slice(2);
  }
  limpo = limpo.slice(0, 11);
  if (!limpo) return '';

  if (limpo.length >= 11) {
    return `(${limpo.slice(0, 2)}) ${limpo.slice(2, 7)}-${limpo.slice(7, 11)}`;
  }
  if (limpo.length === 10) {
    return `(${limpo.slice(0, 2)}) ${limpo.slice(2, 6)}-${limpo.slice(6, 10)}`;
  }
  return limpo;
}

/**
 * Infere a etiqueta do canal de origem do contato (`WhatsApp`, `Instagram`, `Telegram` ou `Outro`).
 *
 * @param {Object} [dados={}] - Documento do contato.
 * @returns {'WhatsApp'|'Instagram'|'Telegram'|'Outro'} Rótulo normalizado do canal.
 */
function detectarEtiquetaMeioContato(dados = {}) {
  const meioExplicito = String(dados.meioContato || dados.canal || dados.origem || '')
    .trim()
    .toLowerCase();

  if (meioExplicito === 'whatsapp' || meioExplicito === 'wpp' || meioExplicito === 'zap') {
    return 'WhatsApp';
  }
  if (meioExplicito === 'instagram' || meioExplicito === 'ig') {
    return 'Instagram';
  }
  if (meioExplicito === 'telegram' || meioExplicito === 'tg') {
    return 'Telegram';
  }

  const textoContexto = [
    dados.meioContato,
    dados.canal,
    dados.origem,
    dados.observacoes,
    dados.anotacoes,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/\b(whatsapp|wpp|whats|zap)\b/.test(textoContexto)) return 'WhatsApp';
  if (/\b(instagram|insta|ig)\b/.test(textoContexto)) return 'Instagram';
  if (/\b(telegram|tg|t\.me)\b/.test(textoContexto)) return 'Telegram';

  return 'Outro';
}

/**
 * Retorna as classes Tailwind correspondentes à badge do canal de contato.
 *
 * @param {string} etiqueta - Nome do canal (`WhatsApp`, `Instagram`, `Telegram`, `Outro`).
 * @returns {string} Classes CSS.
 */
function classeEtiquetaCanal(etiqueta) {
  switch (etiqueta) {
    case 'WhatsApp':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30';
    case 'Instagram':
      return 'bg-pink-50 text-pink-700 border-pink-200 dark:bg-pink-500/15 dark:text-pink-300 dark:border-pink-500/30';
    case 'Telegram':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

/**
 * Remove prefixos automáticos de origem WhatsApp das observações para exibição limpa.
 *
 * @param {string} observacoes - Texto bruto das observações.
 * @returns {string}
 */
function limparObservacoes(observacoes) {
  return String(observacoes || '')
    .replace(/^Interesse via WhatsApp:\s*/i, '')
    .trim();
}

/**
 * Trunca o texto de observações para caber na célula da tabela com tooltip completo.
 *
 * @param {string} observacoes - Texto das observações.
 * @param {number} [limite=22] - Quantidade máxima de caracteres antes de truncar.
 * @returns {string}
 */
function resumirObservacoes(observacoes, limite = 22) {
  const texto = limparObservacoes(observacoes);
  if (!texto) return '-';
  if (texto.length <= limite) return texto;
  return `${texto.slice(0, limite).trimEnd()}...`;
}

/**
 * Resume endereços de e-mail exibindo a parte local truncada na tabela.
 *
 * @param {string} email - Endereço de e-mail completo.
 * @param {number} [limite=20] - Limite de caracteres.
 * @returns {string}
 */
function resumirEmail(email, limite = 20) {
  const texto = String(email || '').trim();
  if (!texto) return '-';
  const parteLocal = texto.split('@')[0] || texto;
  if (parteLocal.length <= limite) return parteLocal;
  return `${parteLocal.slice(0, limite).trimEnd()}...`;
}

/**
 * Gera link `https://wa.me/...` com mensagem inicial personalizada para o contato.
 *
 * @param {string} telefone - Telefone do contato.
 * @param {string} nome - Nome do contato para saudação.
 * @returns {string|null} URL válida do WhatsApp ou `null` se o número for inválido.
 */
function gerarLinkWhatsApp(telefone, nome) {
  const limpo = normalizarTelefoneSemDDI(telefone);
  if (!limpo || limpo.length < 10) return null;
  const numeroComDdi = limpo.startsWith('55') ? limpo : `55${limpo}`;
  const texto = encodeURIComponent(`Olá${nome ? `, ${nome}` : ''}! Tudo bem?`);
  return `https://wa.me/${numeroComDdi}?text=${texto}`;
}

/**
 * Classifica o registro entre `'cliente'` e `'lead'` avaliando múltiplos campos legados e atuais.
 *
 * @param {Object} contato - Documento do contato.
 * @returns {'cliente'|'lead'}
 */
function classificarContato(contato) {
  const candidatos = [
    contato?.tipo,
    contato?.status,
    contato?.categoria,
    contato?.perfil,
    contato?.estagio,
    contato?.etapa,
    contato?.fase,
  ]
    .filter(Boolean)
    .map((v) => String(v).trim().toLowerCase());

  const ehCliente = candidatos.some(
    (val) =>
      val === 'cliente' ||
      val === 'clientes' ||
      val === 'client' ||
      val.startsWith('cliente ')
  );

  return ehCliente ? 'cliente' : 'lead';
}

/**
 * Extrai o timestamp em milissegundos de criação do contato para ordenação cronológica.
 *
 * @param {Object} contato - Documento do contato.
 * @returns {number} Timestamp em milissegundos.
 */
function obterTimestampContato(contato) {
  const bruto =
    contato?.criadoEm ??
    contato?.createdAt ??
    contato?.criado_em ??
    contato?.created_at ??
    contato?.dataCriacao ??
    contato?.timestamp;

  if (!bruto) {
    return obterVisualStatusContato(contato).ehNovoLead ? Date.now() : 0;
  }
  if (typeof bruto?.toMillis === 'function') return bruto.toMillis();
  if (typeof bruto?.seconds === 'number') {
    return bruto.seconds * 1000 + Math.floor((bruto.nanoseconds || 0) / 1e6);
  }
  if (bruto instanceof Date) return bruto.getTime();
  if (typeof bruto === 'number') return bruto;

  const parsed = new Date(bruto).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Resolve metadados visuais (rótulo, classes e flags) para a badge de status do contato.
 *
 * @param {Object} contato - Documento do contato.
 * @returns {{ehCliente: boolean, ehNovoLead: boolean, labelStatus: string, classeStatus: string}}
 */
function obterVisualStatusContato(contato) {
  const categoria = classificarContato(contato);
  const status = String(contato?.status || '').trim().toLowerCase();

  if (categoria === 'cliente') {
    return {
      ehCliente: true,
      ehNovoLead: false,
      labelStatus: 'Cliente',
      classeStatus:
        'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30',
    };
  }

  if (status === 'em atendimento' || status === 'em_atendimento') {
    return {
      ehCliente: false,
      ehNovoLead: false,
      labelStatus: 'Em Atendimento',
      classeStatus:
        'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    };
  }

  const ehNovo =
    status === '' ||
    status === 'novo' ||
    status === 'novo_lead' ||
    status === 'novo lead';

  if (ehNovo) {
    return {
      ehCliente: false,
      ehNovoLead: true,
      labelStatus: 'Novo Lead',
      classeStatus:
        'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30',
    };
  }

  const label =
    status === 'lead' || status === 'leads' ? 'Lead' : contato.status || 'Lead';

  return {
    ehCliente: false,
    ehNovoLead: false,
    labelStatus: label,
    classeStatus:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  };
}

/**
 * Indica se um contato classificado como cliente possui sinalização pendente de novo pedido/recompra.
 *
 * @param {Object} [contato={}] - Documento do contato.
 * @returns {boolean}
 */
function clienteTemNovoPedido(contato = {}) {
  if (classificarContato(contato) !== 'cliente') return false;

  return Boolean(
    contato.novoPedidoCliente ||
    contato.recompraPendente ||
    contato.solicitouNovaCompra ||
    String(contato.flagAlerta || '').toLowerCase() === 'novo_pedido' ||
    contato.novoPedidoEm
  );
}

/**
 * Emite um alerta sonoro curto via Web Audio API quando chega um novo pedido de cliente.
 *
 * @returns {void}
 */
function tocarAlertaNovoPedido() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const agora = ctx.currentTime;

    [880, 1174.66].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, agora + idx * 0.14);
      gain.gain.setValueAtTime(0.08, agora + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.0001, agora + idx * 0.14 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(agora + idx * 0.14);
      osc.stop(agora + idx * 0.14 + 0.19);
    });
  } catch {
    // Ignora bloqueio de autoplay do navegador se não houve interação prévia
  }
}

/**
 * Obtém o timestamp em milissegundos da última sinalização de novo pedido para ordenação prioritária.
 *
 * @param {Object} contato - Documento do contato.
 * @returns {number} Timestamp em milissegundos.
 */
function obterTimestampNovoPedido(contato) {
  const bruto =
    contato?.novoPedidoEm ??
    contato?.ultimaInteracaoEm ??
    contato?.atualizadoEm ??
    contato?.updatedAt;

  if (!bruto) return obterTimestampContato(contato);
  if (typeof bruto?.toMillis === 'function') return bruto.toMillis();
  if (typeof bruto?.seconds === 'number') {
    return bruto.seconds * 1000 + Math.floor((bruto.nanoseconds || 0) / 1e6);
  }
  if (bruto instanceof Date) return bruto.getTime();
  if (typeof bruto === 'number') return bruto;

  const parsed = new Date(bruto).getTime();
  return Number.isNaN(parsed) ? obterTimestampContato(contato) : parsed;
}

/**
 * Componente principal da página de Contatos (Leads e Clientes).
 *
 * @returns {JSX.Element}
 */
export default function Contatos() {
  const { dadosUsuario, user } = useAuth();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const ehAdmin = ['admin', 'administrador'].includes(
    String(dadosUsuario?.role || dadosUsuario?.cargo || dadosUsuario?.perfil || '')
      .trim()
      .toLowerCase()
  );
  const uidAtual = user?.uid || dadosUsuario?.uid || '';

  const [contatos, setContatos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isImportCsvOpen, setIsImportCsvOpen] = useState(false);
  const [isImportPdfOpen, setIsImportPdfOpen] = useState(false);
  const [contatoParaEditar, setContatoParaEditar] = useState(null);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [idParaDeletar, setIdParaDeletar] = useState(null);
  const [busca, setBusca] = useState('');
  const [paginaAtual, setPaginaAtual] = useState(1);
  const [itensPorPagina, setItensPorPagina] = useState(10);
  const [filtro, setFiltro] = useState(searchParams.get('tipo') || 'todos');
  const [assumindoId, setAssumindoId] = useState(null);

  const rowRefs = useRef(new Map());
  const idsNovoPedidoConhecidosRef = useRef(null);
  const [leadDestacadoId, setLeadDestacadoId] = useState(null);
  const leadAlvoId = searchParams.get('leadId') || location.state?.leadId || null;

  /**
   * Processa a importação em lote de contatos (via CSV ou PDF), deduplicando por telefone,
   * e-mail, documento ou nome e preservando o status `Cliente` em registros já convertidos.
   *
   * @async
   * @param {Array<Object>} linhasSelecionadas - Itens validados para importação.
   * @param {{modoDuplicado: 'atualizar'|'ignorar'}} opcoes - Estratégia para registros existentes.
   * @returns {Promise<void>}
   */
  async function handleImportarContatosCsv(linhasSelecionadas, { modoDuplicado }) {
    let criados = 0;
    let atualizados = 0;
    let ignorados = 0;
    let erros = 0;
    const chavesJaProcessadas = new Set();

    for (const item of linhasSelecionadas) {
      const payload = item.payload || {};
      const chaveNome = String(payload.nome || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ');

      const chaveUnica =
        payload.telefone ||
        payload.email?.trim().toLowerCase() ||
        payload.documentoDigitos ||
        (chaveNome ? `nome:${chaveNome}` : '');

      if (chaveUnica && chavesJaProcessadas.has(chaveUnica)) {
        ignorados += 1;
        continue;
      }

      if (item.contatoExistente) {
        if (modoDuplicado === 'ignorar') {
          if (chaveUnica) chavesJaProcessadas.add(chaveUnica);
          ignorados += 1;
          continue;
        }

        const existente = item.contatoExistente;

        const jaEhCliente =
          String(existente.tipo || '').trim().toLowerCase() === 'cliente' ||
          String(existente.status || '').trim().toLowerCase() === 'cliente';

        const enderecoDetalhadoMesclado = {
          ...(existente.enderecoDetalhado || {}),
          ...Object.fromEntries(
            Object.entries(payload.enderecoDetalhado || {}).filter(([, v]) => Boolean(v))
          ),
        };

        const dadosMerge = {
          nome: payload.nome || existente.nome || '',
          email: payload.email || existente.email || '',
          telefone: payload.telefone || existente.telefone || '',
          telefoneFormatado: payload.telefoneFormatado || existente.telefoneFormatado || '',
          cargo: payload.cargo || existente.cargo || '',
          empresa: payload.empresa || existente.empresa || '',
          tipoPessoa: payload.tipoPessoa || existente.tipoPessoa || 'PF',
          cpf: payload.cpf || existente.cpf || '',
          cnpj: payload.cnpj || existente.cnpj || '',
          documento: payload.documento || existente.documento || '',
          documentoDigitos: payload.documentoDigitos || existente.documentoDigitos || '',
          razaoSocial: payload.razaoSocial || existente.razaoSocial || '',
          nomeFantasia: payload.nomeFantasia || existente.nomeFantasia || '',
          vendedorResponsavelId:
            payload.vendedorResponsavelId || existente.vendedorResponsavelId || '',
          vendedorResponsavelNome:
            payload.vendedorResponsavelNome || existente.vendedorResponsavelNome || '',
          meioContato: payload.meioContato || existente.meioContato || 'Outro',
          etiquetaMeioContato:
            payload.etiquetaMeioContato || existente.etiquetaMeioContato || 'Outro',
          endereco: payload.endereco || existente.endereco || '',
          enderecoDetalhado: enderecoDetalhadoMesclado,
          status: jaEhCliente ? 'Cliente' : payload.status || existente.status || 'Novo',
          tipo: jaEhCliente
            ? 'cliente'
            : (payload.status || existente.status || '').toLowerCase() === 'cliente'
              ? 'cliente'
              : 'lead',
          observacoes: [existente.observacoes, payload.observacoes]
            .filter((v, i, arr) => v && arr.indexOf(v) === i)
            .join(' • '),
        };

        const resAtt = await atualizarContato(existente.id, dadosMerge, dadosUsuario);
        if (resAtt?.sucesso) {
          if (chaveUnica) chavesJaProcessadas.add(chaveUnica);
          atualizados += 1;
        } else {
          erros += 1;
        }
      } else {
        const resAdd = await adicionarContato(payload, dadosUsuario.empresaId, dadosUsuario);
        if (resAdd?.sucesso) {
          if (chaveUnica) chavesJaProcessadas.add(chaveUnica);
          criados += 1;
        } else {
          erros += 1;
        }
      }
    }

    if (criados > 0 || atualizados > 0) {
      toast.success(
        `Importação concluída: ${criados} criado(s), ${atualizados} atualizado(s)${
          ignorados > 0 ? `, ${ignorados} ignorado(s)` : ''
        }.`
      );
      setIsImportCsvOpen(false);
      setIsImportPdfOpen(false);
    } else if (erros > 0) {
      toast.error('Ocorreram erros ao importar os contatos.');
    } else {
      toast(
        ignorados > 0
          ? `${ignorados} contato(s) já existia(m) e foi(ram) ignorado(s).`
          : 'Nenhum contato novo foi importado.',
        { icon: 'ℹ️' }
      );
    }
  }

  /**
   * Armazena ou remove a referência DOM de cada linha/card de contato para scroll automático.
   *
   * @param {string} id - Identificador do contato.
   * @param {HTMLElement|null} elemento - Elemento DOM da linha ou card.
   * @returns {void}
   */
  const setRowRef = useCallback((id, elemento) => {
    if (elemento) {
      rowRefs.current.set(id, elemento);
    } else {
      rowRefs.current.delete(id);
    }
  }, []);

  /**
   * Atribui o atendimento de um lead ao usuário autenticado.
   *
   * @async
   * @param {Object} contato - Lead a ser assumido.
   * @returns {Promise<void>}
   */
  async function handleAssumirAtendimento(contato) {
    if (!contato?.id || assumindoId) return;
    setAssumindoId(contato.id);
    const resultado = await assumirAtendimentoContato(contato, dadosUsuario);
    if (resultado.sucesso) {
      toast.success(`Atendimento de ${contato.nome} assumido!`);
    } else {
      toast.error(resultado.erro || 'Não foi possível assumir o atendimento.');
    }
    setAssumindoId(null);
  }

  useEffect(() => {
    const tipo = searchParams.get('tipo') || 'todos';
    setFiltro(tipo);
    setPaginaAtual(1);
  }, [searchParams]);

  useEffect(() => {
    if (!leadAlvoId) return;
    setFiltro('leads');
    setBusca('');
    setPaginaAtual(1);
  }, [leadAlvoId]);

  useEffect(() => {
    setPaginaAtual(1);
  }, [itensPorPagina, filtro, busca]);

  useEffect(() => {
    if (!dadosUsuario?.empresaId) return;
    const unsubscribe = escutarContatos(dadosUsuario.empresaId, (lista) => {
      setContatos(lista);
      setLoading(false);
    });
    return () => unsubscribe();
  }, [dadosUsuario?.empresaId]);

  // Monitora novos pedidos de clientes em tempo real e dispara alerta sonoro/visual
  useEffect(() => {
    if (loading) return;

    const idsAtivos = new Set(
      contatos.filter((c) => clienteTemNovoPedido(c)).map((c) => c.id)
    );

    if (idsNovoPedidoConhecidosRef.current === null) {
      idsNovoPedidoConhecidosRef.current = idsAtivos;
      return;
    }

    let houveNovoAlerta = false;
    for (const id of idsAtivos) {
      if (!idsNovoPedidoConhecidosRef.current.has(id)) {
        houveNovoAlerta = true;
        break;
      }
    }

    idsNovoPedidoConhecidosRef.current = idsAtivos;

    if (houveNovoAlerta) {
      tocarAlertaNovoPedido();
      toast('Cliente solicitou novo produto/serviço!', {
        icon: '🔔',
      });
    }
  }, [contatos, loading]);

  /**
   * Contadores totais por categoria para exibição nas abas de filtro.
   */
  const contadores = useMemo(() => {
    let clientes = 0;
    let leads = 0;

    for (const c of contatos) {
      if (classificarContato(c) === 'cliente') {
        clientes += 1;
      } else {
        leads += 1;
      }
    }

    return {
      todos: contatos.length,
      leads,
      clientes,
    };
  }, [contatos]);

  /**
   * Filtra e ordena os contatos priorizando clientes com `Novo Pedido` no topo.
   */
  const contatosFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();

    return contatos
      .filter((c) => {
        const categoria = classificarContato(c);
        const temNovoPedido = clienteTemNovoPedido(c);

        let passaNaAba = true;
        if (filtro === 'leads') {
          passaNaAba = categoria === 'lead';
        }
        if (filtro === 'clientes') {
          passaNaAba = categoria === 'cliente';
        }

        if (!passaNaAba) return false;
        if (!termo) return true;

        const telefoneLimpo = normalizarTelefoneSemDDI(c.telefone);
        const docLimpo = somenteDigitos(c.documento || c.cpf || c.cnpj || '');
        const etiqueta = c.etiquetaMeioContato || detectarEtiquetaMeioContato(c);

        return (
          c.nome?.toLowerCase().includes(termo) ||
          c.email?.toLowerCase().includes(termo) ||
          c.empresa?.toLowerCase().includes(termo) ||
          c.razaoSocial?.toLowerCase().includes(termo) ||
          c.nomeFantasia?.toLowerCase().includes(termo) ||
          c.cargo?.toLowerCase().includes(termo) ||
          c.telefone?.toLowerCase().includes(termo) ||
          telefoneLimpo.includes(termo.replace(/\D/g, '') || termo) ||
          (termo.replace(/\D/g, '').length > 0 &&
            docLimpo.includes(termo.replace(/\D/g, ''))) ||
          etiqueta.toLowerCase().includes(termo) ||
          c.vendedorResponsavelNome?.toLowerCase().includes(termo) ||
          c.endereco?.toLowerCase().includes(termo) ||
          c.observacoes?.toLowerCase().includes(termo) ||
          (temNovoPedido &&
            ('novo pedido'.includes(termo) ||
              'recompra'.includes(termo) ||
              'nova compra'.includes(termo)))
        );
      })
      .sort((a, b) => {
        const aPrioridade = clienteTemNovoPedido(a) ? 1 : 0;
        const bPrioridade = clienteTemNovoPedido(b) ? 1 : 0;
        if (aPrioridade !== bPrioridade) return bPrioridade - aPrioridade;

        if (aPrioridade === 1 && bPrioridade === 1) {
          const tsPedidoA = obterTimestampNovoPedido(a);
          const tsPedidoB = obterTimestampNovoPedido(b);
          if (tsPedidoA !== tsPedidoB) return tsPedidoB - tsPedidoA;
        }

        const tsA = obterTimestampContato(a);
        const tsB = obterTimestampContato(b);
        return tsB - tsA;
      });
  }, [contatos, filtro, busca]);

  const totalPaginas = Math.max(1, Math.ceil(contatosFiltrados.length / itensPorPagina));
  const paginaSegura = Math.min(paginaAtual, totalPaginas);

  // Navega automaticamente até a página e linha do lead quando aberto via notificação/rota
  useEffect(() => {
    if (!leadAlvoId || loading) return;

    const indiceNoFiltrado = contatosFiltrados.findIndex((c) => c.id === leadAlvoId);
    if (indiceNoFiltrado === -1) return;

    const paginaDoLead = Math.floor(indiceNoFiltrado / itensPorPagina) + 1;
    if (paginaDoLead !== paginaSegura) {
      setPaginaAtual(paginaDoLead);
      return;
    }

    const timer = setTimeout(() => {
      const elemento = rowRefs.current.get(leadAlvoId);
      if (!elemento) return;

      elemento.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });

      setLeadDestacadoId(leadAlvoId);

      if (searchParams.get('leadId')) {
        const proximosParams = new URLSearchParams(searchParams);
        proximosParams.delete('leadId');
        setSearchParams(proximosParams, { replace: true });
      }
    }, 120);

    return () => clearTimeout(timer);
  }, [
    leadAlvoId,
    loading,
    contatosFiltrados,
    itensPorPagina,
    paginaSegura,
    searchParams,
    setSearchParams,
  ]);

  useEffect(() => {
    if (!leadDestacadoId) return;
    const timeout = setTimeout(() => {
      setLeadDestacadoId(null);
    }, 3500);
    return () => clearTimeout(timeout);
  }, [leadDestacadoId]);

  const contatosPaginados = useMemo(() => {
    const inicio = (paginaSegura - 1) * itensPorPagina;
    return contatosFiltrados.slice(inicio, inicio + itensPorPagina);
  }, [contatosFiltrados, paginaSegura, itensPorPagina]);

  const indiceInicioExibido =
    contatosFiltrados.length === 0 ? 0 : (paginaSegura - 1) * itensPorPagina + 1;
  const indiceFimExibido = Math.min(
    paginaSegura * itensPorPagina,
    contatosFiltrados.length
  );

  /**
   * Abre o modal de formulário em branco para cadastrar um novo contato.
   */
  function abrirModalCriar() {
    setContatoParaEditar(null);
    setIsModalOpen(true);
  }

  /**
   * Abre o modal de formulário preenchido para editar um contato existente.
   *
   * @param {Object} contato - Documento do contato.
   */
  function handleEditar(contato) {
    setContatoParaEditar(contato);
    setIsModalOpen(true);
  }

  /**
   * Abre a confirmação de exclusão para o ID selecionado.
   *
   * @param {string} id - ID do documento em `contatos`.
   */
  function handleDeletar(id) {
    setIdParaDeletar(id);
    setIsConfirmOpen(true);
  }

  /**
   * Executa a exclusão confirmada do contato no Firestore.
   *
   * @async
   * @returns {Promise<void>}
   */
  async function confirmarDelecao() {
    const resultado = await deletarContato(idParaDeletar, dadosUsuario);
    if (resultado.sucesso) {
      toast.success('Contato excluído com sucesso!');
      setIsConfirmOpen(false);
    } else {
      toast.error('Erro ao excluir contato.');
    }
  }

  /**
   * Salva um novo contato ou atualiza um contato existente a partir do formulário do modal.
   *
   * @async
   * @param {Object} dados - Dados preenchidos no formulário de contato.
   * @param {boolean} ehEdicao - Indica se a operação atualiza um contato existente (`true`) ou cria um novo (`false`).
   * @returns {Promise<void>}
   */
  async function handleSalvarContato(dados, ehEdicao) {
    const idEdicao = contatoParaEditar?.id;

    // Garante que a edição use o contato selecionado e a criação use os dados do modal
    const resultado = ehEdicao
      ? await atualizarContato(idEdicao, dados, dadosUsuario)
      : await adicionarContato(dados, dadosUsuario.empresaId, dadosUsuario);

    if (resultado.sucesso) {
      toast.success(ehEdicao ? 'Contato atualizado!' : 'Contato criado!');
      setIsModalOpen(false);
      setContatoParaEditar(null);
    } else {
      toast.error('Erro: ' + resultado.erro);
    }
  }

  return (
    <div className="w-full min-h-full flex flex-col px-4 sm:px-6 lg:px-7 py-4 sm:py-5 bg-slate-50/60 dark:bg-slate-950 transition-colors text-left">
      <PageHeader
        icon={<Users size={18} />}
        title="Contatos"
        subtitle="Gerencie os leads e clientes da sua empresa."
        action={
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full md:w-auto mr-1">
            <button
              type="button"
              onClick={() => setIsImportCsvOpen(true)}
              className={BOTAO_SECUNDARIO_CLASS}
            >
              <FileSpreadsheet size={16} /> Importar CSV
            </button>

            <button
              type="button"
              onClick={() => setIsImportPdfOpen(true)}
              className={BOTAO_SECUNDARIO_CLASS}
            >
              <FileText size={16} /> Importar PDF
            </button>

            <button
              type="button"
              onClick={abrirModalCriar}
              className={BOTAO_PRIMARIO_CLASS}
            >
              <Plus size={16} /> Novo Contato
            </button>
          </div>
        }
      />

      {/* Barra de Filtros (Abas) e Busca */}
      <div className="flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3 mb-4">
        <div className="flex gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-1 rounded-lg w-full md:w-auto shadow-2xs">
          <button
            type="button"
            onClick={() => setFiltro('todos')}
            className={`flex-1 md:flex-none px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-all inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              filtro === 'todos'
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 shadow-2xs'
                : 'border border-transparent !text-slate-600 dark:!text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/60'
            }`}
          >
            <span>Todos</span>
            <span className="text-[11px] opacity-75 tabular-nums">({contadores.todos})</span>
          </button>

          <button
            type="button"
            onClick={() => setFiltro('leads')}
            className={`flex-1 md:flex-none px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-all inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              filtro === 'leads'
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 shadow-2xs'
                : 'border border-transparent !text-slate-600 dark:!text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/60'
            }`}
          >
            <span>Leads</span>
            <span className="text-[11px] opacity-75 tabular-nums">({contadores.leads})</span>
          </button>

          <button
            type="button"
            onClick={() => setFiltro('clientes')}
            className={`flex-1 md:flex-none px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-all inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              filtro === 'clientes'
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 shadow-2xs'
                : 'border border-transparent !text-slate-600 dark:!text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/60'
            }`}
          >
            <span>Clientes</span>
            <span className="text-[11px] opacity-75 tabular-nums">({contadores.clientes})</span>
          </button>
        </div>

        <div className="relative w-full md:w-80">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            size={14}
          />
          <input
            type="text"
            placeholder="Buscar por nome, CPF/CNPJ, canal, vendedor..."
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            className="w-full h-9 pl-8 pr-7 text-xs sm:text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition-all"
          />
          {busca && (
            <button
              type="button"
              onClick={() => setBusca('')}
              aria-label="Limpar busca"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded transition-colors cursor-pointer"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Container da Tabela / Cards */}
      <div className="bg-white dark:bg-[#0b192c] border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden shadow-2xs flex flex-col flex-1">
        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-12 bg-slate-100 dark:bg-slate-800/70 rounded-lg" />
            ))}
          </div>
        ) : contatosFiltrados.length === 0 ? (
          <div className="p-12 text-center flex flex-col items-center justify-center flex-1">
            <div className="w-14 h-14 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/25 rounded-full flex items-center justify-center text-emerald-600 dark:text-emerald-400 mb-3">
              <Users size={26} />
            </div>
            <h3 className="text-base sm:text-lg font-bold !text-slate-900 dark:!text-white mb-1">
              Nenhum contato encontrado
            </h3>
            <p className="text-xs sm:text-sm !text-slate-500 dark:!text-slate-400 mb-5 max-w-md">
              {busca
                ? 'Nenhum contato corresponde ao termo pesquisado.'
                : 'Nenhum contato cadastrado neste filtro ainda.'}
            </p>
            <button
              type="button"
              onClick={abrirModalCriar}
              className={BOTAO_PRIMARIO_CLASS}
            >
              <Plus size={16} /> Adicionar Contato
            </button>
          </div>
        ) : (
          <>
            {/* VISÃO DESKTOP */}
            <div className="hidden md:block overflow-x-auto flex-1">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/80 dark:bg-slate-900/60 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">NOME / CARGO</th>
                    <th className="py-3 px-4">E-MAIL</th>
                    <th className="py-3 px-4">TELEFONE</th>
                    <th className="py-3 px-4">CANAL / OBS.</th>
                    <th className="py-3 px-4">NOVO PEDIDO</th>
                    <th className="py-3 px-4">STATUS</th>
                    <th className="py-3 px-4 text-right">AÇÕES</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {contatosPaginados.map((contato) => {
                    const visual = obterVisualStatusContato(contato);
                    const temNovoPedido = clienteTemNovoPedido(contato);
                    const statusAtual = String(contato.status || '').trim().toLowerCase();
                    const podeAssumir =
                      !visual.ehCliente &&
                      statusAtual !== 'em atendimento' &&
                      statusAtual !== 'em_atendimento';
                    const telefoneFormatado = formatarTelefoneExibicao(contato.telefone);
                    const linkWhatsApp = gerarLinkWhatsApp(contato.telefone, contato.nome);
                    const etiqueta =
                      contato.etiquetaMeioContato || detectarEtiquetaMeioContato(contato);
                    const docExibicao = formatarDocumentoPorTipo(
                      contato.documento || contato.cpf || contato.cnpj || '',
                      contato.tipoPessoa || (contato.cnpj ? 'PJ' : 'PF')
                    );

                    return (
                      <tr
                        key={contato.id}
                        ref={(el) => setRowRef(contato.id, el)}
                        className={`transition-all duration-500 ${
                          leadDestacadoId === contato.id
                            ? 'bg-emerald-50/90 dark:bg-emerald-500/15 ring-2 ring-inset ring-emerald-500'
                            : temNovoPedido
                              ? 'bg-red-50/35 dark:bg-red-950/15 hover:bg-red-50/60 dark:hover:bg-red-950/25'
                              : 'hover:bg-emerald-50/35 dark:hover:bg-slate-800/40'
                        } group`}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/70 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300 font-bold text-xs flex items-center justify-center shrink-0">
                              {contato.nome?.charAt(0).toUpperCase() || '?'}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold !text-slate-900 dark:!text-white truncate">
                                {contato.nome}
                              </p>
                              <p className="text-xs !text-slate-500 dark:!text-slate-400 truncate">
                                {contato.cargo || 'Sem cargo'}
                                {docExibicao ? ` • ${docExibicao}` : ''}
                              </p>
                              {contato.empresa && (
                                <p className="text-[11px] !text-slate-400 dark:!text-slate-500 truncate">
                                  {contato.empresa}
                                </p>
                              )}
                              {ehAdmin && contato.vendedorResponsavelNome && (
                                <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 truncate mt-0.5">
                                  Resp.: {contato.vendedorResponsavelNome}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="px-4 py-3 text-sm !text-slate-600 dark:!text-slate-300 whitespace-nowrap">
                          {contato.email ? (
                            <div className="relative inline-flex items-center group/tooltip">
                              <span className="cursor-default">
                                {resumirEmail(contato.email, 20)}
                              </span>
                              <div
                                role="tooltip"
                                className="pointer-events-none opacity-0 group-hover/tooltip:opacity-100 transition-opacity duration-150 absolute bottom-full left-0 mb-2 z-30 w-max max-w-xs px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900 text-white dark:bg-slate-800 dark:text-slate-100 border border-slate-700/80 shadow-lg whitespace-nowrap"
                              >
                                {contato.email}
                              </div>
                            </div>
                          ) : (
                            '-'
                          )}
                        </td>

                        <td className="px-4 py-3 text-sm !text-slate-600 dark:!text-slate-300 tabular-nums">
                          {telefoneFormatado ? (
                            <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                              <span>{telefoneFormatado}</span>
                              {linkWhatsApp && (
                                <a
                                  href={linkWhatsApp}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`Chamar ${contato.nome || 'contato'} no WhatsApp`}
                                  aria-label={`Chamar ${contato.nome || 'contato'} no WhatsApp`}
                                  className="inline-flex items-center justify-center w-6 h-6 rounded-md text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:text-emerald-300 dark:hover:bg-emerald-500/15 transition-colors"
                                >
                                  <FaWhatsapp size={15} />
                                </a>
                              )}
                            </div>
                          ) : (
                            '-'
                          )}
                        </td>

                        <td className="px-4 py-3 text-sm !text-slate-600 dark:!text-slate-300">
                          <div className="flex flex-col gap-1 items-start">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${classeEtiquetaCanal(
                                etiqueta
                              )}`}
                            >
                              <Tag size={10} />
                              {etiqueta}
                            </span>

                            {limparObservacoes(contato.observacoes) && (
                              <div className="relative inline-flex items-center group/tooltip">
                                <span className="text-xs cursor-default">
                                  {resumirObservacoes(contato.observacoes, 22)}
                                </span>
                                <div
                                  role="tooltip"
                                  className="pointer-events-none opacity-0 group-hover/tooltip:opacity-100 transition-opacity duration-150 absolute top-full left-0 mt-2 z-30 w-max max-w-xs px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900 text-white dark:bg-slate-800 dark:text-slate-100 border border-slate-700/80 shadow-lg whitespace-normal break-words"
                                >
                                  {limparObservacoes(contato.observacoes)}
                                </div>
                              </div>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          {temNovoPedido ? (
                            <div className="inline-flex flex-col items-start gap-0.5">
                              <span
                                title={
                                  contato.novoPedidoDescricao ||
                                  'Cliente já cadastrado solicitou novo produto ou serviço'
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30"
                              >
                                <span className="relative flex h-2 w-2">
                                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75" />
                                  <span className="relative inline-flex rounded-full h-2 w-2 bg-red-600 dark:bg-red-400" />
                                </span>
                                Novo Pedido
                              </span>
                              {contato.novoPedidoDescricao && (
                                <span className="text-[11px] text-slate-500 dark:text-slate-400 max-w-[160px] truncate">
                                  {contato.novoPedidoDescricao}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400 dark:text-slate-600">—</span>
                          )}
                        </td>

                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${visual.classeStatus}`}
                          >
                            {visual.ehNovoLead && (
                              <span className="relative flex h-2 w-2">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75" />
                                <span className="relative inline-flex rounded-full h-2 w-2 bg-red-600" />
                              </span>
                            )}
                            {visual.labelStatus}
                          </span>
                        </td>

                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            {podeAssumir && (
                              <button
                                type="button"
                                disabled={assumindoId === contato.id}
                                onClick={() => handleAssumirAtendimento(contato)}
                                title="Assumir atendimento deste lead"
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/80 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 dark:hover:bg-emerald-500/25 disabled:opacity-50 transition-colors cursor-pointer"
                              >
                                <UserCheck size={13} />
                                {assumindoId === contato.id ? 'Assumindo...' : 'Assumir'}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handleEditar(contato)}
                              title="Editar contato"
                              className="p-1.5 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-500/10 cursor-pointer"
                            >
                              <Pencil size={15} />
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDeletar(contato.id)}
                              title="Excluir contato"
                              className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors rounded-lg hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* VISÃO MOBILE */}
            <div className="md:hidden flex flex-col divide-y divide-slate-100 dark:divide-slate-800/80">
              {contatosPaginados.map((contato) => {
                const visual = obterVisualStatusContato(contato);
                const temNovoPedido = clienteTemNovoPedido(contato);
                const statusAtual = String(contato.status || '').trim().toLowerCase();
                const podeAssumir =
                  !visual.ehCliente &&
                  statusAtual !== 'em atendimento' &&
                  statusAtual !== 'em_atendimento';
                const telefoneFormatado = formatarTelefoneExibicao(contato.telefone);
                const linkWhatsApp = gerarLinkWhatsApp(contato.telefone, contato.nome);
                const etiqueta =
                  contato.etiquetaMeioContato || detectarEtiquetaMeioContato(contato);

                return (
                  <div
                    key={contato.id}
                    ref={(el) => setRowRef(contato.id, el)}
                    className={`p-4 flex flex-col gap-2 transition-all duration-500 ${
                      leadDestacadoId === contato.id
                        ? 'bg-emerald-50/90 dark:bg-emerald-500/15 ring-2 ring-inset ring-emerald-500'
                        : temNovoPedido
                          ? 'bg-red-50/35 dark:bg-red-950/15'
                          : ''
                    }`}
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/70 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300 font-bold text-xs flex items-center justify-center shrink-0">
                          {contato.nome?.charAt(0).toUpperCase() || '?'}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-bold text-sm !text-slate-900 dark:!text-white truncate">
                            {contato.nome}
                          </h3>
                          <p className="text-xs !text-slate-500 dark:!text-slate-400 truncate flex items-center gap-1">
                            <Building2 size={11} className="shrink-0" />
                            <span>
                              {contato.cargo ? `${contato.cargo} • ` : ''}
                              {contato.empresa || 'Sem empresa'}
                            </span>
                          </p>
                          {ehAdmin && contato.vendedorResponsavelNome && (
                            <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 truncate mt-0.5">
                              Resp.: {contato.vendedorResponsavelNome}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2.5 py-0.5 rounded-full border ${visual.classeStatus}`}
                        >
                          {visual.ehNovoLead && (
                            <span className="relative flex h-1.5 w-1.5">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75" />
                              <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-red-600" />
                            </span>
                          )}
                          {visual.labelStatus}
                        </span>
                        {temNovoPedido && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30">
                            <span className="relative flex h-1.5 w-1.5">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75" />
                              <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-red-600" />
                            </span>
                            Novo Pedido
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${classeEtiquetaCanal(
                            etiqueta
                          )}`}
                        >
                          <Tag size={9} />
                          {etiqueta}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1 pt-1 text-xs !text-slate-600 dark:!text-slate-300">
                      <p className="flex items-center gap-1.5 truncate">
                        <Mail size={12} className="text-slate-400 shrink-0" />
                        <span className="truncate">{contato.email || '-'}</span>
                      </p>
                      {telefoneFormatado && (
                        <div className="flex items-center gap-1.5 tabular-nums">
                          <span className="inline-flex items-center gap-1.5">
                            <Phone size={12} className="text-slate-400 shrink-0" />
                            <span>{telefoneFormatado}</span>
                          </span>
                          {linkWhatsApp && (
                            <a
                              href={linkWhatsApp}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Chamar ${contato.nome || 'contato'} no WhatsApp`}
                              aria-label={`Chamar ${contato.nome || 'contato'} no WhatsApp`}
                              className="inline-flex items-center justify-center w-6 h-6 rounded-md text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:text-emerald-300 dark:hover:bg-emerald-500/15 transition-colors"
                            >
                              <FaWhatsapp size={14} />
                            </a>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 mt-1 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                      {podeAssumir && (
                        <button
                          type="button"
                          disabled={assumindoId === contato.id}
                          onClick={() => handleAssumirAtendimento(contato)}
                          className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs text-emerald-700 dark:text-emerald-300 font-semibold bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/70 dark:border-emerald-500/25 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/25 rounded-lg flex-1 whitespace-nowrap disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <UserCheck size={13} className="shrink-0" />
                          <span>{assumindoId === contato.id ? 'Assumindo...' : 'Assumir'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleEditar(contato)}
                        className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 font-semibold bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg flex-1 whitespace-nowrap transition-colors cursor-pointer"
                      >
                        <Pencil size={13} className="shrink-0" />
                        <span>Editar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletar(contato.id)}
                        className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs text-red-700 dark:text-red-300 font-semibold bg-red-50 dark:bg-red-500/15 border border-red-200/70 dark:border-red-500/25 hover:bg-red-100/80 dark:hover:bg-red-500/25 rounded-lg flex-1 whitespace-nowrap transition-colors cursor-pointer"
                      >
                        <Trash2 size={13} className="shrink-0" />
                        <span>Excluir</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* PAGINAÇÃO */}
            <div className="px-4 sm:px-5 py-3 bg-slate-50/70 dark:bg-slate-900/50 border-t border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-xs !text-slate-500 dark:!text-slate-400 tabular-nums">
                  Mostrando{' '}
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {indiceInicioExibido}
                  </span>
                  –
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {indiceFimExibido}
                  </span>{' '}
                  de{' '}
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {contatosFiltrados.length}
                  </span>{' '}
                  contato{contatosFiltrados.length === 1 ? '' : 's'}
                </p>

                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <label htmlFor="select-itens-pagina">Exibir:</label>
                  <select
                    id="select-itens-pagina"
                    value={itensPorPagina}
                    onChange={(e) => setItensPorPagina(Number(e.target.value))}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 font-semibold text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 cursor-pointer transition-all"
                  >
                    {OPCOES_ITENS_POR_PAGINA.map((qtd) => (
                      <option key={qtd} value={qtd}>
                        {qtd}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPaginaAtual((p) => Math.max(1, p - 1))}
                  disabled={paginaSegura <= 1}
                  className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 disabled:pointer-events-none transition-colors cursor-pointer"
                >
                  <ChevronLeft size={14} /> Anterior
                </button>

                <div className="flex items-center gap-1">
                  {Array.from({ length: totalPaginas }, (_, idx) => idx + 1).map((numPag) => (
                    <button
                      key={numPag}
                      type="button"
                      onClick={() => setPaginaAtual(numPag)}
                      className={`min-w-[32px] h-8 px-2 text-xs font-semibold rounded-lg border transition-colors tabular-nums cursor-pointer ${
                        numPag === paginaSegura
                          ? 'bg-emerald-600 text-white border-emerald-600 dark:bg-emerald-500 dark:text-slate-950 dark:border-emerald-500'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {numPag}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setPaginaAtual((p) => Math.min(totalPaginas, p + 1))}
                  disabled={paginaSegura >= totalPaginas}
                  className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 disabled:pointer-events-none transition-colors cursor-pointer"
                >
                  Próxima <ChevronRight size={14} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      <ModalImportarContatosCsv
        isOpen={isImportCsvOpen}
        onClose={() => setIsImportCsvOpen(false)}
        contatosExistentes={contatos}
        empresaId={dadosUsuario?.empresaId}
        uidAtual={uidAtual}
        onImportarLote={handleImportarContatosCsv}
      />
      <ModalImportarContatosPdf
        isOpen={isImportPdfOpen}
        onClose={() => setIsImportPdfOpen(false)}
        contatosExistentes={contatos}
        empresaId={dadosUsuario?.empresaId}
        uidAtual={uidAtual}
        onImportarLote={handleImportarContatosCsv}
      />
      <ModalContatoForm
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setContatoParaEditar(null);
        }}
        contatoInicial={contatoParaEditar}
        empresaId={dadosUsuario?.empresaId}
        uidAtual={uidAtual}
        onSalvar={handleSalvarContato}
      />
      <ConfirmModal
        isOpen={isConfirmOpen}
        onClose={() => setIsConfirmOpen(false)}
        onConfirm={confirmarDelecao}
        message="Tem certeza que deseja excluir este contato?"
      />
    </div>
  );
}