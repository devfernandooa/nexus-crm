import { describe, expect, it } from 'vitest';
import { Buffer } from 'node:buffer';
import {
  classifyIdentityConflict,
  deriveIdentityKey,
  IDENTITY_STATE,
  loadIdentityKeyConfig,
  normalizeIdentityEmail,
  validateIdentityRecord,
} from '../../api/_identity.js';

const bytes = (start = 0) => Buffer.from(Array.from({ length: 32 }, (_, index) => (index + start) % 256));
const SECRET = bytes().toString('base64url');
const CONFIG = { secret: SECRET, keyVersion: 1 };
const EMAIL = 'membro@example.com';

function authIdentity(overrides = {}) {
  const record = {
    schemaVersion: 1,
    state: IDENTITY_STATE.AUTH,
    emailNormalizado: EMAIL,
    uid: 'uid-1',
    empresaId: 'tenant-a',
    profileId: 'uid-1',
    ...overrides.record,
  };
  const profile = {
    uid: record.uid,
    tipoIdentidade: IDENTITY_STATE.AUTH,
    email: EMAIL,
    emailNormalizado: EMAIL,
    empresaId: record.empresaId,
    role: 'vendedor',
    ativo: true,
    superAdmin: false,
    ...overrides.profile,
  };
  return { record, profile, profileId: overrides.profileId || record.profileId };
}

function placeholderIdentity(overrides = {}) {
  const record = {
    schemaVersion: 1,
    state: IDENTITY_STATE.PLACEHOLDER,
    emailNormalizado: EMAIL,
    profileId: 'legacy-auto-id',
    empresaId: 'tenant-a',
    ...overrides.record,
  };
  const profile = {
    tipoIdentidade: IDENTITY_STATE.PLACEHOLDER,
    email: EMAIL,
    emailNormalizado: EMAIL,
    empresaId: record.empresaId,
    role: 'vendedor',
    ativo: false,
    superAdmin: false,
    ...overrides.profile,
  };
  return { record, profile, profileId: overrides.profileId || record.profileId };
}

function rootIdentity(overrides = {}) {
  const record = {
    schemaVersion: 1,
    state: IDENTITY_STATE.ROOT,
    emailNormalizado: 'root@example.com',
    uid: 'root-uid',
    profileId: 'root-uid',
    ...overrides.record,
  };
  const profile = {
    uid: record.uid,
    tipoIdentidade: IDENTITY_STATE.ROOT,
    email: 'root@example.com',
    emailNormalizado: 'root@example.com',
    role: 'superadmin',
    ativo: true,
    superAdmin: true,
    ...overrides.profile,
  };
  return { record, profile, profileId: overrides.profileId || record.profileId };
}

describe('helper de identidade', () => {
  it('normaliza caixa e espaços externos sem alterar aliases de provedor', () => {
    expect(normalizeIdentityEmail('  Membro@Example.COM  ')).toBe(EMAIL);
    expect(normalizeIdentityEmail(' User.Name+tag@Example.com ')).toBe('user.name+tag@example.com');
  });

  it.each([undefined, null, 7, {}, '', 'sem-arroba', 'x@y', 'a b@example.com'])('rejeita e-mail ausente, inválido ou de tipo incorreto (%s)', (email) => {
      expect(() => normalizeIdentityEmail(email)).toThrowError(/E-mail inválido/);
    });

  it('gera HMAC determinístico, opaco e com versão', () => {
    const first = deriveIdentityKey(' Membro@Example.com ', CONFIG);
    expect(first).toBe(deriveIdentityKey(EMAIL, CONFIG));
    expect(first).toMatch(/^v1_[a-f0-9]{64}$/u);
    expect(first).not.toContain(EMAIL);
  });

  it('gera chaves diferentes para e-mails, segredos e versões diferentes', () => {
    const base = deriveIdentityKey(EMAIL, CONFIG);
    expect(deriveIdentityKey('outro@example.com', CONFIG)).not.toBe(base);
    expect(deriveIdentityKey(EMAIL, { secret: bytes(32).toString('base64url'), keyVersion: 1 })).not.toBe(base);
    expect(deriveIdentityKey(EMAIL, { ...CONFIG, keyVersion: 2 })).not.toBe(base);
    expect(deriveIdentityKey(EMAIL, { ...CONFIG, keyVersion: 2 })).toMatch(/^v2_[a-f0-9]{64}$/u);
  });

  it.each([
    ['config ausente', undefined],
    ['segredo ausente', { keyVersion: 1 }],
    ['segredo curto', { secret: Buffer.from('weak').toString('base64url'), keyVersion: 1 }],
    ['segredo não canônico', { secret: `${SECRET}=`, keyVersion: 1 }],
    ['versão ausente', { secret: SECRET }],
    ['versão inválida', { secret: SECRET, keyVersion: 0 }],
  ])('falha fechado com %s', (_name, config) => {
    expect(() => deriveIdentityKey(EMAIL, config)).toThrowError(/Configuração HMAC de identidade inválida/u);
  });

  it('lê somente segredo e versão explicitamente fornecidos no ambiente', () => {
    expect(loadIdentityKeyConfig({
      NEXUS_IDENTITY_HMAC_SECRET: SECRET,
      NEXUS_IDENTITY_HMAC_KEY_VERSION: '3',
    })).toEqual({ secret: SECRET, keyVersion: 3 });
    expect(() => loadIdentityKeyConfig({ NEXUS_IDENTITY_HMAC_KEY_VERSION: '1' }))
      .toThrowError(/Configuração HMAC de identidade inválida/u);
    expect(() => loadIdentityKeyConfig(null)).toThrowError(/Configuração HMAC de identidade inválida/u);
  });

  it('valida identidade Auth vinculada com UID, perfil, e-mail e tenant coerentes', () => {
    const identity = authIdentity();
    expect(validateIdentityRecord(identity.record, identity.profile, identity.profileId)).toMatchObject({
      valid: true, state: IDENTITY_STATE.AUTH, uid: 'uid-1', empresaId: 'tenant-a',
    });
    expect(classifyIdentityConflict(identity, { uid: 'uid-1', empresaId: 'tenant-a', isRoot: false }))
      .toEqual({ compatible: true, outcome: 'same_identity' });
  });

  it('classifica UIDs e tenants divergentes sem permitir novo vínculo', () => {
    const identity = authIdentity();
    expect(classifyIdentityConflict(identity, { uid: 'uid-2', empresaId: 'tenant-a', isRoot: false }))
      .toEqual({ compatible: false, reason: 'different_uid' });
    expect(classifyIdentityConflict(identity, { uid: 'uid-1', empresaId: 'tenant-b', isRoot: false }))
      .toEqual({ compatible: false, reason: 'different_tenant' });
    expect(classifyIdentityConflict(identity, { uid: 'uid-2', empresaId: 'tenant-b', isRoot: false }))
      .toEqual({ compatible: false, reason: 'different_uid+different_tenant' });
  });

  it('rejeita candidato ausente, inválido ou Root com empresa', () => {
    expect(classifyIdentityConflict(null, null)).toEqual({ compatible: false, reason: 'invalid_candidate' });
    expect(classifyIdentityConflict(null, { uid: 'uid-1', empresaId: '', isRoot: false }))
      .toEqual({ compatible: false, reason: 'invalid_candidate' });
    expect(classifyIdentityConflict(null, { uid: 'root-uid', empresaId: 'tenant-a', isRoot: true }))
      .toEqual({ compatible: false, reason: 'invalid_candidate' });
    expect(classifyIdentityConflict(null, { uid: 'uid-1', empresaId: 'tenant-a', isRoot: false }))
      .toEqual({ compatible: true, outcome: 'unclaimed' });
  });

  it('valida placeholder sem UID, mas nunca o associa automaticamente', () => {
    const identity = placeholderIdentity();
    expect(validateIdentityRecord(identity.record, identity.profile, identity.profileId)).toMatchObject({
      valid: true, state: IDENTITY_STATE.PLACEHOLDER, profileId: 'legacy-auto-id', empresaId: 'tenant-a',
    });
    expect(classifyIdentityConflict(identity, { uid: 'uid-1', empresaId: 'tenant-a', isRoot: false }))
      .toEqual({ compatible: false, reason: 'placeholder_requires_manual_link' });
  });

  it('classifica somente repetição do mesmo placeholder como idempotente', () => {
    const identity = placeholderIdentity();
    expect(classifyIdentityConflict(identity, {
      isRoot: false, isPlaceholder: true, profileId: 'legacy-auto-id', empresaId: 'tenant-a',
    })).toEqual({ compatible: true, outcome: 'same_placeholder' });
    expect(classifyIdentityConflict(identity, {
      isRoot: false, isPlaceholder: true, profileId: 'another-profile', empresaId: 'tenant-a',
    })).toEqual({ compatible: false, reason: 'placeholder_requires_manual_link' });
  });

  it.each([
    ['com UID associado', { profile: { uid: 'uid-1' } }],
    ['ativo', { profile: { ativo: true } }],
    ['sem empresa', { record: { empresaId: '' } }],
    ['com tenant divergente', { profile: { empresaId: 'tenant-b' } }],
    ['com e-mail normalizado divergente', { profile: { emailNormalizado: 'outro@example.com' } }],
  ])('recusa placeholder inconsistente (%s)', (_name, overrides) => {
    const identity = placeholderIdentity(overrides);
    expect(validateIdentityRecord(identity.record, identity.profile, identity.profileId).valid).toBe(false);
  });

  it('valida Root ativo e independente de empresa', () => {
    const identity = rootIdentity();
    expect(validateIdentityRecord(identity.record, identity.profile, identity.profileId)).toMatchObject({
      valid: true, state: IDENTITY_STATE.ROOT, uid: 'root-uid', empresaId: '',
    });
    expect(classifyIdentityConflict(identity, { uid: 'root-uid', empresaId: '', isRoot: true }))
      .toEqual({ compatible: true, outcome: 'same_root' });
    expect(classifyIdentityConflict(identity, { uid: 'uid-1', empresaId: 'tenant-a', isRoot: false }))
      .toEqual({ compatible: false, reason: 'root_identity' });
  });

  it.each([
    ['com empresa no registro', { record: { empresaId: 'tenant-a' } }],
    ['com empresa no perfil', { profile: { empresaId: 'tenant-a' } }],
    ['com empresa contendo apenas espaços', { profile: { empresaId: '   ' } }],
    ['inativo', { profile: { ativo: false } }],
    ['sem claim no perfil', { profile: { superAdmin: false } }],
  ])('recusa Root inconsistente (%s)', (_name, overrides) => {
    const identity = rootIdentity(overrides);
    expect(validateIdentityRecord(identity.record, identity.profile, identity.profileId).valid).toBe(false);
  });

  it('rejeita perfis Auth com UID, caminho, tenant, tipo ou e-mail divergentes', () => {
    const cases = [
      authIdentity({ profile: { uid: 'uid-forjado' } }),
      authIdentity({ profileId: 'auto-id' }),
      authIdentity({ profile: { empresaId: 'tenant-b' } }),
      authIdentity({ profile: { tipoIdentidade: IDENTITY_STATE.PLACEHOLDER } }),
      authIdentity({ profile: { emailNormalizado: 'outro@example.com' } }),
      authIdentity({ profile: { ativo: false } }),
      authIdentity({ profile: { superAdmin: true } }),
    ];
    for (const identity of cases) {
      expect(validateIdentityRecord(identity.record, identity.profile, identity.profileId).valid).toBe(false);
    }
  });

  it('falha fechado para registros ambíguos, desconhecidos ou com schema incompatível', () => {
    const base = authIdentity();
    for (const record of [
      { ...base.record, state: IDENTITY_STATE.CONFLICT },
      { ...base.record, state: 'unknown' },
      { ...base.record, schemaVersion: 2 },
    ]) {
      expect(validateIdentityRecord(record, base.profile, base.profileId).valid).toBe(false);
      expect(classifyIdentityConflict({ ...base, record }, { uid: 'uid-1', empresaId: 'tenant-a', isRoot: false }).compatible)
        .toBe(false);
    }
  });

  it('não inclui e-mail nem segredo nas mensagens de erro', () => {
    const secret = 'SEGREDO-SINTETICO-QUE-NAO-PODE-APARECER';
    let error;
    try {
      deriveIdentityKey('email-secreto@example.com', { secret, keyVersion: 1 });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect(error.message).not.toContain(secret);
    expect(error.message).not.toContain('email-secreto@example.com');
  });
});
