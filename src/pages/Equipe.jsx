/**
 * @fileoverview Página de Gestão de Equipa, Convites e Desbloqueios do Nexus Hub.
 *
 * Responsabilidades:
 * - Gerir o nome da equipa, membros (`usuarios`), convites pendentes e solicitações de desbloqueio.
 * - Permitir adicionar membros diretamente, convidar por e-mail, reenviar/cancelar convites,
 *   editar dados/função, ativar/inativar e redistribuir negócios antes da remoção de um membro.
 * - Delegar operações de persistência e auditoria (`modulo: 'equipe'`) ao `equipeService`.
 *
 * @module pages/Equipe
 */

import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '@/hooks/useAuth';
import {
  escutarEquipe,
  escutarConvites,
  escutarNomeEquipe,
  salvarNomeEquipe,
  criarConvite,
  reenviarConvite,
  adicionarMembroEquipe,
  cancelarConvite,
  atualizarDadosMembro,
  alternarStatusMembro,
  buscarNegociosPorResponsavel,
  redistribuirNegociosResponsavel,
  removerMembroEquipe,
  escutarSolicitacoesDesbloqueio,
  aprovarSolicitacaoDesbloqueio,
  recusarSolicitacaoDesbloqueio,
} from '@/services/equipeService';
import Modal from '@/components/ui/Modal';
import ConfirmModal from '@/components/ui/ConfirmModal';
import PageHeader from '@/components/ui/PageHeader';
import toast from 'react-hot-toast';
import {
  Users,
  UserPlus,
  Mail,
  Trash2,
  Shield,
  User,
  Pencil,
  Search,
  Clock,
  Check,
  X,
  Phone,
  Briefcase,
  Copy,
  RotateCw,
  UserCheck,
  UserX,
  ShieldAlert,
  ArrowRightLeft,
} from 'lucide-react';

const BOTAO_PRIMARIO_CLASS =
  'h-9 px-3.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 ' +
  'bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 ' +
  'text-white dark:text-slate-950 transition-colors shadow-2xs shrink-0 cursor-pointer disabled:opacity-60';

const BOTAO_SECUNDARIO_CLASS =
  'h-9 px-3.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 ' +
  'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 ' +
  'text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 ' +
  'transition-colors shadow-2xs shrink-0 cursor-pointer disabled:opacity-60';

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

/**
 * Formata a chave de função (`role`) para rótulo amigável em português.
 *
 * @param {string} role - Função atribuída ao membro ou convite.
 * @returns {string} Rótulo formatado para exibição na interface.
 */
function formatarRole(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'admin' || r === 'administrador') return 'Admin';
  if (r === 'vendedor') return 'Vendedor';
  if (r === 'leitor') return 'Leitor';
  return role || 'Membro';
}

function membroEstaAtivoOperacionalmente(membro) {
  if (membro?.statusEquipe === 'removido') return false;
  if (membro?.statusEquipe === 'ativo') return true;
  if (membro?.statusEquipe === 'inativo') return false;
  return membro?.ativo !== false;
}

/**
 * Componente principal da página de Gestão de Equipa.
 *
 * @returns {JSX.Element} Elemento JSX da página de gestão de equipa.
 */
export default function Equipe() {
  const { dadosUsuario, isSuperAdmin } = useAuth();
  const [membros, setMembros] = useState([]);
  const [convites, setConvites] = useState([]);
  const [solicitacoes, setSolicitacoes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busca, setBusca] = useState('');
  const [alternandoId, setAlternandoId] = useState(null);
  const [reenviandoId, setReenviandoId] = useState(null);
  const [processandoSolicitacaoId, setProcessandoSolicitacaoId] = useState(null);
  const [verificandoVinculosId, setVerificandoVinculosId] = useState(null);

  const [nomeEquipe, setNomeEquipe] = useState('');
  const [editandoNomeEquipe, setEditandoNomeEquipe] = useState(false);
  const [rascunhoNomeEquipe, setRascunhoNomeEquipe] = useState('');
  const [salvandoNomeEquipe, setSalvandoNomeEquipe] = useState(false);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [novoMembro, setNovoMembro] = useState({
    nome: '',
    email: '',
    telefone: '',
    cargo: '',
    role: 'vendedor',
  });
  const [adicionandoMembro, setAdicionandoMembro] = useState(false);

  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [emailConvite, setEmailConvite] = useState('');
  const [roleConvite, setRoleConvite] = useState('vendedor');
  const [enviandoConvite, setEnviandoConvite] = useState(false);

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [membroEditando, setMembroEditando] = useState(null);
  const [formEdicao, setFormEdicao] = useState({
    nome: '',
    email: '',
    telefone: '',
    cargo: '',
    role: 'vendedor',
  });
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);

  const [redistribuicaoModal, setRedistribuicaoModal] = useState({
    aberto: false,
    membroOrigem: null,
    negocios: [],
    novoResponsavelId: '',
    removerAposRedistribuir: true,
    salvando: false,
  });

  const [confirmacao, setConfirmacao] = useState({
    aberto: false,
    tipo: null,
    id: null,
    snapshot: null,
    titulo: '',
    mensagem: '',
    textoBotao: 'Confirmar',
  });

  const isCurrentAdmin =
    Boolean(isSuperAdmin) || String(dadosUsuario?.role || '').toLowerCase() === 'admin';

  useEffect(() => {
    let ativo = true;

    // Adia a atualização de estado para o próximo microtask para evitar renders síncronos em cascata.
    if (!dadosUsuario?.empresaId) {
      queueMicrotask(() => {
        if (ativo) setLoading(false);
      });
      return () => {
        ativo = false;
      };
    }

    const unsubNome = escutarNomeEquipe(dadosUsuario.empresaId, (nomeSalvo) => {
      if (ativo) {
        const valorPadrao = nomeSalvo || dadosUsuario?.nomeEmpresa || 'Equipa Principal';
        setNomeEquipe(valorPadrao);
        setRascunhoNomeEquipe(valorPadrao);
      }
    });

    const unsubEquipe = escutarEquipe(dadosUsuario.empresaId, (lista) => {
      if (ativo) setMembros(lista);
    });

    const unsubConvites = escutarConvites(dadosUsuario.empresaId, (lista) => {
      if (ativo) {
        setConvites(lista);
        setLoading(false);
      }
    });

    const unsubSolicitacoes = isCurrentAdmin
      ? escutarSolicitacoesDesbloqueio(dadosUsuario.empresaId, (lista) => {
        if (ativo) setSolicitacoes(lista);
      })
      : () => { };

    return () => {
      ativo = false;
      unsubNome();
      unsubEquipe();
      unsubConvites();
      unsubSolicitacoes();
    };
  }, [dadosUsuario?.empresaId, dadosUsuario?.nomeEmpresa, isCurrentAdmin]);

  const membrosFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    if (!termo) return membros;
    return membros.filter((m) => {
      const nome = String(m.nome || m.email?.split('@')[0] || '').toLowerCase();
      const mail = String(m.email || '').toLowerCase();
      const tel = String(m.telefone || '').toLowerCase();
      const cargoFuncao = `${m.cargo || ''} ${m.role || ''}`.toLowerCase();
      return (
        nome.includes(termo) ||
        mail.includes(termo) ||
        tel.includes(termo) ||
        cargoFuncao.includes(termo)
      );
    });
  }, [membros, busca]);

  const convitesFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    if (!termo) return convites;
    return convites.filter((c) => {
      const mail = String(c.email || '').toLowerCase();
      const cargo = String(c.role || '').toLowerCase();
      return mail.includes(termo) || cargo.includes(termo);
    });
  }, [convites, busca]);

  const totalAdmins = useMemo(
    () => membros.filter((m) => String(m.role || '').toLowerCase() === 'admin').length,
    [membros]
  );

  const candidatosRedistribuicao = useMemo(() => {
    const origemId = redistribuicaoModal.membroOrigem?.id;
    return membros.filter(
      (m) =>
        m.id !== origemId &&
        membroEstaAtivoOperacionalmente(m) &&
        ['admin', 'vendedor'].includes(String(m.role || '').toLowerCase())
    );
  }, [membros, redistribuicaoModal.membroOrigem]);

  /**
   * Guarda o novo nome da equipa e regista a alteração na auditoria.
   *
   * @async
   * @param {import('react').FormEvent} [e] - Evento opcional de submissão do formulário.
   * @returns {Promise<void>}
   */
  async function handleSalvarNomeEquipe(e) {
    e?.preventDefault?.();
    if (!rascunhoNomeEquipe.trim()) {
      toast.error('Digite um nome para a equipa.');
      return;
    }
    setSalvandoNomeEquipe(true);
    const res = await salvarNomeEquipe(
      dadosUsuario.empresaId,
      rascunhoNomeEquipe,
      dadosUsuario
    );
    if (res.sucesso) {
      setNomeEquipe(rascunhoNomeEquipe.trim());
      setEditandoNomeEquipe(false);
      toast.success('Nome da equipa atualizado!');
    } else {
      toast.error(res.erro || 'Erro ao salvar nome da equipa.');
    }
    setSalvandoNomeEquipe(false);
  }

  /**
   * Adiciona um membro diretamente à equipa e regista na auditoria.
   *
   * @async
   * @param {import('react').FormEvent} e - Evento de submissão do formulário.
   * @returns {Promise<void>}
   */
  async function handleAdicionarMembro(e) {
    e.preventDefault();
    setAdicionandoMembro(true);
    const res = await adicionarMembroEquipe(
      dadosUsuario.empresaId,
      novoMembro,
      dadosUsuario
    );
    if (res.sucesso) {
      toast.success('Membro adicionado à equipa!');
      setNovoMembro({
        nome: '',
        email: '',
        telefone: '',
        cargo: '',
        role: 'vendedor',
      });
      setIsAddModalOpen(false);
    } else {
      toast.error(res.erro || 'Erro ao adicionar membro.');
    }
    setAdicionandoMembro(false);
  }

  /**
   * Cria um convite por e-mail e regista na auditoria.
   *
   * @async
   * @param {import('react').FormEvent} e - Evento de submissão do formulário.
   * @returns {Promise<void>}
   */
  async function handleConvidar(e) {
    e.preventDefault();
    setEnviandoConvite(true);
    const resultado = await criarConvite(
      emailConvite,
      dadosUsuario.empresaId,
      roleConvite,
      dadosUsuario
    );

    if (resultado.sucesso) {
      await copiarLinkConvite(resultado.token);
      setEmailConvite('');
      setRoleConvite('vendedor');
      setIsInviteModalOpen(false);
    } else {
      toast.error(resultado.erro || 'Não foi possível criar o convite.');
    }
    setEnviandoConvite(false);
  }

  async function copiarLinkConvite(token) {
    const link = new URL('/cadastro', window.location.origin);
    link.searchParams.set('token', token);
    try {
      await navigator.clipboard.writeText(link.toString());
      toast.success('Link seguro do convite copiado. Compartilhe-o com o destinatário.');
    } catch {
      window.prompt('Copie e compartilhe este link. Ele contém o token secreto do convite:', link.toString());
    }
  }

  /**
   * Copia os dados resumidos do convite para a área de transferência.
   *
   * @async
   * @param {Object} convite - Documento de convite pendente.
   * @returns {Promise<void>}
   */
  async function handleCopiarConvite(convite) {
    const resultado = await reenviarConvite(convite.id, convite.tokenVersion, dadosUsuario);
    if (!resultado.sucesso) {
      toast.error(resultado.erro || 'Não foi possível gerar um novo link de convite.');
      return;
    }
    await copiarLinkConvite(resultado.token);
  }

  /**
   * Reenvia um convite pendente através do serviço e regista o evento na auditoria.
   *
   * @async
   * @param {Object} convite - Documento de convite pendente.
   * @returns {Promise<void>}
   */
  async function handleReenviarConvite(convite) {
    if (!convite?.id) return;
    setReenviandoId(convite.id);
    const resultado = await reenviarConvite(convite.id, convite.tokenVersion, dadosUsuario);
    if (resultado.sucesso) {
      await copiarLinkConvite(resultado.token);
    } else {
      toast.error(resultado.erro || 'Erro ao reenviar convite.');
    }
    setReenviandoId(null);
  }

  /**
   * Alterna um membro entre ativo e inativo e regista na auditoria.
   *
   * @async
   * @param {Object} membro - Documento do membro da equipa.
   * @returns {Promise<void>}
   */
  async function handleAlternarStatus(membro) {
    if (membro.id === dadosUsuario?.uid) {
      toast.error('Não pode desativar a sua própria conta.');
      return;
    }

    const proximoStatus = !membroEstaAtivoOperacionalmente(membro);
    setAlternandoId(membro.id);
    const res = await alternarStatusMembro(
      membro.id,
      proximoStatus,
      dadosUsuario,
      membro
    );
    if (res.sucesso) {
      toast.success(proximoStatus ? 'Membro ativado!' : 'Membro desativado!');
    } else {
      toast.error(res.erro || 'Erro ao alterar status do membro.');
    }
    setAlternandoId(null);
  }

  /**
   * Aprova uma solicitação de desbloqueio e regista na auditoria.
   *
   * @async
   * @param {Object} solicitacao - Solicitação pendente de desbloqueio.
   * @returns {Promise<void>}
   */
  async function handleAprovarSolicitacao(solicitacao) {
    setProcessandoSolicitacaoId(solicitacao.id);
    const res = await aprovarSolicitacaoDesbloqueio(
      solicitacao.id,
      solicitacao.usuarioId,
      dadosUsuario,
      solicitacao
    );
    if (res.sucesso) {
      toast.success(`Conta de ${solicitacao.nome || solicitacao.email} reativada!`);
    } else {
      toast.error(res.erro || 'Erro ao aprovar solicitação.');
    }
    setProcessandoSolicitacaoId(null);
  }

  /**
   * Recusa uma solicitação de desbloqueio e regista na auditoria.
   *
   * @async
   * @param {Object} solicitacao - Solicitação pendente de desbloqueio.
   * @returns {Promise<void>}
   */
  async function handleRecusarSolicitacao(solicitacao) {
    setProcessandoSolicitacaoId(solicitacao.id);
    const res = await recusarSolicitacaoDesbloqueio(
      solicitacao.id,
      dadosUsuario,
      solicitacao
    );
    if (res.sucesso) {
      toast.success('Solicitação recusada.');
    } else {
      toast.error(res.erro || 'Erro ao recusar solicitação.');
    }
    setProcessandoSolicitacaoId(null);
  }

  /**
   * Abre o modal de confirmação para cancelar um convite pendente.
   *
   * @param {Object} convite - Documento de convite pendente.
   * @returns {void}
   */
  function solicitarCancelarConvite(convite) {
    setConfirmacao({
      aberto: true,
      tipo: 'convite',
      id: convite.id,
      titulo: 'Cancelar Convite',
      mensagem: `Deseja cancelar o convite pendente para ${convite.email}?`,
      textoBotao: 'Sim, cancelar',
    });
  }

  /**
   * Abre o modal de edição de dados e função de um membro.
   *
   * @param {Object} membro - Documento do membro da equipa.
   * @returns {void}
   */
  function abrirEditarMembro(membro) {
    setMembroEditando(membro);
    setFormEdicao({
      nome: membro.nome || membro.email?.split('@')[0] || '',
      email: membro.email || '',
      telefone: membro.telefone || '',
      cargo: membro.cargo || '',
      role: membro.role || 'vendedor',
    });
    setIsEditModalOpen(true);
  }

  /**
   * Guarda as alterações do membro e regista na auditoria.
   *
   * @async
   * @param {import('react').FormEvent} e - Evento de submissão do formulário.
   * @returns {Promise<void>}
   */
  async function handleSalvarEdicao(e) {
    e.preventDefault();
    if (!membroEditando?.id) return;

    if (!formEdicao.nome.trim() || !formEdicao.email.trim()) {
      toast.error('Nome e e-mail são obrigatórios.');
      return;
    }

    setSalvandoEdicao(true);
    const resultado = await atualizarDadosMembro(
      membroEditando.id,
      formEdicao,
      dadosUsuario,
      membroEditando
    );

    if (resultado.sucesso) {
      toast.success('Dados do membro atualizados!');
      setIsEditModalOpen(false);
      setMembroEditando(null);
    } else {
      toast.error('Erro ao atualizar dados do membro.');
    }
    setSalvandoEdicao(false);
  }

  /**
   * Verifica negócios vinculados ao membro antes de remover ou abrir o fluxo de redistribuição.
   *
   * @async
   * @param {Object} membro - Documento do membro da equipa.
   * @returns {Promise<void>}
   */
  async function solicitarRemoverMembro(membro) {
    if (membro.id === dadosUsuario?.uid) {
      toast.error('Não pode remover a sua própria conta da equipa.');
      return;
    }

    setVerificandoVinculosId(membro.id);
    const consulta = await buscarNegociosPorResponsavel(dadosUsuario?.empresaId, membro);
    setVerificandoVinculosId(null);

    if (!consulta.sucesso) {
      toast.error(consulta.erro || 'Erro ao verificar negócios vinculados ao membro.');
      return;
    }

    // Exige redistribuição prévia para evitar negócios órfãos quando há cartões vinculados.
    if (consulta.negocios.length > 0) {
      const primeiroCandidato = membros.find(
        (m) =>
          m.id !== membro.id &&
          membroEstaAtivoOperacionalmente(m) &&
          ['admin', 'vendedor'].includes(String(m.role || '').toLowerCase())
      );

      setRedistribuicaoModal({
        aberto: true,
        membroOrigem: membro,
        negocios: consulta.negocios,
        novoResponsavelId: primeiroCandidato?.id || '',
        removerAposRedistribuir: true,
        salvando: false,
      });
      return;
    }

    setConfirmacao({
      aberto: true,
      tipo: 'membro',
      id: membro.id,
      snapshot: membro,
      titulo: 'Remover Membro',
      mensagem: `Tem certeza que deseja remover ${membro.nome || membro.email} da equipa? Perderá o acesso aos dados da empresa.`,
      textoBotao: 'Sim, remover',
    });
  }

  /**
   * Confirma a redistribuição de negócios e, se marcado, remove o membro registando na auditoria.
   *
   * @async
   * @param {import('react').FormEvent} e - Evento de submissão do formulário.
   * @returns {Promise<void>}
   */
  async function handleConfirmarRedistribuicao(e) {
    e.preventDefault();
    const origem = redistribuicaoModal.membroOrigem;
    if (!origem?.id || !dadosUsuario?.empresaId) return;

    const destino = membros.find((m) => m.id === redistribuicaoModal.novoResponsavelId);
    if (!destino) {
      toast.error('Selecione um membro ativo para receber os negócios.');
      return;
    }

    setRedistribuicaoModal((prev) => ({ ...prev, salvando: true }));

    const resDist = await redistribuirNegociosResponsavel(
      dadosUsuario.empresaId,
      origem,
      destino,
      dadosUsuario
    );

    if (!resDist.sucesso) {
      toast.error(resDist.erro || 'Erro ao redistribuir negócios.');
      setRedistribuicaoModal((prev) => ({ ...prev, salvando: false }));
      return;
    }

    toast.success(
      `${resDist.quantidade} negócio(s) transferido(s) para ${destino.nome || destino.email}!`
    );

    if (redistribuicaoModal.removerAposRedistribuir) {
      const resRem = await removerMembroEquipe(
        origem.id,
        dadosUsuario.empresaId,
        origem,
        dadosUsuario
      );
      if (resRem.sucesso) {
        toast.success('Membro removido da equipa após a redistribuição!');
      } else {
        toast.error(
          resRem.erro || 'Negócios redistribuídos, mas não foi possível remover.'
        );
      }
    }

    setRedistribuicaoModal({
      aberto: false,
      membroOrigem: null,
      negocios: [],
      novoResponsavelId: '',
      removerAposRedistribuir: true,
      salvando: false,
    });
  }

  /**
   * Executa a remoção do membro ou o cancelamento do convite após confirmação.
   *
   * @async
   * @returns {Promise<void>}
   */
  async function handleConfirmarAcao() {
    if (!confirmacao.id || !confirmacao.tipo) return;

    if (confirmacao.tipo === 'membro') {
      const resultado = await removerMembroEquipe(
        confirmacao.id,
        dadosUsuario?.empresaId,
        confirmacao.snapshot,
        dadosUsuario
      );
      if (resultado.sucesso) {
        toast.success('Membro removido da equipa!');
      } else {
        toast.error(resultado.erro || 'Erro ao remover membro.');
      }
    } else if (confirmacao.tipo === 'convite') {
      const resultado = await cancelarConvite(
        confirmacao.id,
        dadosUsuario
      );
      if (resultado.sucesso) {
        toast.success('Convite cancelado.');
      } else {
        toast.error('Erro ao cancelar convite.');
      }
    }

    setConfirmacao((prev) => ({
      ...prev,
      aberto: false,
      id: null,
      tipo: null,
      snapshot: null,
    }));
  }

  const containerClass =
    'w-full max-md:h-[100dvh] max-md:max-h-[100dvh] max-md:overflow-y-auto max-md:overscroll-y-contain md:min-h-full md:h-auto md:overflow-visible overflow-x-hidden touch-pan-y flex flex-col px-4 sm:px-6 lg:px-7 py-4 sm:py-5 pb-28 md:pb-8 bg-slate-50/60 dark:bg-slate-950 transition-colors text-left space-y-4';

  return (
    <div className={containerClass}>
      <PageHeader
        icon={<Users size={18} />}
        title="Gestão de Equipa"
        subtitle={`Equipa: ${nomeEquipe} — Gerencie membros, cargos e convites no Nexus Hub.`}
        action={
          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            <button
              type="button"
              onClick={() => setIsInviteModalOpen(true)}
              className={`${BOTAO_SECUNDARIO_CLASS} flex-1 sm:flex-initial`}
            >
              <Mail size={15} /> Convidar
            </button>
            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className={`${BOTAO_PRIMARIO_CLASS} flex-1 sm:flex-initial`}
            >
              <UserPlus size={16} /> Adicionar Membro
            </button>
          </div>
        }
      />

      <div className="bg-white dark:bg-[#0b192c] px-4 py-3 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex flex-wrap items-center justify-between gap-3 shrink-0">
        {editandoNomeEquipe ? (
          <form
            onSubmit={handleSalvarNomeEquipe}
            className="flex flex-wrap items-center gap-2 w-full sm:w-auto flex-1"
          >
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              Nome da Equipa:
            </span>
            <input
              type="text"
              value={rascunhoNomeEquipe}
              onChange={(e) => setRascunhoNomeEquipe(e.target.value)}
              placeholder="Ex.: Time Comercial Sul"
              className={`${INPUT_PADRAO_CLASS} border-emerald-400 dark:border-emerald-500/60 flex-1 min-w-[200px]`}
              autoFocus
            />
            <button
              type="submit"
              disabled={salvandoNomeEquipe}
              className={BOTAO_PRIMARIO_CLASS}
            >
              <Check size={14} /> {salvandoNomeEquipe ? 'A guardar...' : 'Guardar'}
            </button>
            <button
              type="button"
              onClick={() => {
                setRascunhoNomeEquipe(nomeEquipe);
                setEditandoNomeEquipe(false);
              }}
              className={BOTAO_SECUNDARIO_CLASS}
            >
              <X size={14} /> Cancelar
            </button>
          </form>
        ) : (
          <>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 shrink-0">
                Nome da Equipa:
              </span>
              <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {nomeEquipe}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setRascunhoNomeEquipe(nomeEquipe);
                setEditandoNomeEquipe(true);
              }}
              className="h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200/70 dark:border-emerald-500/25 transition-colors cursor-pointer"
            >
              <Pencil size={13} /> Editar Nome
            </button>
          </>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 shrink-0">
        <div className="bg-white dark:bg-[#0b192c] px-4 py-3 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Membros da Equipa
            </p>
            <p className="text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {membros.length}
            </p>
          </div>
          <span className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            <Users size={16} />
          </span>
        </div>

        <div className="bg-white dark:bg-[#0b192c] px-4 py-3 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Convites Pendentes
            </p>
            <p className="text-lg font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
              {convites.length}
            </p>
          </div>
          <span className="p-2 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
            <Clock size={16} />
          </span>
        </div>

        <div className="bg-white dark:bg-[#0b192c] px-4 py-3 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Administradores
            </p>
            <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
              {totalAdmins}
            </p>
          </div>
          <span className="p-2 rounded-lg bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300">
            <Shield size={16} />
          </span>
        </div>
      </div>

      {isCurrentAdmin && solicitacoes.length > 0 && (
        <div className="bg-amber-50/70 dark:bg-amber-500/10 rounded-xl border border-amber-200/90 dark:border-amber-500/25 shadow-2xs overflow-hidden shrink-0">
          <div className="px-4 py-2.5 border-b border-amber-200/70 dark:border-amber-500/20 flex items-center justify-between">
            <h2 className="text-xs sm:text-sm font-bold text-amber-900 dark:text-amber-200 flex items-center gap-2">
              <ShieldAlert size={16} /> Solicitações de Desbloqueio ({solicitacoes.length})
            </h2>
          </div>
          <div className="divide-y divide-amber-200/60 dark:divide-amber-500/15">
            {solicitacoes.map((item) => (
              <div
                key={item.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {item.nome || item.email}{' '}
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                      ({item.email})
                    </span>
                  </p>
                  {item.mensagem && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 break-words">
                      “{item.mensagem}”
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={processandoSolicitacaoId === item.id}
                    onClick={() => handleAprovarSolicitacao(item)}
                    className={BOTAO_PRIMARIO_CLASS}
                  >
                    <Check size={14} /> Aprovar e Ativar
                  </button>
                  <button
                    type="button"
                    disabled={processandoSolicitacaoId === item.id}
                    onClick={() => handleRecusarSolicitacao(item)}
                    className={BOTAO_SECUNDARIO_CLASS}
                  >
                    <X size={14} /> Recusar
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="relative shrink-0">
        <Search
          size={14}
          className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
        />
        <input
          type="text"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por nome, e-mail, telefone, cargo ou função..."
          className="w-full h-9 pl-9 pr-3 text-xs sm:text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 shadow-2xs transition-all"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 shrink-0">
        <div className="bg-white dark:bg-[#0b192c] rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden flex flex-col min-w-0">
          <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Membros da Equipa ({membrosFiltrados.length})
            </h2>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 flex-1">
            {loading ? (
              <div className="p-4 space-y-3 animate-pulse">
                <div className="h-12 bg-slate-100 dark:bg-slate-800 rounded-lg" />
                <div className="h-12 bg-slate-100 dark:bg-slate-800 rounded-lg" />
              </div>
            ) : membrosFiltrados.length === 0 ? (
              <p className="p-8 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Nenhum membro encontrado.
              </p>
            ) : (
              membrosFiltrados.map((membro) => {
                const isAdmin = String(membro.role || '').toLowerCase() === 'admin';
                const estaAtivo = membroEstaAtivoOperacionalmente(membro);
                return (
                  <div
                    key={membro.id}
                    className={`px-4 py-3 flex items-center justify-between gap-3 group hover:bg-emerald-50/40 dark:hover:bg-emerald-500/5 transition-colors ${!estaAtivo ? 'opacity-65' : ''}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/70 dark:border-emerald-500/25 flex items-center justify-center text-emerald-700 dark:text-emerald-300 shrink-0">
                        <User size={17} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {membro.nome || membro.email?.split('@')[0] || 'Membro'}
                          </p>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${estaAtivo
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                              }`}
                          >
                            {estaAtivo ? 'Ativo' : 'Inativo'}
                          </span>
                          {membro.cargo && (
                            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 px-2 py-0.5 rounded-md">
                              {membro.cargo}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {membro.email}
                          {membro.telefone ? ` • ${membro.telefone}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-[11px] font-semibold px-2.5 py-1 rounded-full uppercase inline-flex items-center gap-1 ${isAdmin
                          ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                      >
                        <Shield size={11} /> {formatarRole(membro.role)}
                      </span>

                      {membro.id !== dadosUsuario?.uid && (
                        <button
                          type="button"
                          disabled={alternandoId === membro.id}
                          onClick={() => handleAlternarStatus(membro)}
                          className={`h-8 inline-flex items-center gap-1 px-2.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-60 cursor-pointer ${estaAtivo
                            ? 'text-amber-700 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 border-amber-200/80 dark:border-amber-500/25'
                            : 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border-emerald-200/80 dark:border-emerald-500/25'
                            }`}
                          title={estaAtivo ? 'Inativar membro' : 'Ativar membro'}
                        >
                          {estaAtivo ? <UserX size={13} /> : <UserCheck size={13} />}
                          <span className="hidden sm:inline">
                            {alternandoId === membro.id
                              ? 'A guardar...'
                              : estaAtivo
                                ? 'Inativar'
                                : 'Ativar'}
                          </span>
                        </button>
                      )}

                      <div className="opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => abrirEditarMembro(membro)}
                          className="p-1.5 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition-colors cursor-pointer"
                          title="Editar dados do membro"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          disabled={verificandoVinculosId === membro.id}
                          onClick={() => solicitarRemoverMembro(membro)}
                          className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors disabled:opacity-50 cursor-pointer"
                          title="Remover membro"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-[#0b192c] rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden flex flex-col min-w-0">
          <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Convites Pendentes ({convitesFiltrados.length})
            </h2>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 flex-1">
            {loading ? (
              <div className="p-4 space-y-3 animate-pulse">
                <div className="h-12 bg-slate-100 dark:bg-slate-800 rounded-lg" />
              </div>
            ) : convitesFiltrados.length === 0 ? (
              <p className="p-8 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Nenhum convite pendente.
              </p>
            ) : (
              convitesFiltrados.map((convite) => (
                <div
                  key={convite.id}
                  className="px-4 py-3 flex items-center justify-between gap-3 group hover:bg-emerald-50/40 dark:hover:bg-emerald-500/5 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-200/70 dark:border-amber-500/25 flex items-center justify-center text-amber-700 dark:text-amber-300 shrink-0">
                      <Mail size={17} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {convite.email}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        Função: <span className="font-medium">{formatarRole(convite.role)}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopiarConvite(convite)}
                      className="p-1.5 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition-colors cursor-pointer"
                      title="Gerar um novo link e copiar (invalida o link anterior)"
                    >
                      <Copy size={15} />
                    </button>
                    <button
                      type="button"
                      disabled={reenviandoId === convite.id}
                      onClick={() => handleReenviarConvite(convite)}
                      className="p-1.5 text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-500/10 transition-colors cursor-pointer"
                      title="Rotacionar o token e copiar o novo link"
                    >
                      <RotateCw size={15} className={reenviandoId === convite.id ? 'animate-spin' : ''} />
                    </button>
                    <button
                      type="button"
                      onClick={() => solicitarCancelarConvite(convite)}
                      className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors cursor-pointer"
                      title="Cancelar convite"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <Modal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        title="Adicionar Membro à Equipa"
        icon={<UserPlus size={18} />}
      >
        <form onSubmit={handleAdicionarMembro} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Nome Completo *
            </label>
            <input
              type="text"
              value={novoMembro.nome}
              onChange={(e) => setNovoMembro((prev) => ({ ...prev, nome: e.target.value }))}
              className={INPUT_PADRAO_CLASS}
              required
              placeholder="Ex.: Ana Paula Costa"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                E-mail *
              </label>
              <input
                type="email"
                value={novoMembro.email}
                onChange={(e) => setNovoMembro((prev) => ({ ...prev, email: e.target.value }))}
                className={INPUT_PADRAO_CLASS}
                required
                placeholder="ana@empresa.com"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Telefone
              </label>
              <input
                type="text"
                value={novoMembro.telefone}
                onChange={(e) => setNovoMembro((prev) => ({ ...prev, telefone: e.target.value }))}
                className={INPUT_PADRAO_CLASS}
                placeholder="(75) 99999-9999"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Cargo / Especialidade
              </label>
              <input
                type="text"
                value={novoMembro.cargo}
                onChange={(e) => setNovoMembro((prev) => ({ ...prev, cargo: e.target.value }))}
                className={INPUT_PADRAO_CLASS}
                placeholder="Ex.: Consultor Comercial"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Função (Permissão)
              </label>
              <select
                value={novoMembro.role}
                onChange={(e) => setNovoMembro((prev) => ({ ...prev, role: e.target.value }))}
                className={SELECT_PADRAO_CLASS}
              >
                <option value="vendedor">Vendedor</option>
                <option value="admin">Administrador</option>
                <option value="leitor">Somente Leitura</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setIsAddModalOpen(false)}
              className={BOTAO_SECUNDARIO_CLASS}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={adicionandoMembro}
              className={BOTAO_PRIMARIO_CLASS}
            >
              {adicionandoMembro ? 'A adicionar...' : 'Adicionar Membro'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={isInviteModalOpen}
        onClose={() => setIsInviteModalOpen(false)}
        title="Convidar por E-mail"
        icon={<Mail size={18} />}
      >
        <form onSubmit={handleConvidar} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              E-mail do Convidado
            </label>
            <input
              type="email"
              value={emailConvite}
              onChange={(e) => setEmailConvite(e.target.value)}
              className={INPUT_PADRAO_CLASS}
              required
              placeholder="email@exemplo.com"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Função (Permissão)
            </label>
            <select
              value={roleConvite}
              onChange={(e) => setRoleConvite(e.target.value)}
              className={SELECT_PADRAO_CLASS}
            >
              <option value="vendedor">Vendedor</option>
              <option value="leitor">Somente Leitura</option>
            </select>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            O convidado deverá registar-se usando este mesmo e-mail para ser vinculado à sua empresa.
          </p>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setIsInviteModalOpen(false)}
              className={BOTAO_SECUNDARIO_CLASS}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={enviandoConvite}
              className={BOTAO_PRIMARIO_CLASS}
            >
              {enviandoConvite ? 'A gerar...' : 'Gerar Convite'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        title="Editar Dados do Membro"
        icon={<Pencil size={18} />}
      >
        <form onSubmit={handleSalvarEdicao} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Nome Completo *
            </label>
            <input
              type="text"
              value={formEdicao.nome}
              onChange={(e) => setFormEdicao((prev) => ({ ...prev, nome: e.target.value }))}
              className={INPUT_PADRAO_CLASS}
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                E-mail *
              </label>
              <input
                type="email"
                value={formEdicao.email}
                readOnly
                className={INPUT_PADRAO_CLASS}
                required
                title="O e-mail está vinculado à identidade global e não pode ser alterado aqui."
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                <span className="inline-flex items-center gap-1">
                  <Phone size={11} /> Telefone
                </span>
              </label>
              <input
                type="text"
                value={formEdicao.telefone}
                onChange={(e) => setFormEdicao((prev) => ({ ...prev, telefone: e.target.value }))}
                className={INPUT_PADRAO_CLASS}
                placeholder="(75) 99999-9999"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                <span className="inline-flex items-center gap-1">
                  <Briefcase size={11} /> Cargo / Especialidade
                </span>
              </label>
              <input
                type="text"
                value={formEdicao.cargo}
                onChange={(e) => setFormEdicao((prev) => ({ ...prev, cargo: e.target.value }))}
                className={INPUT_PADRAO_CLASS}
                placeholder="Ex.: Vendedor Sénior"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Função (Permissão)
              </label>
              <select
                value={formEdicao.role}
                onChange={(e) => setFormEdicao((prev) => ({ ...prev, role: e.target.value }))}
                className={SELECT_PADRAO_CLASS}
              >
                <option value="vendedor">Vendedor</option>
                <option value="admin">Administrador</option>
                <option value="leitor">Somente Leitura</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setIsEditModalOpen(false)}
              className={BOTAO_SECUNDARIO_CLASS}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={salvandoEdicao}
              className={BOTAO_PRIMARIO_CLASS}
            >
              {salvandoEdicao ? 'A guardar...' : 'Guardar Alterações'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={redistribuicaoModal.aberto}
        onClose={() =>
          !redistribuicaoModal.salvando &&
          setRedistribuicaoModal((prev) => ({ ...prev, aberto: false }))
        }
        title="Redistribuir Negócios Antes de Remover"
        icon={<ArrowRightLeft size={18} />}
      >
        <form onSubmit={handleConfirmarRedistribuicao} className="space-y-4">
          <div className="rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 p-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200">
            <strong>{redistribuicaoModal.membroOrigem?.nome || redistribuicaoModal.membroOrigem?.email}</strong> possui{' '}
            <strong>{redistribuicaoModal.negocios.length}</strong> negócio(s) vinculado(s).
            Para não deixar negócios órfãos, transfira esses cartões para outro membro ativo antes da remoção.
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Novo Responsável pelos Negócios *
            </label>
            <select
              value={redistribuicaoModal.novoResponsavelId}
              onChange={(e) =>
                setRedistribuicaoModal((prev) => ({
                  ...prev,
                  novoResponsavelId: e.target.value,
                }))
              }
              className={SELECT_PADRAO_CLASS}
              required
            >
              <option value="">Selecione um membro ativo...</option>
              {candidatosRedistribuicao.map((cand) => (
                <option key={cand.id} value={cand.id}>
                  {cand.nome || cand.email} ({formatarRole(cand.role)})
                </option>
              ))}
            </select>
            {candidatosRedistribuicao.length === 0 && (
              <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                Não há outro membro ativo disponível na equipa para receber os negócios.
              </p>
            )}
          </div>

          <div className="max-h-32 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {redistribuicaoModal.negocios.map((neg) => (
              <div key={neg.id} className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                  {neg.titulo || 'Negócio sem título'}
                </span>
                <span className="text-[11px] text-slate-500 shrink-0 uppercase">
                  {neg.status || 'Aberto'}
                </span>
              </div>
            ))}
          </div>

          <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={redistribuicaoModal.removerAposRedistribuir}
              onChange={(e) =>
                setRedistribuicaoModal((prev) => ({
                  ...prev,
                  removerAposRedistribuir: e.target.checked,
                }))
              }
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>Remover o membro automaticamente após redistribuir os negócios</span>
          </label>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={redistribuicaoModal.salvando}
              onClick={() =>
                setRedistribuicaoModal((prev) => ({ ...prev, aberto: false }))
              }
              className={BOTAO_SECUNDARIO_CLASS}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={
                redistribuicaoModal.salvando ||
                !redistribuicaoModal.novoResponsavelId ||
                candidatosRedistribuicao.length === 0
              }
              className={BOTAO_PRIMARIO_CLASS}
            >
              {redistribuicaoModal.salvando
                ? 'A redistribuir...'
                : 'Redistribuir e Confirmar'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        isOpen={confirmacao.aberto}
        onClose={() => setConfirmacao((prev) => ({ ...prev, aberto: false }))}
        onConfirm={handleConfirmarAcao}
        title={confirmacao.titulo}
        message={confirmacao.mensagem}
        confirmText={confirmacao.textoBotao}
      />
    </div>
  );
}
