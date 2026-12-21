import pako from 'pako';

export const TagType = {
  End: 0,
  Byte: 1,
  Short: 2,
  Int: 3,
  Long: 4,
  Float: 5,
  Double: 6,
  ByteArray: 7,
  String: 8,
  List: 9,
  Compound: 10,
  IntArray: 11,
  LongArray: 12,
} as const;

export type TagTypeId = (typeof TagType)[keyof typeof TagType];

export type NbtCompoundValue = { [key: string]: NbtTag };

export type NbtListTagValue =
  | { elementType: typeof TagType.End; items: [] }
  | { elementType: typeof TagType.Byte; items: number[] }
  | { elementType: typeof TagType.Short; items: number[] }
  | { elementType: typeof TagType.Int; items: number[] }
  | { elementType: typeof TagType.Long; items: bigint[] }
  | { elementType: typeof TagType.Float; items: number[] }
  | { elementType: typeof TagType.Double; items: number[] }
  | { elementType: typeof TagType.ByteArray; items: Array<Int8Array | Uint8Array> }
  | { elementType: typeof TagType.String; items: string[] }
  | { elementType: typeof TagType.List; items: NbtListTagValue[] }
  | { elementType: typeof TagType.Compound; items: NbtCompoundValue[] }
  | { elementType: typeof TagType.IntArray; items: Array<Int32Array | number[]> }
  | { elementType: typeof TagType.LongArray; items: Array<BigInt64Array | bigint[]> };

export type NbtTag =
  | { type: typeof TagType.Byte; value: number }
  | { type: typeof TagType.Short; value: number }
  | { type: typeof TagType.Int; value: number }
  | { type: typeof TagType.Long; value: bigint }
  | { type: typeof TagType.Float; value: number }
  | { type: typeof TagType.Double; value: number }
  | { type: typeof TagType.ByteArray; value: Int8Array | Uint8Array }
  | { type: typeof TagType.String; value: string }
  | { type: typeof TagType.List; value: NbtListTagValue }
  | { type: typeof TagType.Compound; value: NbtCompoundValue }
  | { type: typeof TagType.IntArray; value: Int32Array | number[] }
  | { type: typeof TagType.LongArray; value: BigInt64Array | bigint[] };

export function nbtByte(value: number): Extract<NbtTag, { type: typeof TagType.Byte }> {
  return { type: TagType.Byte, value };
}

export function nbtShort(value: number): Extract<NbtTag, { type: typeof TagType.Short }> {
  return { type: TagType.Short, value };
}

export function nbtInt(value: number): Extract<NbtTag, { type: typeof TagType.Int }> {
  return { type: TagType.Int, value };
}

export function nbtLong(value: bigint): Extract<NbtTag, { type: typeof TagType.Long }> {
  return { type: TagType.Long, value };
}

export function nbtFloat(value: number): Extract<NbtTag, { type: typeof TagType.Float }> {
  return { type: TagType.Float, value };
}

export function nbtDouble(value: number): Extract<NbtTag, { type: typeof TagType.Double }> {
  return { type: TagType.Double, value };
}

export function nbtByteArray(
  value: Int8Array | Uint8Array,
): Extract<NbtTag, { type: typeof TagType.ByteArray }> {
  return { type: TagType.ByteArray, value };
}

export function nbtString(value: string): Extract<NbtTag, { type: typeof TagType.String }> {
  return { type: TagType.String, value };
}

export function nbtList(
  value: NbtListTagValue,
): Extract<NbtTag, { type: typeof TagType.List }> {
  return { type: TagType.List, value };
}

export function nbtCompound(
  value: NbtCompoundValue,
): Extract<NbtTag, { type: typeof TagType.Compound }> {
  return { type: TagType.Compound, value };
}

export function nbtIntArray(
  value: Int32Array | number[],
): Extract<NbtTag, { type: typeof TagType.IntArray }> {
  return { type: TagType.IntArray, value };
}

export function nbtLongArray(
  value: BigInt64Array | bigint[],
): Extract<NbtTag, { type: typeof TagType.LongArray }> {
  return { type: TagType.LongArray, value };
}

/**
 * Encodes a JS UTF-16 string into exact Java Modified UTF-8 (DataOutput.writeUTF):
 * - U+0001..U+007F -> 1 byte
 * - U+0000 and U+0080..U+07FF -> 2 bytes (U+0000 encoded as 0xC0 0x80)
 * - U+0800..U+FFFF (including UTF-16 surrogate pairs for > U+FFFF) -> 3 bytes each (CESU-8)
 */
export function encodeModifiedUtf8(str: string): Uint8Array {
  const len = str.length;
  let byteLen = 0;
  for (let i = 0; i < len; i++) {
    const c = str.charCodeAt(i);
    if (c >= 0x0001 && c <= 0x007f) {
      byteLen += 1;
    } else if (c === 0x0000 || c <= 0x07ff) {
      byteLen += 2;
    } else {
      byteLen += 3;
    }
  }

  const out = new Uint8Array(byteLen);
  let pos = 0;
  for (let i = 0; i < len; i++) {
    const c = str.charCodeAt(i);
    if (c >= 0x0001 && c <= 0x007f) {
      out[pos++] = c;
    } else if (c === 0x0000 || c <= 0x07ff) {
      out[pos++] = 0xc0 | ((c >> 6) & 0x1f);
      out[pos++] = 0x80 | (c & 0x3f);
    } else {
      out[pos++] = 0xe0 | ((c >> 12) & 0x0f);
      out[pos++] = 0x80 | ((c >> 6) & 0x3f);
      out[pos++] = 0x80 | (c & 0x3f);
    }
  }
  return out;
}

/**
 * Decodes exact Java Modified UTF-8 (DataInput.readUTF) bytes back into a JS UTF-16 string.
 */
export function decodeModifiedUtf8(bytes: Uint8Array): string {
  const len = bytes.length;
  const units: number[] = [];
  let pos = 0;

  while (pos < len) {
    const b0 = bytes[pos++];
    if ((b0 & 0x80) === 0) {
      units.push(b0);
    } else if ((b0 & 0xe0) === 0xc0) {
      if (pos >= len) {
        throw new Error('Malformed Modified UTF-8: truncated 2-byte sequence');
      }
      const b1 = bytes[pos++];
      if ((b1 & 0xc0) !== 0x80) {
        throw new Error('Malformed Modified UTF-8: invalid 2-byte continuation');
      }
      units.push(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0) {
      if (pos + 1 >= len) {
        throw new Error('Malformed Modified UTF-8: truncated 3-byte sequence');
      }
      const b1 = bytes[pos++];
      const b2 = bytes[pos++];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) {
        throw new Error('Malformed Modified UTF-8: invalid 3-byte continuation');
      }
      units.push(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else {
      throw new Error(
        `Malformed Modified UTF-8: invalid leading byte 0x${b0.toString(16)}`,
      );
    }
  }

  const CHUNK = 4096;
  if (units.length <= CHUNK) {
    return String.fromCharCode(...units);
  }
  let result = '';
  for (let i = 0; i < units.length; i += CHUNK) {
    result += String.fromCharCode(...units.slice(i, i + CHUNK));
  }
  return result;
}

export class NBTWriter {
  private buffer: ArrayBuffer;
  private view: DataView;
  private bytes: Uint8Array;
  private offset = 0;

  constructor(initialCapacity = 4096) {
    const cap = Math.max(64, initialCapacity);
    this.buffer = new ArrayBuffer(cap);
    this.view = new DataView(this.buffer);
    this.bytes = new Uint8Array(this.buffer);
  }

  private ensureCapacity(extraBytes: number): void {
    const required = this.offset + extraBytes;
    if (required <= this.buffer.byteLength) return;

    let nextCap = this.buffer.byteLength;
    while (nextCap < required) {
      nextCap *= 2;
    }

    const nextBuffer = new ArrayBuffer(nextCap);
    const nextBytes = new Uint8Array(nextBuffer);
    nextBytes.set(this.bytes.subarray(0, this.offset));
    this.buffer = nextBuffer;
    this.view = new DataView(nextBuffer);
    this.bytes = nextBytes;
  }

  writeByte(value: number): void {
    this.ensureCapacity(1);
    this.view.setInt8(this.offset, value);
    this.offset += 1;
  }

  writeShort(value: number): void {
    this.ensureCapacity(2);
    this.view.setInt16(this.offset, value, false);
    this.offset += 2;
  }

  writeUint16(value: number): void {
    this.ensureCapacity(2);
    this.view.setUint16(this.offset, value, false);
    this.offset += 2;
  }

  writeInt(value: number): void {
    this.ensureCapacity(4);
    this.view.setInt32(this.offset, value, false);
    this.offset += 4;
  }

  writeLong(value: bigint): void {
    this.ensureCapacity(8);
    this.view.setBigInt64(this.offset, value, false);
    this.offset += 8;
  }

  writeFloat(value: number): void {
    this.ensureCapacity(4);
    this.view.setFloat32(this.offset, value, false);
    this.offset += 4;
  }

  writeDouble(value: number): void {
    this.ensureCapacity(8);
    this.view.setFloat64(this.offset, value, false);
    this.offset += 8;
  }

  writeString(value: string): void {
    const encoded = encodeModifiedUtf8(value);
    if (encoded.length > 0xffff) {
      throw new Error(
        `NBT string exceeds 65535 Modified UTF-8 bytes (${encoded.length})`,
      );
    }
    this.writeUint16(encoded.length);
    this.ensureCapacity(encoded.length);
    this.bytes.set(encoded, this.offset);
    this.offset += encoded.length;
  }

  writeByteArray(value: Int8Array | Uint8Array): void {
    this.writeInt(value.length);
    this.ensureCapacity(value.length);
    if (value instanceof Uint8Array) {
      this.bytes.set(value, this.offset);
    } else {
      this.bytes.set(
        new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
        this.offset,
      );
    }
    this.offset += value.length;
  }

  writeIntArray(value: Int32Array | number[]): void {
    const len = value.length;
    this.writeInt(len);
    this.ensureCapacity(len * 4);
    for (let i = 0; i < len; i++) {
      this.view.setInt32(this.offset, value[i], false);
      this.offset += 4;
    }
  }

  writeLongArray(value: BigInt64Array | bigint[]): void {
    const len = value.length;
    this.writeInt(len);
    this.ensureCapacity(len * 8);
    for (let i = 0; i < len; i++) {
      this.view.setBigInt64(this.offset, value[i], false);
      this.offset += 8;
    }
  }

  writeList(list: NbtListTagValue): void {
    this.writeByte(list.elementType);
    this.writeInt(list.items.length);

    switch (list.elementType) {
      case TagType.End:
        break;
      case TagType.Byte:
        for (let i = 0; i < list.items.length; i++) this.writeByte(list.items[i]);
        break;
      case TagType.Short:
        for (let i = 0; i < list.items.length; i++) this.writeShort(list.items[i]);
        break;
      case TagType.Int:
        for (let i = 0; i < list.items.length; i++) this.writeInt(list.items[i]);
        break;
      case TagType.Long:
        for (let i = 0; i < list.items.length; i++) this.writeLong(list.items[i]);
        break;
      case TagType.Float:
        for (let i = 0; i < list.items.length; i++) this.writeFloat(list.items[i]);
        break;
      case TagType.Double:
        for (let i = 0; i < list.items.length; i++) this.writeDouble(list.items[i]);
        break;
      case TagType.ByteArray:
        for (let i = 0; i < list.items.length; i++) this.writeByteArray(list.items[i]);
        break;
      case TagType.String:
        for (let i = 0; i < list.items.length; i++) this.writeString(list.items[i]);
        break;
      case TagType.List:
        for (let i = 0; i < list.items.length; i++) this.writeList(list.items[i]);
        break;
      case TagType.Compound:
        for (let i = 0; i < list.items.length; i++) this.writeCompound(list.items[i]);
        break;
      case TagType.IntArray:
        for (let i = 0; i < list.items.length; i++) this.writeIntArray(list.items[i]);
        break;
      case TagType.LongArray:
        for (let i = 0; i < list.items.length; i++) this.writeLongArray(list.items[i]);
        break;
    }
  }

  writeCompound(compound: NbtCompoundValue): void {
    const keys = Object.keys(compound);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const tag = compound[key];
      this.writeByte(tag.type);
      this.writeString(key);
      this.writeTagPayload(tag);
    }
    this.writeByte(TagType.End);
  }

  writeTagPayload(tag: NbtTag): void {
    switch (tag.type) {
      case TagType.Byte:
        this.writeByte(tag.value);
        break;
      case TagType.Short:
        this.writeShort(tag.value);
        break;
      case TagType.Int:
        this.writeInt(tag.value);
        break;
      case TagType.Long:
        this.writeLong(tag.value);
        break;
      case TagType.Float:
        this.writeFloat(tag.value);
        break;
      case TagType.Double:
        this.writeDouble(tag.value);
        break;
      case TagType.ByteArray:
        this.writeByteArray(tag.value);
        break;
      case TagType.String:
        this.writeString(tag.value);
        break;
      case TagType.List:
        this.writeList(tag.value);
        break;
      case TagType.Compound:
        this.writeCompound(tag.value);
        break;
      case TagType.IntArray:
        this.writeIntArray(tag.value);
        break;
      case TagType.LongArray:
        this.writeLongArray(tag.value);
        break;
    }
  }

  writeRootCompound(rootName: string, compound: NbtCompoundValue): void {
    this.writeByte(TagType.Compound);
    this.writeString(rootName);
    this.writeCompound(compound);
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buffer.slice(0, this.offset));
  }
}

export function writeUncompressedNbt(
  rootName: string,
  compound: NbtCompoundValue,
): Uint8Array {
  const writer = new NBTWriter();
  writer.writeRootCompound(rootName, compound);
  return writer.toUint8Array();
}

export function writeGzippedNbt(
  rootName: string,
  compound: NbtCompoundValue,
): Uint8Array {
  const raw = writeUncompressedNbt(rootName, compound);
  return pako.gzip(raw);
}

class NBTReader {
  private readonly view: DataView;
  private readonly bytes: Uint8Array;
  private offset = 0;

  constructor(data: Uint8Array) {
    this.bytes = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  private assertAvailable(size: number): void {
    if (this.offset + size > this.bytes.byteLength) {
      throw new Error(
        `Unexpected EOF reading NBT at offset ${this.offset} (needed ${size} bytes, length ${this.bytes.byteLength})`,
      );
    }
  }

  readByte(): number {
    this.assertAvailable(1);
    const val = this.view.getInt8(this.offset);
    this.offset += 1;
    return val;
  }

  readShort(): number {
    this.assertAvailable(2);
    const val = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return val;
  }

  readUint16(): number {
    this.assertAvailable(2);
    const val = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return val;
  }

  readInt(): number {
    this.assertAvailable(4);
    const val = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return val;
  }

  readLong(): bigint {
    this.assertAvailable(8);
    const val = this.view.getBigInt64(this.offset, false);
    this.offset += 8;
    return val;
  }

  readFloat(): number {
    this.assertAvailable(4);
    const val = this.view.getFloat32(this.offset, false);
    this.offset += 4;
    return val;
  }

  readDouble(): number {
    this.assertAvailable(8);
    const val = this.view.getFloat64(this.offset, false);
    this.offset += 8;
    return val;
  }

  readString(): string {
    const len = this.readUint16();
    this.assertAvailable(len);
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return decodeModifiedUtf8(slice);
  }

  readByteArray(): Int8Array {
    const len = this.readInt();
    if (len < 0) throw new Error(`Invalid NBT ByteArray length ${len}`);
    this.assertAvailable(len);
    const out = new Int8Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = this.view.getInt8(this.offset + i);
    }
    this.offset += len;
    return out;
  }

  readIntArray(): Int32Array {
    const len = this.readInt();
    if (len < 0) throw new Error(`Invalid NBT IntArray length ${len}`);
    this.assertAvailable(len * 4);
    const out = new Int32Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = this.view.getInt32(this.offset + i * 4, false);
    }
    this.offset += len * 4;
    return out;
  }

  readLongArray(): BigInt64Array {
    const len = this.readInt();
    if (len < 0) throw new Error(`Invalid NBT LongArray length ${len}`);
    this.assertAvailable(len * 8);
    const out = new BigInt64Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = this.view.getBigInt64(this.offset + i * 8, false);
    }
    this.offset += len * 8;
    return out;
  }

  readList(): NbtListTagValue {
    const elementType = this.readByte() as TagTypeId;
    const len = this.readInt();
    if (len < 0) throw new Error(`Invalid NBT List length ${len}`);

    switch (elementType) {
      case TagType.End: {
        if (len !== 0) {
          throw new Error(`Non-empty NBT List of TAG_End (length ${len})`);
        }
        return { elementType: TagType.End, items: [] };
      }
      case TagType.Byte: {
        const items: number[] = [];
        for (let i = 0; i < len; i++) items.push(this.readByte());
        return { elementType: TagType.Byte, items };
      }
      case TagType.Short: {
        const items: number[] = [];
        for (let i = 0; i < len; i++) items.push(this.readShort());
        return { elementType: TagType.Short, items };
      }
      case TagType.Int: {
        const items: number[] = [];
        for (let i = 0; i < len; i++) items.push(this.readInt());
        return { elementType: TagType.Int, items };
      }
      case TagType.Long: {
        const items: bigint[] = [];
        for (let i = 0; i < len; i++) items.push(this.readLong());
        return { elementType: TagType.Long, items };
      }
      case TagType.Float: {
        const items: number[] = [];
        for (let i = 0; i < len; i++) items.push(this.readFloat());
        return { elementType: TagType.Float, items };
      }
      case TagType.Double: {
        const items: number[] = [];
        for (let i = 0; i < len; i++) items.push(this.readDouble());
        return { elementType: TagType.Double, items };
      }
      case TagType.ByteArray: {
        const items: Int8Array[] = [];
        for (let i = 0; i < len; i++) items.push(this.readByteArray());
        return { elementType: TagType.ByteArray, items };
      }
      case TagType.String: {
        const items: string[] = [];
        for (let i = 0; i < len; i++) items.push(this.readString());
        return { elementType: TagType.String, items };
      }
      case TagType.List: {
        const items: NbtListTagValue[] = [];
        for (let i = 0; i < len; i++) items.push(this.readList());
        return { elementType: TagType.List, items };
      }
      case TagType.Compound: {
        const items: NbtCompoundValue[] = [];
        for (let i = 0; i < len; i++) items.push(this.readCompound());
        return { elementType: TagType.Compound, items };
      }
      case TagType.IntArray: {
        const items: Int32Array[] = [];
        for (let i = 0; i < len; i++) items.push(this.readIntArray());
        return { elementType: TagType.IntArray, items };
      }
      case TagType.LongArray: {
        const items: BigInt64Array[] = [];
        for (let i = 0; i < len; i++) items.push(this.readLongArray());
        return { elementType: TagType.LongArray, items };
      }
      default:
        throw new Error(`Unknown NBT list element type ${String(elementType)}`);
    }
  }

  readCompound(): NbtCompoundValue {
    const result: NbtCompoundValue = {};
    while (true) {
      const tagType = this.readByte() as TagTypeId;
      if (tagType === TagType.End) {
        break;
      }
      const key = this.readString();
      result[key] = this.readTagPayload(tagType);
    }
    return result;
  }

  readTagPayload(tagType: TagTypeId): NbtTag {
    switch (tagType) {
      case TagType.Byte:
        return nbtByte(this.readByte());
      case TagType.Short:
        return nbtShort(this.readShort());
      case TagType.Int:
        return nbtInt(this.readInt());
      case TagType.Long:
        return nbtLong(this.readLong());
      case TagType.Float:
        return nbtFloat(this.readFloat());
      case TagType.Double:
        return nbtDouble(this.readDouble());
      case TagType.ByteArray:
        return nbtByteArray(this.readByteArray());
      case TagType.String:
        return nbtString(this.readString());
      case TagType.List:
        return nbtList(this.readList());
      case TagType.Compound:
        return nbtCompound(this.readCompound());
      case TagType.IntArray:
        return nbtIntArray(this.readIntArray());
      case TagType.LongArray:
        return nbtLongArray(this.readLongArray());
      default:
        throw new Error(`Unsupported NBT tag type ${String(tagType)}`);
    }
  }

  readRootCompound(): { name: string; value: NbtCompoundValue } {
    const rootType = this.readByte() as TagTypeId;
    if (rootType !== TagType.Compound) {
      throw new Error(`Expected root TAG_Compound (10), got ${rootType}`);
    }
    const name = this.readString();
    const value = this.readCompound();
    return { name, value };
  }
}

export function readUncompressedNbt(
  bytes: Uint8Array,
): { name: string; value: NbtCompoundValue } {
  const reader = new NBTReader(bytes);
  return reader.readRootCompound();
}

export function readGzippedNbt(
  bytes: Uint8Array,
): { name: string; value: NbtCompoundValue } {
  const inflated = pako.ungzip(bytes);
  return readUncompressedNbt(inflated);
}
