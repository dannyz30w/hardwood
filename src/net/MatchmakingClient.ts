import { joinRoom, type JsonValue, type Room } from 'trystero';
import type { EquippedLoadout } from '../core/profile';
import type { ArchetypeId, BodyType, GameMode, MatchSnapshot, PlayerCommand } from '../sim/types';

export type OnlineRole = 'host' | 'guest';
export type MatchmakingState =
  | 'idle'
  | 'searching'
  | 'hosting_room'
  | 'joining_room'
  | 'matched'
  | 'in_match'
  | 'disconnected';

export interface OnlinePeerInfo {
  peerId: string;
  displayName: string;
  bodyType: BodyType;
  archetype: ArchetypeId;
  loadout: EquippedLoadout;
}

export interface MatchedGameInfo {
  roomId: string;
  role: OnlineRole;
  seed: number;
  mode: Exclude<GameMode, 'practice'>;
  courtId: string;
  rulesetId: string;
  localPeer: OnlinePeerInfo;
  remotePeer: OnlinePeerInfo;
}

export type NetEnvelope =
  | {
      kind: 'queue_hello';
      fromPeerId: string;
      mode: Exclude<GameMode, 'practice'>;
      courtId: string;
      peer: OnlinePeerInfo;
    }
  | {
      kind: 'match_offer';
      fromPeerId: string;
      toPeerId: string;
      roomId: string;
      seed: number;
      mode: Exclude<GameMode, 'practice'>;
      courtId: string;
      rulesetId: string;
      hostPeer: OnlinePeerInfo;
    }
  | {
      kind: 'match_accept';
      fromPeerId: string;
      toPeerId: string;
      roomId: string;
      guestPeer: OnlinePeerInfo;
    }
  | {
      kind: 'room_join_req';
      fromPeerId: string;
      code: string;
      peer: OnlinePeerInfo;
    }
  | {
      kind: 'input';
      fromPeerId: string;
      roomId: string;
      cmd: PlayerCommand;
      sentAtMs: number;
    }
  | {
      kind: 'snapshot';
      fromPeerId: string;
      roomId: string;
      snapshot: MatchSnapshot;
      ackClientTimeMs: number | null;
      serverTimeMs: number;
    }
  | {
      kind: 'ping';
      fromPeerId: string;
      roomId: string;
      sentAtMs: number;
    }
  | {
      kind: 'pong';
      fromPeerId: string;
      roomId: string;
      echoMs: number;
    }
  | {
      kind: 'rematch';
      fromPeerId: string;
      roomId: string;
    }
  | {
      kind: 'leave';
      fromPeerId: string;
      roomId: string;
    };

export interface NetTransport {
  subscribe(topic: string, onMessage: (msg: NetEnvelope) => void): () => void;
  publish(topic: string, msg: NetEnvelope): void;
  destroy(): void;
}

export interface MatchmakingCallbacks {
  onStateChange?: (state: MatchmakingState, detail?: string) => void;
  onMatched?: (match: MatchedGameInfo) => void;
  onInput?: (cmd: PlayerCommand, sentAtMs: number) => void;
  onSnapshot?: (snapshot: MatchSnapshot, ackClientTimeMs: number | null, serverTimeMs: number) => void;
  onPingMs?: (pingMs: number) => void;
  onRematchRequested?: () => void;
  onOpponentLeft?: () => void;
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RELIABLE_NOSTR_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.snort.social',
  'wss://relay.nostr.com',
  'wss://yabu.me',
];

export function generateRoomCode(): string {
  let out = 'HW-';
  for (let i = 0; i < 4; i += 1) {
    out += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return out;
}

export function normalizeRoomCode(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.startsWith('HW') && clean.length === 6) {
    return `HW-${clean.slice(2)}`;
  }
  if (clean.length === 4) {
    return `HW-${clean}`;
  }
  return raw.trim().toUpperCase();
}

export function createPeerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Default browser transport combining WebRTC via Trystero (Nostr relays, zero server)
 * and same-origin BroadcastChannel for instant local/tab pairing & redundancy.
 */
class HybridP2pTransport implements NetTransport {
  private readonly rooms = new Map<string, Room>();
  private readonly senders = new Map<string, (data: NetEnvelope) => void>();
  private bc: BroadcastChannel | null = null;
  private readonly bcHandlers = new Map<string, Set<(msg: NetEnvelope) => void>>();
  private readonly enableWebRtc: boolean;

  constructor(enableWebRtc = true, channelName = 'hardwood_net_v1') {
    this.enableWebRtc =
      enableWebRtc &&
      typeof window !== 'undefined' &&
      typeof RTCPeerConnection !== 'undefined';

    if (typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel(channelName);
      this.bc.onmessage = (ev: MessageEvent<{ topic: string; msg: NetEnvelope }>) => {
        const { topic, msg } = ev.data ?? {};
        if (!topic || !msg) return;
        const handlers = this.bcHandlers.get(topic);
        if (handlers) {
          for (const fn of handlers) fn(msg);
        }
      };
    }
  }

  subscribe(topic: string, onMessage: (msg: NetEnvelope) => void): () => void {
    let set = this.bcHandlers.get(topic);
    if (!set) {
      set = new Set();
      this.bcHandlers.set(topic, set);
    }
    set.add(onMessage);

    let rtcUnsub: (() => void) | null = null;
    if (this.enableWebRtc) {
      try {
        let room = this.rooms.get(topic);
        if (!room) {
          room = joinRoom(
            {
              appId: 'hardwood-hoops-p2p-v1',
              relayConfig: {
                urls: RELIABLE_NOSTR_RELAYS,
                redundancy: 3,
                warnOnRelayFailure: false,
              },
            },
            topic
          );
          this.rooms.set(topic, room);
        }
        const action = room.makeAction<JsonValue>('hw_pkt');
        this.senders.set(topic, (data) => {
          void action.send(data as unknown as JsonValue).catch(() => undefined);
        });
        rtcUnsub = action.onMessage((data) => {
          onMessage(data as unknown as NetEnvelope);
        });
      } catch {
        // Fallback to BroadcastChannel if WebRTC relay initialization fails in offline/sandbox envs.
      }
    }

    return () => {
      this.bcHandlers.get(topic)?.delete(onMessage);
      rtcUnsub?.();
      const room = this.rooms.get(topic);
      if (room) {
        this.rooms.delete(topic);
        this.senders.delete(topic);
        void room.leave().catch(() => undefined);
      }
    };
  }

  publish(topic: string, msg: NetEnvelope): void {
    this.bc?.postMessage({ topic, msg });
    const rtcSend = this.senders.get(topic);
    if (rtcSend) {
      rtcSend(msg);
    }
  }

  destroy(): void {
    this.bcHandlers.clear();
    if (this.bc) {
      this.bc.close();
      this.bc = null;
    }
    for (const room of this.rooms.values()) {
      void room.leave().catch(() => undefined);
    }
    this.rooms.clear();
    this.senders.clear();
  }
}

export class MatchmakingClient {
  readonly peerId: string;
  private readonly transport: NetTransport;
  private callbacks: MatchmakingCallbacks;

  private state: MatchmakingState = 'idle';
  private localPeer: OnlinePeerInfo | null = null;
  private activeMode: Exclude<GameMode, 'practice'> = '1v1';
  private activeCourtId = 'night_park';
  private currentRoomId: string | null = null;
  private matchedInfo: MatchedGameInfo | null = null;

  private queueUnsub: (() => void) | null = null;
  private matchUnsub: (() => void) | null = null;
  private beaconTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private offerRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private activeTopic: string | null = null;

  constructor(callbacks: MatchmakingCallbacks = {}, transport?: NetTransport, peerId?: string) {
    this.callbacks = callbacks;
    this.transport = transport ?? new HybridP2pTransport(true);
    this.peerId = peerId ?? createPeerId();
  }

  setCallbacks(callbacks: MatchmakingCallbacks): void {
    this.callbacks = callbacks;
  }

  getState(): MatchmakingState {
    return this.state;
  }

  getMatchedInfo(): MatchedGameInfo | null {
    return this.matchedInfo;
  }

  joinQueue(
    mode: Exclude<GameMode, 'practice'>,
    courtId: string,
    localPeer: OnlinePeerInfo
  ): void {
    this.leaveAll(false);
    this.localPeer = { ...localPeer, peerId: this.peerId };
    this.activeMode = mode;
    this.activeCourtId = courtId;
    this.setState('searching', `Searching ${mode.toUpperCase()} queue...`);

    const topic = `hw-queue-v1-${mode}`;
    this.queueUnsub = this.transport.subscribe(topic, (msg) => this.handleQueueMessage(topic, msg));

    const sendHello = () => {
      if (!this.localPeer || this.state !== 'searching') return;
      this.transport.publish(topic, {
        kind: 'queue_hello',
        fromPeerId: this.peerId,
        mode: this.activeMode,
        courtId: this.activeCourtId,
        peer: this.localPeer,
      });
    };
    sendHello();
    this.beaconTimer = setInterval(sendHello, 450);
  }

  createPrivateRoom(
    mode: Exclude<GameMode, 'practice'>,
    courtId: string,
    localPeer: OnlinePeerInfo
  ): string {
    this.leaveAll(false);
    this.localPeer = { ...localPeer, peerId: this.peerId };
    this.activeMode = mode;
    this.activeCourtId = courtId;
    const code = generateRoomCode();
    this.currentRoomId = code;
    this.setState('hosting_room', code);

    const topic = `hw-room-v1-${code}`;
    this.queueUnsub = this.transport.subscribe(topic, (msg) => {
      if (msg.fromPeerId === this.peerId) return;
      if (msg.kind === 'room_join_req' && this.state === 'hosting_room' && this.localPeer) {
        const seed = Math.floor(1000 + Math.random() * 900_000);
        const match: MatchedGameInfo = {
          roomId: code,
          role: 'host',
          seed,
          mode: this.activeMode,
          courtId: this.activeCourtId,
          rulesetId: 'street',
          localPeer: this.localPeer,
          remotePeer: msg.peer,
        };
        const sendOffer = () => {
          if (!this.localPeer) return;
          this.transport.publish(topic, {
            kind: 'match_offer',
            fromPeerId: this.peerId,
            toPeerId: msg.fromPeerId,
            roomId: code,
            seed,
            mode: this.activeMode,
            courtId: this.activeCourtId,
            rulesetId: 'street',
            hostPeer: this.localPeer,
          });
        };
        sendOffer();
        this.offerRetryTimer = setTimeout(sendOffer, 200);
        this.enterActiveMatch(match, `hw-play-v1-${code}`);
      }
    });
    return code;
  }

  joinPrivateRoom(rawCode: string, localPeer: OnlinePeerInfo): string {
    this.leaveAll(false);
    const code = normalizeRoomCode(rawCode);
    this.localPeer = { ...localPeer, peerId: this.peerId };
    this.currentRoomId = code;
    this.setState('joining_room', code);

    const topic = `hw-room-v1-${code}`;
    this.queueUnsub = this.transport.subscribe(topic, (msg) => {
      if (msg.fromPeerId === this.peerId) return;
      if (
        msg.kind === 'match_offer' &&
        msg.toPeerId === this.peerId &&
        msg.roomId === code &&
        this.localPeer &&
        this.state === 'joining_room'
      ) {
        const match: MatchedGameInfo = {
          roomId: msg.roomId,
          role: 'guest',
          seed: msg.seed,
          mode: msg.mode,
          courtId: msg.courtId,
          rulesetId: msg.rulesetId,
          localPeer: this.localPeer,
          remotePeer: msg.hostPeer,
        };
        this.enterActiveMatch(match, `hw-play-v1-${code}`);
      }
    });

    const reqJoin = () => {
      if (!this.localPeer || this.state !== 'joining_room') return;
      this.transport.publish(topic, {
        kind: 'room_join_req',
        fromPeerId: this.peerId,
        code,
        peer: this.localPeer,
      });
    };
    reqJoin();
    this.beaconTimer = setInterval(reqJoin, 450);
    return code;
  }

  private handleQueueMessage(topic: string, msg: NetEnvelope): void {
    if (msg.fromPeerId === this.peerId || !this.localPeer) return;

    if (msg.kind === 'queue_hello' && this.state === 'searching' && msg.mode === this.activeMode) {
      // Deterministic host election: smaller peerId becomes Host.
      if (this.peerId < msg.fromPeerId) {
        const roomId = `QM_${this.peerId.slice(0, 4)}_${msg.fromPeerId.slice(0, 4)}`;
        const seed = Math.floor(1000 + Math.random() * 900_000);
        const match: MatchedGameInfo = {
          roomId,
          role: 'host',
          seed,
          mode: this.activeMode,
          courtId: this.activeCourtId,
          rulesetId: 'street',
          localPeer: this.localPeer,
          remotePeer: msg.peer,
        };

        this.setState('matched', roomId);
        const sendOffer = () => {
          if (!this.localPeer) return;
          this.transport.publish(topic, {
            kind: 'match_offer',
            fromPeerId: this.peerId,
            toPeerId: msg.fromPeerId,
            roomId,
            seed,
            mode: this.activeMode,
            courtId: this.activeCourtId,
            rulesetId: 'street',
            hostPeer: this.localPeer,
          });
        };
        sendOffer();
        this.offerRetryTimer = setTimeout(() => {
          if (this.state === 'matched') sendOffer();
        }, 250);
        this.enterActiveMatch(match, `hw-play-v1-${roomId}`);
      }
    } else if (
      msg.kind === 'match_offer' &&
      msg.toPeerId === this.peerId &&
      this.state === 'searching'
    ) {
      const match: MatchedGameInfo = {
        roomId: msg.roomId,
        role: 'guest',
        seed: msg.seed,
        mode: msg.mode,
        courtId: msg.courtId,
        rulesetId: msg.rulesetId,
        localPeer: this.localPeer,
        remotePeer: msg.hostPeer,
      };
      this.transport.publish(topic, {
        kind: 'match_accept',
        fromPeerId: this.peerId,
        toPeerId: msg.fromPeerId,
        roomId: msg.roomId,
        guestPeer: this.localPeer,
      });
      this.enterActiveMatch(match, `hw-play-v1-${msg.roomId}`);
    }
  }

  private enterActiveMatch(match: MatchedGameInfo, playTopic: string): void {
    this.clearTimers();
    this.matchedInfo = match;
    this.currentRoomId = match.roomId;
    this.activeTopic = playTopic;

    // Delay tearing down queue subscription briefly so any last match_offer retry is delivered
    const oldQueue = this.queueUnsub;
    this.queueUnsub = null;
    if (oldQueue) {
      setTimeout(() => oldQueue(), 600);
    }

    this.matchUnsub?.();
    this.matchUnsub = this.transport.subscribe(playTopic, (msg) => {
      if (msg.fromPeerId === this.peerId) return;
      if (msg.kind === 'input') {
        this.callbacks.onInput?.(msg.cmd, msg.sentAtMs);
      } else if (msg.kind === 'snapshot') {
        this.callbacks.onSnapshot?.(msg.snapshot, msg.ackClientTimeMs, msg.serverTimeMs);
        if (msg.ackClientTimeMs !== null) {
          this.callbacks.onPingMs?.(Math.max(1, Math.round(performance.now() - msg.ackClientTimeMs)));
        }
      } else if (msg.kind === 'ping') {
        this.transport.publish(playTopic, {
          kind: 'pong',
          fromPeerId: this.peerId,
          roomId: match.roomId,
          echoMs: msg.sentAtMs,
        });
      } else if (msg.kind === 'pong') {
        this.callbacks.onPingMs?.(Math.max(1, Math.round(performance.now() - msg.echoMs)));
      } else if (msg.kind === 'rematch') {
        this.callbacks.onRematchRequested?.();
      } else if (msg.kind === 'leave') {
        this.callbacks.onOpponentLeft?.();
      }
    });

    this.setState('in_match', match.roomId);
    this.pingTimer = setInterval(() => {
      if (!this.activeTopic || !this.currentRoomId) return;
      this.transport.publish(this.activeTopic, {
        kind: 'ping',
        fromPeerId: this.peerId,
        roomId: this.currentRoomId,
        sentAtMs: performance.now(),
      });
    }, 1500);

    this.callbacks.onMatched?.(match);
  }

  sendInput(cmd: PlayerCommand, sentAtMs = performance.now()): void {
    if (!this.activeTopic || !this.currentRoomId) return;
    this.transport.publish(this.activeTopic, {
      kind: 'input',
      fromPeerId: this.peerId,
      roomId: this.currentRoomId,
      cmd,
      sentAtMs,
    });
  }

  sendSnapshot(snapshot: MatchSnapshot, ackClientTimeMs: number | null = null): void {
    if (!this.activeTopic || !this.currentRoomId) return;
    this.transport.publish(this.activeTopic, {
      kind: 'snapshot',
      fromPeerId: this.peerId,
      roomId: this.currentRoomId,
      snapshot,
      ackClientTimeMs,
      serverTimeMs: performance.now(),
    });
  }

  sendRematch(): void {
    if (!this.activeTopic || !this.currentRoomId) return;
    this.transport.publish(this.activeTopic, {
      kind: 'rematch',
      fromPeerId: this.peerId,
      roomId: this.currentRoomId,
    });
  }

  leaveAll(emitState = true): void {
    if (this.activeTopic && this.currentRoomId) {
      this.transport.publish(this.activeTopic, {
        kind: 'leave',
        fromPeerId: this.peerId,
        roomId: this.currentRoomId,
      });
    }
    this.clearTimers();
    this.queueUnsub?.();
    this.queueUnsub = null;
    this.matchUnsub?.();
    this.matchUnsub = null;
    this.activeTopic = null;
    this.currentRoomId = null;
    this.matchedInfo = null;
    if (emitState) {
      this.setState('idle');
    }
  }

  dispose(): void {
    this.leaveAll(false);
    this.transport.destroy();
  }

  private clearTimers(): void {
    if (this.beaconTimer) {
      clearInterval(this.beaconTimer);
      this.beaconTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.offerRetryTimer) {
      clearTimeout(this.offerRetryTimer);
      this.offerRetryTimer = null;
    }
  }

  private setState(next: MatchmakingState, detail?: string): void {
    this.state = next;
    this.callbacks.onStateChange?.(next, detail);
  }
}
