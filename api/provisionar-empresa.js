/**
 * Provisiona uma nova empresa e o seu primeiro administrador.
 * A conta Auth pode ser preexistente. Todas as gravações privilegiadas são
 * determinadas e executadas pelo servidor.
 */
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { ensureAdminApp } from './_auth.js';
import {
  IdentityError,
  IdentityReservationError,
  deriveIdentityKey,
  loadIdentityKeyConfig,
  normalizeIdentityEmail,
  reserveIdentityInTransaction,
  validateIdentityRecord,
} from './_identity.js';
import {
  ONBOARDING_COLLECTION,
  ONBOARDING_PURPOSE,
  OnboardingError,
  assertOnboardingRecord,
  consumeOnboardingGrant,
} from './_onboarding.js';

const CAMPOS_PERMITIDOS = new Set(['nome', 'nomeEmpresa', 'segmento']);
// O índice vazio só é válido se o ID não estiver associado a dados anteriores.
const HISTORICO_EMPRESA = [
  'convites', 'conviteLocks', 'provisionamentos', 'usuarios', 'identityEmailKeys',
  'audit_logs', 'contatos', 'negocios', 'produtos', 'tarefas', 'chamados',
  'solicitacoes_compra', 'solicitacoesDesbloqueio', 'whatsapp_sessoes', 'sessoes_telegram', 'webhook_eventos',
];
const CHAVE_IDEMPOTENCIA_RE = /^[A-Za-z0-9._:-]{16,128}$/;

function erroApi(status, codigo, mensagem) {
  const erro = new Error(mensagem);
  erro.status = status;
  erro.codigo = codigo;
  return erro;
}

function sha256(valor) {
  return createHash('sha256').update(valor, 'utf8').digest('hex');
}

function obterAppAdmin() {
  return ensureAdminApp();
}

function extrairBearer(req) {
  const header = String(req.headers?.authorization || req.headers?.Authorization || '').trim();
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || '';
}

function lerCorpo(req) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { throw erroApi(400, 'corpo_invalido', 'Corpo da requisição inválido.'); }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw erroApi(400, 'corpo_invalido', 'Corpo da requisição inválido.');
  }
  if (Object.keys(body).some((key) => !CAMPOS_PERMITIDOS.has(key))) {
    throw erroApi(400, 'campo_nao_permitido', 'A requisição contém campos não permitidos.');
  }
  if (typeof body.nome !== 'string' || typeof body.nomeEmpresa !== 'string' ||
      (body.segmento !== undefined && typeof body.segmento !== 'string')) {
    throw erroApi(400, 'dados_invalidos', 'Informe nome, empresa e segmento em formato válido.');
  }
  const nome = body.nome.trim();
  const nomeEmpresa = body.nomeEmpresa.trim();
  const segmento = (body.segmento || '').trim() || 'Outros';
  if (!nome || nome.length > 160 || !nomeEmpresa || nomeEmpresa.length > 160 || segmento.length > 100) {
    throw erroApi(400, 'dados_invalidos', 'Informe nome e nome da empresa válidos.');
  }
  return { nome, nomeEmpresa, segmento };
}

function verificarElegibilidade(decoded, authUser) {
  // Extensão futura para CAPTCHA: inserir verificador real antes da transação.
  // Nenhum token de CAPTCHA é aceito enquanto não houver validação de provedor.
  if (decoded.superAdmin === true || authUser.customClaims?.superAdmin === true) {
    throw erroApi(403, 'identidade_inelegivel', 'Esta conta não pode iniciar um provisionamento público.');
  }
  if (authUser.disabled) {
    throw erroApi(403, 'identidade_inelegivel', 'Esta conta não pode iniciar um provisionamento público.');
  }
  if (authUser.emailVerified !== true) {
    throw erroApi(403, 'email_nao_verificado', 'Verifique o e-mail antes de provisionar uma empresa.');
  }
  let email;
  try { email = normalizeIdentityEmail(authUser.email); } catch {
    throw erroApi(403, 'identidade_inelegivel', 'A conta precisa ter um e-mail verificado válido.');
  }
  return email;
}

function falhaServidor(error) {
  const code = String(error?.code || '').toLowerCase();
  const indisponivel = ['unavailable', 'deadline-exceeded', 'resource-exhausted', 'internal']
    .some((fragmento) => code.includes(fragmento));
  return indisponivel
    ? { status: 503, codigo: 'servico_indisponivel', mensagem: 'Serviço temporariamente indisponível.' }
    : { status: 500, codigo: 'erro_interno', mensagem: 'Não foi possível concluir o provisionamento.' };
}

function classificarErroAdminAuth(error) {
  const codigo = String(error?.code || '').toLowerCase();
  const tokensInvalidos = new Set([
    'auth/argument-error',
    'auth/id-token-expired',
    'auth/id-token-revoked',
    'auth/invalid-id-token',
  ]);
  const identidadeInelegivel = new Set([
    'auth/user-disabled',
    'auth/user-not-found',
  ]);
  const indisponibilidade = new Set([
    'auth/internal-error',
    'auth/quota-exceeded',
    'auth/too-many-requests',
    'auth/network-request-failed',
    'app/network-error',
    'app/network-timeout',
    'unavailable',
    'deadline-exceeded',
    'resource-exhausted',
  ]);

  if (tokensInvalidos.has(codigo)) {
    return { status: 401, codigo: 'invalid_token', mensagem: 'Sessão inválida, expirada ou revogada.' };
  }
  if (identidadeInelegivel.has(codigo)) {
    return { status: 403, codigo: 'identidade_inelegivel', mensagem: 'Esta conta não pode iniciar um provisionamento público.' };
  }
  if (indisponibilidade.has(codigo)) {
    return { status: 503, codigo: 'servico_indisponivel', mensagem: 'Não foi possível validar a conta agora.' };
  }
  return { status: 500, codigo: 'erro_interno', mensagem: 'Não foi possível validar a conta agora.' };
}

function classificarErroOnboarding(error) {
  if (!(error instanceof OnboardingError)) return null;
  const bloqueios = new Set(['grant_missing', 'expired_grant', 'terminal_grant', 'unauthorized_issuer', 'ineligible_identity', 'unverified_email', 'target_mismatch']);
  return bloqueios.has(error.code)
    ? erroApi(403, 'finalidade_indisponivel', 'Esta identidade não está autorizada a provisionar uma empresa.')
    : erroApi(409, 'revisao_necessaria', 'A finalidade empresarial requer revisão antes do provisionamento.');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ sucesso: false, erro: 'method_not_allowed', mensagem: 'Método não permitido.' });
  }

  const idToken = extrairBearer(req);
  if (!idToken) return res.status(401).json({ sucesso: false, erro: 'unauthenticated', mensagem: 'Token de autenticação ausente.' });

  let body;
  let idempotencyKey;
  try {
    body = lerCorpo(req);
    idempotencyKey = String(req.headers?.['idempotency-key'] || req.headers?.['Idempotency-Key'] || '').trim();
    if (!CHAVE_IDEMPOTENCIA_RE.test(idempotencyKey)) {
      throw erroApi(400, 'idempotency_key_invalida', 'Informe uma chave de idempotência válida.');
    }
  } catch (error) {
    return res.status(error.status || 400).json({ sucesso: false, erro: error.codigo || 'corpo_invalido', mensagem: error.message });
  }

  let app;
  let db;
  let auth;
  try {
    app = obterAppAdmin();
    auth = getAuth(app);
    db = getFirestore(app);
  } catch (error) {
    console.error('Falha ao inicializar Firebase Admin:', error?.code || 'erro_interno');
    return res.status(503).json({ sucesso: false, erro: 'servico_indisponivel', mensagem: 'Serviço temporariamente indisponível.' });
  }

  let decoded;
  let authUser;
  try {
    decoded = await auth.verifyIdToken(idToken, true);
    if (!decoded?.uid) throw Object.assign(new Error('Invalid token'), { code: 'auth/invalid-id-token' });
    authUser = await auth.getUser(decoded.uid);
  } catch (error) {
    const falha = classificarErroAdminAuth(error);
    if (falha.status >= 500) {
      console.error('Falha ao validar identidade do provisionamento:', error?.code || 'erro_interno');
    }
    return res.status(falha.status).json({ sucesso: false, erro: falha.codigo, mensagem: falha.mensagem });
  }

  let email;
  try {
    email = verificarElegibilidade(decoded, authUser);
  } catch (error) {
    return res.status(error.status).json({ sucesso: false, erro: error.codigo, mensagem: error.message });
  }

  const uid = decoded.uid;
  const autorNome = String(authUser.displayName || '').trim() || 'Administrador inicial';
  const payloadHash = sha256(JSON.stringify(body));
  const keyHash = sha256(idempotencyKey);
  let keyConfig;
  try {
    keyConfig = loadIdentityKeyConfig(process.env);
  } catch {
    return res.status(503).json({ sucesso: false, erro: 'servico_indisponivel', mensagem: 'O provisionamento está temporariamente indisponível.' });
  }
  const usuarioRef = db.collection('usuarios').doc(uid);
  const usuarioPorEmailQuery = db.collection('usuarios').where('email', '==', email).limit(1);
  const provisionamentoRef = db.collection('provisionamentos').doc(uid);
  const onboardingRef = db.collection(ONBOARDING_COLLECTION).doc(uid);
  const identityRef = db.collection('identityEmailKeys').doc(deriveIdentityKey(email, keyConfig));
  const empresaRef = db.collection('empresas').doc();
  const auditoriaRef = db.collection('audit_logs').doc();

  try {
    const resultado = await db.runTransaction(async (tx) => {
      const [usuarioSnap, provisionamentoSnap, usuarioPorEmailSnap, onboardingSnap, identitySnap] = await Promise.all([
        tx.get(usuarioRef),
        tx.get(provisionamentoRef),
        tx.get(usuarioPorEmailQuery),
        tx.get(onboardingRef),
        tx.get(identityRef),
      ]);

      if (provisionamentoSnap.exists) {
        const anterior = provisionamentoSnap.data() || {};
        if (anterior.idempotencyKeyHash !== keyHash) {
          throw erroApi(409, 'provisionamento_existente', 'Esta conta já possui um provisionamento iniciado.');
        }
        if (anterior.payloadHash !== payloadHash) {
          throw erroApi(409, 'idempotency_conflict', 'A chave foi reutilizada com dados diferentes.');
        }
        if (anterior.status === 'concluido' && anterior.empresaId) {
          const empresaAnterior = await tx.get(db.collection('empresas').doc(anterior.empresaId));
          const perfil = usuarioSnap.exists ? usuarioSnap.data() || {} : null;
          const identidade = identitySnap.exists ? identitySnap.data() || {} : null;
          const identidadeValida = identidade && perfil && validateIdentityRecord(identidade, perfil, uid).valid &&
            identidade.emailNormalizado === email && identidade.uid === uid &&
            identidade.empresaId === anterior.empresaId;
          if (!empresaAnterior.exists || !perfil || perfil.uid !== uid || perfil.empresaId !== anterior.empresaId ||
              perfil.ativo !== true || perfil.superAdmin === true || perfil.role !== 'admin' || !identidadeValida) {
            throw erroApi(409, 'revisao_necessaria', 'O provisionamento existente requer revisão antes do replay.');
          }
          if (onboardingSnap.exists) {
            try {
              const onboarding = onboardingSnap.data() || {};
              assertOnboardingRecord(onboarding);
              if (onboarding.status !== 'consumed' || onboarding.empresaId !== anterior.empresaId ||
                  onboarding.purpose !== ONBOARDING_PURPOSE.OWNER) {
                throw new OnboardingError('grant_mismatch');
              }
            } catch {
              throw erroApi(409, 'revisao_necessaria', 'A finalidade empresarial requer revisão antes do replay.');
            }
          }
          return { empresaId: anterior.empresaId, repetido: true };
        }
        throw erroApi(409, 'provisionamento_incompleto', 'O provisionamento precisa de revisão antes de ser repetido.');
      }

      if (usuarioSnap.exists) {
        const perfil = usuarioSnap.data() || {};
        if (perfil.superAdmin === true || String(perfil.role || '').trim().toLowerCase() === 'superadmin') {
          throw erroApi(403, 'identidade_inelegivel', 'Esta conta não pode iniciar um provisionamento público.');
        }
        throw erroApi(409, 'perfil_existente', 'Esta conta já possui um perfil e não pode criar outro tenant.');
      }
      if (!usuarioPorEmailSnap.empty) {
        const perfilPorEmail = usuarioPorEmailSnap.docs[0].data() || {};
        if (perfilPorEmail.superAdmin === true || String(perfilPorEmail.role || '').trim().toLowerCase() === 'superadmin') {
          throw erroApi(403, 'identidade_inelegivel', 'Esta conta não pode iniciar um provisionamento público.');
        }
        throw erroApi(409, 'perfil_existente', 'Esta conta já possui um vínculo e não pode criar outro tenant.');
      }

      let onboarding;
      try {
        onboarding = onboardingSnap.exists ? onboardingSnap.data() || {} : null;
        if (!onboarding) throw new OnboardingError('grant_missing');
        const consumed = consumeOnboardingGrant(onboarding, {
          uid,
          grantId: onboarding.grantId,
          now: new Date(),
          email,
          emailVerified: authUser.emailVerified === true,
          keyConfig,
          isRoot: decoded.superAdmin === true || authUser.customClaims?.superAdmin === true,
          disabled: authUser.disabled === true,
          hasProfile: usuarioSnap.exists,
          hasProvisioning: provisionamentoSnap.exists,
        }, { purpose: ONBOARDING_PURPOSE.OWNER, empresaId: empresaRef.id });
        onboarding = consumed;
      } catch (error) {
        const failure = classificarErroOnboarding(error);
        throw failure || erroApi(403, 'finalidade_indisponivel', 'Esta identidade não está autorizada a provisionar uma empresa.');
      }

      // Depois do replay e antes da primeira escrita (inclusive a reserva de identidade).
      const indiceRef = db.collection('conviteIndexMigracoes').doc(empresaRef.id);
      const [empresa, indice, ...historico] = await Promise.all([
        tx.get(empresaRef),
        tx.get(indiceRef),
        ...HISTORICO_EMPRESA.map((nome) =>
          tx.get(db.collection(nome).where('empresaId', '==', empresaRef.id).limit(1))
        ),
      ]);
      if (empresa.exists || indice.exists || historico.some((pagina) => !pagina.empty)) {
        throw erroApi(409, 'empresa_em_conflito', 'O provisionamento requer revisão.');
      }

      const agora = FieldValue.serverTimestamp();
      const profile = {
        uid,
        email,
        emailNormalizado: email,
        tipoIdentidade: 'auth',
        nome: body.nome,
        empresaId: empresaRef.id,
        role: 'admin',
        superAdmin: false,
        ativo: true,
        dataCriacao: agora,
      };
      try {
        await reserveIdentityInTransaction(tx, db, {
          email,
          keyConfig,
          candidate: { uid, empresaId: empresaRef.id, isRoot: false },
          profile,
        });
      } catch (error) {
        if (error instanceof IdentityError || error instanceof IdentityReservationError) {
          if (['coverage_unproven', 'invalid_hmac_configuration', 'maintenance_lock_active', 'maintenance_lock_invalid'].includes(error.code)) {
            throw erroApi(503, 'servico_indisponivel', 'O provisionamento está temporariamente indisponível.');
          }
          throw erroApi(409, 'identidade_em_conflito', 'A identidade precisa de revisão antes do provisionamento.');
        }
        throw error;
      }

      tx.create(empresaRef, {
        nome: body.nomeEmpresa,
        responsavel: body.nome,
        segmento: body.segmento,
        ownerId: uid,
        criadoPor: uid,
        dataCriacao: agora,
      });
      // Mesmo contrato da última página vazia de migrateIndex, sem migrar legado.
      tx.create(indiceRef, {
        empresaId: empresaRef.id,
        status: 'concluido',
        cursor: null,
        processados: 0,
        conflitos: 0,
        exemplosConflitos: [],
        iniciadoPorUid: uid,
        atualizadoEm: agora,
        concluidoEm: agora,
      });
      tx.update(onboardingRef, {
        ...onboarding,
        consumedAt: new Date(),
      });
      tx.create(provisionamentoRef, {
        uid,
        empresaId: empresaRef.id,
        status: 'concluido',
        idempotencyKeyHash: keyHash,
        payloadHash,
        dataCriacao: agora,
        concluidoEm: agora,
      });
      tx.create(auditoriaRef, {
        empresaId: empresaRef.id,
        modulo: 'provisionamento',
        acao: 'criar_empresa_inicial',
        entidadeId: empresaRef.id,
        entidadeNome: body.nomeEmpresa,
        resumo: `Provisionou a empresa inicial "${body.nomeEmpresa}" e seu administrador.`,
        autorUid: uid,
        autorNome,
        autorEmail: email,
        autorPerfil: 'admin',
        criadoEm: agora,
      });
      return { empresaId: empresaRef.id, repetido: false };
    });

    return res.status(resultado.repetido ? 200 : 201).json({
      sucesso: true,
      estado: 'concluido',
      empresaId: resultado.empresaId,
      repetido: resultado.repetido,
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ sucesso: false, erro: error.codigo, mensagem: error.message });
    }
    console.error('Falha na transação de provisionamento:', error?.code || 'erro_interno');
    const falha = falhaServidor(error);
    return res.status(falha.status).json({ sucesso: false, erro: falha.codigo, mensagem: falha.mensagem });
  }
}
