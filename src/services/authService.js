/**
 * @fileoverview Serviço de autenticação, cadastro de contas/empresas e alteração de senha
 * do Nexus CRM via Firebase Auth, endpoint Admin SDK e Firestore.
 *
 * Responsabilidades:
 * - Criar conta no Firebase Auth e provisionar nova empresa + perfil inicial em `empresas` e `usuarios`.
 * - Concluir o aceite de convites via endpoint autenticado (`/api/aceitar-convite`) com Admin SDK.
 * - Reautenticar e atualizar a senha do usuário autenticado.
 *
 * @module services/authService
 */

import { auth, db } from '@/firebase-config';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  signOut,
} from 'firebase/auth';
import {
  collection,
  doc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';
import toast from 'react-hot-toast';

/**
 * Expressão regular básica para validação de formato de e-mail.
 * @type {RegExp}
 */
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
      erro: dados?.erro || 'convite_invalido',
      mensagem: dados?.mensagem || 'Não foi possível validar o convite.',
    };
  }

  return { sucesso: true };
}

/**
 * Cria uma conta de usuário no Firebase Auth e provisiona seu perfil no Firestore
 * ou conclui o aceite de convite no servidor com Admin SDK.
 *
 * Em caso de erro no provisionamento ou aceite de convite, reverte o usuário
 * recém-criado no Firebase Auth.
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

  try {
    const userCredential = await createUserWithEmailAndPassword(auth, emailLimpo, senha);
    const user = userCredential.user;

    try {
      // Quando há token de convite explícito na URL, prioriza o aceite de convite no servidor.
      if (tokenLimpo) {
        const conviteRes = await aceitarConviteNoServidor(user, nomeLimpo, tokenLimpo);
        if (!conviteRes.sucesso) {
          throw new Error(conviteRes.mensagem || 'Convite inválido ou expirado.');
        }
        return { sucesso: true };
      }

      // Sem token explícito: se houver nome de empresa informado, provisiona nova empresa.
      // Caso o nome da empresa esteja vazio, tenta verificar convite pendente por e-mail no servidor.
      if (!empresaLimpa) {
        const conviteRes = await aceitarConviteNoServidor(user, nomeLimpo, '');
        if (!conviteRes.sucesso) {
          throw new Error(conviteRes.mensagem || 'Informe o nome da empresa para criar uma nova conta.');
        }
        return { sucesso: true };
      }

      const empresaRef = doc(collection(db, 'empresas'));
      const empresaId = empresaRef.id;

      await setDoc(empresaRef, {
        nome: empresaLimpa,
        responsavel: nomeLimpo,
        segmento: segmentoFinal,
        ownerId: user.uid,
        criadoPor: user.uid,
        dataCriacao: serverTimestamp(),
      });

      const usuarioRef = doc(db, 'usuarios', user.uid);
      await setDoc(usuarioRef, {
        email: user.email || emailLimpo,
        nome: nomeLimpo,
        empresaId,
        role: 'admin',
        superAdmin: false,
        ativo: true,
        dataCriacao: serverTimestamp(),
      });

      return { sucesso: true };
    } catch (innerError) {
      console.error('Erro ao provisionar conta/convite, revertendo usuário Auth:', innerError.message);
      try {
        await user.delete();
      } catch (deleteError) {
        console.error('Erro ao reverter usuário do Auth:', deleteError.message);
      }
      return {
        sucesso: false,
        erro: innerError.code || 'provision_error',
        mensagem: innerError.message || 'Erro ao concluir cadastro. Tente novamente.',
      };
    }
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