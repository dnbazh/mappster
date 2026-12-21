import type { McVersionInfo } from '../types/mapart';
import {
  TagType,
  nbtCompound,
  nbtInt,
  nbtList,
  nbtString,
  writeGzippedNbt,
  type NbtCompoundValue,
} from './nbtWriter';
import type { BuiltRegion } from './staircasing';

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
 * Encodes a BuiltRegion into a gzipped Vanilla Structure `.nbt` file.
 * Compatible with Minecraft Structure Blocks and MapartCraft schematics.
 */
export function encodeStructureNbt(
  region: BuiltRegion,
  version: McVersionInfo,
  author = 'Mappster',
): Uint8Array {
  const paletteIndexByKey = new Map<string, number>();
  const paletteItems: NbtCompoundValue[] = [];
  const blockItems: NbtCompoundValue[] = new Array<NbtCompoundValue>(region.blocks.length);

  for (let i = 0; i < region.blocks.length; i++) {
    const block = region.blocks[i];
    const qualifiedName = qualifyBlockId(block.blockId);
    const key = buildPaletteKey(qualifiedName, block.nbtProps);

    let stateIdx = paletteIndexByKey.get(key);
    if (stateIdx === undefined) {
      stateIdx = paletteItems.length;
      paletteIndexByKey.set(key, stateIdx);
      paletteItems.push(createPaletteEntryCompound(qualifiedName, block.nbtProps));
    }

    blockItems[i] = {
      pos: nbtList({
        elementType: TagType.Int,
        items: [block.x, block.y, block.z],
      }),
      state: nbtInt(stateIdx),
    };
  }

  const root: NbtCompoundValue = {
    blocks: nbtList({
      elementType: TagType.Compound,
      items: blockItems,
    }),
    entities: nbtList({
      elementType: TagType.Compound,
      items: [],
    }),
    palette: nbtList({
      elementType: TagType.Compound,
      items: paletteItems,
    }),
    size: nbtList({
      elementType: TagType.Int,
      items: [region.sizeX, region.sizeY, region.sizeZ],
    }),
    author: nbtString(author || 'Mappster'),
    DataVersion: nbtInt(version.dataVersion),
  };

  return writeGzippedNbt('', root);
}
