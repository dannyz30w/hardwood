import { describe, expect, it } from 'vitest';
import skinsData from '../../src/data/skins.json';
import {
  MatchmakingClient,
  normalizeRoomCode,
  type MatchedGameInfo,
  type NetEnvelope,
  type NetTransport,
  type OnlinePeerInfo,
} from '../../src/net/MatchmakingClient';
import { OnlineSession } from '../../src/net/OnlineSession';
import { createNeutralCommand } from '../../src/sim/types';

class InMemoryBus {
  private readonly subs = new Map<string, Set<(msg: NetEnvelope) => void>>();

  createTransport(): NetTransport {
    return {
      subscribe: (topic, onMessage) => {
        let set = this.subs.get(topic);
        if (!set) {
          set = new Set();
          this.subs.set(topic, set);
        }
        set.add(onMessage);
        return () => {
          this.subs.get(topic)?.delete(onMessage);
        };
      },
      publish: (topic, msg) => {
        const listeners = this.subs.get(topic);
        if (!listeners) return;
        for (const fn of [...listeners]) {
          fn(msg);
        }
      },
      destroy: () => {
        // Shared bus stays alive across test assertions
      },
    };
  }
}

function makePeer(peerId: string, displayName: string): OnlinePeerInfo {
  const d = skinsData.defaultLoadout;
  return {
    peerId,
    displayName,
    bodyType: 'wing',
    archetype: 'playmaker',
    loadout: {
      bodyType: 'wing',
      hair: d.hair,
      jersey: d.jersey,
      shoes: d.shoes,
      accessory: d.accessory,
      ball: d.ball,
      celebration: d.celebration,
    },
  };
}

describe('Online Matchmaking & P2P Session (M8)', () => {
  it('normalizes room codes consistently', () => {
    expect(normalizeRoomCode('hw4k9p')).toBe('HW-4K9P');
    expect(normalizeRoomCode('4k9p')).toBe('HW-4K9P');
    expect(normalizeRoomCode('HW-9X2A')).toBe('HW-9X2A');
  });

  it('pairs two queuing peers deterministically and routes remote inputs cleanly', () => {
    const bus = new InMemoryBus();
    let matchA: MatchedGameInfo | null = null;
    let matchB: MatchedGameInfo | null = null;
    const receivedInputs: Array<{ moveX: number; actionAPressed: boolean }> = [];

    const clientA = new MatchmakingClient(
      {
        onMatched: (m) => {
          matchA = m;
        },
        onInput: (cmd) => {
          receivedInputs.push({ moveX: cmd.moveX, actionAPressed: cmd.actionAPressed });
        },
      },
      bus.createTransport(),
      'aaa_peer'
    );
    const clientB = new MatchmakingClient(
      {
        onMatched: (m) => {
          matchB = m;
        },
      },
      bus.createTransport(),
      'zzz_peer'
    );

    clientA.joinQueue('1v1', 'night_park', makePeer('aaa_peer', 'ALPHA'));
    clientB.joinQueue('1v1', 'night_park', makePeer('zzz_peer', 'OMEGA'));

    expect(matchA).not.toBeNull();
    expect(matchB).not.toBeNull();
    expect(matchA!.role).toBe('host');
    expect(matchB!.role).toBe('guest');
    expect(matchA!.roomId).toBe(matchB!.roomId);
    expect(matchA!.seed).toBe(matchB!.seed);

    const hostSession = new OnlineSession(matchA!);
    expect(hostSession.localSlotId).toBe(0);
    expect(hostSession.remoteSlotId).toBe(1);

    const guestCmd = createNeutralCommand(1);
    guestCmd.moveX = 1;
    guestCmd.actionAPressed = true;
    clientB.sendInput(guestCmd, 1234);

    expect(receivedInputs.length).toBe(1);
    hostSession.pushRemoteInput({ ...guestCmd }, 1234);
    const consumed = hostSession.consumeRemoteCommand();
    expect(consumed.moveX).toBe(1);
    expect(consumed.actionAPressed).toBe(true);
    // One-shot flag must clear on next tick
    const nextTick = hostSession.consumeRemoteCommand();
    expect(nextTick.actionAPressed).toBe(false);

    clientA.dispose();
    clientB.dispose();
  });

  it('connects two peers cleanly via Private Room Code', () => {
    const bus = new InMemoryBus();
    let hostMatch: MatchedGameInfo | null = null;
    let guestMatch: MatchedGameInfo | null = null;

    const host = new MatchmakingClient(
      { onMatched: (m) => (hostMatch = m) },
      bus.createTransport(),
      'host_1'
    );
    const guest = new MatchmakingClient(
      { onMatched: (m) => (guestMatch = m) },
      bus.createTransport(),
      'guest_1'
    );

    const code = host.createPrivateRoom('2v2', 'rooftop_sunset', makePeer('host_1', 'HOST_ONE'));
    guest.joinPrivateRoom(code.toLowerCase(), makePeer('guest_1', 'GUEST_TWO'));

    expect(hostMatch).not.toBeNull();
    expect(guestMatch).not.toBeNull();
    expect(hostMatch!.mode).toBe('2v2');
    expect(guestMatch!.courtId).toBe('rooftop_sunset');
    expect(hostMatch!.role).toBe('host');
    expect(guestMatch!.role).toBe('guest');

    host.dispose();
    guest.dispose();
  });
});
