/**
 * @fileoverview Serviço de agregação e exportação de dados para Relatórios no Nexus Hub.
 *
 * Responsabilidades:
 * - Buscar negócios e contatos da empresa no Firestore para métricas iniciais.
 * - Preparar dados formatados de negócios para exportação em CSV e PDF.
 *
 * @module services/relatorioService
 */

import { db } from '@/firebase-config';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { resolverEmpresaId } from '@/services/serviceContext';
import { identificarSituacaoNegocio } from '@/utils/negocioStatus';

const COLECAO_NEGOCIOS = 'negocios';
const COLECAO_CONTATOS = 'contatos';

const CORES_PALETA = [
  '#10b981', // esmeralda
  '#3b82f6', // azul
  '#f59e0b', // âmbar
  '#8b5cf6', // violeta
  '#06b6d4', // ciano
  '#ef4444', // vermelho
  '#ec4899', // rosa
];

/**
 * Converte valores numéricos ou strings monetárias em número finito.
 *
 * @param {number|string|null|undefined} valor - Valor bruto monetário ou numérico.
 * @returns {number} Número finito ou `0` quando inválido.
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
 * Formata campos de data do Firestore, `Date` ou string para `pt-BR`.
 *
 * @param {*} dataCampo - Campo de data bruto.
 * @returns {string} Data formatada em `pt-BR` ou `'N/A'`.
 */
function formatarDataExportacao(dataCampo) {
  if (!dataCampo) return 'N/A';
  if (typeof dataCampo.toDate === 'function') {
    return dataCampo.toDate().toLocaleDateString('pt-BR');
  }
  if (dataCampo instanceof Date) {
    return Number.isNaN(dataCampo.getTime()) ? 'N/A' : dataCampo.toLocaleDateString('pt-BR');
  }
  return String(dataCampo);
}

/**
 * Busca indicadores iniciais e dados de distribuição de negócios da empresa.
 *
 * @async
 * @param {string} empresaId - ID da empresa no Firestore.
 * @returns {Promise<{sucesso: boolean, dados?: Object, erro?: string}>}
 */
export async function buscarDadosRelatorio(empresaId) {
  const tenantId = resolverEmpresaId(empresaId);
  if (!tenantId) {
    return { sucesso: false, erro: 'Empresa não identificada.' };
  }

  try {
    const negociosRef = collection(db, COLECAO_NEGOCIOS);
    const qNegocios = query(negociosRef, where('empresaId', '==', tenantId));
    const snapshotNegocios = await getDocs(qNegocios);
    const negocios = snapshotNegocios.docs.map((d) => ({ id: d.id, ...d.data() }));

    const contatosRef = collection(db, COLECAO_CONTATOS);
    const qContatos = query(contatosRef, where('empresaId', '==', tenantId));
    const snapshotContatos = await getDocs(qContatos);
    const totalContatos = snapshotContatos.size;

    const ganhos = negocios.filter(
      (n) => identificarSituacaoNegocio(n.status, n.etapaId) === 'ganho'
    );
    const perdidos = negocios.filter(
      (n) => identificarSituacaoNegocio(n.status, n.etapaId) === 'perdido'
    );
    const abertos = negocios.filter(
      (n) => identificarSituacaoNegocio(n.status, n.etapaId) === 'aberto'
    );

    const valorGanho = ganhos.reduce((acc, curr) => acc + parseValorNumerico(curr.valor), 0);
    const valorPerdido = perdidos.reduce((acc, curr) => acc + parseValorNumerico(curr.valor), 0);
    const valorAberto = abertos.reduce((acc, curr) => acc + parseValorNumerico(curr.valor), 0);

    const taxaConversao =
      negocios.length > 0 ? ((ganhos.length / negocios.length) * 100).toFixed(1) : '0.0';

    const contagemEtapas = {};
    negocios.forEach((n) => {
      const label = String(n.status || 'Aberto').trim() || 'Aberto';
      contagemEtapas[label] = (contagemEtapas[label] || 0) + 1;
    });

    const dadosPizza = Object.entries(contagemEtapas)
      .map(([name, value], idx) => {
        const tipo = identificarSituacaoNegocio(name);
        let color = CORES_PALETA[idx % CORES_PALETA.length];
        if (tipo === 'ganho') color = '#10b981';
        else if (tipo === 'perdido') color = '#ef4444';
        else if (tipo === 'aberto' && idx === 0) color = '#3b82f6';
        return { name, value, color };
      })
      .filter((item) => item.value > 0);

    return {
      sucesso: true,
      dados: {
        totalContatos,
        totalNegocios: negocios.length,
        valorGanho,
        valorPerdido,
        valorAberto,
        taxaConversao,
        dadosPizza,
      },
    };
  } catch (error) {
    console.error('Erro ao buscar dados do relatório:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Busca negócios da empresa prontos para exportação em CSV ou PDF.
 *
 * @async
 * @param {string} empresaId - ID da empresa no Firestore.
 * @returns {Promise<Array<Object>>} Lista de negócios normalizados para exportação.
 */
export async function buscarNegociosParaExportacao(empresaId) {
  const tenantId = resolverEmpresaId(empresaId);
  if (!tenantId) return [];

  try {
    const negociosRef = collection(db, COLECAO_NEGOCIOS);
    const q = query(negociosRef, where('empresaId', '==', tenantId));
    const snapshot = await getDocs(q);

    return snapshot.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        titulo: data.titulo,
        valor: parseValorNumerico(data.valor),
        status: data.status,
        contato: data.contato || 'Sem contato',
        dataCriacao: formatarDataExportacao(data.dataCriacao || data.criadoEm),
      };
    });
  } catch (error) {
    console.error('Erro ao buscar negócios para exportação:', error);
    return [];
  }
}