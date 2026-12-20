/// <reference types="vitest/config" />
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Writes dist/sw.js from pwa/sw.template.js with the list of every built and public file, so
 * the installed app opens offline. The version is a hash of those names, index.html and the
 * template, so each deploy that changes anything gets a fresh cache.
 */
function serviceWorker(): Plugin {
  return {
    name: 'sbt-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const publicFiles = readdirSync('public');
      const files = ['./', ...Object.keys(bundle).filter((name) => name !== 'index.html'), ...publicFiles].sort();
      const index = bundle['index.html'];
      const indexSource = index && index.type === 'asset' ? String(index.source) : '';
      const template = readFileSync('pwa/sw.template.js', 'utf8');
      const version = createHash('sha256').update(files.join('\n')).update(indexSource).update(template).digest('hex').slice(0, 12);
      const source = template
        .replace('__VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

/** Short commit hash of the build: GITHUB_SHA on CI, else the local checkout, else "dev". */
function commitHash(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'dev';
  }
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

export default defineConfig({
  // Build info shown in Profile → Developer (src/app/buildInfo.ts).
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT__: JSON.stringify(commitHash()),
    __APP_BUILD_DATE__: JSON.stringify(new Date().toISOString()),
  },
  // Relative base so the build works on GitHub Pages under /<repo>/.
  base: './',
  plugins: [react(), serviceWorker()],
  // MapLibre's worker is an ES module.
  worker: { format: 'es' },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
});
