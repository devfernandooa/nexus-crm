/**
 * @fileoverview Endpoint independente e autenticado para processamento de sessões ociosas.
 * Preparado para integração com agendador externo (cron).
 * @module api/telegram-idle
 */
import { getAdminDb } from './_auth.js';
import { validarSecretTokenTelegram } from './_webhookGuard.js';
import { processarSessoesOciosas } from './telegram-webhook.js';

function resolverEmpresaConfigurada(valor) {
  if (typeof valor !== 'string') return '';
  const empresaId = valor.trim();
  const hasControlCharacter = empresaId.split('').some((character) => {
    const codePoint = character.charCodeAt(0);
    return codePoint < 32 || codePoint === 127;
  });
  if (!empresaId || empresaId.includes('/') || hasControlCharacter || Buffer.byteLength(empresaId, 'utf8') > 1500) {
    return '';
  }
  return empresaId;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const secretEsperado = String(process.env.TELEGRAM_IDLE_SECRET || '').trim();
  if (!secretEsperado) {
    return res.status(503).json({ ok: false, error: 'Idle secret not configured' });
  }

  const tokenRecebido = req.headers?.['x-idle-secret'];
  if (!validarSecretTokenTelegram(tokenRecebido, secretEsperado)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }

  // Tenant é configuração confiável do servidor; nunca é selecionado pelo request.
  // O fallback DEFAULT_EMPRESA_ID não é permitido para este processamento.
  const empresaId = resolverEmpresaConfigurada(process.env.TELEGRAM_EMPRESA_ID);
  if (!empresaId) {
    return res.status(503).json({ ok: false, error: 'Telegram company not configured' });
  }

  try {
    const db = getAdminDb();
    const encerradas = await processarSessoesOciosas(db, empresaId);
    return res.status(200).json({ ok: true, sessoesEncerradas: encerradas });
  } catch {
    // Não registrar detalhes da exceção, que podem conter configuração sensível.
    console.error('Falha interna no endpoint de ociosidade do Telegram.');
    return res.status(500).json({ ok: false, error: 'Erro interno.' });
  }
}
