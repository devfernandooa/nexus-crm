import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { ensureAdminApp, exigirUsuarioAutenticado } from './_auth.js';
import {
  IdentityError,
  IdentityReservationError,
  assertIdentityCoverageInTransaction,
  loadIdentityKeyConfig,
  normalizeIdentityEmail,
  reserveIdentityInTransaction,
} from './_identity.js';

const ROLES_PERMITIDOS = new Set(['admin', 'vendedor', 'leitor']);
const CAMPOS_PERMITIDOS = new Set([
  'action', 'nome', 'email', 'telefone', 'cargo', 'role', 'memberId', 'ativo', 'solicitacaoId',
]);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function erroHttp(status, codigo, mensagem) {
  return Object.assign(new Error(mensagem), { status, codigo });
}

function lerBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body || '{}'); } catch { throw erroHttp(400, 'corpo_invalido', 'Corpo da requisição inválido.'); }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw erroHttp(400, 'corpo_invalido', 'Corpo da requisição inválido.');
  }
  if (Object.keys(body).some((key) => !CAMPOS_PERMITIDOS.has(key))) {
    throw erroHttp(400, 'campo_nao_permitido', 'A requisição contém campos não permitidos.');
  }
  if (!new Set(['createPlaceholder', 'updateMember', 'setStatus', 'retireMember', 'approveUnlock']).has(body.action)) {
    throw erroHttp(400, 'acao_invalida', 'Ação de equipe inválida.');
  }
  if (body.action === 'approveUnlock') {
    if (Object.keys(body).some((key) => !['action', 'solicitacaoId'].includes(key)) ||
        typeof body.solicitacaoId !== 'string' || !body.solicitacaoId.trim() || body.solicitacaoId.includes('/')) {
      throw erroHttp(400, 'solicitacao_invalida', 'Solicitação não identificada.');
    }
    return { action: body.action, solicitacaoId: body.solicitacaoId.trim() };
  }
  if (body.action !== 'createPlaceholder') {
    if (typeof body.memberId !== 'string' || !body.memberId.trim() || body.memberId.includes('/')) {
      throw erroHttp(400, 'membro_invalido', 'Membro não identificado.');
    }
    if (body.action === 'setStatus' && typeof body.ativo !== 'boolean') {
      throw erroHttp(400, 'dados_invalidos', 'Informe um status válido.');
    }
    if (body.action === 'updateMember') {
      const allowed = new Set(['action', 'memberId', 'nome', 'telefone', 'cargo', 'role']);
      if (Object.keys(body).some((key) => !allowed.has(key))) {
        throw erroHttp(400, 'campo_nao_permitido', 'A requisição contém campos não permitidos.');
      }
      for (const field of ['nome', 'telefone', 'cargo', 'role']) {
        if (body[field] !== undefined && typeof body[field] !== 'string') {
          throw erroHttp(400, 'dados_invalidos', 'Os dados do membro devem ser texto.');
        }
      }
      const nome = body.nome === undefined ? undefined : body.nome.trim();
      const telefone = body.telefone === undefined ? undefined : body.telefone.trim();
      const cargo = body.cargo === undefined ? undefined : body.cargo.trim();
      const role = body.role === undefined ? undefined : body.role.trim().toLowerCase();
      if ((nome !== undefined && (!nome || nome.length > 160)) ||
          (telefone !== undefined && telefone.length > 80) ||
          (cargo !== undefined && cargo.length > 120) ||
          (role !== undefined && !ROLES_PERMITIDOS.has(role))) {
        throw erroHttp(400, 'dados_invalidos', 'Informe dados válidos para o membro.');
      }
      return { action: body.action, memberId: body.memberId.trim(), nome, telefone, cargo, role };
    }
    const allowed = body.action === 'setStatus'
      ? ['action', 'memberId', 'ativo']
      : ['action', 'memberId'];
    if (Object.keys(body).some((key) => !allowed.includes(key))) {
      throw erroHttp(400, 'campo_nao_permitido', 'A requisição contém campos não permitidos.');
    }
    return {
      action: body.action,
      memberId: body.memberId.trim(),
      ...(body.action === 'setStatus' ? { ativo: body.ativo } : {}),
    };
  }
  for (const field of ['nome', 'email', 'telefone', 'cargo', 'role']) {
    if (body[field] !== undefined && typeof body[field] !== 'string') {
      throw erroHttp(400, 'dados_invalidos', 'Os dados do membro devem ser texto.');
    }
  }

  const nome = String(body.nome || '').trim();
  let email;
  try { email = normalizeIdentityEmail(body.email); } catch {
    throw erroHttp(400, 'email_invalido', 'Informe um e-mail válido.');
  }
  const role = String(body.role || 'vendedor').trim().toLowerCase();
  const telefone = String(body.telefone || '').trim();
  const cargo = String(body.cargo || '').trim();
  if (!nome || nome.length > 160 || !EMAIL_REGEX.test(email) ||
      telefone.length > 80 || cargo.length > 120 || !ROLES_PERMITIDOS.has(role)) {
    throw erroHttp(400, 'dados_invalidos', 'Informe nome, e-mail, papel e dados de contato válidos.');
  }
  return { action: body.action, nome, email, telefone, cargo, role };
}

function respostaErroFirestore(error) {
  const code = String(error?.code || '').toLowerCase();
  const unavailable = ['unavailable', 'deadline-exceeded', 'resource-exhausted', 'internal']
    .some((fragment) => code.includes(fragment));
  return unavailable
    ? { status: 503, codigo: 'servico_indisponivel', mensagem: 'Serviço temporariamente indisponível.' }
    : { status: 500, codigo: 'erro_interno', mensagem: 'Não foi possível processar o membro.' };
}

async function exigirCoberturaIdentidade(tx, db) {
  let keyConfig;
  try { keyConfig = loadIdentityKeyConfig(process.env); } catch {
    throw erroHttp(503, 'indice_identidade_indisponivel', 'A cobertura de identidade precisa ser validada antes de alterar membros.');
  }
  try {
    await assertIdentityCoverageInTransaction(tx, db, keyConfig);
  } catch (error) {
    if (error instanceof IdentityReservationError && ['coverage_unproven', 'maintenance_lock_active', 'maintenance_lock_invalid'].includes(error.code)) {
      throw erroHttp(503, 'indice_identidade_indisponivel', 'A cobertura de identidade precisa ser validada antes de alterar membros.');
    }
    throw error;
  }
}

async function exigirEmailSemContaAuth(auth, email) {
  try {
    await auth.getUserByEmail(email);
    throw erroHttp(409, 'identidade_auth_existente', 'Este e-mail já pertence a uma conta autenticada; use o fluxo de convite.');
  } catch (error) {
    if (error.status) throw error;
    const code = String(error?.code || '').toLowerCase();
    if (code === 'auth/user-not-found') return;
    if (['auth/internal-error', 'auth/network-request-failed', 'auth/quota-exceeded', 'auth/too-many-requests'].includes(code)) {
      throw erroHttp(503, 'servico_indisponivel', 'Não foi possível validar a identidade agora.');
    }
    throw erroHttp(500, 'erro_interno', 'Não foi possível validar a identidade.');
  }
}

async function criarPlaceholder(db, auth, uid, dados) {
  await exigirEmailSemContaAuth(auth, dados.email);

  let keyConfig;
  try { keyConfig = loadIdentityKeyConfig(process.env); } catch {
    throw erroHttp(503, 'servico_indisponivel', 'O cadastro de membros está temporariamente indisponível.');
  }

  const usuarioRef = db.collection('usuarios').doc(uid);
  const profileRef = db.collection('usuarios').doc();
  const auditRef = db.collection('audit_logs').doc();

  await db.runTransaction(async (tx) => {
    const usuarioSnap = await tx.get(usuarioRef);
    if (!usuarioSnap.exists) throw erroHttp(403, 'perfil_nao_encontrado', 'Perfil do administrador não encontrado.');
    const perfilAdmin = usuarioSnap.data() || {};
    if (perfilAdmin.ativo !== true) throw erroHttp(403, 'usuario_inativo', 'Usuário inativo.');
    const roleAdmin = String(perfilAdmin.role || '').trim().toLowerCase();
    if (perfilAdmin.superAdmin === true || roleAdmin === 'superadmin' ||
        roleAdmin !== 'admin' || typeof perfilAdmin.empresaId !== 'string' ||
        !perfilAdmin.empresaId.trim() || perfilAdmin.empresaId !== perfilAdmin.empresaId.trim()) {
      throw erroHttp(403, 'permissao_negada', 'Somente administrador ativo de empresa pode criar membros.');
    }

    const empresaId = perfilAdmin.empresaId;
    const empresaRef = db.collection('empresas').doc(empresaId);
    const empresaSnap = await tx.get(empresaRef);
    if (!empresaSnap.exists) throw erroHttp(403, 'tenant_invalido', 'A empresa do administrador não está disponível.');

    const profile = {
      tipoIdentidade: 'placeholder',
      nome: dados.nome,
      email: dados.email,
      emailNormalizado: dados.email,
      telefone: dados.telefone,
      cargo: dados.cargo,
      role: dados.role,
      empresaId,
      superAdmin: false,
      ativo: false,
      statusEquipe: 'ativo',
      criadoPor: uid,
      dataCriacao: FieldValue.serverTimestamp(),
    };

    try {
      await reserveIdentityInTransaction(tx, db, {
        email: dados.email,
        keyConfig,
        candidate: { isRoot: false, isPlaceholder: true, profileId: profileRef.id, empresaId },
        profile,
      });
    } catch (error) {
      if (error instanceof IdentityError || error instanceof IdentityReservationError) {
        if (['coverage_unproven', 'invalid_hmac_configuration', 'maintenance_lock_active', 'maintenance_lock_invalid'].includes(error.code)) {
          throw erroHttp(503, 'indice_identidade_indisponivel', 'A cobertura de identidade precisa ser validada antes de criar membros.');
        }
        throw erroHttp(409, 'identidade_em_conflito', 'Este e-mail já está vinculado ou precisa de revisão.');
      }
      throw error;
    }

    tx.create(auditRef, {
      empresaId,
      modulo: 'equipe',
      acao: 'criar_placeholder',
      entidadeId: profileRef.id,
      entidadeNome: dados.nome,
      resumo: `Adicionou ${dados.nome} à equipe como ${dados.role}; acesso aguarda convite e criação de conta.`,
      autorUid: uid,
      autorNome: String(perfilAdmin.nome || '').trim(),
      autorEmail: String(perfilAdmin.email || '').trim(),
      autorPerfil: 'admin',
      antes: null,
      depois: { nome: dados.nome, email: dados.email, role: dados.role, statusEquipe: 'ativo' },
      camposAlterados: ['nome', 'email', 'role', 'statusEquipe'],
      criadoEm: FieldValue.serverTimestamp(),
    });
  });

  return { status: 201, body: { sucesso: true, membroId: profileRef.id, tipoIdentidade: 'placeholder' } };
}

async function modificarMembro(db, uid, dados) {
  const actorRef = db.collection('usuarios').doc(uid);
  const memberRef = db.collection('usuarios').doc(dados.memberId);
  const auditRef = db.collection('audit_logs').doc();

  return db.runTransaction(async (tx) => {
    const actorSnap = await tx.get(actorRef);
    if (!actorSnap.exists) throw erroHttp(403, 'perfil_nao_encontrado', 'Perfil do administrador não encontrado.');
    const actor = actorSnap.data() || {};
    const tenant = typeof actor.empresaId === 'string' ? actor.empresaId.trim() : '';
    if (actor.ativo !== true || actor.superAdmin === true ||
        String(actor.role || '').trim().toLowerCase() !== 'admin' || !tenant || actor.empresaId !== tenant) {
      throw erroHttp(403, 'permissao_negada', 'Somente administrador ativo de empresa pode gerenciar membros.');
    }
    if (dados.memberId === uid &&
        (dados.action === 'retireMember' || (dados.action === 'setStatus' && dados.ativo === false))) {
      throw erroHttp(409, 'acao_nao_permitida', 'O administrador não pode remover ou desativar a própria conta.');
    }

    const [companySnap, memberSnap] = await Promise.all([
      tx.get(db.collection('empresas').doc(tenant)),
      tx.get(memberRef),
    ]);
    if (!companySnap.exists) throw erroHttp(403, 'tenant_invalido', 'A empresa do administrador não está disponível.');
    if (!memberSnap.exists) throw erroHttp(404, 'membro_nao_encontrado', 'Membro não encontrado.');
    const member = memberSnap.data() || {};
    if (member.empresaId !== tenant || member.superAdmin === true || member.role === 'superadmin') {
      throw erroHttp(404, 'membro_nao_encontrado', 'Membro não encontrado.');
    }
    if (member.statusEquipe === 'removido') {
      throw erroHttp(409, 'membro_removido', 'O membro foi removido e não pode ser reativado por esta operação.');
    }

    await exigirCoberturaIdentidade(tx, db);

    let changes;
    let action;
    if (dados.action === 'updateMember') {
      changes = Object.fromEntries(Object.entries({
        nome: dados.nome,
        telefone: dados.telefone,
        cargo: dados.cargo,
        role: dados.role,
      }).filter(([, value]) => value !== undefined));
      if (!Object.keys(changes).length) throw erroHttp(400, 'dados_invalidos', 'Nenhum campo permitido informado.');
      action = 'atualizar';
    } else if (dados.action === 'setStatus') {
      changes = member.tipoIdentidade === 'placeholder'
        ? { statusEquipe: dados.ativo ? 'ativo' : 'inativo', ativo: false }
        : { ativo: dados.ativo, statusEquipe: dados.ativo ? 'ativo' : 'inativo' };
      action = 'atualizar';
    } else {
      changes = { statusEquipe: 'removido', ativo: false };
      action = 'excluir';
    }

    changes.atualizadoEm = FieldValue.serverTimestamp();
    tx.update(memberRef, changes);
    const after = { ...member, ...changes };
    tx.create(auditRef, {
      empresaId: tenant,
      modulo: 'equipe',
      acao: action,
      entidadeId: dados.memberId,
      entidadeNome: String(member.nome || member.email || dados.memberId).trim(),
      resumo: dados.action === 'retireMember'
        ? `Removeu o membro "${member.nome || member.email || dados.memberId}" da equipe; a reserva de identidade foi mantida.`
        : `Atualizou os dados do membro "${member.nome || member.email || dados.memberId}".`,
      autorUid: uid,
      autorNome: String(actor.nome || '').trim(),
      autorEmail: String(actor.email || '').trim(),
      autorPerfil: 'admin',
      antes: member,
      depois: after,
      camposAlterados: Object.keys(changes),
      criadoEm: FieldValue.serverTimestamp(),
    });
    return { status: 200, body: { sucesso: true, membroId: dados.memberId, statusEquipe: after.statusEquipe } };
  });
}

async function aprovarDesbloqueio(db, uid, dados) {
  const actorRef = db.collection('usuarios').doc(uid);
  const requestRef = db.collection('solicitacoesDesbloqueio').doc(dados.solicitacaoId);
  const auditRef = db.collection('audit_logs').doc();

  return db.runTransaction(async (tx) => {
    const actorSnap = await tx.get(actorRef);
    if (!actorSnap.exists) throw erroHttp(403, 'perfil_nao_encontrado', 'Perfil do administrador não encontrado.');
    const actor = actorSnap.data() || {};
    const tenant = typeof actor.empresaId === 'string' ? actor.empresaId.trim() : '';
    if (actor.ativo !== true || actor.superAdmin === true ||
        String(actor.role || '').trim().toLowerCase() !== 'admin' || !tenant || actor.empresaId !== tenant) {
      throw erroHttp(403, 'permissao_negada', 'Somente administrador ativo de empresa pode aprovar desbloqueios.');
    }

    const requestSnap = await tx.get(requestRef);
    if (!requestSnap.exists) throw erroHttp(404, 'solicitacao_nao_encontrada', 'Solicitação não encontrada.');
    const unlockRequest = requestSnap.data() || {};
    if (unlockRequest.empresaId !== tenant ||
        typeof unlockRequest.usuarioId !== 'string' || !unlockRequest.usuarioId.trim() ||
        unlockRequest.usuarioId.includes('/')) {
      throw erroHttp(404, 'solicitacao_nao_encontrada', 'Solicitação não encontrada.');
    }
    if (!['pendente', 'aprovada'].includes(unlockRequest.status)) {
      throw erroHttp(409, 'solicitacao_resolvida', 'A solicitação já foi resolvida.');
    }

    const companyRef = db.collection('empresas').doc(tenant);
    const memberRef = db.collection('usuarios').doc(unlockRequest.usuarioId);
    const [companySnap, memberSnap] = await Promise.all([tx.get(companyRef), tx.get(memberRef)]);
    if (!companySnap.exists) throw erroHttp(403, 'tenant_invalido', 'A empresa do administrador não está disponível.');
    if (!memberSnap.exists) throw erroHttp(404, 'membro_nao_encontrado', 'Membro não encontrado.');
    const member = memberSnap.data() || {};
    if (member.empresaId !== tenant || member.superAdmin === true ||
        String(member.role || '').trim().toLowerCase() === 'superadmin' ||
        member.tipoIdentidade === 'placeholder' ||
        member.statusEquipe === 'removido' ||
        (member.uid !== undefined && member.uid !== unlockRequest.usuarioId)) {
      throw erroHttp(404, 'membro_nao_encontrado', 'Membro não encontrado.');
    }

    if (unlockRequest.status === 'aprovada' && member.ativo === true) {
      return { status: 200, body: { sucesso: true, solicitacaoId: requestRef.id, repetido: true } };
    }

    // Todas as leituras terminam antes das gravações; perfil, solicitação e
    // auditoria são confirmados atomicamente para permitir retry seguro.
    await exigirCoberturaIdentidade(tx, db);

    const timestamp = FieldValue.serverTimestamp();
    tx.update(memberRef, { ativo: true, statusEquipe: 'ativo', atualizadoEm: timestamp });
    tx.update(requestRef, { status: 'aprovada', resolvidoEm: timestamp });
    tx.create(auditRef, {
      empresaId: tenant,
      modulo: 'equipe',
      acao: 'aprovar_desbloqueio',
      entidadeId: unlockRequest.usuarioId,
      entidadeNome: String(unlockRequest.nome || member.nome || unlockRequest.email || unlockRequest.usuarioId).trim(),
      resumo: `Aprovou o desbloqueio e reativou a conta de "${unlockRequest.nome || member.nome || unlockRequest.usuarioId}".`,
      autorUid: uid,
      autorNome: String(actor.nome || '').trim(),
      autorEmail: String(actor.email || '').trim(),
      autorPerfil: 'admin',
      antes: { ativo: member.ativo === true, solicitacaoStatus: unlockRequest.status },
      depois: { ativo: true, solicitacaoStatus: 'aprovada' },
      camposAlterados: ['ativo', 'statusEquipe', 'solicitacaoStatus'],
      criadoEm: timestamp,
    });
    return { status: 200, body: { sucesso: true, solicitacaoId: requestRef.id, repetido: false } };
  });
}

export default async function handler(req, res) {
  res.setHeader?.('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ sucesso: false, erro: 'method_not_allowed', mensagem: 'Método não permitido.' });
  const decoded = await exigirUsuarioAutenticado(req, res);
  if (!decoded) return;
  if (decoded.superAdmin === true || decoded.currentCustomClaims?.superAdmin === true) {
    return res.status(403).json({ sucesso: false, erro: 'root_independente', mensagem: 'Root não pode criar membros de empresa.' });
  }

  try {
    const dados = lerBody(req);
    const app = ensureAdminApp();
    const db = getFirestore(app);
    const auth = getAuth(app);
    const resultado = dados.action === 'createPlaceholder'
      ? await criarPlaceholder(db, auth, decoded.uid, dados)
      : dados.action === 'approveUnlock'
        ? await aprovarDesbloqueio(db, decoded.uid, dados)
        : await modificarMembro(db, decoded.uid, dados);
    return res.status(resultado.status).json(resultado.body);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ sucesso: false, erro: error.codigo, mensagem: error.message });
    console.error('Falha ao gerenciar membro:', error?.code || 'erro_interno');
    const falha = respostaErroFirestore(error);
    return res.status(falha.status).json({ sucesso: false, erro: falha.codigo, mensagem: falha.mensagem });
  }
}
