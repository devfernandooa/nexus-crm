import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

function ensureAdminApp() {
    if (!getApps().length) {
        const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
        if (!rawJson) {
            throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON não configurado.');
        }

        const limpo = rawJson.trim().replace(/^['"]|['"]$/g, '');
        const serviceAccount = JSON.parse(limpo);

        if (typeof serviceAccount.private_key === 'string') {
            serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
        }

        initializeApp({
            credential: cert(serviceAccount),
        });
    }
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
        const decodedToken = await getAuth().verifyIdToken(match[1].trim());
        return decodedToken;
    } catch (err) {
        console.warn('Falha ao validar Firebase ID Token na API:', err.message);
        res.status(401).json({ ok: false, error: 'Token inválido ou expirado.' });
        return null;
    }
}