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
export type ControlType =
  | 'human_kb1'
  | 'human_kb2'
  | 'human_pad'
  | 'human_pad_0'
  | 'human_pad_1'
  | 'human_pad_2'
  | 'human_pad_3'
  | 'cpu';
export type PassType = 'chest' | 'lob';
export type BodyType = 'guard' | 'wing' | 'big';
export type ArchetypeId = 'sharpshooter' | 'slasher' | 'defender' | 'playmaker' | 'big';
export type DifficultyId = 'rookie' | 'pro' | 'legend';
export type ShotType = 'set_shot' | 'jumper' | 'fadeaway' | 'layup' | 'floater' | 'dunk';
export type DribbleMoveType = 'none' | 'crossover' | 'step_back' | 'spin';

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

export interface PlayerStats {
  points: number;
  fgm: number;
  fga: number;
  threesMade: number;
  threesAtt: number;
  assists: number;
  steals: number;
  blocks: number;
  rebounds: number;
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
  dribbleHand: 'left' | 'right';
  dribblePhase: number;
  dribbleMoveType: DribbleMoveType;
  jumpY: number;
  stamina: number;
  heat: number; // [0, 1]
  onFire: boolean;
  shotMeterProgress: number | null;
  shotMeterGreenStart: number;
  shotMeterGreenEnd: number;
  lastTimingGrade: TimingGrade | null;
  lastMakeChance: number | null;
  lastContest: number | null;
  lastShotType: ShotType | null;
  passTargetSlotId: number | null;
  callingForPass: boolean;
  stats: PlayerStats;
}

export interface BallSnapshot {
  state: BallState;
  position: Vec3;
  velocity: Vec3;
  rotation: Quat;
  ownerSlotId: number | null;
  targetSlotId: number | null;
  passType: PassType | null;
  passerSlotId: number | null;
  isAlleyOop: boolean;
  shotOutcome: ShotOutcome | null;
  shotType: ShotType | null;
  shooterSlotId: number | null;
  shotIsThree: boolean;
}

export type SimEventType =
  | 'ball_bounce'
  | 'rim_hit'
  | 'backboard_hit'
  | 'dribble_bounce'
  | 'dribble_move'
  | 'crossover_stumble'
  | 'pump_fake'
  | 'shot_release'
  | 'shot_made'
  | 'shot_missed'
  | 'swish'
  | 'dunk_flush'
  | 'pass_thrown'
  | 'pass_caught'
  | 'pass_intercepted'
  | 'alley_oop'
  | 'call_for_pass'
  | 'steal_attempt'
  | 'steal_success'
  | 'block_attempt'
  | 'block_swat'
  | 'rebound'
  | 'fire_start'
  | 'shot_clock_violation'
  | 'possession_changed'
  | 'check_ball'
  | 'clear_arc_done'
  | 'half_end'
  | 'match_end';

export interface SimEvent {
  tick: number;
  type: SimEventType;
  slotId?: number;
  team?: TeamId;
  points?: number;
  position?: Vec3;
  intensity?: number;
  label?: string;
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
  mustClearArc: boolean;
  half: number;
  clockSec: number | null;
  shotClockSec: number | null;
  shotClockEnabled: boolean;
  winnerTeam: TeamId | null;
  hitStopTicks: number;
  rimShake: number;
  bannerText: string | null;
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

export interface RulesetConfig {
  id: string;
  name: string;
  insidePoints: number;
  outsidePoints: number;
  targetScore: number | null;
  winBy: number;
  scoreCap: number | null;
  halves: number | null;
  halfDurationSec: number | null;
  shotClockSec: number | null;
  checkBallAfterMake: boolean;
  clearArcOnChange: boolean;
}

export interface DifficultyConfig {
  id: DifficultyId;
  label: string;
  reactionDelayMs: number;
  shotSelectionQuality: number;
  perfectTimingRate: number;
  stealAggression: number;
  helpSpeed: number;
  defenderGapMeters: number;
}

export interface ArchetypeRatings {
  shoot: number;
  finish: number;
  handle: number;
  pass: number;
  defense: number;
  speed: number;
  rebound: number;
}

export interface ArchetypeConfig {
  id: ArchetypeId;
  name: string;
  defaultBodyType: BodyType;
  abilityId: string;
  ratings: ArchetypeRatings;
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
  playerDriveSpeed: number;
  playerDefenseSlideSpeed: number;
  playerAccel: number;
  playerDecel: number;
  playerPivotDecel: number;
  dribbleRateWalk: number;
  dribbleRateSprint: number;
  dribbleMoveCooldownSec: number;
  crossoverDurationSec: number;
  crossoverSpeed: number;
  stepBackDurationSec: number;
  stepBackSpeed: number;
  spinDurationSec: number;
  spinSpeed: number;
  ankleBreakerRange: number;
  stumbleDurationSec: number;
  pumpFakeMaxHoldSec: number;
  pumpFakeDurationSec: number;
  shotMeterDurationJumper: number;
  shotMeterDurationClose: number;
  shotMeterGreenCenter: number;
  shotMeterMinHalfWidth: number;
  shotMeterMaxHalfWidth: number;
  contestMaxRange: number;
  blockDurationSec: number;
  blockPeakHeight: number;
  blockWindowSec: number;
  blockReachMeters: number;
  stealDurationSec: number;
  stealRangeMeters: number;
  stealBaseChance: number;
  stealRecoverySec: number;
  slideDurationSec: number;
  slideSpeed: number;
  shotGreenBaseWidth: number;
  heatGainMake: number;
  heatGainSteal: number;
  heatGainBlock: number;
  fireDurationSec: number;
  fireGreenBonus: number;
  checkBallDurationSec: number;
  scoredPauseSec: number;
  rimShakeDecay: number;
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
  difficulty?: DifficultyId;
}

export interface MatchConfig {
  seed: number;
  mode: GameMode;
  courtId: string;
  rulesetId: string;
  ruleset?: RulesetConfig;
  shotClockSec?: number | null;
  difficulty?: DifficultyId;
  demoMode?: boolean;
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
  resetBall(position: Vec3, velocity: Vec3, angularVelocity?: Vec3): void;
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
