/**
 * @fileoverview Serviço de métricas, contatos recentes e meta mensal do Dashboard no Nexus Hub.
 *
 * Responsabilidades:
 * - Agregar métricas em tempo real de contatos, negócios, tarefas e usuários da empresa.
 * - Calcular comparativos percentuais mensais e progresso da meta mensal.
 * - Atualizar a meta mensal da empresa e registrar o evento na auditoria (`modulo: 'dashboard'`).
 *
 * @module services/dashboardService
 */

import { db } from '@/firebase-config';
import {
  collection,
  doc,
  query,
  where,
  getDocs,
  getDoc,
  onSnapshot,
  updateDoc,
} from 'firebase/firestore';
import { registrarAuditoria } from '@/services/auditoriaService';
import { identificarSituacaoNegocio } from '@/utils/negocioStatus';

const COLECAO_EMPRESAS = 'empresas';
const COLECAO_CONTATOS = 'contatos';
const COLECAO_NEGOCIOS = 'negocios';
const COLECAO_TAREFAS = 'tarefas';
const COLECAO_USUARIOS = 'usuarios';

/**
 * Converte valores numéricos ou strings monetárias/numéricas em número finito.
 *
 * @param {number|string|null|undefined} valor
 * @returns {number}
 */
function parseValorSeguro(valor) {
  if (typeof valor === 'number') {
    return Number.isFinite(valor) ? valor : 0;
  }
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
 * Converte Timestamps do Firestore, `Date` ou strings em instância válida de `Date`.
 *
 * @param {*} candidato
 * @returns {Date|null}
 */
function extrairData(candidato) {
  if (!candidato) return null;
  if (typeof candidato.toDate === 'function') {
    const d = candidato.toDate();
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (candidato instanceof Date) {
    return Number.isNaN(candidato.getTime()) ? null : candidato;
  }
  const d = new Date(candidato);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Formata uma data no padrão `AAAA-MM` para chave de meta mensal.
 *
 * @param {Date} [date=new Date()]
 * @returns {string}
 */
function obterChaveAnoMes(date = new Date()) {
  const ano = date.getFullYear();
  const mes = String(date.getMonth() + 1).padStart(2, '0');
  return `${ano}-${mes}`;
}

/**
 * Formata valor numérico em moeda `BRL` para resumos de auditoria.
 *
 * @param {number} valor
 * @returns {string}
 */
function formatarMoedaAuditoria(valor) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number.isFinite(Number(valor)) ? Number(valor) : 0);
}

/**
 * Verifica se uma data pertence ao ano e índice de mês (0-11) informados.
 *
 * @param {Date|null} date
 * @param {number} ano
 * @param {number} mesIndex
 * @returns {boolean}
 */
function pertenceAoMes(date, ano, mesIndex) {
  if (!date) return false;
  return date.getFullYear() === ano && date.getMonth() === mesIndex;
}

/**
 * Calcula variação percentual entre o período atual e o anterior.
 *
 * @param {number} atual
 * @param {number} anterior
 * @param {{ inverterSinal?: boolean }} [opcoes={}]
 * @returns {{ variacaoPct: number, rotulo: string, status: 'positivo'|'negativo'|'neutro', atual: number, anterior: number }}
 */
function calcularComparativoPercentual(atual, anterior, { inverterSinal = false } = {}) {
  const numAtual = parseValorSeguro(atual);
  const numAnterior = parseValorSeguro(anterior);

  let variacaoPct = 0;
  let rotulo = '0% vs. mês anterior';
  let status = 'neutro';

  if (numAnterior > 0) {
    variacaoPct = ((numAtual - numAnterior) / numAnterior) * 100;
    const arredondado = Number(variacaoPct.toFixed(1));
    const sinal = arredondado > 0 ? '+' : '';
    rotulo = `${sinal}${arredondado}% vs. mês anterior`;
    if (arredondado > 0) {
      status = inverterSinal ? 'negativo' : 'positivo';
    } else if (arredondado < 0) {
      status = inverterSinal ? 'positivo' : 'negativo';
    }
  } else if (numAtual > 0) {
    variacaoPct = 100;
    rotulo = '+100% vs. mês anterior';
    status = inverterSinal ? 'negativo' : 'positivo';
  }

  return {
    variacaoPct,
    rotulo,
    status,
    atual: numAtual,
    anterior: numAnterior,
  };
}

/**
 * Atualiza a meta mensal da empresa no Firestore e registra o ajuste na auditoria.
 *
 * @async
 * @param {string} empresaId - ID da empresa.
 * @param {number|string} novaMeta - Novo valor da meta mensal.
 * @param {Date} [dataRef=new Date()] - Data de referência para a chave `AAAA-MM`.
 * @param {Object|null} [usuario=null] - Dados do usuário autenticado para auditoria.
 * @param {number|string|null} [metaAnteriorInformada=null] - Meta anterior opcional já carregada na tela.
 * @returns {Promise<{sucesso: boolean, meta?: number, chaveMes?: string, erro?: string}>}
 */
export async function atualizarMetaMensalEmpresa(
  empresaId,
  novaMeta,
  dataRef = new Date(),
  usuario = null,
  metaAnteriorInformada = null
) {
  const valorMeta = parseValorSeguro(novaMeta);
  if (!empresaId) {
    return { sucesso: false, erro: 'Empresa não identificada.' };
  }
  if (!Number.isFinite(valorMeta) || valorMeta <= 0) {
    return { sucesso: false, erro: 'Informe um valor de meta maior que zero.' };
  }

  try {
    const chaveMes = obterChaveAnoMes(dataRef);
    const empresaRef = doc(db, COLECAO_EMPRESAS, empresaId);

    let metaAnteriorNum =
      metaAnteriorInformada !== null && metaAnteriorInformada !== undefined
        ? parseValorSeguro(metaAnteriorInformada)
        : null;

    if (metaAnteriorNum === null) {
      const snap = await getDoc(empresaRef);
      const dadosEmpresa = snap.exists() ? snap.data() : {};
      metaAnteriorNum = parseValorSeguro(
        dadosEmpresa?.metasMensais?.[chaveMes] ?? dadosEmpresa?.metaMensal ?? 10000
      );
    }

    await updateDoc(empresaRef, {
      metaMensal: valorMeta,
      [`metasMensais.${chaveMes}`]: valorMeta,
    });

    const nomeEmpresa = String(
      usuario?.nomeEmpresa || usuario?.empresaNome || empresaId
    ).trim();

    await registrarAuditoria({
      empresaId,
      modulo: 'dashboard',
      acao: 'atualizar',
      entidadeId: empresaId,
      entidadeNome: `Meta Mensal (${chaveMes})`,
      resumo: `Ajustou a meta mensal (${chaveMes}) de ${formatarMoedaAuditoria(metaAnteriorNum)} para ${formatarMoedaAuditoria(valorMeta)}.`,
      usuario: usuario || { empresaId, nome: nomeEmpresa },
      antes: {
        chaveMes,
        metaMensal: metaAnteriorNum,
      },
      depois: {
        chaveMes,
        metaMensal: valorMeta,
      },
    });

    return { sucesso: true, meta: valorMeta, chaveMes };
  } catch (error) {
    console.error('Erro ao atualizar meta mensal:', error);
    return { sucesso: false, erro: error.message || 'Erro ao salvar meta.' };
  }
}

/**
 * Busca os 5 contatos mais recentes da empresa ordenados por data de criação.
 *
 * @async
 * @param {string} empresaId - ID da empresa.
 * @returns {Promise<Array<Object>>}
 */
export async function buscarContatosRecentes(empresaId) {
  try {
    const contatosRef = collection(db, COLECAO_CONTATOS);
    const q = query(contatosRef, where('empresaId', '==', empresaId));
    const snapshot = await getDocs(q);

    const contatos = snapshot.docs.map((docItem) => ({
      id: docItem.id,
      ...docItem.data(),
    }));

    contatos.sort((a, b) => {
      const dataA = extrairData(a.dataCriacao || a.criadoEm)?.getTime() || 0;
      const dataB = extrairData(b.dataCriacao || b.criadoEm)?.getTime() || 0;
      return dataB - dataA;
    });

    return contatos.slice(0, 5);
  } catch (error) {
    console.error('Erro ao buscar contatos recentes:', error);
    return [];
  }
}

/**
 * Escuta em tempo real os dados consolidados do Dashboard para a empresa informada.
 *
 * @param {string} empresaId - ID da empresa.
 * @param {(resumo: Object) => void} callback - Função chamada sempre que alguma coleção mudar.
 * @returns {() => void} Função para encerrar as assinaturas.
 */
export function escutarDadosDashboard(empresaId, callback) {
  if (!empresaId) return () => {};

  let docsContatos = [];
  let docsNegocios = [];
  let docsTarefas = [];
  let totalUsuarios = 1;
  let empresaDocData = null;

  const emitirResumo = () => {
    const agora = new Date();
    const anoAtual = agora.getFullYear();
    const mesAtual = agora.getMonth();

    const mesAnteriorDate = new Date(anoAtual, mesAtual - 1, 1);
    const anoAnterior = mesAnteriorDate.getFullYear();
    const mesAnterior = mesAnteriorDate.getMonth();
    const chaveMesAtual = obterChaveAnoMes(agora);

    // Contatos
    const totalContatos = docsContatos.length;
    const contatosMesAtual = docsContatos.filter((c) =>
      pertenceAoMes(extrairData(c.dataCriacao || c.criadoEm), anoAtual, mesAtual)
    ).length;
    const contatosMesAnterior = docsContatos.filter((c) =>
      pertenceAoMes(extrairData(c.dataCriacao || c.criadoEm), anoAnterior, mesAnterior)
    ).length;

    // Negócios
    let negociosAbertos = 0;
    let negociosGanhos = 0;
    let receitaGanhaTotal = 0;
    let receitaGanhaMesAtual = 0;
    let receitaGanhaMesAnterior = 0;
    let abertosMesAtual = 0;
    let abertosMesAnterior = 0;

    docsNegocios.forEach((negocio) => {
      const situacao = identificarSituacaoNegocio(negocio.status, negocio.etapaId);
      const valor = parseValorSeguro(negocio.valor);
      const dataCriacao = extrairData(negocio.dataCriacao || negocio.criadoEm);
      const dataFechamento =
        extrairData(negocio.dataFechamento || negocio.atualizadoEm) || dataCriacao;

      if (situacao === 'aberto') {
        negociosAbertos += 1;
        if (pertenceAoMes(dataCriacao, anoAtual, mesAtual)) abertosMesAtual += 1;
        if (pertenceAoMes(dataCriacao, anoAnterior, mesAnterior)) abertosMesAnterior += 1;
      } else if (situacao === 'ganho') {
        negociosGanhos += 1;
        receitaGanhaTotal += valor;
        if (pertenceAoMes(dataFechamento, anoAtual, mesAtual)) {
          receitaGanhaMesAtual += valor;
        }
        if (pertenceAoMes(dataFechamento, anoAnterior, mesAnterior)) {
          receitaGanhaMesAnterior += valor;
        }
      }
    });

    // Tarefas pendentes
    const tarefasPendentesDocs = docsTarefas.filter(
      (t) => !t.concluida && t.status !== 'concluida'
    );
    const tarefasPendentes = tarefasPendentesDocs.length;
    const tarefasPendMesAtual = tarefasPendentesDocs.filter((t) =>
      pertenceAoMes(
        extrairData(t.dataCriacao || t.criadoEm || t.dataVencimento),
        anoAtual,
        mesAtual
      )
    ).length;
    const tarefasPendMesAnterior = tarefasPendentesDocs.filter((t) =>
      pertenceAoMes(
        extrairData(t.dataCriacao || t.criadoEm || t.dataVencimento),
        anoAnterior,
        mesAnterior
      )
    ).length;

    // Meta mensal (por mês ou padrão da empresa; fallback 10000)
    const metaConfigurada = parseValorSeguro(
      empresaDocData?.metasMensais?.[chaveMesAtual] ??
        empresaDocData?.metaMensal ??
        10000
    );
    const metaMensal = metaConfigurada > 0 ? metaConfigurada : 10000;
    const receitaMetaAlcance =
      receitaGanhaMesAtual > 0 ? receitaGanhaMesAtual : receitaGanhaTotal;
    const percentualMetaReal =
      metaMensal > 0 ? (receitaMetaAlcance / metaMensal) * 100 : 0;
    const percentualMetaBarra = Math.max(0, Math.min(percentualMetaReal, 100));

    callback({
      totalContatos,
      negociosAbertos,
      negociosGanhos,
      receitaGanha: receitaGanhaTotal,
      receitaGanhaMesAtual,
      tarefasPendentes,
      totalUsuarios,
      metaMensal,
      chaveMesAtual,
      receitaMetaAlcance,
      percentualMetaReal,
      percentualMetaBarra,
      comparativos: {
        contatos: calcularComparativoPercentual(contatosMesAtual, contatosMesAnterior),
        negociosAbertos: calcularComparativoPercentual(
          abertosMesAtual,
          abertosMesAnterior
        ),
        tarefasPendentes: calcularComparativoPercentual(
          tarefasPendMesAtual,
          tarefasPendMesAnterior,
          { inverterSinal: true }
        ),
        receitaGanha: calcularComparativoPercentual(
          receitaGanhaMesAtual,
          receitaGanhaMesAnterior
        ),
      },
    });
  };

  const unsubContatos = onSnapshot(
    query(collection(db, COLECAO_CONTATOS), where('empresaId', '==', empresaId)),
    (snap) => {
      docsContatos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      emitirResumo();
    }
  );

  const unsubNegocios = onSnapshot(
    query(collection(db, COLECAO_NEGOCIOS), where('empresaId', '==', empresaId)),
    (snap) => {
      docsNegocios = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      emitirResumo();
    }
  );

  const unsubTarefas = onSnapshot(
    query(collection(db, COLECAO_TAREFAS), where('empresaId', '==', empresaId)),
    (snap) => {
      docsTarefas = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      emitirResumo();
    },
    () => {
      docsTarefas = [];
      emitirResumo();
    }
  );

  const unsubUsuarios = onSnapshot(
    query(collection(db, COLECAO_USUARIOS), where('empresaId', '==', empresaId)),
    (snap) => {
      totalUsuarios = Math.max(1, snap.size);
      emitirResumo();
    },
    () => {
      totalUsuarios = 1;
      emitirResumo();
    }
  );

  const unsubEmpresa = onSnapshot(
    doc(db, COLECAO_EMPRESAS, empresaId),
    (snap) => {
      empresaDocData = snap.exists() ? { id: snap.id, ...snap.data() } : null;
      emitirResumo();
    },
    () => {
      empresaDocData = null;
      emitirResumo();
    }
  );

  return () => {
    unsubContatos();
    unsubNegocios();
    unsubTarefas();
    unsubUsuarios();
    unsubEmpresa();
  };
}