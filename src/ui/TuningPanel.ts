import GUI from 'lil-gui';
import type { CameraPresetId } from '../core/settings';
import type { TuningConfig } from '../sim/types';

export interface TuningPanelCallbacks {
  onTuningChange: (patch: Partial<TuningConfig>) => void;
  onCameraChange: (preset: CameraPresetId) => void;
  onTimeScaleChange: (scale: number) => void;
  onResetBall: () => void;
}

/**
 * Live lil-gui developer tuning panel wired directly to /src/data/tuning.json values.
 */
export class TuningPanel {
  private readonly gui: GUI;
  private readonly state: TuningConfig & { cameraPreset: CameraPresetId };

  constructor(
    initialTuning: TuningConfig,
    initialPreset: CameraPresetId,
    callbacks: TuningPanelCallbacks
  ) {
    this.gui = new GUI({ title: 'HARDWOOD Tuning (M0)' });
    this.gui.close();

    this.state = {
      ...initialTuning,
      cameraPreset: initialPreset,
    };

    const simFolder = this.gui.addFolder('Physics & Sim');
    simFolder
      .add(this.state, 'gravity', 4.0, 18.0, 0.05)
      .name('Gravity (m/s²)')
      .onChange((v: number) => callbacks.onTuningChange({ gravity: v }));
    simFolder
      .add(this.state, 'ballRestitution', 0.2, 0.95, 0.01)
      .name('Ball Bounce')
      .onChange((v: number) => callbacks.onTuningChange({ ballRestitution: v }));
    simFolder
      .add(this.state, 'timeScale', 0.1, 2.0, 0.05)
      .name('Time Scale')
      .onChange((v: number) => callbacks.onTimeScaleChange(v));
    simFolder.add({ resetBall: callbacks.onResetBall }, 'resetBall').name('Drop Ball Now');

    const visualFolder = this.gui.addFolder('Court & Camera');
    visualFolder
      .add(this.state, 'cameraPreset', ['high_arc', 'sideline_broadcast', 'low_cinematic'])
      .name('Camera')
      .onChange((v: CameraPresetId) => callbacks.onCameraChange(v));
    visualFolder
      .add(this.state, 'courtRoughness', 0.05, 0.95, 0.01)
      .name('Wood Roughness')
      .onChange((v: number) => callbacks.onTuningChange({ courtRoughness: v }));
    visualFolder
      .add(this.state, 'keyLightIntensity', 0.5, 6.0, 0.1)
      .name('Key Light')
      .onChange((v: number) => callbacks.onTuningChange({ keyLightIntensity: v }));
    visualFolder
      .add(this.state, 'ambientIntensity', 0.1, 2.5, 0.05)
      .name('Fill Light')
      .onChange((v: number) => callbacks.onTuningChange({ ambientIntensity: v }));
    visualFolder
      .add(this.state, 'exposure', 0.5, 2.0, 0.02)
      .name('Exposure')
      .onChange((v: number) => callbacks.onTuningChange({ exposure: v }));
  }

  setCameraValue(preset: CameraPresetId): void {
    this.state.cameraPreset = preset;
    for (const ctrl of this.gui.controllersRecursive()) {
      ctrl.updateDisplay();
    }
  }

  dispose(): void {
    this.gui.destroy();
  }
}
