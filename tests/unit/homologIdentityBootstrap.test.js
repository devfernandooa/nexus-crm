import { describe, expect, it, vi } from 'vitest';
import { Buffer } from 'node:buffer';
import {
  assertEmptyInitialInventory,
  assertHmacRotationPreconditions,
  assertPublicSignupFrozen,
  assertRootSetupWindow,
  assertRootAccountReady,
  bootstrapInternals,
  createDryRunReport,
  HOMOLOG_PROJECT_ID,
  parseBootstrapArgs,
  validateBootstrapEnvironment,
  validateAdminEnvironment,
} from '../../scripts/homolog-identity-bootstrap.mjs';

const secret = Buffer.alloc(32, 7).toString('base64url');
const env = {
  FIREBASE_PROJECT_ID: HOMOLOG_PROJECT_ID,
  NEXUS_IDENTITY_HMAC_SECRET: secret,
  NEXUS_IDENTITY_HMAC_KEY_VERSION: '1',
};
const credential = {
  type: 'service_account',
  project_id: HOMOLOG_PROJECT_ID,
  client_email: `bootstrap@${HOMOLOG_PROJECT_ID}.iam.gserviceaccount.com`,
  private_key: '-----BEGIN PRIVATE KEY-----synthetic-----END PRIVATE KEY-----',
};

describe('bootstrap operacional de identidade de homologação', () => {
  describe('troca REST do custom token', () => {
    const apiKey = 'synthetic-web-api-key';
    const token = 'synthetic-custom-token';
    const baseUrl = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';

    it('envia somente ao endpoint configurado e exige ID token; a identidade Ã© verificada pelo Admin Auth', async () => {
      const fetchImpl = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ idToken: 'synthetic-id-token', isNewUser: false }),
      });
      await expect(bootstrapInternals.exchangeCustomToken(apiKey, token, { baseUrl, fetchImpl }))
        .resolves.toEqual({ idToken: 'synthetic-id-token' });
      const [url, options] = fetchImpl.mock.calls[0];
      expect(url).toBe(`${baseUrl}/accounts:signInWithCustomToken?key=${encodeURIComponent(apiKey)}`);
      expect(options.method).toBe('POST');
      expect(options.redirect).toBe('error');
      expect(JSON.parse(options.body)).toEqual({ token, returnSecureToken: true });
      expect(options.signal).toBeInstanceOf(AbortSignal);
    });

    it.each([400, 401, 403, 429, 500, 503])('recusa HTTP %s sem repassar o corpo da resposta', async (status) => {
      const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status, json: async () => ({ error: 'sensitive' }) });
      await expect(bootstrapInternals.exchangeCustomToken(apiKey, token, { baseUrl, fetchImpl }))
        .rejects.toThrow('Sessão temporária de verificação não pôde ser criada.');
    });

    it('falha fechada para JSON inválido ou resposta sem identidade válida', async () => {
      const malformedJson = vi.fn().mockResolvedValue({ ok: true, json: async () => { throw new Error('parse failure'); } });
      await expect(bootstrapInternals.exchangeCustomToken(apiKey, token, { baseUrl, fetchImpl: malformedJson }))
        .rejects.toThrow('Resposta Auth de verificação inválida.');
      const invalidIdentity = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ idToken: '' }) });
      await expect(bootstrapInternals.exchangeCustomToken(apiKey, token, { baseUrl, fetchImpl: invalidIdentity }))
        .rejects.toThrow('Resposta Auth de verificação incompleta.');
    });

    it('propaga a falha de transporte internamente sem criar resposta autenticada', async () => {
      const fetchImpl = vi.fn().mockRejectedValue(new TypeError('synthetic network failure'));
      await expect(bootstrapInternals.exchangeCustomToken(apiKey, token, { baseUrl, fetchImpl }))
        .rejects.toThrow('synthetic network failure');
    });
  });

  it('usa dry-run por padrão e fixa o projeto sem aceitar override', () => {
    expect(parseBootstrapArgs([])).toEqual({ operation: 'dry-run', writes: false });
    expect(() => parseBootstrapArgs(['--project=another-project'])).toThrow(/Argumento desconhecido/);
    expect(() => parseBootstrapArgs(['--force'])).toThrow(/Argumento desconhecido/);
  });

  it('produz relatório dry-run somente com contagens, sem perfis, e-mails ou digest', () => {
    const report = createDryRunReport({
      users: [{ email: 'private@example.test' }], profiles: [{ id: 'private-uid' }],
      companies: [], identityKeys: [], coverages: [], maintenanceLocks: 0,
      digest: 'sensitive-or-correlatable-digest',
    });
    expect(report).toMatchObject({ projectId: HOMOLOG_PROJECT_ID, mode: 'dry-run', counts: { authUsers: 1 } });
    expect(JSON.stringify(report)).not.toMatch(/private|digest/i);
  });

  it('exige confirmação explícita do projeto e da operação mutável', () => {
    expect(() => parseBootstrapArgs(['--initialize-coverage'])).toThrow(/confirme explicitamente/);
    expect(parseBootstrapArgs([
      '--initialize-coverage', '--confirm-project=nexus-crm-homolog',
      '--confirm-operation=initialize-coverage',
    ])).toEqual({ operation: 'initialize-coverage', writes: true });
  });

  it('aceita somente credencial explícita e HMAC válido para homologação', () => {
    expect(validateBootstrapEnvironment(env, credential).keyVersion).toBe(1);
    expect(() => validateBootstrapEnvironment({ ...env, FIREBASE_PROJECT_ID: 'nexus-crm' }, credential)).toThrow(/divergente/);
    expect(() => validateBootstrapEnvironment(env, { ...credential, project_id: 'outro-projeto' })).toThrow(/divergente/);
    expect(() => validateBootstrapEnvironment({ ...env, FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' }, credential)).toThrow(/Emulator/);
    expect(() => validateBootstrapEnvironment({ ...env, FIRESTORE_EMULATOR_HOST: '198.51.100.4:8080' }, credential)).toThrow(/Emulator/);
    expect(() => validateBootstrapEnvironment({ ...env, GOOGLE_APPLICATION_CREDENTIALS: 'external.json' }, credential)).toThrow(/Emulator, ADC/);
    expect(() => validateBootstrapEnvironment({ ...env, FIREBASE_CONFIG: '{"projectId":"demo"}' }, credential)).toThrow(/Configuração Firebase paralela/);
    expect(() => validateBootstrapEnvironment({ ...env, NEXUS_IDENTITY_HMAC_SECRET: undefined }, credential)).toThrow();
  });

  it('exige bloqueios explícitos e valida os campos de login omitidos conforme o schema Auth', () => {
    const controls = { client: { permissions: { disabledUserSignup: true, disabledUserDeletion: true } },
      emailPrivacyConfig: { enableImprovedEmailPrivacy: true } };
    const frozen = { ...controls, signIn: {
      email: { enabled: false }, phoneNumber: { enabled: false }, anonymous: { enabled: false },
      allowDuplicateEmails: false,
    } };
    expect(assertPublicSignupFrozen(frozen, [{ enabled: false }])).toBe(true);
    expect(assertPublicSignupFrozen({ ...frozen, signIn: { ...frozen.signIn, email: { enabled: true } } }, [])).toBe(true);
    expect(assertPublicSignupFrozen({ ...controls, signIn: { email: {}, phoneNumber: {}, anonymous: {} } }, [])).toBe(true);
    expect(() => assertPublicSignupFrozen({ ...controls, signIn: {} }, [])).toThrow(/signIn.email/);
    expect(() => assertPublicSignupFrozen({ ...controls, signIn: { email: null, phoneNumber: {}, anonymous: {} } }, [])).toThrow(/signIn.email/);
    expect(() => assertPublicSignupFrozen({ ...frozen, signIn: { ...frozen.signIn, email: { enabled: true } },
      client: { permissions: { disabledUserSignup: false, disabledUserDeletion: true } } }, [])).toThrow(/Cobertura bloqueada/);
    expect(() => assertPublicSignupFrozen({ ...frozen, client: { permissions: { disabledUserSignup: false, disabledUserDeletion: true } } }, [])).toThrow(/Cobertura bloqueada/);
    expect(() => assertPublicSignupFrozen({ ...frozen, emailPrivacyConfig: { enableImprovedEmailPrivacy: false } }, [])).toThrow(/Cobertura bloqueada/);
    expect(() => assertPublicSignupFrozen({ ...frozen, signIn: { ...frozen.signIn, email: { enabled: null } } }, [])).toThrow(/Configuração Auth inválida/);
    expect(assertPublicSignupFrozen({ ...controls, signIn: { email: { enabled: true } } }, [])).toBe(true);
    expect(() => assertPublicSignupFrozen(frozen, [{ enabled: true }])).toThrow(/Cobertura bloqueada/);
  });

  it('mantém auto-cadastro bloqueado durante janela Root e bloqueia outros provedores', () => {
    const controls = { client: { permissions: { disabledUserSignup: true, disabledUserDeletion: true } },
      emailPrivacyConfig: { enableImprovedEmailPrivacy: true } };
    const setup = { ...controls, signIn: {
      email: { enabled: true }, phoneNumber: { enabled: false }, anonymous: { enabled: false },
      allowDuplicateEmails: false,
    } };
    expect(assertRootSetupWindow(setup, [{ enabled: false }])).toBe(true);
    expect(() => assertRootSetupWindow(setup, [{ enabled: true }])).toThrow(/somente e-mail\/senha/);
    expect(() => assertRootSetupWindow({ ...setup, signIn: { ...setup.signIn, anonymous: { enabled: true } } }, [])).toThrow();
    expect(() => assertRootSetupWindow({ ...setup, client: { permissions: { ...controls.client.permissions, disabledUserSignup: false } } }, [])).toThrow(/auto-cadastro bloqueado/);
    expect(() => assertRootSetupWindow({ ...setup, emailPrivacyConfig: { enableImprovedEmailPrivacy: false } }, [])).toThrow(/auto-cadastro bloqueado/);
    expect(() => assertRootSetupWindow({ ...setup, signIn: { phoneNumber: setup.signIn.phoneNumber, anonymous: setup.signIn.anonymous } }, [])).toThrow(/signIn.email/);
  });

  it('aceita objetos-pai de phone e anonimo omitidos somente com os bloqueios globais ativos', () => {
    const controls = { client: { permissions: { disabledUserSignup: true, disabledUserDeletion: true } },
      emailPrivacyConfig: { enableImprovedEmailPrivacy: true } };
    const observedResponseShape = { ...controls, signIn: {
      email: { enabled: false }, allowDuplicateEmails: false,
    } };
    expect(assertPublicSignupFrozen(observedResponseShape, [])).toBe(true);
    expect(assertRootSetupWindow({ ...observedResponseShape, signIn: {
      ...observedResponseShape.signIn, email: { enabled: true },
    } }, [])).toBe(true);
    expect(() => assertPublicSignupFrozen({ ...observedResponseShape, client: {
      permissions: { disabledUserSignup: false, disabledUserDeletion: true },
    } }, [])).toThrow(/Cobertura bloqueada/);
    expect(() => assertPublicSignupFrozen({ ...observedResponseShape, signIn: {
      ...observedResponseShape.signIn, phoneNumber: null,
    } }, [])).toThrow(/signIn.phoneNumber/);
    expect(() => assertPublicSignupFrozen({ ...observedResponseShape, signIn: {
      ...observedResponseShape.signIn, phoneNumber: [], anonymous: {},
    } }, [])).toThrow(/signIn.phoneNumber/);
    expect(() => assertPublicSignupFrozen({ ...observedResponseShape, signIn: {
      ...observedResponseShape.signIn, phoneNumber: { enabled: false },
      anonymous: { enabled: true },
    } }, [])).toThrow(/Cobertura bloqueada/);
    expect(() => assertRootSetupWindow({ ...controls, signIn: {
      email: { enabled: true }, phoneNumber: { enabled: null }, allowDuplicateEmails: false,
    } }, [])).toThrow(/Configura\u00e7\u00e3o Auth inv\u00e1lida/);
  });

  it('pagina provedores Auth em lotes de no máximo 100 e falha em respostas inconsistentes', async () => {
    const credential = { getAccessToken: vi.fn().mockResolvedValue({ access_token: 'synthetic' }) };
    const app = { options: { credential } };
    const fetchImpl = vi.fn(async (url) => ({ ok: true, json: async () => String(url).includes('defaultSupportedIdpConfigs')
      ? {}
      : { client: { permissions: { disabledUserSignup: true, disabledUserDeletion: true } },
        emailPrivacyConfig: { enableImprovedEmailPrivacy: true }, signIn: {
          email: { enabled: false }, phoneNumber: { enabled: false }, anonymous: { enabled: false }, allowDuplicateEmails: false,
        } } }));
    const calls = [];
    const auth = { listProviderConfigs: vi.fn(async ({ type, maxResults, pageToken }) => {
      calls.push({ type, maxResults, pageToken });
      return pageToken
        ? { providerConfigs: [{ enabled: false }] }
        : { providerConfigs: [{ enabled: false }], pageToken: `${type}-next` };
    }) };
    await bootstrapInternals.getAuthProjectConfiguration(auth, app, { fetchImpl });
    expect(calls).toHaveLength(4);
    expect(calls.every((call) => call.maxResults === 100)).toBe(true);
    expect(calls.map((call) => call.pageToken)).toEqual([undefined, 'oidc-next', undefined, 'saml-next']);

    auth.listProviderConfigs.mockResolvedValue({ providerConfigs: [], pageToken: 'repeat' });
    await expect(bootstrapInternals.getAuthProjectConfiguration(auth, app, { fetchImpl }))
      .rejects.toThrow(/repetida/);
    auth.listProviderConfigs.mockResolvedValue({ providerConfigs: null });
    await expect(bootstrapInternals.getAuthProjectConfiguration(auth, app, { fetchImpl }))
      .rejects.toThrow(/inconsistente/);
    auth.listProviderConfigs.mockResolvedValue({ providerConfigs: [] });
    fetchImpl.mockImplementation(async (url) => ({ ok: true, json: async () => String(url).includes('defaultSupportedIdpConfigs')
      ? { defaultSupportedIdpConfigs: null }
      : { client: { permissions: { disabledUserSignup: true, disabledUserDeletion: true } },
        emailPrivacyConfig: { enableImprovedEmailPrivacy: true }, signIn: {} } }));
    await expect(bootstrapInternals.getAuthProjectConfiguration(auth, app, { fetchImpl }))
      .rejects.toThrow(/inconsistente/);
  });

  it('só aceita Root da operação com Auth habilitado e e-mail verificado', () => {
    const user = { uid: 'root-uid', email: 'root@example.test', disabled: false, emailVerified: true };
    expect(assertRootAccountReady(user, { uid: user.uid, email: user.email })).toBe(true);
    expect(() => assertRootAccountReady({ ...user, emailVerified: false }, { uid: user.uid, email: user.email })).toThrow(/verificada/);
    expect(() => assertRootAccountReady({ ...user, disabled: true }, { uid: user.uid, email: user.email })).toThrow(/habilitada/);
    expect(() => assertRootAccountReady(user, { uid: 'other-uid', email: user.email })).toThrow(/corresponder/);
  });

  it('recusa qualquer inventário inicial não vazio, incompleto ou com lock', () => {
    const empty = {
      authUsers: 0, profiles: 0, companies: 0, identityKeys: 0, coverageDocs: 0,
      maintenanceLocks: 0, complete: true,
    };
    expect(assertEmptyInitialInventory(empty)).toBeUndefined();
    for (const field of ['authUsers', 'profiles', 'companies', 'identityKeys', 'coverageDocs', 'maintenanceLocks']) {
      expect(() => assertEmptyInitialInventory({ ...empty, [field]: 1 })).toThrow(/registros/);
    }
    expect(() => assertEmptyInitialInventory({ ...empty, complete: false })).toThrow(/não foi concluído/);
  });
});

describe('precondicoes isoladas da regularizacao HMAC H.4.2', () => {
  it('separa a validacao Admin de leitura da validacao HMAC exigida pelo bootstrap', () => {
    const withoutHmac = { FIREBASE_PROJECT_ID: HOMOLOG_PROJECT_ID };
    expect(validateAdminEnvironment(withoutHmac, credential)).toBe(credential);
    expect(() => validateBootstrapEnvironment(withoutHmac, credential)).toThrow(/HMAC de identidade/);
    expect(parseBootstrapArgs(['--verify-hmac-rotation'])).toEqual({ operation: 'verify-hmac-rotation', writes: false });
    expect(() => parseBootstrapArgs(['--verify-hmac-rotation', '--start-root',
      '--confirm-project=nexus-crm-homolog', '--confirm-operation=start-root'])).toThrow();
  });

  it('exige signup bloqueado, inventario completo/vazio, escritores e consumidores suspensos e escopo Vercel exato', () => {
    const projectConfig = { client: { permissions: { disabledUserSignup: true } } };
    const inventorySnapshot = { users: [], profiles: [], companies: [], identityKeys: [], coverages: [], maintenanceLocks: 0, complete: true };
    const operationalState = { adminWritersQuiesced: true, oldKeyConsumersQuiesced: true };
    const vercelScope = {
      project: 'devfernandooa/nexus-crm', environment: 'Preview', gitBranch: 'developer',
      variables: [
        { name: 'NEXUS_IDENTITY_HMAC_SECRET', type: 'Secret', target: ['preview'], gitBranch: 'developer' },
        { name: 'NEXUS_IDENTITY_HMAC_KEY_VERSION', type: 'Config', target: ['preview'], gitBranch: 'developer' },
      ],
    };
    const preconditions = { projectConfig, inventorySnapshot, operationalState, vercelScope };
    expect(assertHmacRotationPreconditions(preconditions)).toBe(true);
    expect(() => assertHmacRotationPreconditions({ ...preconditions,
      projectConfig: { client: { permissions: { disabledUserSignup: false } } } })).toThrow(/disabledUserSignup/);
    expect(() => assertHmacRotationPreconditions({ ...preconditions,
      inventorySnapshot: { ...inventorySnapshot, complete: false } })).toThrow(/inventario/);
    expect(() => assertHmacRotationPreconditions({ ...preconditions,
      inventorySnapshot: { ...inventorySnapshot, identityKeys: [{ id: 'synthetic' }] } })).toThrow(/inventario/);
    expect(() => assertHmacRotationPreconditions({ ...preconditions,
      operationalState: { ...operationalState, adminWritersQuiesced: false } })).toThrow(/escritores Admin/);
    expect(() => assertHmacRotationPreconditions({ ...preconditions,
      operationalState: { ...operationalState, oldKeyConsumersQuiesced: false } })).toThrow(/consumidores da chave anterior/);
    expect(() => assertHmacRotationPreconditions({ ...preconditions,
      vercelScope: { ...vercelScope, project: 'devfernandooa/other' } })).toThrow(/Vercel/);
    expect(() => assertHmacRotationPreconditions({ ...preconditions,
      vercelScope: { ...vercelScope, gitBranch: 'main' } })).toThrow(/Vercel/);
    expect(() => assertHmacRotationPreconditions({ ...preconditions,
      vercelScope: { ...vercelScope, variables: vercelScope.variables.slice(0, 1) } })).toThrow(/Vercel/);
    expect(() => assertHmacRotationPreconditions({ ...preconditions,
      vercelScope: { ...vercelScope, variables: [
        { ...vercelScope.variables[0], target: ['preview', 'production'] }, vercelScope.variables[1],
      ] } })).toThrow(/Vercel/);
    expect(() => assertHmacRotationPreconditions({ ...preconditions,
      vercelScope: { ...vercelScope, variables: [...vercelScope.variables, vercelScope.variables[0]] } })).toThrow(/Vercel/);
  });
});
