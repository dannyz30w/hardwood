import fs from 'node:fs';
import path from 'node:path';

const BUDGETS = {
  hero_: { maxTris: 25_000, maxMaterials: 4, maxBones: 70, maxBytes: 8 * 1024 * 1024 },
  court_: { maxTris: 300_000, maxMaterials: 64, maxBones: 16, maxBytes: 18 * 1024 * 1024 },
  prop_: { maxTris: 15_000, maxMaterials: 8, maxBones: 16, maxBytes: 4 * 1024 * 1024 },
  skin_: { maxTris: 8_000, maxMaterials: 2, maxBones: 70, maxBytes: 3 * 1024 * 1024 },
  default: { maxTris: 15_000, maxMaterials: 8, maxBones: 16, maxBytes: 4 * 1024 * 1024 },
};

function getBudgetForFilename(filename) {
  for (const [prefix, budget] of Object.entries(BUDGETS)) {
    if (prefix !== 'default' && filename.startsWith(prefix)) {
      return { tier: prefix.slice(0, -1), ...budget };
    }
  }
  return { tier: 'prop(default)', ...BUDGETS.default };
}

function parseGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 20) {
    throw new Error('File too small to be a valid GLB');
  }
  const magic = buf.toString('ascii', 0, 4);
  if (magic !== 'glTF') {
    throw new Error(`Invalid GLB magic "${magic}"`);
  }
  const version = buf.readUInt32LE(4);
  if (version !== 2) {
    throw new Error(`Unsupported glTF version ${version}`);
  }
  const totalLen = buf.readUInt32LE(8);
  if (totalLen > buf.length) {
    throw new Error(`Declared GLB length ${totalLen} exceeds actual bytes ${buf.length}`);
  }

  let offset = 12;
  let json = null;
  while (offset + 8 <= buf.length) {
    const chunkLen = buf.readUInt32LE(offset);
    const chunkType = buf.toString('ascii', offset + 4, offset + 8);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkLen;
    if (chunkType === 'JSON') {
      const raw = buf.toString('utf8', chunkStart, chunkEnd).trim();
      json = JSON.parse(raw);
      break;
    }
    offset = chunkEnd;
  }

  if (!json) {
    throw new Error('Missing JSON chunk in GLB');
  }

  const accessors = json.accessors ?? [];
  const meshes = json.meshes ?? [];
  const materials = json.materials ?? [];
  const skins = json.skins ?? [];

  let triangles = 0;
  for (const mesh of meshes) {
    for (const prim of mesh.primitives ?? []) {
      const mode = prim.mode ?? 4; // 4 = TRIANGLES
      if (mode !== 4) continue;
      if (typeof prim.indices === 'number' && accessors[prim.indices]) {
        triangles += Math.floor((accessors[prim.indices].count ?? 0) / 3);
      } else if (typeof prim.attributes?.POSITION === 'number' && accessors[prim.attributes.POSITION]) {
        triangles += Math.floor((accessors[prim.attributes.POSITION].count ?? 0) / 3);
      }
    }
  }

  let maxSkinBones = 0;
  for (const skin of skins) {
    maxSkinBones = Math.max(maxSkinBones, skin.joints?.length ?? 0);
  }

  return {
    bytes: buf.length,
    triangles,
    materials: materials.length,
    bones: maxSkinBones,
    meshes: meshes.length,
  };
}

function collectGlbs(dirs) {
  const results = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results.push(...collectGlbs([full]));
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.glb')) {
        results.push(full);
      }
    }
  }
  return results;
}

const inputDirs = process.argv.slice(2);
const scanDirs =
  inputDirs.length > 0
    ? inputDirs
    : ['public/assets', 'tools/blender/out', 'tools/sculta/out'];

const files = collectGlbs(scanDirs);
if (files.length === 0) {
  console.log('validate-assets: No .glb files found in', scanDirs.join(', '));
  process.exit(0);
}

let failures = 0;
for (const filePath of files) {
  const base = path.basename(filePath);
  const budget = getBudgetForFilename(base);
  try {
    const stats = parseGlb(filePath);
    const issues = [];
    if (stats.triangles > budget.maxTris) {
      issues.push(`triangles ${stats.triangles} > ${budget.maxTris}`);
    }
    if (stats.materials > budget.maxMaterials) {
      issues.push(`materials ${stats.materials} > ${budget.maxMaterials}`);
    }
    if (stats.bones > budget.maxBones) {
      issues.push(`bones ${stats.bones} > ${budget.maxBones}`);
    }
    if (stats.bytes > budget.maxBytes) {
      issues.push(`bytes ${stats.bytes} > ${budget.maxBytes}`);
    }

    if (issues.length > 0) {
      failures += 1;
      console.error(`FAIL [${budget.tier}] ${filePath}: ${issues.join(', ')}`);
    } else {
      console.log(
        `PASS [${budget.tier}] ${filePath} — tris=${stats.triangles}, mats=${stats.materials}, bones=${stats.bones}, size=${(stats.bytes / 1024).toFixed(1)}KB`
      );
    }
  } catch (err) {
    failures += 1;
    console.error(`FAIL ${filePath}: ${(err instanceof Error ? err.message : String(err))}`);
  }
}

if (failures > 0) {
  process.exit(1);
}
