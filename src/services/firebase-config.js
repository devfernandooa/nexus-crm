/**
 * @fileoverview Inicialização centralizada do Firebase (App, Auth e Firestore) no serviço.
 *
 * Responsabilidades:
 * - Carregar as credenciais a partir das variáveis de ambiente `VITE_FIREBASE_*`.
 * - Inicializar e exportar as instâncias de `app`, `auth` e `db`.
 * - Conectar opcionalmente aos emuladores locais de Auth e Firestore quando habilitado via ambiente.
 *
 * @module services/firebase-config
 */

import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

/**
 * Conecta as instâncias de Auth e Firestore aos emuladores locais quando
 * `VITE_USE_FIREBASE_EMULATOR` estiver ativo em ambiente de desenvolvimento.
 *
 * @param {import('firebase/auth').Auth} authInstance - Instância de autenticação.
 * @param {import('firebase/firestore').Firestore} dbInstance - Instância do Firestore.
 * @returns {void}
 */
function configurarEmuladoresSeNecessario(authInstance, dbInstance) {
  if (!import.meta.env.DEV || import.meta.env.VITE_USE_FIREBASE_EMULATOR !== 'true') {
    return;
  }

  const authHost = import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_HOST || 'http://127.0.0.1:9099';
  const firestoreHost = import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST || '127.0.0.1';
  const firestorePort = Number(import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT || 8080);

  connectAuthEmulator(authInstance, authHost, { disableWarnings: true });
  connectFirestoreEmulator(dbInstance, firestoreHost, firestorePort);
}

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

configurarEmuladoresSeNecessario(auth, db);