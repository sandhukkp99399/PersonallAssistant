import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { setupFiles: ['tests/env.ts'], include: ['tests/**/*.test.ts'], testTimeout: 15_000, hookTimeout: 30_000, maxWorkers: 4 },
});
