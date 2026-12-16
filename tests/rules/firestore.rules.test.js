import { describe, it, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  Timestamp, collection, deleteDoc, deleteField, doc, getDoc, getDocs, query,
  runTransaction, setDoc, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { LOCAL_FIREBASE_PROJECT_ID } from '../../scripts/_localEmulatorGuard.mjs';

let testEnv;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: LOCAL_FIREBASE_PROJECT_ID,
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
      uid: 'user-emp-a',
      nome: 'Ana',
      email: 'user-a@example.test',
      emailNormalizado: 'user-a@example.test',
      tipoIdentidade: 'auth',
      empresaId: 'empresa-a',
      role: 'vendedor',
      ativo: true,
      statusEquipe: 'ativo',
      superAdmin: false,
      criadoPor: 'seed',
    });

    await setDoc(doc(db, 'usuarios/admin-emp-a'), {
      nome: 'Carlos Admin',
      empresaId: 'empresa-a',
      role: 'admin',
      ativo: true,
    });

    await setDoc(doc(db, 'usuarios/placeholder-emp-a'), {
      nome: 'Placeholder',
      email: 'placeholder@example.test',
      emailNormalizado: 'placeholder@example.test',
      tipoIdentidade: 'placeholder',
      empresaId: 'empresa-a',
      role: 'vendedor',
      ativo: false,
      superAdmin: false,
      statusEquipe: 'ativo',
    });

    await setDoc(doc(db, 'usuarios/user-emp-b'), {
      nome: 'Bruno',
      empresaId: 'empresa-b',
      role: 'vendedor',
      ativo: true,
    });

    await setDoc(doc(db, 'usuarios/reader-emp-a'), {
      nome: 'Leitor Empresa A',
      empresaId: 'empresa-a',
      role: 'leitor',
      ativo: true,
    });

    await setDoc(doc(db, 'usuarios/admin-emp-b'), {
      nome: 'Admin Empresa B',
      empresaId: 'empresa-b',
      role: 'admin',
      ativo: true,
    });

    await setDoc(doc(db, 'usuarios/user-sem-ativo'), {
      nome: 'Usuário sem estado ativo',
      empresaId: 'empresa-a',
      role: 'vendedor',
    });

    await setDoc(doc(db, 'usuarios/admin-sem-ativo'), {
      nome: 'Admin sem estado ativo',
      empresaId: 'empresa-a',
      role: 'admin',
    });

    await setDoc(doc(db, 'usuarios/user-inativo'), {
      nome: 'Usuário inativo',
      empresaId: 'empresa-a',
      role: 'vendedor',
      ativo: false,
    });

    await setDoc(doc(db, 'usuarios/root-ativo'), {
      nome: 'Root ativo',
      role: 'superAdmin',
      empresaId: '',
      superAdmin: false,
      ativo: true,
    });

    await setDoc(doc(db, 'usuarios/root-sem-empresa'), {
      nome: 'Root sem campo de empresa',
      role: 'superAdmin',
      superAdmin: true,
      ativo: true,
    });

    await setDoc(doc(db, 'usuarios/root-vinculado'), {
      nome: 'Root vinculado indevidamente',
      role: 'admin',
      empresaId: 'empresa-a',
      superAdmin: true,
      ativo: true,
    });

    await setDoc(doc(db, 'usuarios/root-empresa-nula'), {
      nome: 'Root com empresa nula',
      role: 'superadmin',
      empresaId: null,
      superAdmin: true,
      ativo: true,
    });

    await setDoc(doc(db, 'usuarios/root-empresa-espacos'), {
      nome: 'Root com empresa inválida',
      role: 'superadmin',
      empresaId: '   ',
      superAdmin: true,
      ativo: true,
    });

    await setDoc(doc(db, 'usuarios/root-inativo'), {
      nome: 'Root inativo',
      role: 'superAdmin',
      empresaId: '',
      superAdmin: true,
      ativo: false,
    });

    await setDoc(doc(db, 'usuarios/root-sem-ativo'), {
      nome: 'Root sem estado ativo',
      role: 'superAdmin',
      empresaId: '',
      superAdmin: true,
    });

    await setDoc(doc(db, 'usuarios/perfil-root-sem-claim'), {
      nome: 'Perfil root sem claim',
      role: 'superAdmin',
      empresaId: '',
      superAdmin: true,
      ativo: true,
    });

    await setDoc(doc(db, 'empresas/empresa-a'), {
      nome: 'Empresa A',
      ownerId: 'outro-uid',
      criadoPor: 'outro-uid',
    });

    await setDoc(doc(db, 'empresas/empresa-b'), {
      nome: 'Empresa B',
      ownerId: 'admin-emp-a',
      criadoPor: 'outro-uid',
    });

    await setDoc(doc(db, 'empresas/empresa-b-criada-por-admin-a'), {
      nome: 'Outra empresa criada por admin A',
      ownerId: 'outro-uid',
      criadoPor: 'admin-emp-a',
    });

    await setDoc(doc(db, 'empresas/empresa-root-exclusao'), {
      nome: 'Empresa para exclusão pelo Root',
      ownerId: 'outro-uid',
      criadoPor: 'outro-uid',
    });

    await setDoc(doc(db, 'contatos/contato-emp-b'), {
      nome: 'Contato Empresa B',
      empresaId: 'empresa-b',
      tipo: 'lead',
    });

    await setDoc(doc(db, 'contatos/contato-emp-a'), {
      nome: 'Contato Empresa A',
      empresaId: 'empresa-a',
      tipo: 'lead',
    });

    await setDoc(doc(db, 'negocios/negocio-emp-b'), {
      titulo: 'Contrato Empresa B',
      empresaId: 'empresa-b',
      valor: 5000,
    });

    await setDoc(doc(db, 'negocios/negocio-emp-b/atividades/atividade-emp-b'), {
      empresaId: 'empresa-b',
      autorId: 'user-emp-b',
      descricao: 'Atividade da Empresa B',
    });

    await setDoc(doc(db, 'solicitacoesDesbloqueio/solicitacao-emp-b'), {
      usuarioId: 'user-emp-b',
      empresaId: 'empresa-b',
      status: 'pendente',
    });

    await setDoc(doc(db, 'solicitacoes_compra/solicitacao-compra-emp-b'), {
      empresaId: 'empresa-b',
      status: 'pendente',
    });

    await setDoc(doc(db, 'tarefas/tarefa-emp-b'), {
      empresaId: 'empresa-b',
      usuarioId: 'user-emp-b',
      titulo: 'Tarefa Empresa B',
    });

    await setDoc(doc(db, 'produtos/produto-emp-b'), {
      empresaId: 'empresa-b',
      nome: 'Produto Empresa B',
    });

    await setDoc(doc(db, 'chamados/chamado-emp-b'), {
      empresaId: 'empresa-b',
      usuarioId: 'user-emp-b',
      status: 'aberto',
    });

    await setDoc(doc(db, 'whatsapp_sessoes/sessao-emp-b'), {
      empresaId: 'empresa-b',
      estado: 'teste',
    });

    await setDoc(doc(db, 'convites/convite-emp-b'), {
      email: 'novo@empresab.com',
      empresaId: 'empresa-b',
      role: 'vendedor',
      status: 'pendente',
    });

    await setDoc(doc(db, 'convites/convite-hash-emp-a'), {
      email: 'novo@empresa-a.com',
      empresaId: 'empresa-a',
      role: 'vendedor',
      status: 'pendente',
      tokenHash: 'hash-nao-utilizavel-como-token',
    });

    await setDoc(doc(db, 'convites/convite-legado-emp-a'), {
      email: 'legado@empresa-a.com',
      empresaId: 'empresa-a',
      role: 'vendedor',
      status: 'pendente',
      token: 'segredo-legado',
    });

    await setDoc(doc(db, 'audit_logs/log-emp-b'), {
      empresaId: 'empresa-b',
      modulo: 'contatos',
      acao: 'criar',
      resumo: 'Log de outra empresa',
    });
  });
});

function criarSolicitacaoDesbloqueio(usuarioId, empresaId, overrides = {}) {
  return {
    usuarioId,
    nome: 'Ana Silva',
    email: 'ana@example.com',
    empresaId,
    mensagem: 'Solicito a reativação da minha conta.',
    status: 'pendente',
    criadoEm: Timestamp.now(),
    ...overrides,
  };
}

describe('Isolamento multi-tenant e regras de segurança em firestore.rules', () => {
  it('nega criação direta de empresas a clientes autenticados, Root e anônimos', async () => {
    const payload = { nome: 'Empresa não autorizada', ownerId: 'uid-solicitante' };
    const dbAnon = testEnv.unauthenticatedContext().firestore();
    const dbUser = testEnv.authenticatedContext('user-emp-a').firestore();
    const dbAdmin = testEnv.authenticatedContext('admin-emp-a').firestore();
    const dbReader = testEnv.authenticatedContext('reader-emp-a').firestore();
    const dbRoot = testEnv.authenticatedContext('root-ativo', { superAdmin: true }).firestore();

    await assertFails(setDoc(doc(dbAnon, 'empresas/criacao-anonima'), payload));
    await assertFails(setDoc(doc(dbUser, 'empresas/criacao-vendedor'), { ...payload, ownerId: 'user-emp-a' }));
    await assertFails(setDoc(doc(dbAdmin, 'empresas/criacao-admin'), { ...payload, ownerId: 'admin-emp-a' }));
    await assertFails(setDoc(doc(dbReader, 'empresas/criacao-leitor'), { ...payload, ownerId: 'reader-emp-a' }));
    await assertFails(setDoc(doc(dbRoot, 'empresas/criacao-root'), { ...payload, ownerId: 'root-ativo' }));
  });

  it('bloqueia mudança de responsável e exclusão de tenant durante lock de identidade', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'identityEmailKeyCoverage/legacyProfiles'), {
        status: 'complete', maintenanceLock: { ownerId: 'synthetic-owner' },
      });
    });
    const dbAdmin = testEnv.authenticatedContext('admin-emp-a').firestore();
    const dbRoot = testEnv.authenticatedContext('root-ativo', { superAdmin: true }).firestore();

    await assertSucceeds(updateDoc(doc(dbAdmin, 'empresas/empresa-a'), { nome: 'Atualização segura' }));
    await assertFails(updateDoc(doc(dbAdmin, 'empresas/empresa-a'), { responsavelAdministradorId: 'admin-emp-a' }));
    await assertFails(updateDoc(doc(dbRoot, 'empresas/empresa-a'), { ownerId: 'admin-emp-a' }));
    await assertFails(deleteDoc(doc(dbRoot, 'empresas/empresa-root-exclusao')));
  });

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

  it('nega recursos protegidos a usuário sem ativo explícito ou com ativo falso', async () => {
    const dbSemAtivo = testEnv.authenticatedContext('user-sem-ativo').firestore();
    const dbInativo = testEnv.authenticatedContext('user-inativo').firestore();

    await assertFails(getDoc(doc(dbSemAtivo, 'contatos/contato-emp-a')));
    await assertFails(setDoc(doc(dbSemAtivo, 'contatos/contato-sem-ativo'), {
      nome: 'Não autorizado', empresaId: 'empresa-a',
    }));
    await assertFails(getDoc(doc(dbInativo, 'contatos/contato-emp-a')));
  });

  it('mantém permissões do admin ativo no próprio tenant e nega acesso sem ativo explícito', async () => {
    const dbAdminAtivo = testEnv.authenticatedContext('admin-emp-a').firestore();
    const dbAdminSemAtivo = testEnv.authenticatedContext('admin-sem-ativo').firestore();

    await assertSucceeds(getDoc(doc(dbAdminAtivo, 'contatos/contato-emp-a')));
    await assertSucceeds(updateDoc(doc(dbAdminAtivo, 'empresas/empresa-a'), { nome: 'Empresa A atualizada' }));
    await assertFails(setDoc(doc(dbAdminAtivo, 'usuarios/membro-criado-pelo-admin'), {
      nome: 'Membro da Empresa A', empresaId: 'empresa-a', role: 'vendedor', superAdmin: false,
    }));

    await assertFails(getDoc(doc(dbAdminSemAtivo, 'contatos/contato-emp-a')));
    await assertFails(updateDoc(doc(dbAdminSemAtivo, 'empresas/empresa-a'), { nome: 'Alteração negada' }));
    await assertFails(setDoc(doc(dbAdminSemAtivo, 'usuarios/membro-nao-autorizado'), {
      nome: 'Não autorizado', empresaId: 'empresa-a', role: 'vendedor', superAdmin: false,
    }));
    await assertFails(getDoc(doc(dbAdminSemAtivo, 'contatos/contato-emp-b')));
  });

  it('impede usuário sem ativo explícito de autoativar o próprio perfil', async () => {
    const dbSemAtivo = testEnv.authenticatedContext('user-sem-ativo').firestore();
    const dbAdminSemAtivo = testEnv.authenticatedContext('admin-sem-ativo').firestore();

    await assertFails(updateDoc(doc(dbSemAtivo, 'usuarios/user-sem-ativo'), { ativo: true }));
    await assertFails(updateDoc(doc(dbAdminSemAtivo, 'usuarios/admin-sem-ativo'), { ativo: true }));
  });

  it('permite criar solicitação de desbloqueio no próprio tenant para usuário ativo ou inativo', async () => {
    const dbAtivo = testEnv.authenticatedContext('user-emp-a').firestore();
    const dbInativo = testEnv.authenticatedContext('user-inativo').firestore();

    await assertSucceeds(setDoc(
      doc(dbAtivo, 'solicitacoesDesbloqueio/solicitacao-ativa'),
      criarSolicitacaoDesbloqueio('user-emp-a', 'empresa-a')
    ));
    await assertSucceeds(setDoc(
      doc(dbInativo, 'solicitacoesDesbloqueio/solicitacao-inativa'),
      criarSolicitacaoDesbloqueio('user-inativo', 'empresa-a')
    ));
  });

  it('nega solicitação de desbloqueio com tenant divergente, UID forjado ou perfil sem vínculo', async () => {
    const dbUserA = testEnv.authenticatedContext('user-emp-a').firestore();
    const dbSemPerfil = testEnv.authenticatedContext('perfil-ausente').firestore();

    await assertFails(setDoc(
      doc(dbUserA, 'solicitacoesDesbloqueio/tenant-divergente'),
      criarSolicitacaoDesbloqueio('user-emp-a', 'empresa-b')
    ));
    await assertFails(setDoc(
      doc(dbUserA, 'solicitacoesDesbloqueio/uid-forjado'),
      criarSolicitacaoDesbloqueio('user-emp-b', 'empresa-a')
    ));
    await assertFails(setDoc(
      doc(dbSemPerfil, 'solicitacoesDesbloqueio/perfil-ausente'),
      criarSolicitacaoDesbloqueio('perfil-ausente', 'empresa-a')
    ));

    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'usuarios/perfil-sem-empresa'), {
        nome: 'Perfil sem empresa',
        role: 'vendedor',
        ativo: false,
      });
    });
    const dbSemEmpresa = testEnv.authenticatedContext('perfil-sem-empresa').firestore();
    await assertFails(setDoc(
      doc(dbSemEmpresa, 'solicitacoesDesbloqueio/empresa-ausente'),
      criarSolicitacaoDesbloqueio('perfil-sem-empresa', 'empresa-a')
    ));
  });

  it('nega empresa vazia ou não textual, status inválido e campos inesperados na solicitação', async () => {
    const dbUserA = testEnv.authenticatedContext('user-emp-a').firestore();

    await assertFails(setDoc(
      doc(dbUserA, 'solicitacoesDesbloqueio/empresa-vazia'),
      criarSolicitacaoDesbloqueio('user-emp-a', '')
    ));
    await assertFails(setDoc(
      doc(dbUserA, 'solicitacoesDesbloqueio/empresa-nao-textual'),
      criarSolicitacaoDesbloqueio('user-emp-a', 123)
    ));
    await assertFails(setDoc(
      doc(dbUserA, 'solicitacoesDesbloqueio/status-invalido'),
      criarSolicitacaoDesbloqueio('user-emp-a', 'empresa-a', { status: 'aprovada' })
    ));
    await assertFails(setDoc(
      doc(dbUserA, 'solicitacoesDesbloqueio/campo-extra'),
      criarSolicitacaoDesbloqueio('user-emp-a', 'empresa-a', { role: 'admin' })
    ));
    await assertFails(setDoc(
      doc(dbUserA, 'solicitacoesDesbloqueio/mensagem-excessiva'),
      criarSolicitacaoDesbloqueio('user-emp-a', 'empresa-a', { mensagem: 'x'.repeat(501) })
    ));
  });

  it('mantém a leitura das solicitações do tenant para seus admins e nega leitura cross-tenant', async () => {
    const dbUserA = testEnv.authenticatedContext('user-emp-a').firestore();
    await setDoc(
      doc(dbUserA, 'solicitacoesDesbloqueio/solicitacao-legitima-a'),
      criarSolicitacaoDesbloqueio('user-emp-a', 'empresa-a')
    );

    const dbAdminA = testEnv.authenticatedContext('admin-emp-a').firestore();
    const dbAdminB = testEnv.authenticatedContext('admin-emp-b').firestore();
    await assertSucceeds(getDoc(doc(dbAdminA, 'solicitacoesDesbloqueio/solicitacao-legitima-a')));
    await assertFails(getDoc(doc(dbAdminB, 'solicitacoesDesbloqueio/solicitacao-legitima-a')));
    await assertSucceeds(getDocs(query(
      collection(dbAdminA, 'solicitacoesDesbloqueio'),
      where('empresaId', '==', 'empresa-a'),
      where('status', '==', 'pendente')
    )));
    await assertFails(getDocs(query(
      collection(dbAdminB, 'solicitacoesDesbloqueio'),
      where('empresaId', '==', 'empresa-a'),
      where('status', '==', 'pendente')
    )));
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

  it('preserva leitura do próprio perfil, da equipe autorizada e do Root sem abrir cross-tenant', async () => {
    const dbUserA = testEnv.authenticatedContext('user-emp-a').firestore();
    const dbAdminA = testEnv.authenticatedContext('admin-emp-a').firestore();
    const dbRoot = testEnv.authenticatedContext('root-ativo', { superAdmin: true }).firestore();

    await assertSucceeds(getDoc(doc(dbUserA, 'usuarios/user-emp-a')));
    await assertFails(getDoc(doc(dbUserA, 'usuarios/user-emp-b')));
    await assertSucceeds(getDoc(doc(dbAdminA, 'usuarios/user-emp-a')));
    await assertFails(getDoc(doc(dbAdminA, 'usuarios/user-emp-b')));
    await assertSucceeds(getDocs(query(
      collection(dbAdminA, 'usuarios'), where('empresaId', '==', 'empresa-a')
    )));
    await assertSucceeds(getDoc(doc(dbRoot, 'usuarios/user-emp-b')));
  });

  it('bloqueia criação e exclusão direta de perfis por anônimo, admin e Root', async () => {
    const dbAnon = testEnv.unauthenticatedContext().firestore();
    const dbAdmin = testEnv.authenticatedContext('admin-emp-a').firestore();
    const dbRoot = testEnv.authenticatedContext('root-ativo', { superAdmin: true }).firestore();
    const perfil = { nome: 'Novo perfil', empresaId: 'empresa-a', role: 'vendedor', ativo: true };

    await assertFails(setDoc(doc(dbAnon, 'usuarios/perfil-anonimo'), perfil));
    await assertFails(setDoc(doc(dbAdmin, 'usuarios/perfil-admin'), perfil));
    await assertFails(setDoc(doc(dbRoot, 'usuarios/perfil-root'), perfil));
    await assertFails(setDoc(doc(dbAdmin, 'usuarios/user-emp-a'), perfil));
    await assertFails(setDoc(doc(dbRoot, 'usuarios/user-emp-a'), perfil));
    await assertFails(deleteDoc(doc(dbAdmin, 'usuarios/user-emp-a')));
    await assertFails(updateDoc(doc(dbAdmin, 'usuarios/placeholder-emp-a'), { statusEquipe: 'removido' }));
    await assertFails(deleteDoc(doc(dbAdmin, 'usuarios/placeholder-emp-a')));
    await assertFails(deleteDoc(doc(dbAnon, 'usuarios/user-emp-a')));
    await assertFails(deleteDoc(doc(dbRoot, 'usuarios/user-emp-a')));
  });

  it('permite somente a atualização do próprio nome e nega campos protegidos, desconhecidos ou removidos', async () => {
    const dbUser = testEnv.authenticatedContext('user-emp-a').firestore();
    const dbAdmin = testEnv.authenticatedContext('admin-emp-a').firestore();
    const dbRoot = testEnv.authenticatedContext('root-ativo', { superAdmin: true }).firestore();

    await assertSucceeds(updateDoc(doc(dbUser, 'usuarios/user-emp-a'), {
      nome: 'Nome atualizado', atualizadoEm: Timestamp.now(),
    }));
    await assertFails(updateDoc(doc(dbUser, 'usuarios/user-emp-a'), {
      nome: '', atualizadoEm: Timestamp.now(),
    }));
    await assertSucceeds(updateDoc(doc(dbRoot, 'usuarios/root-ativo'), {
      nome: 'Nome Root atualizado', atualizadoEm: Timestamp.now(),
    }));
    await assertFails(updateDoc(doc(dbAdmin, 'usuarios/user-emp-a'), { nome: 'Edição direta de equipe' }));

    const protectedChanges = [
      { email: 'novo@example.test' },
      { emailNormalizado: 'novo@example.test' },
      { uid: 'uid-forjado' },
      { empresaId: 'empresa-b' },
      { papel: 'admin' },
      { role: 'admin' },
      { ativo: false },
      { superAdmin: true },
      { statusEquipe: 'removido' },
      { tipoIdentidade: 'root' },
      { criadoPor: 'uid-forjado' },
      { identidadeGlobal: true },
    ];
    for (const change of protectedChanges) {
      await assertFails(updateDoc(doc(dbUser, 'usuarios/user-emp-a'), change));
    }
    await assertFails(updateDoc(doc(dbUser, 'usuarios/user-emp-a'), { telefone: '123' }));
    await assertFails(updateDoc(doc(dbUser, 'usuarios/user-emp-a'), { email: deleteField() }));
    await assertFails(updateDoc(doc(dbUser, 'usuarios/user-emp-a'), { nome: deleteField() }));
  });

  it('nega leitura e escrita das coleções privadas de identidade a todos os clientes', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      await setDoc(doc(adminDb, 'identityEmailKeys/test-key'), { state: 'auth' });
      await setDoc(doc(adminDb, 'identityEmailKeyCoverage/legacyProfiles'), { status: 'complete' });
    });

    const clients = [
      testEnv.unauthenticatedContext().firestore(),
      testEnv.authenticatedContext('user-emp-a').firestore(),
      testEnv.authenticatedContext('admin-emp-a').firestore(),
      testEnv.authenticatedContext('root-ativo', { superAdmin: true }).firestore(),
    ];
    for (const client of clients) {
      await assertFails(getDoc(doc(client, 'identityEmailKeys/test-key')));
      await assertFails(getDocs(collection(client, 'identityEmailKeys')));
      await assertFails(getDoc(doc(client, 'identityEmailKeyCoverage/legacyProfiles')));
      await assertFails(setDoc(doc(client, 'identityEmailKeys/injected-key'), { state: 'root' }));
      await assertFails(updateDoc(doc(client, 'identityEmailKeyCoverage/legacyProfiles'), { status: 'forged' }));
      await assertFails(updateDoc(doc(client, 'identityEmailKeyCoverage/legacyProfiles'), {
        maintenanceLock: { ownerId: 'forged', runId: 'forged' },
      }));
      await assertFails(deleteDoc(doc(client, 'identityEmailKeys/test-key')));
    }
  });

  it('bloqueia tentativas de criar ou adulterar perfis por batch e transação do cliente', async () => {
    const dbUser = testEnv.authenticatedContext('user-emp-a').firestore();
    const batch = writeBatch(dbUser);
    batch.set(doc(dbUser, 'usuarios/batch-created'), {
      nome: 'Batch', empresaId: 'empresa-a', role: 'admin', superAdmin: true,
    });
    batch.update(doc(dbUser, 'usuarios/user-emp-a'), { emailNormalizado: 'attacker@example.test' });
    await assertFails(batch.commit());

    await assertFails(runTransaction(dbUser, async (transaction) => {
      transaction.update(doc(dbUser, 'usuarios/user-emp-a'), { ativo: false });
    }));
  });

  it('autoriza Root ativo sem empresaId e bloqueia Root com campo vinculado ou invalido', async () => {
    const dbRootSemEmpresa = testEnv.authenticatedContext('root-sem-empresa', {
      superAdmin: true,
    }).firestore();
    await assertSucceeds(getDoc(doc(dbRootSemEmpresa, 'empresas/empresa-b')));
    await assertSucceeds(setDoc(doc(dbRootSemEmpresa, 'contatos/root-sem-empresa-contato'), {
      empresaId: 'empresa-b', nome: 'Contato criado pelo Root global',
    }));

    for (const uid of ['root-vinculado', 'root-empresa-nula', 'root-empresa-espacos']) {
      const dbRootInvalido = testEnv.authenticatedContext(uid, { superAdmin: true }).firestore();
      await assertFails(getDoc(doc(dbRootInvalido, 'empresas/empresa-b')));
      await assertFails(updateDoc(doc(dbRootInvalido, 'contatos/contato-emp-b'), {
        nome: 'Atualizacao sem autorizacao global',
      }));
      await assertFails(setDoc(doc(dbRootInvalido, `contatos/${uid}-contato-forjado`), {
        empresaId: 'empresa-b', nome: 'Criacao sem autorizacao global',
      }));
      await assertFails(getDoc(doc(dbRootInvalido, 'empresas/empresa-a')));
    }
  });

  it('mantem permissao de membro restrita ao tenant e sem escrita em contatos', async () => {
    const dbReaderA = testEnv.authenticatedContext('reader-emp-a').firestore();

    await assertSucceeds(getDoc(doc(dbReaderA, 'contatos/contato-emp-a')));
    await assertFails(getDoc(doc(dbReaderA, 'contatos/contato-emp-b')));
    await assertFails(updateDoc(doc(dbReaderA, 'contatos/contato-emp-a'), { nome: 'Leitor nao altera' }));
  });

  it('autoriza Root somente com claim e perfil explicitamente ativo', async () => {
    const dbRoot = testEnv.authenticatedContext('root-ativo', {
      superAdmin: true,
    }).firestore();

    await assertSucceeds(getDoc(doc(dbRoot, 'empresas/empresa-b')));
    await assertSucceeds(getDoc(doc(dbRoot, 'usuarios/user-emp-b')));
    await assertSucceeds(getDoc(doc(dbRoot, 'solicitacoesDesbloqueio/solicitacao-emp-b')));
    await assertSucceeds(getDoc(doc(dbRoot, 'contatos/contato-emp-b')));
    await assertSucceeds(getDoc(doc(dbRoot, 'solicitacoes_compra/solicitacao-compra-emp-b')));
    await assertSucceeds(getDoc(doc(dbRoot, 'negocios/negocio-emp-b')));
    await assertSucceeds(getDoc(doc(dbRoot, 'negocios/negocio-emp-b/atividades/atividade-emp-b')));
    await assertSucceeds(getDoc(doc(dbRoot, 'tarefas/tarefa-emp-b')));
    await assertSucceeds(getDoc(doc(dbRoot, 'produtos/produto-emp-b')));
    await assertSucceeds(getDoc(doc(dbRoot, 'chamados/chamado-emp-b')));
    await assertSucceeds(getDoc(doc(dbRoot, 'whatsapp_sessoes/sessao-emp-b')));
    await assertSucceeds(getDoc(doc(dbRoot, 'audit_logs/log-emp-b')));

    await assertSucceeds(updateDoc(doc(dbRoot, 'empresas/empresa-b'), { nome: 'Empresa B atualizada' }));
    await assertSucceeds(deleteDoc(doc(dbRoot, 'empresas/empresa-root-exclusao')));

    await assertFails(setDoc(doc(dbRoot, 'usuarios/root-usuario-criado'), {
      nome: 'Usuário criado pelo Root', empresaId: 'empresa-b', role: 'vendedor', ativo: true,
    }));
    await assertFails(updateDoc(doc(dbRoot, 'usuarios/user-emp-b'), { ativo: false }));
    await assertFails(deleteDoc(doc(dbRoot, 'usuarios/user-emp-b')));

    // A regra de criação desta coleção exige que o solicitante seja o próprio UID;
    // Root mantém as permissões globais já concedidas, sem exceção para esta criação.
    await assertFails(setDoc(doc(dbRoot, 'solicitacoesDesbloqueio/root-solicitacao'), {
      usuarioId: 'user-emp-b', empresaId: 'empresa-b', status: 'pendente',
    }));
    await assertSucceeds(updateDoc(doc(dbRoot, 'solicitacoesDesbloqueio/solicitacao-emp-b'), { status: 'aprovada' }));

    await assertSucceeds(setDoc(doc(dbRoot, 'contatos/root-contato'), { empresaId: 'empresa-b', nome: 'Contato' }));
    await assertSucceeds(updateDoc(doc(dbRoot, 'contatos/contato-emp-b'), { nome: 'Contato atualizado' }));
    await assertSucceeds(deleteDoc(doc(dbRoot, 'contatos/root-contato')));

    await assertSucceeds(setDoc(doc(dbRoot, 'solicitacoes_compra/root-solicitacao-compra'), { empresaId: 'empresa-b' }));
    await assertSucceeds(updateDoc(doc(dbRoot, 'solicitacoes_compra/solicitacao-compra-emp-b'), { status: 'concluida' }));
    await assertSucceeds(deleteDoc(doc(dbRoot, 'solicitacoes_compra/root-solicitacao-compra')));

    await assertSucceeds(setDoc(doc(dbRoot, 'negocios/root-negocio'), { empresaId: 'empresa-b', titulo: 'Negócio' }));
    await assertSucceeds(updateDoc(doc(dbRoot, 'negocios/negocio-emp-b'), { valor: 6000 }));
    await assertSucceeds(deleteDoc(doc(dbRoot, 'negocios/root-negocio')));

    await assertSucceeds(setDoc(doc(dbRoot, 'negocios/negocio-emp-b/atividades/root-atividade'), {
      empresaId: 'empresa-b', autorId: 'root-ativo', descricao: 'Atividade Root',
    }));
    await assertSucceeds(updateDoc(doc(dbRoot, 'negocios/negocio-emp-b/atividades/atividade-emp-b'), { descricao: 'Atualizada' }));
    await assertSucceeds(deleteDoc(doc(dbRoot, 'negocios/negocio-emp-b/atividades/root-atividade')));

    await assertSucceeds(setDoc(doc(dbRoot, 'tarefas/root-tarefa'), {
      empresaId: 'empresa-b', usuarioId: 'user-emp-b', titulo: 'Tarefa Root',
    }));
    await assertSucceeds(updateDoc(doc(dbRoot, 'tarefas/tarefa-emp-b'), { titulo: 'Atualizada' }));
    await assertSucceeds(deleteDoc(doc(dbRoot, 'tarefas/root-tarefa')));

    await assertSucceeds(setDoc(doc(dbRoot, 'produtos/root-produto'), { empresaId: 'empresa-b', nome: 'Produto' }));
    await assertSucceeds(updateDoc(doc(dbRoot, 'produtos/produto-emp-b'), { nome: 'Atualizado' }));
    await assertSucceeds(deleteDoc(doc(dbRoot, 'produtos/root-produto')));

    await assertSucceeds(setDoc(doc(dbRoot, 'chamados/root-chamado'), {
      empresaId: 'empresa-b', usuarioId: 'user-emp-b', status: 'aberto',
    }));
    await assertSucceeds(updateDoc(doc(dbRoot, 'chamados/chamado-emp-b'), { status: 'resolvido' }));
    await assertSucceeds(deleteDoc(doc(dbRoot, 'chamados/root-chamado')));

    await assertSucceeds(setDoc(doc(dbRoot, 'whatsapp_sessoes/root-sessao'), { estado: 'criada' }));
    await assertSucceeds(updateDoc(doc(dbRoot, 'whatsapp_sessoes/sessao-emp-b'), { estado: 'atualizada' }));
    await assertSucceeds(deleteDoc(doc(dbRoot, 'whatsapp_sessoes/root-sessao')));

    await assertSucceeds(setDoc(doc(dbRoot, 'audit_logs/root-log'), {
      empresaId: 'empresa-b', modulo: 'root', acao: 'diagnostico',
    }));
    await assertSucceeds(getDoc(doc(dbRoot, 'audit_logs/root-log')));
    await assertFails(updateDoc(doc(dbRoot, 'audit_logs/root-log'), { acao: 'alterada' }));
    await assertFails(deleteDoc(doc(dbRoot, 'audit_logs/root-log')));
  });

  it('nega privilégios globais a claim antiga quando o perfil Root está inativo', async () => {
    const dbRootInativo = testEnv.authenticatedContext('root-inativo', {
      superAdmin: true,
    }).firestore();

    await assertFails(getDoc(doc(dbRootInativo, 'empresas/empresa-b')));
    await assertFails(getDoc(doc(dbRootInativo, 'contatos/contato-emp-b')));
    await assertFails(getDoc(doc(dbRootInativo, 'whatsapp_sessoes/sessao-emp-b')));
    await assertFails(updateDoc(doc(dbRootInativo, 'empresas/empresa-b'), { nome: 'Sem autorização' }));
    await assertFails(updateDoc(doc(dbRootInativo, 'usuarios/root-inativo'), { ativo: true }));
  });

  it('nega autorização global a Root com claim e perfil sem ativo explícito', async () => {
    const dbRootSemAtivo = testEnv.authenticatedContext('root-sem-ativo', {
      superAdmin: true,
    }).firestore();

    await assertFails(getDoc(doc(dbRootSemAtivo, 'empresas/empresa-b')));
    await assertFails(getDoc(doc(dbRootSemAtivo, 'whatsapp_sessoes/sessao-emp-b')));
  });

  it('nega autorização global a claim sem perfil correspondente', async () => {
    const dbSemPerfil = testEnv.authenticatedContext('root-sem-perfil', {
      superAdmin: true,
    }).firestore();

    await assertFails(getDoc(doc(dbSemPerfil, 'empresas/empresa-b')));
    await assertFails(getDoc(doc(dbSemPerfil, 'contatos/contato-emp-b')));
    await assertFails(getDoc(doc(dbSemPerfil, 'whatsapp_sessoes/sessao-emp-b')));
  });

  it('não concede privilégio Root pelo campo superAdmin do perfil sem claim', async () => {
    const dbPerfilRoot = testEnv.authenticatedContext('perfil-root-sem-claim').firestore();

    await assertFails(getDoc(doc(dbPerfilRoot, 'empresas/empresa-b')));
    await assertFails(getDoc(doc(dbPerfilRoot, 'contatos/contato-emp-b')));
    await assertFails(getDoc(doc(dbPerfilRoot, 'whatsapp_sessoes/sessao-emp-b')));
  });

  it('nega acesso global a usuário comum sem claim', async () => {
    const dbUserA = testEnv.authenticatedContext('user-emp-a').firestore();

    await assertFails(getDoc(doc(dbUserA, 'empresas/empresa-b')));
    await assertFails(getDoc(doc(dbUserA, 'whatsapp_sessoes/sessao-emp-b')));
  });

  it('mantém acesso do admin à própria empresa e bloqueia documentos de outras empresas', async () => {
    const dbAdminA = testEnv.authenticatedContext('admin-emp-a').firestore();

    await assertSucceeds(getDoc(doc(dbAdminA, 'empresas/empresa-a')));
    await assertFails(getDoc(doc(dbAdminA, 'empresas/empresa-b')));
    await assertFails(getDoc(doc(dbAdminA, 'empresas/empresa-b-criada-por-admin-a')));
    await assertFails(updateDoc(doc(dbAdminA, 'empresas/empresa-b'), { nome: 'Alteração cross-tenant' }));
    await assertFails(updateDoc(doc(dbAdminA, 'empresas/empresa-b-criada-por-admin-a'), { nome: 'Alteração cross-tenant' }));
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

  it('nega leitura direta de convites a usuários e administradores', async () => {
    const dbAnon = testEnv.unauthenticatedContext().firestore();
    const dbUserA = testEnv.authenticatedContext('user-emp-a', {
      email: 'novo@empresa-a.com',
      email_verified: true,
    }).firestore();
    const dbAdminA = testEnv.authenticatedContext('admin-emp-a').firestore();

    await assertFails(getDoc(doc(dbAnon, 'convites/convite-hash-emp-a')));
    await assertFails(getDoc(doc(dbUserA, 'convites/convite-hash-emp-a')));
    await assertFails(getDoc(doc(dbAdminA, 'convites/convite-hash-emp-a')));
  });

  it('nega toda operação Client SDK em identityOnboarding para anônimo, tenants e ROOT', async () => {
    const grant = {
      schemaVersion: 1,
      uid: 'user-emp-a',
      grantId: 'grant-synthetic-0001',
      purpose: 'company_owner',
      status: 'granted',
      source: 'admin',
      grantedBy: 'onboarding_admin',
      grantedAt: Timestamp.fromDate(new Date('2026-12-15T00:00:00.000Z')),
      expiresAt: Timestamp.fromDate(new Date('2026-12-16T00:00:00.000Z')),
      identityKeyId: `v2_${'a'.repeat(64)}`,
      hmacKeyVersion: 2,
    };
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'identityOnboarding/user-emp-a'), grant);
    });

    const contexts = [
      testEnv.unauthenticatedContext().firestore(),
      testEnv.authenticatedContext('perfil-ausente').firestore(),
      testEnv.authenticatedContext('user-emp-a').firestore(),
      testEnv.authenticatedContext('admin-emp-a').firestore(),
      testEnv.authenticatedContext('user-emp-b').firestore(),
      testEnv.authenticatedContext('root-ativo', { superAdmin: true }).firestore(),
    ];
    for (const db of contexts) {
      const ref = doc(db, 'identityOnboarding/user-emp-a');
      await assertFails(getDoc(ref));
      await assertFails(getDocs(collection(db, 'identityOnboarding')));
      await assertFails(setDoc(doc(db, 'identityOnboarding/forged'), grant));
      await assertFails(updateDoc(ref, { status: 'revoked' }));
      await assertFails(deleteDoc(ref));
    }
  });

  it('bloqueia ao admin a leitura direta de convites legados com token puro', async () => {
    const dbAdminA = testEnv.authenticatedContext('admin-emp-a').firestore();

    await assertFails(getDoc(doc(dbAdminA, 'convites/convite-legado-emp-a')));
  });

  it('bloqueia escrita direta de convites pelo cliente', async () => {
    const dbAdminA = testEnv.authenticatedContext('admin-emp-a').firestore();

    await assertFails(setDoc(doc(dbAdminA, 'convites/convite-direto'), {
      email: 'membro@empresa-a.com',
      empresaId: 'empresa-a',
      role: 'vendedor',
      status: 'pendente',
      tokenHash: 'hash',
    }));
    await assertFails(updateDoc(doc(dbAdminA, 'convites/convite-hash-emp-a'), {
      tokenHash: 'hash-alterado',
    }));
    await assertFails(deleteDoc(doc(dbAdminA, 'convites/convite-hash-emp-a')));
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
