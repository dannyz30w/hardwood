import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

test('M5 Visual Pass: Night Park arena GLB, Verlet net, crowd, and all 3 camera angles', async ({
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

  const arenaLoaded = await page.evaluate(() => window.__HARDWOOD_DEBUG__!.isCourtArenaLoaded());
  expect(arenaLoaded).toBe(true);

  await page.evaluate(() => {
    window.__HARDWOOD_DEBUG__!.startSixHeroShowcase();
  });

  // 1. High Arc overview showing full court, chain-link fence, bleachers, crowd, floodlights, skyline
  await page.evaluate(() => window.__HARDWOOD_DEBUG__!.setCameraPreset('high_arc', true));
  await page.waitForTimeout(1400);
  const mStart = await page.evaluate(() => window.__HARDWOOD_DEBUG__!.getMetrics());
  await page.waitForTimeout(1200);
  const mEnd = await page.evaluate(() => window.__HARDWOOD_DEBUG__!.getMetrics());
  const deltaFrames = mEnd.framesRendered - mStart.framesRendered;
  expect(deltaFrames).toBeGreaterThanOrEqual(30);

  fs.mkdirSync(path.resolve('test-results'), { recursive: true });
  fs.writeFileSync(
    path.resolve('test-results', 'perf-m5-nightpark.json'),
    JSON.stringify({ deltaFrames, ...mEnd }, null, 2)
  );
  await page.screenshot({ path: path.resolve('test-results', 'm5-nightpark-high.png') });

  // 2. Sideline Broadcast angle highlighting court depth, bleachers, fans, stanchion & city glow
  await page.evaluate(() => window.__HARDWOOD_DEBUG__!.setCameraPreset('sideline_broadcast', true));
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.resolve('test-results', 'm5-nightpark-sideline.png') });

  // 3. Low Cinematic angle highlighting hoop, Verlet net, skyline silhouettes & lit apartment windows
  await page.evaluate(() => window.__HARDWOOD_DEBUG__!.setCameraPreset('low_cinematic', true));
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.resolve('test-results', 'm5-nightpark-cinematic.png') });

  expect(consoleErrors, `Console errors: ${consoleErrors.join('; ')}`).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
