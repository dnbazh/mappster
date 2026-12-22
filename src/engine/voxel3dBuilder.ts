import { BLOCK_BY_ID, PALETTE_DATA } from '../data/paletteLoader';
import type { BuiltRegion, PlacedBlock } from '../export/staircasing';
import type { PaletteAtlasMeta } from '../types/mapart';

export const CHUNK_SIZE = 16;
const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * CHUNK_SIZE;
const UV_TILE_INSET = 0.001;

export interface VoxelBlockEntry {
  x: number;
  y: number;
  z: number;
  blockId: string;
  paletteId?: string;
  atlasCol: number;
  atlasRow: number;
}

export interface VoxelChunkCoord {
  cx: number;
  cy: number;
  cz: number;
  key: string;
}

export interface VoxelChunk {
  cx: number;
  cy: number;
  cz: number;
  key: string;
  /** Fixed 16x16x16 grid indexed by (ly << 8) | (lz << 4) | lx */
  grid: Array<VoxelBlockEntry | null>;
  /** Compact list of occupied blocks inside this chunk for fast meshing */
  entries: VoxelBlockEntry[];
}

export interface ChunkMeshData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  faceCount: number;
}

export interface VoxelRaycastHit {
  x: number;
  y: number;
  z: number;
  blockId: string;
  paletteId?: string;
  normal: [number, number, number];
  distance: number;
}

interface FaceVertexDef {
  pos: readonly [number, number, number];
  /** [0|1, 0|1] where u=0..1 left-to-right, v=0..1 bottom-to-top */
  uv: readonly [0 | 1, 0 | 1];
}

interface FaceDef {
  dir: readonly [number, number, number];
  shade: number;
  /** Four corners ordered CCW when viewed from outside (for THREE.FrontSide) */
  vertices: readonly [FaceVertexDef, FaceVertexDef, FaceVertexDef, FaceVertexDef];
}

/**
 * Six axis-aligned cube faces with outward CCW winding (triangles: [0,1,2], [0,2,3])
 * and Minecraft-style directional shading so staircases read with crisp 3D depth.
 */
const CUBE_FACES: readonly FaceDef[] = [
  {
    // Top (+Y)
    dir: [0, 1, 0],
    shade: 1.0,
    vertices: [
      { pos: [0, 1, 1], uv: [0, 0] },
      { pos: [1, 1, 1], uv: [1, 0] },
      { pos: [1, 1, 0], uv: [1, 1] },
      { pos: [0, 1, 0], uv: [0, 1] },
    ],
  },
  {
    // Bottom (-Y)
    dir: [0, -1, 0],
    shade: 0.62,
    vertices: [
      { pos: [0, 0, 0], uv: [0, 0] },
      { pos: [1, 0, 0], uv: [1, 0] },
      { pos: [1, 0, 1], uv: [1, 1] },
      { pos: [0, 0, 1], uv: [0, 1] },
    ],
  },
  {
    // South (+Z)
    dir: [0, 0, 1],
    shade: 0.86,
    vertices: [
      { pos: [0, 0, 1], uv: [0, 0] },
      { pos: [1, 0, 1], uv: [1, 0] },
      { pos: [1, 1, 1], uv: [1, 1] },
      { pos: [0, 1, 1], uv: [0, 1] },
    ],
  },
  {
    // North (-Z)
    dir: [0, 0, -1],
    shade: 0.86,
    vertices: [
      { pos: [1, 0, 0], uv: [0, 0] },
      { pos: [0, 0, 0], uv: [1, 0] },
      { pos: [0, 1, 0], uv: [1, 1] },
      { pos: [1, 1, 0], uv: [0, 1] },
    ],
  },
  {
    // East (+X)
    dir: [1, 0, 0],
    shade: 0.78,
    vertices: [
      { pos: [1, 0, 1], uv: [0, 0] },
      { pos: [1, 0, 0], uv: [1, 0] },
      { pos: [1, 1, 0], uv: [1, 1] },
      { pos: [1, 1, 1], uv: [0, 1] },
    ],
  },
  {
    // West (-X)
    dir: [-1, 0, 0],
    shade: 0.78,
    vertices: [
      { pos: [0, 0, 0], uv: [0, 0] },
      { pos: [0, 0, 1], uv: [1, 0] },
      { pos: [0, 1, 1], uv: [1, 1] },
      { pos: [0, 1, 0], uv: [0, 1] },
    ],
  },
];

export function makeChunkKey(cx: number, cy: number, cz: number): string {
  return `${cx},${cy},${cz}`;
}

export function parseChunkKey(key: string): VoxelChunkCoord {
  const parts = key.split(',');
  return {
    cx: Number(parts[0]) || 0,
    cy: Number(parts[1]) || 0,
    cz: Number(parts[2]) || 0,
    key,
  };
}

function localOffset(lx: number, ly: number, lz: number): number {
  return (ly << 8) | (lz << 4) | lx;
}

function normalizeBlockLookupId(blockId: string): string {
  const trimmed = blockId.trim().toLowerCase();
  return trimmed.startsWith('minecraft:') ? trimmed.slice('minecraft:'.length) : trimmed;
}

export function resolveAtlasCoords(blockId: string): [number, number] {
  const found = BLOCK_BY_ID.get(blockId) ?? BLOCK_BY_ID.get(normalizeBlockLookupId(blockId));
  if (!found) {
    return [0, 0];
  }
  return [found.block.atlas[0], found.block.atlas[1]];
}

export class VoxelWorldIndex {
  readonly sizeX: number;
  readonly sizeY: number;
  readonly sizeZ: number;

  private readonly chunks = new Map<string, VoxelChunk>();
  private _blockCount = 0;

  minX = Number.POSITIVE_INFINITY;
  maxX = Number.NEGATIVE_INFINITY;
  minY = Number.POSITIVE_INFINITY;
  maxY = Number.NEGATIVE_INFINITY;
  minZ = Number.POSITIVE_INFINITY;
  maxZ = Number.NEGATIVE_INFINITY;

  constructor(sizeX = 0, sizeY = 0, sizeZ = 0) {
    this.sizeX = sizeX;
    this.sizeY = sizeY;
    this.sizeZ = sizeZ;
  }

  get blockCount(): number {
    return this._blockCount;
  }

  setBlock(
    x: number,
    y: number,
    z: number,
    blockId: string,
    atlasCol?: number,
    atlasRow?: number,
    paletteId?: string,
  ): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);

    const cx = Math.floor(ix / CHUNK_SIZE);
    const cy = Math.floor(iy / CHUNK_SIZE);
    const cz = Math.floor(iz / CHUNK_SIZE);
    const key = makeChunkKey(cx, cy, cz);

    let chunk = this.chunks.get(key);
    if (!chunk) {
      chunk = {
        cx,
        cy,
        cz,
        key,
        grid: new Array<VoxelBlockEntry | null>(CHUNK_VOLUME).fill(null),
        entries: [],
      };
      this.chunks.set(key, chunk);
    }

    const lx = ix - cx * CHUNK_SIZE;
    const ly = iy - cy * CHUNK_SIZE;
    const lz = iz - cz * CHUNK_SIZE;
    const idx = localOffset(lx, ly, lz);

    let col = atlasCol;
    let row = atlasRow;
    if (col === undefined || row === undefined) {
      const resolved = resolveAtlasCoords(paletteId ?? blockId);
      col = resolved[0];
      row = resolved[1];
    }

    const entry: VoxelBlockEntry = {
      x: ix,
      y: iy,
      z: iz,
      blockId,
      ...(paletteId ? { paletteId } : {}),
      atlasCol: col,
      atlasRow: row,
    };

    const existing = chunk.grid[idx];
    if (existing !== null) {
      const entryIndex = chunk.entries.indexOf(existing);
      if (entryIndex >= 0) {
        chunk.entries[entryIndex] = entry;
      } else {
        chunk.entries.push(entry);
      }
      chunk.grid[idx] = entry;
    } else {
      chunk.grid[idx] = entry;
      chunk.entries.push(entry);
      this._blockCount += 1;
    }

    if (ix < this.minX) this.minX = ix;
    if (ix > this.maxX) this.maxX = ix;
    if (iy < this.minY) this.minY = iy;
    if (iy > this.maxY) this.maxY = iy;
    if (iz < this.minZ) this.minZ = iz;
    if (iz > this.maxZ) this.maxZ = iz;
  }

  getBlock(x: number, y: number, z: number): VoxelBlockEntry | null {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);

    const cx = Math.floor(ix / CHUNK_SIZE);
    const cy = Math.floor(iy / CHUNK_SIZE);
    const cz = Math.floor(iz / CHUNK_SIZE);

    const chunk = this.chunks.get(makeChunkKey(cx, cy, cz));
    if (!chunk) {
      return null;
    }

    const lx = ix - cx * CHUNK_SIZE;
    const ly = iy - cy * CHUNK_SIZE;
    const lz = iz - cz * CHUNK_SIZE;
    return chunk.grid[localOffset(lx, ly, lz)];
  }

  getChunk(cx: number, cy: number, cz: number): VoxelChunk | null {
    return this.chunks.get(makeChunkKey(cx, cy, cz)) ?? null;
  }

  getChunkKeys(): string[] {
    return Array.from(this.chunks.keys());
  }

  getChunkCoords(): VoxelChunkCoord[] {
    const coords: VoxelChunkCoord[] = [];
    for (const chunk of this.chunks.values()) {
      coords.push({
        cx: chunk.cx,
        cy: chunk.cy,
        cz: chunk.cz,
        key: chunk.key,
      });
    }
    return coords;
  }
}

export function buildVoxelWorldFromRegion(region: BuiltRegion): VoxelWorldIndex {
  const world = new VoxelWorldIndex(region.sizeX, region.sizeY, region.sizeZ);
  const blocks: readonly PlacedBlock[] = region.blocks;

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const [col, row] = resolveAtlasCoords(b.paletteId ?? b.blockId);
    world.setBlock(b.x, b.y, b.z, b.blockId, col, row, b.paletteId);
  }

  return world;
}

export function getChunkKeys(world: VoxelWorldIndex): string[] {
  return world.getChunkKeys();
}

export function buildChunkMeshData(
  world: VoxelWorldIndex,
  cx: number,
  cy: number,
  cz: number,
  atlasMeta: PaletteAtlasMeta = PALETTE_DATA.atlas,
): ChunkMeshData {
  const chunk = world.getChunk(cx, cy, cz);
  if (!chunk || chunk.entries.length === 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      uvs: new Float32Array(0),
      colors: new Float32Array(0),
      indices: new Uint32Array(0),
      faceCount: 0,
    };
  }

  const cols = Math.max(1, atlasMeta.cols);
  const rows = Math.max(1, atlasMeta.rows);
  const entries = chunk.entries;

  // First pass: count exposed faces so we can allocate exact-sized TypedArrays once
  let faceCount = 0;
  for (let i = 0; i < entries.length; i++) {
    const b = entries[i];
    for (let f = 0; f < CUBE_FACES.length; f++) {
      const dir = CUBE_FACES[f].dir;
      if (world.getBlock(b.x + dir[0], b.y + dir[1], b.z + dir[2]) === null) {
        faceCount += 1;
      }
    }
  }

  if (faceCount === 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      uvs: new Float32Array(0),
      colors: new Float32Array(0),
      indices: new Uint32Array(0),
      faceCount: 0,
    };
  }

  const vertexCount = faceCount * 4;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(faceCount * 6);

  let vOffset = 0;
  let posPtr = 0;
  let normPtr = 0;
  let uvPtr = 0;
  let colPtr = 0;
  let idxPtr = 0;

  for (let i = 0; i < entries.length; i++) {
    const b = entries[i];
    const bx = b.x;
    const by = b.y;
    const bz = b.z;

    // Three.js Texture uses flipY = true by default: v = 1 is top of PNG atlas, v = 0 is bottom.
    // Micro-inset prevents texture atlas bleeding at grazing angles.
    const uLeft = (b.atlasCol + UV_TILE_INSET) / cols;
    const uRight = (b.atlasCol + 1 - UV_TILE_INSET) / cols;
    const vTop = 1 - (b.atlasRow + UV_TILE_INSET) / rows;
    const vBottom = 1 - (b.atlasRow + 1 - UV_TILE_INSET) / rows;

    for (let f = 0; f < CUBE_FACES.length; f++) {
      const face = CUBE_FACES[f];
      const dx = face.dir[0];
      const dy = face.dir[1];
      const dz = face.dir[2];

      if (world.getBlock(bx + dx, by + dy, bz + dz) !== null) {
        continue;
      }

      const shade = face.shade;
      const verts = face.vertices;

      for (let v = 0; v < 4; v++) {
        const vert = verts[v];
        positions[posPtr++] = bx + vert.pos[0];
        positions[posPtr++] = by + vert.pos[1];
        positions[posPtr++] = bz + vert.pos[2];

        normals[normPtr++] = dx;
        normals[normPtr++] = dy;
        normals[normPtr++] = dz;

        uvs[uvPtr++] = vert.uv[0] === 0 ? uLeft : uRight;
        uvs[uvPtr++] = vert.uv[1] === 0 ? vBottom : vTop;

        colors[colPtr++] = shade;
        colors[colPtr++] = shade;
        colors[colPtr++] = shade;
      }

      // CCW triangles: (0, 1, 2) and (0, 2, 3)
      indices[idxPtr++] = vOffset;
      indices[idxPtr++] = vOffset + 1;
      indices[idxPtr++] = vOffset + 2;
      indices[idxPtr++] = vOffset;
      indices[idxPtr++] = vOffset + 2;
      indices[idxPtr++] = vOffset + 3;

      vOffset += 4;
    }
  }

  return {
    positions,
    normals,
    uvs,
    colors,
    indices,
    faceCount,
  };
}

function intersectRayAABB(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): { tMin: number; tMax: number } | null {
  let tMin = Number.NEGATIVE_INFINITY;
  let tMax = Number.POSITIVE_INFINITY;

  if (Math.abs(dx) < 1e-12) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  if (Math.abs(dy) < 1e-12) {
    if (oy < minY || oy > maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (minY - oy) * inv;
    let t2 = (maxY - oy) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  if (Math.abs(dz) < 1e-12) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  return { tMin, tMax };
}

/**
 * Fast 3D Amanatides & Woo voxel DDA raycaster.
 * Returns the nearest hit voxel, its face normal, and Euclidean distance from `origin`.
 */
export function intersectVoxelRay(
  world: VoxelWorldIndex,
  origin: readonly [number, number, number],
  direction: readonly [number, number, number],
  maxDistance: number,
): VoxelRaycastHit | null {
  if (world.blockCount === 0 || maxDistance <= 0) {
    return null;
  }

  const len = Math.hypot(direction[0], direction[1], direction[2]);
  if (len <= 1e-12) {
    return null;
  }

  const dx = direction[0] / len;
  const dy = direction[1] / len;
  const dz = direction[2] / len;

  const ox = origin[0];
  const oy = origin[1];
  const oz = origin[2];

  // Fast AABB slab clip against occupied world bounds
  const aabb = intersectRayAABB(
    ox,
    oy,
    oz,
    dx,
    dy,
    dz,
    world.minX,
    world.minY,
    world.minZ,
    world.maxX + 1,
    world.maxY + 1,
    world.maxZ + 1,
  );
  if (!aabb || aabb.tMax < 0 || aabb.tMin > maxDistance) {
    return null;
  }

  // Advance ray origin just outside the world AABB when camera is far away
  const startOffset = aabb.tMin > 1 ? aabb.tMin - 0.5 : 0;
  const sx = ox + dx * startOffset;
  const sy = oy + dy * startOffset;
  const sz = oz + dz * startOffset;
  const remainingLimit = Math.min(maxDistance, aabb.tMax + 1e-3) - startOffset;

  let t = 0;
  let ix = Math.floor(sx);
  let iy = Math.floor(sy);
  let iz = Math.floor(sz);

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const txDelta = stepX !== 0 ? Math.abs(1 / dx) : Number.POSITIVE_INFINITY;
  const tyDelta = stepY !== 0 ? Math.abs(1 / dy) : Number.POSITIVE_INFINITY;
  const tzDelta = stepZ !== 0 ? Math.abs(1 / dz) : Number.POSITIVE_INFINITY;

  const xDist = stepX > 0 ? ix + 1 - sx : sx - ix;
  const yDist = stepY > 0 ? iy + 1 - sy : sy - iy;
  const zDist = stepZ > 0 ? iz + 1 - sz : sz - iz;

  let txMax = Number.isFinite(txDelta) ? txDelta * xDist : Number.POSITIVE_INFINITY;
  let tyMax = Number.isFinite(tyDelta) ? tyDelta * yDist : Number.POSITIVE_INFINITY;
  let tzMax = Number.isFinite(tzDelta) ? tzDelta * zDist : Number.POSITIVE_INFINITY;

  let steppedAxis = -1;

  while (t <= remainingLimit) {
    const hit = world.getBlock(ix, iy, iz);
    if (hit !== null) {
      const totalDist = startOffset + t;
      if (totalDist > maxDistance) {
        return null;
      }
      return {
        x: hit.x,
        y: hit.y,
        z: hit.z,
        blockId: hit.blockId,
        ...(hit.paletteId ? { paletteId: hit.paletteId } : {}),
        normal: [
          steppedAxis === 0 ? -stepX : 0,
          steppedAxis === 1 ? -stepY : 0,
          steppedAxis === 2 ? -stepZ : 0,
        ],
        distance: totalDist,
      };
    }

    if (txMax < tyMax) {
      if (txMax < tzMax) {
        ix += stepX;
        t = txMax;
        txMax += txDelta;
        steppedAxis = 0;
      } else {
        iz += stepZ;
        t = tzMax;
        tzMax += tzDelta;
        steppedAxis = 2;
      }
    } else if (tyMax < tzMax) {
      iy += stepY;
      t = tyMax;
      tyMax += tyDelta;
      steppedAxis = 1;
    } else {
      iz += stepZ;
      t = tzMax;
      tzMax += tzDelta;
      steppedAxis = 2;
    }
  }

  return null;
}
