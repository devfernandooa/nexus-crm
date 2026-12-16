import { describe, expect, it } from 'vitest';
import { Buffer } from 'node:buffer';
import { deriveIdentityKey } from '../../api/_identity.js';
import {
  assertNewOnboardingGrant, assertOnboardingRecord, closeOnboardingGrant,
  consumeOnboardingGrant, OnboardingError,
} from '../../api/_onboarding.js';

const email = 'pessoa+admin@example.test';
const keyConfig = { secret: Buffer.alloc(32, 7).toString('base64url'), keyVersion: 2 };
const now = new Date('2030-01-01T00:00:00Z');
const expiresAt = new Date(now.getTime() + 60000);
const owner = Object.freeze({
  schemaVersion: 1, uid: 'uid-test', grantId: 'synthetic-grant-001',
  purpose: 'company_owner', status: 'granted', source: 'admin', grantedBy: 'onboarding_admin',
  identityKeyId: deriveIdentityKey(email, keyConfig), hmacKeyVersion: 2, grantedAt: now, expiresAt,
});
const invite = { ...owner, purpose: 'invite_only', empresaId: 'empresa-a', conviteId: 'convite-1' };
const context = {
  uid: owner.uid, grantId: owner.grantId, now, email, emailVerified: true, keyConfig,
  issuer: 'onboarding_admin', isRoot: false, disabled: false, hasProfile: false, hasProvisioning: false,
};
const company = { purpose: 'company_owner', empresaId: 'empresa-a' };
const acceptance = { ...company, purpose: 'invite_only', conviteId: 'convite-1' };
const at = time => ({ ...context, now: new Date(time) });
const consume = (record, ctx = context) => consumeOnboardingGrant(record, ctx, company);

describe('identityOnboarding — contrato fechado', () => {
  it.each([[owner, company], [invite, acceptance]])('valida concessão e consumo %#', (grant, target) => {
    const invitation = grant === invite ? acceptance : undefined;
    assertNewOnboardingGrant(grant, { ...context, invitation, emailVerified: false }, null);
    const result = consumeOnboardingGrant(grant, context, target);
    assertOnboardingRecord(result);
    expect(result).toEqual({ ...grant, status: 'consumed', consumedAt: now, empresaId: target.empresaId });
    expect(grant.status).toBe('granted');
    expect(result).not.toHaveProperty('emailNormalizado');
  });

  it.each(Object.keys(owner))('exige %s', field => {
    const incomplete = { ...owner };
    delete incomplete[field];
    expect(() => assertOnboardingRecord(incomplete)).toThrow(OnboardingError);
  });

  it.each([undefined, null, false, [], {}, 'company_owner'])('nega registro ausente ou inválido %j', value => {
    expect(() => consume(value)).toThrow(OnboardingError);
  });

  it.each([
    { schemaVersion: 2 }, { purpose: 'root' }, { status: 'active' }, { uid: '../uid' },
    { grantId: 'curto' }, { grantedBy: 'tenant_admin' }, { source: 'client' },
    { source: 'commercial' }, { grantedBy: 'commercial_service' },
    { role: 'admin' }, { superAdmin: false }, { emailNormalizado: email },
    { empresaId: 'empresa-a' }, { conviteId: 'convite-1' }, { revokedAt: now },
    { consumedAt: now }, { status: 'consumed', consumedAt: now },
    { status: 'consumed', empresaId: 'a' }, { status: 'revoked' },
    { status: 'revoked', revokedAt: expiresAt }, { status: 'expired', revokedAt: now },
    { purpose: 'invite_only' }, { ...invite, conviteId: undefined },
    { ...invite, empresaId: '' }, { ...invite, source: 'commercial', grantedBy: 'commercial_service' },
    { hmacKeyVersion: '2' }, { hmacKeyVersion: 1 }, { identityKeyId: 'v2_abc' },
    { expiresAt: now }, { expiresAt: new Date(0) }, { grantedAt: now.toISOString() },
    { grantedAt: new Date(NaN) }, { expiresAt: { toDate() { throw Error('invalid'); } } },
  ])('rejeita combinação inválida %#', changes => {
    expect(() => assertOnboardingRecord({ ...owner, ...changes })).toThrow(OnboardingError);
  });

  it('reserva a origem comercial sem habilitar autorização', () => {
    const grant = { ...owner, source: 'commercial', grantedBy: 'commercial_service' };
    assertOnboardingRecord(grant);
    expect(() => assertNewOnboardingGrant(grant, { ...context, issuer: grant.grantedBy }, null)).toThrow(OnboardingError);
    expect(() => consume(grant)).toThrow(OnboardingError);
  });
});

describe('vínculos e negação por padrão', () => {
  it.each([
    { uid: 'outro' }, { grantId: 'synthetic-grant-002' }, { isRoot: true }, { isRoot: undefined },
    { disabled: true }, { disabled: undefined }, { hasProfile: true }, { hasProvisioning: true },
    { hasProfile: undefined }, { hasProvisioning: undefined }, { email: 'invalido' },
    { keyConfig: undefined }, { keyConfig: { ...keyConfig, keyVersion: 1 } },
    { keyConfig: { ...keyConfig, secret: Buffer.alloc(32, 8).toString('base64url') } },
    { keyConfig: { ...keyConfig, secret: '' } }, { now: undefined },
  ])('nega concessão e consumo com contexto divergente %#', changes => {
    const ctx = { ...context, ...changes };
    expect(() => assertNewOnboardingGrant(owner, ctx, null)).toThrow(OnboardingError);
    expect(() => consume(owner, ctx)).toThrow(OnboardingError);
  });

  it('exige emissor administrativo e ausência comprovada do registro anterior', () => {
    for (const issuer of ['tenant_admin', 'client', undefined]) {
      expect(() => assertNewOnboardingGrant(owner, { ...context, issuer }, null)).toThrow(OnboardingError);
    }
    for (const prior of [undefined, owner, {}, consume(owner)]) {
      expect(() => assertNewOnboardingGrant(owner, context, prior)).toThrow(OnboardingError);
    }
  });

  it('normaliza caixa e espaços, preservando o sinal de mais e o sufixo', () => {
    expect(consume(owner, { ...context, email: ' PESSOA+ADMIN@EXAMPLE.TEST ' }).status).toBe('consumed');
    for (const other of ['pessoa@example.test', 'pessoa+vendedor@example.test']) {
      expect(() => consume(owner, { ...context, email: other })).toThrow(OnboardingError);
    }
  });

  it('não aceita referência bem formada derivada de outra identidade', () => {
    const identityKeyId = deriveIdentityKey('outra@example.test', keyConfig);
    expect(() => consume({ ...owner, identityKeyId })).toThrow(OnboardingError);
  });

  it('exige e-mail verificado no consumo, inclusive no aceite', () => {
    const ctx = { ...context, emailVerified: false };
    expect(() => consume(owner, ctx)).toThrow(OnboardingError);
    expect(() => consumeOnboardingGrant(invite, ctx, acceptance)).toThrow(OnboardingError);
  });

  it('recusa troca de operação, empresa ou convite', () => {
    expect(() => consume(invite)).toThrow(OnboardingError);
    expect(() => consumeOnboardingGrant(owner, context, acceptance)).toThrow(OnboardingError);
    for (const target of [{ ...acceptance, empresaId: 'b' }, { ...acceptance, conviteId: 'outro' }]) {
      expect(() => consumeOnboardingGrant(invite, context, target)).toThrow(OnboardingError);
    }
    expect(() => consumeOnboardingGrant(owner, context, { ...company, conviteId: 'x' })).toThrow(OnboardingError);
  });

  it.each([undefined, { ...acceptance, empresaId: 'b' }, { ...acceptance, conviteId: 'x' }])(
    'exige associação ao convite conferido pelo emissor na concessão %#', invitation => {
      expect(() => assertNewOnboardingGrant(invite, { ...context, invitation }, null))
        .toThrow(expect.objectContaining({ code: 'target_mismatch' }));
    }
  );

  it('não aceita finalidade e privilégios simulados no lugar do contexto confiável', () => {
    const client = { uid: owner.uid, grantId: owner.grantId, purpose: 'company_owner', role: 'admin', now };
    expect(() => consume(owner, client)).toThrow(expect.objectContaining({ code: 'ineligible_identity' }));
  });
});

describe('validade e transições', () => {
  it('aceita Timestamp e intervalo fechado no início, aberto no vencimento', () => {
    const grant = { ...owner, grantedAt: { toDate: () => now } };
    expect(consume(grant).status).toBe('consumed');
    expect(consume(grant, at(expiresAt.getTime() - 1)).status).toBe('consumed');
    for (const time of [now.getTime() - 1, expiresAt, expiresAt.getTime() + 1]) {
      expect(() => consume(grant, at(time))).toThrow(OnboardingError);
    }
  });

  it('permite revogar conta desabilitada e expirar apenas após o limite', () => {
    const revoked = closeOnboardingGrant(invite, { ...context, disabled: true }, 'revoked');
    expect(revoked.revokedAt).toEqual(now);
    assertOnboardingRecord(revoked);
    expect(() => closeOnboardingGrant(owner, context, 'expired')).toThrow(OnboardingError);
    expect(() => closeOnboardingGrant(owner, at(expiresAt), 'revoked')).toThrow(OnboardingError);
    expect(closeOnboardingGrant(owner, at(expiresAt), 'expired').status).toBe('expired');
  });

  it.each(['granted', 'consumed', 'unknown'])('não aceita encerramento como %s', status => {
    expect(() => closeOnboardingGrant(owner, context, status)).toThrow(OnboardingError);
  });

  it.each([{ issuer: 'tenant_admin' }, { uid: 'outro' }, { grantId: 'outro' }])('protege revogação %#', patch => {
    expect(() => closeOnboardingGrant(owner, { ...context, ...patch }, 'revoked')).toThrow(OnboardingError);
  });

  it('impede reativação, substituição e novo consumo de estados terminais', () => {
    for (const prior of [consume(owner), closeOnboardingGrant(owner, context, 'revoked'),
      closeOnboardingGrant(owner, at(expiresAt), 'expired')]) {
      assertOnboardingRecord(prior);
      expect(() => consume(prior)).toThrow(OnboardingError);
      expect(() => closeOnboardingGrant(prior, context, 'revoked')).toThrow(OnboardingError);
      expect(() => assertNewOnboardingGrant(owner, context, prior)).toThrow(OnboardingError);
    }
  });
});
