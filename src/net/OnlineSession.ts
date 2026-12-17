import { createNeutralCommand, type MatchSnapshot, type PlayerCommand, type SimEvent } from '../sim/types';
import type { MatchedGameInfo } from './MatchmakingClient';

/**
 * Manages runtime command buffering and snapshot interpolation state for an active
 * online match (host-authoritative over P2P WebRTC/BroadcastChannel).
 */
export class OnlineSession {
  readonly match: MatchedGameInfo;
  readonly localSlotId: number;
  readonly remoteSlotId: number;

  private remoteMoveX = 0;
  private remoteMoveZ = 0;
  private remoteSprint = false;
  private remoteHeldA = false;
  private remoteHeldB = false;
  private queuedPressA = false;
  private queuedReleaseA = false;
  private queuedPressB = false;
  private queuedReleaseB = false;
  private queuedPressC = false;
  private queuedAbility = false;

  lastClientInputTimestampMs: number | null = null;
  latestSnapshot: MatchSnapshot | null = null;
  pendingEvents: SimEvent[] = [];
  pingMs = 0;
  opponentDisconnected = false;

  constructor(match: MatchedGameInfo) {
    this.match = match;
    const teamSize = match.mode === '3v3' ? 3 : match.mode === '2v2' ? 2 : 1;
    // Host plays Team 0 Slot 0; Guest plays first Away slot (Team 1, slotId = teamSize).
    this.localSlotId = match.role === 'host' ? 0 : teamSize;
    this.remoteSlotId = match.role === 'host' ? teamSize : 0;
  }

  pushRemoteInput(cmd: PlayerCommand, sentAtMs: number): void {
    this.lastClientInputTimestampMs = sentAtMs;
    this.remoteMoveX = cmd.moveX;
    this.remoteMoveZ = cmd.moveZ;
    this.remoteSprint = cmd.sprint;
    this.remoteHeldA = cmd.actionAHeld;
    this.remoteHeldB = cmd.actionBHeld;
    if (cmd.actionAPressed) this.queuedPressA = true;
    if (cmd.actionAReleased) this.queuedReleaseA = true;
    if (cmd.actionBPressed) this.queuedPressB = true;
    if (cmd.actionBReleased) this.queuedReleaseB = true;
    if (cmd.actionCPressed) this.queuedPressC = true;
    if (cmd.abilityPressed) this.queuedAbility = true;
  }

  consumeRemoteCommand(): PlayerCommand {
    const cmd: PlayerCommand = {
      slotId: this.remoteSlotId,
      moveX: this.remoteMoveX,
      moveZ: this.remoteMoveZ,
      sprint: this.remoteSprint,
      actionAHeld: this.remoteHeldA,
      actionAPressed: this.queuedPressA,
      actionAReleased: this.queuedReleaseA,
      actionBHeld: this.remoteHeldB,
      actionBPressed: this.queuedPressB,
      actionBReleased: this.queuedReleaseB,
      actionCPressed: this.queuedPressC,
      abilityPressed: this.queuedAbility,
    };
    this.queuedPressA = false;
    this.queuedReleaseA = false;
    this.queuedPressB = false;
    this.queuedReleaseB = false;
    this.queuedPressC = false;
    this.queuedAbility = false;
    return cmd;
  }

  ingestRemoteSnapshot(snapshot: MatchSnapshot): void {
    const prevTick = this.latestSnapshot?.tick ?? -1;
    this.latestSnapshot = snapshot;
    for (const ev of snapshot.events) {
      if (ev.tick > prevTick) {
        this.pendingEvents.push(ev);
      }
    }
  }

  drainRemoteEvents(): SimEvent[] {
    if (this.pendingEvents.length === 0) return [];
    const out = this.pendingEvents;
    this.pendingEvents = [];
    return out;
  }

  createNeutralRemoteCommand(): PlayerCommand {
    return createNeutralCommand(this.remoteSlotId);
  }
}
