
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
import { getFirebaseEmulatorConfig, validateFirebaseClientEnvironment } from '@/utils/firebaseEnvironment';

const firebaseConfig = validateFirebaseClientEnvironment(
  import.meta.env,
  globalThis.__NEXUS_FIREBASE_DEPLOYMENT__ || undefined,
);
const emulatorConfig = getFirebaseEmulatorConfig(import.meta.env);

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

if (emulatorConfig) {
  if (!globalThis.__NEXUS_AUTH_EMULATOR_CONNECTED__) {
    connectAuthEmulator(auth, emulatorConfig.authUrl, { disableWarnings: true });
    globalThis.__NEXUS_AUTH_EMULATOR_CONNECTED__ = true;
  }

  if (!globalThis.__NEXUS_FIRESTORE_EMULATOR_CONNECTED__) {
    connectFirestoreEmulator(db, emulatorConfig.firestoreHost, emulatorConfig.firestorePort);
    globalThis.__NEXUS_FIRESTORE_EMULATOR_CONNECTED__ = true;
  }
}
