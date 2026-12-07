import crypto from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from './_auth.js';


/**
 * Extrai e normaliza o corpo bruto da requisição para cálculo de assinatura HMAC.
 *
 * @param {Buffer|string|Object|undefined} rawBodyOrReq
 * @returns {Buffer|string|null}
 */
function normalizarRawBody(rawBodyOrReq) {
  if (!rawBodyOrReq) return null;

  if (Buffer.isBuffer(rawBodyOrReq) || typeof rawBodyOrReq === 'string') {
    return rawBodyOrReq;
  }

  if (typeof rawBodyOrReq === 'object') {
    if (Buffer.isBuffer(rawBodyOrReq.rawBody) || typeof rawBodyOrReq.rawBody === 'string') {
      return rawBodyOrReq.rawBody;
    }
    if (rawBodyOrReq.body !== undefined) {
      return typeof rawBodyOrReq.body === 'string'
        ? rawBodyOrReq.body
        : JSON.stringify(rawBodyOrReq.body);
    }
  }

  return null;
}

/**
 * Valida assinatura HMAC-SHA256 (`x-hub-signature-256`) usando o corpo bruto da requisição.
 *
 * @param {Buffer|string|Object} rawBody
 * @param {string} signatureHeader
 * @param {string} appSecret
 * @returns {boolean}
 */
export function validarAssinaturaMeta(rawBody, signatureHeader, appSecret) {
  if (!appSecret || !signatureHeader || typeof signatureHeader !== 'string') {
    return false;
  }

  const prefix = 'sha256=';
  if (!signatureHeader.startsWith(prefix)) {
    return false;
  }

  const payloadBruto = normalizarRawBody(rawBody);
  if (payloadBruto === null) {
    return false;
  }

  const recebidoHex = signatureHeader.slice(prefix.length).trim().toLowerCase();
  const esperadoHex = crypto
    .createHmac('sha256', String(appSecret).trim())
    .update(payloadBruto)
    .digest('hex')
    .toLowerCase();

  const bufRecebido = Buffer.from(recebidoHex, 'utf8');
  const bufEsperado = Buffer.from(esperadoHex, 'utf8');

  if (bufRecebido.length === 0 || bufRecebido.length !== bufEsperado.length) {
    return false;
  }

  return crypto.timingSafeEqual(bufRecebido, bufEsperado);
}

/**
 * Valida o secret token de webhook do Telegram (`x-telegram-bot-api-secret-token`).
 *
 * @param {string} tokenRecebido
 * @param {string} secretEsperado
 * @returns {boolean}
 */
export function validarSecretTokenTelegram(tokenRecebido, secretEsperado) {
  if (!secretEsperado || !tokenRecebido || typeof tokenRecebido !== 'string') {
    return false;
  }

  const bufRecebido = Buffer.from(tokenRecebido.trim(), 'utf8');
  const bufEsperado = Buffer.from(String(secretEsperado).trim(), 'utf8');

  if (bufRecebido.length === 0 || bufRecebido.length !== bufEsperado.length) {
    return false;
  }

  return crypto.timingSafeEqual(bufRecebido, bufEsperado);
}

/**
 * Garante idempotência por identificador de evento na coleção `webhook_eventos`.
 * Retorna `true` se o evento já foi processado/registrado; `false` se é novo.
 *
 * @param {string} provedor - Ex.: 'whatsapp' | 'telegram'
 * @param {string} eventoId - Identificador único do evento/mensagem
 * @param {string} empresaId - Tenant resolvido pela integração
 * @returns {Promise<boolean>}
 */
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
    if (snap.exists) {
      return true;
    }

    tx.set(docRef, {
      provedor: provedorLimpo,
      eventoId: eventoIdLimpo,
      empresaId: empresaIdLimpo,
      processadoEm: FieldValue.serverTimestamp(),
    });

    return false;
  });

}

/**
 * Reserva um evento do Telegram para processamento.
 *
 * @param {string} eventoId
 * @param {string} empresaId
 * @returns {Promise<{status: string, token?: string}>}
 */
export async function reservarEventoTelegram(eventoId, empresaId) {
  const eventoIdLimpo = String(eventoId || '').trim();
  const empresaIdLimpo = String(empresaId || '').trim();

  if (!eventoIdLimpo || !empresaIdLimpo) {
    const err = new Error('Parâmetros insuficientes para reserva do evento Telegram.');
    err.statusCode = 400;
    throw err;
  }

  const db = getAdminDb();
  const chaveSanitizada = eventoIdLimpo
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 180);

  const docId = `telegram_${empresaIdLimpo}_${chaveSanitizada}`;
  const docRef = db.collection('webhook_eventos').doc(docId);

  const agoraMs = Date.now();
  const token = crypto.randomUUID();
  const expiraEm = Timestamp.fromMillis(agoraMs + 60_000);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);

    if (snap.exists) {
      const eventoAtual = snap.data() || {};

      // Eventos antigos, sem status, são considerados concluídos.
      if (!eventoAtual.status || eventoAtual.status === 'concluido') {
        return { status: 'duplicado' };
      }

      if (eventoAtual.status === 'processando') {
        const expiracaoAtual = eventoAtual.expiraEm?.toMillis?.() ?? null;

        if (expiracaoAtual === null || expiracaoAtual > agoraMs) {
          return { status: 'ocupado' };
        }
      } else if (eventoAtual.status !== 'pendente') {
        return { status: 'ocupado' };
      }
    }

    tx.set(
      docRef,
      {
        provedor: 'telegram',
        eventoId: eventoIdLimpo,
        empresaId: empresaIdLimpo,
        status: 'processando',
        token,
        expiraEm,
        iniciadoEm: FieldValue.serverTimestamp(),
        atualizadoEm: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return { status: 'reservado', token };
  });

}

/**
 * Conclui um evento do Telegram somente se o token corresponder à reserva.
 *
 * @param {string} eventoId
 * @param {string} empresaId
 * @param {string} token
 * @returns {Promise<boolean>}
 */
export async function concluirEventoTelegram(eventoId, empresaId, token) {
  const eventoIdLimpo = String(eventoId || '').trim();
  const empresaIdLimpo = String(empresaId || '').trim();
  const tokenLimpo = String(token || '').trim();

  if (!eventoIdLimpo || !empresaIdLimpo || !tokenLimpo) {
    const err = new Error(
      'Parâmetros insuficientes para concluir o evento Telegram.'
    );
    err.statusCode = 400;
    throw err;
  }

  const db = getAdminDb();

  const chaveSanitizada = eventoIdLimpo
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 180);

  const docId = `telegram_${empresaIdLimpo}_${chaveSanitizada}`;
  const docRef = db.collection('webhook_eventos').doc(docId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);

    if (!snap.exists) {
      return false;
    }

    const eventoAtual = snap.data() || {};

    if (
      eventoAtual.status !== 'processando' ||
      eventoAtual.token !== tokenLimpo
    ) {
      return false;
    }

    const expiracaoMs = eventoAtual.expiraEm?.toMillis?.() ?? null;

    if (expiracaoMs === null || expiracaoMs <= Date.now()) {
      return false;
    }

    tx.update(docRef, {
      status: 'concluido',
      concluidoEm: FieldValue.serverTimestamp(),
      atualizadoEm: FieldValue.serverTimestamp(),
    });

    return true;
  });
}

/**
 * Libera uma reserva do Telegram somente se o token corresponder.
 *
 * @param {string} eventoId
 * @param {string} empresaId
 * @param {string} token
 * @returns {Promise<boolean>}
 */
export async function liberarReservaEventoTelegram(eventoId, empresaId, token) {
  const eventoIdLimpo = String(eventoId || '').trim();
  const empresaIdLimpo = String(empresaId || '').trim();
  const tokenLimpo = String(token || '').trim();

  if (!eventoIdLimpo || !empresaIdLimpo || !tokenLimpo) {
    const err = new Error(
      'Parâmetros insuficientes para liberar a reserva do evento Telegram.'
    );
    err.statusCode = 400;
    throw err;
  }

  const db = getAdminDb();

  const chaveSanitizada = eventoIdLimpo
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 180);

  const docId = `telegram_${empresaIdLimpo}_${chaveSanitizada}`;
  const docRef = db.collection('webhook_eventos').doc(docId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);

    if (!snap.exists) {
      return false;
    }

    const eventoAtual = snap.data() || {};

    if (
      eventoAtual.status !== 'processando' ||
      eventoAtual.token !== tokenLimpo
    ) {
      return false;
    }

    const expiracaoMs = eventoAtual.expiraEm?.toMillis?.() ?? null;

    if (expiracaoMs === null || expiracaoMs <= Date.now()) {
      return false;
    }

    tx.update(docRef, {
      status: 'pendente',
      token: null,
      expiraEm: null,
      atualizadoEm: FieldValue.serverTimestamp(),
    });

    return true;
  });
}