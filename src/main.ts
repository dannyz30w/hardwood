import './styles.css';
import courtsData from './data/courts.json';
import tuningData from './data/tuning.json';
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
import { MenuSystem, type MatchSetupState, type ScreenId } from './ui/MenuSystem';
import { TuningPanel } from './ui/TuningPanel';

declare global {
  interface Window {
    __HARDWOOD_DEBUG__?: {
      ready: boolean;
      backend: RendererBackendName;
      isHeroModelLoaded: () => boolean;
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
    const slots = [
      {
        slotId: 0,
        team: 0 as TeamId,
        control: setup.p0Control,
        bodyType: setup.p0BodyType,
        archetype: setup.p0Archetype,
      },
    ];
    if (setup.mode !== 'practice') {
      slots.push({
        slotId: 1,
        team: 1 as TeamId,
        control: setup.p1Control,
        bodyType: setup.p1BodyType,
        archetype: setup.p1Archetype,
      });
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

  const audio = new AudioEngine();
  const applySettings = () => {
    const s = settingsStore.get();
    audio.setVolumes(s.masterVolume, s.sfxVolume);
    renderer.setAccessibility(s.reducedMotion, s.colorblindMeter);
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
  let paused = false;

  const setCameraPreset = (preset: CameraPresetId, immediate = false) => {
    renderer.setCameraPreset(preset, immediate);
    settingsStore.update({ cameraPreset: preset });
    hud.setActiveCamera(preset);
    tuningPanel.setCameraValue(preset);
  };

  const startMatch = (setup: MatchSetupState) => {
    activeSetup = { ...setup };
    paused = false;
    cpuBrain.reset();
    renderer.clearPlayers();

    const courtDef = courtsData.courts.find((c) => c.id === setup.courtId) ?? defaultCourt;
    renderer.setCourtPalette(courtDef.palette as CourtPalette);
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
    renderer.setFollowPlayers(false);
    activeConfig = buildIdleConfig();
    sim = new Simulation(activeConfig, tuning, physics);
    prevSnapshot = sim.getSnapshot();
    currSnapshot = sim.getSnapshot();
    hud.setVisible(false);
    menu.setScreen('home');
  };

  menu = new MenuSystem(document.body, settingsStore, {
    onStartMatch: (setup) => startMatch(setup),
    onResume: () => {
      paused = false;
      menu.setScreen('playing');
      hud.setVisible(true);
    },
    onRestart: () => {
      if (activeSetup) startMatch(activeSetup);
    },
    onReturnHome: returnHome,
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
    }
  );

  let hudAccumMs = 0;

  const loop = new FixedStepLoop({
    onFixedStep: () => {
      if (paused) return;
      prevSnapshot = currSnapshot;

      const commands = activeConfig.slots.map((slot) => {
        if (slot.control === 'human_kb1') {
          return input.sampleKeyboardCommand(slot.slotId, 'p1');
        }
        if (slot.control === 'human_kb2') {
          return input.sampleKeyboardCommand(slot.slotId, 'p2');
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
      input.endFrame();

      if (currSnapshot.phase === 'finished' && menu.getScreen() === 'playing') {
        hud.setVisible(false);
        menu.setScreen('results', currSnapshot);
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
        hud.updateMetrics(loop.getMetrics());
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
      hud.setVisible(false);
      menu.setScreen('results', currSnapshot);
    },
    resetBall: () => sim.resetDemoBallDrop(),
  };

  loop.start();
}

void bootstrap();
