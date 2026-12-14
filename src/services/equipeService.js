/**
 * @fileoverview Serviço de gestão de Equipe, Convites e Desbloqueios do Nexus CRM.
 *
 * Responsabilidades:
 * - Gerenciar nome da equipe, membros (`usuarios`), convites com token/expiração (`convites`),
 *   redistribuição de negócios por responsável e solicitações de desbloqueio (`solicitacoesDesbloqueio`).
 * - Aplicar validações de contexto multi-tenant, permissão administrativa e registrar eventos auditáveis em `audit_logs`.
 *
 * @module services/equipeService
 */

import { auth, db } from '@/firebase-config';
import { getIdToken } from 'firebase/auth';
import {
  collection,
  addDoc,
  query,
  where,
  getDocs,
  doc,
  onSnapshot,
  updateDoc,
  getDoc,
  setDoc,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { registrarAuditoria } from '@/services/auditoriaService';
import {
  exigirContextoTenant,
  resolverEmpresaId,
  verificarPertencimentoTenant,
} from '@/services/serviceContext';

const COLECAO_EMPRESAS = 'empresas';
const COLECAO_USUARIOS = 'usuarios';
const COLECAO_NEGOCIOS = 'negocios';
const COLECAO_SOLICITACOES = 'solicitacoesDesbloqueio';
const ROLES_VALIDOS = new Set(['admin', 'vendedor', 'leitor']);
const ROLES_CONVITE_VALIDOS = new Set(['vendedor', 'leitor']);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Verifica se o usuário autenticado possui permissão administrativa para gerenciar
 * membros, convites, redistribuições e desbloqueios da equipe.
 *
 * @param {Object|null} usuario - Perfil do usuário autenticado.
 * @returns {boolean} `true` quando não há contexto de usuário (chamada interna), `superAdmin === true` ou `role === 'admin'`.
 */
function podeGerenciarEquipe(usuario) {
  if (!usuario) return true;
  if (usuario.superAdmin === true) return true;
  const role = String(usuario.role || '').trim().toLowerCase();
  return role === 'admin';
}

/**
 * Escuta em tempo real o nome da equipe/empresa no Firestore.
 *
 * @param {string} empresaId - ID da empresa.
 * @param {(nome: string) => void} callback - Recebe o nome atualizado.
 * @returns {() => void} Função `unsubscribe`.
 */
export function escutarNomeEquipe(empresaId, callback) {
  const tenantId = resolverEmpresaId(empresaId);
  if (!tenantId || typeof callback !== 'function') return () => { };
  const empresaRef = doc(db, COLECAO_EMPRESAS, tenantId);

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
 * Salva ou atualiza o nome da equipe da empresa e registra na auditoria.
 *
 * @async
 * @param {string} empresaId - ID da empresa.
 * @param {string} nomeEquipe - Novo nome da equipe.
 * @param {Object|null} [usuario=null] - Usuário autenticado.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function salvarNomeEquipe(empresaId, nomeEquipe, usuario = null) {
  try {
    if (!podeGerenciarEquipe(usuario)) {
      return { sucesso: false, erro: 'Apenas administradores podem alterar o nome da equipe.' };
    }

    const tenantId = usuario
      ? exigirContextoTenant(empresaId, usuario)
      : resolverEmpresaId(empresaId);
    if (!tenantId) return { sucesso: false, erro: 'Empresa não identificada.' };

    const nomeLimpo = String(nomeEquipe || '').trim();
    if (!nomeLimpo) return { sucesso: false, erro: 'Informe um nome para a equipe.' };

    const empresaRef = doc(db, COLECAO_EMPRESAS, tenantId);
    const snap = await getDoc(empresaRef);
    const dadosAtuais = snap.exists() ? snap.data() : {};
    const nomeAnterior = String(dadosAtuais?.nomeEquipe || dadosAtuais?.nome || '').trim();

    if (snap.exists()) {
      await updateDoc(empresaRef, {
        nomeEquipe: nomeLimpo,
        atualizadoEm: serverTimestamp(),
      });
    } else {
      await setDoc(
        empresaRef,
        {
          nomeEquipe: nomeLimpo,
          criadoEm: serverTimestamp(),
        },
        { merge: true }
      );
    }

    await registrarAuditoria({
      empresaId: tenantId,
      modulo: 'equipe',
      acao: 'atualizar',
      entidadeId: tenantId,
      entidadeNome: nomeLimpo,
      resumo: `Alterou o nome da equipe de "${nomeAnterior || 'Equipe Principal'}" para "${nomeLimpo}".`,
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
 * Cria um convite de acesso com token, expiração e uso único para o tenant informado.
 *
 * @async
 * @param {string} email - E-mail do convidado.
 * @param {string} empresaId - ID da empresa.
 * @param {'vendedor'|'leitor'} role - Perfil atribuído ao convidado.
 * @param {Object|null} [usuario=null] - Usuário autenticado que gerou o convite.
 * @returns {Promise<{sucesso: boolean, id?: string, token?: string, tokenVersion?: number, expiraEm?: string, erro?: string}>}
 */
async function solicitarConviteNoServidor(payload, { signal } = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Sessao autenticada necessaria para gerenciar convites.');
  const idToken = await getIdToken(user);
  const response = await fetch('/api/convites', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.sucesso !== true) {
    throw new Error(body.mensagem || body.erro || 'Nao foi possivel processar o convite.');
  }
  return body;
}

async function solicitarMembroNoServidor(payload) {
  const user = auth.currentUser;
  if (!user) throw new Error('Sessão autenticada necessária para gerenciar membros.');
  const idToken = await getIdToken(user);
  const response = await fetch('/api/equipe-membros', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify(payload),
    cache: 'no-store',
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.sucesso !== true) {
    throw new Error(body.mensagem || body.erro || 'Não foi possível processar o membro.');
  }
  return body;
}

/**
 * Cria um convite pelo endpoint autenticado. O token retornado so deve ser exibido
 * ou compartilhado nesta resposta e nunca persistido no cliente.
 */
export async function criarConvite(email, empresaId, role, usuario = null) {
  try {
    if (!podeGerenciarEquipe(usuario)) {
      return { sucesso: false, erro: 'Apenas administradores podem enviar convites.' };
    }

    const tenantId = usuario
      ? exigirContextoTenant(empresaId, usuario)
      : resolverEmpresaId(empresaId);
    if (!tenantId) return { sucesso: false, erro: 'Empresa nao identificada.' };

    const emailLimpo = String(email || '').trim().toLowerCase();
    if (!EMAIL_REGEX.test(emailLimpo)) {
      return { sucesso: false, erro: 'Informe um e-mail valido para o convite.' };
    }
    const roleLimpo = String(role || 'vendedor').trim().toLowerCase();
    if (!ROLES_CONVITE_VALIDOS.has(roleLimpo)) {
      return { sucesso: false, erro: 'Papel de convite invalido.' };
    }

    const resposta = await solicitarConviteNoServidor({ action: 'create', email: emailLimpo, role: roleLimpo });
    return {
      sucesso: true,
      id: resposta.conviteId,
      token: resposta.token,
      tokenVersion: resposta.tokenVersion,
      expiraEm: resposta.expiraEm,
    };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Adiciona um membro vinculado à equipe/empresa no Firestore.
 *
 * @async
 * @param {string} empresaId - ID da empresa.
 * @param {Object} dadosMembro - Dados do membro (`nome`, `email`, `telefone`, `cargo`, `role`).
 * @param {Object|null} [usuario=null] - Usuário autenticado.
 * @returns {Promise<{sucesso: boolean, id?: string, erro?: string}>}
 */
export async function adicionarMembroEquipe(empresaId, dadosMembro, usuario = null) {
  try {
    if (!podeGerenciarEquipe(usuario)) {
      return { sucesso: false, erro: 'Apenas administradores podem adicionar membros.' };
    }

    const tenantId = usuario ? exigirContextoTenant(empresaId, usuario) : resolverEmpresaId(empresaId);
    if (!tenantId) return { sucesso: false, erro: 'Empresa não identificada.' };

    const nomeLimpo = String(dadosMembro?.nome || '').trim();
    const emailLimpo = String(dadosMembro?.email || '').trim().toLowerCase();
    const telefoneLimpo = String(dadosMembro?.telefone || '').trim();
    const cargoLimpo = String(dadosMembro?.cargo || '').trim();
    const roleBruto = String(dadosMembro?.role || 'vendedor').trim().toLowerCase();
    const roleLimpo = ROLES_VALIDOS.has(roleBruto) ? roleBruto : 'vendedor';

    if (!nomeLimpo) return { sucesso: false, erro: 'Informe o nome do membro.' };
    if (!emailLimpo || !EMAIL_REGEX.test(emailLimpo)) {
      return { sucesso: false, erro: 'Informe um e-mail válido para o membro.' };
    }

    const result = await solicitarMembroNoServidor({
      action: 'createPlaceholder',
      nome: nomeLimpo,
      email: emailLimpo,
      telefone: telefoneLimpo,
      cargo: cargoLimpo,
      role: roleLimpo,
    });

    return { sucesso: true, id: result.membroId, tipoIdentidade: 'placeholder' };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Escuta em tempo real os membros vinculados à empresa.
 *
 * @param {string} empresaId - ID da empresa.
 * @param {(lista: Array<Object>) => void} callback
 * @returns {() => void}
 */
export function escutarEquipe(empresaId, callback) {
  const tenantId = resolverEmpresaId(empresaId);
  if (!tenantId || typeof callback !== 'function') return () => { };
  const usuariosRef = collection(db, COLECAO_USUARIOS);
  const q = query(usuariosRef, where('empresaId', '==', tenantId));

  return onSnapshot(q, (snapshot) => {
    const lista = snapshot.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((membro) => membro.statusEquipe !== 'removido');
    callback(lista);
  });
}

/**
 * Escuta em tempo real os convites pendentes da empresa.
 *
 * @param {string} empresaId - ID da empresa.
 * @param {(lista: Array<Object>) => void} callback
 * @returns {() => void}
 */
export function escutarConvites(empresaId, callback) {
  const tenantId = resolverEmpresaId(empresaId);
  if (!tenantId || typeof callback !== 'function') return () => { };
  const controller = new AbortController();
  let carregou = false;
  let requisicaoAtiva = false;
  const atualizar = async () => {
    if (requisicaoAtiva || controller.signal.aborted) return;
    requisicaoAtiva = true;
    try {
      const resultado = await solicitarConviteNoServidor({ action: 'list' }, { signal: controller.signal });
      if (!controller.signal.aborted) {
        const lista = Array.isArray(resultado.convites)
          ? resultado.convites.filter((convite) => convite.empresaId === tenantId)
          : [];
        callback(lista);
        carregou = true;
      }
    } catch {
      if (!carregou && !controller.signal.aborted) callback([]);
    } finally {
      requisicaoAtiva = false;
    }
  };

  void atualizar();
  const timer = setInterval(atualizar, 15_000);
  return () => {
    clearInterval(timer);
    controller.abort();
  };
}

/**
 * Cancela logicamente um convite pendente pelo endpoint autenticado.
 *
 * @async
 * @param {string} id - ID do documento em `convites`.
 * @param {Object|null} [usuario=null]
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function cancelarConvite(id, usuario = null) {
  try {
    if (!podeGerenciarEquipe(usuario)) {
      return { sucesso: false, erro: 'Apenas administradores podem cancelar convites.' };
    }
    if (!id) return { sucesso: false, erro: 'Convite nao identificado.' };

    const resposta = await solicitarConviteNoServidor({
      action: 'cancel',
      conviteId: id,
    });
    return { sucesso: resposta.sucesso === true };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Rotaciona o token de um convite pelo endpoint autenticado.
 *
 * @async
 * @param {string} id - ID do documento em `convites`.
 * @param {number} tokenVersion - Versão atual conhecida pelo cliente.
 * @param {Object|null} [usuario=null] - Perfil local para controle da interface.
 * @returns {Promise<{sucesso: boolean, token?: string, tokenVersion?: number, expiraEm?: string, erro?: string}>}
 */
export async function reenviarConvite(id, tokenVersion, usuario = null) {
  try {
    if (!podeGerenciarEquipe(usuario)) {
      return { sucesso: false, erro: 'Apenas administradores podem reenviar convites.' };
    }
    if (!id) return { sucesso: false, erro: 'Convite nao identificado.' };
    if (!Number.isInteger(tokenVersion) || tokenVersion < 0) {
      return { sucesso: false, erro: 'Versao do convite invalida.' };
    }
    const resposta = await solicitarConviteNoServidor({
      action: 'rotate',
      conviteId: id,
      tokenVersion,
    });
    return {
      sucesso: true,
      token: resposta.token,
      tokenVersion: resposta.tokenVersion,
      expiraEm: resposta.expiraEm,
    };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Atualiza dados cadastrais ou papel (`role`) de um membro da equipe sem alterar `empresaId`.
 *
 * @async
 * @param {string} uid - ID do documento em `usuarios`.
 * @param {Object} dadosAtualizados
 * @param {Object|null} [usuario=null]
 * @param {Object|null} [snapshotAnterior=null]
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function atualizarDadosMembro(
  uid,
  dadosAtualizados,
  usuario = null,
  snapshotAnterior = null
) {
  try {
    if (!podeGerenciarEquipe(usuario)) {
      return { sucesso: false, erro: 'Apenas administradores podem alterar membros.' };
    }

    if (!uid) return { sucesso: false, erro: 'Membro não identificado.' };

    const userRef = doc(db, COLECAO_USUARIOS, uid);
    let antes = snapshotAnterior;

    if (!antes) {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        antes = { id: snap.id, ...snap.data() };
      }
    }

    const empresaId = resolverEmpresaId(antes?.empresaId, usuario);
    if (usuario && empresaId) {
      exigirContextoTenant(empresaId, usuario);
      if (antes) verificarPertencimentoTenant(antes, empresaId);
    }

    if (dadosAtualizados?.email !== undefined &&
        String(dadosAtualizados.email).trim().toLowerCase() !== String(antes?.email || '').trim().toLowerCase()) {
      return { sucesso: false, erro: 'O e-mail identifica a reserva global e não pode ser alterado nesta operação.' };
    }

    const roleCandidato =
      dadosAtualizados?.role !== undefined
        ? String(dadosAtualizados.role).trim().toLowerCase()
        : undefined;

    const payload = {
      ...(dadosAtualizados?.nome !== undefined
        ? { nome: String(dadosAtualizados.nome).trim() }
        : {}),
      ...(dadosAtualizados?.telefone !== undefined
        ? { telefone: String(dadosAtualizados.telefone).trim() }
        : {}),
      ...(dadosAtualizados?.cargo !== undefined
        ? { cargo: String(dadosAtualizados.cargo).trim() }
        : {}),
      ...(roleCandidato !== undefined && ROLES_VALIDOS.has(roleCandidato)
        ? { role: roleCandidato }
        : {}),
      superAdmin: false,
      atualizadoEm: serverTimestamp(),
    };

    const alteracoes = Object.fromEntries(
      Object.entries(payload).filter(([key]) => ['nome', 'telefone', 'cargo', 'role'].includes(key))
    );
    await solicitarMembroNoServidor({ action: 'updateMember', memberId: uid, ...alteracoes });

    return { sucesso: true };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Atalho para atualizar o papel (`role`) de um membro da equipe.
 *
 * @async
 * @param {string} uid
 * @param {string} novoRole
 * @param {Object|null} [usuario=null]
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function atualizarCargoMembro(uid, novoRole, usuario = null) {
  return atualizarDadosMembro(uid, { role: novoRole }, usuario);
}

/**
 * Ativa ou inativa a conta de um membro na equipe.
 *
 * @async
 * @param {string} uid
 * @param {boolean} ativo
 * @param {Object|null} [usuario=null]
 * @param {Object|null} [snapshotAnterior=null]
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function alternarStatusMembro(
  uid,
  ativo,
  usuario = null,
  snapshotAnterior = null
) {
  try {
    if (!podeGerenciarEquipe(usuario)) {
      return { sucesso: false, erro: 'Apenas administradores podem alterar o status de membros.' };
    }

    if (!uid) return { sucesso: false, erro: 'Membro não identificado.' };

    const userRef = doc(db, COLECAO_USUARIOS, uid);
    let antes = snapshotAnterior;

    if (!antes) {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        antes = { id: snap.id, ...snap.data() };
      }
    }

    const empresaId = resolverEmpresaId(antes?.empresaId, usuario);
    if (usuario && empresaId) {
      exigirContextoTenant(empresaId, usuario);
      if (antes) verificarPertencimentoTenant(antes, empresaId);
    }

    const proximoEstado = Boolean(ativo);
    await solicitarMembroNoServidor({ action: 'setStatus', memberId: uid, ativo: proximoEstado });

    return { sucesso: true };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Busca negócios vinculados a um responsável dentro do tenant.
 *
 * @async
 * @param {string} empresaId
 * @param {Object|string} membroOuId
 * @returns {Promise<{sucesso: boolean, negocios: Array<Object>, erro?: string}>}
 */
export async function buscarNegociosPorResponsavel(empresaId, membroOuId) {
  try {
    const tenantId = resolverEmpresaId(empresaId);
    const membroId = typeof membroOuId === 'object' ? membroOuId?.id : membroOuId;
    const membroNome =
      typeof membroOuId === 'object' ? String(membroOuId?.nome || '').trim() : '';

    if (!tenantId || (!membroId && !membroNome)) {
      return { sucesso: true, negocios: [] };
    }

    const negociosRef = collection(db, COLECAO_NEGOCIOS);
    const consultas = [];

    if (membroId) {
      consultas.push(
        getDocs(
          query(
            negociosRef,
            where('empresaId', '==', tenantId),
            where('responsavelId', '==', membroId)
          )
        ),
        getDocs(
          query(
            negociosRef,
            where('empresaId', '==', tenantId),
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
            where('empresaId', '==', tenantId),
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
 * Redistribui em lote os negócios de um membro para outro responsável na mesma empresa.
 *
 * @async
 * @param {string} empresaId
 * @param {Object|string} membroOrigem
 * @param {Object} novoResponsavel
 * @param {Object|null} [usuario=null]
 * @returns {Promise<{sucesso: boolean, quantidade?: number, erro?: string}>}
 */
export async function redistribuirNegociosResponsavel(
  empresaId,
  membroOrigem,
  novoResponsavel,
  usuario = null
) {
  try {
    if (!podeGerenciarEquipe(usuario)) {
      return { sucesso: false, erro: 'Apenas administradores podem redistribuir negócios.' };
    }

    const tenantId = usuario
      ? exigirContextoTenant(empresaId, usuario)
      : resolverEmpresaId(empresaId);
    const origemId = typeof membroOrigem === 'object' ? membroOrigem?.id : membroOrigem;
    if (!tenantId || !origemId || !novoResponsavel?.id) {
      return { sucesso: false, erro: 'Selecione um novo responsável válido.' };
    }

    if (origemId === novoResponsavel.id) {
      return { sucesso: false, erro: 'Escolha um responsável diferente do atual.' };
    }

    const busca = await buscarNegociosPorResponsavel(tenantId, membroOrigem);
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
        atualizadoEm: serverTimestamp(),
      });
    });

    await batch.commit();

    await registrarAuditoria({
      empresaId: tenantId,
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
 * Remove um membro da equipe caso não possua negócios atribuídos pendentes.
 *
 * @async
 * @param {string} uid
 * @param {string} [empresaId='']
 * @param {Object|null} [membroObj=null]
 * @param {Object|null} [usuario=null]
 * @returns {Promise<{sucesso: boolean, bloqueadoPorNegocios?: boolean, quantidade?: number, erro?: string}>}
 */
export async function removerMembroEquipe(
  uid,
  empresaId = '',
  membroObj = null,
  usuario = null
) {
  try {
    if (!podeGerenciarEquipe(usuario)) {
      return { sucesso: false, erro: 'Apenas administradores podem remover membros.' };
    }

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

    const empresaAlvo = resolverEmpresaId(empresaId || antes?.empresaId, usuario);
    if (usuario && empresaAlvo) {
      exigirContextoTenant(empresaAlvo, usuario);
      if (antes) verificarPertencimentoTenant(antes, empresaAlvo);
    }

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

    await solicitarMembroNoServidor({ action: 'retireMember', memberId: uid });

    return { sucesso: true };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Registra uma solicitação pendente de desbloqueio de conta para o usuário.
 *
 * @async
 * @param {Object} params
 * @param {string} params.usuarioId - UID do usuário solicitante.
 * @param {string} [params.nome] - Nome do usuário solicitante.
 * @param {string} [params.email] - E-mail do usuário solicitante.
 * @param {string} params.empresaId - ID da empresa vinculada.
 * @param {string} [params.mensagem] - Justificativa opcional (limitada a 500 caracteres).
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
    const tenantId = resolverEmpresaId(empresaId);
    if (!usuarioId || !tenantId) {
      return { sucesso: false, erro: 'Dados da conta ou empresa não identificados.' };
    }

    const mensagemLimpa = String(mensagem || '').trim().slice(0, 500);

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
      empresaId: tenantId,
      mensagem: mensagemLimpa,
      status: 'pendente',
      criadoEm: serverTimestamp(),
    });

    return { sucesso: true, jaPendente: false, id: docRef.id };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Escuta em tempo real as solicitações pendentes de desbloqueio da empresa.
 *
 * @param {string} empresaId
 * @param {(lista: Array<Object>) => void} callback
 * @returns {() => void}
 */
export function escutarSolicitacoesDesbloqueio(empresaId, callback) {
  const tenantId = resolverEmpresaId(empresaId);
  if (!tenantId || typeof callback !== 'function') return () => { };
  const solicitacoesRef = collection(db, COLECAO_SOLICITACOES);
  const q = query(
    solicitacoesRef,
    where('empresaId', '==', tenantId),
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
 * Aprova uma solicitação de desbloqueio e reativa a conta do usuário.
 *
 * @async
 * @param {string} solicitacaoId
 * @param {string} usuarioId
 * @param {Object|null} [usuario=null]
 * @param {Object|null} [solicitacaoObj=null]
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function aprovarSolicitacaoDesbloqueio(
  solicitacaoId,
  usuarioId,
  usuario = null,
  solicitacaoObj = null
) {
  try {
    if (!podeGerenciarEquipe(usuario)) {
      return { sucesso: false, erro: 'Apenas administradores podem aprovar desbloqueios.' };
    }
    if (!solicitacaoId || !usuarioId) {
      return { sucesso: false, erro: 'Solicitação ou usuário não identificado.' };
    }
    void solicitacaoObj;
    const resposta = await solicitarMembroNoServidor({ action: 'approveUnlock', solicitacaoId });
    return { sucesso: resposta.sucesso === true };
  } catch (error) {
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Recusa uma solicitação de desbloqueio de conta.
 *
 * @async
 * @param {string} solicitacaoId
 * @param {Object|null} [usuario=null]
 * @param {Object|null} [solicitacaoObj=null]
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function recusarSolicitacaoDesbloqueio(
  solicitacaoId,
  usuario = null,
  solicitacaoObj = null
) {
  try {
    if (!podeGerenciarEquipe(usuario)) {
      return { sucesso: false, erro: 'Apenas administradores podem recusar desbloqueios.' };
    }

    if (!solicitacaoId) {
      return { sucesso: false, erro: 'Solicitação não identificada.' };
    }

    const solRef = doc(db, COLECAO_SOLICITACOES, solicitacaoId);
    const solSnap = await getDoc(solRef);
    const dadosSolicitacao =
      solicitacaoObj || (solSnap.exists() ? solSnap.data() : null);

    const empresaId = resolverEmpresaId(dadosSolicitacao?.empresaId, usuario);
    if (usuario && empresaId) {
      exigirContextoTenant(empresaId, usuario);
      if (dadosSolicitacao) verificarPertencimentoTenant(dadosSolicitacao, empresaId);
    }

    await updateDoc(solRef, {
      status: 'recusada',
      resolvidoEm: serverTimestamp(),
    });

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
