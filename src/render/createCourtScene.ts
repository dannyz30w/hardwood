import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TorusGeometry,
} from 'three/webgpu';
import { getBackboardFrontZ } from '../sim/court';
import type { CourtGeometryConfig, TuningConfig } from '../sim/types';
import { createCourtTextures, type CourtPalette } from './createCourtTextures';
import { VerletNet } from './VerletNet';

export interface CourtSceneObjects {
  root: Group;
  ballMesh: Mesh;
  rimGroup: Group;
  verletNet: VerletNet;
  arenaMount: Group;
  fallbackInfra: Group;
  skyMesh: Mesh;
  courtMaterial: MeshStandardMaterial;
  keyLight: DirectionalLight;
  hemiLight: HemisphereLight;
  rimLight: DirectionalLight;
  dispose: () => void;
}

function buildGlowSpriteTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0.0, 'rgba(255, 240, 200, 0.95)');
  grad.addColorStop(0.32, 'rgba(255, 205, 130, 0.35)');
  grad.addColorStop(1.0, 'rgba(255, 180, 90, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function buildSkyDomeTexture(skyTop: string, skyBottom: string): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, skyTop);
  grad.addColorStop(0.56, skyBottom);
  grad.addColorStop(0.76, '#2a2232');
  grad.addColorStop(1.0, '#090c14');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 256);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/**
 * Builds the M0 regulation half-court, stanchion, tempered-glass backboard,
 * powder-coated rim, net placeholder, basketball, and warm-key/cool-rim lighting.
 */
export function createCourtScene(
  geom: CourtGeometryConfig,
  palette: CourtPalette,
  tuning: TuningConfig
): CourtSceneObjects {
  const root = new Group();
  const textures = createCourtTextures(geom, palette);

  // 0. Atmospheric Gradient Sky Dome + Stadium Floodlight Glow Halos
  const skyTex = buildSkyDomeTexture(palette.skyTop, palette.skyBottom);
  const skyMat = new MeshBasicMaterial({
    map: skyTex,
    side: BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyMesh = new Mesh(new SphereGeometry(88, 24, 16), skyMat);
  skyMesh.position.set(0, 2, geom.baselineZ + geom.length * 0.5);
  root.add(skyMesh);

  // Arena GLB mount container & fallback M0 geometry group
  const arenaMount = new Group();
  arenaMount.name = 'arena_glb_mount';
  root.add(arenaMount);

  const fallbackInfra = new Group();
  fallbackInfra.name = 'fallback_infra';
  root.add(fallbackInfra);

  // 1. Court apron / urban asphalt surround (80x80m under fence & skyline).
  const apronGeo = new PlaneGeometry(80, 80);
  apronGeo.rotateX(-Math.PI / 2);
  const apronMat = new MeshStandardMaterial({
    color: new Color(palette.apronColor),
    roughness: 0.86,
    metalness: 0.04,
  });
  const apronMesh = new Mesh(apronGeo, apronMat);
  apronMesh.position.set(0, -0.006, geom.baselineZ + geom.length * 0.5);
  apronMesh.receiveShadow = true;
  root.add(apronMesh);

  // 2. Regulation glossy hardwood playing surface.
  const floorGeo = new PlaneGeometry(geom.width, geom.length);
  floorGeo.rotateX(-Math.PI / 2);
  const courtMaterial = new MeshStandardMaterial({
    map: textures.colorMap,
    roughnessMap: textures.roughnessMap,
    roughness: tuning.courtRoughness,
    metalness: 0.06,
    envMapIntensity: 1.25,
  });
  const floorMesh = new Mesh(floorGeo, courtMaterial);
  floorMesh.position.set(0, 0, geom.baselineZ + geom.length * 0.5);
  floorMesh.receiveShadow = true;
  root.add(floorMesh);

  // 3. Hoop stanchion, boom arm, tempered-glass backboard, rim & net placeholder.
  const hoopGroup = new Group();
  const steelMat = new MeshStandardMaterial({
    color: 0x1c222d,
    roughness: 0.42,
    metalness: 0.78,
  });
  const padMat = new MeshStandardMaterial({
    color: new Color(palette.paintFill),
    roughness: 0.7,
    metalness: 0.05,
  });
  const boardFrontZ = getBackboardFrontZ(geom);
  const postZ = geom.baselineZ - 0.85;

  // Main vertical stanchion behind baseline (fallback until arena GLB loads).
  const postGeo = new BoxGeometry(0.22, 3.65, 0.22);
  const postMesh = new Mesh(postGeo, steelMat);
  postMesh.position.set(0, 1.825, postZ);
  postMesh.castShadow = true;
  postMesh.receiveShadow = true;
  fallbackInfra.add(postMesh);

  // Safety pad on lower stanchion.
  const padGeo = new BoxGeometry(0.32, 2.0, 0.32);
  const padMesh = new Mesh(padGeo, padMat);
  padMesh.position.set(0, 1.0, postZ);
  padMesh.castShadow = true;
  fallbackInfra.add(padMesh);

  // Horizontal extension arm from stanchion to backboard spine.
  const armLen = Math.abs(boardFrontZ - postZ);
  const armGeo = new BoxGeometry(0.18, 0.18, armLen);
  const armMesh = new Mesh(armGeo, steelMat);
  armMesh.position.set(0, 3.45, (postZ + boardFrontZ) * 0.5 - 0.04);
  armMesh.castShadow = true;
  fallbackInfra.add(armMesh);

  // Tempered glass backboard (1.83 x 1.07 m).
  const boardCenterY = geom.backboardBottomY + geom.backboardHeight * 0.5;
  const boardCenterZ = boardFrontZ - geom.backboardThickness * 0.5;
  const boardGeo = new BoxGeometry(
    geom.backboardWidth,
    geom.backboardHeight,
    geom.backboardThickness
  );
  const glassMat = new MeshStandardMaterial({
    color: 0xdbeafe,
    roughness: 0.08,
    metalness: 0.15,
    transparent: true,
    opacity: 0.36,
  });
  const boardMesh = new Mesh(boardGeo, glassMat);
  boardMesh.position.set(0, boardCenterY, boardCenterZ);
  boardMesh.castShadow = true;
  hoopGroup.add(boardMesh);

  // Backboard white outer border & shooter's square (4 thin bars each).
  const whiteMat = new MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.35,
    metalness: 0.1,
  });
  const addRectOutline = (w: number, h: number, yCenter: number, barW: number, z: number) => {
    const topBar = new Mesh(new BoxGeometry(w, barW, 0.012), whiteMat);
    topBar.position.set(0, yCenter + h * 0.5 - barW * 0.5, z);
    const botBar = new Mesh(new BoxGeometry(w, barW, 0.012), whiteMat);
    botBar.position.set(0, yCenter - h * 0.5 + barW * 0.5, z);
    const leftBar = new Mesh(new BoxGeometry(barW, h, 0.012), whiteMat);
    leftBar.position.set(-w * 0.5 + barW * 0.5, yCenter, z);
    const rightBar = new Mesh(new BoxGeometry(barW, h, 0.012), whiteMat);
    rightBar.position.set(w * 0.5 - barW * 0.5, yCenter, z);
    hoopGroup.add(topBar, botBar, leftBar, rightBar);
  };
  addRectOutline(geom.backboardWidth, geom.backboardHeight, boardCenterY, 0.04, boardFrontZ + 0.004);
  addRectOutline(0.59, 0.45, geom.rimHeight + 0.225, 0.032, boardFrontZ + 0.006);

  // Rim mounting plate & neck.
  const neckLen = Math.max(0.05, Math.abs(boardFrontZ) - geom.rimRadius);
  const neckMesh = new Mesh(new BoxGeometry(0.11, 0.08, neckLen), new MeshStandardMaterial({
    color: new Color(palette.rimColor),
    roughness: 0.35,
    metalness: 0.55,
  }));
  neckMesh.position.set(0, geom.rimHeight, boardFrontZ + neckLen * 0.5);
  hoopGroup.add(neckMesh);

  // Regulation rim torus + net wrapped in rimGroup so rimShake tilts it cleanly.
  const rimGroup = new Group();
  rimGroup.position.set(0, geom.rimHeight, 0);

  const rimGeo = new TorusGeometry(geom.rimRadius, geom.rimTubeRadius, 14, 36);
  rimGeo.rotateX(Math.PI / 2);
  const rimMat = new MeshStandardMaterial({
    color: new Color(palette.rimColor),
    roughness: 0.28,
    metalness: 0.6,
  });
  const rimMesh = new Mesh(rimGeo, rimMat);
  rimMesh.castShadow = true;
  rimGroup.add(rimMesh);

  // Real-time ball-coupled Verlet physics net suspended from rimGroup.
  const verletNet = new VerletNet(geom.rimRadius);
  rimGroup.add(verletNet.mesh);
  hoopGroup.add(rimGroup);

  root.add(hoopGroup);

  // 4. Basketball mesh (diameter 0.24 m -> radius 0.12 m).
  const ballGeo = new SphereGeometry(tuning.ballRadius, 32, 24);
  const ballMat = new MeshStandardMaterial({
    map: textures.ballColorMap,
    roughness: 0.58,
    metalness: 0.04,
  });
  const ballMesh = new Mesh(ballGeo, ballMat);
  ballMesh.castShadow = true;
  ballMesh.position.set(0, geom.rimHeight + 1.0, 0);
  root.add(ballMesh);

  // 5. Fallback floodlight poles + soft radial sprite stadium halos
  const glowTex = buildGlowSpriteTexture();
  const haloMat = new SpriteMaterial({
    map: glowTex,
    color: new Color(palette.keyLightColor),
    transparent: true,
    opacity: 0.55,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  const glowPositions: Array<[number, number]> = [
    [-8.15, -1.8],
    [8.15, -1.8],
    [-8.15, 12.35],
    [8.15, 12.35],
  ];
  for (const [gx, gz] of glowPositions) {
    const halo = new Sprite(haloMat);
    halo.position.set(gx, 8.28, gz);
    halo.scale.set(2.4, 2.4, 1);
    root.add(halo);
  }

  const polePositions: Array<[number, number]> = [
    [-8.6, -1.8],
    [8.6, -1.8],
    [-8.6, 12.6],
    [8.6, 12.6],
  ];
  const poleGeo = new CylinderGeometry(0.08, 0.11, 7.6, 10);
  const lampMat = new MeshStandardMaterial({
    color: 0xfff3d6,
    emissive: new Color(0xffdfa8),
    emissiveIntensity: 1.6,
    roughness: 0.2,
  });
  for (const [px, pz] of polePositions) {
    const pole = new Mesh(poleGeo, steelMat);
    pole.position.set(px, 3.8, pz);
    pole.castShadow = true;
    fallbackInfra.add(pole);

    const head = new Mesh(new BoxGeometry(0.8, 0.22, 0.35), lampMat);
    head.position.set(px * 0.96, 7.55, pz);
    head.lookAt(0, 0, 4);
    fallbackInfra.add(head);
  }

  // 6. Lighting: warm key directional shadow light + cool rim backlight + hemisphere fill.
  const hemiLight = new HemisphereLight(
    new Color(palette.rimLightColor),
    new Color('#261d17'),
    tuning.ambientIntensity
  );
  root.add(hemiLight);

  const keyLight = new DirectionalLight(new Color(palette.keyLightColor), tuning.keyLightIntensity);
  keyLight.position.set(8.5, 14.5, 10.5);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.width = 1024;
  keyLight.shadow.mapSize.height = 1024;
  keyLight.shadow.camera.near = 2;
  keyLight.shadow.camera.far = 36;
  keyLight.shadow.camera.left = -11;
  keyLight.shadow.camera.right = 11;
  keyLight.shadow.camera.top = 11;
  keyLight.shadow.camera.bottom = -11;
  keyLight.shadow.bias = -0.0005;
  keyLight.target.position.set(0, 0, 4.5);
  root.add(keyLight);
  root.add(keyLight.target);

  const rimLight = new DirectionalLight(new Color(palette.rimLightColor), 1.35);
  rimLight.position.set(-9.0, 7.5, -8.5);
  rimLight.target.position.set(0, 1.5, 3.5);
  root.add(rimLight);
  root.add(rimLight.target);

  const dispose = () => {
    verletNet.dispose();
    skyTex.dispose();
    glowTex.dispose();
    haloMat.dispose();
    textures.colorMap.dispose();
    textures.roughnessMap.dispose();
    textures.ballColorMap.dispose();
    root.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) m.dispose();
        } else {
          obj.material.dispose();
        }
      }
    });
  };

  return {
    root,
    ballMesh,
    rimGroup,
    verletNet,
    arenaMount,
    fallbackInfra,
    skyMesh,
    courtMaterial,
    keyLight,
    hemiLight,
    rimLight,
    dispose,
  };
}
