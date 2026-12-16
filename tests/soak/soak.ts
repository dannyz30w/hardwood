import courtsData from '../../src/data/courts.json';
import tuningData from '../../src/data/tuning.json';
import { SeededRng } from '../../src/core/rng';
import { CpuBrain } from '../../src/sim/ai';
import { Simulation } from '../../src/sim/sim';
import type {
  ArchetypeId,
  CourtGeometryConfig,
  DifficultyId,
  MatchConfig,
  TuningConfig,
} from '../../src/sim/types';

const geom = courtsData.courts[0].geometry as CourtGeometryConfig;
const tuning = tuningData as TuningConfig;
const ARCHETYPES: ArchetypeId[] = ['sharpshooter', 'slasher', 'defender', 'playmaker', 'big'];
const DIFFICULTIES: DifficultyId[] = ['rookie', 'pro', 'legend'];

function runSoak(): void {
  const startMs = performance.now();
  const plan: Array<{ rulesetId: string; count: number; maxTicks: number }> = [
    { rulesetId: 'street', count: 400, maxTicks: 36_000 },       // Headroom for close 15-14 games
    { rulesetId: 'classic', count: 300, maxTicks: 60_000 },      // 2x3m + dead-ball pauses + OT headroom
    { rulesetId: 'sudden_death', count: 300, maxTicks: 8_000 },  // First basket wins
  ];

  let totalMatches = 0;
  let totalTicks = 0;
  let totalPoints = 0;
  const brain = new CpuBrain();

  for (const group of plan) {
    for (let m = 0; m < group.count; m += 1) {
      const seed = totalMatches + 1;
      const rng = new SeededRng(seed * 7919);
      const diff = DIFFICULTIES[totalMatches % DIFFICULTIES.length];
      brain.reset();

      const config: MatchConfig = {
        seed,
        mode: '1v1',
        courtId: 'night_park',
        rulesetId: group.rulesetId,
        difficulty: diff,
        courtGeometry: geom,
        slots: [
          {
            slotId: 0,
            team: 0,
            control: 'cpu',
            bodyType: 'guard',
            archetype: ARCHETYPES[m % ARCHETYPES.length],
          },
          {
            slotId: 1,
            team: 1,
            control: 'cpu',
            bodyType: 'wing',
            archetype: ARCHETYPES[(m + 2) % ARCHETYPES.length],
          },
        ],
      };

      const sim = new Simulation(config, tuning);
      let finished = false;

      for (let t = 0; t < group.maxTicks; t += 1) {
        const snap = sim.getSnapshot();
        if (snap.phase === 'finished') {
          finished = true;
          break;
        }
        const cmd0 = brain.decideCommand(0, snap, diff, geom, rng);
        const cmd1 = brain.decideCommand(1, snap, diff, geom, rng);
        sim.step([cmd0, cmd1]);
        totalTicks += 1;
      }

      const finalSnap = sim.getSnapshot();
      if (!finished && finalSnap.phase !== 'finished') {
        throw new Error(
          `Stuck match: ruleset=${group.rulesetId} match=#${m + 1} score=${finalSnap.scores.join('-')} clock=${finalSnap.clockSec}`
        );
      }
      if (finalSnap.winnerTeam === null) {
        throw new Error(`Finished match #${totalMatches + 1} had null winnerTeam`);
      }

      for (const p of finalSnap.players) {
        if (!Number.isFinite(p.position.x) || !Number.isFinite(p.position.z)) {
          throw new Error(`Non-finite player position in match #${totalMatches + 1}`);
        }
      }
      if (!Number.isFinite(finalSnap.ball.position.x) || !Number.isFinite(finalSnap.ball.position.y)) {
        throw new Error(`Non-finite ball position in match #${totalMatches + 1}`);
      }

      totalPoints += finalSnap.scores[0] + finalSnap.scores[1];
      totalMatches += 1;
    }
  }

  const elapsedMs = performance.now() - startMs;
  console.log(
    `SOAK PASS: matches=${totalMatches} (400 street, 300 classic, 300 sudden_death), ticks=${totalTicks}, totalPoints=${totalPoints}, elapsed=${elapsedMs.toFixed(1)}ms`
  );
}

runSoak();
