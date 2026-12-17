import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  Bone,
  CircleGeometry,
  Group,
  LoopOnce,
  LoopRepeat,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RingGeometry,
  Vector3,
} from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import skinsData from '../data/skins.json';
import type { BodyType, PlayerSnapshot, Vec3 } from '../sim/types';

export interface LoadedHeroAsset {
  scene: Group;
  animations: AnimationClip[];
}

let cachedHeroPromise: Promise<LoadedHeroAsset> | null = null;

export function loadHeroAsset(url = './assets/hero_base.glb'): Promise<LoadedHeroAsset> {
  if (!cachedHeroPromise) {
    const loader = new GLTFLoader();
    cachedHeroPromise = loader.loadAsync(url).then((gltf: GLTF) => ({
      scene: gltf.scene,
      animations: gltf.animations,
    }));
  }
  return cachedHeroPromise;
}

function getBodyDimensions(bodyType: BodyType): { height: number; widthScale: number } {
  const b = (skinsData.bodyTypes as Record<BodyType, { heightMeters: number; widthScale: number }>)[
    bodyType
  ];
  return { height: b?.heightMeters ?? 2.0, widthScale: b?.widthScale ?? 1.0 };
}

const ONE_SHOT_CLIPS = new Set([
  'crossover',
  'step_back',
  'spin',
  'pump_fake',
  'shoot_gather',
  'shoot_release',
  'dunk_slam',
  'steal_swipe',
  'block_jump',
]);

/**
 * 2K-quality SkinnedMesh hero player rig with AnimationMixer crossfades,
 * team uniform tinting, body-type scaling, head look-at, and hand ball-grip sockets.
 */
export class HeroPlayerRig {
  readonly root = new Group();
  private readonly modelRoot: Group;
  private readonly mixer: AnimationMixer;
  private readonly actions = new Map<string, AnimationAction>();
  private currentClipName = '';

  private readonly headBone: Bone | null = null;
  private readonly gripLeftBone: Bone | null = null;
  private readonly gripRightBone: Bone | null = null;
  private readonly shadowMesh: Mesh;
  private readonly ringMesh: Mesh;
  private readonly fireRingMesh: Mesh;
  private readonly fireMat: MeshBasicMaterial;
  private readonly tmpGripVec = new Vector3();

  constructor(
    asset: LoadedHeroAsset,
    slotId: number,
    team: 0 | 1,
    bodyType: BodyType,
    control: PlayerSnapshot['control']
  ) {
    const dims = getBodyDimensions(bodyType);
    const scaleH = dims.height / 2.0;
    const scaleW = dims.widthScale;

    // Grounded contact shadow disc.
    const shadowGeo = new CircleGeometry(0.42 * scaleW, 24);
    shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMesh = new Mesh(
      shadowGeo,
      new MeshBasicMaterial({
        color: 0x050811,
        transparent: true,
        opacity: 0.44,
        depthWrite: false,
      })
    );
    this.shadowMesh.position.y = 0.008;
    this.root.add(this.shadowMesh);

    // Subtle team/player indicator ring.
    const ringColor =
      control === 'human_kb1'
        ? 0x38bdf8
        : control === 'human_kb2'
          ? 0xff5a1f
          : team === 0
            ? 0x3b82f6
            : 0xf43f5e;
    const ringGeo = new RingGeometry(0.40 * scaleW, 0.47 * scaleW, 28);
    ringGeo.rotateX(-Math.PI / 2);
    this.ringMesh = new Mesh(
      ringGeo,
      new MeshBasicMaterial({
        color: ringColor,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      })
    );
    this.ringMesh.position.y = 0.011;
    this.root.add(this.ringMesh);

    // On-Fire aura ring.
    const fireGeo = new RingGeometry(0.50 * scaleW, 0.62 * scaleW, 28);
    fireGeo.rotateX(-Math.PI / 2);
    this.fireMat = new MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.fireRingMesh = new Mesh(fireGeo, this.fireMat);
    this.fireRingMesh.position.y = 0.013;
    this.fireRingMesh.visible = false;
    this.root.add(this.fireRingMesh);

    // Clone skinned scene cleanly via SkeletonUtils.
    this.modelRoot = SkeletonUtils.clone(asset.scene) as Group;
    this.modelRoot.scale.set(scaleW, scaleH, scaleW);
    this.root.add(this.modelRoot);

    let foundHead: Bone | null = null;
    let foundGripL: Bone | null = null;
    let foundGripR: Bone | null = null;

    this.modelRoot.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          const cloned = mats.map((m) => {
            const copy = m.clone();
            if (copy instanceof MeshStandardMaterial && copy.name.includes('Uniform') && team === 1) {
              // Away kit: crimson tint preserving baked fabric folds & piping details.
              copy.color.setHex(0xd94b5b);
            }
            return copy;
          });
          obj.material = Array.isArray(obj.material) ? cloned : cloned[0];
        }
      }
      if (obj instanceof Bone) {
        if (obj.name === 'head') foundHead = obj;
        if (obj.name === 'ball_grip_l') foundGripL = obj;
        if (obj.name === 'ball_grip_r') foundGripR = obj;
      }
    });

    this.headBone = foundHead;
    this.gripLeftBone = foundGripL;
    this.gripRightBone = foundGripR;

    this.mixer = new AnimationMixer(this.modelRoot);
    for (const clip of asset.animations) {
      const action = this.mixer.clipAction(clip);
      if (ONE_SHOT_CLIPS.has(clip.name)) {
        action.setLoop(LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(LoopRepeat, Infinity);
      }
      this.actions.set(clip.name, action);
    }

    this.playClip('idle', 0);
    this.root.name = `hero_player_${slotId}`;
  }

  private selectClipName(curr: PlayerSnapshot): string {
    switch (curr.actionState) {
      case 'dribble_move':
        if (curr.dribbleMoveType === 'step_back') return 'step_back';
        if (curr.dribbleMoveType === 'spin') return 'spin';
        return 'crossover';
      case 'pump_fake':
        return 'pump_fake';
      case 'shoot_gather':
        return 'shoot_gather';
      case 'shoot_release':
        return curr.lastShotType === 'dunk' ? 'dunk_slam' : 'shoot_release';
      case 'steal_swipe':
        return 'steal_swipe';
      case 'block_jump':
      case 'rebound_jump':
        return 'block_jump';
      case 'stumble':
        return 'stumble';
      case 'celebrate':
        return 'celebrate';
      case 'slide':
        return 'defensive_stance';
      default: {
        const speed = Math.hypot(curr.velocity.x, curr.velocity.z);
        if (curr.hasBall) {
          if (speed > 0.35) {
            return curr.dribbleHand === 'left' ? 'dribble_l' : 'dribble_r';
          }
          return 'idle_ball';
        }
        if (speed > 5.4) return 'sprint';
        if (speed > 0.35) return 'jog';
        return 'idle';
      }
    }
  }

  private playClip(name: string, fadeSec = 0.11): void {
    const next = this.actions.get(name) ?? this.actions.get('idle');
    if (!next || this.currentClipName === name) return;

    const prev = this.actions.get(this.currentClipName);
    this.currentClipName = name;

    next.reset();
    next.enabled = true;
    next.setEffectiveWeight(1);
    if (prev && prev !== next) {
      next.crossFadeFrom(prev, fadeSec, true);
    }
    next.play();
  }

  update(
    prev: PlayerSnapshot,
    curr: PlayerSnapshot,
    alpha: number,
    dtSec: number,
    timeSec: number,
    ballPos: Vec3
  ): void {
    const x = prev.position.x + (curr.position.x - prev.position.x) * alpha;
    const z = prev.position.z + (curr.position.z - prev.position.z) * alpha;
    const jumpY = prev.jumpY + (curr.jumpY - prev.jumpY) * alpha;

    this.root.position.set(x, 0, z);
    this.modelRoot.position.y = jumpY;

    let diff = curr.facingYaw - prev.facingYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const yaw = prev.facingYaw + diff * alpha;
    this.modelRoot.rotation.y = yaw;

    // Subtle procedural turn/sprint lean.
    const speed = Math.hypot(curr.velocity.x, curr.velocity.z);
    this.modelRoot.rotation.x = Math.min(0.12, speed * 0.015);

    // Shadow scale & Fire pulse.
    const shadowScale = Math.max(0.55, 1 - jumpY * 0.35);
    this.shadowMesh.scale.setScalar(shadowScale);

    if (curr.onFire) {
      this.fireRingMesh.visible = true;
      this.fireMat.opacity = 0.55 + Math.sin(timeSec * 12) * 0.25;
      this.fireRingMesh.scale.setScalar(1 + Math.sin(timeSec * 10) * 0.08);
    } else {
      this.fireRingMesh.visible = false;
    }

    const desiredClip = this.selectClipName(curr);
    this.playClip(desiredClip, 0.11);

    // Scale locomotion playback speed smoothly by movement speed.
    const activeAction = this.actions.get(this.currentClipName);
    if (activeAction && (this.currentClipName === 'jog' || this.currentClipName === 'sprint')) {
      activeAction.timeScale = Math.max(0.75, Math.min(1.5, speed / 4.2));
    } else if (activeAction) {
      activeAction.timeScale = 1.0;
    }

    this.mixer.update(Math.min(0.05, Math.max(0, dtSec)));

    // Procedural head look-at toward basketball (applied post-mixer!).
    if (this.headBone && !curr.hasBall) {
      const toBallYaw = Math.atan2(ballPos.x - x, ballPos.z - z);
      let relYaw = toBallYaw - yaw;
      while (relYaw > Math.PI) relYaw -= Math.PI * 2;
      while (relYaw < -Math.PI) relYaw += Math.PI * 2;
      const clampedYaw = Math.max(-0.55, Math.min(0.55, relYaw));
      this.headBone.rotation.y += clampedYaw * 0.65;
    }
  }

  getBallGripWorldPos(hand: 'left' | 'right'): Vec3 | null {
    const bone = hand === 'left' ? this.gripLeftBone : this.gripRightBone;
    if (!bone) return null;
    this.root.updateMatrixWorld(true);
    bone.getWorldPosition(this.tmpGripVec);
    return { x: this.tmpGripVec.x, y: this.tmpGripVec.y, z: this.tmpGripVec.z };
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.root.traverse((obj) => {
      if (obj instanceof Mesh) {
        if (obj === this.shadowMesh || obj === this.ringMesh || obj === this.fireRingMesh) {
          obj.geometry.dispose();
        }
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) m.dispose();
        } else {
          obj.material.dispose();
        }
      }
    });
  }
}
