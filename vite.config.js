import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv } from 'vite';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import {
  findUnsafePublicEnvNames,
  resolveFirebaseDeploymentContext,
  validateFirebaseClientEnvironment,
} from './src/utils/firebaseEnvironment.js';


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'));

function gerarVersionJsonPlugin() {
  return {
    name: 'gerar-version-json',
    apply: 'build',
    buildStart() {
      const publicDir = path.resolve(__dirname, 'public');
      const versionPath = path.join(publicDir, 'version.json');
      fs.mkdirSync(publicDir, { recursive: true });

      let existente = {};
      if (fs.existsSync(versionPath)) {
        try {
          existente = JSON.parse(fs.readFileSync(versionPath, 'utf-8'));
        } catch {
          existente = {};
        }
      }

      const payload = {
        version: pkg.version,
        data: existente.data || new Date().toISOString(),
        obrigatoria: existente.obrigatoria ?? false,
        destaques: Array.isArray(existente.destaques) ? existente.destaques : [],
      };

      fs.writeFileSync(versionPath, JSON.stringify(payload, null, 2) + '\n');
    },
  };
}

const loadedEnv = {
  ...loadEnv('development', __dirname, ''),
  ...loadEnv('production', __dirname, ''),
  ...process.env,
};
const unsafePublicNames = findUnsafePublicEnvNames(loadedEnv);
if (unsafePublicNames.length) {
  throw new Error(`Variáveis VITE_* com nomes de segredo não podem ser expostas: ${unsafePublicNames.join(', ')}.`);
}

const isBuild = process.argv.some((arg) => arg === 'build');
const firebaseDeploymentContext = isBuild ? resolveFirebaseDeploymentContext(loadedEnv) : null;
if (isBuild) validateFirebaseClientEnvironment(loadedEnv, firebaseDeploymentContext);

export default defineConfig({
  plugins: [react(), tailwindcss(), gerarVersionJsonPlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    'globalThis.__NEXUS_FIREBASE_DEPLOYMENT__': JSON.stringify(firebaseDeploymentContext),
  },
  server: {
    port: 3000,
    open: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
