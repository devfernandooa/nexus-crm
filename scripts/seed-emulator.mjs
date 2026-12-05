/**
 * @fileoverview Script utilitário para cadastrar o usuário administrador inicial
 * e o documento da empresa no Firebase Emulator Suite (Authentication e Firestore)
 * sem interferir no ambiente de produção.
 *
 * @module scripts/criar-admin-emulator
 */

import { initializeApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';

const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST_IP || '127.0.0.1';
const FIRESTORE_PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8080);
const AUTH_URL = process.env.FIREBASE_AUTH_EMULATOR_URL || 'http://127.0.0.1:9099';
const PROJECT_ID = process.env.VITE_FIREBASE_PROJECT_ID || 'nexus-c66e3';

const ADMIN_USUARIO = {
  nome: 'Fernando Almeida',
  email: 'devfernandooar@gmail.com',
  senha: 'senha123',
  role: 'admin',
  cargo: 'Administrador',
  telefone: '(75)99100-1001',
};

const EMPRESA_ID = 'agrotec-produtos-servicos-agropecuarios';

const DADOS_EMPRESA = {
  nome: 'Agrotec Produtos e serviços Agropecuarios EIRELI',
  razaoSocial: 'Agrotec Produtos e serviços Agropecuarios EIRELI',
  nomeFantasia: 'Agrotec Agropecuária',
  cnpj: '18.452.910/0001-64',
  telefone: '(75)3622-4810',
  email: 'contato@agrotecagro.com.br',
  cidade: 'Feira de Santana',
  estado: 'BA',
  endereco: 'Av. Presidente Dutra, 1450 - Centro, Feira de Santana - BA',
  etapasFunil: [
    { id: 'prospeccao', nome: 'Prospecção', tipo: 'aberto', cor: 'emerald' },
    { id: 'diagnostico', nome: 'Diagnóstico Técnico', tipo: 'aberto', cor: 'sky' },
    { id: 'proposta', nome: 'Proposta Comercial', tipo: 'aberto', cor: 'amber' },
    { id: 'ganho', nome: 'Ganho', tipo: 'ganho', cor: 'emerald' },
    { id: 'perdido', nome: 'Perdido', tipo: 'perdido', cor: 'rose' },
  ],
  atualizadoEm: serverTimestamp(),
};

const app = initializeApp({
  apiKey: 'demo-emulator-api-key',
  authDomain: `${PROJECT_ID}.firebaseapp.com`,
  projectId: PROJECT_ID,
  storageBucket: `${PROJECT_ID}.appspot.com`,
  appId: '1:000000000000:web:emulator',
});

const auth = getAuth(app);
const db = getFirestore(app);

connectAuthEmulator(auth, AUTH_URL, { disableWarnings: true });
connectFirestoreEmulator(db, FIRESTORE_HOST, FIRESTORE_PORT);

/**
 * Garante a existência da conta no Auth Emulator e retorna o `User` autenticado.
 *
 * @async
 * @returns {Promise<import('firebase/auth').User>} Usuário autenticado no emulador.
 */
async function obterOuCriarContaAdmin() {
  try {
    const cred = await createUserWithEmailAndPassword(
      auth,
      ADMIN_USUARIO.email,
      ADMIN_USUARIO.senha
    );
    await updateProfile(cred.user, { displayName: ADMIN_USUARIO.nome });
    return cred.user;
  } catch (erro) {
    if (erro?.code === 'auth/email-already-in-use') {
      const cred = await signInWithEmailAndPassword(
        auth,
        ADMIN_USUARIO.email,
        ADMIN_USUARIO.senha
      );
      return cred.user;
    }
    throw erro;
  }
}

/**
 * Cria o usuário administrador no Authentication Emulator e grava seu perfil
 * e empresa correspondente no Firestore Emulator.
 *
 * @async
 * @returns {Promise<void>}
 */
async function criarAdminNoEmulador() {
  const user = await obterOuCriarContaAdmin();

  await setDoc(
    doc(db, 'usuarios', user.uid),
    {
      uid: user.uid,
      nome: ADMIN_USUARIO.nome,
      email: ADMIN_USUARIO.email,
      role: ADMIN_USUARIO.role,
      cargo: ADMIN_USUARIO.cargo,
      telefone: ADMIN_USUARIO.telefone,
      empresaId: EMPRESA_ID,
      nomeEmpresa: DADOS_EMPRESA.nome,
      ativo: true,
      dataCriacao: serverTimestamp(),
    },
    { merge: true }
  );

  await setDoc(doc(db, 'empresas', EMPRESA_ID), DADOS_EMPRESA, { merge: true });

  console.log('Admin criado com sucesso no emulador!');
  console.log(`UID: ${user.uid}`);
  console.log(`Nome: ${ADMIN_USUARIO.nome}`);
  console.log(`E-mail: ${ADMIN_USUARIO.email}`);
  console.log(`Senha: ${ADMIN_USUARIO.senha}`);
  console.log(`Empresa ID: ${EMPRESA_ID}`);
}

criarAdminNoEmulador()
  .then(() => process.exit(0))
  .catch((erro) => {
    console.error('Erro ao criar admin no emulador:', erro);
    process.exit(1);
  });