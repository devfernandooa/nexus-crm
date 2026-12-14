import { PassThrough, Writable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  assertLocalEmulatorArtifacts,
  attachRedactedOutput,
  redactLogLine,
  parseConcurrencyRuns,
  parseHarnessOptions,
  removeOwnedSandbox,
  selectEnvironment,
  stopOwnedChild,
  validateSyntheticAdminCredential,
} from '../../scripts/e2e/harness-utils.mjs';

describe('infraestrutura da harness E2E', () => {
  it('valida a quantidade de repetições concorrentes e mantém dez como padrão', () => {
    expect(parseConcurrencyRuns(undefined)).toBe(10);
    expect(parseConcurrencyRuns('0')).toBe(0);
    expect(parseConcurrencyRuns('3')).toBe(3);
    expect(() => parseConcurrencyRuns('-1')).toThrow(/inteiro entre 0 e 10/);
    expect(() => parseConcurrencyRuns('11')).toThrow(/inteiro entre 0 e 10/);
    expect(() => parseConcurrencyRuns('1.5')).toThrow(/inteiro entre 0 e 10/);
  });

  it('restringe opções focadas da harness e não combina modos incompatíveis', () => {
    expect(parseHarnessOptions(['--skip-concurrency', '--playwright-failed-scenario'])).toMatchObject({
      skipConcurrency: true, bootstrapOnly: false, playwrightFailedScenario: true,
    });
    expect(() => parseHarnessOptions(['--bootstrap-only', '--playwright-failed-scenario']))
      .toThrow(/modo focado/);
    expect(() => parseHarnessOptions(['--skip-concurrency', '--unknown']))
      .toThrow(/Argumento de harness desconhecido/);
  });

  it('aguarda o encerramento gracioso do processo filho sem forçar a árvore', async () => {
    const child = new EventEmitter();
    Object.assign(child, { pid: 4242, exitCode: null, signalCode: null, closed: false });
    child.kill = vi.fn((signal) => {
      expect(signal).toBe('SIGTERM');
      child.closed = true;
      child.emit('close', 0, null);
      return true;
    });
    const terminateTree = vi.fn();

    await expect(stopOwnedChild(child, { platform: 'win32', terminateTree })).resolves.toBe(true);

    expect(child.kill).toHaveBeenCalledOnce();
    expect(terminateTree).not.toHaveBeenCalled();
  });

  it('só usa encerramento forçado da árvore após timeout do filho próprio', async () => {
    const child = new EventEmitter();
    Object.assign(child, { pid: 5151, exitCode: null, signalCode: null, closed: false });
    child.kill = vi.fn();
    const terminateTree = vi.fn((pid, force) => {
      expect(pid).toBe(5151);
      expect(force).toBe(true);
      child.closed = true;
      child.emit('close', null, 'SIGTERM');
    });

    await expect(stopOwnedChild(child, {
      platform: 'win32',
      gracefulTimeoutMs: 5,
      forceTimeoutMs: 5,
      terminateGracefully: vi.fn(),
      terminateTree,
    })).resolves.toBe(true);

    expect(terminateTree).toHaveBeenCalledOnce();
    expect(child.kill).not.toHaveBeenCalled();
  });

  it('exige Firestore Emulator e Auth Emulator instalados localmente sem permitir download', async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'nexus-emulator-artifacts-'));
    const firestoreJarPath = path.join(tempRoot, 'cloud-firestore-emulator.jar');
    const authEmulatorEntryPath = path.join(tempRoot, 'firebase-tools', 'auth', 'server.js');
    try {
      await mkdir(path.dirname(authEmulatorEntryPath), { recursive: true });
      await writeFile(firestoreJarPath, 'synthetic emulator artifact');
      await writeFile(authEmulatorEntryPath, 'synthetic local Auth emulator code');
      expect(() => assertLocalEmulatorArtifacts({ firestoreJarPath, authEmulatorEntryPath })).not.toThrow();
      await rm(authEmulatorEntryPath);
      expect(() => assertLocalEmulatorArtifacts({ firestoreJarPath, authEmulatorEntryPath }))
        .toThrow(/Auth Emulator indisponível localmente/);
    } finally {
      await rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    }
  });

  it('redige link OOB, bearer e valores sensíveis sem ocultar o erro útil', () => {
    const line = [
      'To verify, follow http://127.0.0.1:9099/emulator/action?mode=verifyEmail&oobCode=secret-code',
      'Authorization: Bearer id-token-value',
      'HTTP 403 permission-denied',
    ].join(' | ');
    const redacted = redactLogLine(line);

    expect(redacted).not.toContain('secret-code');
    expect(redacted).not.toContain('id-token-value');
    expect(redacted).toContain('[link OOB Auth Emulator omitido]');
    expect(redacted).toContain('HTTP 403 permission-denied');
  });

  it('redige credenciais JSON e valores de query sem expor o nome do campo', () => {
    const redacted = redactLogLine('{"private_key":"pem-value","refresh_token":"refresh-value"} oobCode=query-value authorization=query-auth');
    expect(redacted).not.toContain('pem-value');
    expect(redacted).not.toContain('refresh-value');
    expect(redacted).not.toContain('query-value');
    expect(redacted).not.toContain('query-auth');
  });

  it('constrói ambientes por lista permitida e aceita somente credencial sintética local', () => {
    const env = selectEnvironment({ PATH: 'node-path', FIREBASE_PRIVATE_KEY: 'secret', VERCEL_TOKEN: 'secret' }, ['PATH']);
    expect(env).toEqual({ PATH: 'node-path' });

    const credential = JSON.stringify({
      type: 'service_account',
      project_id: 'demo-nexus-e2e',
      client_email: 'e2e-emulator@demo-nexus-e2e.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----synthetic',
      token_uri: 'http://127.0.0.1:43567/token',
    });
    expect(validateSyntheticAdminCredential(credential, 'demo-nexus-e2e')).toBe(true);
    expect(validateSyntheticAdminCredential(credential, 'nexus-production')).toBe(false);
    expect(validateSyntheticAdminCredential(credential.replace('127.0.0.1', 'oauth.example.test'), 'demo-nexus-e2e')).toBe(false);
    expect(validateSyntheticAdminCredential(credential.replace('http://', 'https://'), 'demo-nexus-e2e')).toBe(false);
  });

  it('aplica redação mesmo quando valores chegam divididos entre chunks', async () => {
    const input = new PassThrough();
    let output = '';
    const destination = new Writable({ write(chunk, _encoding, callback) { output += chunk.toString(); callback(); } });
    attachRedactedOutput('probe', input, destination);

    input.write('Authorization: Bearer divided-');
    input.end('token-value\nHTTP 500 useful-error\n');
    await new Promise((resolve) => input.once('end', resolve));

    expect(output).not.toContain('divided-token-value');
    expect(output).toContain('Authorization: [redigido]');
    expect(output).toContain('HTTP 500 useful-error');
  });

  it('remove somente a cópia temporária marcada para esta execução', async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'nexus-crm-e2e-test-'));
    const sandboxRoot = path.join(tempRoot, 'nexus-crm-e2e-owned');
    const markerPath = `${sandboxRoot}.owner.json`;
    const runId = 'e2e-cleanup-unit-run';
    try {
      await mkdir(sandboxRoot);
      await writeFile(path.join(sandboxRoot, 'synthetic.txt'), 'synthetic');
      await writeFile(markerPath, JSON.stringify({ projectId: 'demo-nexus-e2e', runId, sandboxRoot }));

      const rejected = await removeOwnedSandbox({
        sandboxRoot,
        markerPath,
        runId: 'other-run',
        projectId: 'demo-nexus-e2e',
        tempRoot,
      });
      expect(rejected.removed).toBe(false);
      expect(await readFile(path.join(sandboxRoot, 'synthetic.txt'), 'utf8')).toBe('synthetic');

      const removed = await removeOwnedSandbox({
        sandboxRoot,
        markerPath,
        runId,
        projectId: 'demo-nexus-e2e',
        tempRoot,
      });
      expect(removed).toEqual({ removed: true });
    } finally {
      await rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    }
  });

  it('remove junction do sandbox sem atravessar o destino', async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'nexus-crm-e2e-junction-'));
    const sandboxRoot = path.join(tempRoot, 'nexus-crm-e2e-owned');
    const target = path.join(tempRoot, 'outside-target');
    const link = path.join(sandboxRoot, 'project', 'node_modules');
    const markerPath = `${sandboxRoot}.owner.json`;
    const runId = 'e2e-junction-cleanup-run';
    try {
      await mkdir(path.dirname(link), { recursive: true });
      await mkdir(target);
      await writeFile(path.join(target, 'preserve.txt'), 'outside sandbox');
      await symlink(target, link, 'junction');
      await writeFile(markerPath, JSON.stringify({ projectId: 'demo-nexus-e2e', runId, sandboxRoot }));

      await expect(removeOwnedSandbox({ sandboxRoot, markerPath, runId, projectId: 'demo-nexus-e2e', tempRoot }))
        .resolves.toEqual({ removed: true });
      await expect(readFile(path.join(target, 'preserve.txt'), 'utf8')).resolves.toBe('outside sandbox');
    } finally {
      await rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    }
  });
});
