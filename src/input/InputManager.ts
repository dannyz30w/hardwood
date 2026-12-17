import type { CameraPresetId, PlayerKeyBindings, SettingsStore } from '../core/settings';
import type { PlayerCommand } from '../sim/types';

export class InputManager {
  private readonly settings: SettingsStore;
  private readonly heldKeys = new Set<string>();
  private readonly prevKeys = new Set<string>();
  private readonly prevPadButtons = new Map<number, boolean[]>();
  private readonly activePadIndices = new Set<number>();
  private onCameraHotkey?: (preset: CameraPresetId) => void;
  private onSpecialHotkey?: (code: string) => void;
  private onGamepadHotJoin?: (padIndex: number) => void;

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
    onSpecialHotkey?: (code: string) => void,
    onGamepadHotJoin?: (padIndex: number) => void
  ) {
    this.settings = settings;
    this.onCameraHotkey = onCameraHotkey;
    this.onSpecialHotkey = onSpecialHotkey;
    this.onGamepadHotJoin = onGamepadHotJoin;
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

  pollGamepads(assignedPadIndices?: ReadonlySet<number>): number[] {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return [];
    }
    const pads = navigator.getGamepads();
    const connected: number[] = [];
    for (let i = 0; i < pads.length; i += 1) {
      const pad = pads[i];
      if (!pad || !pad.connected) continue;
      connected.push(i);
      const prev = this.prevPadButtons.get(i) ?? [];
      const anyPressed = pad.buttons.some((b, idx) => Boolean(b?.pressed) && !prev[idx]);
      if (anyPressed && (!assignedPadIndices || !assignedPadIndices.has(i)) && !this.activePadIndices.has(i)) {
        this.activePadIndices.add(i);
        this.onGamepadHotJoin?.(i);
      }
    }
    return connected;
  }

  sampleGamepadCommand(slotId: number, padIndex = 0): PlayerCommand {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return {
        slotId,
        moveX: 0,
        moveZ: 0,
        sprint: false,
        actionAHeld: false,
        actionAPressed: false,
        actionAReleased: false,
        actionBHeld: false,
        actionBPressed: false,
        actionBReleased: false,
        actionCPressed: false,
        abilityPressed: false,
      };
    }

    const pad = navigator.getGamepads()[padIndex];
    if (!pad || !pad.connected) {
      return {
        slotId,
        moveX: 0,
        moveZ: 0,
        sprint: false,
        actionAHeld: false,
        actionAPressed: false,
        actionAReleased: false,
        actionBHeld: false,
        actionBPressed: false,
        actionBReleased: false,
        actionCPressed: false,
        abilityPressed: false,
      };
    }

    const deadzone = 0.18;
    const rawX = pad.axes[0] ?? 0;
    const rawZ = pad.axes[1] ?? 0;
    const dpadX = (pad.buttons[15]?.pressed ? 1 : 0) - (pad.buttons[14]?.pressed ? 1 : 0);
    const dpadZ = (pad.buttons[13]?.pressed ? 1 : 0) - (pad.buttons[12]?.pressed ? 1 : 0);
    const moveX = Math.abs(rawX) > deadzone ? rawX : dpadX;
    const moveZ = Math.abs(rawZ) > deadzone ? rawZ : dpadZ;

    const prev = this.prevPadButtons.get(padIndex) ?? [];
    const held = (idx: number) => Boolean(pad.buttons[idx]?.pressed);
    const pressed = (idx: number) => held(idx) && !prev[idx];
    const released = (idx: number) => !held(idx) && Boolean(prev[idx]);

    return {
      slotId,
      moveX,
      moveZ,
      sprint: held(7) || (pad.buttons[7]?.value ?? 0) > 0.35 || held(5),
      actionAHeld: held(0),
      actionAPressed: pressed(0),
      actionAReleased: released(0),
      actionBHeld: held(1),
      actionBPressed: pressed(1),
      actionBReleased: released(1),
      actionCPressed: pressed(2),
      abilityPressed: pressed(3),
    };
  }

  triggerRumble(padIndex: number, durationMs = 110, strong = 0.45, weak = 0.25): void {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
    const pad = navigator.getGamepads()[padIndex];
    const actuator = (pad as Gamepad & { vibrationActuator?: { playEffect?: (type: string, params: Record<string, number>) => Promise<string> } } | null)?.vibrationActuator;
    if (actuator?.playEffect) {
      void actuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: durationMs,
        weakMagnitude: weak,
        strongMagnitude: strong,
      });
    }
  }

  endFrame(): void {
    this.prevKeys.clear();
    for (const code of this.heldKeys) {
      this.prevKeys.add(code);
    }
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      for (let i = 0; i < pads.length; i += 1) {
        const pad = pads[i];
        if (pad && pad.connected) {
          this.prevPadButtons.set(
            i,
            pad.buttons.map((b) => Boolean(b?.pressed))
          );
        }
      }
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
