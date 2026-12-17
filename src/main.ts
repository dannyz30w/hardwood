import './styles.css';
import courtsData from './data/courts.json';
import tuningData from './data/tuning.json';
import { PlayerProfileStore } from './core/profile';
import { AudioEngine } from './audio/AudioEngine';
import { FixedStepLoop, type LoopMetrics } from './core/loop';
import { SeededRng } from './core/rng';
import { SettingsStore, type CameraPresetId } from './core/settings';
import { InputManager } from './input/InputManager';
import { BallPhysicsWorld } from './physics/BallPhysicsWorld';
import type { CameraPresetConfig } from './render/CameraDirector';
import type { CourtPalette } from './render/createCourtTextures';
import { HardwoodRenderer, type RendererBackendName } from './render/HardwoodRenderer';
import { CpuBrain } from './sim/ai';
import { Simulation } from './sim/sim';
import {
  createNeutralCommand,
  type CourtGeometryConfig,
  type MatchConfig,
  type MatchSnapshot,
  type TeamId,
  type TuningConfig,
} from './sim/types';
import { MatchHud } from './ui/MatchHud';
import {
  MenuSystem,
  type LadderTierConfig,
  type MatchSetupState,
  type ScreenId,
} from './ui/MenuSystem';
import { TuningPanel } from './ui/TuningPanel';

declare global {
  interface Window {
    __HARDWOOD_DEBUG__?: {
      ready: boolean;
      backend: RendererBackendName;
      isHeroModelLoaded: () => boolean;
      isCourtArenaLoaded: () => boolean;
      getScreen: () => ScreenId;
      startMatch: (setupOverride?: Partial<MatchSetupState>) => void;
      startSixHeroShowcase: () => void;
      setCameraPreset: (preset: CameraPresetId, immediate?: boolean) => void;
      getCameraPreset: () => CameraPresetId;
      getMetrics: () => LoopMetrics & { simTick: number; backend: RendererBackendName };
      getSnapshot: () => MatchSnapshot;
      simulateKey: (code: string, down: boolean) => void;
      forceGameOver: (winnerTeam?: TeamId) => void;
      resetBall: () => void;
    };
  }
}

async function bootstrap(): Promise<void> {
  const viewport = document.getElementById('viewport');
  if (!viewport) {
    throw new Error('Missing #viewport element');
  }

  const settingsStore = new SettingsStore();
  const profileStore = new PlayerProfileStore();
  const tuning = structuredClone(tuningData) as TuningConfig;
  const defaultCourt =
    courtsData.courts.find((c) => c.id === courtsData.defaultCourtId) ?? courtsData.courts[0];
  const courtGeometry = defaultCourt.geometry as CourtGeometryConfig;
  const cameraPresets = courtsData.cameraPresets as Record<CameraPresetId, CameraPresetConfig>;
  const initialCamera = settingsStore.get().cameraPreset;

  const physics = await BallPhysicsWorld.create(courtGeometry, tuning);
  const cpuBrain = new CpuBrain();
  const aiRng = new SeededRng(9001);

  const buildIdleConfig = (): MatchConfig => ({
    seed: 42,
    mode: '1v1',
    courtId: defaultCourt.id,
    rulesetId: 'street',
    demoMode: true,
    courtGeometry,
    slots: [],
  });

  const buildMatchConfigFromSetup = (setup: MatchSetupState): MatchConfig => {
    const teamSize = setup.mode === '3v3' ? 3 : setup.mode === '2v2' ? 2 : 1;
    const slots = [];
    let nextSlotId = 0;

    for (let i = 0; i < teamSize; i += 1) {
      const s = setup.homeSlots?.[i];
      slots.push({
        slotId: nextSlotId++,
        team: 0 as TeamId,
        control: i === 0 ? setup.p0Control : (s?.control ?? 'cpu'),
        bodyType: i === 0 ? setup.p0BodyType : (s?.bodyType ?? 'wing'),
        archetype: i === 0 ? setup.p0Archetype : (s?.archetype ?? 'sharpshooter'),
      });
    }

    if (setup.mode !== 'practice') {
      for (let i = 0; i < teamSize; i += 1) {
        const s = setup.awaySlots?.[i];
        slots.push({
          slotId: nextSlotId++,
          team: 1 as TeamId,
          control: i === 0 ? setup.p1Control : (s?.control ?? 'cpu'),
          bodyType: i === 0 ? setup.p1BodyType : (s?.bodyType ?? 'wing'),
          archetype: i === 0 ? setup.p1Archetype : (s?.archetype ?? 'slasher'),
        });
      }
    }

    return {
      seed: 100 + Math.floor(Math.random() * 100_000),
      mode: setup.mode,
      courtId: setup.courtId,
      rulesetId: setup.rulesetId,
      shotClockSec: setup.shotClockSec,
      difficulty: setup.difficulty,
      courtGeometry,
      slots,
    };
  };

  let activeConfig: MatchConfig = buildIdleConfig();
  let sim = new Simulation(activeConfig, tuning, physics);

  const renderer = await HardwoodRenderer.create({
    container: viewport,
    courtGeometry,
    palette: defaultCourt.palette as CourtPalette,
    tuning,
    cameraPresets,
    initialCameraPreset: initialCamera,
  });
  renderer.setPlayerLoadout(profileStore.get().loadout);

  const audio = new AudioEngine();
  const applySettings = () => {
    const s = settingsStore.get();
    audio.setVolumes(s.masterVolume, s.sfxVolume, s.musicVolume);
    renderer.setAccessibility(s.reducedMotion, s.colorblindMeter);
    renderer.setQualityTier(s.quality);
    document.documentElement.style.fontSize = `${Math.round(s.uiScale * 16)}px`;
  };
  applySettings();

  const unlockAudioOnce = () => {
    audio.unlock();
    window.removeEventListener('pointerdown', unlockAudioOnce);
    window.removeEventListener('keydown', unlockAudioOnce);
  };
  window.addEventListener('pointerdown', unlockAudioOnce);
  window.addEventListener('keydown', unlockAudioOnce);

  let hud: MatchHud;
  let menu: MenuSystem;
  let tuningPanel: TuningPanel;
  let prevSnapshot = sim.getSnapshot();
  let currSnapshot = sim.getSnapshot();
  let activeSetup: MatchSetupState | null = null;
  let activeLadderTier: LadderTierConfig | null = null;
  let paused = false;

  const setCameraPreset = (preset: CameraPresetId, immediate = false) => {
    renderer.setCameraPreset(preset, immediate);
    settingsStore.update({ cameraPreset: preset });
    hud.setActiveCamera(preset);
    tuningPanel.setCameraValue(preset);
  };

  const startMatch = (setup: MatchSetupState, ladderTier: LadderTierConfig | null = null) => {
    activeSetup = { ...setup };
    activeLadderTier = ladderTier;
    paused = false;
    cpuBrain.reset();
    renderer.clearPlayers();
    renderer.setLockerMode(false);

    const courtDef = courtsData.courts.find((c) => c.id === setup.courtId) ?? defaultCourt;
    renderer.setCourtPalette(courtDef.palette as CourtPalette, courtDef.id);
    renderer.setFollowPlayers(true);

    activeConfig = buildMatchConfigFromSetup(setup);
    sim = new Simulation(activeConfig, tuning, physics);
    prevSnapshot = sim.getSnapshot();
    currSnapshot = sim.getSnapshot();

    menu.setScreen('playing');
    hud.setVisible(true);
  };

  const returnHome = () => {
    paused = false;
    renderer.clearPlayers();
    renderer.setLockerMode(false);
    renderer.setFollowPlayers(false);
    renderer.setCameraPreset(settingsStore.get().cameraPreset, true);
    activeConfig = buildIdleConfig();
    sim = new Simulation(activeConfig, tuning, physics);
    prevSnapshot = sim.getSnapshot();
    currSnapshot = sim.getSnapshot();
    hud.setVisible(false);
    menu.setScreen('home');
  };

  const openLockerShowcase = () => {
    paused = false;
    renderer.clearPlayers();
    const prof = profileStore.get();
    const nightPark = courtsData.courts.find((c) => c.id === 'night_park') ?? defaultCourt;
    renderer.setCourtPalette(nightPark.palette as CourtPalette, 'night_park');
    renderer.setPlayerLoadout(prof.loadout);
    renderer.setFollowPlayers(true);
    renderer.setLockerMode(true);
    activeConfig = {
      seed: 99,
      mode: 'practice',
      courtId: 'night_park',
      rulesetId: 'street',
      courtGeometry,
      slots: [
        {
          slotId: 0,
          team: 0,
          control: 'cpu',
          bodyType: prof.loadout.bodyType,
          archetype: 'playmaker',
        },
      ],
    };
    sim = new Simulation(activeConfig, tuning, physics);
    prevSnapshot = sim.getSnapshot();
    currSnapshot = sim.getSnapshot();
    paused = true; // Keep showcase character posed cleanly on hardwood during Locker browsing
    hud.setVisible(false);
  };

  menu = new MenuSystem(document.body, settingsStore, profileStore, {
    onStartMatch: (setup) => startMatch(setup, null),
    onStartLadderMatch: (tier) => {
      const base = menu.getSetup();
      const ladderSetup: MatchSetupState = {
        ...base,
        mode: tier.mode,
        courtId: tier.courtId,
        rulesetId: tier.rulesetId,
        difficulty: tier.difficulty,
        p0Control: 'human_kb1',
        p0BodyType: profileStore.get().loadout.bodyType,
        p1Control: 'cpu',
        p1BodyType: tier.bodyType,
        p1Archetype: tier.archetype,
      };
      startMatch(ladderSetup, tier);
    },
    onResume: () => {
      paused = false;
      menu.setScreen('playing');
      hud.setVisible(true);
    },
    onRestart: () => {
      if (activeSetup) startMatch(activeSetup, activeLadderTier);
    },
    onReturnHome: returnHome,
    onOpenLocker: openLockerShowcase,
    onCloseLocker: returnHome,
    onLoadoutChanged: (loadout) => {
      renderer.setPlayerLoadout(loadout);
      if (menu.getScreen() === 'locker') {
        openLockerShowcase();
      }
    },
    onSettingsChanged: () => {
      applySettings();
      setCameraPreset(settingsStore.get().cameraPreset, false);
    },
    onUiClick: () => {
      audio.unlock();
      audio.playUiClick();
    },
  });

  hud = new MatchHud(document.body, renderer.getBackend(), {
    onSelectCamera: (preset) => setCameraPreset(preset, false),
    onPauseClick: () => {
      if (menu.getScreen() === 'playing') {
        paused = true;
        hud.setVisible(false);
        menu.setScreen('paused');
      }
    },
  });
  hud.setActiveCamera(initialCamera);
  hud.setVisible(false);

  const getPadIndexForControl = (control: string): number | null => {
    if (control === 'human_pad') return 0;
    if (control.startsWith('human_pad_')) {
      const idx = Number(control.slice('human_pad_'.length));
      return Number.isFinite(idx) ? idx : 0;
    }
    return null;
  };

  const input = new InputManager(
    settingsStore,
    (preset) => setCameraPreset(preset, false),
    (code) => {
      const scr = menu.getScreen();
      if (code === 'Escape') {
        if (scr === 'playing') {
          paused = true;
          hud.setVisible(false);
          menu.setScreen('paused');
        } else if (scr === 'paused') {
          paused = false;
          menu.setScreen('playing');
          hud.setVisible(true);
        }
      } else if ((code === 'Enter' || code === 'Space') && scr === 'home') {
        menu.triggerQuickPlay();
      }
    },
    (padIndex) => {
      if (menu.getScreen() !== 'playing' || paused || activeConfig.demoMode) return;
      const openSlot =
        activeConfig.slots.find((s) => s.control === 'cpu' && s.team === 0) ??
        activeConfig.slots.find((s) => s.control === 'cpu');
      if (!openSlot) return;
      const controlId = `human_pad_${Math.min(3, Math.max(0, padIndex))}` as typeof openSlot.control;
      openSlot.control = controlId;
      sim.setSlotControl(openSlot.slotId, controlId);
      input.triggerRumble(padIndex, 140, 0.55, 0.35);
    }
  );

  const handleMatchFinished = (finalSnap: MatchSnapshot) => {
    const won = finalSnap.winnerTeam === 0;
    const p0Pts = finalSnap.players.find((p) => p.slotId === 0)?.stats.points ?? 0;
    const prevTier = profileStore.get().ladderTierUnlocked;
    const totalCoins = profileStore.awardMatchCoins(
      won,
      p0Pts,
      activeLadderTier?.tier,
      activeLadderTier?.bountyCoins ?? 0
    );
    const ladderUnlocked = profileStore.get().ladderTierUnlocked > prevTier;
    hud.setVisible(false);
    menu.setScreen('results', finalSnap, totalCoins, ladderUnlocked);
  };

  let hudAccumMs = 0;

  const loop = new FixedStepLoop({
    onFixedStep: () => {
      if (paused) return;
      prevSnapshot = currSnapshot;

      const assignedPads = new Set<number>();
      for (const s of activeConfig.slots) {
        const padIdx = getPadIndexForControl(s.control);
        if (padIdx !== null) assignedPads.add(padIdx);
      }
      input.pollGamepads(assignedPads);

      const commands = activeConfig.slots.map((slot) => {
        if (slot.control === 'human_kb1') {
          return input.sampleKeyboardCommand(slot.slotId, 'p1');
        }
        if (slot.control === 'human_kb2') {
          return input.sampleKeyboardCommand(slot.slotId, 'p2');
        }
        const padIdx = getPadIndexForControl(slot.control);
        if (padIdx !== null) {
          return input.sampleGamepadCommand(slot.slotId, padIdx);
        }
        if (slot.control === 'cpu') {
          return cpuBrain.decideCommand(
            slot.slotId,
            currSnapshot,
            activeConfig.difficulty ?? 'pro',
            courtGeometry,
            aiRng
          );
        }
        return createNeutralCommand(slot.slotId);
      });

      sim.step(commands);
      currSnapshot = sim.getSnapshot();
      audio.handleSimEvents(currSnapshot.events);

      for (const ev of currSnapshot.events) {
        if (
          ev.type === 'dunk_flush' ||
          ev.type === 'block_swat' ||
          ev.type === 'steal_success' ||
          ev.type === 'alley_oop'
        ) {
          for (const slot of activeConfig.slots) {
            const padIdx = getPadIndexForControl(slot.control);
            if (padIdx !== null && (ev.slotId === slot.slotId || ev.type === 'dunk_flush')) {
              input.triggerRumble(padIdx, ev.type === 'dunk_flush' ? 180 : 100, 0.7, 0.4);
            }
          }
        }
      }

      input.endFrame();

      if (currSnapshot.phase === 'finished' && menu.getScreen() === 'playing') {
        handleMatchFinished(currSnapshot);
      }
    },
    onRender: (alpha, frameDeltaMs) => {
      renderer.render(prevSnapshot, currSnapshot, alpha, frameDeltaMs);
      if (menu.getScreen() === 'playing') {
        hud.update(currSnapshot, frameDeltaMs / 1000);
      }
      hudAccumMs += frameDeltaMs;
      if (hudAccumMs >= 200) {
        hudAccumMs = 0;
        const metrics = loop.getMetrics();
        hud.updateMetrics(metrics);
        if (metrics.framesRendered > 60) {
          renderer.checkAutoQuality(metrics.p95FrameMs);
        }
      }
    },
  });

  tuningPanel = new TuningPanel(tuning, initialCamera, {
    onTuningChange: (patch) => {
      sim.updateTuning(patch);
      renderer.applyTuning(patch);
    },
    onCameraChange: (preset) => setCameraPreset(preset, false),
    onTimeScaleChange: (scale) => loop.setTimeScale(scale),
    onResetBall: () => sim.resetDemoBallDrop(),
  });

  window.__HARDWOOD_DEBUG__ = {
    ready: true,
    backend: renderer.getBackend(),
    isHeroModelLoaded: () => renderer.isHeroModelLoaded(),
    isCourtArenaLoaded: () => renderer.isCourtArenaLoaded(),
    getScreen: () => menu.getScreen(),
    startMatch: (override) => {
      const base = menu.getSetup();
      startMatch({ ...base, ...override });
    },
    startSixHeroShowcase: () => {
      paused = false;
      cpuBrain.reset();
      renderer.clearPlayers();
      renderer.setFollowPlayers(true);
      activeConfig = {
        seed: 303,
        mode: '3v3',
        courtId: 'night_park',
        rulesetId: 'street',
        difficulty: 'pro',
        courtGeometry,
        slots: [
          { slotId: 0, team: 0, control: 'cpu', bodyType: 'guard', archetype: 'playmaker' },
          { slotId: 1, team: 0, control: 'cpu', bodyType: 'wing', archetype: 'sharpshooter' },
          { slotId: 2, team: 0, control: 'cpu', bodyType: 'big', archetype: 'big' },
          { slotId: 3, team: 1, control: 'cpu', bodyType: 'guard', archetype: 'slasher' },
          { slotId: 4, team: 1, control: 'cpu', bodyType: 'wing', archetype: 'defender' },
          { slotId: 5, team: 1, control: 'cpu', bodyType: 'big', archetype: 'big' },
        ],
      };
      sim = new Simulation(activeConfig, tuning, physics);
      prevSnapshot = sim.getSnapshot();
      currSnapshot = sim.getSnapshot();
      menu.setScreen('playing');
      hud.setVisible(true);
    },
    setCameraPreset,
    getCameraPreset: () => renderer.getCameraPreset(),
    getMetrics: () => ({
      ...loop.getMetrics(),
      simTick: currSnapshot.tick,
      backend: renderer.getBackend(),
    }),
    getSnapshot: () => currSnapshot,
    simulateKey: (code, down) => input.simulateKey(code, down),
    forceGameOver: (winnerTeam = 0) => {
      sim.forceFinish(winnerTeam);
      currSnapshot = sim.getSnapshot();
      handleMatchFinished(currSnapshot);
    },
    resetBall: () => sim.resetDemoBallDrop(),
  };

  loop.start();
}

void bootstrap();
