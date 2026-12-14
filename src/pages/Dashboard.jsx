/**
 * @fileoverview Página principal do Dashboard do Nexus Hub.
 *
 * Responsabilidades:
 * - Exibir KPIs operacionais e comparativos mensais em tempo real com identidade visual distinta.
 * - Listar contatos recentes, pulso comercial (proporção do funil e ticket), resumo da empresa e atalhos rápidos.
 * - Permitir ao administrador ajustar a meta mensal com registro de auditoria (`modulo: 'dashboard'`).
 * - Exibir opcionalmente o gadget experimental de cotação do boi gordo conforme a preferência da empresa.
 * - Oferecer controle de acessibilidade para aumentar ou diminuir o tamanho das fontes em todo o layout.
 *
 * @module pages/Dashboard
 */

import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useNavigate } from 'react-router-dom';
import { useEscalaFonte } from '@/hooks/useEscalaFonte';
import {
  buscarContatosRecentes,
  escutarDadosDashboard,
  atualizarMetaMensalEmpresa,
} from '@/services/dashboardService';
import { buscarCotacaoBoiGordo } from '@/services/cotacaoBoiService';
import PageHeader from '@/components/ui/PageHeader';
import ControleFonte from '@/components/ui/ControleFonte';
import {
  Users,
  Briefcase,
  DollarSign,
  TrendingUp,
  TrendingDown,
  Minus,
  Plus,
  ArrowRight,
  Calendar,
  LayoutDashboard,
  Mail,
  Phone,
  Target,
  ArrowUpRight,
  Layers,
  Pencil,
  Check,
  X,
  BarChart3,
  RefreshCw,
  Building2,
  Sprout,
} from 'lucide-react';
import toast from 'react-hot-toast';

const BOTAO_PRIMARIO_CLASS =
  'h-9 px-3.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 ' +
  'bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 ' +
  'text-white dark:text-slate-950 transition-colors shadow-2xs shrink-0 cursor-pointer disabled:opacity-60';

const BOTAO_SECUNDARIO_CLASS =
  'h-9 px-3.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 ' +
  'bg-white dark:bg-[#0b192c] hover:bg-slate-50 dark:hover:bg-slate-800 ' +
  'text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 ' +
  'transition-colors shadow-2xs shrink-0 cursor-pointer';

const ESTILOS_AVATAR = [
  'bg-sky-100 text-sky-800 border-sky-200/80 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/30',
  'bg-violet-100 text-violet-800 border-violet-200/80 dark:bg-violet-500/20 dark:text-violet-300 dark:border-violet-500/30',
  'bg-emerald-100 text-emerald-800 border-emerald-200/80 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30',
  'bg-amber-100 text-amber-800 border-amber-200/80 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30',
  'bg-rose-100 text-rose-800 border-rose-200/80 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/30',
];

/**
 * Seleciona um estilo de avatar determinístico com base no nome do contato.
 *
 * @param {string} [nome]
 * @returns {string}
 */
function obterEstiloAvatar(nome) {
  const texto = String(nome || '');
  let soma = 0;
  for (let i = 0; i < texto.length; i += 1) {
    soma += texto.charCodeAt(i);
  }
  return ESTILOS_AVATAR[soma % ESTILOS_AVATAR.length];
}

/**
 * Cartão de indicador (KPI) com acento colorido e comparativo mensal.
 *
 * @param {Object} props
 * @param {string} props.title
 * @param {string|number} props.value
 * @param {JSX.Element} props.icon
 * @param {{ status?: 'positivo'|'negativo'|'neutro', rotulo?: string }} [props.comparativo]
 * @param {string} props.iconStyle
 * @param {string} props.accentBarClass
 * @returns {JSX.Element}
 */
const KpiCard = ({
  title,
  value,
  icon,
  comparativo,
  iconStyle,
  accentBarClass,
}) => {
  const status = comparativo?.status || 'neutro';
  const trendText = comparativo?.rotulo || '0% vs. mês anterior';

  const trendStyle =
    status === 'positivo'
      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
      : status === 'negativo'
        ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400';

  const TrendIcon =
    status === 'positivo'
      ? TrendingUp
      : status === 'negativo'
        ? TrendingDown
        : Minus;

  return (
    <div className="relative overflow-hidden bg-white dark:bg-[#0b192c] p-3.5 sm:p-4 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex flex-col justify-between transition-all duration-200 hover:-translate-y-0.5 hover:shadow-sm min-w-0">
      <span
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 h-1 ${accentBarClass}`}
      />

      <div className="flex justify-between items-start gap-2 mb-2 pt-0.5">
        <p className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider leading-snug">
          {title}
        </p>
        <div className={`p-2 rounded-lg shrink-0 ${iconStyle}`}>{icon}</div>
      </div>

      <div className="min-w-0 space-y-2">
        <p className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums tracking-tight truncate">
          {value}
        </p>
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold max-w-full ${trendStyle}`}
        >
          <TrendIcon size={13} className="shrink-0" />
          <span className="truncate">{trendText}</span>
        </span>
      </div>
    </div>
  );
};

/**
 * Linha de contato recente na listagem do Dashboard.
 *
 * @param {Object} props
 * @param {Object} props.contato
 * @param {() => void} props.onClick
 * @returns {JSX.Element}
 */
const ContatoRecenteItem = ({ contato, onClick }) => {
  const getStatusColor = (status) => {
    switch (status) {
      case 'Cliente':
        return 'bg-emerald-100 text-emerald-800 border border-emerald-200/80 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30';
      case 'Em Atendimento':
        return 'bg-amber-100 text-amber-800 border border-amber-200/80 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30';
      default:
        return 'bg-sky-100 text-sky-800 border border-sky-200/80 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/30';
    }
  };

  return (
    <div
      onClick={onClick}
      className="px-3.5 sm:px-4 py-3 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/45 transition-colors gap-3 group cursor-pointer"
    >
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <div
          className={`w-9 h-9 rounded-xl border flex items-center justify-center font-bold text-sm shrink-0 ${obterEstiloAvatar(
            contato.nome
          )}`}
        >
          {contato.nome?.charAt(0).toUpperCase() || '?'}
        </div>
        <div className="min-w-0 text-left">
          <p className="text-sm font-bold text-slate-900 dark:text-white truncate group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors">
            {contato.nome}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {contato.cargo || 'Sem cargo'}{' '}
            {contato.empresa ? `• ${contato.empresa}` : ''}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-end sm:justify-center gap-4 shrink-0">
        <span
          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider whitespace-nowrap ${getStatusColor(
            contato.status
          )}`}
        >
          {contato.status || 'Novo'}
        </span>

        <div className="hidden lg:flex flex-col items-end gap-0.5 w-52 text-right">
          <span className="text-xs text-slate-600 dark:text-slate-300 flex items-center justify-end gap-1.5 truncate max-w-full">
            <span className="truncate">{contato.email}</span>
            <Mail size={12} className="text-slate-400 shrink-0" />
          </span>
          {contato.telefone && (
            <span className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-end gap-1.5 tabular-nums">
              <span>{contato.telefone}</span>
              <Phone size={12} className="text-slate-400 shrink-0" />
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * Componente principal do Dashboard.
 *
 * @returns {JSX.Element}
 */
export default function Dashboard() {
  const { dadosUsuario, dadosEmpresa } = useAuth();
  const navigate = useNavigate();
  const {
    escalaPct,
    aumentarFonte,
    diminuirFonte,
    resetarFonte,
    podeAumentar,
    podeDiminuir,
  } = useEscalaFonte();

  const isAdmin = String(dadosUsuario?.role || '').toLowerCase() === 'admin';

  const [dados, setDados] = useState({
    totalContatos: 0,
    negociosAbertos: 0,
    negociosGanhos: 0,
    receitaGanha: 0,
    receitaGanhaMesAtual: 0,
    tarefasPendentes: 0,
    totalUsuarios: 1,
    metaMensal: 10000,
    receitaMetaAlcance: 0,
    percentualMetaReal: 0,
    percentualMetaBarra: 0,
    comparativos: {
      contatos: { rotulo: '0% vs. mês anterior', status: 'neutro' },
      negociosAbertos: { rotulo: '0% vs. mês anterior', status: 'neutro' },
      tarefasPendentes: { rotulo: '0% vs. mês anterior', status: 'neutro' },
      receitaGanha: { rotulo: '0% vs. mês anterior', status: 'neutro' },
    },
  });
  const [contatosRecentes, setContatosRecentes] = useState([]);
  const [loading, setLoading] = useState(true);

  const [editandoMeta, setEditandoMeta] = useState(false);
  const [valorMetaInput, setValorMetaInput] = useState('');
  const [salvandoMeta, setSalvandoMeta] = useState(false);

  // =========================================================================
  // Gadget Experimental da Empresa: Cotação do Boi Gordo
  // =========================================================================
  const configBoiEmpresa = dadosEmpresa?.gadgetsConfig?.cotacaoBoi;
  const gadgetBoiAtivo = Boolean(configBoiEmpresa?.ativo);
  const gadgetBoiUf = String(
    configBoiEmpresa?.uf || dadosEmpresa?.estado || 'BA'
  ).toUpperCase();

  const [resultadoBoi, setCotacaoBoi] = useState(null);
  const cotacaoBoi = resultadoBoi?.uf === gadgetBoiUf
    ? resultadoBoi
    : { carregando: gadgetBoiAtivo, dados: null, aviso: '' };

  useEffect(() => {
    if (!gadgetBoiAtivo) return;
    let ativo = true;
    buscarCotacaoBoiGordo(gadgetBoiUf).then((res) => {
      if (!ativo) return;
      setCotacaoBoi({
        uf: gadgetBoiUf,
        carregando: false,
        dados: res.dados,
        aviso: res.aviso || '',
      });
    });

    return () => {
      ativo = false;
    };
  }, [gadgetBoiAtivo, gadgetBoiUf]);

  /**
   * Atualiza manualmente a cotação em cache/API do gadget experimental.
   *
   * @async
   * @returns {Promise<void>}
   */
  async function handleAtualizarCotacaoBoi() {
    if (!gadgetBoiAtivo) return;
    setCotacaoBoi({ ...cotacaoBoi, uf: gadgetBoiUf, carregando: true, aviso: '' });
    const res = await buscarCotacaoBoiGordo(gadgetBoiUf, {
      forcarAtualizacao: true,
    });
    setCotacaoBoi((atual) => atual?.uf !== gadgetBoiUf ? atual : {
      uf: gadgetBoiUf,
      carregando: false,
      dados: res.dados,
      aviso: res.aviso || '',
    });
  }

  useEffect(() => {
    if (!dadosUsuario?.empresaId) return;

    buscarContatosRecentes(dadosUsuario.empresaId).then((contatos) => {
      setContatosRecentes(contatos);
    });

    const unsubscribe = escutarDadosDashboard(
      dadosUsuario.empresaId,
      (novosDados) => {
        setDados(novosDados);
        setLoading(false);
      }
    );

    const timeout = setTimeout(() => {
      setLoading(false);
    }, 2000);

    return () => {
      unsubscribe();
      clearTimeout(timeout);
    };
  }, [dadosUsuario?.empresaId]);

  /**
   * Formata valor numérico para moeda brasileira (`BRL`).
   *
   * @param {number|string} valor
   * @returns {string}
   */
  const formatarMoeda = (valor) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
      Number.isFinite(Number(valor)) ? Number(valor) : 0
    );

  /**
   * Habilita a edição inline da meta mensal para administradores.
   *
   * @returns {void}
   */
  function iniciarEdicaoMeta() {
    if (!isAdmin) return;
    setValorMetaInput(String(dados.metaMensal || 10000));
    setEditandoMeta(true);
  }

  /**
   * Salva o novo valor da meta mensal e registra o evento na auditoria.
   *
   * @async
   * @param {import('react').FormEvent} [e]
   * @returns {Promise<void>}
   */
  async function handleSalvarMeta(e) {
    e?.preventDefault();
    if (!isAdmin || !dadosUsuario?.empresaId) return;

    setSalvandoMeta(true);
    const res = await atualizarMetaMensalEmpresa(
      dadosUsuario.empresaId,
      valorMetaInput,
      new Date(),
      dadosUsuario,
      dados.metaMensal
    );
    setSalvandoMeta(false);

    if (res.sucesso) {
      toast.success('Meta mensal atualizada!');
      setEditandoMeta(false);
    } else {
      toast.error(res.erro || 'Não foi possível atualizar a meta.');
    }
  }

  const pulsoFunil = useMemo(() => {
    const abertos = Number(dados.negociosAbertos) || 0;
    const ganhos = Number(dados.negociosGanhos) || 0;
    const total = abertos + ganhos;
    const pctGanhos = total > 0 ? Math.round((ganhos / total) * 100) : 0;
    const pctAbertos = total > 0 ? 100 - pctGanhos : 0;
    const ticketMedioGanho =
      ganhos > 0 ? (Number(dados.receitaGanha) || 0) / ganhos : 0;

    return {
      abertos,
      ganhos,
      total,
      pctGanhos,
      pctAbertos,
      ticketMedioGanho,
    };
  }, [dados.negociosAbertos, dados.negociosGanhos, dados.receitaGanha]);

  const nomeEmpresaExibido =
    dadosEmpresa?.nome || dadosUsuario?.nomeEmpresa || '-';
  const percentualFormatado = `${Number(dados.percentualMetaReal || 0).toFixed(0)}%`;

  if (loading) {
    return (
      <div className="w-full h-full flex flex-col px-4 sm:px-6 lg:px-7 py-5 space-y-5 animate-pulse">
        <div className="h-10 bg-slate-200 dark:bg-slate-800 rounded-lg w-1/3" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 bg-slate-200 dark:bg-slate-800 rounded-xl"
            />
          ))}
        </div>
        <div className="h-80 bg-slate-200 dark:bg-slate-800 rounded-xl" />
      </div>
    );
  }

  return (
    <div className="w-full min-h-full flex flex-col px-4 sm:px-6 lg:px-7 py-4 sm:py-5 space-y-4 text-left bg-slate-50/70 dark:bg-slate-950 transition-colors overflow-x-hidden">
      <PageHeader
        icon={<LayoutDashboard size={18} />}
        title="Dashboard"
        subtitle={`Bem-vindo de volta, ${dadosUsuario?.nome?.split(' ')[0] || 'Usuário'}!`}
        action={
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto mr-1">
            <ControleFonte
              escalaPct={escalaPct}
              onDiminuir={diminuirFonte}
              onAumentar={aumentarFonte}
              onResetar={resetarFonte}
              podeDiminuir={podeDiminuir}
              podeAumentar={podeAumentar}
            />
            <button
              type="button"
              onClick={() => navigate('/app/relatorios')}
              className={`${BOTAO_SECUNDARIO_CLASS} flex-1 sm:flex-none border-violet-200 dark:border-violet-800/70 text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-500/10`}
            >
              <BarChart3 size={15} /> Gráficos e Filtros
            </button>
            <button
              type="button"
              onClick={() => navigate('/app/tarefas')}
              className={`${BOTAO_SECUNDARIO_CLASS} flex-1 sm:flex-none`}
            >
              <Calendar size={15} /> Agendar
            </button>
            <button
              type="button"
              onClick={() => navigate('/app/contatos')}
              className={`${BOTAO_PRIMARIO_CLASS} flex-1 sm:flex-none`}
            >
              <Plus size={15} /> Novo Contato
            </button>
          </div>
        }
      />

      {/* KPIs com Identidade Visual por Métrica */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <KpiCard
          title="Total de Contatos"
          value={dados.totalContatos}
          icon={<Users size={16} />}
          comparativo={dados.comparativos?.contatos}
          iconStyle="bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300"
          accentBarClass="bg-sky-500"
        />
        <KpiCard
          title="Negócios Abertos"
          value={dados.negociosAbertos}
          icon={<Briefcase size={16} />}
          comparativo={dados.comparativos?.negociosAbertos}
          iconStyle="bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300"
          accentBarClass="bg-violet-500"
        />
        <KpiCard
          title="Tarefas Pendentes"
          value={dados.tarefasPendentes}
          icon={<Calendar size={16} />}
          comparativo={dados.comparativos?.tarefasPendentes}
          iconStyle="bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300"
          accentBarClass="bg-amber-500"
        />
        <KpiCard
          title="Receita Ganha"
          value={formatarMoeda(dados.receitaGanha)}
          icon={<DollarSign size={16} />}
          comparativo={dados.comparativos?.receitaGanha}
          iconStyle="bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
          accentBarClass="bg-emerald-500"
        />
      </div>

      {/* Layout Principal */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start flex-1">
        {/* Coluna Esquerda */}
        <div className="lg:col-span-8 flex flex-col gap-4 min-w-0">
          <div className="bg-white dark:bg-[#0b192c] rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden flex flex-col">
            <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-slate-800 flex justify-between items-center">
              <div>
                <h2 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                  Contatos Recentes
                </h2>
              </div>
              <button
                type="button"
                onClick={() => navigate('/app/contatos')}
                className="text-xs sm:text-sm text-emerald-600 dark:text-emerald-400 font-semibold hover:text-emerald-700 dark:hover:text-emerald-300 inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                Ver todos <ArrowRight size={14} />
              </button>
            </div>

            <div className="flex-1">
              {contatosRecentes.length === 0 ? (
                <div className="p-8 text-center flex flex-col items-center justify-center">
                  <div className="w-14 h-14 bg-sky-50 dark:bg-sky-500/15 rounded-2xl flex items-center justify-center text-sky-600 dark:text-sky-400 mb-3">
                    <Users size={26} />
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                    Nenhum contato ainda
                  </h3>
                  <p className="text-slate-500 dark:text-slate-400 mb-4 max-w-xs text-xs sm:text-sm">
                    Comece adicionando seu primeiro contato para gerenciar seus relacionamentos.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('/app/contatos')}
                    className={BOTAO_PRIMARIO_CLASS}
                  >
                    <Plus size={16} /> Adicionar Contato
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-3 px-3.5 sm:px-4 py-2 bg-slate-50/80 dark:bg-slate-900/60 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Contato / Cargo
                    </span>
                    <div className="flex items-center gap-4">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Etapa
                      </span>
                      <span className="hidden lg:inline-block w-52 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Canal Direto
                      </span>
                    </div>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {contatosRecentes.map((contato) => (
                      <ContatoRecenteItem
                        key={contato.id}
                        contato={contato}
                        onClick={() => navigate('/app/contatos')}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Pulso Comercial: Barra de Proporção + Ticket Médio */}
          <div className="bg-gradient-to-br from-white via-white to-slate-50/90 dark:from-[#0b192c] dark:via-[#0b192c] dark:to-slate-900/70 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300">
                  <Layers size={15} />
                </span>
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white leading-tight">
                    Pulso Comercial
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Ritmo entre oportunidades abertas e negócios fechados
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate('/app/relatorios')}
                  className="text-xs font-semibold text-violet-700 dark:text-violet-300 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  Gráficos <BarChart3 size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/app/negocios')}
                  className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  Abrir funil <ArrowRight size={13} />
                </button>
              </div>
            </div>

            {/* Barra segmentada de proporção */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                <span>
                  Em andamento: {pulsoFunil.abertos} ({pulsoFunil.pctAbertos}%)
                </span>
                <span className="text-emerald-700 dark:text-emerald-400">
                  Ganhos: {pulsoFunil.ganhos} ({pulsoFunil.pctGanhos}%)
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                {pulsoFunil.total > 0 ? (
                  <>
                    <div
                      style={{ width: `${pulsoFunil.pctAbertos}%` }}
                      className="bg-violet-500 h-full transition-all duration-300"
                      title={`Em andamento: ${pulsoFunil.pctAbertos}%`}
                    />
                    <div
                      style={{ width: `${pulsoFunil.pctGanhos}%` }}
                      className="bg-emerald-500 h-full transition-all duration-300"
                      title={`Ganhos: ${pulsoFunil.pctGanhos}%`}
                    />
                  </>
                ) : (
                  <div className="w-full h-full bg-slate-200/70 dark:bg-slate-800" />
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                Receita confirmada:{' '}
                <strong className="text-slate-900 dark:text-white tabular-nums">
                  {formatarMoeda(dados.receitaGanha)}
                </strong>
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                Ticket médio ganho:{' '}
                <strong className="text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {formatarMoeda(pulsoFunil.ticketMedioGanho)}
                </strong>
              </span>
            </div>
          </div>
        </div>

        {/* Coluna da Direita */}
        <div className="lg:col-span-4 flex flex-col gap-4 min-w-0">

          {/* Gadget Experimental da Empresa: Cotação do Boi Gordo */}
          {gadgetBoiAtivo && (
            <div className="bg-gradient-to-br from-amber-50/70 via-white to-white dark:from-amber-950/20 dark:via-[#0b192c] dark:to-[#0b192c] rounded-xl border border-amber-200/80 dark:border-amber-500/25 shadow-2xs p-4">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="p-1.5 rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300 shrink-0">
                    <Sprout size={14} />
                  </span>
                  <h2 className="font-bold text-sm text-slate-900 dark:text-white truncate">
                    Boi Gordo (@) • {gadgetBoiUf}
                  </h2>
                  <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300 shrink-0">
                    Lab
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleAtualizarCotacaoBoi}
                  disabled={cotacaoBoi.carregando}
                  title="Atualizar cotação"
                  aria-label="Atualizar cotação"
                  className="p-1.5 rounded-lg text-slate-500 hover:text-amber-800 dark:text-slate-400 dark:hover:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    size={13}
                    className={cotacaoBoi.carregando ? 'animate-spin' : ''}
                  />
                </button>
              </div>

              {cotacaoBoi.carregando && !cotacaoBoi.dados ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                  Consultando cotação...
                </p>
              ) : cotacaoBoi.dados ? (
                <div className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
                      {formatarMoeda(cotacaoBoi.dados.valorArroba)}
                    </span>
                    {typeof cotacaoBoi.dados.variacaoPct === 'number' && (
                      <span
                        className={`text-xs font-bold tabular-nums px-1.5 py-0.5 rounded ${cotacaoBoi.dados.variacaoPct >= 0
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                            : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                          }`}
                      >
                        {cotacaoBoi.dados.variacaoPct > 0 ? '+' : ''}
                        {cotacaoBoi.dados.variacaoPct}%
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {cotacaoBoi.dados.praca}
                    {cotacaoBoi.dados.atualizadoEm
                      ? ` • ${cotacaoBoi.dados.atualizadoEm}`
                      : ''}
                  </p>
                  {cotacaoBoi.aviso && (
                    <p className="text-xs text-amber-800 dark:text-amber-300 pt-0.5">
                      {cotacaoBoi.aviso}
                    </p>
                  )}
                </div>
              ) : (
                <div className="rounded-lg bg-slate-100/80 dark:bg-slate-900/70 px-3 py-2 text-xs text-slate-600 dark:text-slate-400 flex items-center justify-between gap-2">
                  <span>{cotacaoBoi.aviso || 'Aguardando fonte externa'}</span>
                  <button
                    type="button"
                    onClick={handleAtualizarCotacaoBoi}
                    className="text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline shrink-0 cursor-pointer"
                  >
                    Tentar
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Meta Mensal Ajustável por Admin */}
          <div className="bg-white dark:bg-[#0b192c] rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs p-4">
            <div className="flex justify-between items-center gap-2 mb-3">
              <h2 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                <span className="p-1.5 rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                  <Target size={14} />
                </span>
                Meta Mensal
              </h2>
              <div className="flex items-center gap-1.5">
                {isAdmin && !editandoMeta && (
                  <button
                    type="button"
                    onClick={iniciarEdicaoMeta}
                    title="Ajustar meta mensal (Admin)"
                    aria-label="Ajustar meta mensal"
                    className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-700 dark:text-slate-400 dark:hover:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition-colors cursor-pointer"
                  >
                    <Pencil size={13} />
                  </button>
                )}
                <span className="text-xs font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300 px-2 py-0.5 rounded-md tabular-nums">
                  {percentualFormatado}
                </span>
              </div>
            </div>

            {editandoMeta && isAdmin ? (
              <form
                onSubmit={handleSalvarMeta}
                className="mb-3 flex items-center gap-1.5"
              >
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  value={valorMetaInput}
                  onChange={(e) => setValorMetaInput(e.target.value)}
                  placeholder="Ex: 15000"
                  className="flex-1 min-w-0 h-9 bg-slate-50 dark:bg-slate-900 border border-emerald-400 dark:border-emerald-500/70 rounded-lg px-2.5 text-xs sm:text-sm text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition-all"
                  autoFocus
                />
                <button
                  type="submit"
                  disabled={salvandoMeta}
                  title="Salvar meta"
                  className="h-9 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 disabled:opacity-60 transition-colors inline-flex items-center justify-center cursor-pointer"
                >
                  <Check size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => setEditandoMeta(false)}
                  title="Cancelar"
                  className="h-9 px-2.5 rounded-lg bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 transition-colors inline-flex items-center justify-center cursor-pointer"
                >
                  <X size={14} />
                </button>
              </form>
            ) : (
              <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-3 mb-2 overflow-hidden p-0.5">
                <div
                  className="bg-gradient-to-r from-emerald-500 to-teal-400 h-full rounded-full transition-all duration-300"
                  style={{ width: `${dados.percentualMetaBarra || 0}%` }}
                />
              </div>
            )}

            <p className="text-xs text-slate-500 dark:text-slate-400 flex justify-between gap-2 tabular-nums">
              <span className="truncate font-medium text-slate-700 dark:text-slate-300">
                {formatarMoeda(dados.receitaMetaAlcance)}
              </span>
              <span className="shrink-0">
                Meta: {formatarMoeda(dados.metaMensal)}
              </span>
            </p>
          </div>

          {/* Resumo da Empresa: Ficha Limpa */}
          <div className="bg-slate-50/90 dark:bg-slate-900/55 rounded-xl border border-slate-200/80 dark:border-slate-800 p-4">
            <div className="flex items-center gap-2 mb-3">
              <Building2 size={15} className="text-sky-600 dark:text-sky-400" />
              <h2 className="font-bold text-xs uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Ficha da Empresa
              </h2>
            </div>
            <dl className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs sm:text-sm">
              <div className="py-2 flex justify-between items-center gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Organização</dt>
                <dd
                  title={nomeEmpresaExibido}
                  className="font-semibold text-slate-900 dark:text-white truncate max-w-[175px]"
                >
                  {nomeEmpresaExibido}
                </dd>
              </div>
              <div className="py-2 flex justify-between items-center gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Equipe ativa</dt>
                <dd className="font-semibold text-slate-900 dark:text-white tabular-nums">
                  {dados.totalUsuarios} usuário(s)
                </dd>
              </div>
              <div className="py-2 flex justify-between items-center gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Fechamentos</dt>
                <dd className="font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {dados.negociosGanhos} ganho(s)
                </dd>
              </div>
            </dl>
          </div>



          {/* Ações Rápidas */}
          <div className="bg-gradient-to-br from-emerald-600 to-teal-700 dark:from-emerald-600 dark:to-teal-800 rounded-xl shadow-xs p-4 text-white border border-emerald-500/40">
            <h2 className="font-bold text-sm mb-3">Ações Rápidas</h2>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => navigate('/app/negocios')}
                className="w-full h-9 bg-white/12 hover:bg-white/22 transition-colors px-3.5 rounded-lg text-xs sm:text-sm font-medium flex items-center justify-between group cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Briefcase size={15} /> Novo Negócio
                </span>
                <ArrowUpRight
                  size={15}
                  className="opacity-75 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all"
                />
              </button>
              <button
                type="button"
                onClick={() => navigate('/app/tarefas')}
                className="w-full h-9 bg-white/12 hover:bg-white/22 transition-colors px-3.5 rounded-lg text-xs sm:text-sm font-medium flex items-center justify-between group cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Calendar size={15} /> Agendar Reunião
                </span>
                <ArrowUpRight
                  size={15}
                  className="opacity-75 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all"
                />
              </button>
              <button
                type="button"
                onClick={() => navigate('/app/relatorios')}
                className="w-full h-9 bg-white/12 hover:bg-white/22 transition-colors px-3.5 rounded-lg text-xs sm:text-sm font-medium flex items-center justify-between group cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <BarChart3 size={15} /> Gráficos de Vendas
                </span>
                <ArrowUpRight
                  size={15}
                  className="opacity-75 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all"
                />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
