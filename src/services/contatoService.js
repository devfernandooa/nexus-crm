/**
 * @fileoverview Serviço de gerenciamento de Contatos (Leads e Clientes) no Firestore.
 *
 * Responsabilidades:
 * - Escutar contatos da empresa em tempo real e normalizar telefones/documentos.
 * - Criar, atualizar, excluir e assumir o atendimento de contatos/leads com isolamento multi-tenant.
 * - Registrar eventos auditáveis na coleção `audit_logs` via `registrarAuditoria`.
 *
 * @module services/contatoService
 */

import { db } from '@/firebase-config';
import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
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

const COLECAO_CONTATOS = 'contatos';

/**
 * Remove caracteres não numéricos de um valor.
 *
 * @param {string} [valor=''] - Texto bruto.
 * @returns {string} Apenas dígitos.
 */
function somenteDigitos(valor = '') {
  return String(valor || '').replace(/\D/g, '');
}

/**
 * Normaliza telefone removendo o DDI `55` quando o número possui 12 ou 13 dígitos.
 *
 * @param {string} [telefone=''] - Telefone bruto ou formatado.
 * @returns {string} Telefone normalizado apenas com dígitos.
 */
export function normalizarTelefoneSemDDI(telefone = '') {
  let limpo = somenteDigitos(telefone);
  if ((limpo.length === 12 || limpo.length === 13) && limpo.startsWith('55')) {
    limpo = limpo.slice(2);
  }
  return limpo;
}

/**
 * Escuta em tempo real os contatos pertencentes a uma empresa.
 *
 * @param {string} empresaId - ID da empresa no Firestore.
 * @param {(lista: Array<Object>) => void} callback - Recebe a lista atualizada de contatos.
 * @returns {() => void} Função `unsubscribe` do listener Firestore.
 */
export function escutarContatos(empresaId, callback) {
  const idLimpo = String(empresaId || '').trim();
  if (!idLimpo || typeof callback !== 'function') {
    return () => { };
  }

  const q = query(
    collection(db, COLECAO_CONTATOS),
    where('empresaId', '==', idLimpo)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const lista = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      }));
      callback(lista);
    },
    (erro) => {
      console.error('❌ Erro no listener de contatos:', erro);
      callback([]);
    }
  );
}

/**
 * Cria um novo contato na empresa e registra o evento de criação na auditoria.
 *
 * @async
 * @param {Object} dados - Dados do contato vindos do formulário ou importação.
 * @param {string} empresaId - ID da empresa proprietária do contato.
 * @param {Object|null} [usuario=null] - Usuário autenticado que executou a ação.
 * @returns {Promise<{sucesso: boolean, id?: string, erro?: string}>}
 */
export async function adicionarContato(dados, empresaId, usuario = null) {
  try {
    const tenantId = usuario
      ? exigirContextoTenant(empresaId, usuario)
      : resolverEmpresaId(empresaId);

    if (!tenantId) {
      return { sucesso: false, erro: 'Empresa não identificada.' };
    }

    const telefoneLimpo = normalizarTelefoneSemDDI(dados?.telefone || '');
    const statusInicial = dados?.status || 'Novo';
    const tipoInicial =
      dados?.tipo ||
      (String(statusInicial).trim().toLowerCase() === 'cliente' ? 'cliente' : 'lead');

    const payload = {
      ...dados,
      empresaId: tenantId,
      nome: String(dados?.nome || '').trim(),
      telefone: telefoneLimpo,
      tipo: tipoInicial,
      status: statusInicial,
      criadoEm: serverTimestamp(),
      atualizadoEm: serverTimestamp(),
    };

    const docRef = await addDoc(collection(db, COLECAO_CONTATOS), payload);

    await registrarAuditoria({
      empresaId: tenantId,
      modulo: 'contatos',
      acao: 'criar',
      entidadeId: docRef.id,
      entidadeNome: payload.nome || docRef.id,
      resumo: `Criou contato "${payload.nome || 'Sem nome'}" (${tipoInicial === 'cliente' ? 'Cliente' : 'Lead'
        })`,
      usuario,
      depois: { id: docRef.id, ...payload },
    });

    return { sucesso: true, id: docRef.id };
  } catch (erro) {
    console.error('❌ Erro ao adicionar contato:', erro);
    return { sucesso: false, erro: erro?.message || 'Erro ao adicionar contato.' };
  }
}

/**
 * Atualiza um contato existente preservando o `empresaId` original e registrando diff na auditoria.
 *
 * @async
 * @param {string} contatoId - ID do documento em `contatos`.
 * @param {Object} dadosAtualizados - Novos valores do contato.
 * @param {Object|null} [usuario=null] - Usuário autenticado que executou a edição.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function atualizarContato(contatoId, dadosAtualizados, usuario = null) {
  try {
    if (!contatoId) {
      return { sucesso: false, erro: 'ID do contato não informado.' };
    }

    const docRef = doc(db, COLECAO_CONTATOS, contatoId);
    const snapAntes = await getDoc(docRef);
    if (!snapAntes.exists()) {
      return { sucesso: false, erro: 'Contato não encontrado.' };
    }

    const dadosAntes = { id: snapAntes.id, ...snapAntes.data() };
    const tenantId = resolverEmpresaId(dadosAntes.empresaId, usuario);

    if (usuario && tenantId) {
      exigirContextoTenant(tenantId, usuario);
      verificarPertencimentoTenant(dadosAntes, tenantId);
    }

    // Impede mutação de campos imutáveis de tenant, identificador ou data de criação.
    const camposEditaveis = { ...(dadosAtualizados || {}) };
    delete camposEditaveis.empresaId;
    delete camposEditaveis.criadoEm;
    delete camposEditaveis.id;

    const payload = {
      ...camposEditaveis,
      ...(camposEditaveis?.telefone !== undefined
        ? { telefone: normalizarTelefoneSemDDI(camposEditaveis.telefone) }
        : {}),
      atualizadoEm: serverTimestamp(),
    };

    await updateDoc(docRef, payload);

    const nomeContato = payload?.nome || dadosAntes?.nome || contatoId;

    if (tenantId) {
      await registrarAuditoria({
        empresaId: tenantId,
        modulo: 'contatos',
        acao: 'atualizar',
        entidadeId: contatoId,
        entidadeNome: nomeContato,
        resumo: `Atualizou contato "${nomeContato}"`,
        usuario,
        antes: dadosAntes,
        depois: { ...dadosAntes, ...payload },
      });
    }

    return { sucesso: true };
  } catch (erro) {
    console.error('❌ Erro ao atualizar contato:', erro);
    return { sucesso: false, erro: erro?.message || 'Erro ao atualizar contato.' };
  }
}

/**
 * Exclui um contato do Firestore preservando seus dados no log de auditoria.
 *
 * @async
 * @param {string} contatoId - ID do documento em `contatos`.
 * @param {Object|null} [usuario=null] - Usuário autenticado que executou a exclusão.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function deletarContato(contatoId, usuario = null) {
  try {
    if (!contatoId) {
      return { sucesso: false, erro: 'ID do contato não informado.' };
    }

    const docRef = doc(db, COLECAO_CONTATOS, contatoId);
    const snapAntes = await getDoc(docRef);
    if (!snapAntes.exists()) {
      return { sucesso: false, erro: 'Contato não encontrado.' };
    }

    const dadosAntes = { id: snapAntes.id, ...snapAntes.data() };
    const tenantId = resolverEmpresaId(dadosAntes.empresaId, usuario);

    if (usuario && tenantId) {
      exigirContextoTenant(tenantId, usuario);
      verificarPertencimentoTenant(dadosAntes, tenantId);
    }

    await deleteDoc(docRef);

    const nomeContato = dadosAntes?.nome || contatoId;

    if (tenantId) {
      await registrarAuditoria({
        empresaId: tenantId,
        modulo: 'contatos',
        acao: 'excluir',
        entidadeId: contatoId,
        entidadeNome: nomeContato,
        resumo: `Excluiu contato "${nomeContato}"`,
        usuario,
        antes: dadosAntes,
      });
    }

    return { sucesso: true };
  } catch (erro) {
    console.error('❌ Erro ao excluir contato:', erro);
    return { sucesso: false, erro: erro?.message || 'Erro ao excluir contato.' };
  }
}

/**
 * Assume o atendimento de um lead atribuindo o responsável atual e registrando na auditoria.
 *
 * @async
 * @param {Object} contato - Documento do contato/lead a ser assumido.
 * @param {Object|null} usuario - Dados do usuário que assume o atendimento.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function assumirAtendimentoContato(contato, usuario) {
  try {
    if (!contato?.id || !usuario?.uid) {
      return { sucesso: false, erro: 'Dados do contato ou usuário inválidos.' };
    }

    const tenantId = exigirContextoTenant(contato.empresaId, usuario);
    verificarPertencimentoTenant(contato, tenantId);

    const docRef = doc(db, COLECAO_CONTATOS, contato.id);
    const nomeResponsavel =
      usuario?.nome || usuario?.displayName || usuario?.email || 'Usuário';

    const atualizacao = {
      status: 'Em Atendimento',
      vendedorResponsavelId: usuario.uid,
      vendedorResponsavelNome: nomeResponsavel,
      assumidoEm: serverTimestamp(),
      atualizadoEm: serverTimestamp(),
    };

    await updateDoc(docRef, atualizacao);

    await registrarAuditoria({
      empresaId: tenantId,
      modulo: 'contatos',
      acao: 'assumir',
      entidadeId: contato.id,
      entidadeNome: contato.nome || contato.id,
      resumo: `${nomeResponsavel} assumiu o atendimento de "${contato.nome || 'Lead'}"`,
      usuario,
      antes: contato,
      depois: { ...contato, ...atualizacao },
    });

    return { sucesso: true };
  } catch (erro) {
    console.error('❌ Erro ao assumir atendimento do contato:', erro);
    return {
      sucesso: false,
      erro: erro?.message || 'Erro ao assumir atendimento.',
    };
  }
}