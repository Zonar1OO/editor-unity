import * as THREE from "three";
import { nextId, type SceneObject } from "./Scene";

/**
 * Procedural heightmap terrain. Generates a mesh from layered value-noise,
 * returns a height-query function used by the physics system so objects rest
 * on the terrain surface. No external deps — a compact seeded noise.
 */
export interface Terrain {
  object: SceneObject;
  /** Sample terrain height at world (x, z). */
  sampleHeight: (x: number, z: number) => number;
  size: number;
  segments: number;
}

// --- tiny seeded value noise (hash + smoothstep interpolation) ---
function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695040) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  h = h ^ (h >> 16);
  return ((h >>> 0) % 1000) / 1000;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise(x: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const a = hash2(xi, zi, seed);
  const b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed);
  const d = hash2(xi + 1, zi + 1, seed);
  const u = smooth(xf);
  const v = smooth(zf);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

/** Multi-octave fractal noise for natural-looking terrain. */
function fbm(x: number, z: number, seed: number): number {
  let amp = 1,
    freq = 0.04,
    total = 0,
    norm = 0;
  for (let i = 0; i < 4; i++) {
    total += amp * valueNoise(x * freq, z * freq, seed + i);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return total / norm;
}

export interface TerrainOptions {
  size?: number; // world size (square)
  segments?: number; // grid resolution
  height?: number; // max height
  seed?: number;
}

export function createTerrain(opts: TerrainOptions = {}): Terrain {
  const size = opts.size ?? 40;
  const segments = opts.segments ?? 96;
  const maxHeight = opts.height ?? 6;
  const seed = opts.seed ?? 1234;

  const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
  geometry.rotateX(-Math.PI / 2);

  const pos = geometry.attributes.position;
  const heights = new Float32Array((segments + 1) * (segments + 1));
  const half = size / 2;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = fbm(x + 50, z + 50, seed) * maxHeight;
    pos.setY(i, h);
    heights[i] = h;
  }
  geometry.computeVertexNormals();

  // vertex-color based on height for a natural look
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = THREE.MathUtils.clamp(y / (maxHeight || 1), 0, 1);
    // low = green, mid = brown, high = white
    const c = new THREE.Color();
    if (t < 0.5) c.setRGB(0.25, 0.45 + t * 0.3, 0.22);
    else if (t < 0.75) c.setRGB(0.45, 0.35, 0.25);
    else c.setRGB(0.75 + (t - 0.75) * 0.5, 0.75 + (t - 0.75) * 0.4, 0.8);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    metalness: 0,
    flatShading: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.castShadow = true;

  mesh.userData.terrain = { size, segments, height: maxHeight, seed };

  const object: SceneObject = {
    id: nextId(),
    name: "Ландшафт",
    root: mesh,
    isModel: false,
  };

  const sampleHeight = (wx: number, wz: number): number => {
    // map world to grid coords
    const gx = ((wx + half) / size) * segments;
    const gz = ((wz + half) / size) * segments;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    if (ix < 0 || iz < 0 || ix >= segments || iz >= segments) return 0;
    const idx = iz * (segments + 1) + ix;
    const i00 = heights[idx];
    const i10 = heights[idx + 1] ?? heights[idx];
    const i01 = heights[idx + (segments + 1)] ?? heights[idx];
    const i11 = heights[idx + (segments + 1) + 1] ?? heights[idx];
    const sx = smooth(fx);
    const sz = smooth(fz);
    return (
      i00 * (1 - sx) * (1 - sz) +
      i10 * sx * (1 - sz) +
      i01 * (1 - sx) * sz +
      i11 * sx * sz
    );
  };

  return { object, sampleHeight, size, segments };
}
