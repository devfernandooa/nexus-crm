import { randomUUID } from 'node:crypto';
import { initializeGuardedAdminApp } from './_localEmulatorGuard.mjs';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  acquireIdentityMaintenanceLock,
  identityEmailKeyReference,
  loadIdentityKeyConfig,
  releaseIdentityMaintenanceLock,
  validateIdentityRecord,
} from '../api/_identity.js';

const app = initializeGuardedAdminApp({
  requireAuth: true,
  confirmationFlag: '--confirm-super-admin-emulator',
});

const uid = 'w7RcCjfYE7OXva5zoOL0vwqV7Z33';

const auth = getAuth(app);
const db = getFirestore(app);
const keyConfig = loadIdentityKeyConfig(process.env);
const maintenanceOwner = await acquireIdentityMaintenanceLock(db, keyConfig, {
  ownerId: 'set-super-admin', runId: randomUUID(), operation: 'set_super_admin',
});
const authUser = await auth.getUser(uid);
const profileSnapshot = await db.collection('usuarios').doc(uid).get();
if (authUser.disabled || !profileSnapshot.exists) {
  throw new Error('Root exige conta Auth habilitada e perfil existente.');
}

const profile = profileSnapshot.data() || {};
if (profile.ativo !== true || profile.superAdmin !== true ||
    String(profile.role || '').trim().toLowerCase() !== 'superadmin' ||
    profile.tipoIdentidade !== 'root' ||
    (Object.prototype.hasOwnProperty.call(profile, 'empresaId') && profile.empresaId !== '')) {
  throw new Error('Perfil Root deve estar ativo, sem tenant e marcado como superadmin.');
}

const email = authUser.email?.trim().toLowerCase();
if (!email || email !== profile.emailNormalizado) throw new Error('E-mail Auth e perfil Root divergem.');
const identitySnapshot = await identityEmailKeyReference(db, email, keyConfig).get();
const identity = identitySnapshot.data() || {};
if (identity.emailNormalizado !== email ||
    !validateIdentityRecord(identity, profile, uid).valid) {
  throw new Error('Reserva global ou cobertura do Root não foi comprovada; claim não alterado.');
}

await auth.setCustomUserClaims(uid, { ...authUser.customClaims, superAdmin: true });
await releaseIdentityMaintenanceLock(db, maintenanceOwner);
console.log(`Super Admin configurado com sucesso para o UID: ${uid}`);
