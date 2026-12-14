/**
 * @fileoverview Script utilitário para cadastrar o usuário administrador inicial
 * e o documento da empresa no Firebase Emulator Suite (Authentication e Firestore)
 * sem interferir no ambiente de produção.
 *
 * @module scripts/criar-admin-emulator
 */

import { initializeGuardedAdminApp, initializeGuardedClientFirebase } from './_localEmulatorGuard.mjs';
import { randomUUID } from 'node:crypto';
import { getFirestore as getAdminFirestore, FieldValue } from 'firebase-admin/firestore';
import {
  acquireIdentityMaintenanceLock,
  identityCoverageReference,
  loadIdentityKeyConfig,
  releaseIdentityMaintenanceLock,
  reserveIdentityInTransaction,
} from '../api/_identity.js';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth';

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
};

const { auth } = initializeGuardedClientFirebase({
  operation: 'write',
  requireAuth: true,
  confirmationFlag: '--confirm-emulator-seed',
});
const adminApp = initializeGuardedAdminApp({
  requireAuth: true,
  confirmationFlag: '--confirm-emulator-seed',
});
const adminDb = getAdminFirestore(adminApp);
const identityKeyConfig = loadIdentityKeyConfig(process.env);

async function exigirCoberturaLegadaVazia() {
  const snapshot = await identityCoverageReference(adminDb).get();
  const coverage = snapshot.data() || {};
  if (!snapshot.exists || coverage.schemaVersion !== 1 || coverage.status !== 'complete' ||
      coverage.hmacKeyVersion !== identityKeyConfig.keyVersion ||
      coverage.legacyProfileCount !== 0 || coverage.indexedLegacyProfileCount !== 0) {
    throw new Error('Seed bloqueado: exige marcador de cobertura completo e zero perfis legados.');
  }
}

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
  const maintenanceOwner = await acquireIdentityMaintenanceLock(adminDb, identityKeyConfig, {
    ownerId: 'seed-emulator', runId: randomUUID(), operation: 'seed_emulator',
  });
  await exigirCoberturaLegadaVazia();
  const user = await obterOuCriarContaAdmin();
  const profile = {
      uid: user.uid,
      nome: ADMIN_USUARIO.nome,
      email: ADMIN_USUARIO.email,
      emailNormalizado: ADMIN_USUARIO.email.trim().toLowerCase(),
      tipoIdentidade: 'auth',
      role: ADMIN_USUARIO.role,
      cargo: ADMIN_USUARIO.cargo,
      telefone: ADMIN_USUARIO.telefone,
      empresaId: EMPRESA_ID,
      nomeEmpresa: DADOS_EMPRESA.nome,
      ativo: true,
      superAdmin: false,
      dataCriacao: FieldValue.serverTimestamp(),
    };
  const empresaRef = adminDb.collection('empresas').doc(EMPRESA_ID);
  await adminDb.runTransaction(async (tx) => {
    await tx.get(empresaRef);
    await reserveIdentityInTransaction(tx, adminDb, {
      email: profile.emailNormalizado,
      keyConfig: identityKeyConfig,
      candidate: { uid: user.uid, empresaId: EMPRESA_ID, isRoot: false },
      profile,
      maintenanceOwner,
    });
    tx.set(empresaRef, { ...DADOS_EMPRESA, atualizadoEm: FieldValue.serverTimestamp() }, { merge: true });
  });

  await releaseIdentityMaintenanceLock(adminDb, maintenanceOwner);

  console.log('Admin criado com sucesso no emulador!');
  console.log(`UID: ${user.uid}`);
  console.log(`Nome: ${ADMIN_USUARIO.nome}`);
  console.log(`E-mail: ${ADMIN_USUARIO.email}`);
  console.log(`Empresa ID: ${EMPRESA_ID}`);
}

criarAdminNoEmulador()
  .then(() => process.exit(0))
  .catch((erro) => {
    console.error('Erro ao criar admin no emulador:', erro);
    process.exit(1);
  });
