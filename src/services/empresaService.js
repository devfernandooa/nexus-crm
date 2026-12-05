/**
 * @fileoverview Serviço de gerenciamento de Empresas, Cadastro Inicial e Funil no Firestore.
 *
 * Responsabilidades:
 * - Formatar documentos e telefones brasileiros (`CNPJ` e telefone BR).
 * - Consultar, atualizar, concluir cadastro e gerenciar etapas do funil da empresa (`empresas`)
 *   com validação estrita de contexto multi-tenant e registro em `audit_logs`.
 *
 * @module services/empresaService
 */

import { db } from '@/firebase-config';
import {
  doc,
  updateDoc,
  deleteDoc,
  getDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { registrarAuditoria } from '@/services/auditoriaService';
import {
  exigirContextoTenant,
  resolverEmpresaId,
} from '@/services/serviceContext';

const COLECAO_EMPRESAS = 'empresas';

/**
 * Formata uma sequência numérica no padrão de CNPJ (`00.000.000/0000-00`).
 *
 * @param {string|number} valor - CNPJ bruto ou parcialmente digitado.
 * @returns {string} CNPJ formatado progressivamente.
 */
export function formatarCNPJ(valor) {
  const digitos = String(valor || '').replace(/\D/g, '').slice(0, 14);
  if (digitos.length <= 2) return digitos;
  if (digitos.length <= 5) return `${digitos.slice(0, 2)}.${digitos.slice(2)}`;
  if (digitos.length <= 8) {
    return `${digitos.slice(0, 2)}.${digitos.slice(2, 5)}.${digitos.slice(5)}`;
  }
  if (digitos.length <= 12) {
    return `${digitos.slice(0, 2)}.${digitos.slice(2, 5)}.${digitos.slice(5, 8)}/${digitos.slice(8)}`;
  }
  return `${digitos.slice(0, 2)}.${digitos.slice(2, 5)}.${digitos.slice(5, 8)}/${digitos.slice(8, 12)}-${digitos.slice(12)}`;
}

/**
 * Formata telefone brasileiro com DDD (`(00)0000-0000` ou `(00)00000-0000`).
 *
 * @param {string|number} valor - Telefone bruto ou parcialmente digitado.
 * @returns {string} Telefone formatado progressivamente.
 */
export function formatarTelefoneBR(valor) {
  const digitos = String(valor || '').replace(/\D/g, '').slice(0, 11);
  if (digitos.length <= 2) return digitos;
  if (digitos.length <= 6) return `(${digitos.slice(0, 2)})${digitos.slice(2)}`;
  if (digitos.length <= 10) {
    return `(${digitos.slice(0, 2)})${digitos.slice(2, 6)}-${digitos.slice(6)}`;
  }
  return `(${digitos.slice(0, 2)})${digitos.slice(2, 7)}-${digitos.slice(7)}`;
}

/**
 * Atualiza dados cadastrais ou configurações da empresa preservando campos críticos.
 *
 * @async
 * @param {string} empresaId - ID do documento em `empresas`.
 * @param {Object} dadosAtualizados - Campos a atualizar.
 * @param {Object|null} [usuario=null] - Usuário autenticado que executou a alteração.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function atualizarEmpresa(empresaId, dadosAtualizados, usuario = null) {
  try {
    const tenantId = usuario
      ? exigirContextoTenant(empresaId, usuario)
      : resolverEmpresaId(empresaId);

    if (!tenantId) {
      return { sucesso: false, erro: 'Empresa não identificada.' };
    }

    const empresaRef = doc(db, COLECAO_EMPRESAS, tenantId);
    const snapAntes = await getDoc(empresaRef);
    const dadosAntes = snapAntes.exists() ? { id: snapAntes.id, ...snapAntes.data() } : null;

    // Impede mutação de identificadores imutáveis e data de criação.
    const camposEditaveis = { ...(dadosAtualizados || {}) };
    delete camposEditaveis.id;
    delete camposEditaveis.empresaId;
    delete camposEditaveis.criadoEm;

    const payload = {
      ...camposEditaveis,
      atualizadoEm: serverTimestamp(),
    };

    await updateDoc(empresaRef, payload);

    await registrarAuditoria({
      empresaId: tenantId,
      modulo: 'configuracoes',
      acao: 'atualizar',
      entidadeId: tenantId,
      entidadeNome: dadosAntes?.nome || camposEditaveis?.nome || tenantId,
      resumo: `Atualizou dados da empresa "${dadosAntes?.nome || camposEditaveis?.nome || tenantId}".`,
      usuario,
      antes: dadosAntes,
      depois: { ...(dadosAntes || {}), ...payload, id: tenantId },
    });

    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao atualizar empresa:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Marca o cadastro progressivo da empresa como concluído e ativa o status inicial da assinatura.
 *
 * @async
 * @param {string} empresaId - ID do documento em `empresas`.
 * @param {Object} payload - Dados consolidados das etapas de cadastro.
 * @param {Object|null} [usuario=null] - Usuário autenticado que concluiu o cadastro.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function concluirCadastroEmpresa(empresaId, payload, usuario = null) {
  try {
    const tenantId = usuario
      ? exigirContextoTenant(empresaId, usuario)
      : resolverEmpresaId(empresaId);

    if (!tenantId) {
      return { sucesso: false, erro: 'Empresa não identificada.' };
    }

    const empresaRef = doc(db, COLECAO_EMPRESAS, tenantId);
    const snapAntes = await getDoc(empresaRef);
    const dadosAntes = snapAntes.exists() ? { id: snapAntes.id, ...snapAntes.data() } : null;

    // Impede mutação de identificadores imutáveis e data de criação.
    const camposCadastro = { ...(payload || {}) };
    delete camposCadastro.id;
    delete camposCadastro.empresaId;
    delete camposCadastro.criadoEm;

    const dadosConclusao = {
      ...camposCadastro,
      cadastroCompleto: true,
      statusAssinatura: 'ativo',
      cadastroConcluidoEm: serverTimestamp(),
      atualizadoEm: serverTimestamp(),
    };

    await updateDoc(empresaRef, dadosConclusao);

    await registrarAuditoria({
      empresaId: tenantId,
      modulo: 'configuracoes',
      acao: 'atualizar',
      entidadeId: tenantId,
      entidadeNome: dadosAntes?.nome || camposCadastro?.nome || tenantId,
      resumo: `Concluiu o cadastro da empresa "${dadosAntes?.nome || camposCadastro?.nome || tenantId}".`,
      usuario,
      antes: dadosAntes,
      depois: { ...(dadosAntes || {}), ...dadosConclusao, id: tenantId },
    });

    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao concluir cadastro da empresa:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Remove um documento de empresa no Firestore (restrito a contexto válido/superAdmin).
 *
 * @async
 * @param {string} empresaId - ID do documento em `empresas`.
 * @param {Object|null} [usuario=null] - Usuário autenticado solicitando a exclusão.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function deletarEmpresa(empresaId, usuario = null) {
  try {
    const tenantId = exigirContextoTenant(empresaId, usuario);
    if (!usuario?.superAdmin) {
      return {
        sucesso: false,
        erro: 'Acesso negado: apenas super administrador pode excluir uma empresa.',
      };
    }

    const empresaRef = doc(db, COLECAO_EMPRESAS, tenantId);
    const snapAntes = await getDoc(empresaRef);
    const dadosAntes = snapAntes.exists() ? { id: snapAntes.id, ...snapAntes.data() } : null;

    await deleteDoc(empresaRef);

    await registrarAuditoria({
      empresaId: tenantId,
      modulo: 'configuracoes',
      acao: 'excluir',
      entidadeId: tenantId,
      entidadeNome: dadosAntes?.nome || tenantId,
      resumo: `Excluiu o registro da empresa "${dadosAntes?.nome || tenantId}".`,
      usuario,
      antes: dadosAntes,
      depois: null,
    });

    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao deletar empresa:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Atualiza as etapas configuradas do funil de vendas da empresa.
 *
 * @async
 * @param {string} empresaId - ID do documento em `empresas`.
 * @param {Array<Object>} novasEtapas - Lista de etapas do funil.
 * @param {Object|null} [usuario=null] - Usuário autenticado que realizou o ajuste.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function atualizarFunilVendas(empresaId, novasEtapas, usuario = null) {
  try {
    const tenantId = usuario
      ? exigirContextoTenant(empresaId, usuario)
      : resolverEmpresaId(empresaId);

    if (!tenantId) {
      return { sucesso: false, erro: 'Empresa não identificada.' };
    }

    const ref = doc(db, COLECAO_EMPRESAS, tenantId);
    const snapAntes = await getDoc(ref);
    const dadosAntes = snapAntes.exists() ? { id: snapAntes.id, ...snapAntes.data() } : null;

    await updateDoc(ref, {
      etapasFunil: novasEtapas,
      atualizadoEm: serverTimestamp(),
    });

    await registrarAuditoria({
      empresaId: tenantId,
      modulo: 'configuracoes',
      acao: 'atualizar',
      entidadeId: tenantId,
      entidadeNome: dadosAntes?.nome || tenantId,
      resumo: 'Atualizou as etapas do funil de vendas da empresa.',
      usuario,
      antes: { etapasFunil: dadosAntes?.etapasFunil || [] },
      depois: { etapasFunil: novasEtapas },
    });

    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao atualizar funil:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Busca os dados e configurações atuais da empresa no Firestore.
 *
 * @async
 * @param {string} empresaId - ID do documento em `empresas`.
 * @returns {Promise<{sucesso: boolean, dados?: Object, erro?: string}>}
 */
export async function buscarConfiguracoesEmpresa(empresaId) {
  try {
    const tenantId = resolverEmpresaId(empresaId);
    if (!tenantId) {
      return { sucesso: false, erro: 'Empresa não identificada.' };
    }

    const ref = doc(db, COLECAO_EMPRESAS, tenantId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return { sucesso: true, dados: snap.data() };
    }
    return { sucesso: false, erro: 'Empresa não encontrada' };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}