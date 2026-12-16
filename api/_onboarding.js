/**
 * Contrato puro de identityOnboarding/{uid}. Não lê Auth, Firestore ou HTTP.
 * O chamador fornece apenas contexto autoritativo do servidor e o snapshot
 * protegido. Nenhum valor vindo do formulário é prova de autorização.
 */
import { deriveIdentityKey } from './_identity.js';

export const ONBOARDING_COLLECTION = 'identityOnboarding';
export const ONBOARDING_SCHEMA_VERSION = 1;
export const ONBOARDING_PURPOSE = Object.freeze({ OWNER: 'company_owner', INVITE: 'invite_only' });
export const ONBOARDING_STATUS = Object.freeze({
  GRANTED: 'granted', CONSUMED: 'consumed', REVOKED: 'revoked', EXPIRED: 'expired',
});

const { OWNER, INVITE } = ONBOARDING_PURPOSE;
const { GRANTED, CONSUMED, REVOKED, EXPIRED } = ONBOARDING_STATUS;
const BASE_FIELDS = [
  'schemaVersion', 'uid', 'grantId', 'purpose', 'status', 'source', 'grantedBy',
  'grantedAt', 'expiresAt', 'identityKeyId', 'hmacKeyVersion',
];

export class OnboardingError extends Error {
  constructor(code) {
    super('Finalidade empresarial recusada.');
    this.name = 'OnboardingError';
    this.code = code;
  }
}

function requireCondition(condition, code = 'invalid_grant') {
  if (!condition) throw new OnboardingError(code);
}

function validId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/u.test(id) &&
    id !== '.' && id !== '..' && !/^__.*__$/u.test(id);
}

// Datas do servidor ou Timestamp do SDK. O contrato usa precisão de milissegundos.
function millis(value) {
  try {
    const date = value instanceof Date ? value : value?.toDate?.();
    if (date instanceof Date && Number.isFinite(date.getTime())) return date.getTime();
  } catch {
    // Não propagar mensagens do adaptador nem dados da identidade.
  }
  throw new OnboardingError('invalid_time');
}

/** Valida também registros históricos. Validade estrutural não concede acesso. */
export function assertOnboardingRecord(record) {
  requireCondition(record && Object.getPrototypeOf(record) === Object.prototype);
  const { schemaVersion, uid, grantId, purpose, status, source, grantedBy } = record;
  requireCondition(schemaVersion === ONBOARDING_SCHEMA_VERSION && validId(uid));
  requireCondition(validId(grantId) && grantId.length >= 16);
  requireCondition(purpose === OWNER || purpose === INVITE);
  requireCondition(Object.values(ONBOARDING_STATUS).includes(status));
  requireCondition(
    (source === 'admin' && grantedBy === 'onboarding_admin') ||
    (source === 'commercial' && grantedBy === 'commercial_service' && purpose === OWNER)
  );
  requireCondition(Number.isSafeInteger(record.hmacKeyVersion) && record.hmacKeyVersion > 0);
  requireCondition(typeof record.identityKeyId === 'string' &&
    /^v[1-9]\d*_[a-f0-9]{64}$/u.test(record.identityKeyId) &&
    record.identityKeyId.startsWith('v' + record.hmacKeyVersion + '_'));

  const fields = [...BASE_FIELDS];
  if (purpose === INVITE) {
    fields.push('conviteId', 'empresaId');
    requireCondition(validId(record.conviteId) && validId(record.empresaId));
  } else if (status === CONSUMED) {
    fields.push('empresaId');
    requireCondition(validId(record.empresaId));
  }
  const start = millis(record.grantedAt);
  const end = millis(record.expiresAt);
  requireCondition(end > start, 'invalid_time');
  if (status === CONSUMED || status === REVOKED) {
    const field = status === CONSUMED ? 'consumedAt' : 'revokedAt';
    fields.push(field);
    const time = millis(record[field]);
    requireCondition(time >= start && time < end, 'invalid_time');
  }
  requireCondition(Object.keys(record).length === fields.length &&
    fields.every(field => Object.hasOwn(record, field)));
}

function assertActive(record, context) {
  assertOnboardingRecord(record);
  requireCondition(record.status === GRANTED,
    record.status === CONSUMED ? 'consumed_without_provisioning' : 'terminal_grant');
  requireCondition(record.source === 'admin', 'unauthorized_issuer');
  requireCondition(context?.uid === record.uid && context.grantId === record.grantId, 'grant_mismatch');
  const now = millis(context.now);
  requireCondition(now >= millis(record.grantedAt), 'not_yet_granted');
  requireCondition(now < millis(record.expiresAt), 'expired_grant');
  requireCondition(context.isRoot === false && context.disabled === false &&
    context.hasProfile === false && context.hasProvisioning === false, 'ineligible_identity');
  requireCondition(context.keyConfig?.keyVersion === record.hmacKeyVersion, 'key_version_mismatch');
  let key;
  try {
    key = deriveIdentityKey(context.email, context.keyConfig);
  } catch {
    throw new OnboardingError('identity_unavailable');
  }
  requireCondition(key === record.identityKeyId, 'identity_mismatch');
  return now;
}

function assertInviteBinding(record, invitation) {
  requireCondition(invitation?.empresaId === record.empresaId && invitation.conviteId === record.conviteId,
    'target_mismatch');
}

/**
 * O emissor é identificado pela operação administrativa confiável.
 * A origem comercial fica reservada até existir um emissor comercial validado.
 * existing deve ser null explicitamente, nunca um registro terminal reutilizado.
 */
export function assertNewOnboardingGrant(record, context, existing) {
  requireCondition(existing === null, 'grant_already_exists');
  assertActive(record, context);
  requireCondition(context.issuer === record.grantedBy, 'unauthorized_issuer');
  if (record.purpose === INVITE) assertInviteBinding(record, context.invitation);
}

/**
 * Retorna a imagem pós-consumo, sem persistir. O endpoint fixa purpose e
 * fornece a empresa gerada ou o convite já validado na transação.
 */
export function consumeOnboardingGrant(record, context, target) {
  const now = assertActive(record, context);
  requireCondition(context.emailVerified === true, 'unverified_email');
  requireCondition(target?.purpose === record.purpose && validId(target.empresaId), 'target_mismatch');
  if (record.purpose === INVITE) {
    assertInviteBinding(record, target);
  } else {
    requireCondition(!Object.hasOwn(target, 'conviteId'), 'target_mismatch');
  }
  return { ...record, status: CONSUMED, empresaId: target.empresaId, consumedAt: new Date(now) };
}

/** Invalidação administrativa sem exigir e-mail verificado ou conta ativa. */
export function closeOnboardingGrant(record, context, status) {
  assertOnboardingRecord(record);
  requireCondition(record.status === GRANTED, 'terminal_grant');
  requireCondition(context?.issuer === 'onboarding_admin', 'unauthorized_issuer');
  requireCondition(context.uid === record.uid && context.grantId === record.grantId, 'grant_mismatch');
  const now = millis(context.now);
  requireCondition(now >= millis(record.grantedAt), 'not_yet_granted');
  const expired = now >= millis(record.expiresAt);
  requireCondition(status === (expired ? EXPIRED : REVOKED), 'invalid_transition');
  return expired ? { ...record, status } : { ...record, status, revokedAt: new Date(now) };
}
