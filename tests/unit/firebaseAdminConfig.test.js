import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import process from 'node:process';

const mocks = vi.hoisted(() => ({
  apps: [],
  getApps: vi.fn(() => mocks.apps),
  initializeApp: vi.fn(),
  cert: vi.fn((credential) => ({ syntheticCredential: credential })),
}));

vi.mock('firebase-admin/app', () => ({
  getApps: mocks.getApps,
  initializeApp: mocks.initializeApp,
  cert: mocks.cert,
}));

import { ensureAdminApp } from '../../api/_auth.js';

const ENV_NAMES = [
  'FIREBASE_PROJECT_ID',
  'FIREBASE_SERVICE_ACCOUNT_JSON',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
  'GCLOUD_PROJECT',
  'GOOGLE_CLOUD_PROJECT',
  'VITE_FIREBASE_PROJECT_ID',
  'VERCEL',
  'VERCEL_ENV',
  'VERCEL_GIT_COMMIT_REF',
  'FIRESTORE_EMULATOR_HOST',
  'FIREBASE_AUTH_EMULATOR_HOST',
  'NODE_ENV',
];
let originalEnv;

function setJsonCredential(projectId = 'demo-nexus-e2e') {
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
    type: 'service_account',
    project_id: projectId,
    client_email: `unit-test@${projectId}.iam.gserviceaccount.com`,
    private_key: 'synthetic-private-key',
  });
}

beforeEach(() => {
  originalEnv = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));
  for (const name of ENV_NAMES) delete process.env[name];
  mocks.apps = [];
  mocks.getApps.mockClear();
  mocks.initializeApp.mockReset();
  mocks.cert.mockReset().mockImplementation((credential) => ({ syntheticCredential: credential }));
  process.env.FIREBASE_PROJECT_ID = 'demo-nexus-e2e';
  mocks.initializeApp.mockImplementation((options) => ({ name: '[DEFAULT]', options }));
});

afterEach(() => {
  for (const name of ENV_NAMES) {
    if (originalEnv[name] === undefined) delete process.env[name];
    else process.env[name] = originalEnv[name];
  }
});

describe('configuração do Firebase Admin SDK', () => {
  it('falha sem FIREBASE_PROJECT_ID, mesmo que Vite ou ADC possam sugerir um projeto', () => {
    delete process.env.FIREBASE_PROJECT_ID;
    process.env.VITE_FIREBASE_PROJECT_ID = 'outro-projeto';

    expect(() => ensureAdminApp()).toThrow(/FIREBASE_PROJECT_ID é obrigatório/);
    expect(mocks.initializeApp).not.toHaveBeenCalled();
  });

  it('recusa API local sem emuladores antes de consultar ou inicializar Admin', () => {
    process.env.NODE_ENV = 'development';
    setJsonCredential();

    expect(() => ensureAdminApp()).toThrow(/Firebase Emulator/);
    expect(mocks.getApps).not.toHaveBeenCalled();
    expect(mocks.initializeApp).not.toHaveBeenCalled();
  });

  it('recusa host remoto ou configuração parcial de Emulator antes de inicializar Admin', () => {
    process.env.FIRESTORE_EMULATOR_HOST = 'remote.example:8080';
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
    setJsonCredential();

    expect(() => ensureAdminApp()).toThrow(/loopback/);
    expect(mocks.getApps).not.toHaveBeenCalled();
    expect(mocks.initializeApp).not.toHaveBeenCalled();
  });

  it('aceita somente hosts exatos de Emulator com projeto sintético', () => {
    process.env.NODE_ENV = 'development';
    process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
    setJsonCredential();

    expect(ensureAdminApp().options.projectId).toBe('demo-nexus-e2e');

    mocks.apps = [];
    mocks.initializeApp.mockClear();
    process.env.FIREBASE_PROJECT_ID = 'projeto-real';
    setJsonCredential('projeto-real');
    expect(() => ensureAdminApp()).toThrow(/projeto sintético/);
    expect(mocks.initializeApp).not.toHaveBeenCalled();
  });

  it('falha quando o projeto da credencial JSON diverge sem incluir a chave no erro', () => {
    const segredoSintetico = 'private-key-sintetica-secreta';
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      project_id: 'projeto-divergente',
      client_email: 'unit@test.iam.gserviceaccount.com',
      private_key: segredoSintetico,
    });

    let erro;
    try { ensureAdminApp(); } catch (value) { erro = value; }

    expect(erro).toBeInstanceOf(Error);
    expect(erro.message).toMatch(/diverge/);
    expect(erro.message).not.toContain(segredoSintetico);
    expect(mocks.cert).not.toHaveBeenCalled();
    expect(mocks.initializeApp).not.toHaveBeenCalled();
  });

  it('falha se GCLOUD_PROJECT aponta para outro projeto', () => {
    setJsonCredential();
    process.env.GCLOUD_PROJECT = 'projeto-divergente';

    expect(() => ensureAdminApp()).toThrow(/projeto esperado/);
    expect(mocks.initializeApp).not.toHaveBeenCalled();
  });

  it('aceita credencial JSON sintética compatível e fixa projectId no App', () => {
    setJsonCredential();

    const app = ensureAdminApp();

    expect(app.options).toMatchObject({ projectId: 'demo-nexus-e2e' });
    expect(mocks.cert).toHaveBeenCalledWith(expect.objectContaining({ project_id: 'demo-nexus-e2e' }));
    expect(mocks.initializeApp).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'demo-nexus-e2e' }));
  });

  it('aceita variáveis separadas apenas quando o projeto no e-mail da credencial coincide', () => {
    process.env.FIREBASE_CLIENT_EMAIL = 'unit-test@demo-nexus-e2e.iam.gserviceaccount.com';
    process.env.FIREBASE_PRIVATE_KEY = 'synthetic-private-key';

    expect(ensureAdminApp().options.projectId).toBe('demo-nexus-e2e');
    expect(mocks.cert).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'demo-nexus-e2e' }));

    mocks.apps = [];
    mocks.initializeApp.mockClear();
    process.env.FIREBASE_CLIENT_EMAIL = 'unit-test@other-project.iam.gserviceaccount.com';
    expect(() => ensureAdminApp()).toThrow(/diverge/);
    expect(mocks.initializeApp).not.toHaveBeenCalled();
  });

  it('recusa Preview apontado à produção antes de consultar ou inicializar Admin', () => {
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'preview';
    process.env.VERCEL_GIT_COMMIT_REF = 'developer';
    process.env.VITE_FIREBASE_PROJECT_ID = 'production-project';
    process.env.FIREBASE_PROJECT_ID = 'production-project';
    setJsonCredential('production-project');

    expect(() => ensureAdminApp()).toThrow(/homologação/);
    expect(mocks.getApps).not.toHaveBeenCalled();
    expect(mocks.initializeApp).not.toHaveBeenCalled();
  });

  it('recusa outra branch Preview mesmo com credenciais coerentes', () => {
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'preview';
    process.env.VERCEL_GIT_COMMIT_REF = 'feature/other';
    process.env.FIREBASE_PROJECT_ID = 'nexus-crm-homolog';
    process.env.VITE_FIREBASE_PROJECT_ID = 'nexus-crm-homolog';
    setJsonCredential('nexus-crm-homolog');

    expect(() => ensureAdminApp()).toThrow(/branch autorizada/);
    expect(mocks.getApps).not.toHaveBeenCalled();
    expect(mocks.initializeApp).not.toHaveBeenCalled();
  });

  it('recusa credencial divergente no Preview autorizado sem revelar detalhes', () => {
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'preview';
    process.env.VERCEL_GIT_COMMIT_REF = 'developer';
    process.env.FIREBASE_PROJECT_ID = 'nexus-crm-homolog';
    process.env.VITE_FIREBASE_PROJECT_ID = 'nexus-crm-homolog';
    setJsonCredential('different-project');

    expect(() => ensureAdminApp()).toThrow(/diverge/);
    expect(mocks.initializeApp).not.toHaveBeenCalled();
  });

  it('recusa marcadores Vercel parciais e produção sem marcadores antes do Admin', () => {
    process.env.VERCEL = '1';
    setJsonCredential();
    expect(() => ensureAdminApp()).toThrow(/contraditórios/);
    expect(mocks.getApps).not.toHaveBeenCalled();

    delete process.env.VERCEL;
    process.env.NODE_ENV = 'production';
    expect(() => ensureAdminApp()).toThrow(/indicadores confiáveis/);
    expect(mocks.getApps).not.toHaveBeenCalled();
  });

  it('preserva produção válida e Emulator sintético', () => {
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'production';
    process.env.VERCEL_GIT_COMMIT_REF = 'main';
    process.env.VITE_FIREBASE_PROJECT_ID = 'existing-production-project';
    process.env.FIREBASE_PROJECT_ID = 'existing-production-project';
    setJsonCredential('existing-production-project');
    expect(ensureAdminApp().options.projectId).toBe('existing-production-project');

    mocks.apps = [];
    mocks.initializeApp.mockClear();
    process.env.VERCEL = '';
    delete process.env.VERCEL_ENV;
    delete process.env.VERCEL_GIT_COMMIT_REF;
    process.env.NODE_ENV = 'development';
    process.env.FIREBASE_PROJECT_ID = 'demo-nexus-e2e';
    process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
    setJsonCredential('demo-nexus-e2e');
    expect(ensureAdminApp().options.projectId).toBe('demo-nexus-e2e');
  });

  it('rejeita instância Admin que já esteja ligada a outro projeto', () => {
    mocks.apps = [{ options: { projectId: 'projeto-divergente' } }];

    expect(() => ensureAdminApp()).toThrow(/instância Firebase Admin diverge/);
    expect(mocks.initializeApp).not.toHaveBeenCalled();
  });

  it('não revela conteúdo da credencial em erro de JSON ou certificado inválido', () => {
    const segredoSintetico = 'private-key-sintetica-secreta';
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = `${segredoSintetico}{`;
    let erroJson;
    try { ensureAdminApp(); } catch (value) { erroJson = value; }
    expect(erroJson.message).toBe('Configuração do Firebase Admin SDK inválida.');
    expect(erroJson.message).not.toContain(segredoSintetico);

    setJsonCredential();
    mocks.cert.mockImplementationOnce(() => { throw new Error(segredoSintetico); });
    let erro;
    try { ensureAdminApp(); } catch (value) { erro = value; }
    expect(erro.message).toBe('Configuração do Firebase Admin SDK inválida.');
    expect(erro.message).not.toContain(segredoSintetico);
  });
});
