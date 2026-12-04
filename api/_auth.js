import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

function construirCredencialAdmin() {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (rawJson) {
    const limpo = String(rawJson).trim().replace(/^['"]|['"]$/g, '');
    const parsed = JSON.parse(limpo);
    if (typeof parsed.private_key === 'string') {
      parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
    }
    return cert(parsed);
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (projectId && clientEmail && privateKey) {
    return cert({ projectId, clientEmail, privateKey });
  }

  throw new Error(
    'Credenciais do Firebase Admin SDK não configuradas (FIREBASE_SERVICE_ACCOUNT_JSON ou variáveis FIREBASE_*).'
  );
}

export function ensureAdminApp() {
  if (!getApps().length) {
    initializeApp({
      credential: construirCredencialAdmin(),
    });
  }
  return getApps()[0];
}

export function getAdminDb() {
  ensureAdminApp();
  return getFirestore();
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

  try {
    ensureAdminApp();
    const decodedToken = await getAuth().verifyIdToken(match[1].trim(), true);
    return decodedToken;
  } catch (err) {
    console.warn('Falha ao validar Firebase ID Token na API:', err.message);
    res.status(401).json({ ok: false, error: 'Token inválido ou expirado.' });
    return null;
  }
}

/**
 * Resolve o contexto autenticado de utilizador e tenant no servidor.
 */
export async function resolverContextoAutenticado(req, res) {
  const decodedToken = await exigirUsuarioAutenticado(req, res);
  if (!decodedToken) return null;

  const db = getAdminDb();
  const userSnap = await db.collection('usuarios').doc(decodedToken.uid).get();
  const usuarioDoc = userSnap.exists ? userSnap.data() : null;

  const isSuperAdmin = decodedToken.superAdmin === true;
  const ativo = isSuperAdmin || (usuarioDoc ? usuarioDoc.ativo !== false : false);

  if (!ativo) {
    res.status(403).json({ ok: false, error: 'Conta inativa ou bloqueada.' });
    return null;
  }

  return {
    uid: decodedToken.uid,
    email: decodedToken.email || usuarioDoc?.email || '',
    isSuperAdmin,
    empresaId: String(usuarioDoc?.empresaId || '').trim(),
    role: String(usuarioDoc?.role || '').trim().toLowerCase(),
    usuarioDoc,
  };
}