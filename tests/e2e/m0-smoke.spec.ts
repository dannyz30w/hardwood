import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

test('M0 blank court renders cleanly across all 3 camera presets with zero console errors', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });

  await page.goto('/');

  await page.waitForFunction(() => Boolean(window.__HARDWOOD_DEBUG__?.ready), {
    timeout: 20_000,
  });

  const canvasBox = await page.locator('canvas').boundingBox();
  expect(canvasBox).not.toBeNull();
  expect(canvasBox!.width).toBeGreaterThanOrEqual(800);
  expect(canvasBox!.height).toBeGreaterThanOrEqual(400);

  // Let simulation & rendering run for ~2.5s to verify 60 Hz sim ticks and active frames.
  await page.waitForTimeout(2500);

  const metrics = await page.evaluate(() => window.__HARDWOOD_DEBUG__!.getMetrics());
  expect(metrics.framesRendered).toBeGreaterThanOrEqual(30);
  expect(metrics.simTick).toBeGreaterThanOrEqual(60);

  fs.mkdirSync(path.resolve('test-results'), { recursive: true });
  fs.writeFileSync(path.resolve('test-results', 'perf-m0.json'), JSON.stringify(metrics, null, 2));

  const presets: Array<{ id: 'high_arc' | 'sideline_broadcast' | 'low_cinematic'; file: string }> = [
    { id: 'high_arc', file: 'm0-cam-high-arc.png' },
    { id: 'sideline_broadcast', file: 'm0-cam-sideline.png' },
    { id: 'low_cinematic', file: 'm0-cam-cinematic.png' },
  ];

  for (const preset of presets) {
    await page.evaluate((id) => {
      window.__HARDWOOD_DEBUG__!.setCameraPreset(id, true);
    }, preset.id);
    await page.waitForTimeout(350);

    const shotPath = path.resolve('test-results', preset.file);
    const buffer = await page.screenshot({ path: shotPath });
    expect(buffer.byteLength).toBeGreaterThan(15_000);
  }

  expect(consoleErrors, `Console errors: ${consoleErrors.join('; ')}`).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
