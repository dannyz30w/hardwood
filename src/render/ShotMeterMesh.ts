import { Color, Group, Mesh, MeshBasicMaterial, RingGeometry } from 'three/webgpu';
import type { PlayerSnapshot, TimingGrade } from '../sim/types';

/**
 * Grounded curved timing arc at the shooter's feet showing release progress
 * and the dynamic green window (with colorblind-safe palette support).
 */
export class ShotMeterMesh {
  readonly root = new Group();
  private readonly bgMesh: Mesh;
  private greenMesh: Mesh;
  private fillMesh: Mesh;
  private readonly greenMat: MeshBasicMaterial;
  private readonly fillMat: MeshBasicMaterial;

  private lastGreenStart = -1;
  private lastGreenEnd = -1;
  private flashTimerSec = 0;
  private colorblind = false;

  private readonly innerR = 0.64;
  private readonly outerR = 0.78;
  private readonly arcSpan = Math.PI * 1.15;
  private readonly startAngle = Math.PI * 0.5 - (Math.PI * 1.15) * 0.5;

  constructor() {
    this.root.visible = false;
    this.root.position.y = 0.018;

    const bgGeo = new RingGeometry(this.innerR, this.outerR, 36, 1, this.startAngle, this.arcSpan);
    bgGeo.rotateX(-Math.PI / 2);
    this.bgMesh = new Mesh(
      bgGeo,
      new MeshBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.75, depthWrite: false })
    );
    this.root.add(this.bgMesh);

    this.greenMat = new MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.greenMesh = new Mesh(
      this.createSubArc(0.65, 0.8),
      this.greenMat
    );
    this.root.add(this.greenMesh);

    this.fillMat = new MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.fillMesh = new Mesh(
      this.createSubArc(0, 0.05),
      this.fillMat
    );
    this.root.add(this.fillMesh);
  }

  setColorblind(enabled: boolean): void {
    this.colorblind = enabled;
  }

  update(player: PlayerSnapshot, dtSec: number): void {
    this.root.position.set(player.position.x, 0.018, player.position.z);

    if (player.actionState === 'shoot_gather' && player.shotMeterProgress !== null) {
      this.root.visible = true;
      this.flashTimerSec = 0.45;
      this.syncGreenSegment(player.shotMeterGreenStart, player.shotMeterGreenEnd);
      this.syncFillSegment(Math.max(0.02, player.shotMeterProgress));
      this.fillMat.color.setHex(0xffffff);
      this.greenMat.color.setHex(this.colorblind ? 0x38bdf8 : 0x22c55e);
      return;
    }

    if (this.flashTimerSec > 0 && player.lastTimingGrade !== null) {
      this.flashTimerSec -= dtSec;
      this.root.visible = true;
      this.fillMat.color.copy(this.colorForGrade(player.lastTimingGrade));
      return;
    }

    this.root.visible = false;
  }

  private colorForGrade(grade: TimingGrade): Color {
    if (grade === 'Perfect') return new Color(this.colorblind ? 0x38bdf8 : 0x22c55e);
    if (grade === 'Good') return new Color(0xfacc15);
    return new Color(0xf97316);
  }

  private syncGreenSegment(startFrac: number, endFrac: number): void {
    if (
      Math.abs(startFrac - this.lastGreenStart) < 0.005 &&
      Math.abs(endFrac - this.lastGreenEnd) < 0.005
    ) {
      return;
    }
    this.lastGreenStart = startFrac;
    this.lastGreenEnd = endFrac;
    this.greenMesh.geometry.dispose();
    this.greenMesh.geometry = this.createSubArc(startFrac, endFrac);
  }

  private syncFillSegment(progress: number): void {
    this.fillMesh.geometry.dispose();
    this.fillMesh.geometry = this.createSubArc(0, Math.min(1, progress));
  }

  private createSubArc(fracStart: number, fracEnd: number): RingGeometry {
    const a0 = this.startAngle + fracStart * this.arcSpan;
    const len = Math.max(0.02, (fracEnd - fracStart) * this.arcSpan);
    const geo = new RingGeometry(this.innerR + 0.015, this.outerR - 0.015, 24, 1, a0, len);
    geo.rotateX(-Math.PI / 2);
    return geo;
  }

  dispose(): void {
    this.bgMesh.geometry.dispose();
    (this.bgMesh.material as MeshBasicMaterial).dispose();
    this.greenMesh.geometry.dispose();
    this.greenMat.dispose();
    this.fillMesh.geometry.dispose();
    this.fillMat.dispose();
  }
}
