import path from 'node:path';
import { expect, test } from '@playwright/test';

test('M7 Ladder, Boss Tiers, Key Rebinding, Quality Tiers, and Tutorial Prompts', async ({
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

  // 1. Verify all 4 primary Home buttons + Shot Lab & Controls links
  await expect(page.getByTestId('btn-home-play')).toBeVisible();
  await expect(page.getByTestId('btn-home-locker')).toBeVisible();
  await expect(page.getByTestId('btn-home-ladder')).toBeVisible();
  await expect(page.getByTestId('btn-home-settings')).toBeVisible();

  // 2. Open 10-Tier Ladder, check Bosses on Tiers 5 & 10
  await page.click('[data-testid="btn-home-ladder"]');
  await page.waitForSelector('[data-testid="screen-ladder"]');
  await expect(page.getByTestId('ladder-tier-5')).toContainText('BOSS');
  await expect(page.getByTestId('ladder-tier-10')).toContainText('BOSS');
  await page.screenshot({ path: path.resolve('test-results', 'm7-ladder.png') });

  // 3. Challenge Tier 1, check Tutorial Prompt Strip visible during live play, win & unlock Tier 2
  await page.click('[data-testid="btn-challenge-1"]');
  await page.waitForSelector('[data-testid="scoreboard"]');
  await expect(page.getByTestId('tutorial-prompt')).toBeVisible();
  await page.waitForTimeout(450);

  await page.evaluate(() => window.__HARDWOOD_DEBUG__!.forceGameOver(0));
  await expect(page.getByTestId('screen-results')).toContainText('NEW LADDER TIER UNLOCKED');
  await page.click('[data-action="home"]');

  // Re-open Ladder and confirm Tier 2 Challenge is unlocked
  await page.click('[data-testid="btn-home-ladder"]');
  await expect(page.getByTestId('btn-challenge-2')).toBeEnabled();
  await page.click('[data-action="back"]');

  // 4. Settings -> Graphics Quality Tier + UI Scale
  await page.click('[data-testid="btn-home-settings"]');
  await page.waitForSelector('[data-testid="screen-settings"]');
  await page.selectOption('[data-testid="select-quality"]', 'medium');
  await page.click('[data-action="close"]');

  // 5. Controls & Rebinding -> Rebind P1 Shoot key -> capture -> Reset Defaults
  await page.click('[data-testid="btn-home-howto"]');
  await page.waitForSelector('[data-testid="screen-howto"]');
  await page.click('[data-testid="rebind-p1-actionA"]');
  await expect(page.getByTestId('rebind-p1-actionA')).toContainText('PRESS KEY');
  await page.keyboard.press('KeyJ');
  await expect(page.getByTestId('rebind-p1-actionA')).toHaveText('J');
  await page.screenshot({ path: path.resolve('test-results', 'm7-settings-rebind.png') });

  await page.click('[data-testid="btn-reset-bindings"]');
  await expect(page.getByTestId('rebind-p1-actionA')).toHaveText('F');

  expect(consoleErrors, `Console errors: ${consoleErrors.join('; ')}`).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
