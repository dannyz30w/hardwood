import courtsData from '../../src/data/courts.json';
import tuningData from '../../src/data/tuning.json';
import { SeededRng } from '../../src/core/rng';
import { CpuBrain } from '../../src/sim/ai';
import { Simulation } from '../../src/sim/sim';
import type {
  ArchetypeId,
  BodyType,
  CourtGeometryConfig,
  DifficultyId,
  GameMode,
  MatchConfig,
  TeamId,
  TuningConfig,
} from '../../src/sim/types';

const geom = courtsData.courts[0].geometry as CourtGeometryConfig;
const tuning = tuningData as TuningConfig;
const ARCHETYPES: ArchetypeId[] = ['sharpshooter', 'slasher', 'defender', 'playmaker', 'big'];
const BODIES: BodyType[] = ['guard', 'wing', 'big'];
const DIFFICULTIES: DifficultyId[] = ['rookie', 'pro', 'legend'];
const RULESETS = ['street', 'classic', 'sudden_death'] as const;

function buildSlotsForMode(mode: Exclude<GameMode, 'practice'>, seed: number): MatchConfig['slots'] {
  const teamSize = mode === '3v3' ? 3 : mode === '2v2' ? 2 : 1;
  const slots: MatchConfig['slots'] = [];
  let slotId = 0;
  for (let team = 0 as TeamId; team <= 1; team = (team + 1) as TeamId) {
    for (let i = 0; i < teamSize; i += 1) {
      slots.push({
        slotId: slotId++,
        team,
        control: 'cpu',
        bodyType: BODIES[(seed + team + i) % BODIES.length],
        archetype: ARCHETYPES[(seed + team * 2 + i) % ARCHETYPES.length],
      });
    }
  }
  return slots;
}

function runSoak(): void {
  const startMs = performance.now();
  const plan: Array<{ mode: Exclude<GameMode, 'practice'>; count: number }> = [
    { mode: '1v1', count: 334 },
    { mode: '2v2', count: 333 },
    { mode: '3v3', count: 333 },
  ];

  let totalMatches = 0;
  let totalTicks = 0;
  let totalPoints = 0;
  let totalPasses = 0;
  let totalAssists = 0;
  const brain = new CpuBrain();

  for (const group of plan) {
    for (let m = 0; m < group.count; m += 1) {
      const seed = totalMatches + 1;
      const rng = new SeededRng(seed * 7919);
      const diff = DIFFICULTIES[totalMatches % DIFFICULTIES.length];
      const rulesetId = RULESETS[totalMatches % RULESETS.length];
      const maxTicks = rulesetId === 'classic' ? 60_000 : rulesetId === 'street' ? 36_000 : 9_000;
      brain.reset();

      const slots = buildSlotsForMode(group.mode, seed);
      const config: MatchConfig = {
        seed,
        mode: group.mode,
        courtId: 'night_park',
        rulesetId,
        difficulty: diff,
        courtGeometry: geom,
        slots,
      };

      const sim = new Simulation(config, tuning);
      let finished = false;

      for (let t = 0; t < maxTicks; t += 1) {
        const snap = sim.getSnapshot();
        if (snap.phase === 'finished') {
          finished = true;
          break;
        }
        const cmds = slots.map((s) => brain.decideCommand(s.slotId, snap, diff, geom, rng));
        sim.step(cmds);
        const after = sim.getSnapshot();
        for (const ev of after.events) {
          if (ev.type === 'pass_thrown') totalPasses += 1;
        }
        totalTicks += 1;
      }

      const finalSnap = sim.getSnapshot();
      if (!finished && finalSnap.phase !== 'finished') {
        throw new Error(
          `Stuck match: mode=${group.mode} ruleset=${rulesetId} match=#${m + 1} score=${finalSnap.scores.join('-')} clock=${finalSnap.clockSec}`
        );
      }
      if (finalSnap.winnerTeam === null) {
        throw new Error(`Finished match #${totalMatches + 1} had null winnerTeam`);
      }

      for (const p of finalSnap.players) {
        if (!Number.isFinite(p.position.x) || !Number.isFinite(p.position.z)) {
          throw new Error(`Non-finite player position in match #${totalMatches + 1}`);
        }
        totalAssists += p.stats.assists;
      }
      if (!Number.isFinite(finalSnap.ball.position.x) || !Number.isFinite(finalSnap.ball.position.y)) {
        throw new Error(`Non-finite ball position in match #${totalMatches + 1}`);
      }

      totalPoints += finalSnap.scores[0] + finalSnap.scores[1];
      totalMatches += 1;
    }
  }

  if (totalPasses === 0 || totalAssists === 0) {
    throw new Error(`Expected real passing in 2v2/3v3 soak, got passes=${totalPasses} assists=${totalAssists}`);
  }

  const elapsedSec = ((performance.now() - startMs) / 1000).toFixed(2);
  console.log(
    `SOAK PASS: ${totalMatches} matches (1v1/2v2/3v3 across street/classic/sudden_death) | ${totalTicks} ticks | avg ${(totalPoints / totalMatches).toFixed(1)} pts/match | passes=${totalPasses} | assists=${totalAssists} | ${elapsedSec}s`
  );
}

runSoak();
