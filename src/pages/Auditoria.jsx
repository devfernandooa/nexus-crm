/**
 * @fileoverview Página administrativa de Trilha de Auditoria do Nexus Hub.
 *
 * Responsabilidades:
 * - Restringir a visualização apenas a usuários com perfil administrativo (`admin`).
 * - Exibir os registros imutáveis da coleção `audit_logs` em tempo real via `escutarAuditoria`.
 * - Permitir filtrar por módulo, ação, entidade (`entidadeId` via URL) e termo de busca
 *   (autor, entidade, resumo, ID).
 * - Exibir modal detalhado comparando o estado `Antes` e `Depois` dos campos modificados.
 *
 * @module pages/Auditoria
 */

import { useState, useEffect, useMemo } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { escutarAuditoria } from '@/services/auditoriaService';
import PageHeader from '@/components/ui/PageHeader';
import {
  ShieldCheck,
  Search,
  X,
  Eye,
  Clock,
  User,
  Layers,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
} from 'lucide-react';

/**
 * Opções de quantidade de registros por página.
 * @type {number[]}
 */
const OPCOES_ITENS_POR_PAGINA = [15, 30, 50, 100];

/**
 * Rótulos amigáveis para os módulos auditados.
 * @type {Record<string, string>}
 */
const LABELS_MODULO = {
  contatos: 'Contatos',
  negocios: 'Negócios',
  produtos: 'Produtos / Serviços',
  tarefas: 'Tarefas',
  equipe: 'Equipe',
  whatsapp: 'WhatsApp',
};

/**
 * Metadados visuais (rótulo e classes Tailwind) por tipo de ação auditada.
 * @type {Record<string, { label: string, classe: string }>}
 */
const VISUAL_ACAO = {
  criar: {
    label: 'Criação',
    classe:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  },
  atualizar: {
    label: 'Edição',
    classe:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  },
  excluir: {
    label: 'Exclusão',
    classe:
      'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30',
  },
  assumir: {
    label: 'Assumiu Lead',
    classe:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
  },
  importar: {
    label: 'Importação',
    classe:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30',
  },
  exportar_pdf: {
    label: 'Exportação PDF',
    classe:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
};

/**
 * Converte o timestamp do Firestore ou Date em string formatada `DD/MM/AAAA HH:mm:ss`.
 *
 * @param {unknown} criadoEm - Timestamp do Firestore, Date, número ou string ISO.
 * @returns {string} Data e hora formatadas em PT-BR.
 */
function formatarDataHoraLog(criadoEm) {
  if (!criadoEm) return 'Agora';

  let data = null;
  if (typeof criadoEm?.toDate === 'function') {
    data = criadoEm.toDate();
  } else if (typeof criadoEm?.seconds === 'number') {
    data = new Date(criadoEm.seconds * 1000);
  } else if (criadoEm instanceof Date) {
    data = criadoEm;
  } else {
    const parsed = new Date(criadoEm);
    if (!Number.isNaN(parsed.getTime())) data = parsed;
  }

  if (!data) return '-';

  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(data);
}

/**
 * Retorna os metadados visuais da ação com fallback seguro para ações customizadas.
 *
 * @param {string} acao - Chave da ação registrada.
 * @returns {{ label: string, classe: string }}
 */
function obterVisualAcao(acao = '') {
  const chave = String(acao || '').trim().toLowerCase();
  return (
    VISUAL_ACAO[chave] || {
      label: acao || 'Evento',
      classe:
        'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    }
  );
}

/**
 * Formata um valor qualquer para exibição legível no modal de inspeção de diff.
 *
 * @param {unknown} valor - Valor do campo auditado.
 * @returns {string}
 */
function formatarValorDiff(valor) {
  if (valor === null || valor === undefined || valor === '') return '— (vazio)';
  if (typeof valor === 'boolean') return valor ? 'Sim' : 'Não';
  if (typeof valor === 'object') {
    try {
      return JSON.stringify(valor, null, 2);
    } catch {
      return String(valor);
    }
  }
  return String(valor);
}

/**
 * Modal de inspeção detalhada de um evento de auditoria (`Antes` vs. `Depois`).
 *
 * @param {Object} props
 * @param {Object|null} props.log - Registro selecionado para inspeção.
 * @param {() => void} props.onClose - Callback de fechamento do modal.
 * @returns {JSX.Element|null}
 */
function ModalDetalheAuditoria({ log, onClose }) {
  useEffect(() => {
    if (!log) return;

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        onClose();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [log, onClose]);

  if (!log) return null;

  const visual = obterVisualAcao(log.acao);
  const campos = Array.isArray(log.camposAlterados) ? log.camposAlterados : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-modal-auditoria"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
    >
      <div className="bg-white dark:bg-[#0b192c] border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[88vh] flex flex-col shadow-xl overflow-hidden text-left">
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <ShieldCheck size={18} />
            </div>
            <div className="min-w-0">
              <h3
                id="titulo-modal-auditoria"
                className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate"
              >
                Detalhes do Registro de Auditoria
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {formatarDataHoraLog(log.criadoEm)} • ID: {log.id}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs sm:text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50/80 dark:bg-slate-900/60 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800">
            <div>
              <span className="text-[11px] font-semibold uppercase text-slate-400">Responsável</span>
              <p className="font-semibold text-slate-900 dark:text-white mt-0.5">
                {log.autorNome || 'Sistema'}
              </p>
              {log.autorEmail && (
                <p className="text-xs text-slate-500 dark:text-slate-400">{log.autorEmail}</p>
              )}
            </div>

            <div>
              <span className="text-[11px] font-semibold uppercase text-slate-400">
                Módulo / Ação
              </span>
              <div className="flex items-center gap-2 mt-1">
                <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                  {LABELS_MODULO[log.modulo] || log.modulo}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${visual.classe}`}
                >
                  {visual.label}
                </span>
              </div>
            </div>

            <div className="sm:col-span-2">
              <span className="text-[11px] font-semibold uppercase text-slate-400">Resumo</span>
              <p className="text-slate-800 dark:text-slate-200 mt-0.5">{log.resumo}</p>
              {log.entidadeId && (
                <p className="text-[11px] text-slate-400 mt-1 font-mono">
                  Entidade ID: {log.entidadeId}
                </p>
              )}
            </div>
          </div>

          {campos.length > 0 ? (
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Campos Alterados ({campos.length})
              </h4>
              <div className="border border-slate-200/80 dark:border-slate-800 rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-bold">
                      <th className="py-2 px-3">CAMPO</th>
                      <th className="py-2 px-3">ANTES</th>
                      <th className="py-2 px-3">DEPOIS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {campos.map((campo) => (
                      <tr key={campo}>
                        <td className="py-2 px-3 font-mono font-semibold text-slate-700 dark:text-slate-200 align-top">
                          {campo}
                        </td>
                        <td className="py-2 px-3 text-red-700 dark:text-red-300 bg-red-50/40 dark:bg-red-950/15 align-top whitespace-pre-wrap break-all">
                          {formatarValorDiff(log.antes?.[campo])}
                        </td>
                        <td className="py-2 px-3 text-emerald-700 dark:text-emerald-300 bg-emerald-50/40 dark:bg-emerald-950/15 align-top whitespace-pre-wrap break-all">
                          {formatarValorDiff(log.depois?.[campo])}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 italic">
              Este evento não possui diff detalhado de campos (registro informativo).
            </p>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg text-xs sm:text-sm font-semibold bg-slate-900 text-white dark:bg-slate-800 dark:text-slate-100 hover:opacity-90 transition-opacity cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Página principal de Auditoria (acesso restrito a administradores da empresa).
 *
 * @returns {JSX.Element}
 */
export default function Auditoria() {
  const { dadosUsuario, loading: authLoading } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const ehAdmin = ['admin', 'administrador'].includes(
    String(dadosUsuario?.role || dadosUsuario?.cargo || dadosUsuario?.perfil || '')
      .trim()
      .toLowerCase()
  );

  const entidadeIdUrl = searchParams.get('entidadeId') || '';
  const moduloUrl = searchParams.get('modulo') || '';
  const empresaId = dadosUsuario?.empresaId || '';

  const [logs, setLogs] = useState([]);
  const [aguardandoLogs, setAguardandoLogs] = useState(true);
  const [erroConsulta, setErroConsulta] = useState('');
  const [busca, setBusca] = useState('');
  const [filtroModuloManual, setFiltroModuloManual] = useState('todos');
  const [filtroAcao, setFiltroAcao] = useState('todas');
  const [paginaAtual, setPaginaAtual] = useState(1);
  const [itensPorPagina, setItensPorPagina] = useState(15);
  const [logSelecionado, setLogSelecionado] = useState(null);

  const filtroModulo = moduloUrl || filtroModuloManual || 'todos';
  const podeConsultarAuditoria = !authLoading && Boolean(dadosUsuario) && ehAdmin && Boolean(empresaId);
  const loading = authLoading || (podeConsultarAuditoria && aguardandoLogs);

  // Assina em tempo real os logs de auditoria da empresa quando o usuário é admin
  useEffect(() => {
    if (!podeConsultarAuditoria) {
      return undefined;
    }

    const unsubscribe = escutarAuditoria(
      empresaId,
      { limite: 300 },
      (lista) => {
        setLogs(lista);
        setErroConsulta('');
        setAguardandoLogs(false);
      },
      (err) => {
        setErroConsulta(
          err?.message || 'Não foi possível carregar os registros de auditoria.'
        );
        setAguardandoLogs(false);
      }
    );

    return () => unsubscribe();
  }, [podeConsultarAuditoria, empresaId]);

  /**
   * Atualiza um filtro e reseta a paginação para a primeira página.
   *
   * @param {(valor: any) => void} setter
   * @param {any} valor
   * @returns {void}
   */
  function atualizarFiltro(setter, valor) {
    setter(valor);
    setPaginaAtual(1);
  }

  /**
   * Atualiza o filtro de módulo e sincroniza o query param `modulo` se já estiver na URL.
   *
   * @param {string} novoModulo
   * @returns {void}
   */
  function handleAlterarModulo(novoModulo) {
    setFiltroModuloManual(novoModulo);
    setPaginaAtual(1);

    if (moduloUrl) {
      const proximosParams = new URLSearchParams(searchParams);
      if (novoModulo === 'todos') {
        proximosParams.delete('modulo');
      } else {
        proximosParams.set('modulo', novoModulo);
      }
      setSearchParams(proximosParams, { replace: true });
    }
  }

  /**
   * Remove o filtro específico de `entidadeId` da query string mantendo demais parâmetros.
   *
   * @returns {void}
   */
  function limparFiltroEntidade() {
    const proximosParams = new URLSearchParams(searchParams);
    proximosParams.delete('entidadeId');
    setPaginaAtual(1);
    setSearchParams(proximosParams, { replace: true });
  }

  const logsFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();

    return logs.filter((item) => {
      if (entidadeIdUrl && item.entidadeId !== entidadeIdUrl) return false;
      if (filtroModulo !== 'todos' && item.modulo !== filtroModulo) return false;
      if (filtroAcao !== 'todas' && item.acao !== filtroAcao) return false;
      if (!termo) return true;

      return (
        item.resumo?.toLowerCase().includes(termo) ||
        item.autorNome?.toLowerCase().includes(termo) ||
        item.autorEmail?.toLowerCase().includes(termo) ||
        item.entidadeNome?.toLowerCase().includes(termo) ||
        item.entidadeId?.toLowerCase().includes(termo) ||
        item.modulo?.toLowerCase().includes(termo)
      );
    });
  }, [logs, busca, filtroModulo, filtroAcao, entidadeIdUrl]);

  if (!authLoading && dadosUsuario && !ehAdmin) {
    return <Navigate to="/app/dashboard" replace />;
  }

  const totalPaginas = Math.max(1, Math.ceil(logsFiltrados.length / itensPorPagina));
  const paginaSegura = Math.min(paginaAtual, totalPaginas);
  const logsPaginados = logsFiltrados.slice(
    (paginaSegura - 1) * itensPorPagina,
    paginaSegura * itensPorPagina
  );

  return (
    <div className="w-full min-h-full flex flex-col px-4 sm:px-6 lg:px-7 py-4 sm:py-5 bg-slate-50/60 dark:bg-slate-950 transition-colors text-left">
      <PageHeader
        icon={<ShieldCheck size={18} />}
        title="Auditoria"
        subtitle="Histórico imutável de ações, alterações e exclusões realizadas na empresa."
      />

      {/* Barra de Filtros */}
      <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filtrar por módulo"
            value={filtroModulo}
            onChange={(e) => handleAlterarModulo(e.target.value)}
            className="h-9 px-3 text-xs sm:text-sm bg-white dark:bg-[#0b192c] border border-slate-200/90 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
          >
            <option value="todos">Todos os módulos</option>
            {Object.entries(LABELS_MODULO).map(([valor, rotulo]) => (
              <option key={valor} value={valor}>
                {rotulo}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por ação"
            value={filtroAcao}
            onChange={(e) => atualizarFiltro(setFiltroAcao, e.target.value)}
            className="h-9 px-3 text-xs sm:text-sm bg-white dark:bg-[#0b192c] border border-slate-200/90 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-200 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
          >
            <option value="todas">Todas as ações</option>
            {Object.entries(VISUAL_ACAO).map(([valor, meta]) => (
              <option key={valor} value={valor}>
                {meta.label}
              </option>
            ))}
          </select>

          {entidadeIdUrl && (
            <button
              type="button"
              onClick={limparFiltroEntidade}
              title="Remover filtro deste registro"
              className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-semibold rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 transition-colors cursor-pointer"
            >
              <span className="font-mono">ID: {entidadeIdUrl.slice(0, 8)}...</span>
              <X size={13} />
            </button>
          )}
        </div>

        <div className="relative w-full lg:w-80">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          <input
            type="text"
            placeholder="Buscar por usuário, registro ou resumo..."
            value={busca}
            onChange={(e) => atualizarFiltro(setBusca, e.target.value)}
            className="w-full h-9 pl-9 pr-8 text-xs sm:text-sm bg-white dark:bg-[#0b192c] border border-slate-200/90 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
          />
          {busca && (
            <button
              type="button"
              onClick={() => atualizarFiltro(setBusca, '')}
              aria-label="Limpar busca"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Tabela de Logs */}
      <div className="bg-white dark:bg-[#0b192c] border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden shadow-2xs flex flex-col flex-1">
        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-11 bg-slate-100 dark:bg-slate-800/70 rounded-lg" />
            ))}
          </div>
        ) : erroConsulta ? (
          <div className="p-10 text-center flex flex-col items-center justify-center flex-1">
            <AlertCircle size={28} className="text-amber-500 mb-2" />
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              Erro ao carregar trilha de auditoria
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
              {erroConsulta}
            </p>
          </div>
        ) : logsFiltrados.length === 0 ? (
          <div className="p-12 text-center flex flex-col items-center justify-center flex-1">
            <div className="w-12 h-12 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/25 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-3">
              <ShieldCheck size={24} />
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Nenhum registro encontrado
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md">
              Os eventos aparecerão aqui automaticamente conforme a equipe criar, editar ou excluir registros.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/80 dark:bg-slate-900/60 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">DATA / HORA</th>
                    <th className="py-3 px-4">USUÁRIO</th>
                    <th className="py-3 px-4">MÓDULO</th>
                    <th className="py-3 px-4">AÇÃO</th>
                    <th className="py-3 px-4">RESUMO</th>
                    <th className="py-3 px-4 text-right">DETALHES</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs sm:text-sm">
                  {logsPaginados.map((log) => {
                    const visual = obterVisualAcao(log.acao);
                    return (
                      <tr
                        key={log.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                          <span className="inline-flex items-center gap-1.5">
                            <Clock size={13} className="text-slate-400 shrink-0" />
                            {formatarDataHoraLog(log.criadoEm)}
                          </span>
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <User size={14} className="text-slate-400 shrink-0" />
                            <div>
                              <p className="font-semibold text-slate-900 dark:text-white text-xs sm:text-sm">
                                {log.autorNome || 'Sistema'}
                              </p>
                              {log.autorEmail && (
                                <p className="text-[11px] text-slate-400">{log.autorEmail}</p>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                            <Layers size={12} className="text-slate-400" />
                            {LABELS_MODULO[log.modulo] || log.modulo}
                          </span>
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${visual.classe}`}
                          >
                            {visual.label}
                          </span>
                        </td>

                        <td className="py-3 px-4 text-slate-700 dark:text-slate-200 max-w-md truncate">
                          {log.resumo}
                        </td>

                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setLogSelecionado(log)}
                            title="Inspecionar alterações"
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300 transition-colors cursor-pointer"
                          >
                            <Eye size={13} /> Ver
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Paginação */}
            <div className="px-4 py-3 bg-slate-50/70 dark:bg-slate-900/50 border-t border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Total:{' '}
                  <strong className="text-slate-700 dark:text-slate-200">
                    {logsFiltrados.length}
                  </strong>{' '}
                  registro(s)
                </span>
                <select
                  aria-label="Itens por página"
                  value={itensPorPagina}
                  onChange={(e) => atualizarFiltro(setItensPorPagina, Number(e.target.value))}
                  className="h-7 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b192c] text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {OPCOES_ITENS_POR_PAGINA.map((qtd) => (
                    <option key={qtd} value={qtd}>
                      {qtd} / pág.
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPaginaAtual((p) => Math.max(1, p - 1))}
                  disabled={paginaSegura <= 1}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 disabled:opacity-45 cursor-pointer"
                >
                  <ChevronLeft size={14} /> Anterior
                </button>
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 px-2 tabular-nums">
                  {paginaSegura} / {totalPaginas}
                </span>
                <button
                  type="button"
                  onClick={() => setPaginaAtual((p) => Math.min(totalPaginas, p + 1))}
                  disabled={paginaSegura >= totalPaginas}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 disabled:opacity-45 cursor-pointer"
                >
                  Próxima <ChevronRight size={14} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      <ModalDetalheAuditoria
        log={logSelecionado}
        onClose={() => setLogSelecionado(null)}
      />
    </div>
  );
} 