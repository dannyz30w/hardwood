import path from 'node:path';
import { expect, test } from '@playwright/test';

test('M1+M2 full game flow: Home -> Setup -> 2P Versus gameplay & shot meter -> Pause -> Shot Lab -> Results', async ({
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

  // 1. Home screen
  await expect(page.getByTestId('screen-home')).toBeVisible();
  await page.screenshot({ path: path.resolve('test-results', 'm2-home.png') });

  // 2. Match Setup -> Versus (2P Local)
  await page.getByTestId('btn-home-play').click();
  await expect(page.getByTestId('screen-setup')).toBeVisible();
  await page.getByTestId('preset-versus').click();
  await page.screenshot({ path: path.resolve('test-results', 'm2-setup.png') });

  // 3. Tip off -> wait past check_ball
  await page.getByTestId('btn-tipoff').click();
  await expect(page.getByTestId('scoreboard')).toBeVisible();
  await page.waitForTimeout(900);

  // 4. Simultaneous P1 drive + crossover + P2 defense, then hold KeyF to show foot shot meter!
  await page.evaluate(() => {
    const dbg = window.__HARDWOOD_DEBUG__!;
    dbg.simulateKey('KeyW', true);
    dbg.simulateKey('ShiftLeft', true);
    dbg.simulateKey('ArrowUp', true);
    dbg.simulateKey('ArrowLeft', true);
  });
  await page.waitForTimeout(450);

  await page.evaluate(() => {
    const dbg = window.__HARDWOOD_DEBUG__!;
    dbg.simulateKey('KeyH', true); // Crossover
    dbg.simulateKey('KeyW', false);
    dbg.simulateKey('ShiftLeft', false);
    dbg.simulateKey('ArrowUp', false);
    dbg.simulateKey('ArrowLeft', false);
  });
  await page.waitForTimeout(180);
  await page.evaluate(() => window.__HARDWOOD_DEBUG__!.simulateKey('KeyH', false));
  await page.screenshot({ path: path.resolve('test-results', 'm1-gameplay-action.png') });

  // Hold KeyF to raise the curved foot shot meter!
  await page.evaluate(() => window.__HARDWOOD_DEBUG__!.simulateKey('KeyF', true));
  await page.waitForTimeout(320);
  const gatherState = await page.evaluate(() => window.__HARDWOOD_DEBUG__!.getSnapshot().players[0].actionState);
  expect(gatherState).toBe('shoot_gather');
  await page.screenshot({ path: path.resolve('test-results', 'm1-gameplay-shotmeter.png') });

  // Release shot
  await page.evaluate(() => window.__HARDWOOD_DEBUG__!.simulateKey('KeyF', false));
  await page.waitForTimeout(400);

  // 5. Pause overlay -> Resume
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('screen-pause')).toBeVisible();
  await page.getByTestId('btn-resume').click();
  await expect(page.getByTestId('screen-pause')).toBeHidden();

  // 6. Test Results & Rematch
  await page.evaluate(() => window.__HARDWOOD_DEBUG__!.forceGameOver(0));
  await expect(page.getByTestId('screen-results')).toBeVisible();
  await page.screenshot({ path: path.resolve('test-results', 'm2-results.png') });
  await page.getByTestId('btn-rematch').click();
  await expect(page.getByTestId('score-0')).toHaveText('0');

  // 7. Practice (Shot Lab) live readout
  await page.evaluate(() => window.__HARDWOOD_DEBUG__!.startMatch({ mode: 'practice', courtId: 'indoor_gym' }));
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__HARDWOOD_DEBUG__!.simulateKey('KeyF', true));
  await page.waitForTimeout(380);
  await page.evaluate(() => window.__HARDWOOD_DEBUG__!.simulateKey('KeyF', false));
  await page.waitForTimeout(250);
  await expect(page.getByTestId('shot-lab-panel')).toBeVisible();
  await expect(page.getByTestId('lab-grade')).not.toHaveText('--');
  await page.screenshot({ path: path.resolve('test-results', 'm2-shotlab.png') });

  expect(consoleErrors, `Console errors: ${consoleErrors.join('; ')}`).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
