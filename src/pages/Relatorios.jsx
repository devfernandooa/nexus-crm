/**
 * @fileoverview Página de Relatórios e Gráficos de Vendas do Nexus Hub.
 *
 * Responsabilidades:
 * - Filtrar negócios por análise, vendedor, etapa, origem, período, datas e busca textual.
 * - Exibir KPIs compactos com ícones coloridos e pódios (1º, 2º e 3º lugar) de vendedores, produtos e serviços.
 * - Renderizar gráficos coloridos (pizza/rosca e barras) e exportar dados em CSV ou PDF.
 *
 * @module pages/Relatorios
 */

import { db } from '@/firebase-config';
import { collection, doc, getDoc, onSnapshot, query, where } from 'firebase/firestore';
import { useState, useEffect, useRef, useMemo } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useNegociosKanban } from '@/features/negocios/useNegociosKanban';
import { buscarDadosRelatorio, buscarNegociosParaExportacao } from '@/services/relatorioService';
import { identificarSituacaoNegocio, normalizarStatusTexto } from '@/utils/negocioStatus';
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip,
  Legend,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import PageHeader from '@/components/ui/PageHeader';
import {
  Users,
  Briefcase,
  TrendingUp,
  Target,
  Download,
  FileText,
  Printer,
  ChevronDown,
  BarChart3,
  Award,
  Package,
  Wrench,
  Search,
  RotateCcw,
  Trophy,
} from 'lucide-react';
import toast from 'react-hot-toast';
import Papa from 'papaparse';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

const CORES_GRAFICO = [
  '#10b981', // esmeralda
  '#3b82f6', // azul royal
  '#f59e0b', // âmbar
  '#8b5cf6', // violeta
  '#06b6d4', // ciano
  '#ef4444', // vermelho
  '#ec4899', // rosa
];

const CORES_RANKING = ['#f59e0b', '#3b82f6', '#8b5cf6', '#06b6d4', '#10b981'];

const MEDALHA_POSICAO = {
  0: {
    rotulo: '1º',
    badge:
      'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40',
  },
  1: {
    rotulo: '2º',
    badge:
      'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/40',
  },
  2: {
    rotulo: '3º',
    badge:
      'bg-violet-100 text-violet-800 border-violet-300 dark:bg-violet-500/20 dark:text-violet-300 dark:border-violet-500/40',
  },
};

const CONTROLE_FILTRO_CLASS =
  'h-9 px-2.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 ' +
  'rounded-lg text-slate-700 dark:text-slate-200 font-medium ' +
  'focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500 transition-colors cursor-pointer';

/**
 * Converte valores numéricos ou strings monetárias em número finito.
 *
 * @param {number|string|null|undefined} valor - Valor bruto ou formatado em moeda.
 * @returns {number} Número finito correspondente ou `0` quando inválido.
 */
function parseValorNumerico(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : 0;
  if (typeof valor === 'string') {
    const limpo = valor.replace(/\s+/g, '').replace('R$', '').trim();
    const normalizado =
      limpo.includes(',') && limpo.includes('.')
        ? limpo.replace(/\./g, '').replace(',', '.')
        : limpo.replace(',', '.');
    const num = Number(normalizado.replace(/[^\d.-]/g, ''));
    return Number.isFinite(num) ? num : 0;
  }
  return 0;
}

/**
 * Extrai timestamp em milissegundos de campos de data de um negócio.
 *
 * @param {Object} item - Documento de negócio.
 * @returns {number} Timestamp em milissegundos ou `0` se indisponível.
 */
function extrairDataMillis(item) {
  const candidato =
    item?.dataCriacao ?? item?.criadoEm ?? item?.createdAt ?? item?.atualizadoEm ?? null;
  if (!candidato) return 0;
  if (typeof candidato.toMillis === 'function') return candidato.toMillis();
  if (typeof candidato.toDate === 'function') return candidato.toDate().getTime();
  if (candidato instanceof Date) return candidato.getTime();
  const parsed = Date.parse(String(candidato));
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Resolve o nome do vendedor ou responsável associado ao negócio.
 *
 * @param {Object} negocio - Documento de negócio.
 * @param {Record<string, string>} mapaUsuarios - Mapa de ID de utilizador para nome.
 * @param {string} [fallbackNome] - Nome alternativo quando não há responsável identificado.
 * @returns {string} Nome do vendedor ou responsável.
 */
function extrairNomeVendedor(negocio, mapaUsuarios, fallbackNome) {
  const direto =
    negocio?.vendedorNome ||
    negocio?.responsavelNome ||
    negocio?.responsavel ||
    negocio?.vendedor ||
    negocio?.criadoPorNome;

  if (direto && String(direto).trim()) return String(direto).trim();

  const uid =
    negocio?.vendedorId ||
    negocio?.responsavelId ||
    negocio?.usuarioId ||
    negocio?.criadoPor;

  if (uid && mapaUsuarios[String(uid)]) {
    return mapaUsuarios[String(uid)];
  }

  return fallbackNome || 'Equipe Comercial';
}

/**
 * Normaliza a origem/canal do negócio.
 *
 * @param {Object} negocio - Documento de negócio.
 * @returns {string} Origem normalizada em minúsculas (`'manual'` por omissão).
 */
function extrairOrigemCanal(negocio) {
  const origem = String(negocio?.origem || negocio?.canal || '').trim();
  return origem ? origem.toLowerCase() : 'manual';
}

/**
 * Card de pódio com o Top 3 (1º, 2º e 3º lugar).
 *
 * @param {Object} props - Propriedades do card de ranking.
 * @param {string} props.titulo - Título exibido no cabeçalho do card.
 * @param {JSX.Element} props.icone - Ícone exibido no canto superior direito.
 * @param {string} props.iconeStyle - Classes utilitárias de cor do ícone.
 * @param {Array<{nome: string, subtitulo: string, detalhe: string}>} props.itens - Itens ordenados do ranking.
 * @param {string} props.vazioTexto - Mensagem exibida quando não há dados no filtro atual.
 * @returns {JSX.Element} Card renderizado com o pódio.
 */
function CardTopTres({ titulo, icone, iconeStyle, itens, vazioTexto }) {
  const top3 = (itens || []).slice(0, 3);

  return (
    <div className="bg-white dark:bg-[#0b192c] p-3.5 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex flex-col justify-between min-w-0">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
          {titulo}
        </h3>
        <span className={`p-1.5 rounded-lg shrink-0 ${iconeStyle}`}>{icone}</span>
      </div>

      {top3.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
          {vazioTexto}
        </p>
      ) : (
        <ol className="space-y-2">
          {top3.map((item, idx) => {
            const medalha = MEDALHA_POSICAO[idx] || {
              rotulo: `${idx + 1}º`,
              badge:
                'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
            };

            return (
              <li
                key={`${item.nome}-${idx}`}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 min-w-0"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-6 h-6 rounded-md border text-[11px] font-bold inline-flex items-center justify-center shrink-0 tabular-nums ${medalha.badge}`}
                  >
                    {medalha.rotulo}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {item.nome}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                      {item.subtitulo}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 tabular-nums shrink-0">
                  {item.detalhe}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/**
 * Componente principal da página de Relatórios e Gráficos de Vendas.
 *
 * @returns {JSX.Element} Elemento JSX da página de relatórios.
 */
export default function Relatorios() {
  const { dadosUsuario } = useAuth();
  const { negocios: negociosKanban, colunas, loading: loadingKanban } = useNegociosKanban(
    dadosUsuario?.empresaId,
    dadosUsuario?.role,
    dadosUsuario?.uid || dadosUsuario?.id
  );

  const [totalContatos, setTotalContatos] = useState(0);
  const [produtosCatalogo, setProdutosCatalogo] = useState([]);
  const [membrosEquipe, setMembrosEquipe] = useState([]);
  const [loadingExtra, setLoadingExtra] = useState(true);

  // Captura o instante de referência na montagem para manter o `useMemo` puro durante re-renders.
  const [referenciaTemporal] = useState(() => {
    const agora = Date.now();
    const inicioMes = new Date();
    inicioMes.setDate(1);
    inicioMes.setHours(0, 0, 0, 0);
    return { agora, inicioMesMs: inicioMes.getTime() };
  });

  const [buscaTexto, setBuscaTexto] = useState('');
  const [filtroDestaque, setFiltroDestaque] = useState('todos');
  const [filtroVendedor, setFiltroVendedor] = useState('todos');
  const [filtroStatus, setFiltroStatus] = useState('todos');
  const [filtroOrigem, setFiltroOrigem] = useState('todos');
  const [dataInicio, setDataInicio] = useState('');
  const [dataFim, setDataFim] = useState('');
  const [ordenacao, setOrdenacao] = useState('data_desc');
  const [periodo, setPeriodo] = useState('todos');

  const [menuExportarAberto, setMenuExportarAberto] = useState(false);
  const exportMenuRef = useRef(null);

  useEffect(() => {
    let ativo = true;

    if (!dadosUsuario?.empresaId) {
      queueMicrotask(() => {
        if (ativo) setLoadingExtra(false);
      });
      return () => {
        ativo = false;
      };
    }

    buscarDadosRelatorio(dadosUsuario.empresaId).then((res) => {
      if (ativo && res?.sucesso && res.dados) {
        setTotalContatos(Number(res.dados.totalContatos) || 0);
      }
    });

    const qContatos = query(
      collection(db, 'contatos'),
      where('empresaId', '==', dadosUsuario.empresaId)
    );
    const unsubContatos = onSnapshot(qContatos, (snap) => {
      if (ativo) setTotalContatos(snap.size);
    });

    const qProdutos = query(
      collection(db, 'produtos'),
      where('empresaId', '==', dadosUsuario.empresaId)
    );
    const unsubProdutos = onSnapshot(qProdutos, (snap) => {
      if (ativo) {
        setProdutosCatalogo(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }
    });

    const qUsuarios = query(
      collection(db, 'usuarios'),
      where('empresaId', '==', dadosUsuario.empresaId)
    );
    const unsubUsuarios = onSnapshot(
      qUsuarios,
      (snap) => {
        if (ativo) {
          setMembrosEquipe(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
          setLoadingExtra(false);
        }
      },
      () => {
        if (ativo) setLoadingExtra(false);
      }
    );

    return () => {
      ativo = false;
      unsubContatos();
      unsubProdutos();
      unsubUsuarios();
    };
  }, [dadosUsuario?.empresaId]);

  useEffect(() => {
    function handleClickOutside(event) {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target)) {
        setMenuExportarAberto(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  /**
   * Formata valor numérico como moeda brasileira (`BRL`).
   *
   * @param {number|string} valor - Valor a formatar.
   * @returns {string} String formatada em `pt-BR`.
   */
  const formatarMoeda = (valor) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
      Number(valor) || 0
    );

  const mapaColunas = useMemo(() => {
    const porId = {};
    (colunas || []).forEach((col) => {
      if (col?.id) {
        porId[String(col.id)] = col.titulo || String(col.id);
      }
    });
    return porId;
  }, [colunas]);

  const mapaUsuarios = useMemo(() => {
    const map = {};
    (membrosEquipe || []).forEach((m) => {
      if (m?.id) map[String(m.id)] = m.nome || m.email?.split('@')[0] || 'Membro';
      if (m?.uid) map[String(m.uid)] = m.nome || m.email?.split('@')[0] || 'Membro';
    });
    if (dadosUsuario?.uid) {
      map[String(dadosUsuario.uid)] =
        dadosUsuario.nome || dadosUsuario.email?.split('@')[0] || 'Usuário';
    }
    return map;
  }, [membrosEquipe, dadosUsuario]);

  const mapaTipoProduto = useMemo(() => {
    const map = {};
    (produtosCatalogo || []).forEach((p) => {
      if (p?.id) map[String(p.id)] = p.tipo || 'Produto';
      if (p?.nome) map[normalizarStatusTexto(p.nome)] = p.tipo || 'Produto';
    });
    return map;
  }, [produtosCatalogo]);

  const opcoesVendedores = useMemo(() => {
    const fallbackVendedor =
      dadosUsuario?.nome || dadosUsuario?.email?.split('@')[0] || 'Equipe Comercial';
    const setNomes = new Set(Object.values(mapaUsuarios).filter(Boolean));
    (negociosKanban || []).forEach((n) => {
      setNomes.add(extrairNomeVendedor(n, mapaUsuarios, fallbackVendedor));
    });
    return Array.from(setNomes).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [negociosKanban, mapaUsuarios, dadosUsuario]);

  const opcoesOrigens = useMemo(() => {
    const setOrigens = new Set(['manual', 'whatsapp', 'telegram']);
    (negociosKanban || []).forEach((n) => {
      setOrigens.add(extrairOrigemCanal(n));
    });
    return Array.from(setOrigens);
  }, [negociosKanban]);

  const negociosFiltradosEOrdenados = useMemo(() => {
    const base = Array.isArray(negociosKanban) ? [...negociosKanban] : [];
    const { agora, inicioMesMs } = referenciaTemporal;

    const inicioCustomMs = dataInicio ? new Date(`${dataInicio}T00:00:00`).getTime() : null;
    const fimCustomMs = dataFim ? new Date(`${dataFim}T23:59:59.999`).getTime() : null;
    const fallbackVendedor =
      dadosUsuario?.nome || dadosUsuario?.email?.split('@')[0] || 'Equipe Comercial';
    const termoBusca = buscaTexto.trim().toLowerCase();

    const filtrados = base.filter((n) => {
      const ms = extrairDataMillis(n);
      const nomeVend = extrairNomeVendedor(n, mapaUsuarios, fallbackVendedor);

      if (termoBusca) {
        const alvo = [
          n.titulo,
          n.contato,
          n.clienteNome,
          n.empresa,
          nomeVend,
          ...(Array.isArray(n.produtos)
            ? n.produtos.map((item) => (typeof item === 'string' ? item : item?.nome))
            : []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!alvo.includes(termoBusca)) return false;
      }

      if (periodo !== 'todos' && ms) {
        if (periodo === '7d' && ms < agora - 7 * 24 * 60 * 60 * 1000) return false;
        if (periodo === '30d' && ms < agora - 30 * 24 * 60 * 60 * 1000) return false;
        if (periodo === 'mes' && ms < inicioMesMs) return false;
      }

      if (inicioCustomMs && ms && ms < inicioCustomMs) return false;
      if (fimCustomMs && ms && ms > fimCustomMs) return false;

      if (filtroVendedor !== 'todos' && nomeVend !== filtroVendedor) {
        return false;
      }

      if (filtroOrigem !== 'todos' && extrairOrigemCanal(n) !== filtroOrigem) {
        return false;
      }

      if (filtroStatus !== 'todos') {
        const statusBruto = String(n.status || 'Aberto').trim();
        const tituloColuna = mapaColunas[statusBruto] || statusBruto;
        const tipo = identificarSituacaoNegocio(statusBruto, tituloColuna);

        if (filtroStatus === 'ganho' && tipo !== 'ganho') return false;
        if (filtroStatus === 'perdido' && tipo !== 'perdido') return false;
        if (filtroStatus === 'aberto' && tipo !== 'aberto') return false;
      }

      return true;
    });

    filtrados.sort((a, b) => {
      if (ordenacao === 'valor_desc') {
        return parseValorNumerico(b.valor) - parseValorNumerico(a.valor);
      }
      if (ordenacao === 'valor_asc') {
        return parseValorNumerico(a.valor) - parseValorNumerico(b.valor);
      }
      if (ordenacao === 'data_asc') {
        return extrairDataMillis(a) - extrairDataMillis(b);
      }
      return extrairDataMillis(b) - extrairDataMillis(a);
    });

    return filtrados;
  }, [
    negociosKanban,
    referenciaTemporal,
    buscaTexto,
    periodo,
    dataInicio,
    dataFim,
    filtroVendedor,
    filtroOrigem,
    filtroStatus,
    ordenacao,
    mapaUsuarios,
    mapaColunas,
    dadosUsuario,
  ]);

  /**
   * Restaura todos os filtros e a ordenação para o estado padrão.
   *
   * @returns {void}
   */
  function limparFiltros() {
    setBuscaTexto('');
    setFiltroDestaque('todos');
    setFiltroVendedor('todos');
    setFiltroStatus('todos');
    setFiltroOrigem('todos');
    setDataInicio('');
    setDataFim('');
    setPeriodo('todos');
    setOrdenacao('data_desc');
  }

  const metricas = useMemo(() => {
    let valorAberto = 0;
    let valorGanho = 0;
    let valorPerdido = 0;
    let qtdGanhos = 0;

    const contagemPorCategoria = {};
    const porVendedor = {};
    const porItemCatalogo = {};

    const fallbackVendedor =
      dadosUsuario?.nome || dadosUsuario?.email?.split('@')[0] || 'Equipe Comercial';

    negociosFiltradosEOrdenados.forEach((n) => {
      const valor = parseValorNumerico(n.valor);
      const statusBruto = String(n.status || 'Aberto').trim();
      const tituloColuna = mapaColunas[statusBruto] || statusBruto;
      const situacao = identificarSituacaoNegocio(statusBruto, tituloColuna);

      let rotuloCategoria = tituloColuna || 'Em Aberto';
      if (situacao === 'ganho') {
        rotuloCategoria = 'Ganhos';
        valorGanho += valor;
        qtdGanhos += 1;
      } else if (situacao === 'perdido') {
        rotuloCategoria = 'Perdidos';
        valorPerdido += valor;
      } else {
        valorAberto += valor;
      }

      contagemPorCategoria[rotuloCategoria] = (contagemPorCategoria[rotuloCategoria] || 0) + 1;

      const nomeVendedor = extrairNomeVendedor(n, mapaUsuarios, fallbackVendedor);
      if (!porVendedor[nomeVendedor]) {
        porVendedor[nomeVendedor] = {
          nome: nomeVendedor,
          valorGanho: 0,
          valorTotal: 0,
          qtdVendas: 0,
          qtdNegocios: 0,
        };
      }
      porVendedor[nomeVendedor].valorTotal += valor;
      porVendedor[nomeVendedor].qtdNegocios += 1;
      if (situacao === 'ganho') {
        porVendedor[nomeVendedor].valorGanho += valor;
        porVendedor[nomeVendedor].qtdVendas += 1;
      }

      const listaItens = Array.isArray(n.produtos) ? n.produtos : [];
      if (listaItens.length > 0) {
        // Rateia igualmente o valor ganho quando o item não possui preço unitário explícito.
        const rateioValor = situacao === 'ganho' ? valor / listaItens.length : 0;

        listaItens.forEach((item) => {
          const nomeItem =
            typeof item === 'string'
              ? item
              : item?.nome || item?.titulo || 'Item sem nome';
          const tipoItem =
            item?.tipo ||
            mapaTipoProduto[String(item?.id || '')] ||
            mapaTipoProduto[normalizarStatusTexto(nomeItem)] ||
            'Produto';
          const qtdItem = Number(item?.quantidade) > 0 ? Number(item.quantidade) : 1;
          const precoUnit = parseValorNumerico(item?.preco);
          const receitaItem =
            situacao === 'ganho'
              ? precoUnit > 0
                ? precoUnit * qtdItem
                : rateioValor
              : 0;

          const chave = `${normalizarStatusTexto(nomeItem)}__${normalizarStatusTexto(tipoItem)}`;
          if (!porItemCatalogo[chave]) {
            porItemCatalogo[chave] = {
              nome: nomeItem,
              tipo: tipoItem,
              quantidadeVendida: 0,
              receita: 0,
            };
          }
          if (situacao === 'ganho') {
            porItemCatalogo[chave].quantidadeVendida += qtdItem;
            porItemCatalogo[chave].receita += receitaItem;
          }
        });
      }
    });

    let idxCor = 0;
    const dadosPizza = Object.entries(contagemPorCategoria)
      .map(([name, value]) => {
        let color;
        if (name === 'Ganhos') color = '#10b981';
        else if (name === 'Perdidos') color = '#ef4444';
        else if (name === 'Em Aberto') color = '#3b82f6';
        else {
          color = CORES_GRAFICO[idxCor % CORES_GRAFICO.length];
        }
        idxCor += 1;
        return { name, value, color };
      })
      .filter((item) => item.value > 0);

    const dadosBarras = [
      { name: 'Em Aberto', valor: valorAberto, fill: '#3b82f6' },
      { name: 'Ganhos', valor: valorGanho, fill: '#10b981' },
      { name: 'Perdidos', valor: valorPerdido, fill: '#ef4444' },
    ];

    const rankingVendedores = Object.values(porVendedor)
      .sort((a, b) => b.valorGanho - a.valorGanho || b.valorTotal - a.valorTotal)
      .map((item, idx) => ({
        ...item,
        fill: CORES_RANKING[idx % CORES_RANKING.length],
      }));

    const todosItensVendidos = Object.values(porItemCatalogo)
      .sort((a, b) => b.quantidadeVendida - a.quantidadeVendida || b.receita - a.receita)
      .map((item, idx) => ({
        ...item,
        fill: CORES_RANKING[(idx + 1) % CORES_RANKING.length],
      }));

    const produtosMaisVendidos = todosItensVendidos
      .filter((i) => normalizarStatusTexto(i.tipo) !== 'servico')
      .map((item, idx) => ({
        ...item,
        fill: CORES_RANKING[idx % CORES_RANKING.length],
      }));

    const servicosMaisVendidos = todosItensVendidos
      .filter((i) => normalizarStatusTexto(i.tipo) === 'servico')
      .map((item, idx) => ({
        ...item,
        fill: CORES_RANKING[(idx + 2) % CORES_RANKING.length],
      }));

    const itensExibidos =
      filtroDestaque === 'produto'
        ? produtosMaisVendidos
        : filtroDestaque === 'servico'
          ? servicosMaisVendidos
          : todosItensVendidos;

    const totalNegocios = negociosFiltradosEOrdenados.length;
    const taxaConversao =
      totalNegocios > 0 ? ((qtdGanhos / totalNegocios) * 100).toFixed(1) : '0.0';

    return {
      totalContatos,
      totalNegocios,
      valorGanho,
      taxaConversao,
      dadosPizza,
      dadosBarras,
      rankingVendedores,
      produtosMaisVendidos,
      servicosMaisVendidos,
      itensExibidos,
    };
  }, [
    negociosFiltradosEOrdenados,
    mapaColunas,
    mapaUsuarios,
    mapaTipoProduto,
    totalContatos,
    dadosUsuario,
    filtroDestaque,
  ]);

  const topVendedoresFormatado = useMemo(
    () =>
      metricas.rankingVendedores.slice(0, 3).map((v) => ({
        nome: v.nome,
        subtitulo: `${v.qtdVendas} negócio(s) ganho(s)`,
        detalhe: formatarMoeda(v.valorGanho),
      })),
    [metricas.rankingVendedores]
  );

  const topProdutosFormatado = useMemo(
    () =>
      metricas.produtosMaisVendidos.slice(0, 3).map((p) => ({
        nome: p.nome,
        subtitulo: `${p.quantidadeVendida} un. vendida(s)`,
        detalhe: formatarMoeda(p.receita),
      })),
    [metricas.produtosMaisVendidos]
  );

  const topServicosFormatado = useMemo(
    () =>
      metricas.servicosMaisVendidos.slice(0, 3).map((s) => ({
        nome: s.nome,
        subtitulo: `${s.quantidadeVendida} un. vendida(s)`,
        detalhe: formatarMoeda(s.receita),
      })),
    [metricas.servicosMaisVendidos]
  );

  /**
   * Exporta os negócios filtrados (ou todos da empresa) em CSV ou PDF.
   *
   * @async
   * @param {'csv'|'pdf'} tipo - Formato de exportação pretendido.
   * @returns {Promise<void>}
   */
  async function handleExportar(tipo) {
    setMenuExportarAberto(false);
    toast.loading('Gerando arquivo...', { id: 'export-toast' });

    const listaBase =
      negociosFiltradosEOrdenados.length > 0
        ? negociosFiltradosEOrdenados.map((n) => {
          let dataFormatada = 'N/A';
          if (n.dataCriacao?.toDate) {
            dataFormatada = n.dataCriacao.toDate().toLocaleDateString('pt-BR');
          } else if (n.dataCriacao instanceof Date) {
            dataFormatada = n.dataCriacao.toLocaleDateString('pt-BR');
          } else if (n.dataCriacao) {
            dataFormatada = String(n.dataCriacao);
          }

          const statusBruto = String(n.status || 'Aberto').trim();
          const tipoDetectado = identificarSituacaoNegocio(
            statusBruto,
            mapaColunas[statusBruto] || statusBruto
          );
          const labelStatus =
            tipoDetectado === 'ganho'
              ? 'Ganhos'
              : tipoDetectado === 'perdido'
                ? 'Perdidos'
                : mapaColunas[statusBruto] || statusBruto;

          return {
            id: n.id,
            titulo: n.titulo,
            valor: parseValorNumerico(n.valor),
            status: labelStatus,
            vendedor: extrairNomeVendedor(n, mapaUsuarios, dadosUsuario?.nome),
            origem: extrairOrigemCanal(n),
            contato: n.contato || 'Sem contato',
            dataCriacao: dataFormatada,
          };
        })
        : await buscarNegociosParaExportacao(dadosUsuario.empresaId);

    if (!listaBase || listaBase.length === 0) {
      toast.error('Nenhum dado para exportar.', { id: 'export-toast' });
      return;
    }

    if (tipo === 'csv') {
      const dadosCSV = listaBase.map((n) => ({
        Título: n.titulo,
        'Valor (R$)': n.valor,
        Status: n.status,
        Vendedor: n.vendedor || '-',
        Origem: n.origem || 'manual',
        Contato: n.contato || 'Sem contato',
        'Data de Criação': n.dataCriacao || '',
      }));

      const csv = Papa.unparse(dadosCSV);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `relatorio_negocios_${new Date().toISOString().split('T')[0]}.csv`;
      link.click();

      toast.success('CSV exportado com sucesso!', { id: 'export-toast' });
    } else if (tipo === 'pdf') {
      const docPdf = new jsPDF();

      let nomeEmpresa = dadosUsuario?.nomeEmpresa;

      if (!nomeEmpresa && dadosUsuario?.empresaId) {
        const empresaRef = doc(db, 'empresas', dadosUsuario.empresaId);
        const empresaSnap = await getDoc(empresaRef);
        if (empresaSnap.exists()) {
          nomeEmpresa = empresaSnap.data().nome;
        }
      }

      docPdf.setFontSize(18);
      docPdf.text('Nexus Hub - Relatório Gerencial', 14, 22);
      docPdf.setFontSize(11);
      docPdf.setTextColor(100);
      docPdf.text(`Empresa: ${nomeEmpresa || 'Nexus Hub'}`, 14, 30);
      docPdf.text(`Gerado em: ${new Date().toLocaleDateString('pt-BR')}`, 14, 36);

      const tableData = listaBase.map((n) => [
        n.titulo,
        formatarMoeda(n.valor),
        n.status,
        n.vendedor || '-',
        n.contato || '-',
      ]);

      autoTable(docPdf, {
        startY: 45,
        head: [['Título', 'Valor', 'Status', 'Vendedor', 'Contato']],
        body: tableData,
        theme: 'striped',
        headStyles: { fillColor: [5, 150, 105] },
        styles: { fontSize: 9 },
      });

      docPdf.save(`relatorio_negocios_${new Date().toISOString().split('T')[0]}.pdf`);
      toast.success('PDF exportado com sucesso!', { id: 'export-toast' });
    }
  }

  const containerClass =
    'w-full min-h-full flex flex-col px-4 sm:px-6 lg:px-7 py-3.5 sm:py-4 pb-32 md:pb-12 bg-slate-50/60 dark:bg-slate-950 transition-colors text-left space-y-3.5 overflow-x-hidden';

  if (loadingKanban || loadingExtra) {
    return (
      <div className={`${containerClass} animate-pulse`}>
        <div className="h-9 bg-slate-200 dark:bg-slate-800 rounded-lg w-1/3 shrink-0" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-14 bg-slate-200 dark:bg-slate-800 rounded-xl" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 shrink-0">
          <div className="h-56 bg-slate-200 dark:bg-slate-800 rounded-xl" />
          <div className="h-56 bg-slate-200 dark:bg-slate-800 rounded-xl" />
        </div>
      </div>
    );
  }

  return (
    <div className={containerClass}>
      <PageHeader
        icon={<BarChart3 size={18} />}
        title="Relatórios e Gráficos de Vendas"
        subtitle="Desempenho comercial, pódio da equipe e catálogo de produtos/serviços."
        action={
          <div ref={exportMenuRef} className="relative w-full md:w-auto mr-1">
            <button
              type="button"
              onClick={() => setMenuExportarAberto((prev) => !prev)}
              className="h-9 bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 px-3.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors w-full md:w-auto shadow-2xs cursor-pointer"
            >
              <Download size={15} /> Exportar <ChevronDown size={14} />
            </button>

            {menuExportarAberto && (
              <div className="absolute right-0 mt-1.5 w-48 bg-white dark:bg-[#0b192c] rounded-xl shadow-lg border border-slate-200/90 dark:border-slate-800 z-20 py-1 overflow-hidden">
                <button
                  type="button"
                  onClick={() => handleExportar('pdf')}
                  className="w-full text-left px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 hover:text-emerald-700 dark:hover:text-emerald-300 flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Printer size={14} /> Imprimir / PDF
                </button>
                <button
                  type="button"
                  onClick={() => handleExportar('csv')}
                  className="w-full text-left px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 hover:text-emerald-700 dark:hover:text-emerald-300 flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <FileText size={14} /> Exportar CSV
                </button>
              </div>
            )}
          </div>
        }
      />

      <div className="bg-white dark:bg-[#0b192c] px-3.5 py-2.5 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          <div className="relative w-full sm:w-52">
            <Search
              size={14}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <input
              type="text"
              value={buscaTexto}
              onChange={(e) => setBuscaTexto(e.target.value)}
              placeholder="Buscar negócio, vendedor, item..."
              aria-label="Buscar negócio, vendedor ou item"
              className={`${CONTROLE_FILTRO_CLASS} w-full pl-8 cursor-text`}
            />
          </div>

          <select
            value={filtroDestaque}
            onChange={(e) => setFiltroDestaque(e.target.value)}
            className={CONTROLE_FILTRO_CLASS}
            aria-label="Tipo de análise"
          >
            <option value="todos">Visão Geral</option>
            <option value="vendedores">Quem mais vendeu</option>
            <option value="produto">Produtos mais vendidos</option>
            <option value="servico">Serviços mais vendidos</option>
          </select>

          <select
            value={filtroVendedor}
            onChange={(e) => setFiltroVendedor(e.target.value)}
            className={CONTROLE_FILTRO_CLASS}
            aria-label="Filtrar por vendedor"
          >
            <option value="todos">Todos os vendedores</option>
            {opcoesVendedores.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>

          <select
            value={filtroStatus}
            onChange={(e) => setFiltroStatus(e.target.value)}
            className={CONTROLE_FILTRO_CLASS}
            aria-label="Filtrar por situação"
          >
            <option value="todos">Todas as etapas</option>
            <option value="aberto">Em aberto</option>
            <option value="ganho">Ganhos</option>
            <option value="perdido">Perdidos</option>
          </select>

          <select
            value={filtroOrigem}
            onChange={(e) => setFiltroOrigem(e.target.value)}
            className={CONTROLE_FILTRO_CLASS}
            aria-label="Filtrar por origem"
          >
            <option value="todos">Todas as origens</option>
            {opcoesOrigens.map((orig) => (
              <option key={orig} value={orig}>
                {orig.charAt(0).toUpperCase() + orig.slice(1)}
              </option>
            ))}
          </select>

          <select
            value={periodo}
            onChange={(e) => setPeriodo(e.target.value)}
            className={CONTROLE_FILTRO_CLASS}
            aria-label="Período"
          >
            <option value="todos">Todo período</option>
            <option value="7d">Últimos 7 dias</option>
            <option value="30d">Últimos 30 dias</option>
            <option value="mes">Este mês</option>
          </select>

          <div className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
            <input
              type="date"
              value={dataInicio}
              onChange={(e) => setDataInicio(e.target.value)}
              aria-label="Data inicial"
              className={`${CONTROLE_FILTRO_CLASS} px-2`}
            />
            <span>até</span>
            <input
              type="date"
              value={dataFim}
              onChange={(e) => setDataFim(e.target.value)}
              aria-label="Data final"
              className={`${CONTROLE_FILTRO_CLASS} px-2`}
            />
          </div>

          <select
            value={ordenacao}
            onChange={(e) => setOrdenacao(e.target.value)}
            className={CONTROLE_FILTRO_CLASS}
            aria-label="Ordenação"
          >
            <option value="data_desc">Mais recentes</option>
            <option value="data_asc">Mais antigos</option>
            <option value="valor_desc">Maior valor</option>
            <option value="valor_asc">Menor valor</option>
          </select>

          <button
            type="button"
            onClick={limparFiltros}
            className="h-9 px-2.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <RotateCcw size={12} /> Limpar
          </button>
        </div>

        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
          {metricas.totalNegocios} negócio(s)
        </span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 shrink-0">
        <div className="bg-white dark:bg-[#0b192c] px-3 py-2.5 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex items-center gap-2.5 min-w-0">
          <div className="p-1.5 bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300 rounded-lg shrink-0">
            <Users size={15} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate">
              Contatos
            </p>
            <p className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tabular-nums leading-tight">
              {metricas.totalContatos}
            </p>
          </div>
        </div>

        <div className="bg-white dark:bg-[#0b192c] px-3 py-2.5 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex items-center gap-2.5 min-w-0">
          <div className="p-1.5 bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300 rounded-lg shrink-0">
            <Briefcase size={15} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate">
              Negócios
            </p>
            <p className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tabular-nums leading-tight">
              {metricas.totalNegocios}
            </p>
          </div>
        </div>

        <div className="bg-white dark:bg-[#0b192c] px-3 py-2.5 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex items-center gap-2.5 min-w-0">
          <div className="p-1.5 bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300 rounded-lg shrink-0">
            <TrendingUp size={15} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate">
              Receita Ganha
            </p>
            <p className="text-sm sm:text-base font-bold text-emerald-600 dark:text-emerald-400 tabular-nums truncate leading-tight">
              {formatarMoeda(metricas.valorGanho)}
            </p>
          </div>
        </div>

        <div className="bg-white dark:bg-[#0b192c] px-3 py-2.5 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex items-center gap-2.5 min-w-0">
          <div className="p-1.5 bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300 rounded-lg shrink-0">
            <Target size={15} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate">
              Conversão
            </p>
            <p className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tabular-nums leading-tight">
              {metricas.taxaConversao}%
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 shrink-0">
        <CardTopTres
          titulo="Ranking Vendas (1º, 2º e 3º)"
          icone={<Trophy size={15} />}
          iconeStyle="bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300"
          itens={topVendedoresFormatado}
          vazioTexto="Nenhuma venda registrada no filtro atual."
        />

        <CardTopTres
          titulo="Top 3 Produtos Vendidos"
          icone={<Package size={15} />}
          iconeStyle="bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
          itens={topProdutosFormatado}
          vazioTexto="Nenhum produto vendido em negócios ganhos."
        />

        <CardTopTres
          titulo="Top 3 Serviços Vendidos"
          icone={<Wrench size={15} />}
          iconeStyle="bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300"
          itens={topServicosFormatado}
          vazioTexto="Nenhum serviço vendido em negócios ganhos."
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 shrink-0">
        <div className="bg-white dark:bg-[#0b192c] p-3.5 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex flex-col shrink-0 min-w-0">
          <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white mb-1.5">
            Status dos Negócios
          </h2>
          {metricas.dadosPizza.length > 0 ? (
            <div className="h-52 xl:h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={metricas.dadosPizza}
                    cx="50%"
                    cy="48%"
                    innerRadius={44}
                    outerRadius={68}
                    paddingAngle={4}
                    dataKey="value"
                    nameKey="name"
                    stroke="none"
                  >
                    {metricas.dadosPizza.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #1e293b',
                      borderRadius: '8px',
                      color: '#fff',
                      fontSize: '12px',
                    }}
                    itemStyle={{ color: '#fff' }}
                    formatter={(value, name) => [`${value} negócio(s)`, name]}
                  />
                  <Legend
                    verticalAlign="bottom"
                    height={28}
                    iconType="circle"
                    wrapperStyle={{ fontSize: '11px' }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-52 xl:h-56 flex items-center justify-center text-center text-slate-500 dark:text-slate-400 text-sm">
              Nenhum negócio cadastrado.
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-[#0b192c] p-3.5 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex flex-col shrink-0 min-w-0">
          <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white mb-1.5">
            Comparativo Financeiro (R$)
          </h2>
          <div className="h-52 xl:h-56 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={metricas.dadosBarras}
                margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="#334155"
                  strokeOpacity={0.25}
                />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  width={72}
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) =>
                    new Intl.NumberFormat('pt-BR', {
                      notation: 'compact',
                      compactDisplay: 'short',
                    }).format(Number(v) || 0)
                  }
                />
                <Tooltip
                  cursor={{ fill: 'rgba(59, 130, 246, 0.08)' }}
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid #1e293b',
                    borderRadius: '8px',
                    color: '#fff',
                    fontSize: '12px',
                  }}
                  formatter={(value) => [formatarMoeda(value), 'Valor']}
                />
                <Bar dataKey="valor" radius={[6, 6, 0, 0]} maxBarSize={48}>
                  {metricas.dadosBarras.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div
          className={`bg-white dark:bg-[#0b192c] p-3.5 rounded-xl border shadow-2xs flex flex-col shrink-0 min-w-0 ${filtroDestaque === 'vendedores'
            ? 'border-amber-400 dark:border-amber-500/60 ring-1 ring-amber-500/20'
            : 'border-slate-200/90 dark:border-slate-800'
            }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Award size={15} className="text-amber-500" />
              Desempenho por Vendedor (Receita Ganha)
            </h2>
            <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15 px-2 py-0.5 rounded-full">
              {metricas.rankingVendedores.length} vendedor(es)
            </span>
          </div>

          {metricas.rankingVendedores.length > 0 ? (
            <div className="h-52 xl:h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={metricas.rankingVendedores}
                  margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="#334155"
                    strokeOpacity={0.25}
                  />
                  <XAxis
                    dataKey="nome"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    width={72}
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) =>
                      new Intl.NumberFormat('pt-BR', {
                        notation: 'compact',
                        compactDisplay: 'short',
                      }).format(Number(v) || 0)
                    }
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(139, 92, 246, 0.08)' }}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #1e293b',
                      borderRadius: '8px',
                      color: '#fff',
                      fontSize: '12px',
                    }}
                    formatter={(value) => [formatarMoeda(value), 'Receita Ganha']}
                  />
                  <Bar dataKey="valorGanho" radius={[6, 6, 0, 0]} maxBarSize={48}>
                    {metricas.rankingVendedores.map((entry, index) => (
                      <Cell key={`vendedor-${index}`} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-52 xl:h-56 flex items-center justify-center text-center text-slate-500 dark:text-slate-400 text-sm">
              Nenhum dado de vendedor disponível.
            </div>
          )}
        </div>

        <div
          className={`bg-white dark:bg-[#0b192c] p-3.5 rounded-xl border shadow-2xs flex flex-col shrink-0 min-w-0 ${filtroDestaque === 'produto' || filtroDestaque === 'servico'
            ? 'border-blue-400 dark:border-blue-500/60 ring-1 ring-blue-500/20'
            : 'border-slate-200/90 dark:border-slate-800'
            }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
              {filtroDestaque === 'produto'
                ? 'Produtos Mais Vendidos (Unidades)'
                : filtroDestaque === 'servico'
                  ? 'Serviços Mais Vendidos (Unidades)'
                  : 'Produtos e Serviços Mais Vendidos'}
            </h2>
            <span className="text-[10px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 px-2 py-0.5 rounded-full">
              {metricas.itensExibidos.length} item(ns)
            </span>
          </div>

          {metricas.itensExibidos.length > 0 ? (
            <div className="h-52 xl:h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={metricas.itensExibidos}
                  margin={{ top: 8, right: 12, left: -14, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="#334155"
                    strokeOpacity={0.25}
                  />
                  <XAxis
                    dataKey="nome"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(6, 182, 212, 0.08)' }}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #1e293b',
                      borderRadius: '8px',
                      color: '#fff',
                      fontSize: '12px',
                    }}
                    formatter={(value, _name, props) => [
                      `${value} un. (${formatarMoeda(props?.payload?.receita || 0)})`,
                      props?.payload?.tipo || 'Item',
                    ]}
                  />
                  <Bar dataKey="quantidadeVendida" radius={[6, 6, 0, 0]} maxBarSize={48}>
                    {metricas.itensExibidos.map((entry, index) => (
                      <Cell key={`item-${index}`} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-52 xl:h-56 flex items-center justify-center text-center text-slate-500 dark:text-slate-400 text-sm px-4">
              Vincule produtos ou serviços aos negócios ganhos para visualizar o ranking aqui.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}