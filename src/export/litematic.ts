import type { McVersionInfo } from '../types/mapart';
import {
  TagType,
  nbtCompound,
  nbtInt,
  nbtIntArray,
  nbtList,
  nbtLong,
  nbtLongArray,
  nbtString,
  writeGzippedNbt,
  type NbtCompoundValue,
} from './nbtWriter';
import type { BuiltRegion } from './staircasing';

export interface EncodeLitematicParams {
  regions: BuiltRegion[];
  version: McVersionInfo;
  name: string;
  author: string;
  description: string;
  previewImageData: Int32Array;
  timestampMs?: number;
}

const AIR_NAME = 'minecraft:air';

function qualifyBlockId(blockId: string): string {
  return blockId.includes(':') ? blockId : `minecraft:${blockId}`;
}

function buildPaletteKey(
  qualifiedName: string,
  nbtProps?: Record<string, string>,
): string {
  if (!nbtProps) return qualifiedName;
  const keys = Object.keys(nbtProps);
  if (keys.length === 0) return qualifiedName;
  keys.sort();
  let key = qualifiedName;
  for (let i = 0; i < keys.length; i++) {
    const propKey = keys[i];
    key += `|${propKey}=${nbtProps[propKey]}`;
  }
  return key;
}

function createPaletteEntryCompound(
  qualifiedName: string,
  nbtProps?: Record<string, string>,
): NbtCompoundValue {
  const entry: NbtCompoundValue = {
    Name: nbtString(qualifiedName),
  };
  if (nbtProps) {
    const propKeys = Object.keys(nbtProps);
    if (propKeys.length > 0) {
      const propsCompound: NbtCompoundValue = {};
      for (let i = 0; i < propKeys.length; i++) {
        const propKey = propKeys[i];
        propsCompound[propKey] = nbtString(nbtProps[propKey]);
      }
      entry.Properties = nbtCompound(propsCompound);
    }
  }
  return entry;
}

/**
 * Computes Litematica's exact bits-per-entry:
 * `Math.max(2, Integer.SIZE - Integer.numberOfLeadingZeros(paletteSize - 1))`
 */
export function computeLitematicaBitsPerEntry(paletteSize: number): number {
  if (paletteSize <= 2) return 2;
  return Math.max(2, 32 - Math.clz32(paletteSize - 1));
}

function computeLongArrayLength(volume: number, bitsPerEntry: number): number {
  if (volume <= 0) return 1;
  const totalBits = BigInt(volume) * BigInt(bitsPerEntry);
  return Number((totalBits + 63n) / 64n);
}

/**
 * Exact BigInt implementation of LitematicaBitArray.setAt (spanning 64-bit word boundaries).
 */
export function setLitematicaBitArrayAt(
  longs: BigInt64Array,
  index: number,
  value: number,
  bitsPerEntry: number,
  maxEntryValue: bigint,
): void {
  const startOffset = index * bitsPerEntry;
  const startArrIndex = Math.floor(startOffset / 64);
  const endArrIndex = Math.floor((startOffset + bitsPerEntry - 1) / 64);
  const startBitOffset = BigInt(startOffset - startArrIndex * 64);

  const val = BigInt(value) & maxEntryValue;
  const prevStart = BigInt.asUintN(64, longs[startArrIndex]);
  const clearMask = BigInt.asUintN(64, ~(maxEntryValue << startBitOffset));
  const nextStart =
    (prevStart & clearMask) | BigInt.asUintN(64, val << startBitOffset);
  longs[startArrIndex] = BigInt.asIntN(64, nextStart);

  if (startArrIndex !== endArrIndex) {
    const endOffset = 64n - startBitOffset;
    const j1 = BigInt(bitsPerEntry) - endOffset;
    const prevEnd = BigInt.asUintN(64, longs[endArrIndex]);
    const clearedEnd = BigInt.asUintN(64, (prevEnd >> j1) << j1);
    longs[endArrIndex] = BigInt.asIntN(64, clearedEnd | (val >> endOffset));
  }
}

/**
 * Exact BigInt implementation of LitematicaBitArray.getAt (spanning 64-bit word boundaries).
 */
export function getLitematicaBitArrayAt(
  longs: BigInt64Array,
  index: number,
  bitsPerEntry: number,
  maxEntryValue: bigint,
): number {
  const startOffset = index * bitsPerEntry;
  const startArrIndex = Math.floor(startOffset / 64);
  const endArrIndex = Math.floor((startOffset + bitsPerEntry - 1) / 64);
  const startBitOffset = BigInt(startOffset - startArrIndex * 64);

  const startWord = BigInt.asUintN(64, longs[startArrIndex]);
  if (startArrIndex === endArrIndex) {
    return Number((startWord >> startBitOffset) & maxEntryValue);
  }
  const endOffset = 64n - startBitOffset;
  const endWord = BigInt.asUintN(64, longs[endArrIndex]);
  return Number(
    ((startWord >> startBitOffset) | (endWord << endOffset)) & maxEntryValue,
  );
}

export function packLitematicaBitArray(
  entries: ArrayLike<number>,
  bitsPerEntry: number,
): BigInt64Array {
  const volume = entries.length;
  const longs = new BigInt64Array(computeLongArrayLength(volume, bitsPerEntry));
  const maxEntryValue = (1n << BigInt(bitsPerEntry)) - 1n;

  for (let i = 0; i < volume; i++) {
    const v = entries[i];
    if (v !== 0) {
      setLitematicaBitArrayAt(longs, i, v, bitsPerEntry, maxEntryValue);
    }
  }

  return longs;
}

/**
 * Unpacks a Litematica v7 tightly bit-packed BlockStates LongArray back into palette indices.
 */
export function unpackLitematicaBitArray(
  longs: BigInt64Array,
  bitsPerEntry: number,
  volume: number,
): Uint32Array {
  const out = new Uint32Array(volume);
  if (volume <= 0 || longs.length === 0) return out;

  const maxEntryValue = (1n << BigInt(bitsPerEntry)) - 1n;
  const bitsBig = BigInt(bitsPerEntry);
  let wordIdx = 0;
  let bitPos = 0n;
  let curWord = BigInt.asUintN(64, longs[0]);

  for (let i = 0; i < volume; i++) {
    const nextBitPos = bitPos + bitsBig;
    if (nextBitPos <= 64n) {
      out[i] = Number((curWord >> bitPos) & maxEntryValue);
      if (nextBitPos === 64n) {
        bitPos = 0n;
        wordIdx++;
        if (wordIdx < longs.length) {
          curWord = BigInt.asUintN(64, longs[wordIdx]);
        }
      } else {
        bitPos = nextBitPos;
      }
    } else {
      const lowBits = curWord >> bitPos;
      const endOffset = 64n - bitPos;
      wordIdx++;
      curWord = BigInt.asUintN(64, longs[wordIdx]);
      out[i] = Number((lowBits | (curWord << endOffset)) & maxEntryValue);
      bitPos = nextBitPos - 64n;
    }
  }

  return out;
}

function encodeRegionCompound(region: BuiltRegion): {
  compound: NbtCompoundValue;
  volume: number;
  nonAirBlocks: number;
} {
  const paletteIndexByKey = new Map<string, number>();
  paletteIndexByKey.set(AIR_NAME, 0);

  const paletteItems: NbtCompoundValue[] = [
    { Name: nbtString(AIR_NAME) },
  ];

  // Collect palette entries from placed blocks
  const blockStateIndices = new Uint32Array(region.blocks.length);
  for (let i = 0; i < region.blocks.length; i++) {
    const block = region.blocks[i];
    const qualifiedName = qualifyBlockId(block.blockId);
    if (qualifiedName === AIR_NAME) {
      blockStateIndices[i] = 0;
      continue;
    }

    const key = buildPaletteKey(qualifiedName, block.nbtProps);
    let stateIdx = paletteIndexByKey.get(key);
    if (stateIdx === undefined) {
      stateIdx = paletteItems.length;
      paletteIndexByKey.set(key, stateIdx);
      paletteItems.push(createPaletteEntryCompound(qualifiedName, block.nbtProps));
    }
    blockStateIndices[i] = stateIdx;
  }

  const sizeX = Math.max(1, region.sizeX);
  const sizeY = Math.max(1, region.sizeY);
  const sizeZ = Math.max(1, region.sizeZ);
  const sizeLayer = sizeX * sizeZ;
  const volume = sizeX * sizeY * sizeZ;

  const bitsPerEntry = computeLitematicaBitsPerEntry(paletteItems.length);
  const maxEntryValue = (1n << BigInt(bitsPerEntry)) - 1n;
  const blockStates = new BigInt64Array(computeLongArrayLength(volume, bitsPerEntry));

  let nonAirBlocks = 0;
  for (let i = 0; i < region.blocks.length; i++) {
    const b = region.blocks[i];
    if (
      b.x < 0 ||
      b.x >= sizeX ||
      b.y < 0 ||
      b.y >= sizeY ||
      b.z < 0 ||
      b.z >= sizeZ
    ) {
      continue;
    }

    const paletteIdx = blockStateIndices[i];
    const linearIndex = b.y * sizeLayer + b.z * sizeX + b.x;
    const prevIdx = getLitematicaBitArrayAt(
      blockStates,
      linearIndex,
      bitsPerEntry,
      maxEntryValue,
    );

    if (prevIdx === 0 && paletteIdx !== 0) {
      nonAirBlocks++;
    } else if (prevIdx !== 0 && paletteIdx === 0) {
      nonAirBlocks--;
    }

    setLitematicaBitArrayAt(
      blockStates,
      linearIndex,
      paletteIdx,
      bitsPerEntry,
      maxEntryValue,
    );
  }

  const compound: NbtCompoundValue = {
    BlockStatePalette: nbtList({
      elementType: TagType.Compound,
      items: paletteItems,
    }),
    BlockStates: nbtLongArray(blockStates),
    TileEntities: nbtList({
      elementType: TagType.Compound,
      items: [],
    }),
    PendingBlockTicks: nbtList({
      elementType: TagType.Compound,
      items: [],
    }),
    PendingFluidTicks: nbtList({
      elementType: TagType.Compound,
      items: [],
    }),
    Entities: nbtList({
      elementType: TagType.Compound,
      items: [],
    }),
    Position: nbtCompound({
      x: nbtInt(region.posX),
      y: nbtInt(region.posY),
      z: nbtInt(region.posZ),
    }),
    Size: nbtCompound({
      x: nbtInt(sizeX),
      y: nbtInt(sizeY),
      z: nbtInt(sizeZ),
    }),
  };

  return { compound, volume, nonAirBlocks };
}

/**
 * Encodes BuiltRegion[] into a gzipped Litematica v7 `.litematic` binary matching
 * `origin/pre-rewrite/fabric/1.21.1-masa` (Version=7, SubVersion=1).
 */
export function encodeLitematic(params: EncodeLitematicParams): Uint8Array {
  const {
    regions,
    version,
    name,
    author,
    description,
    previewImageData,
    timestampMs,
  } = params;

  const regionsCompound: NbtCompoundValue = {};
  let totalVolume = 0;
  let totalBlocks = 0;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < regions.length; i++) {
    const region = regions[i];
    const encoded = encodeRegionCompound(region);
    regionsCompound[region.name] = nbtCompound(encoded.compound);
    totalVolume += encoded.volume;
    totalBlocks += encoded.nonAirBlocks;

    const rSizeX = Math.max(1, region.sizeX);
    const rSizeY = Math.max(1, region.sizeY);
    const rSizeZ = Math.max(1, region.sizeZ);

    if (region.posX < minX) minX = region.posX;
    if (region.posY < minY) minY = region.posY;
    if (region.posZ < minZ) minZ = region.posZ;
    if (region.posX + rSizeX > maxX) maxX = region.posX + rSizeX;
    if (region.posY + rSizeY > maxY) maxY = region.posY + rSizeY;
    if (region.posZ + rSizeZ > maxZ) maxZ = region.posZ + rSizeZ;
  }

  const enclosingX = regions.length > 0 ? maxX - minX : 0;
  const enclosingY = regions.length > 0 ? maxY - minY : 0;
  const enclosingZ = regions.length > 0 ? maxZ - minZ : 0;

  const now = BigInt(Math.trunc(timestampMs ?? Date.now()));

  const metadataCompound: NbtCompoundValue = {
    Name: nbtString(name || 'Mappster Mapart'),
    Author: nbtString(author || 'Mappster'),
    Description: nbtString(description ?? ''),
    RegionCount: nbtInt(regions.length),
    TotalVolume: nbtInt(totalVolume),
    TotalBlocks: nbtInt(totalBlocks),
    TimeCreated: nbtLong(now),
    TimeModified: nbtLong(now),
    EnclosingSize: nbtCompound({
      x: nbtInt(enclosingX),
      y: nbtInt(enclosingY),
      z: nbtInt(enclosingZ),
    }),
    PreviewImageData: nbtIntArray(previewImageData),
  };

  const root: NbtCompoundValue = {
    MinecraftDataVersion: nbtInt(version.dataVersion),
    Version: nbtInt(version.litematicVersion),
    SubVersion: nbtInt(version.litematicSubVersion),
    Metadata: nbtCompound(metadataCompound),
    Regions: nbtCompound(regionsCompound),
  };

  return writeGzippedNbt('', root);
}
