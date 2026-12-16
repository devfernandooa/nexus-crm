/**
 * @fileoverview Endpoint autenticado com Firebase Admin SDK para validar e concluir
 * o aceite de convites de equipe no Nexus CRM de forma transacional.
 *
 * @module api/aceitar-convite
 */

import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { ensureAdminApp } from './_auth.js';
import {
    IdentityError,
    IdentityReservationError,
    loadIdentityKeyConfig,
    normalizeIdentityEmail,
    reserveIdentityInTransaction,
} from './_identity.js';
import {
    ONBOARDING_COLLECTION,
    ONBOARDING_PURPOSE,
    ONBOARDING_STATUS,
    OnboardingError,
    assertOnboardingRecord,
    consumeOnboardingGrant,
} from './_onboarding.js';

function hashToken(token) {
    return createHash('sha256').update(token, 'utf8').digest('hex');
}

// Keep this allowlist aligned with api/convites.js; invite acceptance cannot grant admin.
const ROLES_CONVITE_PERMITIDOS = new Set(['vendedor', 'leitor']);

function criarErroConvite(codigo) {
    const erro = new Error(codigo);
    erro.codigoConvite = codigo;
    return erro;
}

function classificarErroOnboarding(error) {
    if (!(error instanceof OnboardingError)) return null;
    if (error.code === 'consumed_without_provisioning') return 'FINALIDADE_REVISAR';
    const indisponiveis = new Set([
        'grant_missing', 'expired_grant', 'terminal_grant', 'unauthorized_issuer',
        'ineligible_identity', 'unverified_email', 'target_mismatch', 'grant_mismatch',
        'identity_mismatch', 'key_version_mismatch', 'identity_unavailable',
    ]);
    return indisponiveis.has(error.code) ? 'FINALIDADE_INDISPONIVEL' : 'FINALIDADE_REVISAR';
}

function respostaErroFirestore(error) {
    const codigo = String(error?.code || '').toLowerCase();
    const indisponivel = ['unavailable', 'deadline-exceeded', 'resource-exhausted', 'internal']
        .some((parte) => codigo.includes(parte));
    return indisponivel
        ? { status: 503, erro: 'servico_indisponivel', mensagem: 'Serviço temporariamente indisponível.' }
        : { status: 500, erro: 'erro_interno', mensagem: 'Não foi possível concluir o aceite do convite.' };
}

function classificarErroAuth(error) {
    const codigo = String(error?.code || '').toLowerCase();
    if (new Set([
        'auth/argument-error',
        'auth/id-token-expired',
        'auth/id-token-revoked',
        'auth/invalid-id-token',
    ]).has(codigo)) return { status: 401, erro: 'invalid_token', mensagem: 'Sessão inválida, expirada ou revogada.' };
    if (new Set(['auth/user-disabled', 'auth/user-not-found']).has(codigo)) {
        return { status: 403, erro: 'identidade_inelegivel', mensagem: 'Esta conta não pode aceitar convites.' };
    }
    if (new Set([
        'auth/internal-error',
        'auth/network-request-failed',
        'auth/quota-exceeded',
        'auth/too-many-requests',
    ]).has(codigo)) {
        return { status: 503, erro: 'servico_indisponivel', mensagem: 'Não foi possível validar a conta agora.' };
    }
    return { status: 500, erro: 'erro_interno', mensagem: 'Não foi possível validar a conta agora.' };
}

/**
 * Inicializa e retorna a instância do Firebase Admin SDK.
 *
 * @returns {import('firebase-admin/app').App}
 */
function obterAdminApp() {
    return ensureAdminApp();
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
        let app;
        let db;
        try {
            app = obterAdminApp();
            db = getFirestore(app);
        } catch (error) {
            console.error('Falha ao inicializar Firebase Admin:', error?.code || 'erro_interno');
            return res.status(503).json({ sucesso: false, erro: 'servico_indisponivel', mensagem: 'Serviço temporariamente indisponível.' });
        }

        let decodedToken;
        let authUser;
        try {
            const auth = getAuth(app);
            decodedToken = await auth.verifyIdToken(idToken, true);
            if (!decodedToken?.uid) {
                return res.status(401).json({ sucesso: false, erro: 'invalid_token', mensagem: 'Sessão inválida, expirada ou revogada.' });
            }
            authUser = await auth.getUser(decodedToken.uid);
        } catch (error) {
            const falhaAuth = classificarErroAuth(error);
            if (falhaAuth.status >= 500) console.error('Falha ao validar identidade do aceite:', error?.code || 'erro_interno');
            return res.status(falhaAuth.status).json({ sucesso: false, erro: falhaAuth.erro, mensagem: falhaAuth.mensagem });
        }

        const uid = decodedToken.uid;
        if (authUser.disabled) {
            return res.status(403).json({ sucesso: false, erro: 'identidade_inelegivel', mensagem: 'Esta conta não pode aceitar convites.' });
        }
        if (authUser.emailVerified !== true) {
            return res.status(403).json({ sucesso: false, erro: 'email_nao_verificado', mensagem: 'Verifique o e-mail antes de aceitar o convite.' });
        }
        let emailAuth;
        try {
            emailAuth = normalizeIdentityEmail(authUser.email);
        } catch {
            return res.status(400).json({ sucesso: false, erro: 'email_ausente', mensagem: 'A conta autenticada precisa ter um e-mail válido.' });
        }

        if (!emailAuth) {
            return res.status(400).json({ sucesso: false, erro: 'email_ausente', mensagem: 'A conta autenticada precisa ter um e-mail.' });
        }

        let body;
        try {
            body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
        } catch {
            return res.status(400).json({ sucesso: false, erro: 'corpo_invalido', mensagem: 'Corpo da requisição inválido.' });
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            return res.status(400).json({ sucesso: false, erro: 'corpo_invalido', mensagem: 'Corpo da requisição inválido.' });
        }
        if (Object.keys(body).some((key) => !['nome', 'tokenConvite'].includes(key))) {
            return res.status(400).json({ sucesso: false, erro: 'campo_nao_permitido', mensagem: 'A requisição contém campos não permitidos.' });
        }
        if ((body.nome !== undefined && typeof body.nome !== 'string') ||
            (body.tokenConvite !== undefined && typeof body.tokenConvite !== 'string')) {
            return res.status(400).json({ sucesso: false, erro: 'dados_invalidos', mensagem: 'Informe os dados do convite em formato válido.' });
        }
        const nomeInformado = String(body.nome || authUser.displayName || '').trim();
        const tokenConviteInformado = String(body.tokenConvite || '').trim();

        /**
         * Validações iniciais do convite e do usuário autenticado
         */
        if (!tokenConviteInformado) {
            return res.status(403).json({ sucesso: false, erro: 'token_obrigatorio', mensagem: 'O token do convite é obrigatório.' });
        }
        if (!nomeInformado || nomeInformado.length > 160 || tokenConviteInformado.length > 512) {
            return res.status(400).json({ sucesso: false, erro: 'dados_invalidos', mensagem: 'Informe os dados do convite em formato válido.' });
        }
        if (decodedToken.superAdmin === true || authUser.customClaims?.superAdmin === true) {
            return res.status(403).json({ sucesso: false, erro: 'conta_administrativa', mensagem: 'Contas administrativas não podem ser vinculadas por convite.' });
        }

        const convitesRef = db.collection('convites');
        const tokenHashInformado = hashToken(tokenConviteInformado);
        const convitesQuery = convitesRef
            .where('tokenHash', '==', tokenHashInformado)
            .limit(2);
        const usuarioRef = db.collection('usuarios').doc(uid);
        const usuariosPorEmailQuery = db.collection('usuarios').where('email', '==', emailAuth).limit(2);
        const onboardingRef = db.collection(ONBOARDING_COLLECTION).doc(uid);
        const auditRef = db.collection('audit_logs').doc();

        let resultadoTx;
        try {
            resultadoTx = await db.runTransaction(async (tx) => {
                const [convitesSnap, usuarioSnap, usuariosPorEmailSnap, onboardingSnap] = await Promise.all([
                    tx.get(convitesQuery),
                    tx.get(usuarioRef),
                    tx.get(usuariosPorEmailQuery),
                    tx.get(onboardingRef),
                ]);
                if (convitesSnap.empty) {
                    throw criarErroConvite('TOKEN_NAO_ENCONTRADO');
                }
                if (convitesSnap.docs.length > 1) {
                    throw criarErroConvite('TOKEN_AMBIGUO');
                }

                const conviteDoc = convitesSnap.docs[0];
                const dadosConvite = conviteDoc.data() || {};
                const emailConvite = String(dadosConvite.email || '').trim().toLowerCase();
                const empresaId = String(dadosConvite.empresaId || '').trim();
                const expiraMs = obterMillisExpiracao(dadosConvite.expiraEm);

                if (emailConvite !== emailAuth) {
                    throw criarErroConvite('TOKEN_EMAIL_DIVERGENTE');
                }
                if (!empresaId) {
                    throw criarErroConvite('TOKEN_TENANT_INVALIDO');
                }
                const empresaSnap = await tx.get(db.collection('empresas').doc(empresaId));
                if (!empresaSnap.exists) {
                    throw criarErroConvite('TOKEN_EMPRESA_INEXISTENTE');
                }
                if (
                    Object.prototype.hasOwnProperty.call(dadosConvite, 'token') ||
                    typeof dadosConvite.tokenHash !== 'string' ||
                    dadosConvite.tokenHash !== tokenHashInformado
                ) {
                    throw criarErroConvite('TOKEN_INVALIDO');
                }

                const roleConvite = String(dadosConvite.role || '').trim().toLowerCase();
                if (!ROLES_CONVITE_PERMITIDOS.has(roleConvite)) {
                    throw criarErroConvite('ROLE_CONVITE_INVALIDA');
                }

                const usuarioExistente = usuarioSnap.exists ? usuarioSnap.data() || {} : null;
                if (usuariosPorEmailSnap.docs.length > 1) {
                    throw criarErroConvite('CONTA_EMAIL_AMBIGUA');
                }
                const perfilEmail = usuariosPorEmailSnap.docs[0];
                if (perfilEmail && perfilEmail.id !== uid) {
                    throw criarErroConvite('CONTA_EMAIL_EXISTENTE');
                }
                const statusConvite = String(dadosConvite.status || '').trim().toLowerCase();
                if (statusConvite === 'aceito') {
                    const roleExistente = String(usuarioExistente?.role || '').trim().toLowerCase();
                    const mesmoAceiteValido = dadosConvite.aceitoPorUid === uid &&
                        usuarioExistente &&
                        String(usuarioExistente.email || '').trim().toLowerCase() === emailAuth &&
                        String(usuarioExistente.empresaId || '').trim() === empresaId &&
                        usuarioExistente.ativo === true &&
                        usuarioExistente.superAdmin !== true &&
                        ['admin', ...ROLES_CONVITE_PERMITIDOS].includes(roleExistente);
                    if (!mesmoAceiteValido) throw criarErroConvite('TOKEN_INDISPONIVEL');
                    if (onboardingSnap.exists) {
                        try {
                            const onboarding = onboardingSnap.data() || {};
                            assertOnboardingRecord(onboarding);
                            if (onboarding.uid !== uid || onboarding.purpose !== ONBOARDING_PURPOSE.INVITE ||
                                onboarding.status !== ONBOARDING_STATUS.CONSUMED ||
                                onboarding.empresaId !== empresaId || onboarding.conviteId !== conviteDoc.id) {
                                throw new OnboardingError('grant_mismatch');
                            }
                        } catch {
                            throw criarErroConvite('FINALIDADE_REVISAR');
                        }
                    }
                    return { empresaId, role: roleExistente, conviteId: conviteDoc.id, repetido: true };
                }
                if (statusConvite !== 'pendente') throw criarErroConvite('TOKEN_INDISPONIVEL');
                if (!expiraMs || expiraMs <= Date.now()) {
                    throw criarErroConvite('TOKEN_EXPIRADO');
                }
                if (usuarioExistente?.superAdmin === true || String(usuarioExistente?.role || '').trim().toLowerCase() === 'superadmin') {
                    throw criarErroConvite('CONTA_ADMINISTRATIVA');
                }

                let roleSeguro;
                if (usuarioExistente) {
                    const empresaExistente = String(usuarioExistente.empresaId || '').trim();
                    const roleExistente = String(usuarioExistente.role || '').trim().toLowerCase();
                    if (empresaExistente && empresaExistente !== empresaId) {
                        throw criarErroConvite('CONTA_OUTRO_TENANT');
                    }
                    if (!empresaExistente) {
                        throw criarErroConvite('CONTA_SEM_VINCULO');
                    }
                    if (usuarioExistente.ativo !== true) {
                        throw criarErroConvite('CONTA_INATIVA');
                    }
                    if (!['admin', ...ROLES_CONVITE_PERMITIDOS].includes(roleExistente)) {
                        throw criarErroConvite('CONTA_ROLE_INVALIDA');
                    }
                    if (String(usuarioExistente.email || '').trim().toLowerCase() !== emailAuth) {
                        throw criarErroConvite('CONTA_EMAIL_DIVERGENTE');
                    }
                    // Conta já vinculada ao mesmo tenant: preservar papel, nome,
                    // estado e privilégios; o convite apenas é consumido.
                    roleSeguro = String(usuarioExistente.role || '').trim().toLowerCase();
                } else {
                    roleSeguro = roleConvite;
                }

                if (usuarioExistente && onboardingSnap.exists) {
                    const onboarding = onboardingSnap.data() || {};
                    if (onboarding.purpose === ONBOARDING_PURPOSE.OWNER || onboarding.status === ONBOARDING_STATUS.GRANTED) {
                        throw criarErroConvite('FINALIDADE_INDISPONIVEL');
                    }
                }

                let keyConfig;
                try {
                    keyConfig = loadIdentityKeyConfig(process.env);
                } catch {
                    throw criarErroConvite('IDENTITY_UNAVAILABLE');
                }
                let onboarding;
                if (!usuarioExistente) {
                    try {
                        onboarding = onboardingSnap.exists ? onboardingSnap.data() || {} : null;
                        if (!onboarding) throw new OnboardingError('grant_missing');
                        onboarding = consumeOnboardingGrant(onboarding, {
                            uid,
                            grantId: onboarding.grantId,
                            now: new Date(),
                            email: emailAuth,
                            emailVerified: authUser.emailVerified === true,
                            keyConfig,
                            isRoot: decodedToken.superAdmin === true || authUser.customClaims?.superAdmin === true,
                            disabled: authUser.disabled === true,
                            hasProfile: false,
                            hasProvisioning: false,
                        }, { purpose: ONBOARDING_PURPOSE.INVITE, empresaId, conviteId: conviteDoc.id });
                    } catch (error) {
                        throw criarErroConvite(classificarErroOnboarding(error) || 'FINALIDADE_REVISAR');
                    }
                }
                const profile = usuarioExistente || {
                    uid,
                    email: emailAuth,
                    emailNormalizado: emailAuth,
                    tipoIdentidade: 'auth',
                    nome: nomeInformado,
                    empresaId,
                    role: roleSeguro,
                    superAdmin: false,
                    ativo: true,
                    conviteId: conviteDoc.id,
                    dataCriacao: FieldValue.serverTimestamp(),
                    atualizadoEm: FieldValue.serverTimestamp(),
                };
                try {
                    await reserveIdentityInTransaction(tx, db, {
                        email: emailAuth,
                        keyConfig,
                        candidate: { uid, empresaId, isRoot: false },
                        profile,
                    });
                } catch (error) {
                    if (error instanceof IdentityError || error instanceof IdentityReservationError) {
                        const indisponivel = ['coverage_unproven', 'invalid_hmac_configuration', 'maintenance_lock_active', 'maintenance_lock_invalid'].includes(error.code);
                        throw criarErroConvite(indisponivel ? 'IDENTITY_UNAVAILABLE' : 'IDENTITY_CONFLICT');
                    }
                    throw error;
                }

                tx.update(conviteDoc.ref, {
                    status: 'aceito',
                    aceitoPorUid: uid,
                    aceitoEm: FieldValue.serverTimestamp(),
                });
                if (onboarding) {
                    tx.update(onboardingRef, { ...onboarding, consumedAt: new Date() });
                }

                tx.set(auditRef, {
                    empresaId,
                    modulo: 'equipe',
                    acao: usuarioExistente ? 'aceitar_convite' : 'criar',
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
            const codigo = txError?.codigoConvite;
            const mensagens = {
                CONTA_OUTRO_TENANT: 'Esta conta já está vinculada a outra empresa.',
                CONTA_SEM_VINCULO: 'Esta conta existente precisa ser revisada por um administrador.',
                CONTA_INATIVA: 'Esta conta está inativa. Solicite a liberação ao administrador da empresa.',
                CONTA_ADMINISTRATIVA: 'Contas administrativas não podem ser vinculadas por convite.',
                CONTA_EMAIL_DIVERGENTE: 'O perfil existente não corresponde ao e-mail autenticado.',
                CONTA_ROLE_INVALIDA: 'O perfil existente possui um papel incompatível.',
            };
            const errosPrivadosDoConvite = new Set([
                'TOKEN_NAO_ENCONTRADO',
                'TOKEN_AMBIGUO',
                'TOKEN_EMAIL_DIVERGENTE',
                'TOKEN_INDISPONIVEL',
                'TOKEN_TENANT_INVALIDO',
                'TOKEN_EMPRESA_INEXISTENTE',
                'TOKEN_EXPIRADO',
                'TOKEN_INVALIDO',
                'ROLE_CONVITE_INVALIDA',
            ]);
            if (errosPrivadosDoConvite.has(codigo)) {
                return res.status(400).json({
                    sucesso: false,
                    erro: 'convite_invalido',
                    mensagem: 'Não foi possível validar este convite. Confira os dados ou solicite um novo convite.',
                });
            }
            if (!codigo) {
                console.error('Falha na transação de aceite de convite:', txError?.code || 'erro_interno');
                const falha = respostaErroFirestore(txError);
                return res.status(falha.status).json({ sucesso: false, erro: falha.erro, mensagem: falha.mensagem });
            }
            if (codigo === 'IDENTITY_UNAVAILABLE') {
                return res.status(503).json({ sucesso: false, erro: 'servico_indisponivel', mensagem: 'Serviço temporariamente indisponível.' });
            }
            if (codigo === 'IDENTITY_CONFLICT') {
                return res.status(409).json({ sucesso: false, erro: 'identidade_em_conflito', mensagem: 'A identidade precisa de revisão antes de ser vinculada.' });
            }
            if (codigo === 'FINALIDADE_INDISPONIVEL') {
                return res.status(403).json({ sucesso: false, erro: 'finalidade_indisponivel', mensagem: 'Esta identidade nao esta autorizada a aceitar este convite.' });
            }
            if (codigo === 'FINALIDADE_REVISAR') {
                return res.status(409).json({ sucesso: false, erro: 'revisao_necessaria', mensagem: 'A finalidade do ingresso requer revisao antes do aceite.' });
            }
            const conflitos = new Set(['CONTA_OUTRO_TENANT', 'CONTA_SEM_VINCULO', 'CONTA_INATIVA', 'CONTA_ADMINISTRATIVA', 'CONTA_EMAIL_DIVERGENTE', 'CONTA_ROLE_INVALIDA']);
            conflitos.add('CONTA_EMAIL_EXISTENTE');
            conflitos.add('CONTA_EMAIL_AMBIGUA');
            const statusErro = conflitos.has(codigo) ? 409 : 400;
            return res.status(statusErro).json({
                sucesso: false,
                erro: codigo,
                mensagem: mensagens[codigo],
            });
        }

        return res.status(200).json({
            sucesso: true,
            empresaId: resultadoTx.empresaId,
            role: resultadoTx.role,
            conviteId: resultadoTx.conviteId,
            repetido: resultadoTx.repetido === true,
        });
    } catch (error) {
        console.error('Erro ao aceitar convite com Admin SDK:', error?.code || 'erro_interno');
        const falha = respostaErroFirestore(error);
        return res.status(falha.status).json({ sucesso: false, erro: falha.erro, mensagem: falha.mensagem });
    }
}
