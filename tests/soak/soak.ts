import courtsData from '../../src/data/courts.json';
import tuningData from '../../src/data/tuning.json';
import { SeededRng } from '../../src/core/rng';
import { Simulation } from '../../src/sim/sim';
import type {
  CourtGeometryConfig,
  GameMode,
  MatchSlotConfig,
  PlayerCommand,
  TuningConfig,
} from '../../src/sim/types';

const geom = courtsData.courts[0].geometry as CourtGeometryConfig;
const tuning = tuningData as TuningConfig;

function buildSlots(mode: GameMode): MatchSlotConfig[] {
  const perTeam = mode === '1v1' ? 1 : mode === '2v2' ? 2 : 3;
  const slots: MatchSlotConfig[] = [];
  for (let i = 0; i < perTeam * 2; i += 1) {
    slots.push({
      slotId: i,
      team: i < perTeam ? 0 : 1,
      control: 'cpu',
      bodyType: i % 3 === 0 ? 'guard' : i % 3 === 1 ? 'wing' : 'big',
      archetype: 'playmaker',
    });
  }
  return slots;
}

function runSoak(): void {
  const startMs = performance.now();
  const plan: Array<{ mode: GameMode; count: number }> = [
    { mode: '1v1', count: 334 },
    { mode: '2v2', count: 333 },
    { mode: '3v3', count: 333 },
  ];

  let totalMatches = 0;
  let totalTicks = 0;
  const ticksPerMatch = 300; // 5 simulated seconds per M0 match
  let checksum = 0;

  for (const group of plan) {
    for (let m = 0; m < group.count; m += 1) {
      const seed = totalMatches + 1;
      const rng = new SeededRng(seed * 7919);
      const slots = buildSlots(group.mode);
      const sim = new Simulation(
        {
          seed,
          mode: group.mode,
          courtId: 'night_park',
          rulesetId: 'street',
          courtGeometry: geom,
          slots,
        },
        tuning
      );

      for (let t = 0; t < ticksPerMatch; t += 1) {
        const commands: PlayerCommand[] = slots.map((s) => ({
          slotId: s.slotId,
          moveX: rng.range(-1, 1),
          moveZ: rng.range(-1, 1),
          sprint: rng.chance(0.4),
          actionAHeld: false,
          actionAPressed: false,
          actionAReleased: false,
          actionBHeld: false,
          actionBPressed: false,
          actionBReleased: false,
          actionCPressed: false,
          abilityPressed: false,
        }));
        sim.step(commands);
        totalTicks += 1;
      }

      const snap = sim.getSnapshot();
      const coords = [
        snap.ball.position.x,
        snap.ball.position.y,
        snap.ball.position.z,
        ...snap.players.flatMap((p) => [p.position.x, p.position.y, p.position.z]),
      ];

      for (const v of coords) {
        if (!Number.isFinite(v)) {
          throw new Error(`Non-finite simulation value in ${group.mode} match #${m + 1}`);
        }
      }
      if (snap.ball.position.y < tuning.ballRadius - 0.05 || snap.ball.position.y > 20) {
        throw new Error(`Out-of-bounds ball height ${snap.ball.position.y} in ${group.mode} match #${m + 1}`);
      }

      checksum = (checksum + Math.round((snap.ball.position.x + snap.ball.position.z) * 1000)) | 0;
      totalMatches += 1;
    }
  }

  const elapsedMs = performance.now() - startMs;
  console.log(
    `SOAK PASS: matches=${totalMatches} (1v1/2v2/3v3), ticks=${totalTicks}, elapsed=${elapsedMs.toFixed(1)}ms, checksum=${checksum}`
  );
}

runSoak();
