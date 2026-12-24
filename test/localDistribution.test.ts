import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const image = `simplebiketrainer-local-test:${process.pid}`;
let container = '';
let origin = '';
let built = false;

describe.skipIf(process.env.SBT_TEST_DOCKER !== '1')('local production distribution', () => {
  beforeAll(async () => {
    execFileSync('docker', ['build', '-t', image, '.'], { stdio: 'pipe', timeout: 300_000 });
    built = true;
    container = execFileSync('docker', ['run', '--rm', '-d', '-p', '127.0.0.1::8080', image], { encoding: 'utf8' }).trim();
    const port = execFileSync('docker', ['port', container, '8080/tcp'], { encoding: 'utf8' }).trim().split(':').at(-1);
    if (!port) throw new Error('Docker did not report a published port');
    origin = `http://127.0.0.1:${port}`;
    await vi.waitFor(async () => {
      expect((await fetch(origin)).status).toBe(200);
    }, { timeout: 10_000 });
  }, 360_000);

  afterAll(() => {
    if (container) execFileSync('docker', ['stop', container], { stdio: 'pipe' });
    if (built) execFileSync('docker', ['image', 'rm', image], { stdio: 'pipe' });
  });

  it('serves the built application, its assets, and the service worker', async () => {
    const page = await fetch(origin);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(page.headers.get('cache-control')).toBe('no-cache');
    const html = await page.text();
    const script = html.match(/src="(\.\/assets\/[^"]+\.js)"/)?.[1];
    if (!script) throw new Error('Production page does not reference a built JavaScript asset');
    expect((await fetch(new URL(script, `${origin}/`))).status).toBe(200);

    const worker = await fetch(`${origin}/sw.js`);
    expect(worker.status).toBe(200);
    expect(worker.headers.get('content-type')).toContain('javascript');
    expect(worker.headers.get('cache-control')).toBe('no-cache');
    expect(await worker.text()).toContain('addEventListener');
    const manifest = await fetch(`${origin}/manifest.webmanifest`);
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get('content-type')).toContain('application/manifest+json');
  });

  it('returns 404 for missing assets instead of the app shell', async () => {
    expect((await fetch(`${origin}/assets/missing.js`)).status).toBe(404);
    expect((await fetch(`${origin}/package.json`)).status).toBe(404);
  });

  it('runs the web server without root privileges', () => {
    const userId = execFileSync('docker', ['exec', container, 'id', '-u'], { encoding: 'utf8' }).trim();
    expect(userId).not.toBe('0');
  });
});
