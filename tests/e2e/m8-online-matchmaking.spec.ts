import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

function trackErrors(page: Page, label: string, bucket: string[]): void {
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const txt = m.text();
      // Public Nostr community relays may rate-limit (503) rapid multi-tab CI room joins;
      // fail on all application/localhost errors while tolerating external wss:// relay noise.
      if (txt.startsWith("WebSocket connection to 'wss://") && txt.includes('failed:')) {
        return;
      }
      bucket.push(`[${label} console] ${txt}`);
    }
  });
  page.on('pageerror', (e) => {
    bucket.push(`[${label} pageerror] ${String(e)}`);
  });
}

test.describe('M8 Online Matchmaking & Live P2P Sync', () => {
  test('Quick Matchmaking Queue pairs two real browser tabs and syncs Guest inputs & Host snapshots', async ({
    context,
  }) => {
    const errors: string[] = [];
    const pageA = await context.newPage();
    const pageB = await context.newPage();
    trackErrors(pageA, 'PlayerA', errors);
    trackErrors(pageB, 'PlayerB', errors);

    await pageA.goto('/');
    await pageB.goto('/');
    await pageA.waitForFunction(() => Boolean(window.__HARDWOOD_DEBUG__?.ready), { timeout: 20_000 });
    await pageB.waitForFunction(() => Boolean(window.__HARDWOOD_DEBUG__?.ready), { timeout: 20_000 });

    // Player A navigates to Online Matchmaking and queues
    await pageA.getByTestId('btn-home-online').click();
    await expect(pageA.getByTestId('screen-online')).toBeVisible();
    await pageA.getByTestId('input-player-name').fill('ACE_ONE');
    await pageA.getByTestId('btn-find-match').click();
    await expect(pageA.getByTestId('queue-status')).toBeVisible();
    await pageA.waitForTimeout(250);
    await pageA.screenshot({ path: path.resolve('test-results', 'm8-matchmaking-queue.png') });

    // Player B navigates to Online Matchmaking and queues
    await pageB.getByTestId('btn-home-online').click();
    await expect(pageB.getByTestId('screen-online')).toBeVisible();
    await pageB.getByTestId('input-player-name').fill('KING_TWO');
    await pageB.getByTestId('btn-find-match').click();

    // Both tabs pair cleanly and enter live gameplay HUD
    await expect(pageA.getByTestId('scoreboard')).toBeVisible({ timeout: 15_000 });
    await expect(pageB.getByTestId('scoreboard')).toBeVisible({ timeout: 15_000 });
    await expect(pageA.getByTestId('online-hud-pill')).toBeVisible();
    await expect(pageB.getByTestId('online-hud-pill')).toBeVisible();

    // Verify Host / Guest assignment
    const stateA = await pageA.evaluate(() => window.__HARDWOOD_DEBUG__!.getOnlineState());
    const stateB = await pageB.evaluate(() => window.__HARDWOOD_DEBUG__!.getOnlineState());
    expect([stateA.role, stateB.role].sort()).toEqual(['guest', 'host']);
    expect(stateA.roomId).toBeTruthy();
    expect(stateA.roomId).toEqual(stateB.roomId);

    const hostPage = stateA.role === 'host' ? pageA : pageB;
    const guestPage = stateA.role === 'guest' ? pageA : pageB;

    // Wait past initial check_ball phase into live play on both Host and Guest
    await hostPage.waitForFunction(() => window.__HARDWOOD_DEBUG__?.getSnapshot().phase === 'live', {
      timeout: 10_000,
    });
    await guestPage.waitForFunction(() => window.__HARDWOOD_DEBUG__?.getSnapshot().phase === 'live', {
      timeout: 10_000,
    });

    const initialHostSnap = await hostPage.evaluate(() => window.__HARDWOOD_DEBUG__!.getSnapshot());
    const p1Before = initialHostSnap.players[1].position;

    // Bring Guest window to front so its input loop runs at 60 Hz, and hold movement until Host syncs > 0.15m
    await guestPage.bringToFront();
    await guestPage.evaluate(() => {
      const dbg = window.__HARDWOOD_DEBUG__!;
      dbg.simulateKey('KeyD', true);
      dbg.simulateKey('KeyW', true);
      dbg.simulateKey('ShiftLeft', true);
    });

    await expect
      .poll(
        async () => {
          const snap = await hostPage.evaluate(() => window.__HARDWOOD_DEBUG__!.getSnapshot());
          const pos = snap.players[1].position;
          return Math.hypot(pos.x - p1Before.x, pos.z - p1Before.z);
        },
        { timeout: 6_000 }
      )
      .toBeGreaterThan(0.15);

    await guestPage.evaluate(() => {
      const dbg = window.__HARDWOOD_DEBUG__!;
      dbg.simulateKey('KeyF', true);
      dbg.simulateKey('KeyD', false);
      dbg.simulateKey('KeyW', false);
      dbg.simulateKey('ShiftLeft', false);
    });
    await guestPage.waitForTimeout(220);
    await guestPage.evaluate(() => window.__HARDWOOD_DEBUG__!.simulateKey('KeyF', false));

    await expect
      .poll(
        async () => {
          const snap = await guestPage.evaluate(() => window.__HARDWOOD_DEBUG__!.getSnapshot());
          const pos = snap.players[1].position;
          return Math.hypot(pos.x - p1Before.x, pos.z - p1Before.z);
        },
        { timeout: 6_000 }
      )
      .toBeGreaterThan(0.15);

    await hostPage.bringToFront();
    await hostPage.waitForTimeout(80);
    await hostPage.screenshot({ path: path.resolve('test-results', 'm8-online-host.png') });
    await guestPage.bringToFront();
    await guestPage.waitForTimeout(80);
    await guestPage.screenshot({ path: path.resolve('test-results', 'm8-online-guest.png') });

    await pageA.close();
    await pageB.close();
    expect(errors, `Runtime errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('Private Room Code pairs host and guest, and opponent leave grants forfeit win', async ({ context }) => {
    const errors: string[] = [];
    const pageA = await context.newPage();
    const pageB = await context.newPage();
    trackErrors(pageA, 'RoomHost', errors);
    trackErrors(pageB, 'RoomGuest', errors);

    await pageA.goto('/');
    await pageB.goto('/');
    await pageA.waitForFunction(() => Boolean(window.__HARDWOOD_DEBUG__?.ready), { timeout: 20_000 });
    await pageB.waitForFunction(() => Boolean(window.__HARDWOOD_DEBUG__?.ready), { timeout: 20_000 });

    await pageA.getByTestId('btn-home-online').click();
    await expect(pageA.getByTestId('screen-online')).toBeVisible();
    await pageA.getByTestId('input-player-name').fill('HOST_PRO');
    await pageA.getByTestId('btn-create-room').click();
    const roomCodeEl = pageA.getByTestId('room-code-display');
    await expect(roomCodeEl).toBeVisible();
    const roomCode = (await roomCodeEl.textContent())?.trim() ?? '';
    expect(roomCode).toMatch(/^HW-[A-Z0-9]+$/);

    await pageB.getByTestId('btn-home-online').click();
    await expect(pageB.getByTestId('screen-online')).toBeVisible();
    await pageB.getByTestId('input-player-name').fill('GUEST_PRO');
    await pageB.getByTestId('input-room-code').fill(roomCode);
    await pageB.getByTestId('btn-join-room').click();

    await expect(pageA.getByTestId('scoreboard')).toBeVisible({ timeout: 15_000 });
    await expect(pageB.getByTestId('scoreboard')).toBeVisible({ timeout: 15_000 });
    await pageA.waitForTimeout(400);

    // Guest exits via Pause -> Exit to Home
    await pageB.keyboard.press('Escape');
    await expect(pageB.getByTestId('screen-pause')).toBeVisible();
    await pageB.locator('[data-testid="screen-pause"] [data-action="quit"]').click();
    await expect(pageB.getByTestId('screen-home')).toBeVisible();

    // Host receives OPPONENT DISCONNECTED forfeit win on Results screen
    await expect(pageA.getByTestId('screen-results')).toBeVisible({ timeout: 10_000 });
    await expect(pageA.getByTestId('screen-results')).toContainText('OPPONENT DISCONNECTED');

    await pageA.close();
    await pageB.close();
    expect(errors, `Runtime errors: ${errors.join(' | ')}`).toEqual([]);
  });
});
