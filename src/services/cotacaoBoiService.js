/**
 * @fileoverview Serviço experimental e isolado para cotação do boi gordo e configuração do gadget.
 *
 * Responsabilidades:
 * - Salvar a preferência da empresa (`gadgetsConfig.cotacaoBoi`) no documento da empresa no Firestore.
 * - Buscar a cotação do boi gordo por UF com controle de tempo limite (`AbortController`), cache em `localStorage` e fallback seguro.
 * - Normalizar respostas variadas de APIs externas sem quebrar a interface do Dashboard.
 *
 * @module services/cotacaoBoiService
 */

import { db } from '@/firebase-config';
import { doc, updateDoc } from 'firebase/firestore';
import { resolverEmpresaId } from '@/services/serviceContext';

/** Nome da coleção de empresas no Firestore. */
const COLECAO_EMPRESAS = 'empresas';

/** Endpoint da API externa utilizada para consulta da cotação do boi gordo. */
const ENDPOINT_COTACAO_BOI = 'https://agrodocai.com.br/api/v1/cotacao';

/** Tempo de validade do cache local em milissegundos (30 minutos). */
const TTL_CACHE_MS = 30 * 60 * 1000;

/** Tempo máximo de espera da requisição HTTP antes do aborto em milissegundos. */
const TIMEOUT_REQUISICAO_MS = 6000;

/**
 * Valores de referência indicativos (R$/@) usados apenas como último recurso
 * caso a API externa falhe por CORS/rede e não exista cache recente.
 *
 * @type {Record<string, { praca: string, valorArroba: number }>}
 */
const REFERENCIA_FALLBACK_POR_UF = {
  BA: { praca: 'Referência Regional • BA', valorArroba: 295.0 },
  SP: { praca: 'Referência Indicativa • SP', valorArroba: 315.0 },
  MS: { praca: 'Referência Regional • MS', valorArroba: 300.0 },
  MT: { praca: 'Referência Regional • MT', valorArroba: 292.0 },
  GO: { praca: 'Referência Regional • GO', valorArroba: 298.0 },
  MG: { praca: 'Referência Regional • MG', valorArroba: 305.0 },
  TO: { praca: 'Referência Regional • TO', valorArroba: 288.0 },
  PA: { praca: 'Referência Regional • PA', valorArroba: 290.0 },
};

/**
 * Lista de UFs suportadas pelo seletor de cotação do boi gordo.
 *
 * @type {Array<{ uf: string, nome: string }>}
 */
export const UFS_COTACAO_BOI = [
  { uf: 'BA', nome: 'Bahia' },
  { uf: 'SP', nome: 'São Paulo' },
  { uf: 'MS', nome: 'Mato Grosso do Sul' },
  { uf: 'MT', nome: 'Mato Grosso' },
  { uf: 'GO', nome: 'Goiás' },
  { uf: 'MG', nome: 'Minas Gerais' },
  { uf: 'TO', nome: 'Tocantins' },
  { uf: 'PA', nome: 'Pará' },
];

/**
 * Converte um valor numérico ou string monetária/decimal em número finito.
 * Lida com formatação brasileira (`1.234,56`) e ponto decimal (`1234.56`).
 *
 * @param {*} valor - Valor bruto recebido da API ou configuração.
 * @returns {number|null} Número finito válido ou `null` se não for possível converter.
 */
function parseNumeroCotacao(valor) {
  if (typeof valor === 'number') {
    return Number.isFinite(valor) ? valor : null;
  }
  if (typeof valor === 'string') {
    const limpo = valor.replace(/\s+/g, '').replace('R$', '').trim();
    if (!limpo) return null;
    const normalizado =
      limpo.includes(',') && limpo.includes('.')
        ? limpo.replace(/\./g, '').replace(',', '.')
        : limpo.replace(',', '.');
    const num = Number(normalizado.replace(/[^\d.-]/g, ''));
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

/**
 * Gera a chave de armazenamento no `localStorage` para a UF informada.
 *
 * @param {string} uf - Sigla da UF (ex.: `'BA'`, `'SP'`).
 * @returns {string} Chave formatada para cache local.
 */
function obterChaveCache(uf) {
  return `nexus_gadget_cotacao_boi_${String(uf || 'BA').toUpperCase()}`;
}

/**
 * Lê a cotação salva no `localStorage`, permitindo reutilizar dados expirados
 * quando solicitado como contingência (`aceitarExpirado: true`).
 *
 * @param {string} uf - Sigla da UF consultada.
 * @param {{ aceitarExpirado?: boolean }} [opcoes={}] - Opções de leitura do cache.
 * @returns {{ dados: Object, expirado: boolean }|null} Objeto com dados cacheados e flag de expiração, ou `null`.
 */
function lerCacheCotacao(uf, { aceitarExpirado = false } = {}) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const bruto = window.localStorage.getItem(obterChaveCache(uf));
    if (!bruto) return null;
    const parsed = JSON.parse(bruto);
    if (!parsed?.salvoEm || !parsed?.dados) return null;

    const idadeMs = Date.now() - Number(parsed.salvoEm);
    const expirado = idadeMs > TTL_CACHE_MS;
    if (expirado && !aceitarExpirado) return null;

    return { dados: parsed.dados, expirado };
  } catch {
    return null;
  }
}

/**
 * Persiste uma cotação normalizada no `localStorage` com timestamp atual.
 *
 * @param {string} uf - Sigla da UF associada à cotação.
 * @param {Object} dados - Dados normalizados da cotação.
 * @returns {void}
 */
function salvarCacheCotacao(uf, dados) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      obterChaveCache(uf),
      JSON.stringify({
        salvoEm: Date.now(),
        dados,
      })
    );
  } catch {
    // Ignora falhas de quota ou modo privado do navegador
  }
}

/**
 * Busca recursivamente dentro de arrays ou objetos aninhados um registro
 * que contenha campos numéricos típicos de cotação do boi gordo.
 *
 * @param {*} candidato - Estrutura JSON retornada pela API (ou sub-ramo dela).
 * @param {string} ufNormalizada - Sigla da UF em maiúsculas.
 * @returns {Object|null} Objeto correspondente à cotação encontrada ou `null`.
 */
function localizarRegistroCotacao(candidato, ufNormalizada) {
  if (!candidato) return null;

  if (Array.isArray(candidato)) {
    const porUf = candidato.find(
      (item) =>
        item &&
        typeof item === 'object' &&
        String(item?.uf || item?.estado || item?.sigla || '').toUpperCase() ===
        ufNormalizada
    );
    return porUf || candidato[0] || null;
  }

  if (typeof candidato === 'object') {
    const temValorDireto =
      parseNumeroCotacao(
        candidato.valor ??
        candidato.preco ??
        candidato.cotacao ??
        candidato.boi_gordo ??
        candidato.boiGordo ??
        candidato.arroba ??
        candidato.valor_arroba
      ) !== null;

    if (temValorDireto) return candidato;

    for (const chave of ['data', 'cotacao', 'cotacoes', 'resultado', 'itens', 'items']) {
      if (candidato[chave]) {
        const encontrado = localizarRegistroCotacao(candidato[chave], ufNormalizada);
        if (encontrado) return encontrado;
      }
    }
  }

  return null;
}

/**
 * Padroniza diferentes formatos de payload da API para um único contrato
 * consumido pelo componente de Dashboard.
 *
 * @param {*} payload - Resposta bruta decodificada da API.
 * @param {string} uf - Sigla da UF solicitada.
 * @returns {Object|null} Objeto normalizado da cotação ou `null` se inválido.
 */
function normalizarRespostaCotacao(payload, uf) {
  const ufNormalizada = String(uf || 'BA').toUpperCase();
  const base = localizarRegistroCotacao(payload, ufNormalizada);

  if (!base || typeof base !== 'object') return null;

  const valorArroba = parseNumeroCotacao(
    base.valor ??
    base.preco ??
    base.cotacao ??
    base.boi_gordo ??
    base.boiGordo ??
    base.arroba ??
    base.valor_arroba
  );

  if (valorArroba === null || valorArroba <= 0) return null;

  const variacaoPct = parseNumeroCotacao(
    base.variacao ?? base.variacao_percentual ?? base.percentual ?? base.delta
  );

  const praca = String(
    base.praca || base.praça || base.regiao || base.fonte || `Praça ${ufNormalizada}`
  ).trim();

  const atualizadoEm = String(
    base.atualizado_em ||
    base.atualizadoEm ||
    base.data ||
    base.data_referencia ||
    base.updated_at ||
    ''
  ).trim();

  return {
    uf: ufNormalizada,
    praca,
    valorArroba,
    variacaoPct,
    atualizadoEm,
    tipoFonte: 'api',
  };
}

/**
 * Salva a configuração do gadget experimental de cotação do boi gordo
 * no documento da empresa (`empresas/{empresaId}`).
 *
 * @async
 * @param {string} empresaId - Identificador único da empresa no Firestore.
 * @param {{ ativo: boolean, uf: string }} configBoi - Estado de ativação e UF selecionada.
 * @returns {Promise<{sucesso: boolean, erro?: string}>} Resultado da operação de atualização.
 */
export async function salvarConfiguracaoCotacaoBoi(empresaId, configBoi) {
  const tenantId = resolverEmpresaId(empresaId);
  if (!tenantId) {
    return { sucesso: false, erro: 'Empresa não identificada.' };
  }

  const ufLimpa = String(configBoi?.uf || 'BA').toUpperCase();
  const ativoBool = Boolean(configBoi?.ativo);

  try {
    const empresaRef = doc(db, COLECAO_EMPRESAS, tenantId);
    await updateDoc(empresaRef, {
      'gadgetsConfig.cotacaoBoi': {
        ativo: ativoBool,
        uf: ufLimpa,
      },
    });
    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao salvar configuração do gadget de cotação do boi:', error);
    return {
      sucesso: false,
      erro: error?.message || 'Não foi possível salvar a preferência da empresa.',
    };
  }
}

/**
 * Consulta a cotação do boi gordo para a UF informada.
 * Fluxo de resolução:
 * 1. Retorna cache válido se `forcarAtualizacao` for `false`.
 * 2. Consulta a API externa com timeout e normaliza o resultado.
 * 3. Em caso de falha, tenta cache (mesmo expirado) ou valor de referência da UF.
 *
 * @async
 * @param {string} [uf='BA'] - Sigla da UF ou praça.
 * @param {{ forcarAtualizacao?: boolean, usarFallbackReferencia?: boolean }} [opcoes={}] - Parâmetros de busca e contingência.
 * @returns {Promise<{
 *   sucesso: boolean,
 *   dados: Object|null,
 *   origem: 'api'|'cache'|'referencia'|'indisponivel',
 *   aviso?: string
 * }>} Resposta padronizada para exibição no gadget.
 */
export async function buscarCotacaoBoiGordo(
  uf = 'BA',
  { forcarAtualizacao = false, usarFallbackReferencia = true } = {}
) {
  const ufLimpa = String(uf || 'BA').toUpperCase();

  if (!forcarAtualizacao) {
    const emCache = lerCacheCotacao(ufLimpa, { aceitarExpirado: false });
    if (emCache?.dados) {
      return {
        sucesso: true,
        dados: { ...emCache.dados, tipoFonte: 'cache' },
        origem: 'cache',
      };
    }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_REQUISICAO_MS);

  try {
    const url = `${ENDPOINT_COTACAO_BOI}?uf=${encodeURIComponent(ufLimpa)}`;
    const resposta = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!resposta.ok) {
      throw new Error(`HTTP ${resposta.status}`);
    }

    const json = await resposta.json();
    const normalizada = normalizarRespostaCotacao(json, ufLimpa);

    if (!normalizada) {
      throw new Error('Formato de cotação não reconhecido');
    }

    salvarCacheCotacao(ufLimpa, normalizada);

    return {
      sucesso: true,
      dados: normalizada,
      origem: 'api',
    };
  } catch (error) {
    const fallbackCache = lerCacheCotacao(ufLimpa, { aceitarExpirado: true });
    if (fallbackCache?.dados) {
      return {
        sucesso: true,
        dados: { ...fallbackCache.dados, tipoFonte: 'cache' },
        origem: 'cache',
        aviso: 'Exibindo última cotação em cache (API externa indisponível).',
      };
    }

    const motivo =
      error?.name === 'AbortError'
        ? 'Tempo limite excedido na API externa'
        : error?.message || 'Bloqueio de rede/CORS na API externa';

    console.warn(`[Cotação Boi - ${ufLimpa}] ${motivo}`);

    if (usarFallbackReferencia) {
      const refBase = REFERENCIA_FALLBACK_POR_UF[ufLimpa] || {
        praca: `Referência Regional • ${ufLimpa}`,
        valorArroba: 295.0,
      };

      return {
        sucesso: true,
        dados: {
          uf: ufLimpa,
          praca: refBase.praca,
          valorArroba: refBase.valorArroba,
          variacaoPct: null,
          atualizadoEm: 'Valor de referência',
          tipoFonte: 'referencia',
        },
        origem: 'referencia',
        aviso: `API externa sem resposta direta (${motivo}).`,
      };
    }

    return {
      sucesso: false,
      dados: null,
      origem: 'indisponivel',
      aviso: `Cotação indisponível no momento (${motivo}).`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}