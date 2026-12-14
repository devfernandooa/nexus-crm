import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { validarAssinaturaMeta } from '../../api/_webhookGuard.js';

describe('assinatura do webhook WhatsApp', () => {
  const secret = 'segredo-de-teste';
  const rawBody = Buffer.from('{ "entry": [] }');
  const signature = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;

  it('aceita assinatura HMAC calculada sobre os bytes originais', () => {
    expect(validarAssinaturaMeta(rawBody, signature, secret)).toBe(true);
  });

  it('rejeita corpo reserializado ou assinatura alterada', () => {
    expect(validarAssinaturaMeta({ body: { entry: [] } }, signature, secret)).toBe(false);
    expect(validarAssinaturaMeta(Buffer.from('{"entry":[]}'), signature, secret)).toBe(false);
    const assinaturaDoJsonRecriado = `sha256=${crypto.createHmac('sha256', secret)
      .update('{"entry":[]}').digest('hex')}`;
    expect(validarAssinaturaMeta({ body: { entry: [] } }, assinaturaDoJsonRecriado, secret)).toBe(false);
  });

  it('rejeita assinatura ou segredo ausente', () => {
    expect(validarAssinaturaMeta(rawBody, undefined, secret)).toBe(false);
    expect(validarAssinaturaMeta(rawBody, signature, '')).toBe(false);
  });
});
