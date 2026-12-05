/**
 * @fileoverview Serviço de gerenciamento do catálogo de Produtos e Serviços do Nexus CRM.
 *
 * Responsabilidades:
 * - Criar, atualizar, excluir e escutar em tempo real os itens da coleção `produtos` no Firestore
 *   com isolamento multi-tenant (`empresaId`).
 * - Registrar eventos imutáveis na trilha de auditoria (`modulo: 'produtos'`) com captura
 *   de estado anterior e posterior (`antes` / `depois`).
 *
 * @module services/produtoService
 */

import { db } from '@/firebase-config';
import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  getDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import { registrarAuditoria } from '@/services/auditoriaService';
import {
  exigirContextoTenant,
  resolverEmpresaId,
  verificarPertencimentoTenant,
} from '@/services/serviceContext';

const COLECAO_PRODUTOS = 'produtos';

/**
 * Adiciona um novo produto ou serviço ao catálogo da empresa e registra o evento na auditoria.
 *
 * @async
 * @param {Object} dados - Dados do item (`nome`, `preco`, `tipo`, `descricao`).
 * @param {string} empresaId - ID da empresa proprietária do catálogo.
 * @param {Object|null} [usuario=null] - Dados do usuário autenticado para auditoria.
 * @returns {Promise<{sucesso: boolean, id?: string, erro?: string}>}
 */
export async function adicionarProduto(dados, empresaId, usuario = null) {
  try {
    const tenantId = usuario
      ? exigirContextoTenant(empresaId, usuario)
      : resolverEmpresaId(empresaId);

    if (!tenantId) {
      return { sucesso: false, erro: 'Empresa não identificada.' };
    }

    // Impede que identificadores externos sobrescrevam o documento criado no Firestore.
    const camposItem = { ...(dados || {}) };
    delete camposItem.empresaId;
    delete camposItem.id;

    const ref = collection(db, COLECAO_PRODUTOS);
    const payload = {
      ...camposItem,
      empresaId: tenantId,
      dataCriacao: serverTimestamp(),
    };

    const docRef = await addDoc(ref, payload);
    const nomeItem = String(camposItem?.nome || 'Item').trim();

    await registrarAuditoria({
      empresaId: tenantId,
      modulo: 'produtos',
      acao: 'criar',
      entidadeId: docRef.id,
      entidadeNome: nomeItem,
      resumo: `Cadastrou ${String(camposItem?.tipo || 'item').toLowerCase()} "${nomeItem}" no catálogo.`,
      usuario,
      antes: null,
      depois: { id: docRef.id, ...camposItem, empresaId: tenantId },
    });

    return { sucesso: true, id: docRef.id };
  } catch (error) {
    console.error('Erro ao criar produto:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Atualiza um produto ou serviço existente e registra as alterações na auditoria.
 *
 * @async
 * @param {string} id - ID do documento em `produtos`.
 * @param {Object} dados - Campos atualizados do item.
 * @param {Object|null} [usuario=null] - Dados do usuário autenticado para auditoria.
 * @param {Object|null} [snapshotAnterior=null] - Snapshot opcional do item antes da edição.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function atualizarProduto(id, dados, usuario = null, snapshotAnterior = null) {
  try {
    if (!id) {
      return { sucesso: false, erro: 'ID do item não informado.' };
    }

    const ref = doc(db, COLECAO_PRODUTOS, id);
    let antes = snapshotAnterior;

    if (!antes) {
      const snapAtual = await getDoc(ref);
      if (snapAtual.exists()) {
        antes = { id: snapAtual.id, ...snapAtual.data() };
      }
    }

    const tenantId = resolverEmpresaId(antes?.empresaId || dados?.empresaId, usuario);
    if (usuario && tenantId) {
      exigirContextoTenant(tenantId, usuario);
      if (antes) verificarPertencimentoTenant(antes, tenantId);
    }

    // Impede mutação de identificadores imutáveis e data de criação.
    const camposEditaveis = { ...(dados || {}) };
    delete camposEditaveis.empresaId;
    delete camposEditaveis.id;
    delete camposEditaveis.dataCriacao;

    const payloadAtualizacao = {
      ...camposEditaveis,
      atualizadoEm: serverTimestamp(),
    };

    await updateDoc(ref, payloadAtualizacao);

    const nomeItem = String(camposEditaveis?.nome || antes?.nome || 'Item').trim();
    const depois = { ...(antes || {}), ...camposEditaveis, id };

    if (tenantId) {
      await registrarAuditoria({
        empresaId: tenantId,
        modulo: 'produtos',
        acao: 'atualizar',
        entidadeId: id,
        entidadeNome: nomeItem,
        resumo: `Atualizou o item "${nomeItem}" no catálogo.`,
        usuario,
        antes,
        depois,
      });
    }

    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao atualizar produto:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Exclui um produto ou serviço do catálogo e registra a remoção na auditoria.
 *
 * @async
 * @param {string} id - ID do documento em `produtos`.
 * @param {Object|null} [usuario=null] - Dados do usuário autenticado para auditoria.
 * @param {Object|null} [snapshotAnterior=null] - Snapshot opcional do item antes da exclusão.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function deletarProduto(id, usuario = null, snapshotAnterior = null) {
  try {
    if (!id) {
      return { sucesso: false, erro: 'ID do item não informado.' };
    }

    const ref = doc(db, COLECAO_PRODUTOS, id);
    let antes = snapshotAnterior;

    if (!antes) {
      const snapAtual = await getDoc(ref);
      if (snapAtual.exists()) {
        antes = { id: snapAtual.id, ...snapAtual.data() };
      }
    }

    const tenantId = resolverEmpresaId(antes?.empresaId, usuario);
    if (usuario && tenantId) {
      exigirContextoTenant(tenantId, usuario);
      if (antes) verificarPertencimentoTenant(antes, tenantId);
    }

    await deleteDoc(ref);

    const nomeItem = String(antes?.nome || id).trim();

    if (tenantId) {
      await registrarAuditoria({
        empresaId: tenantId,
        modulo: 'produtos',
        acao: 'excluir',
        entidadeId: id,
        entidadeNome: nomeItem,
        resumo: `Excluiu o item "${nomeItem}" do catálogo.`,
        usuario,
        antes,
        depois: null,
      });
    }

    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao excluir produto:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Escuta em tempo real os produtos e serviços de uma empresa ordenados alfabeticamente por nome.
 *
 * @param {string} empresaId - ID da empresa no Firestore.
 * @param {(lista: Array<Object>) => void} callback - Função chamada com os itens atualizados.
 * @returns {() => void} Função para encerrar o listener do Firestore.
 */
export function escutarProdutos(empresaId, callback) {
  const tenantId = resolverEmpresaId(empresaId);
  if (!tenantId || typeof callback !== 'function') return () => { };

  const ref = collection(db, COLECAO_PRODUTOS);
  const q = query(ref, where('empresaId', '==', tenantId));

  const unsubscribe = onSnapshot(
    q,
    (snapshot) => {
      const lista = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      }));
      lista.sort((a, b) =>
        String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR')
      );
      callback(lista);
    },
    (error) => {
      console.error('Erro no listener de produtos:', error);
      callback([]);
    }
  );

  return unsubscribe;
}