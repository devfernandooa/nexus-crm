import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { resolveFirebaseDeploymentContext } from '../src/utils/firebaseEnvironment.js';

const ADMIN_EMULATOR_PROJECTS = new Set([
  'demo-nexus-e2e',
  'test-project',
  'nexus-provisionamento-emulator-test',
  'nexus-crm-convites-emulator-test',
]);

function validarDestinoAdmin(projectId) {
  const firestoreHost = String(process.env.FIRESTORE_EMULATOR_HOST || '').trim();
  const authHost = String(process.env.FIREBASE_AUTH_EMULATOR_HOST || '').trim();
  const emulatorConfigured = firestoreHost || authHost;

  const hasVercelMarker = ['VERCEL', 'VERCEL_ENV', 'VERCEL_GIT_COMMIT_REF']
    .some((name) => process.env[name] !== undefined && process.env[name] !== '');
  if (hasVercelMarker) {
    const deployment = resolveFirebaseDeploymentContext(process.env);
    if (deployment.projectId && deployment.projectId !== projectId) {
      throw new Error('O projeto Firebase Admin diverge do destino da implantação.');
    }
  } else if (process.env.NODE_ENV === 'production' && !emulatorConfigured) {
    throw new Error('Implantação bloqueada: indicadores confiáveis de ambiente Vercel ausentes.');
  }

  if (process.env.NODE_ENV === 'development' && !emulatorConfigured) {
    throw new Error('Desenvolvimento local exige Firebase Emulator; acesso remoto foi bloqueado.');
  }
  if (!emulatorConfigured) return;

  if (!ADMIN_EMULATOR_PROJECTS.has(projectId)) {
    throw new Error('Firebase Emulator exige um projeto sintético autorizado.');
  }
  const hostsValidos = (!firestoreHost || firestoreHost === '127.0.0.1:8080') &&
    (!authHost || authHost === '127.0.0.1:9099');
  if (!hostsValidos || ((process.env.NODE_ENV !== 'test') &&
      (firestoreHost !== '127.0.0.1:8080' || authHost !== '127.0.0.1:9099'))) {
    throw new Error('Firebase Emulator deve usar Auth e Firestore em loopback com endpoints autorizados.');
  }
}

function erroConfiguracaoAdmin() {
  return new Error('Configuração do Firebase Admin SDK inválida.');
}

function obterProjectIdEsperado() {
  const projectId = String(process.env.FIREBASE_PROJECT_ID || '').trim();
  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_ID é obrigatório para inicializar o Firebase Admin SDK.');
  }

  for (const nome of ['GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT']) {
    const valor = String(process.env[nome] || '').trim();
    if (valor && valor !== projectId) {
      throw new Error('O projeto configurado para o Firebase Admin SDK diverge do projeto esperado.');
    }
  }

  return projectId;
}

function normalizarPrivateKey(valor) {
  return String(valor || '').replace(/\\n/g, '\n');
}

function construirCredencialAdmin(projectIdEsperado) {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const separateEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const separatePrivateKey = process.env.FIREBASE_PRIVATE_KEY;
  if (rawJson && (separateEmail || separatePrivateKey)) {
    throw erroConfiguracaoAdmin();
  }
  if (rawJson) {
    let parsed;
    try {
      const limpo = String(rawJson).trim().replace(/^['"]|['"]$/g, '');
      parsed = JSON.parse(limpo);
    } catch {
      throw erroConfiguracaoAdmin();
    }
    if (!parsed || parsed.project_id !== projectIdEsperado) {
      throw new Error('O projeto da credencial Firebase Admin diverge do projeto esperado.');
    }
    if (typeof parsed.private_key === 'string') {
      parsed.private_key = normalizarPrivateKey(parsed.private_key);
    }
    try {
      return cert(parsed);
    } catch {
      throw erroConfiguracaoAdmin();
    }
  }

  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = normalizarPrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (clientEmail && privateKey) {
    const projectInEmail = String(clientEmail).match(/@([^@]+)\.iam\.gserviceaccount\.com$/)?.[1];
    if (projectInEmail !== projectIdEsperado) {
      throw new Error('O projeto da credencial Firebase Admin diverge do projeto esperado.');
    }
    try {
      return cert({ projectId: projectIdEsperado, clientEmail, privateKey });
    } catch {
      throw erroConfiguracaoAdmin();
    }
  }

  throw erroConfiguracaoAdmin();
}

export function ensureAdminApp() {
  const projectId = obterProjectIdEsperado();
  validarDestinoAdmin(projectId);
  const apps = getApps();
  if (apps.length) {
    if (apps[0].options?.projectId !== projectId) {
      throw new Error('O projeto da instância Firebase Admin diverge do projeto esperado.');
    }
    return apps[0];
  }

  const credential = construirCredencialAdmin(projectId);
  try {
    return initializeApp({ credential, projectId });
  } catch {
    throw erroConfiguracaoAdmin();
  }
}

export function getAdminDb() {
  const app = ensureAdminApp();
  return getFirestore(app);
}

/**
 * Valida o Firebase ID Token enviado no header Authorization: Bearer <token>
 * para rotas internas da API (/api/*).
 */
export async function exigirUsuarioAutenticado(req, res) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  const match = String(authHeader).match(/^Bearer\s+(.+)$/i);

  if (!match || !match[1]) {
    res.status(401).json({ ok: false, error: 'Token de autenticação ausente.' });
    return null;
  }

  let app;
  try {
    app = ensureAdminApp();
  } catch {
    res.status(503).json({ ok: false, error: 'Serviço de autenticação indisponível.' });
    return null;
  }

  let decodedToken;
  try {
    decodedToken = await getAuth(app).verifyIdToken(match[1].trim(), true);
  } catch (error) {
    const code = String(error?.code || '').toLowerCase();
    const invalidToken = new Set([
      'auth/argument-error',
      'auth/id-token-expired',
      'auth/id-token-revoked',
      'auth/invalid-id-token',
    ]).has(code);
    const disabledIdentity = new Set(['auth/user-disabled', 'auth/user-not-found']).has(code);
    const unavailable = new Set([
      'auth/internal-error',
      'auth/network-request-failed',
      'auth/quota-exceeded',
      'auth/too-many-requests',
    ]).has(code);
    const status = invalidToken ? 401 : disabledIdentity ? 403 : unavailable ? 503 : 500;
    const message = status === 401
      ? 'Token inválido ou expirado.'
      : status === 403
        ? 'Identidade desabilitada ou inexistente.'
        : status === 503
          ? 'Serviço de autenticação temporariamente indisponível.'
          : 'Não foi possível validar a identidade.';
    res.status(status).json({ ok: false, error: message });
    return null;
  }

  if (!decodedToken?.uid) {
    res.status(401).json({ ok: false, error: 'Token inválido ou expirado.' });
    return null;
  }

  try {
    const authUser = await getAuth(app).getUser(decodedToken.uid);
    if (authUser.disabled) {
      res.status(403).json({ ok: false, error: 'Identidade desabilitada ou inexistente.' });
      return null;
    }

    const tokenRoot = decodedToken.superAdmin === true;
    const currentRoot = authUser.customClaims?.superAdmin === true;
    if (tokenRoot !== currentRoot) {
      res.status(403).json({ ok: false, error: 'Atualize a sessão para continuar.' });
      return null;
    }

    return { ...decodedToken, currentCustomClaims: authUser.customClaims || {} };
  } catch (error) {
    const code = String(error?.code || '').toLowerCase();
    const status = code === 'auth/user-disabled' || code === 'auth/user-not-found'
      ? 403
      : new Set(['auth/internal-error', 'auth/network-request-failed', 'auth/quota-exceeded', 'auth/too-many-requests']).has(code)
        ? 503
        : 500;
    const message = status === 403
      ? 'Identidade desabilitada ou inexistente.'
      : status === 503
        ? 'Serviço de autenticação temporariamente indisponível.'
        : 'Não foi possível validar a identidade.';
    res.status(status).json({ ok: false, error: message });
    return null;
  }
}

/**
 * Resolve o contexto autenticado de utilizador e tenant no servidor.
 */
export async function resolverContextoAutenticado(req, res) {
  const decodedToken = await exigirUsuarioAutenticado(req, res);
  if (!decodedToken) return null;

  let db;
  let userSnap;
  try {
    db = getAdminDb();
    userSnap = await db.collection('usuarios').doc(decodedToken.uid).get();
  } catch {
    res.status(503).json({ ok: false, error: 'Não foi possível carregar o perfil agora.' });
    return null;
  }
  if (!userSnap.exists) {
    res.status(403).json({ ok: false, error: 'Perfil de usuário não encontrado.' });
    return null;
  }

  const usuarioDoc = userSnap.data() || {};
  if (usuarioDoc.ativo !== true) {
    res.status(403).json({ ok: false, error: 'Conta inativa ou bloqueada.' });
    return null;
  }

  const isSuperAdmin = decodedToken.superAdmin === true && decodedToken.currentCustomClaims?.superAdmin === true;
  const role = String(usuarioDoc.role || '').trim().toLowerCase();
  const empresaIdPerfil = String(usuarioDoc.empresaId || '').trim();
  const possuiEmpresaId = Object.prototype.hasOwnProperty.call(usuarioDoc, 'empresaId');
  const empresaIdRootValido = !possuiEmpresaId || (
    typeof usuarioDoc.empresaId === 'string' && usuarioDoc.empresaId.length === 0
  );
  if (isSuperAdmin && !empresaIdRootValido) {
    res.status(403).json({ ok: false, error: 'O perfil Root não pode estar vinculado a uma empresa.' });
    return null;
  }
  if (!isSuperAdmin && (!empresaIdPerfil || !['admin', 'vendedor', 'leitor'].includes(role) || usuarioDoc.superAdmin === true)) {
    res.status(403).json({ ok: false, error: 'Perfil ou tenant inválido.' });
    return null;
  }
  if (!isSuperAdmin) {
    try {
      const empresaSnap = await db.collection('empresas').doc(empresaIdPerfil).get();
      if (!empresaSnap.exists) {
        res.status(403).json({ ok: false, error: 'Tenant inexistente ou indisponível.' });
        return null;
      }
    } catch {
      res.status(503).json({ ok: false, error: 'Não foi possível validar o tenant agora.' });
      return null;
    }
  }

  return {
    uid: decodedToken.uid,
    email: decodedToken.email || usuarioDoc?.email || '',
    isSuperAdmin,
    empresaId: isSuperAdmin ? '' : empresaIdPerfil,
    role: isSuperAdmin ? 'superadmin' : role,
    usuarioDoc,
  };
}
