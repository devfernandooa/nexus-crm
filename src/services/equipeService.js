/**
 * @fileoverview Serviço de gestão de Equipa, Convites e Desbloqueios do Nexus Hub.
 *
 * Responsabilidades:
 * - Escutar e atualizar o nome da equipa na empresa, membros (`usuarios`), convites pendentes
 *   e solicitações de desbloqueio em tempo real no Firestore.
 * - Consultar e redistribuir negócios vinculados antes da remoção de um membro.
 * - Registar eventos imutáveis na trilha de auditoria (`modulo: 'equipe'`) com snapshots `antes` / `depois`.
 *
 * @module services/equipeService
 */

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
import { registrarAuditoria } from '@/services/auditoriaService';

const COLECAO_EMPRESAS = 'empresas';
const COLECAO_USUARIOS = 'usuarios';
const COLECAO_CONVITES = 'convites';
const COLECAO_NEGOCIOS = 'negocios';
const COLECAO_SOLICITACOES = 'solicitacoesDesbloqueio';

/**
 * Escuta em tempo real o nome da equipa configurado no documento da empresa.
 *
 * @param {string} empresaId - ID da empresa no Firestore.
 * @param {(nome: string) => void} callback - Função chamada com o nome atual da equipa.
 * @returns {() => void} Função para encerrar a subscrição.
 */
export function escutarNomeEquipe(empresaId, callback) {
  if (!empresaId) return () => {};
  const empresaRef = doc(db, COLECAO_EMPRESAS, empresaId);

  return onSnapshot(empresaRef, (snap) => {
    if (snap.exists()) {
      const data = snap.data();
      callback(data.nomeEquipe || data.nome || '');
    } else {
      callback('');
    }
  });
}

/**
 * Atualiza ou define o nome da equipa da empresa e regista o evento na auditoria.
 *
 * @async
 * @param {string} empresaId - ID da empresa no Firestore.
 * @param {string} nomeEquipe - Novo nome da equipa.
 * @param {Object|null} [usuario=null] - Dados do utilizador autenticado para auditoria.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function salvarNomeEquipe(empresaId, nomeEquipe, usuario = null) {
  try {
    if (!empresaId) return { sucesso: false, erro: 'Empresa não identificada.' };
    const nomeLimpo = String(nomeEquipe || '').trim();
    if (!nomeLimpo) return { sucesso: false, erro: 'Informe um nome para a equipa.' };

    const empresaRef = doc(db, COLECAO_EMPRESAS, empresaId);
    const snap = await getDoc(empresaRef);
    const dadosAtuais = snap.exists() ? snap.data() : {};
    const nomeAnterior = String(dadosAtuais?.nomeEquipe || dadosAtuais?.nome || '').trim();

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

    await registrarAuditoria({
      empresaId,
      modulo: 'equipe',
      acao: 'atualizar',
      entidadeId: empresaId,
      entidadeNome: nomeLimpo,
      resumo: `Alterou o nome da equipa de "${nomeAnterior || 'Equipa Principal'}" para "${nomeLimpo}".`,
      usuario,
      antes: { nomeEquipe: nomeAnterior || null },
      depois: { nomeEquipe: nomeLimpo },
    });

    return { sucesso: true };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Cria um novo convite pendente para ingresso na empresa e regista na auditoria.
 *
 * @async
 * @param {string} email - E-mail do convidado.
 * @param {string} empresaId - ID da empresa.
 * @param {'vendedor'|'admin'|'leitor'|string} role - Função atribuída ao convidado.
 * @param {Object|null} [usuario=null] - Dados do utilizador autenticado para auditoria.
 * @returns {Promise<{sucesso: boolean, id?: string, erro?: string}>}
 */
export async function criarConvite(email, empresaId, role, usuario = null) {
  try {
    const emailLimpo = String(email || '').trim().toLowerCase();
    const convitesRef = collection(db, COLECAO_CONVITES);
    const q = query(
      convitesRef,
      where('email', '==', emailLimpo),
      where('empresaId', '==', empresaId)
    );
    const snapshot = await getDocs(q);

    if (!snapshot.empty) {
      return { sucesso: false, erro: 'Este e-mail já possui um convite pendente.' };
    }

    const dadosConvite = {
      email: emailLimpo,
      empresaId,
      role,
      status: 'pendente',
      dataCriacao: new Date(),
    };

    const docRef = await addDoc(convitesRef, dadosConvite);

    await registrarAuditoria({
      empresaId,
      modulo: 'equipe',
      acao: 'criar',
      entidadeId: docRef.id,
      entidadeNome: emailLimpo,
      resumo: `Gerou convite de acesso (${role}) para ${emailLimpo}.`,
      usuario,
      antes: null,
      depois: { id: docRef.id, email: emailLimpo, empresaId, role, status: 'pendente' },
    });

    return { sucesso: true, id: docRef.id };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Adiciona um membro diretamente na coleção `usuarios` da empresa e regista na auditoria.
 *
 * @async
 * @param {string} empresaId - ID da empresa.
 * @param {Object} dadosMembro - Dados do membro (`nome`, `email`, `telefone`, `cargo`, `role`).
 * @param {Object|null} [usuario=null] - Dados do utilizador autenticado para auditoria.
 * @returns {Promise<{sucesso: boolean, id?: string, erro?: string}>}
 */
export async function adicionarMembroEquipe(empresaId, dadosMembro, usuario = null) {
  try {
    if (!empresaId) return { sucesso: false, erro: 'Empresa não identificada.' };

    const nomeLimpo = String(dadosMembro?.nome || '').trim();
    const emailLimpo = String(dadosMembro?.email || '').trim().toLowerCase();
    const telefoneLimpo = String(dadosMembro?.telefone || '').trim();
    const cargoLimpo = String(dadosMembro?.cargo || '').trim();
    const roleLimpo = dadosMembro?.role || 'vendedor';

    if (!nomeLimpo) return { sucesso: false, erro: 'Informe o nome do membro.' };
    if (!emailLimpo) return { sucesso: false, erro: 'Informe o e-mail do membro.' };

    const usuariosRef = collection(db, COLECAO_USUARIOS);
    const q = query(
      usuariosRef,
      where('email', '==', emailLimpo),
      where('empresaId', '==', empresaId)
    );
    const snapshot = await getDocs(q);

    if (!snapshot.empty) {
      return { sucesso: false, erro: 'Já existe um membro com este e-mail nesta equipa.' };
    }

    const payload = {
      nome: nomeLimpo,
      email: emailLimpo,
      telefone: telefoneLimpo,
      cargo: cargoLimpo,
      role: roleLimpo,
      empresaId,
      ativo: true,
      dataCriacao: new Date(),
    };

    const docRef = await addDoc(usuariosRef, payload);

    await registrarAuditoria({
      empresaId,
      modulo: 'equipe',
      acao: 'criar',
      entidadeId: docRef.id,
      entidadeNome: nomeLimpo,
      resumo: `Adicionou o membro "${nomeLimpo}" (${emailLimpo}) como ${roleLimpo}.`,
      usuario,
      antes: null,
      depois: { id: docRef.id, ...payload },
    });

    return { sucesso: true, id: docRef.id };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Escuta em tempo real os membros pertencentes à empresa.
 *
 * @param {string} empresaId - ID da empresa no Firestore.
 * @param {(membros: Array<Object>) => void} callback - Função chamada com a lista atualizada.
 * @returns {() => void} Função para encerrar a subscrição.
 */
export function escutarEquipe(empresaId, callback) {
  const usuariosRef = collection(db, COLECAO_USUARIOS);
  const q = query(usuariosRef, where('empresaId', '==', empresaId));

  return onSnapshot(q, (snapshot) => {
    const lista = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    callback(lista);
  });
}

/**
 * Escuta em tempo real os convites pendentes da empresa.
 *
 * @param {string} empresaId - ID da empresa no Firestore.
 * @param {(convites: Array<Object>) => void} callback - Função chamada com os convites pendentes.
 * @returns {() => void} Função para encerrar a subscrição.
 */
export function escutarConvites(empresaId, callback) {
  if (!empresaId) return () => {};
  const convitesRef = collection(db, COLECAO_CONVITES);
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

/**
 * Cancela (remove) um convite pendente e regista o evento na auditoria.
 *
 * @async
 * @param {string} id - ID do documento em `convites`.
 * @param {Object|null} [usuario=null] - Dados do utilizador autenticado para auditoria.
 * @param {Object|null} [snapshotAnterior=null] - Snapshot opcional do convite cancelado.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function cancelarConvite(id, usuario = null, snapshotAnterior = null) {
  try {
    if (!id) return { sucesso: false, erro: 'Convite não identificado.' };

    const conviteRef = doc(db, COLECAO_CONVITES, id);
    let antes = snapshotAnterior;

    if (!antes) {
      const snap = await getDoc(conviteRef);
      if (snap.exists()) {
        antes = { id: snap.id, ...snap.data() };
      }
    }

    await deleteDoc(conviteRef);

    const empresaId = antes?.empresaId || usuario?.empresaId;
    const emailConvite = String(antes?.email || id).trim();

    if (empresaId) {
      await registrarAuditoria({
        empresaId,
        modulo: 'equipe',
        acao: 'excluir',
        entidadeId: id,
        entidadeNome: emailConvite,
        resumo: `Cancelou o convite pendente de ${emailConvite}.`,
        usuario,
        antes,
        depois: null,
      });
    }

    return { sucesso: true };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Atualiza os dados de um membro da equipa e regista as alterações na auditoria.
 *
 * @async
 * @param {string} uid - ID/UID do documento em `usuarios`.
 * @param {Object} dadosAtualizados - Campos atualizados (`nome`, `email`, `telefone`, `cargo`, `role`).
 * @param {Object|null} [usuario=null] - Dados do utilizador autenticado para auditoria.
 * @param {Object|null} [snapshotAnterior=null] - Snapshot opcional do membro antes da alteração.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function atualizarDadosMembro(
  uid,
  dadosAtualizados,
  usuario = null,
  snapshotAnterior = null
) {
  try {
    if (!uid) return { sucesso: false, erro: 'Membro não identificado.' };

    const userRef = doc(db, COLECAO_USUARIOS, uid);
    let antes = snapshotAnterior;

    if (!antes) {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        antes = { id: snap.id, ...snap.data() };
      }
    }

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

    const empresaId = antes?.empresaId || dadosAtualizados?.empresaId || usuario?.empresaId;
    const nomeMembro = String(payload.nome || antes?.nome || antes?.email || uid).trim();
    const depois = { ...(antes || {}), ...payload, id: uid };

    if (empresaId) {
      const mudouRole =
        antes && dadosAtualizados?.role !== undefined && antes.role !== dadosAtualizados.role;
      const resumo = mudouRole
        ? `Alterou a função de "${nomeMembro}" de ${antes.role || 'membro'} para ${dadosAtualizados.role}.`
        : `Atualizou os dados do membro "${nomeMembro}".`;

      await registrarAuditoria({
        empresaId,
        modulo: 'equipe',
        acao: 'atualizar',
        entidadeId: uid,
        entidadeNome: nomeMembro,
        resumo,
        usuario,
        antes,
        depois,
      });
    }

    return { sucesso: true };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Atalho para atualizar apenas a função (`role`) de um membro da equipa.
 *
 * @async
 * @param {string} uid - ID/UID do membro.
 * @param {string} novoRole - Nova função/permissão.
 * @param {Object|null} [usuario=null] - Dados do utilizador autenticado para auditoria.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function atualizarCargoMembro(uid, novoRole, usuario = null) {
  return atualizarDadosMembro(uid, { role: novoRole }, usuario);
}

/**
 * Ativa ou desativa um membro da equipa e regista a alteração de estado na auditoria.
 *
 * @async
 * @param {string} uid - ID/UID do membro.
 * @param {boolean} ativo - Novo estado ativo/inativo.
 * @param {Object|null} [usuario=null] - Dados do utilizador autenticado para auditoria.
 * @param {Object|null} [snapshotAnterior=null] - Snapshot opcional do membro antes da alteração.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function alternarStatusMembro(
  uid,
  ativo,
  usuario = null,
  snapshotAnterior = null
) {
  try {
    if (!uid) return { sucesso: false, erro: 'Membro não identificado.' };

    const userRef = doc(db, COLECAO_USUARIOS, uid);
    let antes = snapshotAnterior;

    if (!antes) {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        antes = { id: snap.id, ...snap.data() };
      }
    }

    const proximoEstado = Boolean(ativo);
    await updateDoc(userRef, {
      ativo: proximoEstado,
      atualizadoEm: new Date(),
    });

    const empresaId = antes?.empresaId || usuario?.empresaId;
    const nomeMembro = String(antes?.nome || antes?.email || uid).trim();

    if (empresaId) {
      await registrarAuditoria({
        empresaId,
        modulo: 'equipe',
        acao: 'atualizar',
        entidadeId: uid,
        entidadeNome: nomeMembro,
        resumo: proximoEstado
          ? `Ativou a conta do membro "${nomeMembro}".`
          : `Inativou a conta do membro "${nomeMembro}".`,
        usuario,
        antes,
        depois: { ...(antes || {}), id: uid, ativo: proximoEstado },
      });
    }

    return { sucesso: true };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Busca negócios vinculados a um membro por ID de responsável/vendedor ou nome de responsável.
 *
 * @async
 * @param {string} empresaId - ID da empresa.
 * @param {string|Object} membroOuId - ID ou objeto do membro.
 * @returns {Promise<{sucesso: boolean, negocios: Array<Object>, erro?: string}>}
 */
export async function buscarNegociosPorResponsavel(empresaId, membroOuId) {
  try {
    const membroId = typeof membroOuId === 'object' ? membroOuId?.id : membroOuId;
    const membroNome =
      typeof membroOuId === 'object' ? String(membroOuId?.nome || '').trim() : '';

    if (!empresaId || (!membroId && !membroNome)) {
      return { sucesso: true, negocios: [] };
    }

    const negociosRef = collection(db, COLECAO_NEGOCIOS);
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

/**
 * Redistribui em lote todos os negócios de um membro para outro responsável e regista na auditoria.
 *
 * @async
 * @param {string} empresaId - ID da empresa.
 * @param {string|Object} membroOrigem - Membro de origem ou respetivo ID.
 * @param {Object} novoResponsavel - Objeto do novo membro responsável.
 * @param {Object|null} [usuario=null] - Dados do utilizador autenticado para auditoria.
 * @returns {Promise<{sucesso: boolean, quantidade?: number, erro?: string}>}
 */
export async function redistribuirNegociosResponsavel(
  empresaId,
  membroOrigem,
  novoResponsavel,
  usuario = null
) {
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
    const nomeOrigem =
      typeof membroOrigem === 'object'
        ? membroOrigem?.nome || membroOrigem?.email || origemId
        : origemId;

    busca.negocios.forEach((negocio) => {
      const ref = doc(db, COLECAO_NEGOCIOS, negocio.id);
      batch.update(ref, {
        responsavelId: novoResponsavel.id,
        responsavelNome: nomeDestino,
        vendedorId: novoResponsavel.id,
        vendedorNome: nomeDestino,
        atualizadoEm: new Date(),
      });
    });

    await batch.commit();

    await registrarAuditoria({
      empresaId,
      modulo: 'equipe',
      acao: 'atualizar',
      entidadeId: origemId,
      entidadeNome: nomeOrigem,
      resumo: `Redistribuiu ${busca.negocios.length} negócio(s) de "${nomeOrigem}" para "${nomeDestino}".`,
      usuario,
      antes: {
        responsavelId: origemId,
        responsavelNome: nomeOrigem,
        quantidadeNegocios: busca.negocios.length,
      },
      depois: {
        responsavelId: novoResponsavel.id,
        responsavelNome: nomeDestino,
        quantidadeNegocios: busca.negocios.length,
      },
    });

    return { sucesso: true, quantidade: busca.negocios.length };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Remove um membro da equipa (bloqueando caso existam negócios vinculados) e regista na auditoria.
 *
 * @async
 * @param {string} uid - ID/UID do membro a remover.
 * @param {string} [empresaId=''] - ID da empresa.
 * @param {Object|null} [membroObj=null] - Snapshot opcional do membro antes da remoção.
 * @param {Object|null} [usuario=null] - Dados do utilizador autenticado para auditoria.
 * @returns {Promise<{sucesso: boolean, bloqueadoPorNegocios?: boolean, quantidade?: number, erro?: string}>}
 */
export async function removerMembroEquipe(
  uid,
  empresaId = '',
  membroObj = null,
  usuario = null
) {
  try {
    if (!uid) {
      return { sucesso: false, erro: 'Membro não identificado.' };
    }

    const userRef = doc(db, COLECAO_USUARIOS, uid);
    let antes = membroObj;

    if (!antes) {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        antes = { id: snap.id, ...snap.data() };
      }
    }

    const empresaAlvo = empresaId || antes?.empresaId || '';

    if (empresaAlvo) {
      const vinculos = await buscarNegociosPorResponsavel(empresaAlvo, antes || uid);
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

    await deleteDoc(userRef);

    const nomeMembro = String(antes?.nome || antes?.email || uid).trim();
    if (empresaAlvo) {
      await registrarAuditoria({
        empresaId: empresaAlvo,
        modulo: 'equipe',
        acao: 'excluir',
        entidadeId: uid,
        entidadeNome: nomeMembro,
        resumo: `Removeu o membro "${nomeMembro}" da equipa.`,
        usuario,
        antes,
        depois: null,
      });
    }

    return { sucesso: true };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Regista uma solicitação de desbloqueio para conta inativa.
 *
 * @async
 * @param {Object} params
 * @param {string} params.usuarioId - ID do utilizador com conta inativa.
 * @param {string} params.nome - Nome do utilizador.
 * @param {string} params.email - E-mail do utilizador.
 * @param {string} params.empresaId - ID da empresa.
 * @param {string} [params.mensagem=''] - Justificativa enviada pelo utilizador.
 * @returns {Promise<{sucesso: boolean, jaPendente?: boolean, id?: string, erro?: string}>}
 */
export async function solicitarDesbloqueioConta({
  usuarioId,
  nome,
  email,
  empresaId,
  mensagem,
}) {
  try {
    if (!usuarioId || !empresaId) {
      return { sucesso: false, erro: 'Dados da conta ou empresa não identificados.' };
    }

    const solicitacoesRef = collection(db, COLECAO_SOLICITACOES);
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

/**
 * Escuta em tempo real as solicitações de desbloqueio pendentes da empresa.
 *
 * @param {string} empresaId - ID da empresa no Firestore.
 * @param {(solicitacoes: Array<Object>) => void} callback - Função chamada com as solicitações pendentes.
 * @returns {() => void} Função para encerrar a subscrição.
 */
export function escutarSolicitacoesDesbloqueio(empresaId, callback) {
  if (!empresaId) return () => {};
  const solicitacoesRef = collection(db, COLECAO_SOLICITACOES);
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

/**
 * Aprova uma solicitação de desbloqueio, reativa a conta do membro e regista na auditoria.
 *
 * @async
 * @param {string} solicitacaoId - ID da solicitação de desbloqueio.
 * @param {string} usuarioId - ID do membro a reativar.
 * @param {Object|null} [usuario=null] - Dados do administrador que aprovou.
 * @param {Object|null} [solicitacaoObj=null] - Snapshot opcional da solicitação.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function aprovarSolicitacaoDesbloqueio(
  solicitacaoId,
  usuarioId,
  usuario = null,
  solicitacaoObj = null
) {
  try {
    if (!solicitacaoId || !usuarioId) {
      return { sucesso: false, erro: 'Solicitação ou utilizador não identificado.' };
    }

    const userRef = doc(db, COLECAO_USUARIOS, usuarioId);
    const solRef = doc(db, COLECAO_SOLICITACOES, solicitacaoId);
    const [userSnap, solSnap] = await Promise.all([getDoc(userRef), getDoc(solRef)]);

    const dadosUsuarioAntes = userSnap.exists() ? userSnap.data() : null;
    const dadosSolicitacao =
      solicitacaoObj || (solSnap.exists() ? solSnap.data() : null);

    await updateDoc(userRef, {
      ativo: true,
      atualizadoEm: new Date(),
    });

    await updateDoc(solRef, {
      status: 'aprovada',
      resolvidoEm: new Date(),
    });

    const empresaId =
      dadosSolicitacao?.empresaId || dadosUsuarioAntes?.empresaId || usuario?.empresaId;
    const nomeAlvo = String(
      dadosSolicitacao?.nome ||
        dadosUsuarioAntes?.nome ||
        dadosSolicitacao?.email ||
        usuarioId
    ).trim();

    if (empresaId) {
      await registrarAuditoria({
        empresaId,
        modulo: 'equipe',
        acao: 'atualizar',
        entidadeId: usuarioId,
        entidadeNome: nomeAlvo,
        resumo: `Aprovou o desbloqueio e reativou a conta de "${nomeAlvo}".`,
        usuario,
        antes: { ativo: false, solicitacaoStatus: 'pendente' },
        depois: { ativo: true, solicitacaoStatus: 'aprovada' },
      });
    }

    return { sucesso: true };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Recusa uma solicitação de desbloqueio mantendo a conta inativa e regista na auditoria.
 *
 * @async
 * @param {string} solicitacaoId - ID da solicitação de desbloqueio.
 * @param {Object|null} [usuario=null] - Dados do administrador que recusou.
 * @param {Object|null} [solicitacaoObj=null] - Snapshot opcional da solicitação.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function recusarSolicitacaoDesbloqueio(
  solicitacaoId,
  usuario = null,
  solicitacaoObj = null
) {
  try {
    if (!solicitacaoId) {
      return { sucesso: false, erro: 'Solicitação não identificada.' };
    }

    const solRef = doc(db, COLECAO_SOLICITACOES, solicitacaoId);
    const solSnap = await getDoc(solRef);
    const dadosSolicitacao =
      solicitacaoObj || (solSnap.exists() ? solSnap.data() : null);

    await updateDoc(solRef, {
      status: 'recusada',
      resolvidoEm: new Date(),
    });

    const empresaId = dadosSolicitacao?.empresaId || usuario?.empresaId;
    const nomeAlvo = String(
      dadosSolicitacao?.nome || dadosSolicitacao?.email || solicitacaoId
    ).trim();

    if (empresaId) {
      await registrarAuditoria({
        empresaId,
        modulo: 'equipe',
        acao: 'atualizar',
        entidadeId: solicitacaoId,
        entidadeNome: nomeAlvo,
        resumo: `Recusou a solicitação de desbloqueio de "${nomeAlvo}".`,
        usuario,
        antes: { status: 'pendente' },
        depois: { status: 'recusada' },
      });
    }

    return { sucesso: true };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}