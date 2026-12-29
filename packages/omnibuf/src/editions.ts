import {
  ProtoScalarType,
  parseFieldDescriptorType,
  type DescriptorProtoJSON,
  type EditionFeatures,
  type EnumDescriptorProtoJSON,
  type FileDescriptorProtoJSON,
} from './protobuf-es.js';
import { MaxNestingDepth, encodeUTF8 } from './wire.js';

const SUPPORTED_EDITIONS = new Set<number | string>([
  1000,
  1001,
  1002,
  'EDITION_2023',
  'EDITION_2024',
  'EDITION_2026',
]);

const LEGACY_SYNTAX_EDITIONS = new Set<number | string>([
  0,
  998,
  999,
  'EDITION_UNKNOWN',
  'EDITION_PROTO2',
  'EDITION_PROTO3',
]);

/** Returns true when `edition` is one of the supported Protobuf Editions (2023, 2024, 2026). */
export function isSupportedEdition(edition: number | string | undefined): boolean {
  return edition !== undefined && SUPPORTED_EDITIONS.has(edition);
}

/** Returns true when an extension extends a `google.protobuf.*Options` descriptor message. */
export function isDescriptorOptionExtension(ext: { extendee?: string } | undefined): boolean {
  if (!ext?.extendee) return false;
  const clean = ext.extendee.replace(/^\./, '');
  return /^google\.protobuf\.[A-Za-z0-9_]+Options$/.test(clean);
}

function isUnsetFeature(v: number | string | undefined): boolean {
  return (
    v === undefined || v === 0 || v === '' || (typeof v === 'string' && v.endsWith('_UNKNOWN'))
  );
}

/** Merge child Edition features over parent features, ignoring unset (`0` / `*_UNKNOWN`) values. */
export function mergeEditionFeatures(
  parent: EditionFeatures,
  child?: EditionFeatures,
): EditionFeatures {
  if (!child) return parent;
  const merged: EditionFeatures = { ...parent };
  if (!isUnsetFeature(child.fieldPresence)) merged.fieldPresence = child.fieldPresence;
  if (!isUnsetFeature(child.enumType)) merged.enumType = child.enumType;
  if (!isUnsetFeature(child.repeatedFieldEncoding)) {
    merged.repeatedFieldEncoding = child.repeatedFieldEncoding;
  }
  if (!isUnsetFeature(child.utf8Validation)) merged.utf8Validation = child.utf8Validation;
  if (!isUnsetFeature(child.messageEncoding)) merged.messageEncoding = child.messageEncoding;
  if (!isUnsetFeature(child.jsonFormat)) merged.jsonFormat = child.jsonFormat;
  if (!isUnsetFeature(child.enforceNamingStyle)) {
    merged.enforceNamingStyle = child.enforceNamingStyle;
  }
  if (!isUnsetFeature(child.defaultSymbolVisibility)) {
    merged.defaultSymbolVisibility = child.defaultSymbolVisibility;
  }
  if (!isUnsetFeature(child.enforceProtoLimits)) {
    merged.enforceProtoLimits = child.enforceProtoLimits;
  }
  return merged;
}

function isOpenEnumFeature(v: number | string | undefined): boolean {
  return v === 1 || v === 'OPEN';
}

function isExplicitPresenceFeature(v: number | string | undefined): boolean {
  return v === 1 || v === 'EXPLICIT';
}

function isAllowedPresenceFeature(v: number | string | undefined): boolean {
  return v === 1 || v === 2 || v === 'EXPLICIT' || v === 'IMPLICIT';
}

function isLegacyRequiredFeature(v: number | string | undefined): boolean {
  return v === 3 || v === 'LEGACY_REQUIRED';
}

function isUtf8VerifyFeature(v: number | string | undefined): boolean {
  return v === 2 || v === 'VERIFY';
}

function isEditionsDescriptorFile(file: FileDescriptorProtoJSON): boolean {
  if (file.syntax === 'editions') return true;
  if (file.edition !== undefined && !LEGACY_SYNTAX_EDITIONS.has(file.edition)) {
    return true;
  }
  return false;
}

const MAX_SAFE_BIGINT = 9007199254740991n;
const MIN_SAFE_BIGINT = -9007199254740991n;
const MIN_INT32_BIGINT = -2147483648n;
const MAX_INT32_BIGINT = 2147483647n;
const MAX_UINT32_BIGINT = 4294967295n;
const MIN_INT64_BIGINT = -9223372036854775808n;
const MAX_INT64_BIGINT = 9223372036854775807n;
const MAX_UINT64_BIGINT = 18446744073709551615n;

/** Unescape a C-escaped `bytes` default string from `FieldDescriptorProto.default_value`. */
export function unescapeProtoBytesDefault(str: string): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < str.length) {
    const ch = str.charCodeAt(i);
    if (ch !== 0x5c /* \ */) {
      if (ch <= 0x7f) {
        out.push(ch);
        i++;
      } else {
        const cp = str.codePointAt(i)!;
        const unitLen = cp > 0xffff ? 2 : 1;
        const encoded = encodeUTF8(str.slice(i, i + unitLen));
        for (let j = 0; j < encoded.length; j++) out.push(encoded[j]!);
        i += unitLen;
      }
      continue;
    }
    i++;
    if (i >= str.length) {
      throw new Error(`omnibuf: trailing backslash in bytes default value "${str}"`);
    }
    const esc = str[i]!;
    i++;
    switch (esc) {
      case 'a':
        out.push(0x07);
        break;
      case 'b':
        out.push(0x08);
        break;
      case 'f':
        out.push(0x0c);
        break;
      case 'n':
        out.push(0x0a);
        break;
      case 'r':
        out.push(0x0d);
        break;
      case 't':
        out.push(0x09);
        break;
      case 'v':
        out.push(0x0b);
        break;
      case '\\':
        out.push(0x5c);
        break;
      case "'":
        out.push(0x27);
        break;
      case '"':
        out.push(0x22);
        break;
      case '?':
        out.push(0x3f);
        break;
      case '0':
      case '1':
      case '2':
      case '3':
      case '4':
      case '5':
      case '6':
      case '7': {
        let oct = esc;
        for (let k = 0; k < 2 && i < str.length; k++) {
          const d = str.charCodeAt(i);
          if (d >= 0x30 && d <= 0x37) {
            oct += str[i]!;
            i++;
          } else {
            break;
          }
        }
        const val = parseInt(oct, 8);
        if (val > 0xff) {
          throw new Error(`omnibuf: octal escape \\${oct} out of byte range in bytes default`);
        }
        out.push(val);
        break;
      }
      case 'x':
      case 'X': {
        let hex = '';
        for (let k = 0; k < 2 && i < str.length; k++) {
          const c = str[i]!;
          if (/^[0-9a-fA-F]$/.test(c)) {
            hex += c;
            i++;
          } else {
            break;
          }
        }
        if (hex.length === 0) {
          throw new Error(`omnibuf: invalid hex escape in bytes default value "${str}"`);
        }
        out.push(parseInt(hex, 16));
        break;
      }
      case 'u':
      case 'U': {
        const expected = esc === 'u' ? 4 : 8;
        const hex = str.slice(i, i + expected);
        if (hex.length !== expected || !/^[0-9a-fA-F]+$/.test(hex)) {
          throw new Error(`omnibuf: invalid unicode escape \\${esc}${hex} in bytes default`);
        }
        i += expected;
        const cp = parseInt(hex, 16);
        const encoded = encodeUTF8(String.fromCodePoint(cp));
        for (let j = 0; j < encoded.length; j++) out.push(encoded[j]!);
        break;
      }
      default:
        throw new Error(`omnibuf: invalid escape \\${esc} in bytes default value "${str}"`);
    }
  }
  return new Uint8Array(out);
}

/** Parse a `FieldDescriptorProto.default_value` string into its JS/TS runtime value. */
export function parseProtoDefaultValue(
  typeNum: number,
  defaultValue: string,
  options?: {
    enumValues?: ReadonlyMap<string, number>;
    useBigInt?: boolean;
  },
): unknown {
  switch (typeNum) {
    case ProtoScalarType.STRING:
      return defaultValue;
    case ProtoScalarType.BYTES:
      return unescapeProtoBytesDefault(defaultValue);
    case ProtoScalarType.BOOL:
      if (defaultValue === 'true') return true;
      if (defaultValue === 'false') return false;
      throw new Error(`omnibuf: invalid bool default value "${defaultValue}"`);
    case ProtoScalarType.FLOAT:
    case ProtoScalarType.DOUBLE: {
      const trimmed = defaultValue.trim();
      let num: number;
      if (
        trimmed === 'inf' ||
        trimmed === '+inf' ||
        trimmed === 'Infinity' ||
        trimmed === '+Infinity'
      ) {
        num = Number.POSITIVE_INFINITY;
      } else if (trimmed === '-inf' || trimmed === '-Infinity') {
        num = Number.NEGATIVE_INFINITY;
      } else if (
        trimmed === 'nan' ||
        trimmed === '-nan' ||
        trimmed === '+nan' ||
        trimmed === 'NaN'
      ) {
        num = Number.NaN;
      } else {
        const cleaned =
          trimmed.endsWith('f') || trimmed.endsWith('F') ? trimmed.slice(0, -1) : trimmed;
        if (cleaned === '') {
          throw new Error(`omnibuf: invalid float default value "${defaultValue}"`);
        }
        num = Number(cleaned);
        if (Number.isNaN(num)) {
          throw new Error(`omnibuf: invalid float default value "${defaultValue}"`);
        }
      }
      return typeNum === ProtoScalarType.FLOAT ? Math.fround(num) : num;
    }
    case ProtoScalarType.INT32:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.SFIXED32: {
      const trimmed = defaultValue.trim();
      const normalized = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
      let big: bigint;
      try {
        big = BigInt(normalized);
      } catch {
        throw new Error(`omnibuf: invalid int32 default value "${defaultValue}"`);
      }
      if (big < MIN_INT32_BIGINT || big > MAX_INT32_BIGINT) {
        throw new Error(`omnibuf: int32 default value "${defaultValue}" out of range`);
      }
      return Number(big) | 0;
    }
    case ProtoScalarType.UINT32:
    case ProtoScalarType.FIXED32: {
      const trimmed = defaultValue.trim();
      const normalized = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
      let big: bigint;
      try {
        big = BigInt(normalized);
      } catch {
        throw new Error(`omnibuf: invalid uint32 default value "${defaultValue}"`);
      }
      if (big < 0n || big > MAX_UINT32_BIGINT) {
        throw new Error(`omnibuf: uint32 default value "${defaultValue}" out of range`);
      }
      return Number(big) >>> 0;
    }
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT64:
    case ProtoScalarType.SFIXED64: {
      const trimmed = defaultValue.trim();
      const normalized = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
      let big: bigint;
      try {
        big = BigInt(normalized);
      } catch {
        throw new Error(`omnibuf: invalid int64 default value "${defaultValue}"`);
      }
      if (big < MIN_INT64_BIGINT || big > MAX_INT64_BIGINT) {
        throw new Error(`omnibuf: int64 default value "${defaultValue}" out of range`);
      }
      if (options?.useBigInt) return big;
      return big >= MIN_SAFE_BIGINT && big <= MAX_SAFE_BIGINT ? Number(big) : big;
    }
    case ProtoScalarType.UINT64:
    case ProtoScalarType.FIXED64: {
      const trimmed = defaultValue.trim();
      const normalized = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
      let big: bigint;
      try {
        big = BigInt(normalized);
      } catch {
        throw new Error(`omnibuf: invalid uint64 default value "${defaultValue}"`);
      }
      if (big < 0n || big > MAX_UINT64_BIGINT) {
        throw new Error(`omnibuf: uint64 default value "${defaultValue}" out of range`);
      }
      if (options?.useBigInt) return big;
      return big <= MAX_SAFE_BIGINT ? Number(big) : big;
    }
    case ProtoScalarType.ENUM: {
      const trimmed = defaultValue.trim();
      const byName = options?.enumValues?.get(trimmed);
      if (byName !== undefined) return byName;
      const normalized = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
      let big: bigint;
      try {
        big = BigInt(normalized);
      } catch {
        throw new Error(`omnibuf: invalid enum default value "${defaultValue}"`);
      }
      if (big < MIN_INT32_BIGINT || big > MAX_INT32_BIGINT) {
        throw new Error(`omnibuf: enum default value "${defaultValue}" out of range`);
      }
      return Number(big) | 0;
    }
    default:
      throw new Error(`omnibuf: default value not supported on field type ${typeNum}`);
  }
}

/** Returns true if a text-format `defaultValue` from `FieldDescriptorProto` represents the zero default. */
export function isZeroDefaultString(
  typeNum: number,
  defaultValue: string,
  enumZeroNames?: ReadonlySet<string>,
): boolean {
  if (defaultValue === '') return true;
  switch (typeNum) {
    case ProtoScalarType.STRING:
    case ProtoScalarType.BYTES:
      return defaultValue === '';
    case ProtoScalarType.BOOL:
      return defaultValue === 'false';
    case ProtoScalarType.FLOAT:
    case ProtoScalarType.DOUBLE: {
      const trimmed = defaultValue.trim();
      if (trimmed === '') return true;
      const num = Number(trimmed);
      return Number.isFinite(num) && Object.is(num, 0);
    }
    case ProtoScalarType.INT32:
    case ProtoScalarType.INT64:
    case ProtoScalarType.UINT32:
    case ProtoScalarType.UINT64:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.SINT64:
    case ProtoScalarType.FIXED32:
    case ProtoScalarType.FIXED64:
    case ProtoScalarType.SFIXED32:
    case ProtoScalarType.SFIXED64: {
      const trimmed = defaultValue.trim();
      if (trimmed === '') return true;
      const normalized = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
      try {
        return BigInt(normalized) === 0n;
      } catch {
        return false;
      }
    }
    case ProtoScalarType.ENUM: {
      const trimmed = defaultValue.trim();
      if (trimmed === '' || trimmed === '0') return true;
      return Boolean(enumZeroNames?.has(trimmed));
    }
    default:
      return false;
  }
}

/** Returns true if a decoded default value (from `@bufbuild/protobuf` `DescField.getDefaultValue()`) is zero. */
export function isZeroDecodedDefaultValue(typeNum: number, val: unknown): boolean {
  if (val === undefined) return true;
  switch (typeNum) {
    case ProtoScalarType.STRING:
      return val === '';
    case ProtoScalarType.BYTES:
      return val instanceof Uint8Array && val.byteLength === 0;
    case ProtoScalarType.BOOL:
      return val === false;
    case ProtoScalarType.FLOAT:
    case ProtoScalarType.DOUBLE:
      return typeof val === 'number' && Number.isFinite(val) && Object.is(val, 0);
    case ProtoScalarType.ENUM:
      return val === 0;
    case ProtoScalarType.INT32:
    case ProtoScalarType.INT64:
    case ProtoScalarType.UINT32:
    case ProtoScalarType.UINT64:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.SINT64:
    case ProtoScalarType.FIXED32:
    case ProtoScalarType.FIXED64:
    case ProtoScalarType.SFIXED32:
    case ProtoScalarType.SFIXED64:
      if (typeof val === 'bigint') return val === 0n;
      if (typeof val === 'number') return val === 0;
      if (typeof val === 'string') return isZeroDefaultString(typeNum, val);
      return false;
    default:
      return false;
  }
}

export interface EnumMeta {
  open: boolean;
  firstValue: number;
  valuesByName: Map<string, number>;
  zeroNames: Set<string>;
}

const EDITION_BASE_FEATURES: EditionFeatures = {
  fieldPresence: 1,
  enumType: 1,
  repeatedFieldEncoding: 1,
  utf8Validation: 2,
  messageEncoding: 1,
  jsonFormat: 1,
};

export function buildEnumMetaMap(files: readonly FileDescriptorProtoJSON[]): Map<string, EnumMeta> {
  const map = new Map<string, EnumMeta>();
  for (const file of files) {
    const pkg = file.package ?? '';
    const isEditions = isEditionsDescriptorFile(file);
    const baseFeatures: EditionFeatures = isEditions
      ? mergeEditionFeatures(EDITION_BASE_FEATURES, file.options?.features)
      : { enumType: file.syntax === 'proto3' ? 1 : 2 };

    const recordEnum = (
      prefix: string,
      en: EnumDescriptorProtoJSON,
      parentFeatures: EditionFeatures,
    ): void => {
      const fullName = prefix ? `${prefix}.${en.name ?? ''}` : (en.name ?? '');
      const resolved = isEditions
        ? mergeEditionFeatures(parentFeatures, en.options?.features)
        : parentFeatures;
      const zeroNames = new Set<string>();
      const valuesByName = new Map<string, number>();
      let firstValue = 0;
      const values = en.value ?? [];
      if (values.length > 0 && values[0]?.number !== undefined) {
        firstValue = values[0].number | 0;
      }
      for (const v of values) {
        if (v.name !== undefined && v.number !== undefined) {
          const num = v.number | 0;
          valuesByName.set(v.name, num);
          if (num === 0) {
            zeroNames.add(v.name);
          }
        }
      }
      map.set(fullName, {
        open: isOpenEnumFeature(resolved.enumType),
        firstValue,
        valuesByName,
        zeroNames,
      });
    };

    const visitMsg = (
      prefix: string,
      msg: DescriptorProtoJSON,
      parentFeatures: EditionFeatures,
      depth = 0,
    ): void => {
      if (depth > MaxNestingDepth) {
        throw new Error(
          `omnibuf: FileDescriptorSet message nesting depth ${depth} exceeds MaxNestingDepth (${MaxNestingDepth})`,
        );
      }
      const fullName = prefix ? `${prefix}.${msg.name ?? ''}` : (msg.name ?? '');
      const msgFeatures = isEditions
        ? mergeEditionFeatures(parentFeatures, msg.options?.features)
        : parentFeatures;
      for (const en of msg.enumType ?? []) {
        recordEnum(fullName, en, msgFeatures);
      }
      for (const nested of msg.nestedType ?? []) {
        visitMsg(fullName, nested, msgFeatures, depth + 1);
      }
    };

    for (const en of file.enumType ?? []) {
      recordEnum(pkg, en, baseFeatures);
    }
    for (const msg of file.messageType ?? []) {
      visitMsg(pkg, msg, baseFeatures);
    }
  }
  return map;
}

export function resolveEnumMeta(
  rawTypeName: string | undefined,
  enclosingFullName: string,
  pkg: string,
  enumMap: Map<string, EnumMeta>,
): EnumMeta | undefined {
  if (!rawTypeName) return undefined;
  if (rawTypeName.startsWith('.')) {
    return enumMap.get(rawTypeName.slice(1));
  }
  const parts = enclosingFullName ? enclosingFullName.split('.') : [];
  for (let i = parts.length; i >= 0; i--) {
    const scope = parts.slice(0, i).join('.');
    const candidate = scope ? `${scope}.${rawTypeName}` : rawTypeName;
    const hit = enumMap.get(candidate);
    if (hit) return hit;
  }
  if (pkg) {
    const hit = enumMap.get(`${pkg}.${rawTypeName}`);
    if (hit) return hit;
  }
  return enumMap.get(rawTypeName);
}

/**
 * Resolve the non-zero custom default value for a singular scalar/enum field,
 * returning `undefined` when the effective default is the standard zero value.
 */
export function resolveNonZeroFieldDefault(
  typeNum: number,
  rawDefaultValue: string | undefined,
  enumMeta: EnumMeta | undefined,
  useBigInt = false,
): unknown {
  let val: unknown;
  if (rawDefaultValue !== undefined && rawDefaultValue !== '') {
    val = parseProtoDefaultValue(typeNum, rawDefaultValue, {
      enumValues: enumMeta?.valuesByName,
      useBigInt,
    });
  } else if (typeNum === ProtoScalarType.ENUM && enumMeta && !enumMeta.open) {
    val = enumMeta.firstValue;
  }
  if (val === undefined || isZeroDecodedDefaultValue(typeNum, val)) {
    return undefined;
  }
  return val;
}

/** Resolve inherited edition features into the codec's explicit-presence model. */
export function resolveEditionFile(
  file: FileDescriptorProtoJSON,
  allFiles?: readonly FileDescriptorProtoJSON[],
): FileDescriptorProtoJSON {
  if (!isEditionsDescriptorFile(file)) return file;
  const fileLabel = file.name ?? 'unknown';
  if (!isSupportedEdition(file.edition)) {
    throw new Error(`omnibuf: unsupported protobuf edition ${String(file.edition)} (${fileLabel})`);
  }

  for (const ext of file.extension ?? []) {
    if (!isDescriptorOptionExtension(ext)) {
      throw new Error(
        `omnibuf: editions extensions are not supported (${fileLabel}.${ext.name ?? 'extension'})`,
      );
    }
  }

  const enumMap = buildEnumMetaMap(allFiles && allFiles.length > 0 ? allFiles : [file]);
  const result = structuredClone(file);
  const pkg = result.package ?? '';
  const base = mergeEditionFeatures(EDITION_BASE_FEATURES, result.options?.features);

  const visit = (
    m: DescriptorProtoJSON,
    parent: EditionFeatures,
    enclosingScope: string,
    mapFieldFeatures?: EditionFeatures,
    depth = 0,
  ): void => {
    if (depth > MaxNestingDepth) {
      throw new Error(
        `omnibuf: FileDescriptorSet message nesting depth ${depth} exceeds MaxNestingDepth (${MaxNestingDepth})`,
      );
    }
    const fullName = enclosingScope ? `${enclosingScope}.${m.name ?? ''}` : (m.name ?? '');
    if ((m.extensionRange?.length ?? 0) > 0) {
      throw new Error(`omnibuf: editions extension ranges are not supported (${fullName})`);
    }
    for (const ext of m.extension ?? []) {
      if (!isDescriptorOptionExtension(ext)) {
        throw new Error(
          `omnibuf: editions extensions are not supported (${fullName}.${ext.name ?? 'extension'})`,
        );
      }
    }
    const features = mergeEditionFeatures(
      mergeEditionFeatures(parent, m.options?.features),
      mapFieldFeatures,
    );

    const isMapEntry = Boolean(m.options?.mapEntry);
    const mapFieldOverrides = new Map<DescriptorProtoJSON, EditionFeatures>();

    for (const f of m.field ?? []) {
      const oneof = f.oneofIndex === undefined ? undefined : m.oneofDecl?.[f.oneofIndex];
      const resolved = mergeEditionFeatures(
        mergeEditionFeatures(features, oneof?.options?.features),
        f.options?.features,
      );
      const repeated = f.label === 3 || f.label === 'LABEL_REPEATED';
      const fieldLabel = `${fullName}.${f.name ?? ''}`;

      if (
        f.label === 2 ||
        f.label === 'LABEL_REQUIRED' ||
        isLegacyRequiredFeature(f.options?.features?.fieldPresence) ||
        isLegacyRequiredFeature(oneof?.options?.features?.fieldPresence) ||
        (!repeated && !isMapEntry && !isAllowedPresenceFeature(resolved.fieldPresence))
      ) {
        throw new Error(
          `omnibuf: editions LEGACY_REQUIRED fields are not supported (${fieldLabel})`,
        );
      }

      const typeNum = f.type !== undefined ? parseFieldDescriptorType(f.type) : undefined;

      // OmniBuf strings always use strict UTF-8; accepting NONE would lose protobuf values.
      if (typeNum === ProtoScalarType.STRING && !isUtf8VerifyFeature(resolved.utf8Validation)) {
        throw new Error(`omnibuf: editions UTF-8 NONE is not supported (${fieldLabel})`);
      }

      if (typeNum !== undefined && f.defaultValue !== undefined && f.defaultValue !== '') {
        const enumMeta =
          typeNum === ProtoScalarType.ENUM
            ? resolveEnumMeta(f.typeName, fullName, pkg, enumMap)
            : undefined;
        const parsedDefault = parseProtoDefaultValue(typeNum, f.defaultValue, {
          enumValues: enumMeta?.valuesByName,
        });
        const isExplicit =
          f.oneofIndex !== undefined || isExplicitPresenceFeature(resolved.fieldPresence);
        if (
          (repeated || isMapEntry || !isExplicit) &&
          !isZeroDecodedDefaultValue(typeNum, parsedDefault)
        ) {
          throw new Error(
            `omnibuf: editions implicit-presence field cannot have non-zero default value "${f.defaultValue}" (${fieldLabel})`,
          );
        }
      }

      // Message framing is supplied by OmniBuf, independent of LENGTH_PREFIXED vs DELIMITED.
      if (typeNum === ProtoScalarType.GROUP) {
        f.type = ProtoScalarType.MESSAGE;
      }

      if (typeNum === ProtoScalarType.MESSAGE && f.options?.features && m.nestedType?.length) {
        const cleanTarget = (f.typeName ?? '').replace(/^\./, '');
        const matchedMapEntry = m.nestedType.find(
          (nt) =>
            nt.options?.mapEntry &&
            (cleanTarget === `${fullName}.${nt.name ?? ''}` ||
              cleanTarget === `${m.name ?? ''}.${nt.name ?? ''}` ||
              cleanTarget === (nt.name ?? '')),
        );
        if (matchedMapEntry) {
          mapFieldOverrides.set(matchedMapEntry, f.options.features);
        }
      }

      if (f.oneofIndex === undefined && !repeated && !isMapEntry) {
        f.proto3Optional = isExplicitPresenceFeature(resolved.fieldPresence);
      }
    }

    for (const nested of m.nestedType ?? []) {
      visit(nested, features, fullName, mapFieldOverrides.get(nested), depth + 1);
    }
  };

  for (const m of result.messageType ?? []) visit(m, base, pkg);
  // This is an internal codec model, never a descriptor sent back to protobuf.
  result.syntax = 'proto3';
  return result;
}

/** Resolve all files in a descriptor set, preserving cross-file enum visibility during validation. */
export function resolveEditionFiles(
  files: readonly FileDescriptorProtoJSON[],
): FileDescriptorProtoJSON[] {
  return files.map((file) => resolveEditionFile(file, files));
}
