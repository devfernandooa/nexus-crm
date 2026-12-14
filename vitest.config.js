import process from 'node:process';
import { defineConfig } from 'vitest/config';
import path from 'node:path';

const integrationTestFiles = process.env.FIRESTORE_EMULATOR_HOST
  ? ['tests/integration/**/*.test.js']
  : [];

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.js', 'tests/rules/**/*.test.js', ...integrationTestFiles],
  },
});
