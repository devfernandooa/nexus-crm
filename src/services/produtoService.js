import { db } from '@/firebase-config';
import {
    collection,
    addDoc,
    updateDoc,
    deleteDoc,
    doc,
    query,
    where,
    onSnapshot,
    serverTimestamp,
} from 'firebase/firestore';

export async function adicionarProduto(dados, empresaId) {
    try {
        const ref = collection(db, 'produtos');
        await addDoc(ref, {
            ...dados,
            empresaId,
            dataCriacao: serverTimestamp(),
        });
        return { sucesso: true };
    } catch (error) {
        console.error('Erro ao criar produto:', error);
        return { sucesso: false, erro: error.message };
    }
}

export async function atualizarProduto(id, dados) {
    try {
        if (!id) {
            return { sucesso: false, erro: 'ID do item não informado.' };
        }
        const ref = doc(db, 'produtos', id);
        await updateDoc(ref, dados);
        return { sucesso: true };
    } catch (error) {
        console.error('Erro ao atualizar produto:', error);
        return { sucesso: false, erro: error.message };
    }
}

export async function deletarProduto(id) {
    try {
        if (!id) {
            return { sucesso: false, erro: 'ID do item não informado.' };
        }
        const ref = doc(db, 'produtos', id);
        await deleteDoc(ref);
        return { sucesso: true };
    } catch (error) {
        console.error('Erro ao excluir produto:', error);
        return { sucesso: false, erro: error.message };
    }
}

export function escutarProdutos(empresaId, callback) {
    const ref = collection(db, 'produtos');
    const q = query(ref, where('empresaId', '==', empresaId));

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