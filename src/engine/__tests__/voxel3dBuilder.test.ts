import { describe, expect, it } from 'vitest';
import {
  BLOCK_BY_ID,
  PALETTE_DATA,
  buildDefaultSelectedBlocks,
} from '../../data/paletteLoader';
import { buildMapartRegions, type BuiltRegion } from '../../export/staircasing';
import type { RenderSettings } from '../../types/mapart';
import {
  buildChunkMeshData,
  buildVoxelWorldFromRegion,
  getChunkKeys,
  intersectVoxelRay,
  VoxelWorldIndex,
} from '../voxel3dBuilder';

function makeRegion(blocks: BuiltRegion['blocks']): BuiltRegion {
  let maxX = 0;
  let maxY = 0;
  let maxZ = 0;
  for (const b of blocks) {
    if (b.x > maxX) maxX = b.x;
    if (b.y > maxY) maxY = b.y;
    if (b.z > maxZ) maxZ = b.z;
  }
  return {
    name: 'TestRegion',
    posX: 0,
    posY: 0,
    posZ: 0,
    sizeX: maxX + 1,
    sizeY: maxY + 1,
    sizeZ: maxZ + 1,
    blocks,
  };
}

describe('voxel3dBuilder', () => {
  describe('buildVoxelWorldFromRegion & chunk indexing', () => {
    it('indexes blocks by 16x16x16 chunks and resolves known and unknown block atlas coords', () => {
      const sampleBlock = PALETTE_DATA.colorGroups[0].blocks[0];
      const region = makeRegion([
        { x: 0, y: 0, z: 0, blockId: sampleBlock.id },
        { x: 16, y: 2, z: 32, blockId: 'non_existent_block_id_xyz' },
      ]);

      const world = buildVoxelWorldFromRegion(region);
      expect(world.blockCount).toBe(2);
      expect(getChunkKeys(world).sort()).toEqual(['0,0,0', '1,0,2']);

      const entry0 = world.getBlock(0, 0, 0);
      expect(entry0).not.toBeNull();
      expect(entry0?.blockId).toBe(sampleBlock.id);
      expect(entry0?.atlasCol).toBe(sampleBlock.atlas[0]);
      expect(entry0?.atlasRow).toBe(sampleBlock.atlas[1]);

      const fallbackEntry = world.getBlock(16, 2, 32);
      expect(fallbackEntry).not.toBeNull();
      expect(fallbackEntry?.blockId).toBe('non_existent_block_id_xyz');
      expect(fallbackEntry?.atlasCol).toBe(0);
      expect(fallbackEntry?.atlasRow).toBe(0);

      expect(world.getBlock(5, 5, 5)).toBeNull();
    });
  });

  describe('buildChunkMeshData', () => {
    it('generates exactly 6 faces (24 vertices, 36 indices) with outward CCW winding for a single block', () => {
      const region = makeRegion([{ x: 3, y: 4, z: 5, blockId: 'cobblestone' }]);
      const world = buildVoxelWorldFromRegion(region);
      const mesh = buildChunkMeshData(world, 0, 0, 0, PALETTE_DATA.atlas);

      expect(mesh.faceCount).toBe(6);
      expect(mesh.positions.length).toBe(24 * 3);
      expect(mesh.normals.length).toBe(24 * 3);
      expect(mesh.uvs.length).toBe(24 * 2);
      expect(mesh.colors.length).toBe(24 * 3);
      expect(mesh.indices.length).toBe(36);

      // Verify every triangle's geometric normal matches its outward face normal (CCW for THREE.FrontSide)
      for (let t = 0; t < mesh.indices.length; t += 3) {
        const i0 = mesh.indices[t];
        const i1 = mesh.indices[t + 1];
        const i2 = mesh.indices[t + 2];

        const ax = mesh.positions[i0 * 3];
        const ay = mesh.positions[i0 * 3 + 1];
        const az = mesh.positions[i0 * 3 + 2];

        const bx = mesh.positions[i1 * 3] - ax;
        const by = mesh.positions[i1 * 3 + 1] - ay;
        const bz = mesh.positions[i1 * 3 + 2] - az;

        const cx = mesh.positions[i2 * 3] - ax;
        const cy = mesh.positions[i2 * 3 + 1] - ay;
        const cz = mesh.positions[i2 * 3 + 2] - az;

        const crossX = by * cz - bz * cy;
        const crossY = bz * cx - bx * cz;
        const crossZ = bx * cy - by * cx;

        const nx = mesh.normals[i0 * 3];
        const ny = mesh.normals[i0 * 3 + 1];
        const nz = mesh.normals[i0 * 3 + 2];

        const dot = crossX * nx + crossY * ny + crossZ * nz;
        expect(dot).toBeGreaterThan(0);
      }

      // Verify Minecraft-style directional face shading values are emitted
      const shades = new Set<number>();
      for (let v = 0; v < 24; v++) {
        shades.add(Number(mesh.colors[v * 3].toFixed(2)));
      }
      expect(shades).toEqual(new Set([1.0, 0.86, 0.78, 0.62]));
    });

    it('culls shared faces between two adjacent blocks inside the same chunk (10 faces total)', () => {
      const region = makeRegion([
        { x: 1, y: 0, z: 1, blockId: 'stone' },
        { x: 2, y: 0, z: 1, blockId: 'stone' },
      ]);
      const world = buildVoxelWorldFromRegion(region);
      const mesh = buildChunkMeshData(world, 0, 0, 0, PALETTE_DATA.atlas);

      expect(mesh.faceCount).toBe(10);
      expect(mesh.positions.length).toBe(40 * 3);
      expect(mesh.indices.length).toBe(60);
    });

    it('culls shared faces across a 16-block chunk boundary (5 + 5 = 10 faces total)', () => {
      const region = makeRegion([
        { x: 15, y: 0, z: 0, blockId: 'stone' },
        { x: 16, y: 0, z: 0, blockId: 'stone' },
      ]);
      const world = buildVoxelWorldFromRegion(region);
      const meshLeft = buildChunkMeshData(world, 0, 0, 0, PALETTE_DATA.atlas);
      const meshRight = buildChunkMeshData(world, 1, 0, 0, PALETTE_DATA.atlas);

      expect(meshLeft.faceCount).toBe(5);
      expect(meshRight.faceCount).toBe(5);
      expect(meshLeft.faceCount + meshRight.faceCount).toBe(10);
    });

    it('maps UV coordinates strictly inside [col/cols, (col+1)/cols] and [1-(row+1)/rows, 1-row/rows]', () => {
      // Pick a block with non-zero atlas coordinates so both col and row offsets are verified
      const picked =
        Array.from(BLOCK_BY_ID.values()).find(
          (item) => item.block.atlas[0] > 0 && item.block.atlas[1] > 0,
        )?.block ?? PALETTE_DATA.colorGroups[0].blocks[0];

      const [col, row] = picked.atlas;
      const { cols, rows } = PALETTE_DATA.atlas;
      const uMin = col / cols;
      const uMax = (col + 1) / cols;
      const vMin = 1 - (row + 1) / rows;
      const vMax = 1 - row / rows;

      const region = makeRegion([{ x: 0, y: 0, z: 0, blockId: picked.id }]);
      const world = buildVoxelWorldFromRegion(region);
      const mesh = buildChunkMeshData(world, 0, 0, 0, PALETTE_DATA.atlas);

      expect(mesh.uvs.length).toBe(24 * 2);
      for (let i = 0; i < mesh.uvs.length; i += 2) {
        const u = mesh.uvs[i];
        const v = mesh.uvs[i + 1];
        expect(u).toBeGreaterThanOrEqual(uMin);
        expect(u).toBeLessThanOrEqual(uMax);
        expect(v).toBeGreaterThanOrEqual(vMin);
        expect(v).toBeLessThanOrEqual(vMax);
      }
    });
  });

  describe('intersectVoxelRay (3D DDA)', () => {
    it('hits the nearest block along a ray and returns exact coords, blockId, normal, and distance', () => {
      const world = new VoxelWorldIndex(10, 10, 10);
      world.setBlock(4, 2, 0, 'cobblestone');
      world.setBlock(7, 2, 0, 'oak_planks');

      const hit = intersectVoxelRay(world, [0.5, 2.5, 0.5], [1, 0, 0], 50);
      expect(hit).not.toBeNull();
      expect(hit?.x).toBe(4);
      expect(hit?.y).toBe(2);
      expect(hit?.z).toBe(0);
      expect(hit?.blockId).toBe('cobblestone');
      expect(hit?.normal).toEqual([-1, 0, 0]);
      expect(hit?.distance).toBeCloseTo(3.5, 5);
    });

    it('returns top face normal [0, 1, 0] when shooting downward onto a block', () => {
      const world = new VoxelWorldIndex(10, 10, 10);
      world.setBlock(2, 1, 3, 'stone');

      const hit = intersectVoxelRay(world, [2.5, 10.0, 3.5], [0, -1, 0], 50);
      expect(hit).not.toBeNull();
      expect(hit?.x).toBe(2);
      expect(hit?.y).toBe(1);
      expect(hit?.z).toBe(3);
      expect(hit?.blockId).toBe('stone');
      expect(hit?.normal).toEqual([0, 1, 0]);
      expect(hit?.distance).toBeCloseTo(8.0, 5);
    });

    it('handles far origin outside world AABB and still computes exact distance and normal', () => {
      const world = new VoxelWorldIndex(10, 10, 10);
      world.setBlock(5, 5, 5, 'gold_block');

      const hit = intersectVoxelRay(world, [5.5, 5.5, 106.0], [0, 0, -1], 200);
      expect(hit).not.toBeNull();
      expect(hit?.x).toBe(5);
      expect(hit?.y).toBe(5);
      expect(hit?.z).toBe(5);
      expect(hit?.blockId).toBe('gold_block');
      expect(hit?.normal).toEqual([0, 0, 1]);
      expect(hit?.distance).toBeCloseTo(100.0, 4);
    });

    it('returns null when ray misses all blocks or target exceeds maxDistance', () => {
      const world = new VoxelWorldIndex(10, 10, 10);
      world.setBlock(5, 5, 5, 'stone');

      // Misses completely
      expect(intersectVoxelRay(world, [0.5, 0.5, 0.5], [1, 0, 0], 100)).toBeNull();

      // Points right at block (distance = 4.5), but maxDistance is too short
      expect(intersectVoxelRay(world, [0.5, 5.5, 5.5], [1, 0, 0], 3.0)).toBeNull();

      // Empty world
      const emptyWorld = new VoxelWorldIndex(0, 0, 0);
      expect(intersectVoxelRay(emptyWorld, [0, 0, 0], [1, 0, 0], 100)).toBeNull();
    });

    it('preserves horizontal log paletteId and bark atlas coords from buildMapartRegions into 3D world and raycast hits', () => {
      const settings: RenderSettings = {
        versionId: '26.4.1',
        mapSizeX: 1,
        mapSizeY: 1,
        crop: { mode: 'FIT', zoom: 1, offsetX: 0, offsetY: 0 },
        backgroundFill: { kind: 'transparent' },
        showGridOverlay: false,
        showChunkGrid: false,
        staircaseMode: 'OFF',
        moreStaircaseOptions: false,
        includeNoobline: false,
        whereSupportBlocks: 'NONE',
        supportBlockId: 'cobblestone',
        betterColour: true,
        ditherMethod: 'None',
        preprocessingEnabled: false,
        brightness: 100,
        contrast: 100,
        saturation: 100,
        red: 100,
        green: 100,
        blue: 100,
        backgroundBlendMode: 'OFF',
      };

      const selectedBlocks: Record<number, string | null> = {
        ...buildDefaultSelectedBlocks(),
        7: 'bamboo_block_horizontal',
        14: 'birch_log_horizontal',
      };

      const [region] = buildMapartRegions({
        width: 2,
        height: 1,
        colorGroupIds: new Int16Array([7, 14]),
        tones: new Uint8Array([1, 1]),
        selectedBlocks,
        colorGroups: PALETTE_DATA.colorGroups,
        settings,
        mode: 'unified_single',
      });

      const world = buildVoxelWorldFromRegion(region);
      const bambooHorizMeta = BLOCK_BY_ID.get('bamboo_block_horizontal')!.block;
      const bambooVertMeta = BLOCK_BY_ID.get('bamboo_block')!.block;
      const birchHorizMeta = BLOCK_BY_ID.get('birch_log_horizontal')!.block;
      const birchVertMeta = BLOCK_BY_ID.get('birch_log')!.block;

      const bambooVoxel = world.getBlock(0, 0, 0);
      expect(bambooVoxel).not.toBeNull();
      expect(bambooVoxel?.blockId).toBe('bamboo_block');
      expect(bambooVoxel?.paletteId).toBe('bamboo_block_horizontal');
      expect([bambooVoxel?.atlasCol, bambooVoxel?.atlasRow]).toEqual(bambooHorizMeta.atlas);
      expect([bambooVoxel?.atlasCol, bambooVoxel?.atlasRow]).not.toEqual(bambooVertMeta.atlas);

      const birchHit = intersectVoxelRay(world, [1.5, 5.0, 0.5], [0, -1, 0], 20);
      expect(birchHit).not.toBeNull();
      expect(birchHit?.blockId).toBe('birch_log');
      expect(birchHit?.paletteId).toBe('birch_log_horizontal');
      const birchVoxel = world.getBlock(1, 0, 0);
      expect([birchVoxel?.atlasCol, birchVoxel?.atlasRow]).toEqual(birchHorizMeta.atlas);
      expect([birchVoxel?.atlasCol, birchVoxel?.atlasRow]).not.toEqual(birchVertMeta.atlas);
    });
  });
});
