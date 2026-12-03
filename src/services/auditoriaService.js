/**
 * @fileoverview Serviço de Auditoria e Rastreabilidade de Ações do Nexus Hub.
 *
 * Responsabilidades:
 * - Registrar eventos imutáveis na coleção `audit_logs` do Firestore para ações críticas
 *   (criação, edição, exclusão, assunção de atendimento, importação e exportação).
 * - Calcular automaticamente o diff (`antes` vs. `depois`) apenas dos campos modificados.
 * - Fornecer escuta em tempo real (`onSnapshot`) filtrada por empresa para exibição
 *   na página administrativa de Auditoria.
 *
 * @module services/auditoriaService
 */

import { db } from '@/firebase-config';
import {
  collection,
  addDoc,
  query,
  where,
  limit,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';

/**
 * Nome da coleção no Firestore onde os registros imutáveis de auditoria são gravados.
 * @type {string}
 */
const COLECAO_AUDITORIA = 'audit_logs';

/**
 * Campos técnicos voláteis ignorados ao calcular diferenças entre versões de um documento.
 * @type {Set<string>}
 */
const CAMPOS_IGNORADOS_DIFF = new Set([
  'atualizadoEm',
  'updatedAt',
  'criadoEm',
  'createdAt',
  'dataCriacao',
  'timestamp',
]);

/**
 * Normaliza valores para comparação segura no diff de auditoria (incluindo Timestamps e Dates).
 *
 * @param {unknown} valor - Valor original do campo.
 * @returns {unknown} Valor serializável para comparação e exibição.
 */
function normalizarValorAuditoria(valor) {
  if (valor === undefined || valor === null) return null;
  if (typeof valor?.toDate === 'function') {
    return valor.toDate().toISOString();
  }
  if (valor instanceof Date) {
    return valor.toISOString();
  }
  if (Array.isArray(valor)) {
    return valor.map((item) => normalizarValorAuditoria(item));
  }
  if (typeof valor === 'object') {
    const objLimpo = {};
    for (const [k, v] of Object.entries(valor)) {
      if (!CAMPOS_IGNORADOS_DIFF.has(k)) {
        objLimpo[k] = normalizarValorAuditoria(v);
      }
    }
    return objLimpo;
  }
  return valor;
}

/**
 * Extrai apenas os campos que sofreram alteração entre o estado anterior e o novo estado.
 *
 * @param {Object|null} [antes=null] - Snapshot anterior do documento.
 * @param {Object|null} [depois=null] - Snapshot atualizado do documento.
 * @returns {{
 *   antesFiltrado: Object|null,
 *   depoisFiltrado: Object|null,
 *   camposAlterados: string[]
 * }} Objeto contendo os valores modificados e a lista de chaves alteradas.
 */
export function extrairDiferencas(antes = null, depois = null) {
  if (!antes && !depois) {
    return { antesFiltrado: null, depoisFiltrado: null, camposAlterados: [] };
  }

  if (!antes && depois) {
    const depoisNorm = normalizarValorAuditoria(depois);
    return {
      antesFiltrado: null,
      depoisFiltrado: depoisNorm,
      camposAlterados: Object.keys(depoisNorm || {}),
    };
  }

  if (antes && !depois) {
    const antesNorm = normalizarValorAuditoria(antes);
    return {
      antesFiltrado: antesNorm,
      depoisFiltrado: null,
      camposAlterados: Object.keys(antesNorm || {}),
    };
  }

  const chaves = new Set([
    ...Object.keys(antes || {}),
    ...Object.keys(depois || {}),
  ]);

  const antesFiltrado = {};
  const depoisFiltrado = {};
  const camposAlterados = [];

  for (const chave of chaves) {
    if (CAMPOS_IGNORADOS_DIFF.has(chave)) continue;

    const valAntes = normalizarValorAuditoria(antes?.[chave]);
    const valDepois = normalizarValorAuditoria(depois?.[chave]);

    if (JSON.stringify(valAntes) !== JSON.stringify(valDepois)) {
      antesFiltrado[chave] = valAntes;
      depoisFiltrado[chave] = valDepois;
      camposAlterados.push(chave);
    }
  }

  return {
    antesFiltrado: camposAlterados.length > 0 ? antesFiltrado : null,
    depoisFiltrado: camposAlterados.length > 0 ? depoisFiltrado : null,
    camposAlterados,
  };
}

/**
 * Registra um evento imutável na trilha de auditoria da empresa.
 * Nunca lança exceção para não bloquear fluxos operacionais do CRM.
 *
 * @async
 * @param {Object} params
 * @param {string} params.empresaId - ID da empresa proprietária do registro.
 * @param {'contatos'|'negocios'|'produtos'|'tarefas'|'equipe'|'whatsapp'|string} params.modulo - Módulo onde ocorreu a ação.
 * @param {'criar'|'atualizar'|'excluir'|'assumir'|'exportar_pdf'|'importar'|string} params.acao - Tipo de operação realizada.
 * @param {string} [params.entidadeId=''] - ID do documento afetado.
 * @param {string} [params.entidadeNome=''] - Nome ou título legível do item afetado.
 * @param {string} [params.resumo=''] - Descrição curta legível da ação executada.
 * @param {Object|null} [params.usuario=null] - Dados do usuário autenticado (`dadosUsuario` / `user`).
 * @param {Object|null} [params.antes=null] - Estado anterior do registro (para updates/exclusões).
 * @param {Object|null} [params.depois=null] - Estado posterior do registro (para criações/updates).
 * @param {Object} [params.metadados={}] - Informações extras opcionais (ex.: origem, IP, canal).
 * @returns {Promise<{sucesso: boolean, id?: string, erro?: string}>}
 */
export async function registrarAuditoria({
  empresaId,
  modulo,
  acao,
  entidadeId = '',
  entidadeNome = '',
  resumo = '',
  usuario = null,
  antes = null,
  depois = null,
  metadados = {},
}) {
  try {
    if (!empresaId || !modulo || !acao) {
      return { sucesso: false, erro: 'Parâmetros obrigatórios de auditoria ausentes.' };
    }

    const { antesFiltrado, depoisFiltrado, camposAlterados } = extrairDiferencas(
      antes,
      depois
    );

    // Evita gravar logs vazios em atualizações onde nenhum campo relevante mudou
    if (acao === 'atualizar' && antes && depois && camposAlterados.length === 0) {
      return { sucesso: true };
    }

    const autorUid = usuario?.uid || usuario?.id || 'sistema';
    const autorNome =
      usuario?.nome ||
      usuario?.displayName ||
      (autorUid === 'sistema' ? 'Sistema / Automação' : 'Usuário');
    const autorEmail = usuario?.email || '';
    const autorPerfil = usuario?.role || usuario?.cargo || usuario?.perfil || '';

    const docRef = await addDoc(collection(db, COLECAO_AUDITORIA), {
      empresaId,
      modulo: String(modulo).trim().toLowerCase(),
      acao: String(acao).trim().toLowerCase(),
      entidadeId: String(entidadeId || ''),
      entidadeNome: String(entidadeNome || '').trim(),
      resumo:
        String(resumo || '').trim() ||
        `${autorNome} executou ${acao} em ${modulo}${entidadeNome ? ` (${entidadeNome})` : ''}`,
      autorUid,
      autorNome,
      autorEmail,
      autorPerfil,
      antes: antesFiltrado,
      depois: depoisFiltrado,
      camposAlterados,
      metadados: normalizarValorAuditoria(metadados) || {},
      criadoEm: serverTimestamp(),
    });

    return { sucesso: true, id: docRef.id };
  } catch (error) {
    console.warn('⚠️ Falha ao registrar log de auditoria:', error?.message || error);
    return { sucesso: false, erro: error?.message || 'Erro ao registrar auditoria.' };
  }
}

/**
 * Escuta em tempo real os registros de auditoria da empresa ordenados do mais recente para o mais antigo.
 * Ordena no cliente após filtrar por `empresaId` para evitar bloqueio por índice composto no Firestore.
 *
 * @param {string} empresaId - ID da empresa no Firestore.
 * @param {Object} [opcoes={}] - Configurações opcionais da consulta.
 * @param {number} [opcoes.limite=250] - Quantidade máxima de documentos retornados.
 * @param {(logs: Array<Object>) => void} callback - Função chamada com a lista atualizada de logs.
 * @param {(erro: Error) => void} [onError] - Callback opcional para tratar falhas do listener.
 * @returns {() => void} Função para encerrar a assinatura em tempo real.
 */
export function escutarAuditoria(empresaId, opcoes = {}, callback, onError) {
  if (!empresaId || typeof callback !== 'function') {
    return () => {};
  }

  const limiteRegistros = Math.max(10, Math.min(Number(opcoes.limite) || 250, 1000));

  const q = query(
    collection(db, COLECAO_AUDITORIA),
    where('empresaId', '==', empresaId),
    limit(limiteRegistros)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const lista = snapshot.docs
        .map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data(),
        }))
        .sort((a, b) => {
          const msA = typeof a.criadoEm?.toMillis === 'function' ? a.criadoEm.toMillis() : 0;
          const msB = typeof b.criadoEm?.toMillis === 'function' ? b.criadoEm.toMillis() : 0;
          return msB - msA;
        });

      callback(lista);
    },
    (error) => {
      console.error('❌ Erro ao escutar trilha de auditoria:', error);
      if (typeof onError === 'function') {
        onError(error);
      }
    }
  );
}