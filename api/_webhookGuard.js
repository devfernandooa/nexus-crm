import crypto from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from './_auth.js';

function normalizarRawBody(rawBodyOrReq) {
  if (!rawBodyOrReq) return null;
  if (Buffer.isBuffer(rawBodyOrReq) || typeof rawBodyOrReq === 'string') return rawBodyOrReq;
  return null;
}

export function validarAssinaturaMeta(rawBody, signatureHeader, appSecret) {
  if (!appSecret || !signatureHeader || typeof signatureHeader !== 'string') return false;
  const prefix = 'sha256=';
  if (!signatureHeader.startsWith(prefix)) return false;
  const payloadBruto = normalizarRawBody(rawBody);
  if (payloadBruto === null) return false;
  const recebidoHex = signatureHeader.slice(prefix.length).trim().toLowerCase();
  const esperadoHex = crypto.createHmac('sha256', String(appSecret).trim()).update(payloadBruto).digest('hex').toLowerCase();
  const bufRecebido = Buffer.from(recebidoHex, 'utf8');
  const bufEsperado = Buffer.from(esperadoHex, 'utf8');
  if (bufRecebido.length === 0 || bufRecebido.length !== bufEsperado.length) return false;
  return crypto.timingSafeEqual(bufRecebido, bufEsperado);
}

export function validarSecretTokenTelegram(tokenRecebido, secretEsperado) {
  if (!secretEsperado || !tokenRecebido || typeof tokenRecebido !== 'string') return false;
  const bufRecebido = Buffer.from(tokenRecebido.trim(), 'utf8');
  const bufEsperado = Buffer.from(String(secretEsperado).trim(), 'utf8');
  if (bufRecebido.length === 0 || bufRecebido.length !== bufEsperado.length) return false;
  return crypto.timingSafeEqual(bufRecebido, bufEsperado);
}

// ==========================================================
// PRESERVAÇÃO OBRIGATÓRIA DO WHATSAPP
// ==========================================================
export async function verificarERegistrarIdempotencia(provedor, eventoId, empresaId) {
  const provedorLimpo = String(provedor || '').trim().toLowerCase();
  const eventoIdLimpo = String(eventoId || '').trim();
  const empresaIdLimpo = String(empresaId || '').trim();
  if (!provedorLimpo || !eventoIdLimpo || !empresaIdLimpo) {
    const err = new Error('Parâmetros insuficientes para idempotência do webhook.');
    err.statusCode = 400;
    throw err;
  }
  const db = getAdminDb();
  const chaveSanitizada = eventoIdLimpo.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 180);
  const docId = `${provedorLimpo}_${empresaIdLimpo}_${chaveSanitizada}`;
  const docRef = db.collection('webhook_eventos').doc(docId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (snap.exists) return true;
    tx.set(docRef, {
      provedor: provedorLimpo,
      eventoId: eventoIdLimpo,
      empresaId: empresaIdLimpo,
      processadoEm: FieldValue.serverTimestamp(),
    });
    return false;
  });
}

export async function reservarEventoTelegram(eventoId, empresaId) {
  const eventoIdLimpo = String(eventoId || '').trim();
  const empresaIdLimpo = String(empresaId || '').trim();
  if (!eventoIdLimpo || !empresaIdLimpo) {
    const err = new Error('Parâmetros insuficientes para reserva do evento Telegram.');
    err.statusCode = 400;
    throw err;
  }
  const db = getAdminDb();
  const chaveSanitizada = eventoIdLimpo.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 180);
  const docId = `telegram_${empresaIdLimpo}_${chaveSanitizada}`;
  const docRef = db.collection('webhook_eventos').doc(docId);
  const agoraMs = Date.now();
  const token = crypto.randomUUID();
  const expiraEm = Timestamp.fromMillis(agoraMs + 60_000);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (snap.exists) {
      const eventoAtual = snap.data() || {};
      if (!eventoAtual.status || eventoAtual.status === 'concluido') return { status: 'duplicado' };
      if (eventoAtual.status === 'processando') {
        const expiracaoAtual = eventoAtual.expiraEm?.toMillis?.() ?? null;
        if (
          Number.isFinite(expiracaoAtual) &&
          expiracaoAtual > agoraMs
        ) {
          return { status: 'ocupado' };
        }
      } else if (eventoAtual.status !== 'pendente') {
        return { status: 'ocupado' };
      }
    }
    tx.set(docRef, {
      provedor: 'telegram', eventoId: eventoIdLimpo, empresaId: empresaIdLimpo,
      status: 'processando', token, expiraEm,
      iniciadoEm: FieldValue.serverTimestamp(), atualizadoEm: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { status: 'reservado', token };
  });
}

export async function concluirEventoTelegram(eventoId, empresaId, token) {
  const eventoIdLimpo = String(eventoId || '').trim();
  const empresaIdLimpo = String(empresaId || '').trim();
  const tokenLimpo = String(token || '').trim();
  if (!eventoIdLimpo || !empresaIdLimpo || !tokenLimpo) {
    const err = new Error('Parâmetros insuficientes para concluir o evento Telegram.');
    err.statusCode = 400;
    throw err;
  }
  const db = getAdminDb();
  const chaveSanitizada = eventoIdLimpo.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 180);
  const docRef = db.collection('webhook_eventos').doc(`telegram_${empresaIdLimpo}_${chaveSanitizada}`);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (!snap.exists) return false;
    const eventoAtual = snap.data() || {};
    if (eventoAtual.status !== 'processando' || eventoAtual.token !== tokenLimpo) return false;
    const expiracaoMs = eventoAtual.expiraEm?.toMillis?.() ?? null;
    if (expiracaoMs === null || expiracaoMs <= Date.now()) return false;

    tx.update(docRef, { status: 'concluido', concluidoEm: FieldValue.serverTimestamp(), atualizadoEm: FieldValue.serverTimestamp() });
    return true;
  });
}

export async function liberarReservaEventoTelegram(eventoId, empresaId, token) {
  const eventoIdLimpo = String(eventoId || '').trim();
  const empresaIdLimpo = String(empresaId || '').trim();
  const tokenLimpo = String(token || '').trim();
  if (!eventoIdLimpo || !empresaIdLimpo || !tokenLimpo) {
    const err = new Error('Parâmetros insuficientes para liberar a reserva do evento Telegram.');
    err.statusCode = 400;
    throw err;
  }
  const db = getAdminDb();
  const chaveSanitizada = eventoIdLimpo.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 180);
  const docRef = db.collection('webhook_eventos').doc(`telegram_${empresaIdLimpo}_${chaveSanitizada}`);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (!snap.exists) return false;
    const eventoAtual = snap.data() || {};
    if (eventoAtual.status !== 'processando' || eventoAtual.token !== tokenLimpo) return false;
    const expiracaoMs = eventoAtual.expiraEm?.toMillis?.() ?? null;
    if (expiracaoMs === null || expiracaoMs <= Date.now()) return false;

    tx.update(docRef, { status: 'pendente', token: null, expiraEm: null, atualizadoEm: FieldValue.serverTimestamp() });
    return true;
  });
}

// ==========================================================
// PROTEÇÃO DE SESSÃO POR LOCK (TELEGRAM)
// ==========================================================
export async function adquirirLockSessao(db, empresaId, chatId, tipoOperacao) {
  const empresaIdLimpo = String(empresaId || '').trim();
  const chatIdLimpo = String(chatId || '').trim();
  const tipoLimpo = String(tipoOperacao || '').trim();
  if (!empresaIdLimpo || !chatIdLimpo || !tipoLimpo) {
    const err = new Error('Parâmetros insuficientes para lock de sessão.');
    err.statusCode = 400; // CORREÇÃO: Garante que o teste de statusCode 400 passe
    throw err;
  }

  const docRef = db.collection('sessoes_telegram').doc(`${empresaIdLimpo}_${chatIdLimpo}`);
  const agoraMs = Date.now();
  const token = crypto.randomUUID();
  const expiraEm = Timestamp.fromMillis(agoraMs + 60_000);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const dados = snap.exists ? snap.data() : {};
    const statusOperacao = dados.statusOperacao || 'livre';
    const expiraAtual = dados.operacaoExpiraEm?.toMillis?.() ?? null;

    if (
      statusOperacao === 'processando' &&
      dados.operacaoToken &&
      Number.isFinite(expiraAtual) &&
      expiraAtual > agoraMs
    ) {
      return { status: 'ocupado', tipoAtual: dados.tipoOperacao || null };
    }
    tx.set(docRef, {
      empresaId: empresaIdLimpo, chatId: chatIdLimpo, statusOperacao: 'processando',
      operacaoToken: token, operacaoExpiraEm: expiraEm, tipoOperacao: tipoLimpo,
      atualizadoEm: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { status: 'adquirido', token };
  });
}

export async function liberarLockSessao(db, empresaId, chatId, token) {
  const empresaIdLimpo = String(empresaId || '').trim();
  const chatIdLimpo = String(chatId || '').trim();
  const tokenLimpo = String(token || '').trim();
  if (!empresaIdLimpo || !chatIdLimpo || !tokenLimpo) {
    const err = new Error('Parâmetros insuficientes para liberar lock de sessão.');
    err.statusCode = 400;
    throw err;
  }

  const docRef = db.collection('sessoes_telegram').doc(`${empresaIdLimpo}_${chatIdLimpo}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (!snap.exists) return false;
    const dados = snap.data() || {};
    if (dados.statusOperacao !== 'processando' || dados.operacaoToken !== tokenLimpo) return false;

    tx.set(docRef, {
      statusOperacao: 'livre', operacaoToken: null, operacaoExpiraEm: null, tipoOperacao: null,
      atualizadoEm: FieldValue.serverTimestamp(),
    }, { merge: true });
    return true;
  });
}
