import './styles.css';
import courtsData from './data/courts.json';
import tuningData from './data/tuning.json';
import { AudioEngine } from './audio/AudioEngine';
import { FixedStepLoop, type LoopMetrics } from './core/loop';
import { SettingsStore, type CameraPresetId } from './core/settings';
import { InputManager } from './input/InputManager';
import { BallPhysicsWorld } from './physics/BallPhysicsWorld';
import type { CameraPresetConfig } from './render/CameraDirector';
import type { CourtPalette } from './render/createCourtTextures';
import { HardwoodRenderer, type RendererBackendName } from './render/HardwoodRenderer';
import { Simulation } from './sim/sim';
import { createNeutralCommand, type CourtGeometryConfig, type MatchSnapshot, type TuningConfig } from './sim/types';
import { HudOverlay } from './ui/HudOverlay';
import { TuningPanel } from './ui/TuningPanel';

declare global {
  interface Window {
    __HARDWOOD_DEBUG__?: {
      ready: boolean;
      backend: RendererBackendName;
      setCameraPreset: (preset: CameraPresetId, immediate?: boolean) => void;
      getCameraPreset: () => CameraPresetId;
      getMetrics: () => LoopMetrics & { simTick: number; backend: RendererBackendName };
      getSnapshot: () => MatchSnapshot;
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
  const courtDef = courtsData.courts.find((c) => c.id === courtsData.defaultCourtId) ?? courtsData.courts[0];
  const courtGeometry = courtDef.geometry as CourtGeometryConfig;
  const palette = courtDef.palette as CourtPalette;
  const cameraPresets = courtsData.cameraPresets as Record<CameraPresetId, CameraPresetConfig>;
  const initialCamera = settingsStore.get().cameraPreset;

  const physics = await BallPhysicsWorld.create(courtGeometry, tuning);
  const sim = new Simulation(
    {
      seed: 42,
      mode: '1v1',
      courtId: courtDef.id,
      rulesetId: 'street',
      courtGeometry,
      slots: [
        { slotId: 0, team: 0, control: 'human_kb1', bodyType: 'guard', archetype: 'playmaker' },
        { slotId: 1, team: 1, control: 'cpu', bodyType: 'wing', archetype: 'defender' },
      ],
    },
    tuning,
    physics
  );

  const renderer = await HardwoodRenderer.create({
    container: viewport,
    courtGeometry,
    palette,
    tuning,
    cameraPresets,
    initialCameraPreset: initialCamera,
  });

  const audio = new AudioEngine();
  const unlockAudioOnce = () => {
    audio.unlock();
    window.removeEventListener('pointerdown', unlockAudioOnce);
    window.removeEventListener('keydown', unlockAudioOnce);
  };
  window.addEventListener('pointerdown', unlockAudioOnce);
  window.addEventListener('keydown', unlockAudioOnce);

  let hud: HudOverlay;
  let tuningPanel: TuningPanel;

  const setCameraPreset = (preset: CameraPresetId, immediate = false) => {
    renderer.setCameraPreset(preset, immediate);
    settingsStore.update({ cameraPreset: preset });
    hud.setActiveCamera(preset);
    tuningPanel.setCameraValue(preset);
  };

  const input = new InputManager(settingsStore, (preset) => setCameraPreset(preset, false));

  hud = new HudOverlay(document.body, renderer.getBackend(), {
    onSelectCamera: (preset) => setCameraPreset(preset, false),
    onResetBall: () => sim.resetDemoBallDrop(),
  });
  hud.setActiveCamera(initialCamera);

  let prevSnapshot = sim.getSnapshot();
  let currSnapshot = sim.getSnapshot();
  let hudAccumulatorMs = 0;

  const loop = new FixedStepLoop({
    onFixedStep: () => {
      prevSnapshot = currSnapshot;
      const commands = [
        input.sampleKeyboardCommand(0, 'p1'),
        createNeutralCommand(1),
      ];
      sim.step(commands);
      currSnapshot = sim.getSnapshot();
      audio.handleSimEvents(currSnapshot.events);
      input.endFrame();
    },
    onRender: (alpha, frameDeltaMs) => {
      renderer.render(prevSnapshot, currSnapshot, alpha, frameDeltaMs);
      hudAccumulatorMs += frameDeltaMs;
      if (hudAccumulatorMs >= 200) {
        hudAccumulatorMs = 0;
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
    setCameraPreset,
    getCameraPreset: () => renderer.getCameraPreset(),
    getMetrics: () => ({
      ...loop.getMetrics(),
      simTick: currSnapshot.tick,
      backend: renderer.getBackend(),
    }),
    getSnapshot: () => currSnapshot,
    resetBall: () => sim.resetDemoBallDrop(),
  };

  loop.start();
}

void bootstrap();
