import { db } from '@/firebase-config';
import { doc, updateDoc, deleteDoc, getDoc, serverTimestamp } from 'firebase/firestore';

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

export function formatarTelefoneBR(valor) {
  const digitos = String(valor || '').replace(/\D/g, '').slice(0, 11);
  if (digitos.length <= 2) return digitos;
  if (digitos.length <= 6) return `(${digitos.slice(0, 2)})${digitos.slice(2)}`;
  if (digitos.length <= 10) {
    return `(${digitos.slice(0, 2)})${digitos.slice(2, 6)}-${digitos.slice(6)}`;
  }
  return `(${digitos.slice(0, 2)})${digitos.slice(2, 7)}-${digitos.slice(7)}`;
}

export async function atualizarEmpresa(empresaId, dadosAtualizados) {
  try {
    const empresaRef = doc(db, 'empresas', empresaId);
    await updateDoc(empresaRef, {
      ...dadosAtualizados,
      atualizadoEm: serverTimestamp(),
    });
    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao atualizar empresa:', error);
    return { sucesso: false, erro: error.message };
  }
}

export async function concluirCadastroEmpresa(empresaId, payload) {
  try {
    const empresaRef = doc(db, 'empresas', empresaId);
    await updateDoc(empresaRef, {
      ...payload,
      cadastroCompleto: true,
      statusAssinatura: 'ativo',
      cadastroConcluidoEm: serverTimestamp(),
      atualizadoEm: serverTimestamp(),
    });
    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao concluir cadastro da empresa:', error);
    return { sucesso: false, erro: error.message };
  }
}

export async function deletarEmpresa(empresaId) {
  try {
    const empresaRef = doc(db, 'empresas', empresaId);
    await deleteDoc(empresaRef);
    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao deletar empresa:', error);
    return { sucesso: false, erro: error.message };
  }
}

export async function atualizarFunilVendas(empresaId, novasEtapas) {
  try {
    const ref = doc(db, 'empresas', empresaId);
    await updateDoc(ref, {
      etapasFunil: novasEtapas,
      atualizadoEm: serverTimestamp(),
    });
    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao atualizar funil:', error);
    return { sucesso: false, erro: error.message };
  }
}

export async function buscarConfiguracoesEmpresa(empresaId) {
  try {
    const ref = doc(db, 'empresas', empresaId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return { sucesso: true, dados: snap.data() };
    }
    return { sucesso: false, erro: 'Empresa não encontrada' };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}