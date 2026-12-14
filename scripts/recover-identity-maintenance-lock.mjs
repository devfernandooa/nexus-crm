import { getApps, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { recoverAbandonedIdentityMaintenanceLock } from '../api/_identity.js';
import { initializeGuardedAdminApp, LOCAL_FIREBASE_PROJECT_ID } from './_localEmulatorGuard.mjs';

const CONFIRMATION = '--confirm-identity-lock-recovery';
const ownerId = process.argv.find((arg) => arg.startsWith('--owner='))?.slice('--owner='.length);
const runId = process.argv.find((arg) => arg.startsWith('--run-id='))?.slice('--run-id='.length);

if (!process.argv.includes(CONFIRMATION) || !ownerId || !runId) {
  throw new Error(`Recuperação exige ${CONFIRMATION}, --owner=<ownerId> e --run-id=<UUID>. Confirme antes que o processo anterior foi encerrado e não pode retomar alterações.`);
}

const app = initializeGuardedAdminApp({
  projectId: LOCAL_FIREBASE_PROJECT_ID,
  requireAuth: true,
  operation: 'write',
  confirmationFlag: CONFIRMATION,
  args: process.argv,
});

try {
  await recoverAbandonedIdentityMaintenanceLock(getFirestore(app), {
    ownerId,
    runId,
    confirmation: true,
  });
  console.log(`Lock recuperado em ${LOCAL_FIREBASE_PROJECT_ID}; operações normais seguem bloqueadas. Retome o backfill com --apply --resume=${runId} após conferir o inventário sintético.`);
} finally {
  await Promise.all(getApps().filter((candidate) => candidate.name === app.name).map((candidate) => deleteApp(candidate)));
}
