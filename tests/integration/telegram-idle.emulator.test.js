import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import process from 'node:process';
import { deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { assertLocalEmulatorEnvironment, initializeGuardedAdminApp } from '../../scripts/_localEmulatorGuard.mjs';

const PROJECT_ID = 'demo-nexus-e2e';
const E2E_CREDENTIAL_MODE = Boolean(process.env.NEXUS_E2E_RUN_ID);
const TEST_WRITE_FLAG = '--confirm-emulator-integration-writes';
const PREFIX = `telegram-idle-${Date.now()}-`;
const EMPRESA_A = `${PREFIX}a`;
const EMPRESA_B = `${PREFIX}b`;
const CHAT_ID = 'synthetic-chat-314159';
const SECRET = 'synthetic-telegram-idle-secret';
const originalEnv = Object.fromEntries([
  'FIREBASE_PROJECT_ID', 'GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT',
  'TELEGRAM_IDLE_SECRET', 'TELEGRAM_EMPRESA_ID', 'DEFAULT_EMPRESA_ID', 'TELEGRAM_BOT_TOKEN',
].map((name) => [name, process.env[name]]));

let app;
let db;
let activeFetch;

function request() {
  return {
    method: 'POST',
    headers: { 'x-idle-secret': SECRET },
    body: { empresaId: EMPRESA_B },
  };
}

async function invoke() {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  const { default: handler } = await import('../../api/telegram-idle.js');
  await handler(request(), res);
  return res;
}

async function cleanup() {
  if (!db) return;
  for (const collectionName of ['sessoes_telegram', 'negocios', 'solicitacoes_compra', 'produtos']) {
    const docs = [];
    for (const empresaId of [EMPRESA_A, EMPRESA_B]) {
      const snapshot = await db.collection(collectionName).where('empresaId', '==', empresaId).get();
      docs.push(...snapshot.docs);
    }
    for (let index = 0; index < docs.length; index += 450) {
      const batch = db.batch();
      docs.slice(index, index + 450).forEach((doc) => batch.delete(doc.ref));
      await batch.commit();
    }
  }
}

function idleSession(empresaId, { valid = false } = {}) {
  return {
    empresaId,
    chatId: CHAT_ID,
    aguardandoResposta: true,
    ultimaInteracaoMs: Date.now() - 120_000,
    ultimoUpdateId: 314159,
    ...(valid ? {
      contatoId: `synthetic-contact-${empresaId}`,
      nomeContato: 'Contato Sintético',
      itensRascunho: [{ produto: 'Produto Sintético', quantidade: 1, preco: 12 }],
    } : { itensRascunho: [] }),
  };
}

beforeAll(async () => {
  assertLocalEmulatorEnvironment({
    projectId: PROJECT_ID,
    allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
  });
  process.env.FIREBASE_PROJECT_ID = PROJECT_ID;
  app = initializeGuardedAdminApp({
    projectId: PROJECT_ID,
    name: `telegram-idle-test-${Date.now()}`,
    confirmationFlag: TEST_WRITE_FLAG,
    args: [...process.argv, TEST_WRITE_FLAG],
    allowSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
    useSyntheticE2ECredential: E2E_CREDENTIAL_MODE,
  });
  process.env.GCLOUD_PROJECT = PROJECT_ID;
  process.env.GOOGLE_CLOUD_PROJECT = PROJECT_ID;
  db = getFirestore(app);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    try {
      if (app) await deleteApp(app);
    } finally {
      for (const [name, value] of Object.entries(originalEnv)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      if (activeFetch) vi.unstubAllGlobals();
    }
  }
});

beforeEach(async () => {
  await cleanup();
  process.env.TELEGRAM_IDLE_SECRET = SECRET;
  process.env.TELEGRAM_EMPRESA_ID = EMPRESA_A;
  process.env.DEFAULT_EMPRESA_ID = EMPRESA_B;
  process.env.TELEGRAM_BOT_TOKEN = 'synthetic-bot-token-never-sent';
  activeFetch = vi.fn().mockResolvedValue({ ok: true, text: async () => '' });
  vi.stubGlobal('fetch', activeFetch);
});

describe('api/telegram-idle com Firestore Emulator', () => {
  it('isola o tenant configurado, suporta chamadas concorrentes e torna a repetição inócua', async () => {
    await Promise.all([
      db.collection('sessoes_telegram').doc(`${EMPRESA_A}_${CHAT_ID}`).set(idleSession(EMPRESA_A, { valid: true })),
      db.collection('sessoes_telegram').doc(`${EMPRESA_B}_${CHAT_ID}`).set(idleSession(EMPRESA_B, { valid: true })),
    ]);

    const parallel = await Promise.all([invoke(), invoke()]);
    expect(parallel.every((response) => response.statusCode === 200)).toBe(true);
    expect(parallel.reduce((total, response) => total + response.body.sessoesEncerradas, 0)).toBe(1);

    const repeated = await invoke();
    expect(repeated.statusCode).toBe(200);
    expect(repeated.body.sessoesEncerradas).toBe(0);

    const [sessionA, sessionB, dealsA, dealsB, requestsA, requestsB] = await Promise.all([
      db.collection('sessoes_telegram').doc(`${EMPRESA_A}_${CHAT_ID}`).get(),
      db.collection('sessoes_telegram').doc(`${EMPRESA_B}_${CHAT_ID}`).get(),
      db.collection('negocios').where('empresaId', '==', EMPRESA_A).get(),
      db.collection('negocios').where('empresaId', '==', EMPRESA_B).get(),
      db.collection('solicitacoes_compra').where('empresaId', '==', EMPRESA_A).get(),
      db.collection('solicitacoes_compra').where('empresaId', '==', EMPRESA_B).get(),
    ]);

    expect(sessionA.data().aguardandoResposta).toBe(false);
    expect(sessionB.data().aguardandoResposta).toBe(true);
    expect(dealsA.size).toBe(1);
    expect(requestsA.size).toBe(1);
    expect(dealsB.size).toBe(0);
    expect(requestsB.size).toBe(0);
    expect(activeFetch).toHaveBeenCalledTimes(1);
    expect(activeFetch.mock.calls[0][0]).toContain('api.telegram.org/bot');
    expect(activeFetch.mock.calls[0][0]).toContain('synthetic-bot-token-never-sent');
  });
});
