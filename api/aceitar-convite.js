/**
 * @fileoverview Endpoint autenticado com Firebase Admin SDK para validar e concluir
 * o aceite de convites de equipe no Nexus CRM de forma transacional.
 *
 * @module api/aceitar-convite
 */

import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const ROLES_CONVITE_PERMITIDOS = new Set(['vendedor', 'leitor']);

/**
 * Inicializa e retorna a instância do Firebase Admin SDK.
 *
 * @returns {import('firebase-admin/app').App}
 */
function obterAdminApp() {
    if (getApps().length > 0) {
        return getApps()[0];
    }

    const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID;
    const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
    const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY;

    if (clientEmail && privateKeyRaw) {
        return initializeApp({
            credential: cert({
                projectId,
                clientEmail,
                privateKey: privateKeyRaw.replace(/\\n/g, '\n'),
            }),
        });
    }

    return initializeApp(projectId ? { projectId } : {});
}

/**
 * Converte valores de `expiraEm` (Timestamp, `{ seconds }`, Date, ISO ou ms) para milissegundos.
 *
 * @param {*} expiraEm - Valor da data de expiração do convite.
 * @returns {number|null} Timestamp em ms ou `null` quando inválido/ausente.
 */
function obterMillisExpiracao(expiraEm) {
    if (!expiraEm) return null;
    if (typeof expiraEm?.toMillis === 'function') return expiraEm.toMillis();
    if (typeof expiraEm?.seconds === 'number') return expiraEm.seconds * 1000;
    if (expiraEm instanceof Date) return expiraEm.getTime();
    const parsed = new Date(expiraEm).getTime();
    return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Extrai o token Bearer do cabeçalho `Authorization`.
 *
 * @param {import('http').IncomingMessage} req - Requisição HTTP.
 * @returns {string} Token JWT ou cadeia vazia.
 */
function extrairBearerToken(req) {
    const authHeader = String(req.headers?.authorization || req.headers?.Authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) return '';
    return authHeader.slice(7).trim();
}

/**
 * Handler HTTP para aceitar um convite de equipe e vincular o utilizador ao tenant.
 *
 * @async
 * @param {import('http').IncomingMessage} req - Requisição HTTP (`POST`).
 * @param {import('http').ServerResponse} res - Resposta HTTP.
 * @returns {Promise<void>}
 */
export default async function handler(req, res) {
    if (req.method !== 'POST') {
        res.status(405).json({ sucesso: false, erro: 'method_not_allowed', mensagem: 'Método não permitido.' });
        return;
    }

    const idToken = extrairBearerToken(req);
    if (!idToken) {
        res.status(401).json({ sucesso: false, erro: 'unauthenticated', mensagem: 'Token de autenticação ausente.' });
        return;
    }

    try {
        const app = obterAdminApp();
        const adminAuth = getAuth(app);
        const db = getFirestore(app);

        const decodedToken = await adminAuth.verifyIdToken(idToken);
        const uid = decodedToken.uid;
        const emailAuth = String(decodedToken.email || '').trim().toLowerCase();

        if (!emailAuth) {
            res.status(400).json({ sucesso: false, erro: 'email_ausente', mensagem: 'Conta sem e-mail verificado.' });
            return;
        }

        const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
        const nomeInformado = String(body.nome || decodedToken.name || '').trim();
        const tokenConviteInformado = String(body.tokenConvite || '').trim();

        if (!nomeInformado) {
            res.status(400).json({ sucesso: false, erro: 'nome_obrigatorio', mensagem: 'Informe o seu nome completo.' });
            return;
        }

        const convitesRef = db.collection('convites');
        const snapshot = tokenConviteInformado
            ? await convitesRef
                .where('email', '==', emailAuth)
                .where('token', '==', tokenConviteInformado)
                .where('status', '==', 'pendente')
                .limit(1)
                .get()
            : await convitesRef
                .where('email', '==', emailAuth)
                .where('status', '==', 'pendente')
                .limit(1)
                .get();

        if (snapshot.empty) {
            res.status(404).json({
                sucesso: false,
                erro: 'convite_nao_encontrado',
                mensagem: 'Nenhum convite pendente válido foi encontrado para este e-mail.',
            });
            return;
        }

        const conviteDoc = snapshot.docs[0];
        const usuarioRef = db.collection('usuarios').doc(uid);
        const auditRef = db.collection('audit_logs').doc();

        let resultadoTx;
        try {
            resultadoTx = await db.runTransaction(async (tx) => {
                const conviteSnap = await tx.get(conviteDoc.ref);
                if (!conviteSnap.exists) {
                    throw new Error('CONVITE_INEXISTENTE');
                }

                const dadosConvite = conviteSnap.data() || {};
                const emailConvite = String(dadosConvite.email || '').trim().toLowerCase();
                const empresaId = String(dadosConvite.empresaId || '').trim();
                const expiraMs = obterMillisExpiracao(dadosConvite.expiraEm);

                if (emailConvite !== emailAuth) {
                    throw new Error('EMAIL_DIVERGENTE');
                }
                if (dadosConvite.status !== 'pendente') {
                    throw new Error('CONVITE_INDISPONIVEL');
                }
                if (!empresaId) {
                    throw new Error('EMPRESA_AUSENTE');
                }
                if (!expiraMs || expiraMs < Date.now()) {
                    throw new Error('CONVITE_EXPIRADO');
                }
                if (tokenConviteInformado && dadosConvite.token !== tokenConviteInformado) {
                    throw new Error('TOKEN_INVALIDO');
                }

                const roleNormalizado = String(dadosConvite.role || 'vendedor').trim().toLowerCase();
                const roleSeguro = ROLES_CONVITE_PERMITIDOS.has(roleNormalizado)
                    ? roleNormalizado
                    : 'vendedor';

                tx.set(
                    usuarioRef,
                    {
                        email: emailAuth,
                        nome: nomeInformado,
                        empresaId,
                        role: roleSeguro,
                        superAdmin: false,
                        ativo: true,
                        conviteId: conviteDoc.id,
                        dataCriacao: FieldValue.serverTimestamp(),
                        atualizadoEm: FieldValue.serverTimestamp(),
                    },
                    { merge: true }
                );

                tx.update(conviteDoc.ref, {
                    status: 'aceito',
                    aceitoPorUid: uid,
                    aceitoEm: FieldValue.serverTimestamp(),
                });

                tx.set(auditRef, {
                    empresaId,
                    modulo: 'equipe',
                    acao: 'criar',
                    entidadeId: uid,
                    entidadeNome: nomeInformado,
                    resumo: `Aceitou convite (${roleSeguro}) e vinculou-se à empresa via ${emailAuth}.`,
                    usuarioId: uid,
                    usuarioEmail: emailAuth,
                    usuarioNome: nomeInformado,
                    dataCriacao: FieldValue.serverTimestamp(),
                });

                return { empresaId, role: roleSeguro, conviteId: conviteDoc.id };
            });
        } catch (txError) {
            const codigo = txError?.message || 'ERRO_TRANSACAO';
            const mensagens = {
                CONVITE_INEXISTENTE: 'Convite não encontrado.',
                EMAIL_DIVERGENTE: 'Este convite não pertence ao e-mail autenticado.',
                CONVITE_INDISPONIVEL: 'Este convite já foi utilizado ou cancelado.',
                EMPRESA_AUSENTE: 'Convite sem empresa associada.',
                CONVITE_EXPIRADO: 'Este convite expirou. Solicite um novo convite ao administrador.',
                TOKEN_INVALIDO: 'Token de convite inválido.',
            };
            res.status(400).json({
                sucesso: false,
                erro: codigo,
                mensagem: mensagens[codigo] || 'Não foi possível validar o convite.',
            });
            return;
        }

        res.status(200).json({
            sucesso: true,
            empresaId: resultadoTx.empresaId,
            role: resultadoTx.role,
            conviteId: resultadoTx.conviteId,
        });
    } catch (error) {
        console.error('Erro ao aceitar convite com Admin SDK:', error?.message || error);
        res.status(401).json({
            sucesso: false,
            erro: 'invalid_token',
            mensagem: 'Sessão inválida ou expirada.',
        });
    }
}