/**
 * @fileoverview Endpoint independente e autenticado para processamento de sessões ociosas.
 * Preparado para integração com agendador externo (cron).
 * @module api/telegram-idle
 */
import { getAdminDb } from './_auth.js';
import { validarSecretTokenTelegram } from './_webhookGuard.js';
import { processarSessoesOciosas } from './telegram-webhook.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const secretEsperado = process.env.TELEGRAM_IDLE_SECRET;
  if (!secretEsperado) {
    return res.status(503).json({ ok: false, error: 'Idle secret not configured' });
  }

  const tokenRecebido = String(req.headers?.['x-idle-secret'] || '').trim();
  if (!validarSecretTokenTelegram(tokenRecebido, secretEsperado)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }

  try {
    const db = getAdminDb();
    const empresaId = String(
      process.env.TELEGRAM_EMPRESA_ID || process.env.DEFAULT_EMPRESA_ID || ''
    ).trim();
    if (!empresaId) {
      return res.status(503).json({ ok: false, error: 'Tenant not configured' });
    }

    const encerradas = await processarSessoesOciosas(db, empresaId);
    return res.status(200).json({ ok: true, sessoesEncerradas: encerradas });
  } catch (error) {
    console.error('Erro no endpoint de ociosidade:', error);
    return res.status(500).json({ ok: false, error: 'Erro interno.' });
  }
}