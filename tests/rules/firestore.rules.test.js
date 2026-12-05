import { describe, it, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

let testEnv;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'nexus-crm-rules-test',
    firestore: {
      rules: fs.readFileSync(
        path.resolve(import.meta.dirname, '../../firestore.rules'),
        'utf8'
      ),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

afterAll(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();

    await setDoc(doc(db, 'usuarios/user-emp-a'), {
      nome: 'Ana',
      empresaId: 'empresa-a',
      role: 'vendedor',
      ativo: true,
    });

    await setDoc(doc(db, 'usuarios/admin-emp-a'), {
      nome: 'Carlos Admin',
      empresaId: 'empresa-a',
      role: 'admin',
      ativo: true,
    });

    await setDoc(doc(db, 'usuarios/user-emp-b'), {
      nome: 'Bruno',
      empresaId: 'empresa-b',
      role: 'vendedor',
      ativo: true,
    });

    await setDoc(doc(db, 'contatos/contato-emp-b'), {
      nome: 'Contato Empresa B',
      empresaId: 'empresa-b',
      tipo: 'lead',
    });

    await setDoc(doc(db, 'negocios/negocio-emp-b'), {
      titulo: 'Contrato Empresa B',
      empresaId: 'empresa-b',
      valor: 5000,
    });

    await setDoc(doc(db, 'convites/convite-emp-b'), {
      email: 'novo@empresab.com',
      empresaId: 'empresa-b',
      role: 'vendedor',
      status: 'pendente',
    });

    await setDoc(doc(db, 'audit_logs/log-emp-b'), {
      empresaId: 'empresa-b',
      modulo: 'contatos',
      acao: 'criar',
      resumo: 'Log de outra empresa',
    });
  });
});

describe('Isolamento multi-tenant e regras de segurança em firestore.rules', () => {
  it('bloqueia leitura e escrita cross-tenant em contatos', async () => {
    const dbUserA = testEnv.authenticatedContext('user-emp-a').firestore();

    await assertFails(getDoc(doc(dbUserA, 'contatos/contato-emp-b')));
    await assertFails(
      updateDoc(doc(dbUserA, 'contatos/contato-emp-b'), { nome: 'Alterado por A' })
    );
    await assertFails(
      setDoc(doc(dbUserA, 'contatos/contato-forjado-b'), {
        nome: 'Forjado em B por A',
        empresaId: 'empresa-b',
      })
    );
  });

  it('permite leitura e criação de contato dentro da mesma empresa', async () => {
    const dbUserA = testEnv.authenticatedContext('user-emp-a').firestore();

    await assertSucceeds(
      setDoc(doc(dbUserA, 'contatos/contato-emp-a-1'), {
        nome: 'Lead Empresa A',
        empresaId: 'empresa-a',
        tipo: 'lead',
      })
    );
    await assertSucceeds(getDoc(doc(dbUserA, 'contatos/contato-emp-a-1')));
  });

  it('impede usuário comum de alterar próprio role, empresaId ou superAdmin', async () => {
    const dbUserA = testEnv.authenticatedContext('user-emp-a').firestore();

    await assertFails(
      updateDoc(doc(dbUserA, 'usuarios/user-emp-a'), { role: 'admin' })
    );
    await assertFails(
      updateDoc(doc(dbUserA, 'usuarios/user-emp-a'), { empresaId: 'empresa-b' })
    );
    await assertFails(
      updateDoc(doc(dbUserA, 'usuarios/user-emp-a'), { superAdmin: true })
    );
  });

  it('isola negocios entre empresas e bloqueia acesso cross-tenant', async () => {
    const dbUserA = testEnv.authenticatedContext('user-emp-a').firestore();

    await assertFails(getDoc(doc(dbUserA, 'negocios/negocio-emp-b')));
    await assertFails(
      updateDoc(doc(dbUserA, 'negocios/negocio-emp-b'), { valor: 1 })
    );
    await assertSucceeds(
      setDoc(doc(dbUserA, 'negocios/negocio-emp-a-1'), {
        titulo: 'Proposta Empresa A',
        empresaId: 'empresa-a',
        responsavelId: 'user-emp-a',
        valor: 2500,
      })
    );
  });

  it('isola convites de outra empresa e impede exclusão/alteração cross-tenant', async () => {
    const dbAdminA = testEnv.authenticatedContext('admin-emp-a').firestore();

    await assertFails(getDoc(doc(dbAdminA, 'convites/convite-emp-b')));
    await assertFails(deleteDoc(doc(dbAdminA, 'convites/convite-emp-b')));
    await assertFails(
      setDoc(doc(dbAdminA, 'convites/convite-forjado-b'), {
        email: 'invasor@empresab.com',
        empresaId: 'empresa-b',
        role: 'admin',
        status: 'pendente',
      })
    );
  });

  it('bloqueia leitura cross-tenant e adulteração de audit_logs', async () => {
    const dbUserA = testEnv.authenticatedContext('user-emp-a').firestore();

    await assertFails(getDoc(doc(dbUserA, 'audit_logs/log-emp-b')));
    await assertFails(
      updateDoc(doc(dbUserA, 'audit_logs/log-emp-b'), { resumo: 'Adulterado' })
    );
    await assertFails(deleteDoc(doc(dbUserA, 'audit_logs/log-emp-b')));
  });
});