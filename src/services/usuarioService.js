/**
 * @fileoverview Serviço de leitura, atualização e remoção de perfis de usuário (`usuarios`)
 * no Nexus CRM via Firestore.
 *
 * @module services/usuarioService
 */

import { db } from '../firebase-config';
import { doc, getDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

const COLECAO_USUARIOS = 'usuarios';
const CAMPOS_SENSIVEIS_BLOQUEADOS = new Set([
  'id',
  'uid',
  'empresaId',
  'role',
  'superAdmin',
  'ativo',
  'dataCriacao',
]);

/**
 * Busca os dados do perfil de um usuário pelo `uid` na coleção `usuarios`.
 *
 * @async
 * @param {string} uid - Identificador do usuário no Firebase Auth / Firestore.
 * @returns {Promise<Object|null>} Dados do documento do usuário ou `null` se não encontrado/erro.
 */
export async function buscarDadosUsuario(uid) {
  try {
    if (!uid) return null;

    // O nome da coleção TEM que ser 'usuarios' (com 's' no final)
    const usuarioRef = doc(db, COLECAO_USUARIOS, uid);
    const docSnap = await getDoc(usuarioRef);

    if (docSnap.exists()) {
      return { id: docSnap.id, ...docSnap.data() };
    }

    console.error(`Documento não encontrado para o uid: ${uid}`);
    return null;
  } catch (error) {
    console.error('Erro ao buscar dados do usuário:', error);
    return null;
  }
}

/**
 * Atualiza campos permitidos do perfil do usuário sem permitir auto-alteração de
 * `empresaId`, `role`, `superAdmin` ou `ativo`.
 *
 * @async
 * @param {string} uid - Identificador do usuário.
 * @param {Object} dados - Campos a serem atualizados no documento do usuário.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function atualizarPerfilUsuario(uid, dados) {
  try {
    if (!uid) {
      return { sucesso: false, erro: 'Usuário não identificado.' };
    }

    const payloadSeguro = {};
    Object.entries(dados || {}).forEach(([chave, valor]) => {
      if (!CAMPOS_SENSIVEIS_BLOQUEADOS.has(chave) && valor !== undefined) {
        payloadSeguro[chave] = valor;
      }
    });

    if (Object.keys(payloadSeguro).length === 0) {
      return { sucesso: false, erro: 'Nenhum campo permitido informado para atualização.' };
    }

    payloadSeguro.atualizadoEm = serverTimestamp();

    const userRef = doc(db, COLECAO_USUARIOS, uid);
    await updateDoc(userRef, payloadSeguro);
    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao atualizar perfil:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Remove o documento de perfil de um usuário na coleção `usuarios`.
 *
 * @async
 * @param {string} uid - Identificador do usuário.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function deletarPerfilUsuario(uid) {
  try {
    if (!uid) {
      return { sucesso: false, erro: 'Usuário não identificado.' };
    }

    const userRef = doc(db, COLECAO_USUARIOS, uid);
    await deleteDoc(userRef);
    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao deletar perfil no Firestore:', error);
    return { sucesso: false, erro: error.message };
  }
}