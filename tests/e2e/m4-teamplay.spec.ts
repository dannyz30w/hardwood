import path from 'node:path';
import { expect, test } from '@playwright/test';

test('M4 Team Play: 3v3 setup modal, live 3v3 match, and 2P Co-op pass action', async ({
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

  // 1. Open Play -> Setup -> select 3v3 mode -> capture setup modal screenshot.
  await page.click('[data-testid="btn-home-play"]');
  await page.waitForSelector('[data-testid="screen-setup"]');
  await page.click('[data-testid="mode-3v3"]');
  await page.waitForSelector('[data-team="home"][data-idx="2"]');
  await page.waitForSelector('[data-team="away"][data-idx="2"]');
  await page.screenshot({ path: path.resolve('test-results', 'm4-setup-3v3.png') });

  // 2. Tip off 3v3 match (all 6 players on hardwood).
  await page.click('[data-testid="btn-tipoff"]');
  await page.waitForSelector('[data-testid="scoreboard"]');
  await page.waitForTimeout(1800);

  const playerCount = await page.evaluate(() => window.__HARDWOOD_DEBUG__!.getSnapshot().players.length);
  expect(playerCount).toBe(6);
  await page.screenshot({ path: path.resolve('test-results', 'm4-gameplay-3v3.png') });

  // 3. Test 2P Co-op pass in 2v2: P1 taps G (Action B) to pass to P2 teammate.
  await page.evaluate(() => {
    window.__HARDWOOD_DEBUG__!.startMatch({
      mode: '2v2',
      homeSlots: [
        { control: 'human_kb1', archetype: 'playmaker', bodyType: 'guard' },
        { control: 'human_kb2', archetype: 'sharpshooter', bodyType: 'wing' },
        { control: 'cpu', archetype: 'big', bodyType: 'big' },
      ],
      awaySlots: [
        { control: 'cpu', archetype: 'defender', bodyType: 'wing' },
        { control: 'cpu', archetype: 'big', bodyType: 'big' },
        { control: 'cpu', archetype: 'slasher', bodyType: 'guard' },
      ],
      p0Control: 'human_kb1',
      p1Control: 'cpu',
    });
  });

  // Wait past check_ball into live play, then tap G to throw pass!
  await page.waitForFunction(() => window.__HARDWOOD_DEBUG__?.getSnapshot().phase === 'live', {
    timeout: 10_000,
  });
  await page.evaluate(() => {
    window.__HARDWOOD_DEBUG__!.simulateKey('KeyD', true);
    window.__HARDWOOD_DEBUG__!.simulateKey('KeyG', true);
  });
  await page.waitForTimeout(60);
  await page.evaluate(() => {
    window.__HARDWOOD_DEBUG__!.simulateKey('KeyG', false);
    window.__HARDWOOD_DEBUG__!.simulateKey('KeyD', false);
  });
  await page.waitForTimeout(220);

  await page.screenshot({ path: path.resolve('test-results', 'm4-pass-action.png') });

  const ownerAfterPass = await page.evaluate(
    () => window.__HARDWOOD_DEBUG__!.getSnapshot().ball.ownerSlotId
  );
  // Ball should either be in flight (null) or caught by slot 1 (teammate) or stolen cleanly
  expect(ownerAfterPass === null || ownerAfterPass >= 1).toBe(true);

  expect(consoleErrors, `Console errors: ${consoleErrors.join('; ')}`).toEqual([]);
  expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
