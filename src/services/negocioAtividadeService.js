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

export async function adicionarAtividadeNegocio(negocioId, dados, empresaId, usuario) {
  try {
    if (!negocioId || !empresaId) {
      return { sucesso: false, erro: 'Negócio ou empresa não identificados.' };
    }

    const ref = collection(db, 'negocios', negocioId, 'atividades');
    await addDoc(ref, {
      tipo: dados.tipo || 'nota', // nota | whatsapp | ligacao | reuniao | email | sistema
      descricao: String(dados.descricao || '').trim(),
      empresaId,
      negocioId,
      autorId: usuario?.uid || '',
      autorNome: usuario?.nome || usuario?.displayName || usuario?.email || 'Usuário',
      dataCriacao: serverTimestamp(),
    });

    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao registrar atividade no negócio:', error);
    return { sucesso: false, erro: error.message };
  }
}

export async function deletarAtividadeNegocio(negocioId, atividadeId) {
  try {
    const ref = doc(db, 'negocios', negocioId, 'atividades', atividadeId);
    await deleteDoc(ref);
    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao excluir atividade do negócio:', error);
    return { sucesso: false, erro: error.message };
  }
}

export function escutarAtividadesNegocio(negocioId, callback) {
  if (!negocioId) {
    callback([]);
    return () => {};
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