/**
 * @fileoverview Serviço de autenticação, cadastro de contas/empresas e alteração de senha
 * do Nexus CRM via Firebase Authentication e endpoints serverless.
 *
 * Responsabilidades:
 * - Criar contas Auth, verificar e-mail e solicitar provisionamento público pelo backend.
 * - Concluir o aceite de convites via endpoint autenticado (`/api/aceitar-convite`) com Admin SDK.
 * - Reautenticar e atualizar a senha do usuário autenticado.
 *
 * @module services/authService
 */

import { auth } from '@/firebase-config';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  reload,
  reauthenticateWithCredential,
  sendEmailVerification,
  updateProfile,
  updatePassword,
  signOut,
} from 'firebase/auth';
import toast from 'react-hot-toast';

/**
 * Expressão regular básica para validação de formato de e-mail.
 * @type {RegExp}
 */
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CADASTRO_PENDENTE_PREFIXO = 'nexus:cadastro-publico:v1:';
const INTERVALO_REENVIO_VERIFICACAO_MS = 60_000;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{16,128}$/;
const ONBOARDING_STATES = new Set([
  'owner_ready',
  'email_verification_required',
  'invite_required',
  'pending_authorization',
  'already_provisioned',
  'blocked',
  'review_required',
]);
const retomadasEmMemoria = new Map();
const verificacoesEmCurso = new Set();
const reenviosRetomada = new Map();
const CODIGOS_LIMITE_VERIFICACAO = new Set(['auth/too-many-requests', 'auth/quota-exceeded']);

function chaveCadastroPendente(uid) {
  return `${CADASTRO_PENDENTE_PREFIXO}${encodeURIComponent(uid)}`;
}

function gerarChaveIdempotencia() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('Não foi possível gerar uma chave segura de idempotência.');
}

function validarCadastroPendente(valor, uid) {
  if (!valor || valor.uid !== uid || typeof valor.nome !== 'string' ||
      typeof valor.nomeEmpresa !== 'string' || typeof valor.segmento !== 'string' ||
      !IDEMPOTENCY_KEY_REGEX.test(String(valor.idempotencyKey || ''))) {
    return null;
  }
  return {
    uid,
    nome: valor.nome,
    nomeEmpresa: valor.nomeEmpresa,
    segmento: valor.segmento,
    idempotencyKey: valor.idempotencyKey,
    verificacaoEnviadaEm: Number(valor.verificacaoEnviadaEm) || 0,
  };
}

/** Retorna somente os dados pendentes associados ao UID autenticado. */
export function obterCadastroPendente(uid) {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const valor = window.localStorage.getItem(chaveCadastroPendente(uid));
    return valor ? validarCadastroPendente(JSON.parse(valor), uid) : null;
  } catch {
    return null;
  }
}

function salvarCadastroPendente(cadastro) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    window.localStorage.setItem(chaveCadastroPendente(cadastro.uid), JSON.stringify(cadastro));
    return true;
  } catch {
    return false;
  }
}

function removerCadastroPendente(uid) {
  try {
    if (typeof window !== 'undefined') window.localStorage.removeItem(chaveCadastroPendente(uid));
  } catch {
    // O resultado do backend continua válido; a chave persistida permite retry idempotente.
  }
}

function obterRetomadaAutenticada(user, dados = {}) {
  const uid = String(user?.uid || '').trim();
  if (!uid) return null;
  const persistida = obterCadastroPendente(uid);
  if (persistida) {
    retomadasEmMemoria.set(uid, persistida);
    return persistida;
  }
  const emMemoria = retomadasEmMemoria.get(uid);
  if (emMemoria) return emMemoria;

  const nome = String(dados.nome || '').trim();
  const nomeEmpresa = String(dados.nomeEmpresa || '').trim();
  const segmento = String(dados.segmento || 'Outros').trim() || 'Outros';
  if (!nome || !nomeEmpresa || nome.length > 160 || nomeEmpresa.length > 160 || segmento.length > 100) {
    return null;
  }
  let idempotencyKey;
  try {
    idempotencyKey = gerarChaveIdempotencia();
  } catch {
    return null;
  }
  const cadastro = { uid, nome, nomeEmpresa, segmento, idempotencyKey, verificacaoEnviadaEm: 0 };
  retomadasEmMemoria.set(uid, cadastro);
  salvarCadastroPendente(cadastro);
  return cadastro;
}

function erroEstadoOnboarding(status) {
  const mensagens = {
    email_verification_required: 'Confirme o e-mail antes de concluir o cadastro.',
    invite_required: 'Esta identidade deve entrar por um convite empresarial.',
    pending_authorization: 'O cadastro aguarda uma autorização administrativa.',
    blocked: 'Esta identidade não pode iniciar o cadastro empresarial.',
    review_required: 'O estado da identidade requer revisão antes de continuar.',
  };
  return {
    sucesso: false,
    estado: status,
    status: status === 'email_verification_required' ? 403 : 409,
    erro: `onboarding_${status}`,
    mensagem: mensagens[status] || 'O cadastro empresarial não está disponível para esta identidade.',
  };
}

/** Consulta a elegibilidade da sessão atual sem usar cache compartilhado. */
export async function consultarOnboardingStatus(user, { signal } = {}) {
  if (!user?.uid || typeof user.getIdToken !== 'function') {
    return { sucesso: false, status: 401, erro: 'sessao_ausente', mensagem: 'Entre novamente para continuar.' };
  }
  const consultar = async (forcarRenovacao) => {
    if (!sessaoAtual(user)) return null;
    const idToken = await user.getIdToken(forcarRenovacao);
    if (!sessaoAtual(user)) return null;
    const resposta = await fetch('/api/onboarding-status', {
      method: 'GET',
      cache: 'no-store',
      signal,
      headers: { Authorization: `Bearer ${idToken}` },
    });
    const dados = await resposta.json().catch(() => ({}));
    return { resposta, dados };
  };

  try {
    let resultado = await consultar(false);
    if (resultado?.resposta.status === 401) resultado = await consultar(true);
    if (!resultado || !sessaoAtual(user)) return erroSessaoDivergente();
    if (!resultado.resposta.ok) {
      return {
        sucesso: false,
        status: resultado.resposta.status,
        erro: resultado.dados?.error || 'elegibilidade_indisponivel',
        mensagem: 'Não foi possível validar o estado do cadastro agora.',
      };
    }
    const estado = ONBOARDING_STATES.has(resultado.dados?.status)
      ? resultado.dados.status
      : 'review_required';
    return { sucesso: true, status: 200, estado };
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    return { sucesso: false, erro: 'falha_rede', mensagem: 'Não foi possível consultar o cadastro agora.' };
  }
}

function sessaoAtual(user) {
  return Boolean(user?.uid) && auth.currentUser === user;
}

function erroSessaoDivergente() {
  return { sucesso: false, status: 401, erro: 'sessao_divergente', mensagem: 'A sessão mudou. Entre novamente.' };
}

function chaveReenvioRetomada(uid) {
  return `nexus:verificacao-retomada:v1:${encodeURIComponent(uid)}`;
}

export function obterEsperaVerificacaoRetomada(uid) {
  if (!uid) return 0;
  let ate = reenviosRetomada.get(uid) || 0;
  try {
    const salvo = Number(globalThis.window?.localStorage.getItem(chaveReenvioRetomada(uid)));
    if (Number.isFinite(salvo)) ate = Math.max(ate, salvo);
  } catch { /* O intervalo continua valendo nesta aba em memória. */ }
  const esperaMs = Math.max(0, Math.min(INTERVALO_REENVIO_VERIFICACAO_MS, ate - Date.now()));
  if (!esperaMs) reenviosRetomada.delete(uid);
  return esperaMs;
}

function pausarVerificacaoRetomada(uid) {
  const ate = Date.now() + INTERVALO_REENVIO_VERIFICACAO_MS;
  reenviosRetomada.set(uid, ate);
  try {
    globalThis.window?.localStorage.setItem(chaveReenvioRetomada(uid), String(ate));
  } catch { /* O intervalo continua valendo nesta aba em memória. */ }
}

/** Solicita o código OOB para a sessão elegível, independentemente de rascunho de cadastro. */
export async function solicitarVerificacaoRetomada(user) {
  if (!sessaoAtual(user)) return erroSessaoDivergente();
  const { uid } = user;
  if (verificacoesEmCurso.has(uid)) return { sucesso: false, erro: 'envio_em_andamento' };
  const esperaMs = obterEsperaVerificacaoRetomada(uid);
  if (esperaMs > 0) return { sucesso: false, erro: 'aguarde_reenvio', esperaMs };

  verificacoesEmCurso.add(uid);
  try {
    const elegibilidade = await consultarOnboardingStatus(user);
    if (!sessaoAtual(user)) return erroSessaoDivergente();
    if (!elegibilidade.sucesso) return elegibilidade;
    if (elegibilidade.estado !== 'email_verification_required') return erroEstadoOnboarding(elegibilidade.estado);
    await reload(user);
    if (!sessaoAtual(user)) return erroSessaoDivergente();
    if (user.emailVerified === true) return { sucesso: true, jaVerificado: true };

    await sendEmailVerification(user);
    pausarVerificacaoRetomada(uid);
    return sessaoAtual(user) ? { sucesso: true, enviado: true } : erroSessaoDivergente();
  } catch (error) {
    const limitado = CODIGOS_LIMITE_VERIFICACAO.has(error?.code);
    if (limitado) pausarVerificacaoRetomada(uid);
    if (!sessaoAtual(user)) return erroSessaoDivergente();
    return limitado
      ? { sucesso: false, erro: 'limite_verificacao', mensagem: 'O Firebase limitou as solicitações. Aguarde antes de tentar novamente.' }
      : { sucesso: false, erro: 'falha_envio_verificacao', mensagem: 'Não foi possível enviar a confirmação. Verifique a conexão e tente novamente.' };
  } finally {
    verificacoesEmCurso.delete(uid);
  }
}

/** Recarrega a identidade e renova o token antes de consultar o onboarding após a confirmação. */
export async function atualizarVerificacaoRetomada(user) {
  if (!sessaoAtual(user)) return erroSessaoDivergente();
  try {
    await reload(user);
    if (!sessaoAtual(user)) return erroSessaoDivergente();
    const emailVerificado = user.emailVerified === true;
    if (emailVerificado) await user.getIdToken(true);
    return sessaoAtual(user) ? { sucesso: true, emailVerificado } : erroSessaoDivergente();
  } catch {
    if (!sessaoAtual(user)) return erroSessaoDivergente();
    return { sucesso: false, erro: 'falha_verificacao', mensagem: 'Não foi possível atualizar a confirmação. Tente novamente.' };
  }
}

/**
 * Retoma o cadastro empresarial de uma identidade Auth existente.
 * Este caminho nunca chama createUserWithEmailAndPassword.
 */
export async function retomarCadastroEmpresarial(user, dados = {}) {
  if (!sessaoAtual(user)) return erroSessaoDivergente();
  const uid = user.uid;
  const cadastro = obterRetomadaAutenticada(user, dados);
  if (!cadastro) return { sucesso: false, status: 400, erro: 'dados_invalidos', mensagem: 'Informe nome e empresa válidos.' };

  try {
    await reload(user);
    if (!sessaoAtual(user)) return erroSessaoDivergente();
    if (user.emailVerified !== true) {
      return { sucesso: false, status: 403, erro: 'email_nao_verificado', estado: 'email_verification_required', mensagem: 'Confirme o e-mail antes de concluir o cadastro.' };
    }

    const elegibilidade = await consultarOnboardingStatus(user);
    if (!elegibilidade.sucesso) return elegibilidade;
    if (elegibilidade.estado === 'already_provisioned') {
      retomadasEmMemoria.delete(uid);
      removerCadastroPendente(uid);
      return { sucesso: true, jaProvisionado: true };
    }
    if (elegibilidade.estado !== 'owner_ready') return erroEstadoOnboarding(elegibilidade.estado);

    const idToken = await user.getIdToken(true);
    if (!sessaoAtual(user)) return erroSessaoDivergente();
    const resposta = await fetch('/api/provisionar-empresa', {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        'Idempotency-Key': cadastro.idempotencyKey,
      },
      body: JSON.stringify({ nome: cadastro.nome, nomeEmpresa: cadastro.nomeEmpresa, segmento: cadastro.segmento }),
    });
    const dadosResposta = await resposta.json().catch(() => ({}));
    if (!sessaoAtual(user)) return erroSessaoDivergente();
    const empresaId = typeof dadosResposta?.empresaId === 'string' ? dadosResposta.empresaId.trim() : '';
    const confirmado = dadosResposta?.sucesso === true && dadosResposta?.estado === 'concluido' && empresaId;
    const concluido = (resposta.status === 201 && confirmado && dadosResposta?.repetido === false) ||
      (resposta.status === 200 && confirmado && dadosResposta?.repetido === true);
    if (concluido) {
      retomadasEmMemoria.delete(uid);
      removerCadastroPendente(uid);
      return { sucesso: true, empresaId, repetido: resposta.status === 200 };
    }
    return {
      sucesso: false,
      status: resposta.status,
      erro: dadosResposta?.erro || 'provisionamento_nao_confirmado',
      mensagem: dadosResposta?.mensagem || 'O servidor não confirmou o provisionamento. Seus dados foram preservados.',
    };
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    return { sucesso: false, erro: 'falha_rede', mensagem: 'Não foi possível confirmar o provisionamento. A mesma chave será reutilizada.' };
  }
}

export function obterEsperaReenvioVerificacao(uid) {
  const cadastro = obterCadastroPendente(uid);
  if (!cadastro?.verificacaoEnviadaEm) return 0;
  return Math.max(0, INTERVALO_REENVIO_VERIFICACAO_MS - (Date.now() - cadastro.verificacaoEnviadaEm));
}

/**
 * Envia o ID token do utilizador autenticado para o endpoint `/api/aceitar-convite`
 * validar e concluir o vínculo ao tenant com Admin SDK.
 *
 * @async
 * @param {import('firebase/auth').User} user - Utilizador recém-criado no Firebase Auth.
 * @param {string} nomeResponsavel - Nome completo do utilizador.
 * @param {string} [tokenConvite=''] - Token do link de convite, quando presente.
 * @returns {Promise<{sucesso: boolean, erro?: string, mensagem?: string}>}
 */
async function aceitarConviteNoServidor(user, nomeResponsavel, tokenConvite = '') {
  const idToken = await user.getIdToken(true);
  const resposta = await fetch('/api/aceitar-convite', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      nome: nomeResponsavel,
      tokenConvite,
    }),
  });

  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok || !dados?.sucesso) {
    return {
      sucesso: false,
      status: resposta.status,
      erro: dados?.erro || 'convite_invalido',
      mensagem: dados?.mensagem || 'Não foi possível validar o convite.',
    };
  }

  return { sucesso: true };
}

/** Atualiza o estado Auth e retoma um aceite usando o token presente no link. */
export async function retomarAceiteConvite(user, nomeResponsavel, tokenConvite) {
  const token = String(tokenConvite || '').trim();
  const nome = String(nomeResponsavel || user?.displayName || '').trim();
  if (!user?.uid || !token) {
    return { sucesso: false, erro: 'convite_ou_sessao_ausente', mensagem: 'Entre e abra novamente o link do convite.' };
  }
  try {
    await reload(user);
    if (!user.emailVerified) {
      try {
        await sendEmailVerification(user);
      } catch {
        return { sucesso: false, etapa: 'verificacao', emailVerificado: false, mensagem: 'Não foi possível enviar o link agora. Sua conta foi preservada; tente novamente mais tarde.' };
      }
      return { sucesso: true, etapa: 'verificacao', emailVerificado: false };
    }
    if (!nome || nome.length > 160) {
      return { sucesso: false, erro: 'nome_obrigatorio', mensagem: 'Informe seu nome para concluir o aceite.' };
    }
    const resultado = await aceitarConviteNoServidor(user, nome, token);
    return resultado.sucesso
      ? { sucesso: true, convite: true }
      : { ...resultado, mensagem: resultado.mensagem || 'Não foi possível concluir o aceite. Seus dados foram preservados para uma nova tentativa.' };
  } catch {
    return { sucesso: false, erro: 'falha_rede', mensagem: 'Não foi possível confirmar o aceite. Reabra este link e tente novamente; sua conta foi preservada.' };
  }
}

async function prepararCadastroPublico(user, dados) {
  const existente = obterCadastroPendente(user.uid);
  if (existente) {
    return { sucesso: true, etapa: 'verificacao', emailVerificado: user.emailVerified === true, cadastro: existente };
  }

  let cadastro;
  try {
    cadastro = {
      uid: user.uid,
      nome: dados.nome,
      nomeEmpresa: dados.nomeEmpresa,
      segmento: dados.segmento,
      idempotencyKey: gerarChaveIdempotencia(),
      verificacaoEnviadaEm: 0,
    };
  } catch {
    return {
      sucesso: false,
      erro: 'chave_indisponivel',
      mensagem: 'Não foi possível preparar a retomada segura do cadastro. Tente novamente neste navegador.',
    };
  }

  if (!salvarCadastroPendente(cadastro)) {
    return {
      sucesso: false,
      erro: 'persistencia_indisponivel',
      mensagem: 'Não foi possível salvar os dados mínimos para retomar o cadastro. Ative o armazenamento deste navegador e tente novamente.',
    };
  }

  if (!user.emailVerified) {
    try {
      await sendEmailVerification(user);
      cadastro.verificacaoEnviadaEm = Date.now();
      salvarCadastroPendente(cadastro);
    } catch (error) {
      return {
        sucesso: false,
        etapa: 'verificacao',
        cadastro,
        erro: error?.code || 'falha_envio_verificacao',
        mensagem: 'A conta foi criada, mas o e-mail de verificação não foi enviado. Tente reenviar em instantes.',
      };
    }
  }

  return { sucesso: true, etapa: 'verificacao', emailVerificado: user.emailVerified === true, cadastro };
}

/** Reenvia o e-mail somente após o intervalo local de proteção. */
export async function reenviarEmailVerificacao(user) {
  if (!user?.uid) {
    return { sucesso: false, erro: 'sessao_ausente', mensagem: 'Entre novamente para continuar o cadastro.' };
  }
  const cadastro = obterCadastroPendente(user.uid);
  if (!cadastro) {
    return { sucesso: false, erro: 'cadastro_pendente_ausente', mensagem: 'Não foi possível recuperar os dados deste cadastro.' };
  }

  try {
    await reload(user);
    if (user.emailVerified) return { sucesso: true, jaVerificado: true };
    const esperaMs = obterEsperaReenvioVerificacao(user.uid);
    if (esperaMs > 0) return { sucesso: false, erro: 'aguarde_reenvio', esperaMs };
    await sendEmailVerification(user);
    cadastro.verificacaoEnviadaEm = Date.now();
    salvarCadastroPendente(cadastro);
    return { sucesso: true, reenviado: true };
  } catch (error) {
    return {
      sucesso: false,
      erro: error?.code || 'falha_envio_verificacao',
      mensagem: 'Não foi possível reenviar o e-mail agora. Tente novamente mais tarde.',
    };
  }
}

/** Confirma a verificação atualizada e chama o backend com o mesmo payload e chave. */
export async function concluirProvisionamentoPublico(user) {
  if (!user?.uid) {
    return { sucesso: false, status: 401, erro: 'sessao_ausente', mensagem: 'Entre novamente para continuar o cadastro.' };
  }
  const cadastro = obterCadastroPendente(user.uid);
  if (!cadastro) {
    return { sucesso: false, erro: 'cadastro_pendente_ausente', mensagem: 'Não foi possível recuperar os dados deste cadastro.' };
  }

  try {
    await reload(user);
    if (!user.emailVerified) {
      return {
        sucesso: false,
        status: 403,
        erro: 'email_nao_verificado',
        mensagem: 'Confirme o e-mail antes de continuar.',
      };
    }

    const idToken = await user.getIdToken(true);
    const resposta = await fetch('/api/provisionar-empresa', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        'Idempotency-Key': cadastro.idempotencyKey,
      },
      body: JSON.stringify({
        nome: cadastro.nome,
        nomeEmpresa: cadastro.nomeEmpresa,
        segmento: cadastro.segmento,
      }),
    });
    const dados = await resposta.json().catch(() => ({}));
    const empresaId = typeof dados?.empresaId === 'string' ? dados.empresaId.trim() : '';
    const confirmado = dados?.sucesso === true && dados?.estado === 'concluido' && empresaId;
    const criacaoConfirmada = resposta.status === 201 && confirmado && dados?.repetido === false;
    const retryConfirmado = resposta.status === 200 && confirmado && dados?.repetido === true;

    if (criacaoConfirmada || retryConfirmado) {
      removerCadastroPendente(user.uid);
      return { sucesso: true, empresaId, repetido: retryConfirmado };
    }

    return {
      sucesso: false,
      status: resposta.status,
      erro: dados?.erro || 'provisionamento_nao_confirmado',
      mensagem: dados?.mensagem || 'Não foi possível confirmar o provisionamento. Seus dados foram preservados para nova tentativa.',
    };
  } catch {
    return {
      sucesso: false,
      erro: 'falha_rede',
      mensagem: 'Não foi possível confirmar a resposta do servidor. Tente novamente; a mesma chave será reutilizada.',
    };
  }
}

/**
 * Cria a conta Auth e inicia verificação para cadastro público; convites continuam
 * sendo concluídos pelo endpoint Admin SDK existente.
 *
 * @async
 * @param {string} nomeEmpresa - Nome da empresa (obrigatório quando não há convite/token).
 * @param {string} nomeResponsavel - Nome completo do usuário/responsável.
 * @param {string} segmento - Segmento de atuação da empresa (padrão: `'Outros'`).
 * @param {string} email - E-mail de acesso do usuário.
 * @param {string} senha - Senha de acesso (mínimo de 6 caracteres).
 * @param {string} [tokenConvite=''] - Token opcional do link de convite.
 * @returns {Promise<{sucesso: boolean, code?: string, erro?: string, emailJaCadastrado?: boolean, mensagem?: string}>}
 */
export async function criarContaComEmpresa(
  nomeEmpresa,
  nomeResponsavel,
  segmento,
  email,
  senha,
  tokenConvite = ''
) {
  const emailLimpo = String(email || '').trim().toLowerCase();
  const nomeLimpo = String(nomeResponsavel || '').trim();
  const empresaLimpa = String(nomeEmpresa || '').trim();
  const segmentoFinal = String(segmento || '').trim() || 'Outros';
  const tokenLimpo = String(tokenConvite || '').trim();

  if (!emailLimpo || !EMAIL_REGEX.test(emailLimpo)) {
    return {
      sucesso: false,
      erro: 'auth/invalid-email',
      mensagem: 'Informe um endereço de e-mail válido.',
    };
  }

  if (!senha || String(senha).length < 6) {
    return {
      sucesso: false,
      erro: 'auth/weak-password',
      mensagem: 'A senha é muito fraca. Use pelo menos 6 caracteres.',
    };
  }

  if (!nomeLimpo) {
    return {
      sucesso: false,
      erro: 'nome_obrigatorio',
      mensagem: 'Informe o seu nome completo.',
    };
  }

  if (!tokenLimpo && !empresaLimpa) {
    return {
      sucesso: false,
      erro: 'empresa_obrigatoria',
      mensagem: 'Informe o nome da empresa para criar uma nova conta.',
    };
  }
  if (!tokenLimpo && (nomeLimpo.length > 160 || empresaLimpa.length > 160 || segmentoFinal.length > 100)) {
    return {
      sucesso: false,
      erro: 'dados_invalidos',
      mensagem: 'O nome deve ter até 160 caracteres e o nome da empresa até 160 caracteres.',
    };
  }

  try {
    if (tokenLimpo) {
      let conviteUser = auth.currentUser;
      if (conviteUser && String(conviteUser.email || '').trim().toLowerCase() !== emailLimpo) {
        return { sucesso: false, erro: 'conta_autenticada_diferente', mensagem: 'Saia da sessão atual antes de usar outra conta.' };
      }
      if (!conviteUser) conviteUser = (await createUserWithEmailAndPassword(auth, emailLimpo, senha)).user;
      if (nomeLimpo && conviteUser.displayName !== nomeLimpo) {
        try { await updateProfile(conviteUser, { displayName: nomeLimpo }); } catch {
          // O nome pode ser informado novamente ao retomar; a identidade Auth continua preservada.
        }
      }
      const resultado = await retomarAceiteConvite(conviteUser, nomeLimpo, tokenLimpo);
      return resultado.etapa === 'verificacao'
        ? { ...resultado, etapa: 'verificacao_convite' }
        : resultado;
    }

    let user = auth.currentUser;
    if (user && String(user.email || '').trim().toLowerCase() !== emailLimpo) {
      return {
        sucesso: false,
        erro: 'conta_autenticada_diferente',
        mensagem: 'Saia da sessão atual antes de iniciar outro cadastro.',
      };
    }
    if (!user) user = (await createUserWithEmailAndPassword(auth, emailLimpo, senha)).user;

    return prepararCadastroPublico(user, {
      nome: nomeLimpo,
      nomeEmpresa: empresaLimpa,
      segmento: segmentoFinal,
    });
  } catch (error) {
    console.error('Erro ao criar conta:', error.code || error.message);
    const code = error?.code || '';

    if (code === 'auth/email-already-in-use') {
      return {
        sucesso: false,
        code,
        emailJaCadastrado: true,
        erro: code,
        mensagem: 'Este e-mail já está cadastrado. Tente fazer login ou recuperar a senha.',
      };
    }

    if (code === 'auth/weak-password') {
      return {
        sucesso: false,
        code,
        erro: code,
        mensagem: 'A senha é muito fraca. Use pelo menos 6 caracteres.',
      };
    }

    if (code === 'auth/invalid-email') {
      return {
        sucesso: false,
        code,
        erro: code,
        mensagem: 'Informe um endereço de e-mail válido.',
      };
    }

    return {
      sucesso: false,
      code,
      erro: code || error.message,
      mensagem: 'Erro ao criar conta. Verifique os dados e tente novamente.',
    };
  }
}

/**
 * Reautentica o usuário atual, altera sua senha no Firebase Auth e encerra a sessão
 * para exigir novo login com as credenciais atualizadas.
 *
 * @async
 * @param {string} senhaAtual - Senha atual do usuário autenticado.
 * @param {string} novaSenha - Nova senha desejada (mínimo de 6 caracteres).
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function alterarSenha(senhaAtual, novaSenha) {
  const user = auth.currentUser;

  if (!user) {
    toast.error('Usuário não autenticado.');
    return { sucesso: false, erro: 'Usuário não autenticado' };
  }

  if (!novaSenha || String(novaSenha).length < 6) {
    toast.error('A nova senha deve ter pelo menos 6 caracteres.');
    return { sucesso: false, erro: 'Senha muito curta' };
  }

  try {
    const credential = EmailAuthProvider.credential(user.email, senhaAtual);
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, novaSenha);
    await signOut(auth);

    toast.success('Senha alterada com sucesso! Faça login novamente.');
    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao alterar senha:', error.code || error.message);

    if (error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential') {
      toast.error('A senha atual está incorreta.');
      return { sucesso: false, erro: 'Senha atual incorreta' };
    }

    toast.error('Erro ao alterar senha: ' + error.message);
    return { sucesso: false, erro: error.message };
  }
}
