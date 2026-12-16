import type { CameraPresetId, PlayerKeyBindings, SettingsStore } from '../core/settings';
import type { PlayerCommand } from '../sim/types';

export class InputManager {
  private readonly settings: SettingsStore;
  private readonly heldKeys = new Set<string>();
  private readonly prevKeys = new Set<string>();
  private onCameraHotkey?: (preset: CameraPresetId) => void;
  private onSpecialHotkey?: (code: string) => void;

  private readonly handleKeyDown = (e: KeyboardEvent) => {
    if (e.code === 'Digit1') this.onCameraHotkey?.('high_arc');
    if (e.code === 'Digit2') this.onCameraHotkey?.('sideline_broadcast');
    if (e.code === 'Digit3') this.onCameraHotkey?.('low_cinematic');
    if (e.code === 'Escape' || e.code === 'Enter' || e.code === 'Space') {
      if (!e.repeat) this.onSpecialHotkey?.(e.code);
    }
    this.heldKeys.add(e.code);
  };

  private readonly handleKeyUp = (e: KeyboardEvent) => {
    this.heldKeys.delete(e.code);
  };

  private readonly handleBlur = () => {
    this.heldKeys.clear();
  };

  constructor(
    settings: SettingsStore,
    onCameraHotkey?: (preset: CameraPresetId) => void,
    onSpecialHotkey?: (code: string) => void
  ) {
    this.settings = settings;
    this.onCameraHotkey = onCameraHotkey;
    this.onSpecialHotkey = onSpecialHotkey;
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.handleKeyDown);
      window.addEventListener('keyup', this.handleKeyUp);
      window.addEventListener('blur', this.handleBlur);
    }
  }

  simulateKey(code: string, down: boolean): void {
    if (down) {
      this.heldKeys.add(code);
    } else {
      this.heldKeys.delete(code);
    }
  }

  sampleKeyboardCommand(slotId: number, layout: 'p1' | 'p2'): PlayerCommand {
    const bind: PlayerKeyBindings = this.settings.get().bindings[layout];
    const moveX = (this.isHeld(bind.right) ? 1 : 0) - (this.isHeld(bind.left) ? 1 : 0);
    const moveZ = (this.isHeld(bind.down) ? 1 : 0) - (this.isHeld(bind.up) ? 1 : 0);

    return {
      slotId,
      moveX,
      moveZ,
      sprint: this.isHeld(bind.sprint),
      actionAHeld: this.isHeld(bind.actionA),
      actionAPressed: this.wasPressed(bind.actionA),
      actionAReleased: this.wasReleased(bind.actionA),
      actionBHeld: this.isHeld(bind.actionB),
      actionBPressed: this.wasPressed(bind.actionB),
      actionBReleased: this.wasReleased(bind.actionB),
      actionCPressed: this.wasPressed(bind.actionC),
      abilityPressed: this.wasPressed(bind.ability),
    };
  }

  endFrame(): void {
    this.prevKeys.clear();
    for (const code of this.heldKeys) {
      this.prevKeys.add(code);
    }
  }

  dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.handleKeyDown);
      window.removeEventListener('keyup', this.handleKeyUp);
      window.removeEventListener('blur', this.handleBlur);
    }
  }

  private isHeld(code: string): boolean {
    return this.heldKeys.has(code);
  }

  private wasPressed(code: string): boolean {
    return this.heldKeys.has(code) && !this.prevKeys.has(code);
  }

  private wasReleased(code: string): boolean {
    return !this.heldKeys.has(code) && this.prevKeys.has(code);
  }
}
