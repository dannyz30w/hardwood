export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export type TeamId = 0 | 1;
export type GameMode = '1v1' | '2v2' | '3v3' | 'practice';
export type ControlType = 'human_kb1' | 'human_kb2' | 'human_pad' | 'cpu';
export type BodyType = 'guard' | 'wing' | 'big';
export type ArchetypeId = 'sharpshooter' | 'slasher' | 'defender' | 'playmaker' | 'big';

export type ActionState =
  | 'idle'
  | 'move'
  | 'sprint'
  | 'dribble_move'
  | 'pump_fake'
  | 'shoot_gather'
  | 'shoot_release'
  | 'pass_throw'
  | 'steal_swipe'
  | 'block_jump'
  | 'slide'
  | 'stumble'
  | 'rebound_jump'
  | 'celebrate';

export type BallState = 'Held' | 'Dribble' | 'Pass' | 'Shot' | 'Free' | 'Dead';
export type TimingGrade = 'Perfect' | 'Good' | 'Early' | 'Late';
export type ShotOutcome = 'make' | 'miss';
export type MatchPhase = 'check_ball' | 'live' | 'scored' | 'finished';

export interface PlayerCommand {
  slotId: number;
  moveX: number; // [-1, 1] screen-right (+X)
  moveZ: number; // [-1, 1] screen-down (+Z), screen-up (-Z toward hoop)
  sprint: boolean;
  actionAHeld: boolean;
  actionAPressed: boolean;
  actionAReleased: boolean;
  actionBHeld: boolean;
  actionBPressed: boolean;
  actionBReleased: boolean;
  actionCPressed: boolean;
  abilityPressed: boolean;
}

export interface PlayerSnapshot {
  slotId: number;
  team: TeamId;
  control: ControlType;
  bodyType: BodyType;
  archetype: ArchetypeId;
  position: Vec3;
  velocity: Vec3;
  facingYaw: number;
  actionState: ActionState;
  actionTimer: number;
  hasBall: boolean;
  heat: number; // [0, 1]
  onFire: boolean;
  shotMeterProgress: number | null;
  lastTimingGrade: TimingGrade | null;
}

export interface BallSnapshot {
  state: BallState;
  position: Vec3;
  velocity: Vec3;
  rotation: Quat;
  ownerSlotId: number | null;
  targetSlotId: number | null;
}

export type SimEventType =
  | 'ball_bounce'
  | 'rim_hit'
  | 'backboard_hit'
  | 'shot_release'
  | 'shot_made'
  | 'shot_missed'
  | 'pass_thrown'
  | 'steal_attempt'
  | 'block_attempt'
  | 'possession_changed'
  | 'check_ball';

export interface SimEvent {
  tick: number;
  type: SimEventType;
  slotId?: number;
  team?: TeamId;
  points?: number;
  position?: Vec3;
  intensity?: number;
}

export interface MatchSnapshot {
  tick: number;
  simTimeSec: number;
  phase: MatchPhase;
  mode: GameMode;
  courtId: string;
  rulesetId: string;
  scores: [number, number];
  offenseTeam: TeamId;
  clockSec: number | null;
  shotClockSec: number | null;
  winnerTeam: TeamId | null;
  ball: BallSnapshot;
  players: PlayerSnapshot[];
  events: SimEvent[];
}

export interface CourtGeometryConfig {
  width: number;
  length: number;
  baselineZ: number;
  rimHeight: number;
  rimRadius: number;
  rimTubeRadius: number;
  rimOffsetFromBackboard: number;
  backboardWidth: number;
  backboardHeight: number;
  backboardBottomY: number;
  backboardThickness: number;
  freeThrowDistanceFromBoard: number;
  paintWidth: number;
  threePointRadius: number;
  threePointCornerX: number;
}

export interface TuningConfig {
  simHz: number;
  gravity: number;
  ballRadius: number;
  ballMass: number;
  ballRestitution: number;
  ballLinearDamping: number;
  ballAngularDamping: number;
  rimRestitution: number;
  backboardRestitution: number;
  playerRadius: number;
  playerWalkSpeed: number;
  playerSprintSpeed: number;
  playerAccel: number;
  playerDecel: number;
  stealRecoverySec: number;
  shotGreenBaseWidth: number;
  hitStopDunkFrames: number;
  hitStopBlockFrames: number;
  cameraDamping: number;
  ambientIntensity: number;
  keyLightIntensity: number;
  courtRoughness: number;
  exposure: number;
  timeScale: number;
}

export interface MatchSlotConfig {
  slotId: number;
  team: TeamId;
  control: ControlType;
  bodyType: BodyType;
  archetype: ArchetypeId;
}

export interface MatchConfig {
  seed: number;
  mode: GameMode;
  courtId: string;
  rulesetId: string;
  courtGeometry: CourtGeometryConfig;
  slots: MatchSlotConfig[];
}

export interface PhysicsBallState {
  position: Vec3;
  velocity: Vec3;
  rotation: Quat;
  bouncedFloor: boolean;
  hitRim: boolean;
  hitBackboard: boolean;
}

/**
 * Physics adapter boundary so src/sim never imports Rapier or Three.js directly.
 */
export interface IBallPhysics {
  resetBall(position: Vec3, velocity: Vec3): void;
  setRestitution?(restitution: number): void;
  setGravity?(gravityY: number): void;
  step(dtSec: number): void;
  getBallState(): PhysicsBallState;
}

export function createNeutralCommand(slotId: number): PlayerCommand {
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
