import { createHash, randomBytes } from 'node:crypto';
import { getFirestore, FieldValue, FieldPath } from 'firebase-admin/firestore';
import { exigirUsuarioAutenticado, ensureAdminApp } from './_auth.js';

const PRAZO_CONVITE_MS = 7 * 24 * 60 * 60 * 1000;
const ROLES_CONVITE_PERMITIDOS = new Set(['vendedor', 'leitor']);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LIMITE_LISTAGEM_CONVITES = 100;
const TAMANHO_LOTE_MIGRACAO = 100;

class ErroHttp extends Error {
  constructor(status, codigo, mensagem) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo;
  }
}

function gerarToken() {
  return randomBytes(32).toString('base64url');
}

function hashToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function criarChaveUnicaConvite(empresaId, email) {
  return createHash('sha256')
    .update(`${empresaId}\0${email}`, 'utf8')
    .digest('hex');
}

function conviteAtivoParaEmail(convite, empresaId, email, agora) {
  if (!convite || convite.status !== 'pendente') return false;
  if (String(convite.empresaId || '').trim() !== empresaId) return false;
  if (String(convite.email || '').trim().toLowerCase() !== email) return false;
  const expiraMs = obterMillis(convite.expiraEm);
  return expiraMs !== null && expiraMs > agora;
}

function normalizarEmailConvite(email) {
  return String(email || '').trim().toLowerCase();
}

function obterMillis(expiraEm) {
  if (!expiraEm) return null;
  if (typeof expiraEm.toMillis === 'function') return expiraEm.toMillis();
  if (typeof expiraEm.seconds === 'number') return expiraEm.seconds * 1000;
  if (expiraEm instanceof Date) return expiraEm.getTime();
  const valor = new Date(expiraEm).getTime();
  return Number.isFinite(valor) ? valor : null;
}

function exigirAdminDoPerfil(snapshot) {
  if (!snapshot.exists) {
    throw new ErroHttp(403, 'perfil_nao_encontrado', 'Perfil de usuário não encontrado.');
  }

  const perfil = snapshot.data() || {};
  if (perfil.ativo !== true) {
    throw new ErroHttp(403, 'usuario_inativo', 'Usuário inativo.');
  }

  const role = String(perfil.role || '').trim().toLowerCase();
  if (perfil.superAdmin === true || role === 'superadmin') {
    throw new ErroHttp(403, 'root_independente', 'O perfil Root não gerencia convites de empresas.');
  }
  if (role !== 'admin') {
    throw new ErroHttp(403, 'permissao_negada', 'Apenas administradores podem gerenciar convites.');
  }

  const empresaId = String(perfil.empresaId || '').trim();
  if (!empresaId) {
    throw new ErroHttp(403, 'tenant_invalido', 'O perfil não possui empresa válida.');
  }

  return { perfil, empresaId };
}

function erroFirestore(error) {
  const code = String(error?.code || '').toLowerCase();
  const indisponivel = ['unavailable', 'deadline-exceeded', 'resource-exhausted', 'internal']
    .some((parte) => code.includes(parte));
  return indisponivel
    ? { status: 503, codigo: 'servico_indisponivel', mensagem: 'Serviço temporariamente indisponível.' }
    : { status: 500, codigo: 'erro_interno', mensagem: 'Não foi possível processar o convite.' };
}

function lerBody(req) {
  let body;
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch {
    throw new ErroHttp(400, 'corpo_invalido', 'Corpo da requisição inválido.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ErroHttp(400, 'corpo_invalido', 'Corpo da requisição inválido.');
  }
  return body;
}

async function criarConvite(db, uid, body) {
  const email = normalizarEmailConvite(body.email);
  if (!EMAIL_REGEX.test(email)) {
    throw new ErroHttp(400, 'email_invalido', 'Informe um e-mail valido para o convite.');
  }

  const role = String(body.role || 'vendedor').trim().toLowerCase();
  if (!ROLES_CONVITE_PERMITIDOS.has(role)) {
    throw new ErroHttp(400, 'role_invalida', 'Papel de convite invalido.');
  }

  const token = gerarToken();
  const expiraEm = new Date(Date.now() + PRAZO_CONVITE_MS);
  const usuarioRef = db.collection('usuarios').doc(uid);
  const convitesRef = db.collection('convites');
  const conviteRef = convitesRef.doc();
  const auditRef = db.collection('audit_logs').doc();
  await db.runTransaction(async (tx) => {
    const usuarioSnap = await tx.get(usuarioRef);
    const autorizado = exigirAdminDoPerfil(usuarioSnap);
    const { empresaId, perfil } = autorizado;

    const migracaoTenantRef = db.collection('conviteIndexMigracoes').doc(empresaId);
    const empresaSnap = await tx.get(db.collection('empresas').doc(empresaId));
    const migracaoSnap = await tx.get(migracaoTenantRef);
    if (!empresaSnap.exists) {
      throw new ErroHttp(404, 'empresa_nao_encontrada', 'A empresa do perfil nao existe.');
    }
    if (!migracaoSnap.exists || migracaoSnap.data()?.status !== 'concluido' || (migracaoSnap.data()?.conflitos || 0) > 0) {
      throw new ErroHttp(409, 'indice_nao_pronto', 'O índice de convites desta empresa ainda não foi validado.');
    }

    const lockRef = db.collection('conviteLocks').doc(criarChaveUnicaConvite(empresaId, email));
    const lockSnap = await tx.get(lockRef);
    const conviteReferenciadoId = lockSnap.exists ? String(lockSnap.data()?.conviteId || '') : '';
    const conviteReferenciadoSnap = conviteReferenciadoId
      ? await tx.get(convitesRef.doc(conviteReferenciadoId))
      : null;
    const agora = Date.now();
    if (conviteReferenciadoSnap?.exists && conviteAtivoParaEmail(conviteReferenciadoSnap.data() || {}, empresaId, email, agora)) {
      throw new ErroHttp(409, 'convite_duplicado', 'Ja existe um convite pendente e valido para este e-mail.');
    }

    tx.create(conviteRef, {
      email,
      empresaId,
      role,
      tokenHash: hashToken(token),
      tokenVersion: 1,
      status: 'pendente',
      usoUnico: true,
      expiraEm,
      criadoPorUid: uid,
      dataCriacao: FieldValue.serverTimestamp(),
    });
    tx.set(lockRef, {
      empresaId,
      email,
      conviteId: conviteRef.id,
      atualizadoEm: FieldValue.serverTimestamp(),
    });
    tx.set(auditRef, {
      empresaId,
      modulo: 'equipe',
      acao: 'criar',
      entidadeId: conviteRef.id,
      entidadeNome: email,
      resumo: `Gerou convite de acesso (${role}) para ${email}.`,
      usuarioId: uid,
      usuarioEmail: String(perfil.email || '').trim().toLowerCase(),
      usuarioNome: String(perfil.nome || '').trim(),
      antes: null,
      depois: { email, role, status: 'pendente', expiraEm },
      dataCriacao: FieldValue.serverTimestamp(),
    });
  });

  return {
    status: 201,
    body: {
      sucesso: true,
      conviteId: conviteRef.id,
      token,
      tokenVersion: 1,
      expiraEm: expiraEm.toISOString(),
    },
  };
}

async function migrarIndiceConvites(db, uid) {
  const usuarioRef = db.collection('usuarios').doc(uid);
  const resultado = await db.runTransaction(async (tx) => {
    const usuarioSnap = await tx.get(usuarioRef);
    const { empresaId } = exigirAdminDoPerfil(usuarioSnap);
    const empresaSnap = await tx.get(db.collection('empresas').doc(empresaId));
    if (!empresaSnap.exists) {
      throw new ErroHttp(404, 'empresa_nao_encontrada', 'A empresa do perfil não existe.');
    }
    const migracaoRef = db.collection('conviteIndexMigracoes').doc(empresaId);
    const migracaoSnap = await tx.get(migracaoRef);

    if (migracaoSnap.exists && migracaoSnap.data()?.status === 'concluido') {
      return { concluido: true, migracao: migracaoSnap.data() };
    }

    const anterior = migracaoSnap.exists ? migracaoSnap.data() || {} : {};
    const reiniciarAposConflitos = anterior.status === 'conflitos';
    const migracao = {
      empresaId,
      status: 'migrando',
      cursor: reiniciarAposConflitos ? null : (anterior.cursor || null),
      processados: reiniciarAposConflitos ? 0 : (anterior.processados || 0),
      conflitos: reiniciarAposConflitos ? 0 : (anterior.conflitos || 0),
      exemplosConflitos: reiniciarAposConflitos ? [] : [...(anterior.exemplosConflitos || [])],
      iniciadoPorUid: anterior.iniciadoPorUid || uid,
      atualizadoEm: FieldValue.serverTimestamp(),
    };

    let query = db.collection('convites')
      .where('empresaId', '==', empresaId)
      .orderBy(FieldPath.documentId())
      .limit(TAMANHO_LOTE_MIGRACAO);
    if (migracao.cursor) query = query.startAfter(migracao.cursor);
    const pagina = await tx.get(query);
    const agora = Date.now();
    const grupos = new Map();
    const idsPagina = new Set(pagina.docs.map((docSnap) => docSnap.id));

    for (const docSnap of pagina.docs) {
      const convite = docSnap.data() || {};
      if (convite.status !== 'pendente') continue;
      const emailNormalizado = normalizarEmailConvite(convite.email);
      const expiraMs = obterMillis(convite.expiraEm);
      if (!expiraMs || expiraMs <= agora) continue;
      if (!EMAIL_REGEX.test(emailNormalizado)) {
        migracao.conflitos += 1;
        if (migracao.exemplosConflitos.length < 20) migracao.exemplosConflitos.push(docSnap.id);
        continue;
      }
      const chave = criarChaveUnicaConvite(empresaId, emailNormalizado);
      if (!grupos.has(chave)) grupos.set(chave, { email: emailNormalizado, docs: [] });
      grupos.get(chave).docs.push(docSnap);
    }

    const gruposIndexados = [...grupos.entries()];
    const locks = await Promise.all(gruposIndexados.map(([chave]) =>
      tx.get(db.collection('conviteLocks').doc(chave))
    ));
    const lockAlvos = await Promise.all(gruposIndexados.map(([,], index) => {
      const lock = locks[index];
      const conviteId = lock.exists ? String(lock.data()?.conviteId || '') : '';
      return conviteId ? tx.get(db.collection('convites').doc(conviteId)) : null;
    }));

    for (let index = 0; index < gruposIndexados.length; index += 1) {
      const [chave, grupo] = gruposIndexados[index];
      const lockRef = db.collection('conviteLocks').doc(chave);
      const lockSnap = locks[index];
      const lockAlvo = lockAlvos[index];
      const docs = grupo.docs;
      const lockId = lockSnap.exists ? String(lockSnap.data()?.conviteId || '') : '';
      const lockAlvoAtivo = lockAlvo?.exists && conviteAtivoParaEmail(
        lockAlvo.data() || {}, empresaId, grupo.email, agora
      );
      const ativosNoLote = docs.filter((docSnap) => conviteAtivoParaEmail(
        docSnap.data() || {}, empresaId, grupo.email, agora
      ));
      const lockAlvoDentroDoLote = idsPagina.has(lockId) && ativosNoLote.some((docSnap) => docSnap.id === lockId);

      if (docs.length > 1) {
        migracao.conflitos += docs.length - 1;
        for (const docSnap of docs.slice(1)) {
          if (migracao.exemplosConflitos.length < 20) migracao.exemplosConflitos.push(docSnap.id);
        }
      }
      if (lockAlvoAtivo && lockId !== docs[0]?.id && !lockAlvoDentroDoLote) {
        migracao.conflitos += 1;
        if (migracao.exemplosConflitos.length < 20) migracao.exemplosConflitos.push(docs[0]?.id);
      }

      if (docs.length !== 1 || (lockAlvoAtivo && lockId !== docs[0].id)) continue;
      const docSnap = docs[0];
      const lockData = {
        empresaId,
        email: grupo.email,
        conviteId: docSnap.id,
        atualizadoEm: FieldValue.serverTimestamp(),
      };
      if (lockSnap.exists) {
        if (lockId !== docSnap.id) tx.set(lockRef, lockData);
      } else {
        tx.create(lockRef, lockData);
      }
    }

    migracao.processados += pagina.docs.length;
    migracao.cursor = pagina.docs.length ? pagina.docs[pagina.docs.length - 1].id : migracao.cursor;
    const fimDaColecao = pagina.docs.length < TAMANHO_LOTE_MIGRACAO;
    if (fimDaColecao) {
      migracao.status = migracao.conflitos === 0 ? 'concluido' : 'conflitos';
      migracao.concluidoEm = migracao.status === 'concluido' ? FieldValue.serverTimestamp() : null;
    }
    tx.set(migracaoRef, migracao);
    return { concluido: migracao.status === 'concluido', migracao };
  });

  return {
    status: 200,
    body: {
      sucesso: true,
      migracao: {
        status: resultado.migracao.status,
        cursor: resultado.migracao.cursor || null,
        processados: resultado.migracao.processados || 0,
        conflitos: resultado.migracao.conflitos || 0,
        exemplosConflitos: resultado.migracao.exemplosConflitos || [],
      },
      concluido: resultado.concluido,
    },
  };
}

async function rotacionarConvite(db, uid, body) {
  const conviteId = String(body.conviteId || '').trim();
  const versaoEsperada = body.tokenVersion;
  if (!conviteId || !Number.isInteger(versaoEsperada) || versaoEsperada < 0) {
    throw new ErroHttp(400, 'parametros_invalidos', 'Informe conviteId e tokenVersion válidos.');
  }

  const token = gerarToken();
  const usuarioRef = db.collection('usuarios').doc(uid);
  const conviteRef = db.collection('convites').doc(conviteId);
  const auditRef = db.collection('audit_logs').doc();
  let novaVersao;
  let expiraEm;

  await db.runTransaction(async (tx) => {
    const [usuarioSnap, conviteSnap] = await Promise.all([
      tx.get(usuarioRef),
      tx.get(conviteRef),
    ]);
    const { perfil, empresaId } = exigirAdminDoPerfil(usuarioSnap);
    const empresaSnap = await tx.get(db.collection('empresas').doc(empresaId));
    if (!empresaSnap.exists) {
      throw new ErroHttp(404, 'empresa_nao_encontrada', 'A empresa do perfil não existe.');
    }

    if (!conviteSnap.exists) {
      throw new ErroHttp(404, 'convite_nao_encontrado', 'Convite não encontrado.');
    }

    const convite = conviteSnap.data() || {};
    if (String(convite.empresaId || '').trim() !== empresaId) {
      throw new ErroHttp(404, 'convite_nao_encontrado', 'Convite não encontrado.');
    }
    if (convite.status !== 'pendente') {
      throw new ErroHttp(409, 'convite_indisponivel', 'Somente convites pendentes podem ser rotacionados.');
    }
    const role = String(convite.role || '').trim().toLowerCase();
    if (!ROLES_CONVITE_PERMITIDOS.has(role)) {
      throw new ErroHttp(409, 'role_invalida', 'Convites com papel nao permitido nao podem ser rotacionados.');
    }

    const expiraMs = obterMillis(convite.expiraEm);
    if (!expiraMs || expiraMs <= Date.now()) {
      throw new ErroHttp(409, 'convite_expirado', 'Convites expirados não podem ser rotacionados.');
    }

    const versaoAtual = Number.isInteger(convite.tokenVersion) ? convite.tokenVersion : 0;
    if (versaoEsperada !== versaoAtual) {
      throw new ErroHttp(409, 'versao_desatualizada', 'O convite foi alterado por outra requisição. Atualize a lista e tente novamente.');
    }

    novaVersao = versaoAtual + 1;
    expiraEm = convite.expiraEm;
    tx.update(conviteRef, {
      tokenHash: hashToken(token),
      token: FieldValue.delete(),
      tokenVersion: novaVersao,
      tokenRotacionadoEm: FieldValue.serverTimestamp(),
      atualizadoEm: FieldValue.serverTimestamp(),
    });
    tx.set(auditRef, {
      empresaId,
      modulo: 'equipe',
      acao: 'atualizar',
      entidadeId: conviteId,
      entidadeNome: String(convite.email || '').trim(),
      resumo: `Rotacionou o token do convite pendente para ${String(convite.email || '').trim()}.`,
      usuarioId: uid,
      usuarioEmail: String(perfil.email || '').trim().toLowerCase(),
      usuarioNome: String(perfil.nome || '').trim(),
      antes: { email: convite.email || '', role, status: 'pendente', tokenVersion: versaoAtual },
      depois: { email: convite.email || '', role, status: 'pendente', tokenVersion: novaVersao },
      dataCriacao: FieldValue.serverTimestamp(),
    });
  });

  return {
    status: 200,
    body: {
      sucesso: true,
      conviteId,
      token,
      tokenVersion: novaVersao,
      expiraEm: expiraEm instanceof Date ? expiraEm.toISOString() : new Date(obterMillis(expiraEm)).toISOString(),
    },
  };
}

async function listarConvites(db, uid) {
  const usuarioRef = db.collection('usuarios').doc(uid);
  const convitesRef = db.collection('convites');

  return db.runTransaction(async (tx) => {
    const usuarioSnap = await tx.get(usuarioRef);
    const { empresaId } = exigirAdminDoPerfil(usuarioSnap);
    const empresaSnap = await tx.get(db.collection('empresas').doc(empresaId));
    if (!empresaSnap.exists) {
      throw new ErroHttp(404, 'empresa_nao_encontrada', 'A empresa do perfil não existe.');
    }
    const convitesQuery = convitesRef
      .where('empresaId', '==', empresaId)
      .where('status', '==', 'pendente')
      .limit(LIMITE_LISTAGEM_CONVITES);
    const snapshot = await tx.get(convitesQuery);
    const agora = Date.now();
    const convites = snapshot.docs.flatMap((docSnap) => {
      const convite = docSnap.data() || {};
      const expiraMs = obterMillis(convite.expiraEm);
      if (!expiraMs || expiraMs <= agora) return [];
      return {
        id: docSnap.id,
        email: String(convite.email || ''),
        empresaId,
        role: String(convite.role || ''),
        status: String(convite.status || ''),
        expiraEm: expiraMs ? new Date(expiraMs).toISOString() : null,
        tokenVersion: Number.isInteger(convite.tokenVersion) ? convite.tokenVersion : 0,
      };
    });
    return {
      sucesso: true,
      convites,
      limiteAplicado: LIMITE_LISTAGEM_CONVITES,
      podeHaverMais: snapshot.docs.length === LIMITE_LISTAGEM_CONVITES,
    };
  });
}

async function cancelarConvite(db, uid, conviteId) {
  const id = String(conviteId || '').trim();
  if (!id) {
    throw new ErroHttp(400, 'convite_id_obrigatorio', 'Informe o ID do convite.');
  }

  const usuarioRef = db.collection('usuarios').doc(uid);
  const conviteRef = db.collection('convites').doc(id);
  const auditRef = db.collection('audit_logs').doc();

  await db.runTransaction(async (tx) => {
    const [usuarioSnap, conviteSnap] = await Promise.all([
      tx.get(usuarioRef),
      tx.get(conviteRef),
    ]);
    const { perfil, empresaId } = exigirAdminDoPerfil(usuarioSnap);
    const empresaSnap = await tx.get(db.collection('empresas').doc(empresaId));
    if (!empresaSnap.exists) {
      throw new ErroHttp(404, 'empresa_nao_encontrada', 'A empresa do perfil não existe.');
    }

    if (!conviteSnap.exists) {
      throw new ErroHttp(404, 'convite_nao_encontrado', 'Convite não encontrado.');
    }

    const convite = conviteSnap.data() || {};
    if (String(convite.empresaId || '').trim() !== empresaId) {
      throw new ErroHttp(404, 'convite_nao_encontrado', 'Convite não encontrado.');
    }
    if (convite.status !== 'pendente') {
      throw new ErroHttp(409, 'convite_indisponivel', 'Somente convites pendentes podem ser cancelados.');
    }

    const expiraMs = obterMillis(convite.expiraEm);
    if (!expiraMs || expiraMs <= Date.now()) {
      throw new ErroHttp(409, 'convite_expirado', 'Convites expirados não podem ser cancelados por esta operação.');
    }

    tx.update(conviteRef, {
      status: 'cancelado',
      canceladoPorUid: uid,
      canceladoEm: FieldValue.serverTimestamp(),
      atualizadoEm: FieldValue.serverTimestamp(),
    });

    tx.set(auditRef, {
      empresaId,
      modulo: 'equipe',
      acao: 'cancelar_convite',
      entidadeId: id,
      entidadeNome: String(convite.email || '').trim(),
      resumo: `Cancelou o convite pendente para ${String(convite.email || '').trim()}.`,
      usuarioId: uid,
      usuarioEmail: String(perfil.email || '').trim().toLowerCase(),
      usuarioNome: String(perfil.nome || '').trim(),
      antes: {
        email: convite.email || '',
        role: convite.role || '',
        status: 'pendente',
      },
      depois: { status: 'cancelado' },
      dataCriacao: FieldValue.serverTimestamp(),
    });
  });

  return { status: 200, body: { sucesso: true, conviteId: id, status: 'cancelado' } };
}

export default async function handler(req, res) {
  res.setHeader?.('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    return res.status(405).json({ sucesso: false, erro: 'method_not_allowed', mensagem: 'Método não permitido.' });
  }

  const decodedToken = await exigirUsuarioAutenticado(req, res);
  if (!decodedToken) return;
  if (decodedToken.superAdmin === true || decodedToken.currentCustomClaims?.superAdmin === true) {
    return res.status(403).json({ sucesso: false, erro: 'root_independente', mensagem: 'O perfil Root não gerencia convites de empresas.' });
  }

  try {
    const body = lerBody(req);
    const app = ensureAdminApp();
    const db = getFirestore(app);
    let resultado;

    if (body.action === 'create') {
      resultado = await criarConvite(db, decodedToken.uid, body);
    } else if (body.action === 'rotate') {
      resultado = await rotacionarConvite(db, decodedToken.uid, body);
    } else if (body.action === 'list') {
      resultado = { status: 200, body: await listarConvites(db, decodedToken.uid) };
    } else if (body.action === 'cancel') {
      resultado = await cancelarConvite(db, decodedToken.uid, body.conviteId);
    } else if (body.action === 'migrateIndex') {
      resultado = await migrarIndiceConvites(db, decodedToken.uid);
    } else {
      throw new ErroHttp(400, 'acao_invalida', 'Ação inválida. Use create, rotate, list, cancel ou migrateIndex.');
    }

    return res.status(resultado.status).json(resultado.body);
  } catch (error) {
    if (error instanceof ErroHttp) {
      return res.status(error.status).json({ sucesso: false, erro: error.codigo, mensagem: error.message });
    }
    console.error('Falha ao gerenciar convite:', error?.message || error);
    const falha = erroFirestore(error);
    return res.status(falha.status).json({ sucesso: false, erro: falha.codigo, mensagem: falha.mensagem });
  }
}
