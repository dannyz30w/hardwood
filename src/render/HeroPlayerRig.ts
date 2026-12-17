import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  Bone,
  BoxGeometry,
  CapsuleGeometry,
  CircleGeometry,
  CylinderGeometry,
  Group,
  LoopOnce,
  LoopRepeat,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RingGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { EquippedLoadout } from '../core/profile';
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

function getBodyDimensions(bodyType: BodyType): {
  height: number;
  widthScale: number;
  heightScale: number;
  torsoScale: number;
} {
  const b = (
    skinsData.bodyTypes as Record<
      BodyType,
      { heightMeters: number; widthScale: number; heightScale?: number; torsoScale?: number }
    >
  )[bodyType];
  return {
    height: b?.heightMeters ?? 2.0,
    widthScale: b?.widthScale ?? 1.0,
    heightScale: b?.heightScale ?? (b?.heightMeters ? b.heightMeters / 2.0 : 1.0),
    torsoScale: b?.torsoScale ?? b?.widthScale ?? 1.0,
  };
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
  'rebound_jump',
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
  private readonly forearmRightBone: Bone | null = null;
  private readonly calfLeftBone: Bone | null = null;
  private readonly handLeftBone: Bone | null = null;
  private readonly handRightBone: Bone | null = null;
  private readonly gripLeftBone: Bone | null = null;
  private readonly gripRightBone: Bone | null = null;
  private readonly hairGroup = new Group();
  private readonly accessoryGroup = new Group();
  private readonly sleeveRightGroup = new Group();
  private readonly sleeveLeftLegGroup = new Group();
  private readonly wristLeftGroup = new Group();
  private readonly wristRightGroup = new Group();
  private readonly uniformMats: MeshStandardMaterial[] = [];
  private readonly shoeMats: MeshStandardMaterial[] = [];
  private readonly team: 0 | 1;
  private awayFallbackJersey = 'rucker_crimson';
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
    control: PlayerSnapshot['control'],
    loadout?: Partial<EquippedLoadout>,
    awayFallbackJersey = 'rucker_crimson'
  ) {
    this.team = team;
    this.awayFallbackJersey = awayFallbackJersey;
    const dims = getBodyDimensions(bodyType);
    const scaleH = dims.heightScale;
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

    const bones: Record<string, Bone> = {};

    this.modelRoot.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          const cloned = mats.map((m) => {
            const copy = m.clone();
            if (copy instanceof MeshStandardMaterial) {
              if (copy.name.includes('Uniform')) {
                this.uniformMats.push(copy);
              } else if (copy.name.includes('Shoe')) {
                this.shoeMats.push(copy);
              }
            }
            return copy;
          });
          obj.material = Array.isArray(obj.material) ? cloned : cloned[0];
        }
      }
      if (obj instanceof Bone) {
        bones[obj.name] = obj;
      }
    });

    this.headBone = bones.head ?? null;
    this.forearmRightBone = bones.forearm_r ?? null;
    this.calfLeftBone = bones.calf_l ?? null;
    this.handLeftBone = bones.hand_l ?? null;
    this.handRightBone = bones.hand_r ?? null;
    this.gripLeftBone = bones.ball_grip_l ?? null;
    this.gripRightBone = bones.ball_grip_r ?? null;

    if (this.headBone) {
      this.headBone.add(this.hairGroup);
      this.headBone.add(this.accessoryGroup);
    }
    this.forearmRightBone?.add(this.sleeveRightGroup);
    this.calfLeftBone?.add(this.sleeveLeftLegGroup);
    this.handLeftBone?.add(this.wristLeftGroup);
    this.handRightBone?.add(this.wristRightGroup);

    this.applyLoadout(bodyType, loadout);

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

  private clearGroup(g: Group): void {
    while (g.children.length > 0) {
      const child = g.children[0];
      g.remove(child);
      child.traverse((obj) => {
        if (obj instanceof Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            for (const m of obj.material) m.dispose();
          } else {
            obj.material.dispose();
          }
        }
      });
    }
  }

  applyLoadout(bodyType: BodyType, loadout?: Partial<EquippedLoadout>): void {
    const dims = getBodyDimensions(bodyType);
    this.modelRoot.scale.set(dims.widthScale, dims.heightScale, dims.widthScale);

    // 1. Uniform & Shoe Colorways (ensure team 1 always contrasts team 0 kit)
    const jerseyId =
      this.team === 0
        ? (loadout?.jersey ?? skinsData.defaultLoadout.jersey)
        : (loadout?.jersey ?? this.awayFallbackJersey);
    const jerseyDef =
      skinsData.jersey.find((j) => j.id === jerseyId) ?? skinsData.jersey[0];
    const shoeId = loadout?.shoes ?? skinsData.defaultLoadout.shoes;
    const shoeDef = skinsData.shoes.find((s) => s.id === shoeId) ?? skinsData.shoes[0];

    for (const mat of this.uniformMats) {
      mat.color.set(jerseyDef.primary);
    }
    for (const mat of this.shoeMats) {
      mat.color.set(shoeDef.base);
    }

    // 2. Hairstyles attached cleanly onto headBone (local +Y = Up, -X = Face front)
    this.clearGroup(this.hairGroup);
    const hairId = loadout?.hair ?? skinsData.defaultLoadout.hair;
    const hairDef = skinsData.hair.find((h) => h.id === hairId) ?? skinsData.hair[0];
    const hairMat = new MeshStandardMaterial({
      color: hairDef.color,
      roughness: 0.88,
      metalness: 0.04,
    });

    if (hairDef.style === 'afro') {
      const afro = new Mesh(new SphereGeometry(0.118, 12, 10), hairMat);
      afro.position.set(0.012, 0.183, 0);
      this.hairGroup.add(afro);
    } else if (hairDef.style === 'hightop') {
      const top = new Mesh(new CylinderGeometry(0.088, 0.082, 0.095, 10), hairMat);
      top.position.set(0.008, 0.228, 0);
      this.hairGroup.add(top);
    } else if (hairDef.style === 'mohawk') {
      for (let i = 0; i < 4; i += 1) {
        const spike = new Mesh(new CapsuleGeometry(0.024, 0.045, 4, 6), hairMat);
        spike.position.set(-0.02 + i * 0.038, 0.223 - i * 0.014, 0);
        this.hairGroup.add(spike);
      }
    } else if (hairDef.style === 'locs') {
      const bun = new Mesh(new SphereGeometry(0.06, 8, 8), hairMat);
      bun.position.set(0.095, 0.178, 0);
      this.hairGroup.add(bun);
      for (let i = -2; i <= 2; i += 1) {
        const loc = new Mesh(new CapsuleGeometry(0.015, 0.075, 4, 6), hairMat);
        loc.position.set(0.095, 0.108, i * 0.026);
        loc.rotation.z = -0.35;
        this.hairGroup.add(loc);
      }
    } else if (hairDef.style === 'braids') {
      for (let i = -2; i <= 2; i += 1) {
        const row = new Mesh(new CapsuleGeometry(0.016, 0.11, 4, 6), hairMat);
        row.position.set(0.03, 0.203, i * 0.028);
        row.rotation.z = Math.PI * 0.45;
        this.hairGroup.add(row);
      }
    } else if (hairDef.style === 'buzz') {
      const cap = new Mesh(new SphereGeometry(0.096, 10, 8), hairMat);
      cap.position.set(0.008, 0.158, 0);
      cap.scale.set(1.0, 0.72, 0.96);
      this.hairGroup.add(cap);
    }
    // Default 'taper_fade' uses the sculpted + baked barbershop fade directly on HeroBody.

    // 3. Accessories & Compression Sleeves
    this.clearGroup(this.accessoryGroup);
    this.clearGroup(this.sleeveRightGroup);
    this.clearGroup(this.sleeveLeftLegGroup);
    this.clearGroup(this.wristLeftGroup);
    this.clearGroup(this.wristRightGroup);

    const accId = loadout?.accessory ?? skinsData.defaultLoadout.accessory;
    const accDef =
      skinsData.accessory.find((a) => a.id === accId) ?? skinsData.accessory[0];
    const accColor = accDef.color ?? '#f8fafc';

    if (accId === 'headband') {
      const band = new Mesh(
        new TorusGeometry(0.100, 0.015, 8, 18),
        new MeshStandardMaterial({ color: accColor, roughness: 0.75 })
      );
      band.rotation.x = Math.PI * 0.5;
      band.position.set(0.004, 0.183, 0);
      this.accessoryGroup.add(band);
    } else if (accId === 'tinted_shades') {
      const lensMat = new MeshStandardMaterial({
        color: accColor,
        roughness: 0.15,
        metalness: 0.75,
      });
      const visor = new Mesh(new BoxGeometry(0.025, 0.036, 0.145), lensMat);
      visor.position.set(-0.094, 0.154, 0);
      this.accessoryGroup.add(visor);
    } else if (accId === 'arm_sleeve_r') {
      const sleeve = new Mesh(
        new CylinderGeometry(0.056, 0.044, 0.25, 12),
        new MeshStandardMaterial({ color: accColor, roughness: 0.72 })
      );
      sleeve.position.set(0, 0.14, 0);
      this.sleeveRightGroup.add(sleeve);
    } else if (accId === 'leg_sleeve_l') {
      const leg = new Mesh(
        new CylinderGeometry(0.068, 0.052, 0.34, 12),
        new MeshStandardMaterial({ color: accColor, roughness: 0.72 })
      );
      leg.position.set(0, 0.18, 0);
      this.sleeveLeftLegGroup.add(leg);
    } else if (accId === 'wristbands') {
      const wbMat = new MeshStandardMaterial({ color: accColor, roughness: 0.75 });
      const wbL = new Mesh(new CylinderGeometry(0.044, 0.044, 0.06, 10), wbMat);
      const wbR = new Mesh(new CylinderGeometry(0.044, 0.044, 0.06, 10), wbMat.clone());
      wbL.position.set(0, 0.015, 0);
      wbR.position.set(0, 0.015, 0);
      this.wristLeftGroup.add(wbL);
      this.wristRightGroup.add(wbR);
    }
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
        return 'block_jump';
      case 'rebound_jump':
        return 'rebound_jump';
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
          return curr.dribbleHand === 'left' ? 'idle_dribble_l' : 'idle_dribble_r';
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

    // Phase-lock dribbles & shot gather to simulation phase; match jump/locomotion playback speed.
    const activeAction = this.actions.get(this.currentClipName);
    if (activeAction) {
      const clipDur = activeAction.getClip().duration;
      if (
        this.currentClipName === 'idle_dribble_r' ||
        this.currentClipName === 'idle_dribble_l' ||
        this.currentClipName === 'dribble_r' ||
        this.currentClipName === 'dribble_l'
      ) {
        let dp = curr.dribblePhase - prev.dribblePhase;
        if (dp < -0.5) dp += 1;
        if (dp > 0.5) dp -= 1;
        const dPhase = (((prev.dribblePhase + dp * alpha) % 1) + 1) % 1;
        activeAction.timeScale = 0;
        activeAction.time = dPhase * clipDur;
      } else if (this.currentClipName === 'shoot_gather' && curr.shotMeterProgress !== null) {
        activeAction.timeScale = 0;
        activeAction.time = Math.max(0, Math.min(0.999, curr.shotMeterProgress)) * clipDur;
      } else if (this.currentClipName === 'shoot_release') {
        const expected = curr.lastShotType === 'dunk' ? 0.48 : 0.42;
        activeAction.timeScale = clipDur / expected;
      } else if (this.currentClipName === 'block_jump' || this.currentClipName === 'rebound_jump') {
        activeAction.timeScale = clipDur / 0.52;
      } else if (this.currentClipName === 'jog' || this.currentClipName === 'sprint') {
        activeAction.timeScale = Math.max(0.75, Math.min(1.5, speed / 4.2));
      } else {
        activeAction.timeScale = 1.0;
      }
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
