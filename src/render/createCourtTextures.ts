import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from 'three/webgpu';
import skinsData from '../data/skins.json';
import { getBackboardFrontZ, getFreeThrowLineZ, getHalfCourtLineZ } from '../sim/court';
import type { CourtGeometryConfig } from '../sim/types';

export interface CourtPalette {
  skyTop: string;
  skyBottom: string;
  woodBase: string;
  woodAccent: string;
  paintFill: string;
  lineColor: string;
  apronColor: string;
  rimColor: string;
  keyLightColor: string;
  rimLightColor: string;
}

export interface CourtTextures {
  colorMap: CanvasTexture;
  roughnessMap: CanvasTexture;
  ballColorMap: CanvasTexture;
}

function shadeHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '');
  const num = Number.parseInt(clean, 16);
  const r = Math.min(255, Math.max(0, Math.round(((num >> 16) & 255) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(((num >> 8) & 255) * factor)));
  const b = Math.min(255, Math.max(0, Math.round((num & 255) * factor)));
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Generates high-res procedural PBR textures for the glossy maple hardwood floor,
 * exact meter-accurate regulation court lines, and pebbled basketball leather.
 */
export function createCourtTextures(geom: CourtGeometryConfig, palette: CourtPalette): CourtTextures {
  const texW = 2048;
  const texH = 2048;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = texW;
  colorCanvas.height = texH;
  const ctx = colorCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = texW;
  roughCanvas.height = texH;
  const rCtx = roughCanvas.getContext('2d')!;

  const minX = -geom.width * 0.5;
  const maxZ = getHalfCourtLineZ(geom);
  const toPxX = (x: number) => ((x - minX) / geom.width) * texW;
  const toPxZ = (z: number) => ((z - geom.baselineZ) / geom.length) * texH;
  const scaleX = texW / geom.width;
  const scaleZ = texH / geom.length;

  // 1. Base maple hardwood planks running along Z (court length).
  const plankCols = 64;
  const plankPxW = texW / plankCols;
  const plankPxH = 220;

  // Deterministic pseudo-random plank tinting.
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let col = 0; col < plankCols; col += 1) {
    const x = col * plankPxW;
    const offsetY = (col % 3) * (plankPxH * 0.37);
    for (let y = -plankPxH; y < texH + plankPxH; y += plankPxH) {
      const shade = 0.88 + nextRand() * 0.22;
      ctx.fillStyle = shadeHex(palette.woodBase, shade);
      ctx.fillRect(x, y + offsetY, plankPxW, plankPxH);

      // Subtle roughness variation per plank (glossy varnish ~ 0.22–0.36).
      const roughVal = Math.round((0.24 + nextRand() * 0.14) * 255);
      rCtx.fillStyle = `rgb(${roughVal}, ${roughVal}, ${roughVal})`;
      rCtx.fillRect(x, y + offsetY, plankPxW, plankPxH);

      // Wood grain streaks.
      ctx.fillStyle = shadeHex(palette.woodAccent, shade * 0.92);
      ctx.globalAlpha = 0.14;
      for (let g = 0; g < 4; g += 1) {
        const gx = x + (g + 0.3) * (plankPxW / 4);
        ctx.fillRect(gx, y + offsetY, 1.5, plankPxH);
      }
      ctx.globalAlpha = 1.0;

      // Plank seams.
      ctx.strokeStyle = 'rgba(42, 22, 8, 0.28)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x, y + offsetY, plankPxW, plankPxH);
    }
  }

  // 2. Painted key / lane & center circle accent.
  const boardFrontZ = getBackboardFrontZ(geom);
  const ftZ = getFreeThrowLineZ(geom);
  const halfPaintW = geom.paintWidth * 0.5;

  ctx.fillStyle = palette.paintFill;
  ctx.globalAlpha = 0.88;
  ctx.fillRect(
    toPxX(-halfPaintW),
    toPxZ(geom.baselineZ),
    geom.paintWidth * scaleX,
    (ftZ - geom.baselineZ) * scaleZ
  );
  ctx.globalAlpha = 1.0;

  // Slightly satin paint roughness on the key.
  rCtx.fillStyle = 'rgb(112, 112, 112)';
  rCtx.fillRect(
    toPxX(-halfPaintW),
    toPxZ(geom.baselineZ),
    geom.paintWidth * scaleX,
    (ftZ - geom.baselineZ) * scaleZ
  );

  // Subtle center Hardwood crest near half-court line.
  ctx.save();
  ctx.translate(toPxX(0), toPxZ(maxZ));
  ctx.beginPath();
  ctx.ellipse(0, 0, 1.8 * scaleX, 1.8 * scaleZ, 0, 0, Math.PI * 2);
  ctx.fillStyle = palette.paintFill;
  ctx.globalAlpha = 0.9;
  ctx.fill();
  ctx.globalAlpha = 1.0;
  ctx.lineWidth = 0.06 * scaleX;
  ctx.strokeStyle = palette.lineColor;
  ctx.stroke();

  ctx.fillStyle = palette.lineColor;
  ctx.font = 'bold 74px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('HARDWOOD', 0, -48);
  ctx.restore();

  // 3. Crisp regulation white court markings.
  const linePx = Math.max(4, 0.055 * scaleX);
  ctx.strokeStyle = palette.lineColor;
  ctx.lineWidth = linePx;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  rCtx.strokeStyle = 'rgb(138, 138, 138)';
  rCtx.lineWidth = linePx;

  const strokeBoth = (drawFn: (c: CanvasRenderingContext2D) => void) => {
    drawFn(ctx);
    drawFn(rCtx);
  };

  // Outer boundary lines (baseline, sidelines, half-court).
  strokeBoth((c) => {
    c.strokeRect(
      linePx * 0.5,
      linePx * 0.5,
      texW - linePx,
      texH - linePx
    );
  });

  // Paint outline.
  strokeBoth((c) => {
    c.strokeRect(
      toPxX(-halfPaintW),
      toPxZ(geom.baselineZ),
      geom.paintWidth * scaleX,
      (ftZ - geom.baselineZ) * scaleZ
    );
  });

  // Free-throw circle (radius 1.80 m).
  strokeBoth((c) => {
    c.beginPath();
    c.ellipse(toPxX(0), toPxZ(ftZ), 1.8 * scaleX, 1.8 * scaleZ, 0, 0, Math.PI);
    c.stroke();
  });

  // Dashed upper free-throw semi-circle.
  ctx.save();
  ctx.setLineDash([18, 16]);
  ctx.beginPath();
  ctx.ellipse(toPxX(0), toPxZ(ftZ), 1.8 * scaleX, 1.8 * scaleZ, 0, Math.PI, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Restricted area arc (1.25 m radius centered under rim).
  strokeBoth((c) => {
    c.beginPath();
    c.ellipse(toPxX(0), toPxZ(0), 1.25 * scaleX, 1.25 * scaleZ, 0, 0, Math.PI);
    c.stroke();
  });

  // Three-point line: straight corner segments + 6.75 m arc.
  const cornerArcZ = Math.sqrt(
    Math.max(0, geom.threePointRadius * geom.threePointRadius - geom.threePointCornerX * geom.threePointCornerX)
  );
  const startAngle = Math.atan2(cornerArcZ, geom.threePointCornerX);
  const endAngle = Math.PI - startAngle;

  strokeBoth((c) => {
    c.beginPath();
    c.moveTo(toPxX(-geom.threePointCornerX), toPxZ(geom.baselineZ));
    c.lineTo(toPxX(-geom.threePointCornerX), toPxZ(cornerArcZ));
    c.ellipse(
      toPxX(0),
      toPxZ(0),
      geom.threePointRadius * scaleX,
      geom.threePointRadius * scaleZ,
      0,
      endAngle,
      startAngle,
      true
    );
    c.lineTo(toPxX(geom.threePointCornerX), toPxZ(geom.baselineZ));
    c.stroke();
  });

  // Backboard projection dash tick marks on the lane.
  const tickZs = [boardFrontZ + 1.75, boardFrontZ + 2.65, boardFrontZ + 3.55];
  strokeBoth((c) => {
    for (const tz of tickZs) {
      c.beginPath();
      c.moveTo(toPxX(-halfPaintW - 0.14), toPxZ(tz));
      c.lineTo(toPxX(-halfPaintW), toPxZ(tz));
      c.moveTo(toPxX(halfPaintW), toPxZ(tz));
      c.lineTo(toPxX(halfPaintW + 0.14), toPxZ(tz));
      c.stroke();
    }
  });

  const colorMap = new CanvasTexture(colorCanvas);
  colorMap.colorSpace = SRGBColorSpace;
  colorMap.minFilter = LinearMipmapLinearFilter;
  colorMap.magFilter = LinearFilter;
  colorMap.anisotropy = 8;

  const roughnessMap = new CanvasTexture(roughCanvas);
  roughnessMap.minFilter = LinearMipmapLinearFilter;
  roughnessMap.magFilter = LinearFilter;
  roughnessMap.anisotropy = 8;

  const ballColorMap = createBallTexture('pro_orange');

  return { colorMap, roughnessMap, ballColorMap };
}

export function createBallTexture(ballSkinId = 'pro_orange'): CanvasTexture {
  const skin =
    skinsData.ball.find((b) => b.id === ballSkinId) ?? skinsData.ball[0];
  const ballCanvas = document.createElement('canvas');
  ballCanvas.width = 512;
  ballCanvas.height = 256;
  const bCtx = ballCanvas.getContext('2d')!;
  bCtx.fillStyle = skin.base;
  bCtx.fillRect(0, 0, 512, 256);

  if (ballSkinId === 'sunset_wave') {
    const grad = bCtx.createLinearGradient(0, 0, 512, 256);
    grad.addColorStop(0, '#0ea5e9');
    grad.addColorStop(0.5, '#ec4899');
    grad.addColorStop(1, '#f59e0b');
    bCtx.fillStyle = grad;
    bCtx.fillRect(0, 0, 512, 256);
  } else if (ballSkinId === 'hardwood_gold') {
    const grad = bCtx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#ca8a04');
    grad.addColorStop(0.5, '#facc15');
    grad.addColorStop(1, '#a16207');
    bCtx.fillStyle = grad;
    bCtx.fillRect(0, 0, 512, 256);
  }

  bCtx.fillStyle = 'rgba(20, 14, 10, 0.22)';
  for (let y = 2; y < 256; y += 6) {
    for (let x = 2; x < 512; x += 6) {
      bCtx.fillRect(x + ((y / 6) % 2) * 3, y, 2, 2);
    }
  }

  bCtx.strokeStyle = skin.seam;
  bCtx.lineWidth = 6;
  bCtx.beginPath();
  bCtx.moveTo(0, 128);
  bCtx.lineTo(512, 128);
  bCtx.moveTo(128, 0);
  bCtx.lineTo(128, 256);
  bCtx.moveTo(384, 0);
  bCtx.lineTo(384, 256);
  bCtx.stroke();

  bCtx.beginPath();
  bCtx.moveTo(0, 56);
  bCtx.bezierCurveTo(128, 16, 384, 16, 512, 56);
  bCtx.moveTo(0, 200);
  bCtx.bezierCurveTo(128, 240, 384, 240, 512, 200);
  bCtx.stroke();

  const tex = new CanvasTexture(ballCanvas);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  return tex;
}
