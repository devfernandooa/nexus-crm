import { describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import process from 'node:process';
import path from 'node:path';
import {
  assertExplicitOperationConfirmation,
  assertLocalEmulatorEnvironment,
  initializeGuardedAdminApp,
  initializeGuardedClientFirebase,
} from '../../scripts/_localEmulatorGuard.mjs';

const VALID_ENV = {
  GCLOUD_PROJECT: 'demo-nexus-e2e',
  FIREBASE_PROJECT_ID: 'demo-nexus-e2e',
  VITE_FIREBASE_PROJECT_ID: 'demo-nexus-e2e',
  GOOGLE_CLOUD_PROJECT: 'demo-nexus-e2e',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
};

describe('proteção operacional dos scripts Firebase', () => {
  it('aceita configuração legítima do Emulator, inclusive databaseURL padrão do Firebase CLI para demo project', () => {
    const firebaseCliConfig = {
      projectId: 'demo-nexus-e2e',
      storageBucket: 'demo-nexus-e2e.appspot.com',
      databaseURL: 'https://demo-nexus-e2e.firebaseio.com',
    };
    expect(assertLocalEmulatorEnvironment({
      requireAuth: true,
      env: { ...VALID_ENV, FIREBASE_CONFIG: JSON.stringify(firebaseCliConfig) },
    })).toMatchObject({
      projectId: 'demo-nexus-e2e',
      firestoreHost: '127.0.0.1',
      firestorePort: 8080,
      authHost: '127.0.0.1',
      authPort: 9099,
      authUrl: 'http://127.0.0.1:9099',
    });
  });

  it('recusa projeto real, não autorizado e host remoto', () => {
    expect(() => assertLocalEmulatorEnvironment({ projectId: 'nexus-prod', env: VALID_ENV }))
      .toThrow(/não autorizado/);
    expect(() => assertLocalEmulatorEnvironment({ env: { ...VALID_ENV, GCLOUD_PROJECT: 'nexus-prod' } }))
      .toThrow(/GCLOUD_PROJECT/);
    expect(() => assertLocalEmulatorEnvironment({ env: { ...VALID_ENV, FIRESTORE_EMULATOR_HOST: 'firestore.example.net:8080' } }))
      .toThrow(/FIRESTORE_EMULATOR_HOST/);
    expect(() => assertLocalEmulatorEnvironment({ env: { ...VALID_ENV, FIREBASE_AUTH_EMULATOR_HOST: '10.0.0.2:9099' } }))
      .toThrow(/loopback/);
  });

  it('recusa configuração Firebase remota e credenciais externas', () => {
    expect(() => assertLocalEmulatorEnvironment({
      env: { ...VALID_ENV, FIREBASE_CONFIG: JSON.stringify({ projectId: 'demo-nexus-e2e', databaseURL: 'https://prod.firebaseio.com' }) },
    })).toThrow(/endpoint remoto/);
    expect(() => assertLocalEmulatorEnvironment({
      env: { ...VALID_ENV, FIREBASE_CONFIG: JSON.stringify({
        projectId: 'demo-nexus-e2e', storageBucket: 'other.appspot.com',
        databaseURL: 'https://demo-nexus-e2e.firebaseio.com',
      }) },
    })).toThrow(/endpoint remoto/);
    expect(() => assertLocalEmulatorEnvironment({
      env: { ...VALID_ENV, FIREBASE_CONFIG: JSON.stringify({ projectId: 'nexus-prod', databaseURL: 'https://nexus-prod.firebaseio.com' }) },
    })).toThrow(/projeto não autorizado/);
    expect(() => assertLocalEmulatorEnvironment({ env: { ...VALID_ENV, GOOGLE_APPLICATION_CREDENTIALS: 'external.json' } }))
      .toThrow(/credenciais de serviço/i);
    expect(() => assertLocalEmulatorEnvironment({ env: { ...VALID_ENV, FIREBASE_PRIVATE_KEY: 'not-a-key' } }))
      .toThrow(/credenciais Admin externas/);
    expect(() => assertLocalEmulatorEnvironment({ env: { ...VALID_ENV, CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE: 'external.json' } }))
      .toThrow(/credenciais Admin externas/);
    expect(() => assertLocalEmulatorEnvironment({ env: { ...VALID_ENV, CLOUDSDK_CORE_PROJECT: 'nexus-prod' } }))
      .toThrow(/CLOUDSDK_CORE_PROJECT/);
    expect(() => assertLocalEmulatorEnvironment({ env: { ...VALID_ENV, HTTPS_PROXY: 'http://proxy.example' } }))
      .toThrow(/proxies/);
  });

  it('exige confirmação explícita para operações destrutivas', () => {
    expect(() => assertExplicitOperationConfirmation([], '--confirm-emulator-delete'))
      .toThrow(/operação de escrita\/destruição bloqueada/i);
    expect(() => assertExplicitOperationConfirmation(['--confirm-emulator-delete'], '--confirm-emulator-delete'))
      .not.toThrow();
  });

  it('bloqueia antes de chamar qualquer inicializador Admin quando a configuração é inválida', () => {
    const sdk = { getApps: vi.fn(() => []), initializeApp: vi.fn() };
    expect(() => initializeGuardedAdminApp({
      env: { ...VALID_ENV, FIRESTORE_EMULATOR_HOST: 'remote.example:8080' },
      sdk,
    })).toThrow();
    expect(sdk.getApps).not.toHaveBeenCalled();
    expect(sdk.initializeApp).not.toHaveBeenCalled();
  });

  it('valida confirmação antes de consultar ou inicializar Admin SDK', () => {
    const sdk = { getApps: vi.fn(() => []), initializeApp: vi.fn() };
    expect(() => initializeGuardedAdminApp({ env: VALID_ENV, sdk }))
      .toThrow(/flag explícita de autorização/);
    expect(() => initializeGuardedAdminApp({
      env: VALID_ENV,
      args: [],
      confirmationFlag: '--confirm-emulator-delete',
      sdk,
    })).toThrow(/operação de escrita\/destruição bloqueada/i);
    expect(sdk.getApps).not.toHaveBeenCalled();
    expect(sdk.initializeApp).not.toHaveBeenCalled();
    expect(() => initializeGuardedAdminApp({
      env: VALID_ENV,
      args: ['--confirm-emulator-write'],
      confirmationFlag: '--confirm-emulator-write',
      sdk,
    })).not.toThrow();
    expect(sdk.initializeApp).toHaveBeenCalledOnce();
  });

  it('aceita credencial sintética somente com contexto e marcador E2E autorizados', async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'nexus-e2e-guard-test-'));
    const sandboxRoot = path.join(tempRoot, 'sandbox');
    const cwd = path.join(sandboxRoot, 'project');
    const runId = 'synthetic-test-run';
    await mkdir(cwd, { recursive: true });
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const credentialPath = path.join(sandboxRoot, '.runtime-home', 'e2e-admin-credentials.json');
    const env = {
      ...VALID_ENV,
      NEXUS_E2E_RUN_ID: runId,
      NEXUS_E2E_SANDBOX_ROOT: sandboxRoot,
      NEXUS_E2E_SYNTHETIC_CREDENTIALS_PATH: credentialPath,
      GOOGLE_APPLICATION_CREDENTIALS: credentialPath,
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: 'service_account',
        project_id: 'demo-nexus-e2e',
        client_email: 'e2e-emulator@demo-nexus-e2e.iam.gserviceaccount.com',
        private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
        token_uri: 'http://127.0.0.1:43567/token',
      }),
    };
    try {
      await writeFile(path.join(cwd, '.nexus-e2e-run.json'), JSON.stringify({
        projectId: 'demo-nexus-e2e', runId, sandboxRoot,
      }));
      expect(() => assertLocalEmulatorEnvironment({ env, cwd }))
        .toThrow(/fluxo E2E sintético validado/);
      expect(assertLocalEmulatorEnvironment({
        env, cwd, allowSyntheticE2ECredential: true,
      }).projectId).toBe('demo-nexus-e2e');

      const sdk = { getApps: vi.fn(() => []), initializeApp: vi.fn(() => ({ name: 'e2e-admin' })) };
      initializeGuardedAdminApp({
        env, cwd, sdk, requireAuth: true,
        allowSyntheticE2ECredential: true,
        useSyntheticE2ECredential: true,
        confirmationFlag: '--confirm-e2e',
        args: ['--confirm-e2e'],
      });
      expect(sdk.initializeApp).toHaveBeenCalledOnce();
      expect(sdk.initializeApp.mock.calls[0][0].credential).toBeDefined();

      const invalidEnv = { ...env, FIREBASE_SERVICE_ACCOUNT_JSON: env.FIREBASE_SERVICE_ACCOUNT_JSON.replace('127.0.0.1', 'auth.remote.example') };
      expect(() => assertLocalEmulatorEnvironment({
        env: invalidEnv, cwd, allowSyntheticE2ECredential: true,
      })).toThrow(/broker loopback autorizados/);
      const externalIdentityEnv = {
        ...env,
        FIREBASE_SERVICE_ACCOUNT_JSON: env.FIREBASE_SERVICE_ACCOUNT_JSON.replace(
          'e2e-emulator@demo-nexus-e2e.iam.gserviceaccount.com',
          'external@other-project.iam.gserviceaccount.com',
        ),
      };
      expect(() => assertLocalEmulatorEnvironment({
        env: externalIdentityEnv, cwd, allowSyntheticE2ECredential: true,
      })).toThrow(/Credencial Admin E2E/);
      const wrongProjectSdk = { getApps: vi.fn(() => []), initializeApp: vi.fn() };
      expect(() => initializeGuardedAdminApp({
        projectId: 'nexus-crm-convites-emulator-test', env, cwd, sdk: wrongProjectSdk,
        allowSyntheticE2ECredential: true,
        useSyntheticE2ECredential: true,
        confirmationFlag: '--confirm-e2e',
        args: ['--confirm-e2e'],
      })).toThrow(/projeto E2E autorizado/);
      expect(wrongProjectSdk.initializeApp).not.toHaveBeenCalled();
      expect(() => assertLocalEmulatorEnvironment({
        env: { ...env, NEXUS_E2E_RUN_ID: 'different-run' }, cwd, allowSyntheticE2ECredential: true,
      })).toThrow(/Marcador E2E/);
      const missingRunMarkerEnv = { ...env };
      delete missingRunMarkerEnv.NEXUS_E2E_RUN_ID;
      expect(() => assertLocalEmulatorEnvironment({
        env: missingRunMarkerEnv, cwd, allowSyntheticE2ECredential: true,
      })).toThrow(/Marcador E2E/);
    } finally {
      await rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('permite inicialização Admin somente com confirmação e após passar no guard', () => {
    const app = { name: 'synthetic-app' };
    const sdk = { getApps: vi.fn(() => []), initializeApp: vi.fn(() => app) };
    expect(initializeGuardedAdminApp({
      env: VALID_ENV,
      sdk,
      confirmationFlag: '--confirm-emulator-write',
      args: ['--confirm-emulator-write'],
    })).toBe(app);
    expect(sdk.getApps).toHaveBeenCalledOnce();
    expect(sdk.initializeApp).toHaveBeenCalledWith({ projectId: 'demo-nexus-e2e' });
  });

  it('permite inicialização Admin declarada como leitura sem autorização de escrita', () => {
    const sdk = { getApps: vi.fn(() => []), initializeApp: vi.fn(() => ({ name: 'read-only-app' })) };
    expect(initializeGuardedAdminApp({ operation: 'read', env: VALID_ENV, sdk }))
      .toMatchObject({ name: 'read-only-app' });
    expect(sdk.initializeApp).toHaveBeenCalledOnce();
  });

  it('recusa operação Admin desconhecida antes de inicializar', () => {
    const sdk = { getApps: vi.fn(() => []), initializeApp: vi.fn() };
    expect(() => initializeGuardedAdminApp({ operation: 'unknown', env: VALID_ENV, sdk }))
      .toThrow(/operation como read ou write/);
    expect(sdk.initializeApp).not.toHaveBeenCalled();
  });

  it('bloqueia o Client SDK antes da inicialização se o Emulator não estiver comprovado', () => {
    const sdk = { initializeApp: vi.fn() };
    expect(() => initializeGuardedClientFirebase({
      operation: 'read',
      env: { ...VALID_ENV, GCLOUD_PROJECT: 'real-project' },
      sdk,
    })).toThrow(/GCLOUD_PROJECT/);
    expect(sdk.initializeApp).not.toHaveBeenCalled();
  });

  it('exige declarar operação e autorização antes de inicializar Client SDK mutável', () => {
    const sdk = {
      initializeApp: vi.fn(() => ({})),
      getAuth: vi.fn(() => ({})),
      connectAuthEmulator: vi.fn(),
      getFirestore: vi.fn(() => ({})),
      connectFirestoreEmulator: vi.fn(),
    };
    expect(() => initializeGuardedClientFirebase({ env: VALID_ENV, sdk })).toThrow(/declarar operation/);
    expect(() => initializeGuardedClientFirebase({ operation: 'write', env: VALID_ENV, sdk }))
      .toThrow(/flag explícita de autorização/);
    expect(sdk.initializeApp).not.toHaveBeenCalled();
    expect(initializeGuardedClientFirebase({
      operation: 'write',
      confirmationFlag: '--confirm-write',
      args: ['--confirm-write'],
      env: VALID_ENV,
      sdk,
    }).db).toBeDefined();
  });

  it('mantém os scripts de escrita e a harness E2E ligados ao guard comum', () => {
    const root = process.cwd();
    const guardSource = readFileSync(path.join(root, 'scripts/_localEmulatorGuard.mjs'), 'utf8');
    expect(guardSource).toMatch(/connectAuthEmulator,[\s\S]*getAuth,[\s\S]*from 'firebase\/auth'/);
    expect(guardSource).toContain("import { initializeApp as initializeClientApp } from 'firebase/app'");
    const requiredImports = [
      ['scripts/seed-nexus-hub.mjs', 'initializeGuardedAdminApp'],
      ['scripts/seed-nexus-hub.js', 'initializeGuardedAdminApp'],
      ['scripts/set-super-admin.js', 'initializeGuardedAdminApp'],
      ['scripts/seed-emulator.mjs', 'initializeGuardedClientFirebase'],
      ['scripts/limpar-contatos-teste.mjs', 'initializeGuardedClientFirebase'],
      ['scripts/padronizarTelefonesContatos.mjs', 'initializeGuardedClientFirebase'],
      ['tests/e2e/provisionamento.spec.js', 'initializeGuardedAdminApp'],
      ['tests/integration/convites.emulator.test.js', 'initializeGuardedAdminApp'],
      ['tests/integration/provisionar-empresa.emulator.test.js', 'initializeGuardedAdminApp'],
      ['scripts/e2e/run.mjs', 'assertLocalEmulatorArtifacts'],
      ['scripts/e2e/execute.mjs', 'NEXUS_E2E_RUN_ID'],
    ];
    for (const [file, symbol] of requiredImports) {
      expect(readFileSync(path.join(root, file), 'utf8'), file).toContain(symbol);
    }
    const teardownConvites = readFileSync(path.join(root, 'tests/integration/convites.emulator.test.js'), 'utf8');
    const teardownProvisionamento = readFileSync(path.join(root, 'tests/integration/provisionar-empresa.emulator.test.js'), 'utf8');
    expect(teardownConvites).toContain('if (app) await deleteApp(app)');
    expect(teardownProvisionamento).toContain('if (db) await removeOwnedDocs()');
    expect(teardownProvisionamento).toContain('if (app) await deleteApp(app)');
  });
});
