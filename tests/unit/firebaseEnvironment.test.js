import { describe, expect, it } from 'vitest';
import { findUnsafePublicEnvNames, getFirebaseEmulatorConfig, resolveFirebaseDeploymentContext, validateFirebaseClientEnvironment } from '../../src/utils/firebaseEnvironment.js';

const clientEnv = {
  VITE_FIREBASE_API_KEY: 'synthetic-public-key',
  VITE_FIREBASE_AUTH_DOMAIN: '127.0.0.1',
  VITE_FIREBASE_PROJECT_ID: 'demo-nexus-e2e',
  VITE_FIREBASE_STORAGE_BUCKET: 'demo-nexus-e2e.appspot.com',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '0',
  VITE_FIREBASE_APP_ID: '1:0:web:synthetic',
};

const emulatorEnv = {
  ...clientEnv,
  DEV: true,
  VITE_USE_FIREBASE_EMULATOR: 'true',
  VITE_AUTH_EMULATOR_URL: 'http://127.0.0.1:9099',
  VITE_FIRESTORE_EMULATOR_HOST: '127.0.0.1',
  VITE_FIRESTORE_EMULATOR_PORT: '8080',
};

describe('configuração Firebase do cliente', () => {
  it('identifica nomes de variáveis VITE que indicam segredos sem ler ou expor seus valores', () => {
    expect(findUnsafePublicEnvNames({ VITE_FIREBASE_API_KEY: 'public', VITE_ADMIN_PRIVATE_KEY: 'never-read' }))
      .toEqual(['VITE_ADMIN_PRIVATE_KEY']);
    expect(findUnsafePublicEnvNames({ VITE_WHATSAPP_TOKEN: 'never-read' })).toEqual(['VITE_WHATSAPP_TOKEN']);
  });

  it('exige Emulator no desenvolvimento local e só aceita o projeto sintético em loopback', () => {
    expect(validateFirebaseClientEnvironment(emulatorEnv).projectId).toBe('demo-nexus-e2e');
    expect(getFirebaseEmulatorConfig(emulatorEnv)).toEqual({
      authUrl: 'http://127.0.0.1:9099',
      firestoreHost: '127.0.0.1',
      firestorePort: 8080,
    });
  });

  it('bloqueia desenvolvimento sem flag explícita, projeto diferente ou endpoint remoto', () => {
    expect(() => validateFirebaseClientEnvironment({ ...emulatorEnv, VITE_USE_FIREBASE_EMULATOR: 'false' }))
      .toThrow(/VITE_USE_FIREBASE_EMULATOR/);
    expect(() => validateFirebaseClientEnvironment({ ...emulatorEnv, VITE_FIREBASE_PROJECT_ID: 'projeto-real' }))
      .toThrow(/projeto sintético/);
    expect(() => validateFirebaseClientEnvironment({ ...emulatorEnv, VITE_AUTH_EMULATOR_URL: 'https://auth.example.com' }))
      .toThrow(/loopback/);
  });

  it('bloqueia configuração de Emulator incompleta e configuração Firebase ausente', () => {
    expect(() => validateFirebaseClientEnvironment({ ...emulatorEnv, VITE_FIRESTORE_EMULATOR_PORT: '' }))
      .toThrow(/loopback/);
    expect(() => validateFirebaseClientEnvironment({ ...emulatorEnv, VITE_FIREBASE_APP_ID: '' }))
      .toThrow(/VITE_FIREBASE_APP_ID/);
  });

  it('permite build configurado sem Emulator e conecta build sintético somente quando a flag está habilitada', () => {
    expect(validateFirebaseClientEnvironment(clientEnv).projectId).toBe('demo-nexus-e2e');
    expect(getFirebaseEmulatorConfig(clientEnv)).toBeNull();
    expect(getFirebaseEmulatorConfig(emulatorEnv)).toMatchObject({
      authUrl: 'http://127.0.0.1:9099', firestoreHost: '127.0.0.1', firestorePort: 8080,
    });
  });

  it('permite Preview somente na branch developer e no projeto Firebase de homologação', () => {
    const preview = {
      VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'developer',
      VITE_FIREBASE_PROJECT_ID: 'nexus-crm-homolog', FIREBASE_PROJECT_ID: 'nexus-crm-homolog',
    };
    expect(resolveFirebaseDeploymentContext(preview)).toMatchObject({ kind: 'preview', projectId: 'nexus-crm-homolog' });
    expect(() => resolveFirebaseDeploymentContext({ ...preview, VERCEL_GIT_COMMIT_REF: 'feature/test' })).toThrow(/branch autorizada/);
    expect(() => resolveFirebaseDeploymentContext({ ...preview, VITE_FIREBASE_PROJECT_ID: 'prod-project', FIREBASE_PROJECT_ID: 'prod-project' })).toThrow(/homologação/);
    expect(() => resolveFirebaseDeploymentContext({ ...preview, VITE_FIREBASE_PROJECT_ID: '' })).toThrow(/homologação/);
  });

  it('bloqueia indicadores Vercel incompletos, contraditórios e projetos front/back divergentes', () => {
    const valid = {
      VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'developer',
      VITE_FIREBASE_PROJECT_ID: 'nexus-crm-homolog', FIREBASE_PROJECT_ID: 'nexus-crm-homolog',
    };
    expect(() => resolveFirebaseDeploymentContext({ ...valid, VERCEL: '0' })).toThrow(/contraditórios/);
    expect(() => resolveFirebaseDeploymentContext({ ...valid, VERCEL_ENV: '' })).toThrow(/contraditórios/);
    expect(() => resolveFirebaseDeploymentContext({ ...valid, FIREBASE_PROJECT_ID: 'different' })).toThrow(/homologação/);
  });

  it('preserva produção somente na main com projeto front/back explícito e igual', () => {
    const production = {
      VERCEL: '1', VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main',
      VITE_FIREBASE_PROJECT_ID: 'existing-production-project', FIREBASE_PROJECT_ID: 'existing-production-project',
    };
    expect(resolveFirebaseDeploymentContext(production)).toMatchObject({ kind: 'production', branch: 'main' });
    expect(() => resolveFirebaseDeploymentContext({ ...production, VERCEL_GIT_COMMIT_REF: 'developer' })).toThrow(/produção/);
    expect(() => resolveFirebaseDeploymentContext({ ...production, FIREBASE_PROJECT_ID: 'other' })).toThrow(/produção/);
  });

  it('exige contexto confiável em build comum e permite apenas CI placeholder ou Emulator sintético', () => {
    expect(() => resolveFirebaseDeploymentContext(clientEnv)).toThrow(/indicadores confiáveis/);
    expect(resolveFirebaseDeploymentContext({ ...clientEnv, ...emulatorEnv })).toMatchObject({ kind: 'emulator' });
    expect(resolveFirebaseDeploymentContext({ ...clientEnv, CI: 'true', VITE_FIREBASE_PROJECT_ID: 'ci-placeholder' }))
      .toMatchObject({ kind: 'ci-placeholder' });
  });
});
