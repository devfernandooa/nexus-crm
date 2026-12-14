export const LOCAL_FIREBASE_PROJECT_ID = 'demo-nexus-e2e';
export const HOMOLOG_FIREBASE_PROJECT_ID = 'nexus-crm-homolog';

const REQUIRED_CLIENT_CONFIG = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
];

const UNSAFE_PUBLIC_NAME = /^VITE_.*(?:SECRET|TOKEN|PRIVATE|CREDENTIAL|PASSWORD|SERVICE_ACCOUNT|ACCESS_KEY)/i;

export function findUnsafePublicEnvNames(env = {}) {
  return Object.keys(env).filter((name) => UNSAFE_PUBLIC_NAME.test(name));
}

const VERCEL_MARKERS = ['VERCEL', 'VERCEL_ENV', 'VERCEL_GIT_COMMIT_REF'];

/** Resolve and validate the trusted Vercel deployment context. */
export function resolveFirebaseDeploymentContext(env = {}) {
  const hasVercelMarker = VERCEL_MARKERS.some((name) => env[name] !== undefined && env[name] !== '');
  const frontendProjectId = String(env.VITE_FIREBASE_PROJECT_ID || '').trim();
  const backendProjectId = String(env.FIREBASE_PROJECT_ID || '').trim();

  if (!hasVercelMarker) {
    if (env.VITE_USE_FIREBASE_EMULATOR === 'true') {
      if (frontendProjectId !== LOCAL_FIREBASE_PROJECT_ID ||
          (backendProjectId && backendProjectId !== frontendProjectId)) {
        throw new Error('Configuração sintética de Emulator inconsistente.');
      }
      return { kind: 'emulator', projectId: LOCAL_FIREBASE_PROJECT_ID };
    }
    if (env.CI === 'true' && frontendProjectId === 'ci-placeholder' && !backendProjectId) {
      return { kind: 'ci-placeholder' };
    }
    throw new Error('Build Firebase bloqueada: indicadores confiáveis de implantação Vercel ausentes.');
  }

  if (env.VERCEL !== '1' || !['preview', 'production', 'development'].includes(env.VERCEL_ENV)) {
    throw new Error('Indicadores de implantação Vercel ausentes ou contraditórios.');
  }

  const branch = String(env.VERCEL_GIT_COMMIT_REF || '').trim();
  if (env.VERCEL_ENV === 'preview') {
    if (!branch || branch !== 'developer') {
      throw new Error('Preview Firebase permitido somente para a branch autorizada.');
    }
    if (frontendProjectId !== HOMOLOG_FIREBASE_PROJECT_ID || backendProjectId !== HOMOLOG_FIREBASE_PROJECT_ID) {
      throw new Error('Preview exige configuração Firebase exclusiva de homologação.');
    }
    return { kind: 'preview', branch, projectId: HOMOLOG_FIREBASE_PROJECT_ID };
  }

  if (env.VERCEL_ENV === 'production') {
    if (!branch || branch !== 'main' || !frontendProjectId ||
        !backendProjectId || frontendProjectId !== backendProjectId ||
        frontendProjectId === HOMOLOG_FIREBASE_PROJECT_ID) {
      throw new Error('Configuração Firebase de produção ausente, divergente ou incompatível.');
    }
    return { kind: 'production', branch, projectId: frontendProjectId };
  }

  if (env.VITE_USE_FIREBASE_EMULATOR !== 'true' || frontendProjectId !== LOCAL_FIREBASE_PROJECT_ID ||
      (backendProjectId && backendProjectId !== frontendProjectId)) {
    throw new Error('Vercel Development exige projeto sintético e Firebase Emulator.');
  }
  return { kind: 'emulator', projectId: LOCAL_FIREBASE_PROJECT_ID };
}

export function validateRuntimeFirebaseDeployment(env = {}, deploymentContext) {
  const context = deploymentContext || resolveFirebaseDeploymentContext(env);
  const projectId = String(env.VITE_FIREBASE_PROJECT_ID || '').trim();
  if (context.kind === 'preview' && (context.branch !== 'developer' || projectId !== HOMOLOG_FIREBASE_PROJECT_ID)) {
    throw new Error('Destino Firebase do Preview incompatível.');
  }
  if (context.kind === 'production' && (context.branch !== 'main' || !projectId ||
      projectId !== context.projectId || projectId === HOMOLOG_FIREBASE_PROJECT_ID)) {
    throw new Error('Destino Firebase de produção incompatível.');
  }
  return context;
}

export function validateFirebaseClientEnvironment(env = {}, deploymentContext) {
  for (const name of REQUIRED_CLIENT_CONFIG) {
    if (typeof env[name] !== 'string' || !env[name].trim()) {
      throw new Error(`Configuração Firebase ausente: ${name}.`);
    }
  }

  const emulatorEnabled = env.VITE_USE_FIREBASE_EMULATOR === 'true';
  if (deploymentContext) validateRuntimeFirebaseDeployment(env, deploymentContext);
  if (env.DEV === true && !emulatorEnabled) {
      throw new Error('Desenvolvimento local exige VITE_USE_FIREBASE_EMULATOR=true.');
  }
  if (emulatorEnabled) {
    if (env.VITE_FIREBASE_PROJECT_ID !== LOCAL_FIREBASE_PROJECT_ID) {
      throw new Error(`Desenvolvimento local exige o projeto sintético ${LOCAL_FIREBASE_PROJECT_ID}.`);
    }
    if (env.VITE_AUTH_EMULATOR_URL !== 'http://127.0.0.1:9099' ||
        env.VITE_FIRESTORE_EMULATOR_HOST !== '127.0.0.1' ||
        env.VITE_FIRESTORE_EMULATOR_PORT !== '8080') {
      throw new Error('Desenvolvimento local exige Auth e Firestore Emulator em loopback.');
    }
  }

  return {
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  };
}

export function getFirebaseEmulatorConfig(env = {}) {
  if (env.VITE_USE_FIREBASE_EMULATOR !== 'true') return null;
  return {
    authUrl: env.VITE_AUTH_EMULATOR_URL,
    firestoreHost: env.VITE_FIRESTORE_EMULATOR_HOST,
    firestorePort: Number(env.VITE_FIRESTORE_EMULATOR_PORT),
  };
}
