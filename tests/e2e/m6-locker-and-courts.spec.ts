import path from 'node:path';
import { expect, test } from '@playwright/test';

test('M6 Locker, Skins, Body Types, and Rooftop Sunset + Indoor Gym Courts', async ({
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

  // 1. Open Customize Locker, unlock/equip jersey + hair + accessory + body build
  await page.click('[data-testid="btn-home-locker"]');
  await page.waitForSelector('[data-testid="screen-locker"]');

  // Unlock & equip Harlem Crimson jersey (120 coins)
  await page.click('[data-testid="locker-item-rucker_crimson"]');
  await page.click('[data-testid="locker-tab-hair"]');
  await page.click('[data-testid="locker-item-high_top"]');
  await page.click('[data-testid="locker-tab-accessory"]');
  await page.click('[data-testid="locker-item-headband"]');
  await page.click('[data-testid="locker-tab-bodyType"]');
  await page.click('[data-testid="locker-item-big"]');

  const coinsText = await page.textContent('[data-testid="locker-coins"]');
  expect(coinsText).toContain('210');

  await page.waitForTimeout(350);
  await page.screenshot({ path: path.resolve('test-results', 'm6-locker.png') });

  await page.click('[data-testid="btn-locker-back"]');
  await page.waitForSelector('[data-testid="screen-home"]');

  // 2. Rooftop Sunset Court GLB
  await page.evaluate(() => {
    window.__HARDWOOD_DEBUG__!.startMatch({ mode: '2v2', courtId: 'rooftop_sunset' });
    window.__HARDWOOD_DEBUG__!.setCameraPreset('high_arc', true);
  });
  await page.waitForFunction(() => window.__HARDWOOD_DEBUG__!.isCourtArenaLoaded(), {
    timeout: 15_000,
  });
  await page.waitForTimeout(1400);
  await page.screenshot({ path: path.resolve('test-results', 'm6-court-rooftop.png') });

  // 3. Indoor Gym Court GLB (High Arc + Sideline sightline check)
  await page.evaluate(() => {
    window.__HARDWOOD_DEBUG__!.startMatch({ mode: '2v2', courtId: 'indoor_gym' });
    window.__HARDWOOD_DEBUG__!.setCameraPreset('high_arc', true);
  });
  await page.waitForFunction(() => window.__HARDWOOD_DEBUG__!.isCourtArenaLoaded(), {
    timeout: 15_000,
  });
  await page.waitForTimeout(1400);
  await page.screenshot({ path: path.resolve('test-results', 'm6-court-indoor.png') });

  await page.evaluate(() => {
    window.__HARDWOOD_DEBUG__!.setCameraPreset('sideline_broadcast', true);
  });
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.resolve('test-results', 'm6-court-indoor-sideline.png') });

  expect(consoleErrors, `Console errors: ${consoleErrors.join('; ')}`).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
