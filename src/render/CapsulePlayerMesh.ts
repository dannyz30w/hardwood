import {
  BoxGeometry,
  CapsuleGeometry,
  CircleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RingGeometry,
  SphereGeometry,
} from 'three/webgpu';
import skinsData from '../data/skins.json';
import type { BodyType, PlayerSnapshot } from '../sim/types';

function getBodyDimensions(bodyType: BodyType): { height: number; widthScale: number } {
  const b = (skinsData.bodyTypes as Record<BodyType, { heightMeters: number; widthScale: number }>)[
    bodyType
  ];
  return { height: b?.heightMeters ?? 1.98, widthScale: b?.widthScale ?? 1.0 };
}

/**
 * Stylized articulated graybox capsule character for M1/M2 gameplay feel:
 * - Scaled cleanly by bodyType (guard/wing/big)
 * - Articulated upper/lower torso, head visor, L/R arms & legs
 * - Contact shadow disc, player indicator ring, and On-Fire aura ring
 */
export class CapsulePlayerMesh {
  readonly root = new Group();
  private readonly bodyPivot = new Group();
  private readonly torsoMesh: Mesh;
  private readonly headGroup = new Group();
  private readonly leftArmPivot = new Group();
  private readonly rightArmPivot = new Group();
  private readonly leftLegPivot = new Group();
  private readonly rightLegPivot = new Group();
  private readonly ringMesh: Mesh;
  private readonly fireRingMesh: Mesh;
  private readonly shadowMesh: Mesh;
  private readonly stripeMat: MeshStandardMaterial;
  private readonly ringMat: MeshBasicMaterial;
  private readonly fireMat: MeshBasicMaterial;

  private readonly scaleH: number;
  private readonly scaleW: number;

  constructor(slotId: number, team: 0 | 1, bodyType: BodyType, control: PlayerSnapshot['control']) {
    const dims = getBodyDimensions(bodyType);
    this.scaleH = dims.height / 1.98;
    this.scaleW = dims.widthScale;

    // Grounded contact shadow.
    const shadowGeo = new CircleGeometry(0.42 * this.scaleW, 24);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new MeshBasicMaterial({
      color: 0x050811,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    this.shadowMesh = new Mesh(shadowGeo, shadowMat);
    this.shadowMesh.position.y = 0.008;
    this.root.add(this.shadowMesh);

    // Player identification ring on floor.
    const ringColor =
      control === 'human_kb1'
        ? 0x38bdf8
        : control === 'human_kb2'
          ? 0xff5a1f
          : team === 0
            ? 0x60a5fa
            : 0xfb7185;
    const ringGeo = new RingGeometry(0.41 * this.scaleW, 0.50 * this.scaleW, 28);
    ringGeo.rotateX(-Math.PI / 2);
    this.ringMat = new MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.ringMesh = new Mesh(ringGeo, this.ringMat);
    this.ringMesh.position.y = 0.011;
    this.root.add(this.ringMesh);

    // On-Fire amber aura ring.
    const fireGeo = new RingGeometry(0.52 * this.scaleW, 0.65 * this.scaleW, 28);
    fireGeo.rotateX(-Math.PI / 2);
    this.fireMat = new MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    this.fireRingMesh = new Mesh(fireGeo, this.fireMat);
    this.fireRingMesh.position.y = 0.013;
    this.fireRingMesh.visible = false;
    this.root.add(this.fireRingMesh);

    // Articulated body pivot (scales by bodyType).
    this.bodyPivot.scale.set(this.scaleW, this.scaleH, this.scaleW);
    this.root.add(this.bodyPivot);

    const capsuleBaseMat = new MeshStandardMaterial({
      color: team === 0 ? 0xdbeafe : 0x334155,
      roughness: 0.52,
      metalness: 0.06,
    });
    this.stripeMat = new MeshStandardMaterial({
      color: team === 0 ? 0x2563eb : 0xe11d48,
      roughness: 0.42,
      metalness: 0.1,
    });
    const limbMat = new MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.55,
      metalness: 0.05,
    });
    const sneakerMat = new MeshStandardMaterial({
      color: team === 0 ? 0x38bdf8 : 0xf97316,
      roughness: 0.45,
      metalness: 0.1,
    });

    // Legs (pivoted at hip y = 0.88).
    const legGeo = new CapsuleGeometry(0.09, 0.54, 6, 12);
    const shoeGeo = new BoxGeometry(0.14, 0.10, 0.28);

    const lLeg = new Mesh(legGeo, limbMat);
    lLeg.position.y = -0.34;
    lLeg.castShadow = true;
    const lShoe = new Mesh(shoeGeo, sneakerMat);
    lShoe.position.set(0, -0.82, 0.05);
    lShoe.castShadow = true;
    this.leftLegPivot.position.set(-0.14, 0.88, 0);
    this.leftLegPivot.add(lLeg, lShoe);

    const rLeg = new Mesh(legGeo, limbMat);
    rLeg.position.y = -0.34;
    rLeg.castShadow = true;
    const rShoe = new Mesh(shoeGeo, sneakerMat);
    rShoe.position.set(0, -0.82, 0.05);
    rShoe.castShadow = true;
    this.rightLegPivot.position.set(0.14, 0.88, 0);
    this.rightLegPivot.add(rLeg, rShoe);

    this.bodyPivot.add(this.leftLegPivot, this.rightLegPivot);

    // Torso capsule + team jersey chest stripe.
    const torsoGeo = new CapsuleGeometry(0.22, 0.46, 8, 16);
    this.torsoMesh = new Mesh(torsoGeo, capsuleBaseMat);
    this.torsoMesh.position.y = 1.24;
    this.torsoMesh.castShadow = true;
    this.bodyPivot.add(this.torsoMesh);

    const bibGeo = new CylinderGeometry(0.232, 0.225, 0.36, 16);
    const bibMesh = new Mesh(bibGeo, this.stripeMat);
    bibMesh.position.y = 1.26;
    bibMesh.castShadow = true;
    this.bodyPivot.add(bibMesh);

    // Head + directional visor so facing is unmistakable from high camera.
    const headGeo = new SphereGeometry(0.155, 16, 14);
    const headMesh = new Mesh(headGeo, limbMat);
    headMesh.castShadow = true;
    const visorGeo = new BoxGeometry(0.21, 0.055, 0.09);
    const visorMesh = new Mesh(visorGeo, new MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2 }));
    visorMesh.position.set(0, 0.02, 0.13);
    const headbandMesh = new Mesh(
      new CylinderGeometry(0.16, 0.16, 0.045, 16),
      this.stripeMat
    );
    headbandMesh.position.y = 0.07;
    this.headGroup.position.set(0, 1.74, 0);
    this.headGroup.add(headMesh, visorMesh, headbandMesh);
    this.bodyPivot.add(this.headGroup);

    // Arms (pivoted at shoulders y = 1.48).
    const armGeo = new CapsuleGeometry(0.068, 0.44, 6, 10);
    const lArm = new Mesh(armGeo, limbMat);
    lArm.position.y = -0.24;
    lArm.castShadow = true;
    this.leftArmPivot.position.set(-0.29, 1.48, 0);
    this.leftArmPivot.add(lArm);

    const rArm = new Mesh(armGeo, limbMat);
    rArm.position.y = -0.24;
    rArm.castShadow = true;
    this.rightArmPivot.position.set(0.29, 1.48, 0);
    this.rightArmPivot.add(rArm);

    this.bodyPivot.add(this.leftArmPivot, this.rightArmPivot);
    this.root.name = `capsule_player_${slotId}`;
  }

  update(prev: PlayerSnapshot, curr: PlayerSnapshot, alpha: number, timeSec: number): void {
    const x = prev.position.x + (curr.position.x - prev.position.x) * alpha;
    const z = prev.position.z + (curr.position.z - prev.position.z) * alpha;
    const jumpY = prev.jumpY + (curr.jumpY - prev.jumpY) * alpha;

    this.root.position.set(x, 0, z);
    this.bodyPivot.position.y = jumpY;

    // Shortest-angle yaw lerp.
    let diff = curr.facingYaw - prev.facingYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.bodyPivot.rotation.y = prev.facingYaw + diff * alpha;

    // Contact shadow shrinks slightly with jump height.
    const shadowScale = Math.max(0.55, 1 - jumpY * 0.35);
    this.shadowMesh.scale.set(shadowScale, shadowScale, shadowScale);

    // On-Fire aura pulse.
    if (curr.onFire) {
      this.fireRingMesh.visible = true;
      const pulse = 0.55 + Math.sin(timeSec * 12) * 0.25;
      this.fireMat.opacity = pulse;
      const s = 1 + Math.sin(timeSec * 10) * 0.08;
      this.fireRingMesh.scale.set(s, s, s);
    } else {
      this.fireRingMesh.visible = false;
    }

    // Procedural animation pose layers driven by actionState & velocity.
    const speed = Math.hypot(curr.velocity.x, curr.velocity.z);
    const stride = speed > 0.25 ? Math.sin(timeSec * (8 + speed * 1.4)) * Math.min(0.65, speed * 0.1) : 0;

    this.leftLegPivot.rotation.x = stride;
    this.rightLegPivot.rotation.x = -stride;

    // Reset body lean/twist defaults.
    this.bodyPivot.rotation.x = Math.min(0.18, speed * 0.022);
    this.bodyPivot.rotation.z = 0;

    if (curr.actionState === 'shoot_gather' || curr.actionState === 'shoot_release' || curr.actionState === 'pump_fake') {
      const raise = curr.actionState === 'shoot_release' ? -2.65 : -2.15;
      this.leftArmPivot.rotation.x = raise;
      this.rightArmPivot.rotation.x = raise;
      this.leftArmPivot.rotation.z = 0.18;
      this.rightArmPivot.rotation.z = -0.18;
    } else if (curr.actionState === 'block_jump' || curr.actionState === 'rebound_jump') {
      this.leftArmPivot.rotation.x = -2.85;
      this.rightArmPivot.rotation.x = -2.85;
      this.leftArmPivot.rotation.z = 0.12;
      this.rightArmPivot.rotation.z = -0.12;
    } else if (curr.actionState === 'steal_swipe') {
      this.rightArmPivot.rotation.x = -1.45;
      this.leftArmPivot.rotation.x = 0.4;
      this.bodyPivot.rotation.x = 0.25;
    } else if (curr.actionState === 'stumble') {
      this.bodyPivot.rotation.z = Math.sin(timeSec * 18) * 0.32;
      this.leftArmPivot.rotation.z = 0.7;
      this.rightArmPivot.rotation.z = -0.7;
    } else if (curr.actionState === 'dribble_move') {
      this.bodyPivot.rotation.x = 0.22;
      const twist = curr.dribbleMoveType === 'spin' ? Math.PI * 2 * (1 - curr.actionTimer * 2.5) : 0;
      this.bodyPivot.rotation.y += twist;
      this.leftArmPivot.rotation.x = -0.6;
      this.rightArmPivot.rotation.x = -0.6;
    } else if (curr.hasBall) {
      // Dribble arm pump synced to dribblePhase.
      const bounce = Math.sin(curr.dribblePhase * Math.PI) * 0.45;
      if (curr.dribbleHand === 'right') {
        this.rightArmPivot.rotation.x = -0.75 + bounce;
        this.leftArmPivot.rotation.x = -0.35 - stride * 0.4;
      } else {
        this.leftArmPivot.rotation.x = -0.75 + bounce;
        this.rightArmPivot.rotation.x = -0.35 + stride * 0.4;
      }
      this.leftArmPivot.rotation.z = 0.16;
      this.rightArmPivot.rotation.z = -0.16;
    } else {
      // Off-ball / defensive stance arms.
      this.leftArmPivot.rotation.x = -0.4 - stride * 0.5;
      this.rightArmPivot.rotation.x = -0.4 + stride * 0.5;
      this.leftArmPivot.rotation.z = 0.25;
      this.rightArmPivot.rotation.z = -0.25;
    }
  }

  dispose(): void {
    this.root.traverse((obj) => {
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
