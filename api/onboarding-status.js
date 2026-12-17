import { getAuth } from 'firebase-admin/auth';
import { getAdminDb, ensureAdminApp, exigirUsuarioAutenticado } from './_auth.js';
import {
  assertOnboardingRecord,
  consumeOnboardingGrant,
  ONBOARDING_PURPOSE,
  ONBOARDING_STATUS,
  OnboardingError,
} from './_onboarding.js';
import { loadIdentityKeyConfig } from './_identity.js';

function respond(res, status, body) {
  res.setHeader?.('Cache-Control', 'no-store');
  return res.status(status).json(body);
}

function stateError(error) {
  return error instanceof OnboardingError ? error.code : 'invalid_grant';
}
function dateMillis(value) {
  const date = value instanceof Date ? value : value?.toDate?.();
  return date instanceof Date && Number.isFinite(date.getTime()) ? date.getTime() : NaN;
}

function statusForGrant(record, authUser, profile, provisioning, keyConfig) {
  if (!record) return { status: 'pending_authorization' };
  try {
    assertOnboardingRecord(record);
  } catch {
    return { status: 'review_required' };
  }
  if (record.status === ONBOARDING_STATUS.REVOKED) return { status: 'blocked' };
  if (record.status === ONBOARDING_STATUS.EXPIRED ||
      (record.status === ONBOARDING_STATUS.GRANTED && Date.now() >= dateMillis(record.expiresAt))) {
    return { status: 'blocked' };
  }
  if (record.status === ONBOARDING_STATUS.CONSUMED) return { status: 'review_required' };
  if (record.purpose === ONBOARDING_PURPOSE.INVITE) return { status: 'invite_required' };
  try {
    consumeOnboardingGrant(record, {
      uid: authUser.uid,
      grantId: record.grantId,
      now: new Date(),
      email: authUser.email,
      emailVerified: authUser.emailVerified === true,
      keyConfig,
      isRoot: false,
      disabled: authUser.disabled === true,
      hasProfile: Boolean(profile),
      hasProvisioning: Boolean(provisioning),
    }, { purpose: ONBOARDING_PURPOSE.OWNER, empresaId: 'status-check' });
    return { status: 'owner_ready' };
  } catch (error) {
    const code = stateError(error);
    if (code === 'unverified_email') return { status: 'email_verification_required' };
    return { status: code === 'expired_grant' ? 'blocked' : 'review_required' };
  }
}
export default async function handler(req, res) {
  res.setHeader?.('Cache-Control', 'no-store');
  if (req.method !== 'GET') return respond(res, 405, { ok: false, error: 'method_not_allowed' });
  const decoded = await exigirUsuarioAutenticado(req, res);
  if (!decoded) return undefined;

  try {
    const app = ensureAdminApp();
    const authUser = await getAuth(app).getUser(decoded.uid);
    const db = getAdminDb();
    const [profileSnap, provisioningSnap, onboardingSnap] = await Promise.all([
      db.collection('usuarios').doc(decoded.uid).get(),
      db.collection('provisionamentos').doc(decoded.uid).get(),
      db.collection('identityOnboarding').doc(decoded.uid).get(),
    ]);
    const profile = profileSnap.exists ? profileSnap.data() : null;
    const provisioning = provisioningSnap.exists ? provisioningSnap.data() : null;
    if (decoded.superAdmin === true || authUser.customClaims?.superAdmin === true) {
      return respond(res, 200, { status: 'blocked', reason: 'root' });
    }
    if (authUser.disabled === true) return respond(res, 200, { status: 'blocked' });
    if (profile && provisioning?.status === 'concluido' && provisioning.empresaId &&
        profile.uid === decoded.uid && profile.empresaId === provisioning.empresaId && profile.ativo === true) {
      return respond(res, 200, { status: 'already_provisioned' });
    }
    if (profile || provisioning) return respond(res, 200, { status: 'review_required' });
    let keyConfig;
    try { keyConfig = loadIdentityKeyConfig(process.env); } catch {
      return respond(res, 200, { status: 'review_required' });
    }
    const decision = statusForGrant(
      onboardingSnap.exists ? onboardingSnap.data() : null,
      authUser,
      profile,
      provisioning,
      keyConfig,
    );
    return respond(res, 200, decision);
  } catch {
    return respond(res, 503, { ok: false, error: 'service_unavailable' });
  }
}
