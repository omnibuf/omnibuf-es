// ============================================================================
// Header-Scanning Field Readers (O(1) Per-Field Skip) & Wire Splicing (Opaque API)
// ============================================================================

import { Encoder } from './encoder.js';
import { validateMessage, validateValue } from './validation.js';
import {
  DecodeBudget,
  MaxNestingDepth,
  WireArray,
  WireBoolFalse,
  WireBoolTrue,
  WireBytes,
  WireFixed32,
  WireFixed64,
  WireFloat32,
  WireFloat64,
  WireMap,
  WireSfixed32,
  WireSfixed64,
  WireSint,
  WireString,
  WireSubMsg,
  WireUint,
  assertValidUTF8,
  decodeUTF8,
  decodeVarint,
  decodeVarintAuto,
  decodeVarintBigInt,
  decodeZigZag,
  decodeZigZag32,
  decodeZigZagAuto,
  decodeZigZagBigInt,
  float32FromBits,
  locateField,
  nextContainerField,
  parseArrayHeader,
  parseMapHeader,
  readFloat64At,
  skipValidatedValue,
  validateField0At,
} from './wire.js';

// ============================================================================
// Scalar Readers
// ============================================================================

export function readUint(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireUint, depth);
  if (!ok) return [0, false];
  const [v, n] = decodeVarint(valSlice, 0);
  return [v, n > 0];
}

export function readUint32(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireUint, depth);
  if (!ok || valSlice.length === 0) return [0, false];
  const b0 = valSlice[0]!;
  if ((b0 & 7) !== 0) {
    const [v, n] = decodeVarint(valSlice, 0);
    return [v >>> 0, n > 0];
  }
  if (b0 !== 0 || valSlice.length < 9) return [0, false];
  const lo =
    (valSlice[1]! | (valSlice[2]! << 8) | (valSlice[3]! << 16) | (valSlice[4]! << 24)) >>> 0;
  return [lo, true];
}

export function readInt32(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireSint, depth);
  if (!ok) return [0, false];
  const [u, n] = decodeVarintBigInt(valSlice, 0);
  if (n === 0) return [0, false];
  return [decodeZigZag32(u), true];
}

export const readEnum = readInt32;

export function readUintBigInt(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: bigint, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireUint, depth);
  if (!ok) return [0n, false];
  const [v, n] = decodeVarintBigInt(valSlice, 0);
  return [v, n > 0];
}

export function readUintAuto(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number | bigint, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireUint, depth);
  if (!ok) return [0, false];
  const [v, n] = decodeVarintAuto(valSlice, 0);
  return [v, n > 0];
}

export function readInt(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireSint, depth);
  if (!ok) return [0, false];
  const [u, n] = decodeVarintBigInt(valSlice, 0);
  if (n === 0) return [0, false];
  return [decodeZigZag(u), true];
}

export function readIntBigInt(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: bigint, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireSint, depth);
  if (!ok) return [0n, false];
  const [u, n] = decodeVarintBigInt(valSlice, 0);
  if (n === 0) return [0n, false];
  return [decodeZigZagBigInt(u), true];
}

export function readIntAuto(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number | bigint, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireSint, depth);
  if (!ok) return [0, false];
  const [u, n] = decodeVarintBigInt(valSlice, 0);
  if (n === 0) return [0, false];
  return [decodeZigZagAuto(u), true];
}

export function readBool(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: boolean, ok: boolean] {
  const { wireType, ok } = locateField(
    packet,
    fieldNum,
    (1 << WireBoolFalse) | (1 << WireBoolTrue),
    depth,
  );
  if (!ok) {
    return [false, false];
  }
  return [wireType === WireBoolTrue, true];
}

export function readFixed32(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireFixed32, depth);
  if (!ok || valSlice.length < 4) {
    return [0, false];
  }
  const bits =
    (valSlice[0]! | (valSlice[1]! << 8) | (valSlice[2]! << 16) | (valSlice[3]! << 24)) >>> 0;
  return [bits, true];
}

export function readSfixed32(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireSfixed32, depth);
  if (!ok || valSlice.length < 4) {
    return [0, false];
  }
  const bits = valSlice[0]! | (valSlice[1]! << 8) | (valSlice[2]! << 16) | (valSlice[3]! << 24) | 0;
  return [bits, true];
}

export function readFloat32(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireFloat32, depth);
  if (!ok || valSlice.length < 4) {
    return [0, false];
  }
  const bits =
    (valSlice[0]! | (valSlice[1]! << 8) | (valSlice[2]! << 16) | (valSlice[3]! << 24)) >>> 0;
  return [float32FromBits(bits), true];
}

export function readFixed64(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: bigint, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireFixed64, depth);
  if (!ok || valSlice.length < 8) {
    return [0n, false];
  }
  const lo =
    (valSlice[0]! | (valSlice[1]! << 8) | (valSlice[2]! << 16) | (valSlice[3]! << 24)) >>> 0;
  const hi =
    (valSlice[4]! | (valSlice[5]! << 8) | (valSlice[6]! << 16) | (valSlice[7]! << 24)) >>> 0;
  return [(BigInt(hi) << 32n) | BigInt(lo), true];
}

export function readFixed64Auto(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number | bigint, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireFixed64, depth);
  if (!ok || valSlice.length < 8) {
    return [0, false];
  }
  const lo =
    (valSlice[0]! | (valSlice[1]! << 8) | (valSlice[2]! << 16) | (valSlice[3]! << 24)) >>> 0;
  const hi =
    (valSlice[4]! | (valSlice[5]! << 8) | (valSlice[6]! << 16) | (valSlice[7]! << 24)) >>> 0;
  if (hi <= 0x1fffff) {
    return [hi * 0x100000000 + lo, true];
  }
  return [(BigInt(hi) << 32n) | BigInt(lo), true];
}

export function readSfixed64(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: bigint, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireSfixed64, depth);
  if (!ok || valSlice.length < 8) {
    return [0n, false];
  }
  const lo =
    (valSlice[0]! | (valSlice[1]! << 8) | (valSlice[2]! << 16) | (valSlice[3]! << 24)) >>> 0;
  const hi = valSlice[4]! | (valSlice[5]! << 8) | (valSlice[6]! << 16) | (valSlice[7]! << 24) | 0;
  return [(BigInt(hi) << 32n) + BigInt(lo), true];
}

export function readSfixed64Auto(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number | bigint, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireSfixed64, depth);
  if (!ok || valSlice.length < 8) {
    return [0, false];
  }
  const lo =
    (valSlice[0]! | (valSlice[1]! << 8) | (valSlice[2]! << 16) | (valSlice[3]! << 24)) >>> 0;
  const hi = valSlice[4]! | (valSlice[5]! << 8) | (valSlice[6]! << 16) | (valSlice[7]! << 24) | 0;
  if ((hi >= -0x1fffff && hi <= 0x1fffff) || (hi === -0x200000 && lo !== 0)) {
    return [hi * 0x100000000 + lo, true];
  }
  return [(BigInt(hi) << 32n) + BigInt(lo), true];
}

export function readFloat64(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireFloat64, depth);
  if (!ok || valSlice.length < 8) {
    return [0, false];
  }
  return [readFloat64At(valSlice, 0), true];
}

function locateStringSlice(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [bytes: Uint8Array, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireString, depth);
  if (!ok || valSlice.length === 0) {
    return [new Uint8Array(0), false];
  }
  const b0 = valSlice[0]!;
  if ((b0 & 1) !== 0) {
    const strLen = b0 >>> 1;
    if (1 + strLen > valSlice.length) {
      return [new Uint8Array(0), false];
    }
    return [valSlice.subarray(1, 1 + strLen), true];
  }
  const [sLen, sn] = decodeVarintBigInt(valSlice, 0);
  if (sn === 0 || sLen > BigInt(valSlice.length - sn)) {
    return [new Uint8Array(0), false];
  }
  return [valSlice.subarray(sn, sn + Number(sLen)), true];
}

export function readStringBytes(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [bytes: Uint8Array, ok: boolean] {
  const [slice, ok] = locateStringSlice(packet, fieldNum, depth);
  if (!ok) return [new Uint8Array(0), false];
  try {
    decodeUTF8(slice);
    return [slice, true];
  } catch {
    return [new Uint8Array(0), false];
  }
}

export function readString(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: string, ok: boolean] {
  const [b, ok] = locateStringSlice(packet, fieldNum, depth);
  if (!ok) return ['', false];
  try {
    return [decodeUTF8(b), true];
  } catch {
    return ['', false];
  }
}

/**
 * Reads a `WireBytes` field returning a standalone copy (`slice`) detached from `packet`.
 */
export function readBytes(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: Uint8Array, ok: boolean] {
  const [view, ok] = readBytesView(packet, fieldNum, depth);
  if (!ok) {
    return [view, false];
  }
  return [view.slice(), true];
}

/**
 * Zero-copy variant of `readBytes`, returning a `subarray` view into `packet`.
 */
export function readBytesView(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: Uint8Array, ok: boolean] {
  const { valSlice, ok } = locateField(packet, fieldNum, 1 << WireBytes, depth);
  if (!ok) {
    return [new Uint8Array(0), false];
  }
  const [bLen, bn] = decodeVarintBigInt(valSlice, 0);
  if (bn === 0 || bLen > BigInt(valSlice.length - bn)) {
    return [new Uint8Array(0), false];
  }
  return [valSlice.subarray(bn, bn + Number(bLen)), true];
}

// ============================================================================
// Sub-Message & Sub-Message Array Readers
// ============================================================================

export function readSubMsg(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [subPacket: Uint8Array, ok: boolean] {
  let pos = 0;
  let first: Uint8Array | null = null;
  let chunks: Uint8Array[] | null = null;
  let totalLen = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireSubMsg,
      0,
      depth,
    );
    if (!valid) return [new Uint8Array(0), false];
    if (!matched) break;
    pos = nextPos;
    if (first === null) {
      first = body;
      totalLen = body.length;
    } else {
      if (chunks === null) {
        chunks = [first];
      }
      chunks.push(body);
      totalLen += body.length;
    }
  }
  if (first === null) {
    return [new Uint8Array(0), false];
  }
  if (chunks === null) {
    return [first, true];
  }
  const merged = new Uint8Array(totalLen);
  let off = 0;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]!;
    try {
      validateMessage(c, depth + 1);
    } catch {
      return [new Uint8Array(0), false];
    }
    merged.set(c, off);
    off += c.length;
  }
  return [merged, true];
}

export function readElem(arrPayload: Uint8Array, index: number): [elem: Uint8Array, ok: boolean] {
  if (index < 0) return [new Uint8Array(0), false];
  const [elemType, count, startP, ok] = parseArrayHeader(arrPayload);
  if (!ok || elemType !== WireSubMsg || index >= count) {
    return [new Uint8Array(0), false];
  }
  let pos = startP;
  const n = arrPayload.length;
  let foundElem: Uint8Array = new Uint8Array(0);
  for (let i = 0; i < count; i++) {
    if (pos >= n) return [new Uint8Array(0), false];
    let elemLen: number;
    let en: number;
    const b0 = arrPayload[pos]!;
    if ((b0 & 1) !== 0) {
      elemLen = b0 >>> 1;
      en = 1;
    } else if ((b0 & 2) !== 0) {
      if (pos + 2 > n) return [new Uint8Array(0), false];
      elemLen = ((b0 | (arrPayload[pos + 1]! << 8)) >>> 2) | 0;
      en = 2;
    } else {
      const [l64, ln] = decodeVarintBigInt(arrPayload, pos);
      if (ln === 0 || l64 > BigInt(n - (pos + ln))) {
        return [new Uint8Array(0), false];
      }
      elemLen = Number(l64);
      en = ln;
    }
    pos += en;
    if (elemLen > n - pos) {
      return [new Uint8Array(0), false];
    }
    if (i === index) {
      foundElem = arrPayload.subarray(pos, pos + elemLen);
    }
    pos += elemLen;
  }
  if (pos !== n) {
    return [new Uint8Array(0), false];
  }
  return [foundElem, true];
}

export function countSubMsgArrElems(arrPayload: Uint8Array): [count: number, ok: boolean] {
  const [elemType, count, startP, ok] = parseArrayHeader(arrPayload);
  if (!ok || elemType !== WireSubMsg) {
    return [0, false];
  }
  let pos = startP;
  const n = arrPayload.length;
  for (let i = 0; i < count; i++) {
    if (pos >= n) return [0, false];
    const b0 = arrPayload[pos]!;
    if ((b0 & 1) !== 0) {
      pos += 1 + (b0 >>> 1);
      if (pos > n) return [0, false];
      continue;
    }
    if ((b0 & 2) !== 0) {
      if (pos + 2 > n) return [0, false];
      const el = (b0 | (arrPayload[pos + 1]! << 8)) >>> 2;
      pos += 2 + el;
      if (pos > n) return [0, false];
      continue;
    }
    const [el, en] = decodeVarintBigInt(arrPayload, pos);
    if (en === 0 || el > BigInt(n - (pos + en))) {
      return [0, false];
    }
    pos += en + Number(el);
  }
  if (pos !== n) return [0, false];
  return [count, true];
}

export function subMsgArrLen(packet: Uint8Array, fieldNum: number): number {
  let total = 0;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
    );
    if (!valid) return 0;
    if (!matched) return total;
    pos = nextPos;
    const [c, ok] = countSubMsgArrElems(body);
    if (!ok) return 0;
    total += c;
  }
}

export function readSubMsgArrElem(
  packet: Uint8Array,
  fieldNum: number,
  index: number,
): [elem: Uint8Array, ok: boolean] {
  if (index < 0) return [new Uint8Array(0), false];
  let remIdx = index;
  let pos = 0;
  let foundElem: Uint8Array = new Uint8Array(0);
  let found = false;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
    );
    if (!valid) return [new Uint8Array(0), false];
    if (!matched) return [foundElem, found];
    pos = nextPos;
    if (!found) {
      const [elem, elemOk] = readElem(body, remIdx);
      if (elemOk) {
        foundElem = elem;
        found = true;
        continue;
      }
    }
    const [c, validArr] = countSubMsgArrElems(body);
    if (!validArr) return [new Uint8Array(0), false];
    remIdx -= c;
  }
}

function scanStringBytesInSubMsg(
  body: Uint8Array,
  targetField: number,
  depth: number,
): { bytes: Uint8Array; found: boolean; valid: boolean } {
  if (depth > MaxNestingDepth) {
    return { bytes: new Uint8Array(0), found: false, valid: false };
  }
  let pos = 0;
  const n = body.length;
  let lastBytes: Uint8Array = new Uint8Array(0);
  let found = false;
  while (pos < n) {
    let fnum: number;
    let wt: number;
    const b0 = body[pos]!;
    if ((b0 & 1) !== 0) {
      fnum = b0 >>> 5;
      wt = (b0 >>> 1) & 0x0f;
      pos += 1;
    } else if ((b0 & 2) !== 0) {
      if (pos + 2 > n) return { bytes: new Uint8Array(0), found: false, valid: false };
      const u16 = (b0 | (body[pos + 1]! << 8)) >>> 2;
      fnum = u16 >>> 4;
      wt = u16 & 0x0f;
      pos += 2;
    } else {
      const [tag, tn] = decodeVarintBigInt(body, pos, n);
      if (tn === 0 || tag >> 4n > 536870911n) {
        return { bytes: new Uint8Array(0), found: false, valid: false };
      }
      fnum = Number(tag >> 4n);
      wt = Number(tag & 0x0fn);
      pos += tn;
    }
    if (fnum === 0) {
      const f0End = validateField0At(body, pos, wt, depth);
      if (f0End < 0) return { bytes: new Uint8Array(0), found: false, valid: false };
      pos = f0End;
      continue;
    }
    if (fnum === targetField && wt === WireString) {
      if (pos >= n) return { bytes: new Uint8Array(0), found: false, valid: false };
      let strLen: number;
      let sStart: number;
      const lb = body[pos]!;
      if ((lb & 1) !== 0) {
        strLen = lb >>> 1;
        sStart = pos + 1;
      } else {
        const [len64, ln] = decodeVarintBigInt(body, pos, n);
        if (ln === 0 || len64 > BigInt(n - (pos + ln))) {
          return { bytes: new Uint8Array(0), found: false, valid: false };
        }
        strLen = Number(len64);
        sStart = pos + ln;
      }
      const sEnd = sStart + strLen;
      if (sEnd > n) return { bytes: new Uint8Array(0), found: false, valid: false };
      try {
        assertValidUTF8(body, sStart, sEnd);
      } catch {
        return { bytes: new Uint8Array(0), found: false, valid: false };
      }
      lastBytes = body.subarray(sStart, sEnd);
      found = true;
      pos = sEnd;
      continue;
    }
    const nextPos = skipValidatedValue(body, pos, wt);
    if (nextPos < 0) return { bytes: new Uint8Array(0), found: false, valid: false };
    pos = nextPos;
  }
  return { bytes: lastBytes, found, valid: true };
}

export function readNestedStringBytes(
  packet: Uint8Array,
  subMsgField: number,
  targetField: number,
): [bytes: Uint8Array, ok: boolean] {
  let lastBytes: Uint8Array = new Uint8Array(0);
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      subMsgField,
      WireSubMsg,
      0,
    );
    if (!valid) return [new Uint8Array(0), false];
    if (!matched) return [lastBytes, found];
    pos = nextPos;
    const scanned = scanStringBytesInSubMsg(body, targetField, 1);
    if (!scanned.valid) {
      return [new Uint8Array(0), false];
    }
    if (scanned.found) {
      lastBytes = scanned.bytes;
      found = true;
    }
  }
}

export function readNestedString(
  packet: Uint8Array,
  subMsgField: number,
  targetField: number,
): [value: string, ok: boolean] {
  const [b, ok] = readNestedStringBytes(packet, subMsgField, targetField);
  if (!ok) return ['', false];
  return [decodeUTF8(b), true];
}

export function readArrNestedString(
  packet: Uint8Array,
  arrField: number,
  index: number,
  targetField: number,
): [value: string, ok: boolean] {
  const [elem, ok] = readSubMsgArrElem(packet, arrField, index);
  if (!ok) return ['', false];
  return readString(elem, targetField);
}

// ============================================================================
// Packed & Counted Array Readers
// ============================================================================

function validateCountedArrBody(
  body: Uint8Array,
  elemType: number,
  count: number,
  startP: number,
  depth = 0,
): boolean {
  if (depth + 1 > MaxNestingDepth) return false;
  const n = body.length;
  let p = startP;
  switch (elemType) {
    case WireBoolFalse: {
      if (n - p !== count) return false;
      for (let i = 0; i < count; i++) {
        const b = body[p + i]!;
        if (b !== 0 && b !== 1) return false;
      }
      return true;
    }
    case WireFixed32:
    case WireSfixed32:
    case WireFloat32:
      return n - p === count * 4;
    case WireFixed64:
    case WireSfixed64:
    case WireFloat64:
      return n - p === count * 8;
    case WireString: {
      for (let i = 0; i < count; i++) {
        if (p >= n) return false;
        const [sLen, sn] = decodeVarintBigInt(body, p);
        if (sn === 0 || sLen > BigInt(n - (p + sn))) return false;
        p += sn;
        const end = p + Number(sLen);
        try {
          decodeUTF8(body, p, end);
        } catch {
          return false;
        }
        p = end;
      }
      return p === n;
    }
    case WireBytes: {
      for (let i = 0; i < count; i++) {
        if (p >= n) return false;
        const [bLen, bn] = decodeVarintBigInt(body, p);
        if (bn === 0 || bLen > BigInt(n - (p + bn))) return false;
        p += bn + Number(bLen);
      }
      return p === n;
    }
    case WireUint:
    case WireSint: {
      for (let i = 0; i < count; i++) {
        if (p >= n) return false;
        const [, vn] = decodeVarintBigInt(body, p);
        if (vn === 0) return false;
        p += vn;
      }
      return p === n;
    }
    case WireSubMsg: {
      for (let i = 0; i < count; i++) {
        if (p >= n) return false;
        const [sLen, sn] = decodeVarintBigInt(body, p);
        if (sn === 0 || sLen > BigInt(n - (p + sn))) return false;
        p += sn;
        const end = p + Number(sLen);
        try {
          validateMessage(body.subarray(p, end), depth + 2);
        } catch {
          return false;
        }
        p = end;
      }
      return p === n;
    }
    default: {
      for (let i = 0; i < count; i++) {
        try {
          p = validateValue(body, p, elemType, depth + 1);
        } catch {
          return false;
        }
      }
      return p === n;
    }
  }
}

export function countedArrLen(
  packet: Uint8Array,
  fieldNum: number,
  expElemWT?: number,
  depth = 0,
): number {
  let total = 0;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return 0;
    if (!matched) return total;
    pos = nextPos;
    const [elemType, c, startP, headerOk] = parseArrayHeader(body);
    if (!headerOk) return 0;
    if (expElemWT !== undefined && elemType !== expElemWT) {
      return 0;
    }
    if (!validateCountedArrBody(body, elemType, c, startP, depth)) {
      return 0;
    }
    total += c;
  }
}

export function appendStringArrBody(
  dst: string[],
  body: Uint8Array,
  budget?: DecodeBudget,
): [out: string[], ok: boolean] {
  const origLen = dst.length;
  const n = body.length;
  const [elemType, c, startP, ok] = parseArrayHeader(body);
  if (!ok || elemType !== WireString) return [[], false];
  budget?.consume(c, 8);
  let p = startP;
  for (let i = 0; i < c; i++) {
    if (p >= n) {
      dst.length = origLen;
      return [[], false];
    }
    const sb = body[p]!;
    let lenNum: number;
    if ((sb & 1) !== 0) {
      lenNum = sb >>> 1;
      p += 1;
    } else if ((sb & 2) !== 0) {
      if (p + 2 > n) {
        dst.length = origLen;
        return [[], false];
      }
      lenNum = (sb | (body[p + 1]! << 8)) >>> 2;
      p += 2;
    } else {
      const [sLen, sn] = decodeVarintBigInt(body, p);
      if (sn === 0 || sLen > BigInt(n - (p + sn))) {
        dst.length = origLen;
        return [[], false];
      }
      p += sn;
      lenNum = Number(sLen);
    }
    if (p + lenNum > n) {
      dst.length = origLen;
      return [[], false];
    }
    budget?.consumeBytes(lenNum);
    try {
      dst.push(decodeUTF8(body, p, p + lenNum));
    } catch {
      dst.length = origLen;
      return [[], false];
    }
    p += lenNum;
  }
  if (p !== n) {
    dst.length = origLen;
    return [[], false];
  }
  return [dst, true];
}

export function appendBytesArrBody(
  dst: Uint8Array[],
  body: Uint8Array,
  zeroCopy = false,
  budget?: DecodeBudget,
): [out: Uint8Array[], ok: boolean] {
  const origLen = dst.length;
  const [elemType, c, startP, ok] = parseArrayHeader(body);
  if (!ok || elemType !== WireBytes) {
    return [[], false];
  }
  budget?.consume(c, 8);
  let p = startP;
  for (let i = 0; i < c; i++) {
    const [sLen, sn] = decodeVarintBigInt(body, p);
    if (sn === 0 || sLen > BigInt(body.length - (p + sn))) {
      dst.length = origLen;
      return [[], false];
    }
    p += sn;
    const lenNum = Number(sLen);
    budget?.consumeBytes(lenNum);
    const sub = body.subarray(p, p + lenNum);
    dst.push(zeroCopy ? sub : sub.slice());
    p += lenNum;
  }
  if (p !== body.length) {
    dst.length = origLen;
    return [[], false];
  }
  return [dst, true];
}

export function appendBoolArrBody(
  dst: boolean[],
  body: Uint8Array,
  budget?: DecodeBudget,
): [out: boolean[], ok: boolean] {
  const origLen = dst.length;
  const [elemType, c, startP, ok] = parseArrayHeader(body);
  if (!ok || elemType !== WireBoolFalse || body.length - startP !== c) {
    return [[], false];
  }
  budget?.consume(c, 8);
  for (let i = 0; i < c; i++) {
    const b = body[startP + i]!;
    if (b !== 0 && b !== 1) {
      dst.length = origLen;
      return [[], false];
    }
    dst.push(b === 1);
  }
  return [dst, true];
}

export function appendUint32ArrBody(
  dst: number[],
  body: Uint8Array,
  budget?: DecodeBudget,
): [out: number[], ok: boolean] {
  const origLen = dst.length;
  const n = body.length;
  const [elemType, c, startP, ok] = parseArrayHeader(body);
  if (!ok || elemType !== WireUint) return [[], false];
  budget?.consume(c, 8);
  let p = startP;
  for (let i = 0; i < c; i++) {
    if (p >= n) {
      dst.length = origLen;
      return [[], false];
    }
    const vb = body[p]!;
    if ((vb & 1) !== 0) {
      dst.push(vb >>> 1);
      p += 1;
    } else if ((vb & 2) !== 0) {
      if (p + 2 > n) {
        dst.length = origLen;
        return [[], false];
      }
      dst.push((vb | (body[p + 1]! << 8)) >>> 2);
      p += 2;
    } else if ((vb & 4) !== 0) {
      if (p + 4 > n) {
        dst.length = origLen;
        return [[], false];
      }
      dst.push(
        ((vb | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 3) >>> 0,
      );
      p += 4;
    } else {
      if (vb !== 0 || p + 9 > n) {
        dst.length = origLen;
        return [[], false];
      }
      const lo =
        (body[p + 1]! | (body[p + 2]! << 8) | (body[p + 3]! << 16) | (body[p + 4]! << 24)) >>> 0;
      dst.push(lo);
      p += 9;
    }
  }
  if (p !== n) {
    dst.length = origLen;
    return [[], false];
  }
  return [dst, true];
}

export function appendEnumArrBody(
  dst: number[],
  body: Uint8Array,
  budget?: DecodeBudget,
): [out: number[], ok: boolean] {
  const origLen = dst.length;
  const n = body.length;
  const [elemType, c, startP, ok] = parseArrayHeader(body);
  if (!ok || elemType !== WireSint) {
    return [[], false];
  }
  budget?.consume(c, 8);
  let p = startP;
  dst.length = origLen + c;
  for (let i = 0; i < c; i++) {
    if (p >= n) {
      dst.length = origLen;
      return [[], false];
    }
    const vb = body[p]!;
    if ((vb & 1) !== 0) {
      const u = vb >>> 1;
      dst[origLen + i] = (u >>> 1) ^ -(u & 1);
      p += 1;
    } else if ((vb & 2) !== 0) {
      if (p + 2 > n) {
        dst.length = origLen;
        return [[], false];
      }
      const u = (vb | (body[p + 1]! << 8)) >>> 2;
      dst[origLen + i] = (u >>> 1) ^ -(u & 1);
      p += 2;
    } else if ((vb & 4) !== 0) {
      if (p + 4 > n) {
        dst.length = origLen;
        return [[], false];
      }
      const u =
        ((vb | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 3) >>> 0;
      dst[origLen + i] = (u >>> 1) ^ -(u & 1);
      p += 4;
    } else {
      const [v, vn] = decodeVarintBigInt(body, p, n);
      if (vn === 0) {
        dst.length = origLen;
        return [[], false];
      }
      p += vn;
      dst[origLen + i] = decodeZigZag32(v);
    }
  }
  if (p !== n) {
    dst.length = origLen;
    return [[], false];
  }
  return [dst, true];
}

export const appendSint32ArrBody = appendEnumArrBody;

export function appendUintArrAutoBody(
  dst: (number | bigint)[],
  body: Uint8Array,
  budget?: DecodeBudget,
): [out: (number | bigint)[], ok: boolean] {
  const origLen = dst.length;
  const n = body.length;
  const [elemType, c, startP, ok] = parseArrayHeader(body);
  if (!ok || elemType !== WireUint) {
    return [[], false];
  }
  budget?.consume(c, 8);
  let p = startP;
  dst.length = origLen + c;
  for (let i = 0; i < c; i++) {
    if (p >= n) {
      dst.length = origLen;
      return [[], false];
    }
    const vb = body[p]!;
    if ((vb & 1) !== 0) {
      dst[origLen + i] = vb >>> 1;
      p += 1;
    } else if ((vb & 2) !== 0) {
      if (p + 2 > n) {
        dst.length = origLen;
        return [[], false];
      }
      dst[origLen + i] = (vb | (body[p + 1]! << 8)) >>> 2;
      p += 2;
    } else if ((vb & 4) !== 0) {
      if (p + 4 > n) {
        dst.length = origLen;
        return [[], false];
      }
      dst[origLen + i] =
        ((vb | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 3) >>> 0;
      p += 4;
    } else {
      if (vb !== 0 || p + 9 > n) {
        dst.length = origLen;
        return [[], false];
      }
      const lo =
        (body[p + 1]! | (body[p + 2]! << 8) | (body[p + 3]! << 16) | (body[p + 4]! << 24)) >>> 0;
      const hi =
        (body[p + 5]! | (body[p + 6]! << 8) | (body[p + 7]! << 16) | (body[p + 8]! << 24)) >>> 0;
      dst[origLen + i] = hi <= 0x1fffff ? hi * 0x100000000 + lo : (BigInt(hi) << 32n) | BigInt(lo);
      p += 9;
    }
  }
  if (p !== n) {
    dst.length = origLen;
    return [[], false];
  }
  return [dst, true];
}

export function appendSintArrAutoBody(
  dst: (number | bigint)[],
  body: Uint8Array,
  budget?: DecodeBudget,
): [out: (number | bigint)[], ok: boolean] {
  const origLen = dst.length;
  const n = body.length;
  const [elemType, c, startP, ok] = parseArrayHeader(body);
  if (!ok || elemType !== WireSint) {
    return [[], false];
  }
  budget?.consume(c, 8);
  let p = startP;
  dst.length = origLen + c;
  for (let i = 0; i < c; i++) {
    if (p >= n) {
      dst.length = origLen;
      return [[], false];
    }
    const vb = body[p]!;
    if ((vb & 1) !== 0) {
      const u = vb >>> 1;
      dst[origLen + i] = (u >>> 1) ^ -(u & 1);
      p += 1;
    } else if ((vb & 2) !== 0) {
      if (p + 2 > n) {
        dst.length = origLen;
        return [[], false];
      }
      const u = (vb | (body[p + 1]! << 8)) >>> 2;
      dst[origLen + i] = (u >>> 1) ^ -(u & 1);
      p += 2;
    } else if ((vb & 4) !== 0) {
      if (p + 4 > n) {
        dst.length = origLen;
        return [[], false];
      }
      const u =
        ((vb | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 3) >>> 0;
      dst[origLen + i] = (u >>> 1) ^ -(u & 1);
      p += 4;
    } else {
      if (vb !== 0 || p + 9 > n) {
        dst.length = origLen;
        return [[], false];
      }
      const lo =
        (body[p + 1]! | (body[p + 2]! << 8) | (body[p + 3]! << 16) | (body[p + 4]! << 24)) >>> 0;
      const hi =
        (body[p + 5]! | (body[p + 6]! << 8) | (body[p + 7]! << 16) | (body[p + 8]! << 24)) >>> 0;
      if (hi < 0x3fffff || (hi === 0x3fffff && lo !== 0xffffffff)) {
        const half = hi * 2147483648 + (lo >>> 1);
        dst[origLen + i] = (lo & 1) === 0 ? half : -(half + 1);
      } else {
        const u64 = (BigInt(hi) << 32n) | BigInt(lo);
        dst[origLen + i] = BigInt.asIntN(64, (u64 >> 1n) ^ -(u64 & 1n));
      }
      p += 9;
    }
  }
  if (p !== n) {
    dst.length = origLen;
    return [[], false];
  }
  return [dst, true];
}

export function appendFloat32ArrBody(
  dst: number[],
  body: Uint8Array,
  budget?: DecodeBudget,
): [out: number[], ok: boolean] {
  const [elemType, c, startP, ok] = parseArrayHeader(body);
  if (!ok || elemType !== WireFloat32 || body.length - startP !== c * 4) {
    return [[], false];
  }
  budget?.consume(c, 8);
  if (c === 0) return [dst, true];
  const base = dst.length;
  dst.length = base + c;
  const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let off = startP;
  for (let i = 0; i < c; i++) {
    dst[base + i] = dv.getFloat32(off, true);
    off += 4;
  }
  return [dst, true];
}

export function appendFloat64ArrBody(
  dst: number[],
  body: Uint8Array,
  budget?: DecodeBudget,
): [out: number[], ok: boolean] {
  const [elemType, c, startP, ok] = parseArrayHeader(body);
  if (!ok || elemType !== WireFloat64 || body.length - startP !== c * 8) {
    return [[], false];
  }
  budget?.consume(c, 8);
  if (c === 0) return [dst, true];
  const base = dst.length;
  dst.length = base + c;
  const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let off = startP;
  for (let i = 0; i < c; i++) {
    dst[base + i] = dv.getFloat64(off, true);
    off += 8;
  }
  return [dst, true];
}

export function readStringArr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: string[], ok: boolean] {
  const out: string[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    found = true;
    const [, ok] = appendStringArrBody(out, body);
    if (!ok) return [[], false];
  }
}

export function readUint32Arr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number[], ok: boolean] {
  const out: number[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    found = true;
    const [, ok] = appendUint32ArrBody(out, body);
    if (!ok) return [[], false];
  }
}

export function readEnumArr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number[], ok: boolean] {
  const out: number[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    found = true;
    const [, ok] = appendEnumArrBody(out, body);
    if (!ok) return [[], false];
  }
}

export const readSint32Arr = readEnumArr;

export function readSintArr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: (number | bigint)[], ok: boolean] {
  const out: (number | bigint)[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    found = true;
    const [, ok] = appendSintArrAutoBody(out, body);
    if (!ok) return [[], false];
  }
}

export function readFloat32Arr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number[], ok: boolean] {
  const out: number[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    found = true;
    const [, ok] = appendFloat32ArrBody(out, body);
    if (!ok) return [[], false];
  }
}

export function readFloat64Arr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number[], ok: boolean] {
  const out: number[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    found = true;
    const [, ok] = appendFloat64ArrBody(out, body);
    if (!ok) return [[], false];
  }
}

export function readBytesArr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: Uint8Array[], ok: boolean] {
  const out: Uint8Array[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    found = true;
    const [, ok] = appendBytesArrBody(out, body, false);
    if (!ok) return [[], false];
  }
}

/**
 * Reads a `WireArray(WireBytes)` field returning zero-copy `Uint8Array.subarray` element views.
 */
export function readBytesArrView(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: Uint8Array[], ok: boolean] {
  const out: Uint8Array[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    found = true;
    const [, ok] = appendBytesArrBody(out, body, true);
    if (!ok) return [[], false];
  }
}

export function readBoolArr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: boolean[], ok: boolean] {
  const out: boolean[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    found = true;
    const [, ok] = appendBoolArrBody(out, body);
    if (!ok) return [[], false];
  }
}

export function readUintArr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: (number | bigint)[], ok: boolean] {
  const out: (number | bigint)[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    found = true;
    const [, ok] = appendUintArrAutoBody(out, body);
    if (!ok) return [[], false];
  }
}

export function readFixed32Arr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number[], ok: boolean] {
  const out: number[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    const [elemType, c, startP, ok] = parseArrayHeader(body);
    if (!ok || elemType !== WireFixed32 || body.length - startP !== c * 4) {
      return [[], false];
    }
    found = true;
    const base = out.length;
    out.length = base + c;
    let off = startP;
    for (let i = 0; i < c; i++) {
      out[base + i] =
        (body[off]! | (body[off + 1]! << 8) | (body[off + 2]! << 16) | (body[off + 3]! << 24)) >>>
        0;
      off += 4;
    }
  }
}

export function readSfixed32Arr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: number[], ok: boolean] {
  const out: number[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    const [elemType, c, startP, ok] = parseArrayHeader(body);
    if (!ok || elemType !== WireSfixed32 || body.length - startP !== c * 4) {
      return [[], false];
    }
    found = true;
    const base = out.length;
    out.length = base + c;
    let off = startP;
    for (let i = 0; i < c; i++) {
      out[base + i] =
        body[off]! | (body[off + 1]! << 8) | (body[off + 2]! << 16) | (body[off + 3]! << 24) | 0;
      off += 4;
    }
  }
}

export function readFixed64Arr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: (number | bigint)[], ok: boolean] {
  const out: (number | bigint)[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    const [elemType, c, startP, ok] = parseArrayHeader(body);
    if (!ok || elemType !== WireFixed64 || body.length - startP !== c * 8) {
      return [[], false];
    }
    found = true;
    const base = out.length;
    out.length = base + c;
    let off = startP;
    for (let i = 0; i < c; i++) {
      const lo =
        (body[off]! | (body[off + 1]! << 8) | (body[off + 2]! << 16) | (body[off + 3]! << 24)) >>>
        0;
      const hi =
        (body[off + 4]! |
          (body[off + 5]! << 8) |
          (body[off + 6]! << 16) |
          (body[off + 7]! << 24)) >>>
        0;
      out[base + i] = hi <= 0x1fffff ? hi * 0x100000000 + lo : (BigInt(hi) << 32n) | BigInt(lo);
      off += 8;
    }
  }
}

export function readSfixed64Arr(
  packet: Uint8Array,
  fieldNum: number,
  depth = 0,
): [value: (number | bigint)[], ok: boolean] {
  const out: (number | bigint)[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    const [elemType, c, startP, ok] = parseArrayHeader(body);
    if (!ok || elemType !== WireSfixed64 || body.length - startP !== c * 8) {
      return [[], false];
    }
    found = true;
    const base = out.length;
    out.length = base + c;
    let off = startP;
    for (let i = 0; i < c; i++) {
      const lo =
        (body[off]! | (body[off + 1]! << 8) | (body[off + 2]! << 16) | (body[off + 3]! << 24)) >>>
        0;
      const hi =
        body[off + 4]! |
        (body[off + 5]! << 8) |
        (body[off + 6]! << 16) |
        (body[off + 7]! << 24) |
        0;
      out[base + i] =
        (hi >= -0x1fffff && hi <= 0x1fffff) || (hi === -0x200000 && lo !== 0)
          ? hi * 0x100000000 + lo
          : (BigInt(hi) << 32n) + BigInt(lo);
      off += 8;
    }
  }
}

export function readSubMsgMerged<T>(
  packet: Uint8Array,
  fieldNum: number,
  decodeFn: (sub: Uint8Array, target?: T, merge?: boolean, startPos?: number, endPos?: number) => T,
  depth = 0,
): [value: T | null, ok: boolean] {
  if (depth > MaxNestingDepth) return [null, false];
  let out: T | undefined;
  let found = false;
  let pos = 0;
  const n = packet.length;
  const useRange = decodeFn.length >= 4;
  while (pos < n) {
    let fnum: number;
    let wt: number;
    const b0 = packet[pos]!;
    if ((b0 & 1) !== 0) {
      fnum = b0 >>> 5;
      wt = (b0 >>> 1) & 0x0f;
      pos += 1;
    } else if ((b0 & 2) !== 0) {
      if (pos + 2 > n) return [null, false];
      const u16 = (b0 | (packet[pos + 1]! << 8)) >>> 2;
      fnum = u16 >>> 4;
      wt = u16 & 0x0f;
      pos += 2;
    } else {
      const [tag, tn] = decodeVarintBigInt(packet, pos);
      if (tn === 0 || tag >> 4n > 536870911n) return [null, false];
      fnum = Number(tag >> 4n);
      wt = Number(tag & 0x0fn);
      pos += tn;
    }

    if (fnum === 0) {
      const f0End = validateField0At(packet, pos, wt, depth);
      if (f0End < 0) return [null, false];
      pos = f0End;
      continue;
    }

    if (fnum === fieldNum && wt === WireSubMsg) {
      if (pos >= n) return [null, false];
      let lenNum: number;
      const lb = packet[pos]!;
      if ((lb & 1) !== 0) {
        lenNum = lb >>> 1;
        pos += 1;
      } else if ((lb & 2) !== 0) {
        if (pos + 2 > n) return [null, false];
        lenNum = (lb | (packet[pos + 1]! << 8)) >>> 2;
        pos += 2;
      } else {
        const [bLen, bBytes] = decodeVarintBigInt(packet, pos);
        if (bBytes === 0 || bLen > BigInt(n - (pos + bBytes))) return [null, false];
        lenNum = Number(bLen);
        pos += bBytes;
      }
      if (pos + lenNum > n) return [null, false];
      try {
        out = useRange
          ? decodeFn(packet, out, found, pos, pos + lenNum)
          : decodeFn(packet.subarray(pos, pos + lenNum), out, found);
      } catch (err) {
        if (err instanceof Error && /MaxNestingDepth|nesting depth/i.test(err.message)) {
          throw err;
        }
        return [null, false];
      }
      found = true;
      pos += lenNum;
      continue;
    }

    const nextPos = skipValidatedValue(packet, pos, wt);
    if (nextPos < 0) {
      return [null, false];
    }
    pos = nextPos;
  }
  return [out ?? null, found];
}

export function readSubMsgArrDecoded<T>(
  packet: Uint8Array,
  fieldNum: number,
  decodeFn: (sub: Uint8Array) => T,
  depth = 0,
): [value: T[], ok: boolean] {
  const out: T[] = [];
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireArray,
      2,
      depth,
    );
    if (!valid) return [[], false];
    if (!matched) return [out, found];
    pos = nextPos;
    const [count, ok] = countSubMsgArrElems(body);
    if (!ok) return [[], false];
    found = true;
    let [, , p] = parseArrayHeader(body);
    const base = out.length;
    out.length = base + count;
    for (let i = 0; i < count; i++) {
      let elNum: number;
      const eb0 = body[p]!;
      if ((eb0 & 1) !== 0) {
        elNum = eb0 >>> 1;
        p += 1;
      } else if ((eb0 & 2) !== 0) {
        elNum = (eb0 | (body[p + 1]! << 8)) >>> 2;
        p += 2;
      } else if ((eb0 & 4) !== 0) {
        elNum =
          ((eb0 | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 3) >>> 0;
        p += 4;
      } else {
        const [el, en] = decodeVarintBigInt(body, p);
        p += en;
        elNum = Number(el);
      }
      try {
        out[base + i] = decodeFn(body.subarray(p, p + elNum));
      } catch (err) {
        if (err instanceof Error && /MaxNestingDepth|nesting depth/i.test(err.message)) {
          throw err;
        }
        return [[], false];
      }
      p += elNum;
    }
  }
}

function readMapEntryPayload(
  body: Uint8Array,
  p: number,
  wt: number,
  scalarKind: string,
  decodeSubMsg?: (sub: Uint8Array) => unknown,
): [val: unknown, nextPos: number] {
  switch (wt) {
    case WireString: {
      const [len, ln] = decodeVarintBigInt(body, p);
      if (ln === 0 || len > BigInt(body.length - (p + ln))) {
        throw new Error('omnibuf: truncated map string');
      }
      const s = decodeUTF8(body, p + ln, p + ln + Number(len));
      return [s, p + ln + Number(len)];
    }
    case WireBytes: {
      const [len, ln] = decodeVarintBigInt(body, p);
      if (ln === 0 || len > BigInt(body.length - (p + ln))) {
        throw new Error('omnibuf: truncated map bytes');
      }
      const b = body.subarray(p + ln, p + ln + Number(len)).slice();
      return [b, p + ln + Number(len)];
    }
    case WireBoolFalse: {
      if (p >= body.length || (body[p]! !== 0 && body[p]! !== 1)) {
        throw new Error('omnibuf: invalid map bool');
      }
      return [body[p]! === 1, p + 1];
    }
    case WireUint: {
      const [v, vn] = decodeVarintAuto(body, p);
      if (vn === 0) throw new Error('omnibuf: truncated map uint');
      if (scalarKind === 'bool') return [v !== 0 && v !== 0n, p + vn];
      if (scalarKind === 'uint32') {
        return [Number(BigInt(v) & 0xffffffffn) >>> 0, p + vn];
      }
      return [v, p + vn];
    }
    case WireSint: {
      const [v, vn] = decodeVarintBigInt(body, p);
      if (vn === 0) throw new Error('omnibuf: truncated map sint');
      const s = decodeZigZagAuto(v);
      if (scalarKind === 'int32' || scalarKind === 'sint32' || scalarKind === 'enum') {
        return [typeof s === 'bigint' ? Number(BigInt.asIntN(32, s)) : s | 0, p + vn];
      }
      return [s, p + vn];
    }
    case WireFixed32: {
      if (body.length - p < 4) throw new Error('omnibuf: truncated map fixed32');
      const bits =
        (body[p]! | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 0;
      return [bits, p + 4];
    }
    case WireSfixed32: {
      if (body.length - p < 4) throw new Error('omnibuf: truncated map sfixed32');
      const bits = body[p]! | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24) | 0;
      return [bits, p + 4];
    }
    case WireFloat32: {
      if (body.length - p < 4) throw new Error('omnibuf: truncated map float32');
      const bits =
        (body[p]! | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 0;
      return [float32FromBits(bits), p + 4];
    }
    case WireFixed64: {
      if (body.length - p < 8) throw new Error('omnibuf: truncated map fixed64');
      const lo =
        (body[p]! | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 0;
      const hi =
        (body[p + 4]! | (body[p + 5]! << 8) | (body[p + 6]! << 16) | (body[p + 7]! << 24)) >>> 0;
      return [hi <= 0x1fffff ? hi * 0x100000000 + lo : (BigInt(hi) << 32n) | BigInt(lo), p + 8];
    }
    case WireSfixed64: {
      if (body.length - p < 8) throw new Error('omnibuf: truncated map sfixed64');
      const lo =
        (body[p]! | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 0;
      const hi =
        body[p + 4]! | (body[p + 5]! << 8) | (body[p + 6]! << 16) | (body[p + 7]! << 24) | 0;
      return [
        (hi >= -0x1fffff && hi <= 0x1fffff) || (hi === -0x200000 && lo !== 0)
          ? hi * 0x100000000 + lo
          : (BigInt(hi) << 32n) + BigInt(lo),
        p + 8,
      ];
    }
    case WireFloat64: {
      if (body.length - p < 8) throw new Error('omnibuf: truncated map float64');
      return [readFloat64At(body, p), p + 8];
    }
    case WireSubMsg: {
      const [len, ln] = decodeVarintBigInt(body, p);
      if (ln === 0 || len > BigInt(body.length - (p + ln))) {
        throw new Error('omnibuf: truncated map submsg');
      }
      const sub = body.subarray(p + ln, p + ln + Number(len));
      return [decodeSubMsg ? decodeSubMsg(sub) : sub, p + ln + Number(len)];
    }
    default:
      throw new Error(`omnibuf: unsupported map wire type ${wt}`);
  }
}

function expectedMapEntryWireType(kind: string): number {
  switch (kind) {
    case 'uint32':
    case 'uint64':
      return WireUint;
    case 'int32':
    case 'int64':
    case 'sint32':
    case 'sint64':
    case 'enum':
      return WireSint;
    case 'bool':
      return WireBoolFalse;
    case 'fixed32':
      return WireFixed32;
    case 'fixed64':
      return WireFixed64;
    case 'sfixed32':
      return WireSfixed32;
    case 'sfixed64':
      return WireSfixed64;
    case 'float32':
      return WireFloat32;
    case 'float64':
      return WireFloat64;
    case 'string':
      return WireString;
    case 'bytes':
      return WireBytes;
    case 'submsg':
      return WireSubMsg;
    default:
      return -1;
  }
}

type MapScalarValueType<T extends string> = T extends 'string'
  ? string
  : T extends 'bytes'
    ? Uint8Array
    : T extends 'bool'
      ? boolean
      : T extends 'uint64' | 'sint64' | 'int64' | 'fixed64' | 'sfixed64'
        ? number | bigint
        : T extends
              | 'uint32'
              | 'sint32'
              | 'int32'
              | 'fixed32'
              | 'sfixed32'
              | 'float32'
              | 'float64'
              | 'enum'
          ? number
          : unknown;

export function readTypedMap<V>(
  packet: Uint8Array,
  fieldNum: number,
  keyType: string,
  valType: 'submsg',
  decodeSubMsg: (sub: Uint8Array) => V,
  depth?: number,
): [value: Record<string, V>, ok: boolean];
export function readTypedMap<K extends string>(
  packet: Uint8Array,
  fieldNum: number,
  keyType: string,
  valType: K,
  decodeSubMsg?: undefined,
  depth?: number,
): [value: Record<string, MapScalarValueType<K>>, ok: boolean];
export function readTypedMap<V = unknown>(
  packet: Uint8Array,
  fieldNum: number,
  keyType: string,
  valType: string,
  decodeSubMsg?: (sub: Uint8Array) => V,
  depth?: number,
): [value: Record<string, V>, ok: boolean];
export function readTypedMap<V = unknown>(
  packet: Uint8Array,
  fieldNum: number,
  keyType: string,
  valType: string,
  decodeSubMsg?: (sub: Uint8Array) => V,
  depth = 0,
): [value: Record<string, V>, ok: boolean] {
  if (depth + 1 > MaxNestingDepth) {
    throw new Error(
      `omnibuf: nesting depth ${depth + 1} exceeds MaxNestingDepth (${MaxNestingDepth})`,
    );
  }
  const expKeyWT = expectedMapEntryWireType(keyType);
  const expValWT = expectedMapEntryWireType(valType);
  if (expKeyWT < 0 || expValWT < 0) {
    return [{}, false];
  }
  const out: Record<string, V> = {};
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(
      packet,
      pos,
      fieldNum,
      WireMap,
      3,
      depth,
    );
    if (!valid) return [{}, false];
    if (!matched) return [out, found];
    pos = nextPos;
    const [keyWT, valWT, c, startP, ok] = parseMapHeader(body);
    if (!ok || keyWT !== expKeyWT || valWT !== expValWT) {
      return [{}, false];
    }
    found = true;
    let p = startP;
    try {
      for (let i = 0; i < c; i++) {
        const [kVal, p1] = readMapEntryPayload(body, p, keyWT, keyType);
        const [vVal, p2] = readMapEntryPayload(body, p1, valWT, valType, decodeSubMsg);
        p = p2;
        const kStr = String(kVal);
        if (kStr === '__proto__') {
          Object.defineProperty(out, kStr, {
            value: vVal,
            writable: true,
            enumerable: true,
            configurable: true,
          });
        } else {
          out[kStr] = vVal as V;
        }
      }
    } catch (err) {
      if (err instanceof Error && /MaxNestingDepth|nesting depth/i.test(err.message)) {
        throw err;
      }
      return [{}, false];
    }
    if (p !== body.length) {
      return [{}, false];
    }
  }
}

// ============================================================================
// Zero-Allocation Map Lookup (LookupMapStringUint)
// ============================================================================

export function lookupMapStringUint(
  packet: Uint8Array,
  fieldNum: number,
  targetKey: string,
): [value: number | bigint, ok: boolean] {
  let lastVal: number | bigint = 0;
  let found = false;
  let pos = 0;
  while (true) {
    const { body, nextPos, matched, valid } = nextContainerField(packet, pos, fieldNum, WireMap, 3);
    if (!valid) return [0, false];
    if (!matched) return [lastVal, found];
    pos = nextPos;
    const [keyWT, valWT, c, startP, ok] = parseMapHeader(body);
    if (!ok || keyWT !== WireString || valWT !== WireUint) {
      return [0, false];
    }
    let p = startP;
    for (let i = 0; i < c; i++) {
      const [kLen, kn] = decodeVarintBigInt(body, p);
      if (kn === 0 || kLen > BigInt(body.length - (p + kn))) {
        return [0, false];
      }
      p += kn;
      const kLenNum = Number(kLen);
      let k: string;
      try {
        k = decodeUTF8(body, p, p + kLenNum);
      } catch {
        return [0, false];
      }
      p += kLenNum;
      const [v, vn] = decodeVarintAuto(body, p);
      if (vn === 0) return [0, false];
      p += vn;
      if (k === targetKey) {
        lastVal = v;
        found = true;
      }
    }
    if (p !== body.length) {
      return [0, false];
    }
  }
}

// ============================================================================
// Opaque API Runtime Support: Oneof Resolution & Zero-Decode Wire Splicing
// ============================================================================

/**
 * Scans top-level field headers in `packet` to determine which member of a `oneof` group
 * is selected ("last valid write wins"). If `targetField` is the active member, returns
 * the suffix slice of `packet` starting at the beginning of `targetField`'s final uninterrupted
 * streak; otherwise returns `null`.
 */
export function activeOneofSlice(
  packet: Uint8Array,
  targetField: number,
  oneofSpecs: readonly (readonly [fieldNum: number, wireMask: number])[],
  depth = 0,
): Uint8Array | null {
  if (depth > MaxNestingDepth) {
    return null;
  }
  let pos = 0;
  const n = packet.length;
  let activeField = -1;
  let streakStart = 0;

  while (pos < n) {
    const fieldStart = pos;
    let fnum: number;
    let wt: number;
    const b0 = packet[pos]!;
    if ((b0 & 1) !== 0) {
      fnum = b0 >>> 5;
      wt = (b0 >>> 1) & 0x0f;
      pos += 1;
    } else if ((b0 & 2) !== 0) {
      if (pos + 2 > n) return null;
      const u16 = (b0 | (packet[pos + 1]! << 8)) >>> 2;
      fnum = u16 >>> 4;
      wt = u16 & 0x0f;
      pos += 2;
    } else {
      const [tag, tn] = decodeVarintBigInt(packet, pos);
      if (tn === 0 || tag >> 4n > 536870911n) {
        return null;
      }
      fnum = Number(tag >> 4n);
      wt = Number(tag & 0x0fn);
      pos += tn;
    }

    if (fnum === 0) {
      const f0End = validateField0At(packet, pos, wt, depth);
      if (f0End < 0) {
        return null;
      }
      pos = f0End;
      continue;
    }

    for (let i = 0; i < oneofSpecs.length; i++) {
      const spec = oneofSpecs[i]!;
      if (spec[0] === fnum && ((spec[1] >>> wt) & 1) !== 0) {
        if (activeField !== fnum) {
          activeField = fnum;
          streakStart = fieldStart;
        }
        break;
      }
    }

    const nextPos = skipValidatedValue(packet, pos, wt);
    if (nextPos < 0) {
      return null;
    }
    pos = nextPos;
  }

  if (activeField !== targetField) {
    return null;
  }
  return packet.subarray(streakStart);
}

const sharedSpliceEncoder = new Encoder(8192);
let sharedSpliceInUse = false;

function extractDirtySetFromBigInt(mask: bigint, maxField: number): Set<number> {
  const dirtySet = new Set<number>();
  let remMask = mask & ~1n;
  let bitBase = 0;
  while (remMask !== 0n && bitBase <= maxField) {
    if ((remMask & 0xffffffffffffffffn) === 0n) {
      let shift = 64;
      while ((remMask & ((1n << BigInt(shift)) - 1n)) === 0n && bitBase + shift <= maxField) {
        shift *= 2;
      }
      if (shift > 64) shift >>= 1;
      remMask >>= BigInt(shift);
      bitBase += shift;
      continue;
    }
    let wordLo = Number(remMask & 0xffffffffn) >>> 0;
    let wordHi = Number((remMask >> 32n) & 0xffffffffn) >>> 0;
    while (wordLo !== 0) {
      const tz = 31 - Math.clz32(wordLo & -wordLo);
      const fn = bitBase + tz;
      if (fn >= 1 && fn <= maxField) dirtySet.add(fn);
      wordLo &= wordLo - 1;
    }
    while (wordHi !== 0) {
      const tz = 31 - Math.clz32(wordHi & -wordHi);
      const fn = bitBase + 32 + tz;
      if (fn >= 1 && fn <= maxField) dirtySet.add(fn);
      wordHi &= wordHi - 1;
    }
    remMask >>= 64n;
    bitBase += 64;
  }
  return dirtySet;
}

/**
 * Splices unmodified contiguous byte ranges from `raw` and invokes `appendDirty`
 * only for fields whose bit is set in `dirtyMask` (or present in a `ReadonlySet<number>`),
 * avoiding any decoding of untouched fields.
 */
export function spliceFields(
  raw: Uint8Array,
  dirtyMask: number | bigint | ReadonlySet<number>,
  maxField: number,
  appendDirty: (enc: Encoder, fieldNum: number) => void,
  enc?: Encoder,
  depth = 0,
): Uint8Array {
  if (maxField <= 30 && (typeof dirtyMask === 'number' || typeof dirtyMask === 'bigint')) {
    const mask32 = typeof dirtyMask === 'bigint' ? Number(dirtyMask & 0x7fffffffn) : dirtyMask | 0;
    if (mask32 === 0) {
      validateMessage(raw, depth);
      if (enc !== undefined) {
        enc.detachIfOverlaps(raw, 0);
        enc.writeRaw(raw);
        return enc.finish();
      }
      return raw.slice();
    }
    const useShared = enc === undefined && !sharedSpliceInUse;
    if (useShared) sharedSpliceInUse = true;
    const activeEnc = enc ?? (useShared ? sharedSpliceEncoder : new Encoder(raw.length + 64));
    let startPos = 0;
    try {
      if (useShared) {
        startPos = activeEnc.beginMessage(raw.length + 128);
      } else if (enc !== undefined) {
        activeEnc.detachIfOverlaps(raw, 64);
      } else {
        activeEnc.reset();
      }
      const n = raw.length;
      let pos = 0;
      let cleanStart = 0;
      let emitted32 = 0;

      while (pos < n) {
        const fieldStart = pos;
        let tag = 0;
        const b0 = raw[pos]!;
        if ((b0 & 1) !== 0) {
          tag = b0 >>> 1;
          pos += 1;
        } else if ((b0 & 2) !== 0) {
          if (pos + 2 > n) throw new Error('omnibuf: invalid tag while splicing');
          tag = ((b0 | (raw[pos + 1]! << 8)) >>> 2) >>> 0;
          pos += 2;
        } else {
          const [t64, width] = decodeVarintBigInt(raw, pos);
          if (!width || t64 >> 4n > 536870911n)
            throw new Error('omnibuf: invalid tag while splicing');
          tag = Number(t64);
          pos += width;
        }
        const fnum = tag <= 0x7fffffff ? tag >>> 4 : Math.floor(tag / 16);
        const wt = tag & 0x0f;
        if (fnum === 0) {
          if (wt !== WireSubMsg) {
            throw new Error('omnibuf: invalid Field #0 wire type');
          }
          const f0End = validateField0At(raw, pos, wt, depth);
          if (f0End < 0) {
            throw new Error('omnibuf: invalid Field #0');
          }
          pos = f0End;
        } else {
          pos = validateValue(raw, pos, wt, depth);
        }
        const fieldEnd = pos;

        const bit = fnum >= 1 && fnum <= maxField ? 1 << fnum : 0;
        if ((mask32 & bit) !== 0) {
          if (cleanStart < fieldStart) {
            activeEnc.writeRaw(raw.subarray(cleanStart, fieldStart));
          }
          if ((emitted32 & bit) === 0) {
            appendDirty(activeEnc, fnum);
            emitted32 |= bit;
          }
          cleanStart = fieldEnd;
        } else {
          emitted32 |= bit;
        }
      }

      if (cleanStart < n) {
        activeEnc.writeRaw(raw.subarray(cleanStart, n));
      }

      const rem = mask32 & ~emitted32;
      if (rem !== 0) {
        for (let fnum = 1; fnum <= maxField; fnum++) {
          if ((rem & (1 << fnum)) !== 0) {
            appendDirty(activeEnc, fnum);
          }
        }
      }

      return useShared ? activeEnc.endMessage(startPos) : activeEnc.finish();
    } catch (err) {
      if (useShared) activeEnc.abortMessage(startPos);
      throw err;
    } finally {
      if (useShared) sharedSpliceInUse = false;
    }
  }

  const dirtySet: ReadonlySet<number> =
    typeof dirtyMask === 'object' && dirtyMask !== null
      ? dirtyMask
      : extractDirtySetFromBigInt(
          typeof dirtyMask === 'bigint' ? dirtyMask : BigInt(dirtyMask >>> 0),
          maxField,
        );

  if (dirtySet.size === 0) {
    validateMessage(raw, depth);
    if (enc !== undefined) {
      enc.detachIfOverlaps(raw, 0);
      enc.writeRaw(raw);
      return enc.finish();
    }
    return raw.slice();
  }
  const activeEnc = enc ?? new Encoder(raw.length + 64);
  if (enc !== undefined) {
    activeEnc.detachIfOverlaps(raw, 64);
  } else {
    activeEnc.reset();
  }
  const n = raw.length;
  let pos = 0;
  let cleanStart = 0;
  const emittedSet = new Set<number>();

  while (pos < n) {
    const fieldStart = pos;
    let tag: number;
    const b0 = raw[pos]!;
    if ((b0 & 1) !== 0) {
      tag = b0 >>> 1;
      pos += 1;
    } else if ((b0 & 2) !== 0) {
      if (pos + 2 > n) throw new Error('omnibuf: invalid tag while splicing');
      tag = ((b0 | (raw[pos + 1]! << 8)) >>> 2) >>> 0;
      pos += 2;
    } else {
      const [t64, width] = decodeVarintBigInt(raw, pos);
      if (!width || t64 >> 4n > 536870911n) throw new Error('omnibuf: invalid tag while splicing');
      tag = Number(t64);
      pos += width;
    }
    const fnum = tag <= 0x7fffffff ? tag >>> 4 : Math.floor(tag / 16);
    const wt = tag & 0x0f;
    if (fnum === 0) {
      if (wt !== WireSubMsg) {
        throw new Error('omnibuf: invalid Field #0 wire type');
      }
      const f0End = validateField0At(raw, pos, wt, depth);
      if (f0End < 0) {
        throw new Error('omnibuf: invalid Field #0');
      }
      pos = f0End;
    } else {
      pos = validateValue(raw, pos, wt, depth);
    }
    const fieldEnd = pos;

    if (fnum >= 1 && fnum <= maxField && dirtySet.has(fnum)) {
      if (cleanStart < fieldStart) {
        activeEnc.writeRaw(raw.subarray(cleanStart, fieldStart));
      }
      if (!emittedSet.has(fnum)) {
        appendDirty(activeEnc, fnum);
        emittedSet.add(fnum);
      }
      cleanStart = fieldEnd;
    } else if (fnum >= 1) {
      emittedSet.add(fnum);
    }
  }

  if (cleanStart < n) {
    activeEnc.writeRaw(raw.subarray(cleanStart, n));
  }

  const remaining: number[] = [];
  for (const fn of dirtySet) {
    if (fn >= 1 && fn <= maxField && !emittedSet.has(fn)) {
      remaining.push(fn);
    }
  }
  if (remaining.length > 1) {
    remaining.sort((a, b) => a - b);
  }
  for (let i = 0; i < remaining.length; i++) {
    appendDirty(activeEnc, remaining[i]!);
  }

  return activeEnc.finish();
}

export interface OpaqueFieldSpan {
  tagStart: number;
  valEnd: number;
  multi: boolean;
}

/**
 * Performs a single linear header-hop scan over top-level fields in `packet` and records
 * byte ranges by field number for O(1) subsequent field access on Opaque views.
 */
export function indexTopLevelFields(packet: Uint8Array, depth = 0): Map<number, OpaqueFieldSpan> {
  const index = new Map<number, OpaqueFieldSpan>();
  let pos = 0;
  const n = packet.length;
  while (pos < n) {
    const tagStart = pos;
    const [tag, tn] = decodeVarintBigInt(packet, pos, n);
    if (tn === 0 || tag >> 4n > 536870911n) {
      index.clear();
      return index;
    }
    pos += tn;
    const fnum = Number(tag >> 4n);
    const wt = Number(tag & 0x0fn);
    if (fnum === 0) {
      const f0End = validateField0At(packet, pos, wt, depth);
      if (f0End < 0) {
        index.clear();
        return index;
      }
      pos = f0End;
      continue;
    }
    const valEnd = skipValidatedValue(packet, pos, wt);
    if (valEnd < 0) {
      index.clear();
      return index;
    }
    pos = valEnd;
    const prev = index.get(fnum);
    if (prev) {
      prev.tagStart = tagStart;
      prev.valEnd = valEnd;
      prev.multi = true;
    } else {
      index.set(fnum, { tagStart, valEnd, multi: false });
    }
  }
  return index;
}

/**
 * Returns a zero-copy subarray covering `fieldNum` when indexed once, or the full packet when
 * `fieldNum` appears multiple times (concatenated/repeated fields), or `null` when absent.
 */
export function sliceIndexedField(
  packet: Uint8Array,
  index: Map<number, OpaqueFieldSpan>,
  fieldNum: number,
): Uint8Array | null {
  const span = index.get(fieldNum);
  if (!span) return null;
  return span.multi ? packet : packet.subarray(span.tagStart, span.valEnd);
}
