import { db } from '@/firebase-config';
import {
    collection,
    addDoc,
    query,
    where,
    getDocs,
    deleteDoc,
    doc,
    onSnapshot,
    updateDoc,
    getDoc,
    setDoc,
    writeBatch,
} from 'firebase/firestore';

// 0. Escutar e atualizar Nome da Equipe na empresa
export function escutarNomeEquipe(empresaId, callback) {
    if (!empresaId) return () => { };
    const empresaRef = doc(db, 'empresas', empresaId);

    return onSnapshot(empresaRef, (snap) => {
        if (snap.exists()) {
            const data = snap.data();
            callback(data.nomeEquipe || data.nome || '');
        } else {
            callback('');
        }
    });
}

export async function salvarNomeEquipe(empresaId, nomeEquipe) {
    try {
        if (!empresaId) return { sucesso: false, erro: 'Empresa não identificada.' };
        const nomeLimpo = String(nomeEquipe || '').trim();
        if (!nomeLimpo) return { sucesso: false, erro: 'Informe um nome para a equipe.' };

        const empresaRef = doc(db, 'empresas', empresaId);
        const snap = await getDoc(empresaRef);

        if (snap.exists()) {
            await updateDoc(empresaRef, {
                nomeEquipe: nomeLimpo,
                atualizadoEm: new Date(),
            });
        } else {
            await setDoc(
                empresaRef,
                {
                    nomeEquipe: nomeLimpo,
                    criadoEm: new Date(),
                },
                { merge: true }
            );
        }

        return { sucesso: true };
    } catch (error) {
        return { sucesso: false, erro: error.message };
    }
}

// 1. Criar um novo convite
export async function criarConvite(email, empresaId, role) {
    try {
        const emailLimpo = String(email || '').trim().toLowerCase();
        const convitesRef = collection(db, 'convites');
        const q = query(
            convitesRef,
            where('email', '==', emailLimpo),
            where('empresaId', '==', empresaId)
        );
        const snapshot = await getDocs(q);

        if (!snapshot.empty) {
            return { sucesso: false, erro: 'Este e-mail já possui um convite pendente.' };
        }

        await addDoc(convitesRef, {
            email: emailLimpo,
            empresaId,
            role,
            status: 'pendente',
            dataCriacao: new Date(),
        });
        return { sucesso: true };
    } catch (error) {
        return { sucesso: false, erro: error.message };
    }
}

// 1b. Adicionar membro diretamente na equipe (coleção usuarios)
export async function adicionarMembroEquipe(empresaId, dadosMembro) {
    try {
        if (!empresaId) return { sucesso: false, erro: 'Empresa não identificada.' };

        const nomeLimpo = String(dadosMembro?.nome || '').trim();
        const emailLimpo = String(dadosMembro?.email || '').trim().toLowerCase();
        const telefoneLimpo = String(dadosMembro?.telefone || '').trim();
        const cargoLimpo = String(dadosMembro?.cargo || '').trim();
        const roleLimpo = dadosMembro?.role || 'vendedor';

        if (!nomeLimpo) return { sucesso: false, erro: 'Informe o nome do membro.' };
        if (!emailLimpo) return { sucesso: false, erro: 'Informe o e-mail do membro.' };

        const usuariosRef = collection(db, 'usuarios');
        const q = query(
            usuariosRef,
            where('email', '==', emailLimpo),
            where('empresaId', '==', empresaId)
        );
        const snapshot = await getDocs(q);

        if (!snapshot.empty) {
            return { sucesso: false, erro: 'Já existe um membro com este e-mail nesta equipe.' };
        }

        const docRef = await addDoc(usuariosRef, {
            nome: nomeLimpo,
            email: emailLimpo,
            telefone: telefoneLimpo,
            cargo: cargoLimpo,
            role: roleLimpo,
            empresaId,
            ativo: true,
            dataCriacao: new Date(),
        });

        return { sucesso: true, id: docRef.id };
    } catch (error) {
        return { sucesso: false, erro: error.message };
    }
}

// 2. Escutar os membros da equipe em tempo real
export function escutarEquipe(empresaId, callback) {
    const usuariosRef = collection(db, 'usuarios');
    const q = query(usuariosRef, where('empresaId', '==', empresaId));

    return onSnapshot(q, (snapshot) => {
        const lista = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        callback(lista);
    });
}

// 3. Escutar os convites pendentes em tempo real
export function escutarConvites(empresaId, callback) {
    if (!empresaId) return () => { };
    const convitesRef = collection(db, 'convites');
    const q = query(
        convitesRef,
        where('empresaId', '==', empresaId),
        where('status', '==', 'pendente')
    );

    return onSnapshot(q, (snapshot) => {
        const lista = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        callback(lista);
    });
}

// 4. Cancelar um convite
export async function cancelarConvite(id) {
    try {
        await deleteDoc(doc(db, 'convites', id));
        return { sucesso: true };
    } catch (error) {
        return { sucesso: false, erro: error.message };
    }
}

// 5. Editar dados completos do membro (e manter compatibilidade com atualizarCargoMembro)
export async function atualizarDadosMembro(uid, dadosAtualizados) {
    try {
        const userRef = doc(db, 'usuarios', uid);
        const payload = {
            ...(dadosAtualizados?.nome !== undefined
                ? { nome: String(dadosAtualizados.nome).trim() }
                : {}),
            ...(dadosAtualizados?.email !== undefined
                ? { email: String(dadosAtualizados.email).trim().toLowerCase() }
                : {}),
            ...(dadosAtualizados?.telefone !== undefined
                ? { telefone: String(dadosAtualizados.telefone).trim() }
                : {}),
            ...(dadosAtualizados?.cargo !== undefined
                ? { cargo: String(dadosAtualizados.cargo).trim() }
                : {}),
            ...(dadosAtualizados?.role !== undefined ? { role: dadosAtualizados.role } : {}),
            atualizadoEm: new Date(),
        };

        await updateDoc(userRef, payload);
        return { sucesso: true };
    } catch (error) {
        return { sucesso: false, erro: error.message };
    }
}

export async function atualizarCargoMembro(uid, novoRole) {
    return atualizarDadosMembro(uid, { role: novoRole });
}

// 5b. Ativar ou desativar membro da equipe
export async function alternarStatusMembro(uid, ativo) {
    try {
        if (!uid) return { sucesso: false, erro: 'Membro não identificado.' };
        const userRef = doc(db, 'usuarios', uid);
        await updateDoc(userRef, {
            ativo: Boolean(ativo),
            atualizadoEm: new Date(),
        });
        return { sucesso: true };
    } catch (error) {
        return { sucesso: false, erro: error.message };
    }
}

// 5c. Buscar negócios vinculados a um membro (por ID ou Nome)
export async function buscarNegociosPorResponsavel(empresaId, membroOuId) {
    try {
        const membroId = typeof membroOuId === 'object' ? membroOuId?.id : membroOuId;
        const membroNome = typeof membroOuId === 'object' ? String(membroOuId?.nome || '').trim() : '';

        if (!empresaId || (!membroId && !membroNome)) {
            return { sucesso: true, negocios: [] };
        }

        const negociosRef = collection(db, 'negocios');
        const consultas = [];

        if (membroId) {
            consultas.push(
                getDocs(
                    query(
                        negociosRef,
                        where('empresaId', '==', empresaId),
                        where('responsavelId', '==', membroId)
                    )
                ),
                getDocs(
                    query(
                        negociosRef,
                        where('empresaId', '==', empresaId),
                        where('vendedorId', '==', membroId)
                    )
                )
            );
        }

        if (membroNome) {
            consultas.push(
                getDocs(
                    query(
                        negociosRef,
                        where('empresaId', '==', empresaId),
                        where('responsavelNome', '==', membroNome)
                    )
                )
            );
        }

        const resultados = await Promise.all(consultas);
        const mapa = new Map();
        resultados.forEach((snap) => {
            snap.docs.forEach((d) => mapa.set(d.id, { id: d.id, ...d.data() }));
        });

        return { sucesso: true, negocios: Array.from(mapa.values()) };
    } catch (error) {
        return { sucesso: false, erro: error.message, negocios: [] };
    }
}

// 5d. Redistribuir em lote todos os negócios de um membro para outro responsável
export async function redistribuirNegociosResponsavel(empresaId, membroOrigem, novoResponsavel) {
    try {
        const origemId = typeof membroOrigem === 'object' ? membroOrigem?.id : membroOrigem;
        if (!empresaId || !origemId || !novoResponsavel?.id) {
            return { sucesso: false, erro: 'Selecione um novo responsável válido.' };
        }

        if (origemId === novoResponsavel.id) {
            return { sucesso: false, erro: 'Escolha um responsável diferente do atual.' };
        }

        const busca = await buscarNegociosPorResponsavel(empresaId, membroOrigem);
        if (!busca.sucesso) {
            return { sucesso: false, erro: busca.erro || 'Erro ao consultar negócios.' };
        }

        if (busca.negocios.length === 0) {
            return { sucesso: true, quantidade: 0 };
        }

        const batch = writeBatch(db);
        const nomeDestino =
            novoResponsavel.nome || novoResponsavel.email?.split('@')[0] || 'Responsável';

        busca.negocios.forEach((negocio) => {
            const ref = doc(db, 'negocios', negocio.id);
            batch.update(ref, {
                responsavelId: novoResponsavel.id,
                responsavelNome: nomeDestino,
                vendedorId: novoResponsavel.id,
                vendedorNome: nomeDestino,
                atualizadoEm: new Date(),
            });
        });

        await batch.commit();
        return { sucesso: true, quantidade: busca.negocios.length };
    } catch (error) {
        return { sucesso: false, erro: error.message };
    }
}

// 6. Remover membro (bloqueia se ainda houver negócios vinculados)
export async function removerMembroEquipe(uid, empresaId = '', membroObj = null) {
    try {
        if (!uid) {
            return { sucesso: false, erro: 'Membro não identificado.' };
        }

        if (empresaId) {
            const vinculos = await buscarNegociosPorResponsavel(empresaId, membroObj || uid);
            if (!vinculos.sucesso) {
                return {
                    sucesso: false,
                    erro: vinculos.erro || 'Não foi possível verificar os negócios do membro.',
                };
            }
            if (vinculos.negocios.length > 0) {
                return {
                    sucesso: false,
                    bloqueadoPorNegocios: true,
                    quantidade: vinculos.negocios.length,
                    erro: `Redistribua os ${vinculos.negocios.length} negócio(s) deste membro antes de removê-lo.`,
                };
            }
        }

        const userRef = doc(db, 'usuarios', uid);
        await deleteDoc(userRef);
        return { sucesso: true };
    } catch (error) {
        return { sucesso: false, erro: error.message };
    }
}

// 7. Solicitar desbloqueio de conta inativa
export async function solicitarDesbloqueioConta({ usuarioId, nome, email, empresaId, mensagem }) {
    try {
        if (!usuarioId || !empresaId) {
            return { sucesso: false, erro: 'Dados da conta ou empresa não identificados.' };
        }

        const solicitacoesRef = collection(db, 'solicitacoesDesbloqueio');
        const q = query(
            solicitacoesRef,
            where('usuarioId', '==', usuarioId),
            where('status', '==', 'pendente')
        );
        const existente = await getDocs(q);

        if (!existente.empty) {
            return {
                sucesso: true,
                jaPendente: true,
                id: existente.docs[0].id,
            };
        }

        const docRef = await addDoc(solicitacoesRef, {
            usuarioId,
            nome: String(nome || '').trim(),
            email: String(email || '').trim().toLowerCase(),
            empresaId,
            mensagem: String(mensagem || '').trim(),
            status: 'pendente',
            criadoEm: new Date(),
        });

        return { sucesso: true, jaPendente: false, id: docRef.id };
    } catch (error) {
        return { sucesso: false, erro: error.message };
    }
}

// 8. Escutar solicitações de desbloqueio pendentes da empresa em tempo real
export function escutarSolicitacoesDesbloqueio(empresaId, callback) {
    if (!empresaId) return () => { };
    const solicitacoesRef = collection(db, 'solicitacoesDesbloqueio');
    const q = query(
        solicitacoesRef,
        where('empresaId', '==', empresaId),
        where('status', '==', 'pendente')
    );

    return onSnapshot(
        q,
        (snapshot) => {
            const lista = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
            callback(lista);
        },
        (error) => {
            console.error('Erro ao escutar solicitações de desbloqueio:', error.message);
            callback([]);
        }
    );
}

// 9. Aprovar solicitação de desbloqueio e reativar conta do membro
export async function aprovarSolicitacaoDesbloqueio(solicitacaoId, usuarioId) {
    try {
        if (!solicitacaoId || !usuarioId) {
            return { sucesso: false, erro: 'Solicitação ou usuário não identificado.' };
        }

        await updateDoc(doc(db, 'usuarios', usuarioId), {
            ativo: true,
            atualizadoEm: new Date(),
        });

        await updateDoc(doc(db, 'solicitacoesDesbloqueio', solicitacaoId), {
            status: 'aprovada',
            resolvidoEm: new Date(),
        });

        return { sucesso: true };
    } catch (error) {
        return { sucesso: false, erro: error.message };
    }
}

// 10. Recusar solicitação de desbloqueio (mantém conta inativa)
export async function recusarSolicitacaoDesbloqueio(solicitacaoId) {
    try {
        if (!solicitacaoId) {
            return { sucesso: false, erro: 'Solicitação não identificada.' };
        }

        await updateDoc(doc(db, 'solicitacoesDesbloqueio', solicitacaoId), {
            status: 'recusada',
            resolvidoEm: new Date(),
        });

        return { sucesso: true };
    } catch (error) {
        return { sucesso: false, erro: error.message };
    }
}