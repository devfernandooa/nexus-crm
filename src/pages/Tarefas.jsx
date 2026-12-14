/**
 * @fileoverview Página de gestão de Tarefas e Lembretes do Nexus Hub.
 *
 * Responsabilidades:
 * - Exibir tarefas em modo Quadro (Kanban com Drag-and-Drop) ou Lista.
 * - Monitorar prazos e horários de lembretes em tempo real com painel de alertas e toasts.
 * - Permitir criação, edição, movimentação de status, conclusão e exclusão com auditoria.
 *
 * @module pages/Tarefas
 */

import { useListaPorEscopo } from '@/hooks/useListaPorEscopo';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useAuth } from '@/hooks/useAuth';
import {
  escutarTarefas,
  adicionarTarefa,
  atualizarTarefa,
  deletarTarefa,
  construirAlertasTarefas,
} from '@/services/tarefaService';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import PageHeader from '@/components/ui/PageHeader';
import Modal from '@/components/ui/Modal';
import ConfirmModal from '@/components/ui/ConfirmModal';
import toast from 'react-hot-toast';
import {
  CheckSquare,
  Plus,
  Search,
  Calendar,
  Clock,
  AlertCircle,
  CheckCircle2,
  Pencil,
  Trash2,
  LayoutList,
  Kanban,
  Bell,
  BellRing,
  GripVertical,
  Filter,
  Sparkles,
} from 'lucide-react';

const BOTAO_PRIMARIO_CLASS =
  'h-9 px-3.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 ' +
  'bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 ' +
  'text-white dark:text-slate-950 transition-colors shadow-2xs shrink-0 cursor-pointer disabled:opacity-60';

const BOTAO_SECUNDARIO_CLASS =
  'h-9 px-3.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 ' +
  'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 ' +
  'text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 ' +
  'transition-colors shadow-2xs shrink-0 cursor-pointer';

const INPUT_PADRAO_CLASS =
  'w-full h-9 px-3 text-xs sm:text-sm rounded-lg ' +
  'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 ' +
  'text-slate-800 dark:text-slate-100 placeholder:text-slate-400 ' +
  'focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition-all';

const SELECT_PADRAO_CLASS =
  'w-full h-9 px-3 text-xs sm:text-sm font-medium rounded-lg cursor-pointer ' +
  'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 ' +
  'text-slate-800 dark:text-slate-100 ' +
  'focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition-all';

const COLUNAS_KANBAN = [
  {
    id: 'pendente',
    titulo: 'Pendentes',
    dotClass: 'bg-amber-500',
    badgeClass:
      'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200/70 dark:border-amber-500/25',
  },
  {
    id: 'em_andamento',
    titulo: 'Em Andamento',
    dotClass: 'bg-blue-500',
    badgeClass:
      'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200/70 dark:border-blue-500/25',
  },
  {
    id: 'concluida',
    titulo: 'Concluídas',
    dotClass: 'bg-emerald-500',
    badgeClass:
      'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200/70 dark:border-emerald-500/25',
  },
];

const PRIORIDADES = {
  baixa: {
    label: 'Baixa',
    badge: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300',
  },
  media: {
    label: 'Média',
    badge:
      'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-500/25',
  },
  alta: {
    label: 'Alta',
    badge:
      'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border border-red-200/70 dark:border-red-500/25',
  },
};

const OPCOES_LEMBRETE = [
  { valor: 0, label: 'No horário exato' },
  { valor: 15, label: '15 minutos antes' },
  { valor: 30, label: '30 minutos antes' },
  { valor: 60, label: '1 hora antes' },
  { valor: 120, label: '2 horas antes' },
  { valor: 1440, label: '1 dia antes' },
];

/**
 * Normaliza o status da tarefa para `'pendente'`, `'em_andamento'` ou `'concluida'`.
 *
 * @param {Object} tarefa - Objeto da tarefa.
 * @returns {'pendente'|'em_andamento'|'concluida'}
 */
function obterStatusNormalizado(tarefa) {
  if (tarefa?.concluida || tarefa?.status === 'concluida') return 'concluida';
  if (tarefa?.status === 'em_andamento') return 'em_andamento';
  return 'pendente';
}

/**
 * Formata data no padrão `AAAA-MM-DD` para `DD/MM/AAAA`.
 *
 * @param {string} dataStr - Data no formato ISO/curto.
 * @returns {string}
 */
function formatarData(dataStr) {
  if (!dataStr) return '';
  const partes = String(dataStr).split('-');
  if (partes.length === 3) {
    return `${partes[2]}/${partes[1]}/${partes[0]}`;
  }
  return dataStr;
}

/**
 * Verifica se a tarefa não concluída já ultrapassou a data/hora de vencimento.
 *
 * @param {Object} tarefa - Objeto da tarefa.
 * @param {Date} [agora=new Date()] - Instante atual de referência.
 * @returns {boolean}
 */
function verificarVencida(tarefa, agora = new Date()) {
  if (!tarefa?.dataVencimento || obterStatusNormalizado(tarefa) === 'concluida') {
    return false;
  }
  const [ano, mes, dia] = String(tarefa.dataVencimento).split('-').map(Number);
  if (!ano || !mes || !dia) return false;

  let hora = 23;
  let min = 59;
  const temHora =
    tarefa.horaVencimento && /^\d{2}:\d{2}$/.test(tarefa.horaVencimento);

  if (temHora) {
    const [h, m] = tarefa.horaVencimento.split(':').map(Number);
    hora = h;
    min = m;
  }

  const limiteMs = new Date(ano, mes - 1, dia, hora, min, 0, 0).getTime();
  return agora.getTime() > limiteMs;
}

/**
 * Componente principal da página de Tarefas e Lembretes.
 *
 * @returns {JSX.Element}
 */
export default function Tarefas() {
  const { user, dadosUsuario } = useAuth();
  const [tarefas, setTarefas, loading] = useListaPorEscopo(
    dadosUsuario?.empresaId && user?.uid && JSON.stringify([dadosUsuario.empresaId, user.uid])
  );
  const [agora, setAgora] = useState(() => new Date());

  // Visualização e filtros
  const [visualizacao, setVisualizacao] = useState('kanban'); // 'kanban' | 'lista'
  const [busca, setBusca] = useState('');
  const [filtroPrioridade, setFiltroPrioridade] = useState('todas');
  const [filtroSituacao, setFiltroSituacao] = useState('todas'); // 'todas' | 'vencidas' | 'hoje' | 'pendentes'
  const [mostrarPainelAlertas, setMostrarPainelAlertas] = useState(true);

  // Controle de notificações toast já disparadas nesta sessão
  const alertasDisparadosRef = useRef(new Set());

  // Modal Criar / Editar Tarefa
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [tarefaEditando, setTarefaEditando] = useState(null);
  const [salvando, setSalvando] = useState(false);
  const [form, setForm] = useState({
    titulo: '',
    descricao: '',
    dataVencimento: '',
    horaVencimento: '',
    lembreteMinutos: 15,
    notificarAtivo: true,
    prioridade: 'media',
    status: 'pendente',
  });

  // Modal Confirmação de Exclusão
  const [confirmacaoExclusao, setConfirmacaoExclusao] = useState({
    aberto: false,
    id: null,
    titulo: '',
  });

  const canWrite = ['admin', 'vendedor'].includes(
    String(dadosUsuario?.role || '').toLowerCase()
  );

  // Relógio de 30s para reavaliar horários de notificação e vencimentos em tempo real
  useEffect(() => {
    const interval = setInterval(() => {
      setAgora(new Date());
    }, 30 * 1000);
    return () => clearInterval(interval);
  }, []);

  // Escuta tarefas do usuário em tempo real via tarefaService
  useEffect(() => {
    if (!dadosUsuario?.empresaId || !user?.uid) return;

    const unsubscribe = escutarTarefas(
      dadosUsuario.empresaId,
      user.uid,
      (lista) => {
        setTarefas(lista);
      }
    );

    return () => unsubscribe();
  }, [dadosUsuario?.empresaId, user?.uid, setTarefas]);

  // Alertas calculados a partir de construirAlertasTarefas
  const alertasAtivos = useMemo(() => {
    return construirAlertasTarefas(tarefas, agora);
  }, [tarefas, agora]);

  // Dispara notificação visual (toast) ao atingir horário ou vencimento
  useEffect(() => {
    if (!alertasAtivos.length) return;

    alertasAtivos.forEach((alerta) => {
      const tarefaOrigem = tarefas.find((t) => t.id === alerta.tarefaId);
      if (tarefaOrigem?.notificarAtivo === false) return;

      if (!alertasDisparadosRef.current.has(alerta.id)) {
        alertasDisparadosRef.current.add(alerta.id);

        if (alerta.tipo === 'vencida') {
          toast.error(`${alerta.titulo}: ${alerta.mensagem}`, {
            id: alerta.id,
            duration: 6000,
          });
        } else if (alerta.tipo === 'lembrete') {
          toast(`${alerta.titulo} — ${alerta.mensagem}`, {
            id: alerta.id,
            icon: '🔔',
            duration: 6000,
          });
        }
      }
    });
  }, [alertasAtivos, tarefas]);

  // Métricas superiores
  const metricas = useMemo(() => {
    let pendentes = 0;
    let emAndamento = 0;
    let concluidas = 0;
    let atrasadas = 0;

    tarefas.forEach((t) => {
      const st = obterStatusNormalizado(t);
      if (st === 'pendente') pendentes += 1;
      else if (st === 'em_andamento') emAndamento += 1;
      else if (st === 'concluida') concluidas += 1;

      if (verificarVencida(t, agora)) atrasadas += 1;
    });

    return { pendentes, emAndamento, concluidas, atrasadas };
  }, [tarefas, agora]);

  // Filtragem unificada para Lista e Quadro Kanban
  const tarefasFiltradas = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    const anoH = agora.getFullYear();
    const mesH = String(agora.getMonth() + 1).padStart(2, '0');
    const diaH = String(agora.getDate()).padStart(2, '0');
    const hojeISO = `${anoH}-${mesH}-${diaH}`;

    return tarefas.filter((t) => {
      const st = obterStatusNormalizado(t);
      if (filtroPrioridade !== 'todas' && t.prioridade !== filtroPrioridade) {
        return false;
      }

      if (filtroSituacao === 'vencidas' && !verificarVencida(t, agora)) {
        return false;
      }
      if (
        filtroSituacao === 'hoje' &&
        (st === 'concluida' || t.dataVencimento !== hojeISO)
      ) {
        return false;
      }
      if (filtroSituacao === 'pendentes' && st === 'concluida') {
        return false;
      }

      if (!termo) return true;
      const titulo = String(t.titulo || '').toLowerCase();
      const desc = String(t.descricao || '').toLowerCase();
      return titulo.includes(termo) || desc.includes(termo);
    });
  }, [tarefas, busca, filtroPrioridade, filtroSituacao, agora]);

  /**
   * Solicita permissão ao navegador para exibição de notificações nativas.
   *
   * @returns {void}
   */
  function solicitarPermissaoNavegador() {
    if (!('Notification' in window)) {
      toast.error('Seu navegador não suporta notificações nativas.');
      return;
    }
    Notification.requestPermission().then((perm) => {
      if (perm === 'granted') {
        toast.success('Notificações do navegador ativadas!');
      } else {
        toast('Notificações nativas bloqueadas; os alertas continuarão aparecendo na tela.');
      }
    });
  }

  /**
   * Abre o modal para criar uma nova tarefa na coluna informada.
   *
   * @param {'pendente'|'em_andamento'|'concluida'} [statusInicial='pendente']
   * @returns {void}
   */
  function abrirModalNova(statusInicial = 'pendente') {
    setTarefaEditando(null);
    setForm({
      titulo: '',
      descricao: '',
      dataVencimento: '',
      horaVencimento: '',
      lembreteMinutos: 15,
      notificarAtivo: true,
      prioridade: 'media',
      status: statusInicial,
    });
    setIsModalOpen(true);
  }

  /**
   * Abre o modal preenchido com os dados de uma tarefa existente para edição.
   *
   * @param {Object} tarefa - Tarefa selecionada.
   * @returns {void}
   */
  function abrirModalEditar(tarefa) {
    setTarefaEditando(tarefa);
    setForm({
      titulo: tarefa.titulo || '',
      descricao: tarefa.descricao || '',
      dataVencimento: tarefa.dataVencimento || '',
      horaVencimento: tarefa.horaVencimento || '',
      lembreteMinutos: Number(tarefa.lembreteMinutos ?? 15),
      notificarAtivo: tarefa.notificarAtivo !== false,
      prioridade: tarefa.prioridade || 'media',
      status: obterStatusNormalizado(tarefa),
    });
    setIsModalOpen(true);
  }

  /**
   * Salva uma nova tarefa ou atualiza uma tarefa existente e registra na auditoria.
   *
   * @async
   * @param {import('react').FormEvent} e - Evento de envio do formulário.
   * @returns {Promise<void>}
   */
  async function handleSalvar(e) {
    e.preventDefault();
    if (!form.titulo.trim()) {
      toast.error('Informe o título da tarefa.');
      return;
    }

    setSalvando(true);
    const payload = {
      titulo: form.titulo.trim(),
      descricao: form.descricao.trim(),
      dataVencimento: form.dataVencimento || '',
      horaVencimento: form.horaVencimento || '',
      lembreteMinutos: form.notificarAtivo ? Number(form.lembreteMinutos || 0) : 0,
      notificarAtivo: Boolean(form.notificarAtivo),
      prioridade: form.prioridade,
      status: form.status,
      concluida: form.status === 'concluida',
    };

    if (tarefaEditando?.id) {
      const res = await atualizarTarefa(
        tarefaEditando.id,
        payload,
        dadosUsuario,
        tarefaEditando
      );
      if (res.sucesso) {
        alertasDisparadosRef.current.delete(`${tarefaEditando.id}__vencida`);
        alertasDisparadosRef.current.delete(`${tarefaEditando.id}__hoje`);
        alertasDisparadosRef.current.delete(`${tarefaEditando.id}__proximo`);
        toast.success('Tarefa atualizada!');
        setIsModalOpen(false);
        setTarefaEditando(null);
      } else {
        toast.error(res.erro || 'Erro ao atualizar tarefa.');
      }
    } else {
      const res = await adicionarTarefa(
        payload,
        dadosUsuario.empresaId,
        user.uid,
        dadosUsuario
      );
      if (res.sucesso) {
        toast.success(
          payload.status === 'concluida' ? 'Tarefa registrada!' : 'Tarefa criada com sucesso!'
        );
        setIsModalOpen(false);
      } else {
        toast.error(res.erro || 'Erro ao criar tarefa.');
      }
    }

    setSalvando(false);
  }

  /**
   * Alterna a tarefa entre concluída e pendente e registra a mudança na auditoria.
   *
   * @async
   * @param {Object} tarefa - Tarefa alvo.
   * @returns {Promise<void>}
   */
  async function handleAlternarConclusao(tarefa) {
    if (!canWrite) return;
    const jaConcluida = obterStatusNormalizado(tarefa) === 'concluida';
    const proximoStatus = jaConcluida ? 'pendente' : 'concluida';

    const res = await atualizarTarefa(
      tarefa.id,
      {
        status: proximoStatus,
        concluida: !jaConcluida,
      },
      dadosUsuario,
      tarefa
    );

    if (res.sucesso) {
      toast.success(
        !jaConcluida ? 'Tarefa concluída!' : 'Tarefa movida para pendentes.'
      );
    } else {
      toast.error('Não foi possível alterar o status.');
    }
  }

  /**
   * Atualiza o status da tarefa ao soltá-la em outra coluna do Kanban e registra na auditoria.
   *
   * @async
   * @param {import('@hello-pangea/dnd').DropResult} result - Resultado do evento de drag-and-drop.
   * @returns {Promise<void>}
   */
  async function handleDragEnd(result) {
    const { destination, source, draggableId } = result;
    if (!destination || !canWrite) return;
    if (
      destination.droppableId === source.droppableId &&
      destination.index === source.index
    ) {
      return;
    }

    const tarefaAnterior = tarefas.find((t) => t.id === draggableId) || null;
    const novoStatus = destination.droppableId;
    const isConcluida = novoStatus === 'concluida';

    setTarefas((prev) =>
      prev.map((t) =>
        t.id === draggableId
          ? { ...t, status: novoStatus, concluida: isConcluida }
          : t
      )
    );

    const res = await atualizarTarefa(
      draggableId,
      {
        status: novoStatus,
        concluida: isConcluida,
      },
      dadosUsuario,
      tarefaAnterior
    );

    if (!res.sucesso) {
      toast.error('Erro ao mover tarefa.');
    }
  }

  /**
   * Executa a exclusão definitiva da tarefa confirmada e registra na auditoria.
   *
   * @async
   * @returns {Promise<void>}
   */
  async function handleExcluir() {
    if (!confirmacaoExclusao.id) return;
    const tarefaAlvo = tarefas.find((t) => t.id === confirmacaoExclusao.id) || null;
    const res = await deletarTarefa(confirmacaoExclusao.id, dadosUsuario, tarefaAlvo);
    if (res.sucesso) {
      toast.success('Tarefa excluída.');
    } else {
      toast.error(res.erro || 'Erro ao excluir tarefa.');
    }
    setConfirmacaoExclusao({ aberto: false, id: null, titulo: '' });
  }

  const containerClass =
    'w-full max-md:h-[100dvh] max-md:max-h-[100dvh] max-md:overflow-y-auto max-md:overscroll-y-contain md:min-h-full md:h-auto md:overflow-visible overflow-x-hidden touch-pan-y flex flex-col px-4 sm:px-6 lg:px-7 py-4 sm:py-5 pb-28 md:pb-8 bg-slate-50/60 dark:bg-slate-950 transition-colors text-left space-y-4';

  return (
    <div className={containerClass}>
      <PageHeader
        icon={<CheckSquare size={18} />}
        title="Tarefas & Lembretes"
        subtitle="Arraste os cartões entre etapas, agende horários e acompanhe alertas de vencimento."
        action={
          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            <button
              type="button"
              onClick={() => setMostrarPainelAlertas((v) => !v)}
              className={`relative h-9 px-3 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 border transition-colors shadow-2xs cursor-pointer ${
                alertasAtivos.length > 0
                  ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-500/30'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
              title="Alternar painel de alertas e lembretes"
            >
              {alertasAtivos.length > 0 ? (
                <BellRing size={15} className="text-amber-600 dark:text-amber-400" />
              ) : (
                <Bell size={15} />
              )}
              <span className="hidden sm:inline">Alertas</span>
              {alertasAtivos.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-600 text-white leading-none">
                  {alertasAtivos.length}
                </span>
              )}
            </button>

            <div className="inline-flex h-9 items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => setVisualizacao('kanban')}
                className={`h-8 inline-flex items-center gap-1.5 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  visualizacao === 'kanban'
                    ? 'bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Kanban size={14} /> Quadro
              </button>
              <button
                type="button"
                onClick={() => setVisualizacao('lista')}
                className={`h-8 inline-flex items-center gap-1.5 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  visualizacao === 'lista'
                    ? 'bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <LayoutList size={14} /> Lista
              </button>
            </div>

            {canWrite && (
              <button
                type="button"
                onClick={() => abrirModalNova('pendente')}
                className={`${BOTAO_PRIMARIO_CLASS} flex-1 sm:flex-initial`}
              >
                <Plus size={16} /> Nova Tarefa
              </button>
            )}
          </div>
        }
      />

      {/* Central de Notificações e Tarefas Vencidas / Pendentes */}
      {mostrarPainelAlertas && alertasAtivos.length > 0 && (
        <div className="bg-white dark:bg-[#0b192c] rounded-xl border border-amber-200/90 dark:border-amber-500/25 shadow-2xs overflow-hidden shrink-0">
          <div className="px-4 py-2.5 bg-amber-50/80 dark:bg-amber-500/10 border-b border-amber-200/70 dark:border-amber-500/20 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-amber-900 dark:text-amber-200">
              <BellRing size={16} className="text-amber-600 dark:text-amber-400" />
              Lembretes e Tarefas que Exigem Atenção ({alertasAtivos.length})
            </div>
            <button
              type="button"
              onClick={solicitarPermissaoNavegador}
              className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
            >
              Ativar alertas no navegador
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-48 overflow-y-auto">
            {alertasAtivos.map((alerta) => {
              const isVencida = alerta.tipo === 'vencida';
              return (
                <div
                  key={alerta.id}
                  className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/80 dark:hover:bg-slate-900/40 transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isVencida ? 'bg-red-500 animate-pulse' : 'bg-amber-500'
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {alerta.titulo}
                      </p>
                      <p
                        className={`text-[11px] font-medium ${
                          isVencida
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {alerta.mensagem} • Prazo: {formatarData(alerta.dataVencimento)}
                        {alerta.horario ? ` às ${alerta.horario}` : ''}
                      </p>
                    </div>
                  </div>

                  {canWrite && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          const t = tarefas.find((item) => item.id === alerta.tarefaId);
                          if (t) abrirModalEditar(t);
                        }}
                        className="h-8 px-2.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                      >
                        Reagendar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const t = tarefas.find((item) => item.id === alerta.tarefaId);
                          if (t) handleAlternarConclusao(t);
                        }}
                        className="h-8 px-3 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 transition-colors cursor-pointer"
                      >
                        Concluir
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Cards de Resumo */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
        <button
          type="button"
          onClick={() =>
            setFiltroSituacao((s) => (s === 'pendentes' ? 'todas' : 'pendentes'))
          }
          className={`text-left bg-white dark:bg-[#0b192c] px-4 py-3 rounded-xl border shadow-2xs flex items-center justify-between transition-all cursor-pointer ${
            filtroSituacao === 'pendentes'
              ? 'border-amber-400 ring-2 ring-amber-500/20'
              : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300'
          }`}
        >
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Pendentes
            </p>
            <p className="text-lg font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
              {metricas.pendentes}
            </p>
          </div>
          <span className="p-2 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
            <Clock size={16} />
          </span>
        </button>

        <div className="bg-white dark:bg-[#0b192c] px-4 py-3 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Em Andamento
            </p>
            <p className="text-lg font-bold text-blue-600 dark:text-blue-400 tabular-nums mt-0.5">
              {metricas.emAndamento}
            </p>
          </div>
          <span className="p-2 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300">
            <Sparkles size={16} />
          </span>
        </div>

        <div className="bg-white dark:bg-[#0b192c] px-4 py-3 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Concluídas
            </p>
            <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
              {metricas.concluidas}
            </p>
          </div>
          <span className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 size={16} />
          </span>
        </div>

        <button
          type="button"
          onClick={() =>
            setFiltroSituacao((s) => (s === 'vencidas' ? 'todas' : 'vencidas'))
          }
          className={`text-left bg-white dark:bg-[#0b192c] px-4 py-3 rounded-xl border shadow-2xs flex items-center justify-between transition-all cursor-pointer ${
            filtroSituacao === 'vencidas'
              ? 'border-red-400 ring-2 ring-red-500/20'
              : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300'
          }`}
        >
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Vencidas
            </p>
            <p className="text-lg font-bold text-red-600 dark:text-red-400 tabular-nums mt-0.5">
              {metricas.atrasadas}
            </p>
          </div>
          <span className="p-2 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300">
            <AlertCircle size={16} />
          </span>
        </button>
      </div>

      {/* Barra de Busca e Filtros */}
      <div className="flex flex-col sm:flex-row gap-2.5 shrink-0">
        <div className="relative flex-1">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          <input
            type="text"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar tarefa por título ou descrição..."
            className="w-full h-9 pl-8 pr-3 text-xs sm:text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition-all"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Filter
              size={13}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <select
              value={filtroSituacao}
              onChange={(e) => setFiltroSituacao(e.target.value)}
              className="h-9 pl-8 pr-3 text-xs sm:text-sm font-medium rounded-lg cursor-pointer bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition-all"
            >
              <option value="todas">Todas as Situações</option>
              <option value="vencidas">Vencidas</option>
              <option value="hoje">Vencem Hoje</option>
              <option value="pendentes">Em Aberto</option>
            </select>
          </div>

          <select
            value={filtroPrioridade}
            onChange={(e) => setFiltroPrioridade(e.target.value)}
            className="h-9 px-3 text-xs sm:text-sm font-medium rounded-lg cursor-pointer bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition-all"
          >
            <option value="todas">Todas Prioridades</option>
            <option value="alta">Prioridade Alta</option>
            <option value="media">Prioridade Média</option>
            <option value="baixa">Prioridade Baixa</option>
          </select>
        </div>
      </div>

      {/* Área Principal: Quadro Drag-and-Drop ou Lista */}
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((col) => (
            <div
              key={col}
              className="bg-white dark:bg-[#0b192c] rounded-xl border border-slate-200/90 dark:border-slate-800 p-4 space-y-3 animate-pulse h-72"
            >
              <div className="h-5 w-1/3 bg-slate-100 dark:bg-slate-800 rounded" />
              <div className="h-20 bg-slate-100 dark:bg-slate-800 rounded-xl" />
              <div className="h-20 bg-slate-100 dark:bg-slate-800 rounded-xl" />
            </div>
          ))}
        </div>
      ) : visualizacao === 'kanban' ? (
        <DragDropContext onDragEnd={handleDragEnd}>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
            {COLUNAS_KANBAN.map((coluna) => {
              const itensColuna = tarefasFiltradas.filter(
                (t) => obterStatusNormalizado(t) === coluna.id
              );

              return (
                <div
                  key={coluna.id}
                  className="bg-white dark:bg-[#0b192c] rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex flex-col min-h-[380px]"
                >
                  <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 rounded-t-xl flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className={`w-2.5 h-2.5 rounded-full ${coluna.dotClass}`} />
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                        {coluna.titulo}
                      </h3>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-xs font-bold px-2 py-0.5 rounded-full border ${coluna.badgeClass}`}
                      >
                        {itensColuna.length}
                      </span>
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => abrirModalNova(coluna.id)}
                          className="p-1 rounded-lg text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition-colors cursor-pointer"
                          title={`Adicionar em ${coluna.titulo}`}
                        >
                          <Plus size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  <Droppable droppableId={coluna.id}>
                    {(provided, snapshot) => (
                      <div
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        className={`p-3 flex-1 space-y-2.5 min-h-[320px] rounded-b-xl transition-colors ${
                          snapshot.isDraggingOver
                            ? 'bg-emerald-50/60 dark:bg-emerald-500/10 ring-2 ring-inset ring-emerald-400/50'
                            : ''
                        }`}
                      >
                        {itensColuna.length === 0 && !snapshot.isDraggingOver && (
                          <div className="h-40 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl flex items-center justify-center text-xs text-slate-400 dark:text-slate-500 px-4 text-center">
                            Arraste um cartão para cá ou clique no + acima
                          </div>
                        )}

                        {itensColuna.map((tarefa, index) => {
                          const prio =
                            PRIORIDADES[tarefa.prioridade] || PRIORIDADES.media;
                          const vencida = verificarVencida(tarefa, agora);
                          const concluida =
                            obterStatusNormalizado(tarefa) === 'concluida';

                          return (
                            <Draggable
                              key={tarefa.id}
                              draggableId={tarefa.id}
                              index={index}
                              isDragDisabled={!canWrite}
                            >
                              {(dragProvided, dragSnapshot) => (
                                <div
                                  ref={dragProvided.innerRef}
                                  {...dragProvided.draggableProps}
                                  {...dragProvided.dragHandleProps}
                                  style={dragProvided.draggableProps.style}
                                  className={`group p-3.5 rounded-xl bg-slate-50/90 dark:bg-slate-900/90 border transition-all select-none ${
                                    dragSnapshot.isDragging
                                      ? 'border-emerald-500 shadow-lg ring-2 ring-emerald-500/30 rotate-1 bg-white dark:bg-slate-900'
                                      : vencida
                                        ? 'border-red-200 dark:border-red-500/35 hover:border-red-400'
                                        : 'border-slate-200/80 dark:border-slate-800 hover:border-emerald-400/70'
                                  } ${canWrite ? 'cursor-grab active:cursor-grabbing' : ''}`}
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-start gap-2 min-w-0">
                                      {canWrite && (
                                        <GripVertical
                                          size={14}
                                          className="mt-0.5 text-slate-300 dark:text-slate-600 group-hover:text-slate-400 shrink-0"
                                        />
                                      )}
                                      <p
                                        className={`text-xs sm:text-sm font-semibold leading-snug break-words ${
                                          concluida
                                            ? 'line-through text-slate-400 dark:text-slate-500'
                                            : 'text-slate-900 dark:text-white'
                                        }`}
                                      >
                                        {tarefa.titulo}
                                      </p>
                                    </div>

                                    {canWrite && (
                                      <div className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => abrirModalEditar(tarefa)}
                                          className="p-1 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-500/10 cursor-pointer"
                                          title="Editar tarefa"
                                        >
                                          <Pencil size={13} />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setConfirmacaoExclusao({
                                              aberto: true,
                                              id: tarefa.id,
                                              titulo: tarefa.titulo,
                                            })
                                          }
                                          className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                                          title="Excluir tarefa"
                                        >
                                          <Trash2 size={13} />
                                        </button>
                                      </div>
                                    )}
                                  </div>

                                  {tarefa.descricao && (
                                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 line-clamp-2 pl-5">
                                      {tarefa.descricao}
                                    </p>
                                  )}

                                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 mt-2.5 border-t border-slate-200/60 dark:border-slate-800/80">
                                    <div className="flex items-center gap-1.5">
                                      <span
                                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${prio.badge}`}
                                      >
                                        {prio.label}
                                      </span>
                                      {vencida && (
                                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300">
                                          Vencida
                                        </span>
                                      )}
                                    </div>

                                    {tarefa.dataVencimento && (
                                      <span
                                        className={`inline-flex items-center gap-1 text-[11px] ${
                                          vencida
                                            ? 'text-red-600 dark:text-red-400 font-semibold'
                                            : 'text-slate-500 dark:text-slate-400'
                                        }`}
                                      >
                                        <Calendar size={11} />
                                        {formatarData(tarefa.dataVencimento)}
                                        {tarefa.horaVencimento
                                          ? ` • ${tarefa.horaVencimento}`
                                          : ''}
                                        {tarefa.notificarAtivo !== false &&
                                          tarefa.horaVencimento && (
                                            <Bell
                                              size={10}
                                              className="text-emerald-600 dark:text-emerald-400 ml-0.5"
                                            />
                                          )}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              )}
                            </Draggable>
                          );
                        })}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                </div>
              );
            })}
          </div>
        </DragDropContext>
      ) : (
        /* Visão em Lista */
        <div className="bg-white dark:bg-[#0b192c] rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden">
          {tarefasFiltradas.length === 0 ? (
            <div className="p-10 text-center space-y-1.5">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Nenhuma tarefa encontrada
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Crie uma nova tarefa ou ajuste os filtros acima.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {tarefasFiltradas.map((tarefa) => {
                const concluida =
                  obterStatusNormalizado(tarefa) === 'concluida';
                const vencida = verificarVencida(tarefa, agora);
                const prio = PRIORIDADES[tarefa.prioridade] || PRIORIDADES.media;

                return (
                  <div
                    key={tarefa.id}
                    className={`px-4 py-3.5 flex items-start sm:items-center justify-between gap-3 group hover:bg-emerald-50/40 dark:hover:bg-emerald-500/5 transition-colors ${
                      concluida ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        disabled={!canWrite}
                        onClick={() => handleAlternarConclusao(tarefa)}
                        className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                          concluida
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'border-slate-300 dark:border-slate-600 hover:border-emerald-500'
                        }`}
                        title={concluida ? 'Reabrir tarefa' : 'Concluir tarefa'}
                      >
                        {concluida && <CheckCircle2 size={13} />}
                      </button>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p
                            className={`text-sm font-semibold ${
                              concluida
                                ? 'line-through text-slate-400 dark:text-slate-500'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {tarefa.titulo}
                          </p>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${prio.badge}`}
                          >
                            {prio.label}
                          </span>
                          {vencida && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300">
                              Vencida
                            </span>
                          )}
                        </div>

                        {tarefa.descricao && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                            {tarefa.descricao}
                          </p>
                        )}

                        {(tarefa.dataVencimento || tarefa.horaVencimento) && (
                          <div className="flex items-center gap-3 mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {tarefa.dataVencimento && (
                              <span
                                className={`inline-flex items-center gap-1 ${
                                  vencida
                                    ? 'text-red-600 dark:text-red-400 font-semibold'
                                    : ''
                                }`}
                              >
                                <Calendar size={12} />{' '}
                                {formatarData(tarefa.dataVencimento)}
                              </span>
                            )}
                            {tarefa.horaVencimento && (
                              <span className="inline-flex items-center gap-1">
                                <Clock size={12} /> {tarefa.horaVencimento}
                              </span>
                            )}
                            {tarefa.notificarAtivo !== false &&
                              tarefa.horaVencimento && (
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                                  <Bell size={11} /> Lembrete ativo
                                </span>
                              )}
                          </div>
                        )}
                      </div>
                    </div>

                    {canWrite && (
                      <div className="flex items-center gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0">
                        <button
                          type="button"
                          onClick={() => abrirModalEditar(tarefa)}
                          className="p-1.5 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition-colors cursor-pointer"
                          title="Editar tarefa"
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmacaoExclusao({
                              aberto: true,
                              id: tarefa.id,
                              titulo: tarefa.titulo,
                            })
                          }
                          className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors cursor-pointer"
                          title="Excluir tarefa"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal Criar / Editar Tarefa com Programação de Horário e Notificação */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={tarefaEditando ? 'Editar Tarefa' : 'Nova Tarefa'}
        icon={<CheckSquare size={18} />}
      >
        <form onSubmit={handleSalvar} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Título da Tarefa *
            </label>
            <input
              type="text"
              value={form.titulo}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, titulo: e.target.value }))
              }
              className={INPUT_PADRAO_CLASS}
              required
              placeholder="Ex.: Enviar proposta comercial atualizada"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Descrição / Observações
            </label>
            <textarea
              rows={3}
              value={form.descricao}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, descricao: e.target.value }))
              }
              className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition-all resize-none"
              placeholder="Contexto ou próximos passos da tarefa..."
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Data de Vencimento
              </label>
              <input
                type="date"
                value={form.dataVencimento}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, dataVencimento: e.target.value }))
                }
                className={INPUT_PADRAO_CLASS}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Horário do Compromisso
              </label>
              <input
                type="time"
                value={form.horaVencimento}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, horaVencimento: e.target.value }))
                }
                className={INPUT_PADRAO_CLASS}
              />
            </div>
          </div>

          {/* Configuração de Notificação */}
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-2.5">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Bell size={14} className="text-emerald-600 dark:text-emerald-400" />
                Notificar sobre vencimento / lembrete
              </span>
              <input
                type="checkbox"
                checked={form.notificarAtivo}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    notificarAtivo: e.target.checked,
                  }))
                }
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
            </label>

            {form.notificarAtivo && (
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Quando disparar o lembrete
                </label>
                <select
                  value={form.lembreteMinutos}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      lembreteMinutos: Number(e.target.value),
                    }))
                  }
                  className={SELECT_PADRAO_CLASS}
                >
                  {OPCOES_LEMBRETE.map((op) => (
                    <option key={op.valor} value={op.valor}>
                      {op.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Prioridade
              </label>
              <select
                value={form.prioridade}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, prioridade: e.target.value }))
                }
                className={SELECT_PADRAO_CLASS}
              >
                <option value="baixa">Baixa</option>
                <option value="media">Média</option>
                <option value="alta">Alta</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Coluna / Status
              </label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, status: e.target.value }))
                }
                className={SELECT_PADRAO_CLASS}
              >
                <option value="pendente">Pendente</option>
                <option value="em_andamento">Em Andamento</option>
                <option value="concluida">Concluída</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className={BOTAO_SECUNDARIO_CLASS}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={salvando}
              className={BOTAO_PRIMARIO_CLASS}
            >
              {salvando
                ? 'Salvando...'
                : tarefaEditando
                  ? 'Salvar Alterações'
                  : 'Criar Tarefa'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal de Confirmação de Exclusão */}
      <ConfirmModal
        isOpen={confirmacaoExclusao.aberto}
        onClose={() =>
          setConfirmacaoExclusao({ aberto: false, id: null, titulo: '' })
        }
        onConfirm={handleExcluir}
        title="Excluir Tarefa"
        message={`Deseja excluir permanentemente a tarefa "${confirmacaoExclusao.titulo}"?`}
        confirmText="Sim, excluir"
      />
    </div>
  );
}
