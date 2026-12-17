import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

test('M3 Hero pipeline: painted quad-topology rigged hero closeup & 6-character showcase', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.__HARDWOOD_DEBUG__?.ready), { timeout: 20_000 });

  const hasHeroAsset = await page.evaluate(() => window.__HARDWOOD_DEBUG__!.isHeroModelLoaded());
  expect(hasHeroAsset).toBe(true);

  // 1. Start Shot Lab and inspect hero close-up in low_cinematic camera.
  await page.evaluate(() => {
    window.__HARDWOOD_DEBUG__!.startMatch({ mode: 'practice', courtId: 'night_park' });
    window.__HARDWOOD_DEBUG__!.setCameraPreset('low_cinematic', true);
  });
  await page.waitForTimeout(500);

  // Walk slightly closer to camera & shoot so we capture front/3-4 hero look clearly.
  await page.evaluate(() => {
    window.__HARDWOOD_DEBUG__!.simulateKey('KeyA', true);
    window.__HARDWOOD_DEBUG__!.simulateKey('KeyW', true);
  });
  await page.waitForTimeout(420);
  await page.evaluate(() => {
    window.__HARDWOOD_DEBUG__!.simulateKey('KeyA', false);
    window.__HARDWOOD_DEBUG__!.simulateKey('KeyW', false);
  });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.resolve('test-results', 'm3-hero-closeup.png') });

  // 2. Spawn 6 simultaneous animated Hero characters (3v3 formation) and check frame rate.
  await page.evaluate(() => {
    window.__HARDWOOD_DEBUG__!.startSixHeroShowcase();
    window.__HARDWOOD_DEBUG__!.setCameraPreset('high_arc', true);
  });

  const mStart = await page.evaluate(() => window.__HARDWOOD_DEBUG__!.getMetrics());
  await page.waitForTimeout(2500);
  const mEnd = await page.evaluate(() => window.__HARDWOOD_DEBUG__!.getMetrics());

  const deltaFrames = mEnd.framesRendered - mStart.framesRendered;
  expect(deltaFrames).toBeGreaterThanOrEqual(45);

  fs.mkdirSync(path.resolve('test-results'), { recursive: true });
  fs.writeFileSync(
    path.resolve('test-results', 'perf-m3-six-heroes.json'),
    JSON.stringify({ deltaFrames, ...mEnd }, null, 2)
  );
  await page.screenshot({ path: path.resolve('test-results', 'm3-six-heroes.png') });

  expect(consoleErrors, `Console errors: ${consoleErrors.join('; ')}`).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
