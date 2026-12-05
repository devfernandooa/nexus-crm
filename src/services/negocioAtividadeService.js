/**
 * @fileoverview Serviço de histórico e atividades de negócios (`negocios/{negocioId}/atividades`)
 * no Nexus CRM.
 *
 * Responsabilidades:
 * - Adicionar notas e registros de interação vinculados a um negócio e tenant.
 * - Excluir atividades de um negócio.
 * - Escutar em tempo real as atividades ordenadas por data de criação decrescente.
 *
 * @module services/negocioAtividadeService
 */

import { db } from '@/firebase-config';
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import { resolverEmpresaId } from '@/services/serviceContext';

/**
 * Adiciona uma nova atividade ao histórico de um negócio no Firestore.
 *
 * @async
 * @param {string} negocioId - ID do negócio pai.
 * @param {Object} dados - Dados da atividade (`tipo`, `descricao`).
 * @param {string} empresaId - ID da empresa (tenant) proprietária do registro.
 * @param {Object|null} [usuario=null] - Usuário autenticado autor da atividade.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function adicionarAtividadeNegocio(negocioId, dados, empresaId, usuario) {
  try {
    const tenantId = resolverEmpresaId(empresaId, usuario);
    if (!negocioId || !tenantId) {
      return { sucesso: false, erro: 'Negócio ou empresa não identificados.' };
    }

    const descricaoLimpa = String(dados?.descricao || '').trim();
    if (!descricaoLimpa) {
      return { sucesso: false, erro: 'Informe a descrição da atividade.' };
    }

    const ref = collection(db, 'negocios', negocioId, 'atividades');
    await addDoc(ref, {
      tipo: dados?.tipo || 'nota', // nota | whatsapp | ligacao | reuniao | email | sistema
      descricao: descricaoLimpa,
      empresaId: tenantId,
      negocioId,
      autorId: usuario?.uid || usuario?.id || '',
      autorNome: usuario?.nome || usuario?.displayName || usuario?.email || 'Usuário',
      dataCriacao: serverTimestamp(),
    });

    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao registrar atividade no negócio:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Remove uma atividade específica de um negócio.
 *
 * @async
 * @param {string} negocioId - ID do negócio pai.
 * @param {string} atividadeId - ID do documento em `atividades`.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function deletarAtividadeNegocio(negocioId, atividadeId) {
  try {
    if (!negocioId || !atividadeId) {
      return { sucesso: false, erro: 'Negócio ou atividade não identificados.' };
    }

    const ref = doc(db, 'negocios', negocioId, 'atividades', atividadeId);
    await deleteDoc(ref);
    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao excluir atividade do negócio:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Escuta em tempo real as atividades de um negócio ordenadas da mais recente para a mais antiga.
 *
 * @param {string} negocioId - ID do negócio pai.
 * @param {(lista: Array<Object>) => void} callback - Função invocada a cada atualização do snapshot.
 * @returns {() => void} Função para cancelar a assinatura (`unsubscribe`).
 */
export function escutarAtividadesNegocio(negocioId, callback) {
  if (!negocioId) {
    callback([]);
    return () => { };
  }

  const ref = collection(db, 'negocios', negocioId, 'atividades');
  const q = query(ref, orderBy('dataCriacao', 'desc'));

  return onSnapshot(
    q,
    (snapshot) => {
      const lista = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data(),
      }));
      callback(lista);
    },
    (error) => {
      console.error('Erro ao escutar atividades do negócio:', error);
      callback([]);
    }
  );
}