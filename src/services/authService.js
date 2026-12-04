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
  query,
  where,
  getDocs,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import toast from 'react-hot-toast';

const ROLES_CONVITE_PERMITIDOS = new Set(['vendedor', 'leitor']);

function conviteExpirado(dadosConvite = {}) {
  const expiraEm = dadosConvite.expiraEm;
  if (!expiraEm) return false;
  const ms =
    typeof expiraEm?.toMillis === 'function'
      ? expiraEm.toMillis()
      : typeof expiraEm?.seconds === 'number'
      ? expiraEm.seconds * 1000
      : new Date(expiraEm).getTime();
  return Number.isFinite(ms) && ms < Date.now();
}

export async function criarContaComEmpresa(nomeEmpresa, nomeResponsavel, segmento, email, senha) {
  const emailLimpo = String(email || '').trim().toLowerCase();
  const nomeLimpo = String(nomeResponsavel || '').trim();
  const empresaLimpa = String(nomeEmpresa || '').trim();
  const segmentoFinal = String(segmento || '').trim() || 'Outros';

  try {
    const userCredential = await createUserWithEmailAndPassword(auth, emailLimpo, senha);
    const user = userCredential.user;

    try {
      const convitesRef = collection(db, 'convites');
      const q = query(
        convitesRef,
        where('email', '==', emailLimpo),
        where('status', '==', 'pendente')
      );
      const snapshotConvite = await getDocs(q);

      if (!snapshotConvite.empty) {
        const conviteDoc = snapshotConvite.docs[0];
        const usuarioRef = doc(db, 'usuarios', user.uid);

        await runTransaction(db, async (tx) => {
          const snapAtual = await tx.get(conviteDoc.ref);
          if (!snapAtual.exists()) {
            throw new Error('Convite não encontrado.');
          }
          const dadosConvite = snapAtual.data() || {};
          if (dadosConvite.status !== 'pendente') {
            throw new Error('Este convite já foi utilizado ou cancelado.');
          }
          if (conviteExpirado(dadosConvite)) {
            throw new Error('Este convite expirou. Solicite um novo convite ao administrador.');
          }
          if (!dadosConvite.empresaId) {
            throw new Error('Convite sem empresa associada.');
          }

          const roleNormalizado = String(dadosConvite.role || 'vendedor').trim().toLowerCase();
          const roleSeguro = ROLES_CONVITE_PERMITIDOS.has(roleNormalizado)
            ? roleNormalizado
            : 'vendedor';

          tx.set(usuarioRef, {
            email: user.email || emailLimpo,
            nome: nomeLimpo,
            empresaId: dadosConvite.empresaId,
            role: roleSeguro,
            ativo: true,
            conviteId: conviteDoc.id,
            dataCriacao: serverTimestamp(),
          });

          tx.update(conviteDoc.ref, {
            status: 'aceito',
            aceitoPorUid: user.uid,
            aceitoEm: serverTimestamp(),
          });
        });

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
        ativo: true,
        dataCriacao: serverTimestamp(),
      });

      return { sucesso: true };
    } catch (innerError) {
      console.error('Erro ao provisionar perfil/empresa, revertendo usuário Auth:', innerError.message);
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

export async function alterarSenha(senhaAtual, novaSenha) {
  const user = auth.currentUser;

  if (!user) {
    toast.error('Usuário não autenticado.');
    return { sucesso: false, erro: 'Usuário não autenticado' };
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