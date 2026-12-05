
// import { initializeApp } from "firebase/app";
// import { getAuth } from "firebase/auth";
// import { getFirestore } from "firebase/firestore";

// const firebaseConfig = {
//   apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
//   authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
//   projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
//   storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
//   messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
//   appId: import.meta.env.VITE_FIREBASE_APP_ID,
//   measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID
// };

// const app = initializeApp(firebaseConfig);
// export const auth = getAuth(app);
// export const db = getFirestore(app);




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

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

const usarEmulador =
  import.meta.env.DEV &&
  String(import.meta.env.VITE_USE_FIREBASE_EMULATOR || '').toLowerCase() === 'true';

if (usarEmulador) {
  const fsHost = import.meta.env.VITE_FIRESTORE_EMULATOR_HOST || '127.0.0.1';
  const fsPort = Number(import.meta.env.VITE_FIRESTORE_EMULATOR_PORT || 8080);
  const authUrl =
    import.meta.env.VITE_AUTH_EMULATOR_URL || 'http://127.0.0.1:9099';

  if (!globalThis.__NEXUS_AUTH_EMULATOR_CONNECTED__) {
    connectAuthEmulator(auth, authUrl, { disableWarnings: true });
    globalThis.__NEXUS_AUTH_EMULATOR_CONNECTED__ = true;
  }

  if (!globalThis.__NEXUS_FIRESTORE_EMULATOR_CONNECTED__) {
    connectFirestoreEmulator(db, fsHost, fsPort);
    globalThis.__NEXUS_FIRESTORE_EMULATOR_CONNECTED__ = true;
  }
}