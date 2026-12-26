import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
await build({ entryPoints: ['src/server.ts'], outfile: 'dist/server.js', bundle: true, platform: 'node', format: 'esm', target: 'node22', sourcemap: true, external: Object.keys(pkg.dependencies) });
