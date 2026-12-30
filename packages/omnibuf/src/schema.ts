// ============================================================================
// Tier 3: Annotated Classes & Declarative Type Mapping for Plain Objects/Classes
// ============================================================================

import {
  type SchemaMeta,
  base64ToUint8Array,
  encodeField0SchemaMeta,
  mergeSchemaMeta,
  writeField0SchemaMeta,
} from './blind.js';
import { Encoder } from './encoder.js';
import {
  appendBoolArrBody,
  appendBytesArrBody,
  appendEnumArrBody,
  appendFloat32ArrBody,
  appendFloat64ArrBody,
  appendSintArrAutoBody,
  appendStringArrBody,
  appendUint32ArrBody,
  appendUintArrAutoBody,
  countSubMsgArrElems,
} from './readers.js';
import { validateMapTypes, validateValue } from './validation.js';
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
  compareUTF8Strings,
  createDecodeBudget,
  decodeUTF8,
  decodeVarint,
  decodeVarintAuto,
  decodeVarintBigInt,
  decodeZigZag32,
  decodeZigZagAuto,
  decodeZigZagBigInt,
  encodeZigZag,
  encodeZigZagNumber,
  float32FromBits,
  float64FromBits,
  parseArrayHeader,
  readFloat64At,
  readLenSlice,
  toBigInt64Input,
  validateField0At,
  validateMaxMessageBytes,
  validateRecursionLimit,
} from './wire.js';

/**
 * Unrecognized wire field retained on `message.$unknown` when `readUnknownFields` is enabled
 * (matching `@bufbuild/protobuf` v2 `UnknownField`).
 */
export interface UnknownField {
  readonly no: number;
  readonly wireType: number;
  readonly data: Uint8Array;
}

/**
 * Base message shape modeled after `protobuf-es` (`@bufbuild/protobuf` v2 `Message<TypeName>`).
 */
export type Message<TypeName extends string = string> = {
  readonly $typeName: TypeName;
  $unknown?: UnknownField[] | undefined;
};

/**
 * Extracts the runtime message type `T` from a `MessageSchema<T>` or `DescMessage`.
 */
export type MessageShape<S> =
  S extends MessageSchema<infer T, string>
    ? T
    : S extends { readonly typeName: infer N extends string }
      ? Message<N> & Record<string, unknown>
      : Record<string, unknown>;

/**
 * Extracts the initializer shape accepted by `create(schema, init?)`.
 */
export type MessageInitShape<S> =
  S extends MessageSchema<infer T, string>
    ? Partial<T> & Record<string, unknown>
    : Record<string, unknown>;

/**
 * Options for reading binary OmniBuf payloads (modeled after `@bufbuild/protobuf` `BinaryReadOptions`).
 */
export interface BinaryReadOptions {
  /**
   * Retain unknown fields during decoding on `message.$unknown`.
   * Defaults to `true` (matching `@bufbuild/protobuf`).
   */
  readUnknownFields?: boolean;
  /**
   * Maximum recursion depth for nested sub-messages (defaults to `MaxNestingDepth` = 32).
   */
  recursionLimit?: number;
  /**
   * Merge decoded fields into an existing target message (appending arrays and merging maps).
   */
  merge?: boolean;
  /**
   * When true, `bytes` fields return zero-copy `Uint8Array.subarray` views into the input buffer
   * instead of copying with `.slice()`.
   */
  zeroCopy?: boolean;
  /**
   * Maximum input packet size in bytes (defaults to `DefaultMaxMessageBytes` = 64 MiB).
   */
  maxMessageBytes?: number;
  /**
   * Maximum cumulative decoded elements across all containers and messages (defaults to `DefaultMaxElements` = 16,777,216).
   */
  maxElements?: number;
  /**
   * Maximum cumulative estimated allocation bytes (defaults to `DefaultMaxAllocBytes` = 64 MiB).
   */
  maxAllocBytes?: number;
}

/**
 * Options for writing binary OmniBuf payloads (extends `MarshalOptions` with `@bufbuild/protobuf` `BinaryWriteOptions`).
 */
export interface BinaryWriteOptions extends MarshalOptions {
  /**
   * Write unknown fields stored on `message.$unknown` to the wire.
   * Defaults to `true` in `toBinary()` (matching `@bufbuild/protobuf`).
   */
  writeUnknownFields?: boolean;
}

/**
 * Converts `snake_case` field names to `protoCamelCase` (matching `protoc` and `@bufbuild/protobuf` v2).
 */
export function protoCamelCase(snakeCase: string): string {
  let capNext = false;
  const b: string[] = [];
  for (let i = 0; i < snakeCase.length; i++) {
    let c = snakeCase.charAt(i);
    switch (c) {
      case '_':
        capNext = true;
        break;
      case '0':
      case '1':
      case '2':
      case '3':
      case '4':
      case '5':
      case '6':
      case '7':
      case '8':
      case '9':
        b.push(c);
        capNext = false;
        break;
      default:
        if (capNext) {
          capNext = false;
          c = c.toUpperCase();
        }
        b.push(c);
        break;
    }
  }
  return b.join('');
}

/**
 * Converts `protoCamelCase` to `snake_case` (matching `@bufbuild/protobuf` v2).
 */
export function protoSnakeCase(lowerCamelCase: string): string {
  return lowerCamelCase.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase());
}

const RESERVED_OBJECT_PROPERTIES = new Set([
  '__proto__',
  'constructor',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  'toString',
  'toJSON',
  'valueOf',
]);

function getOwnProp(obj: Record<string, unknown>, key: string): unknown {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) return undefined;
  return desc.get ? desc.get.call(obj) : desc.value;
}

function getOwnDataProp(obj: Record<string, unknown>, key: string): unknown {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc || !('value' in desc)) return undefined;
  return desc.value;
}

function setOwnProp(obj: Record<string, unknown>, key: string, value: unknown): void {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (desc?.set) {
    desc.set.call(obj, value);
    return;
  }
  Object.defineProperty(obj, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function setFieldOnObj(obj: Record<string, unknown>, f: CompiledField, value: unknown): void {
  if (f.isProtoKey) {
    setOwnProp(obj, f.propKey, value);
  } else {
    obj[f.propKey] = value;
  }
}

/**
 * Escapes field names that collide with built-in JavaScript `Object.prototype` properties.
 */
export function safeObjectProperty(name: string): string {
  return RESERVED_OBJECT_PROPERTIES.has(name) ? `${name}$` : name;
}

function shortMessageName(typeName: string): string {
  const clean = typeName.replace(/^\./, '');
  const parts = clean.split('.');
  return parts[parts.length - 1] || clean;
}

export type ScalarFieldType =
  | 'uint32'
  | 'uint64'
  | 'sint32'
  | 'sint64'
  | 'int32'
  | 'int64'
  | 'enum'
  | 'bool'
  | 'string'
  | 'bytes'
  | 'float32'
  | 'float64'
  | 'fixed32'
  | 'fixed64'
  | 'sfixed32'
  | 'sfixed64';

export type ArrayFieldType =
  | 'uint32[]'
  | 'uint64[]'
  | 'sint32[]'
  | 'sint64[]'
  | 'int32[]'
  | 'int64[]'
  | 'enum[]'
  | 'bool[]'
  | 'string[]'
  | 'bytes[]'
  | 'float32[]'
  | 'float64[]'
  | 'fixed32[]'
  | 'fixed64[]'
  | 'sfixed32[]'
  | 'sfixed64[]'
  | 'submsg[]';

export type FieldType = ScalarFieldType | ArrayFieldType | 'submsg' | 'map';

export type WireOverride =
  | 'uint'
  | 'sint'
  | 'fixed32'
  | 'fixed64'
  | 'sfixed32'
  | 'sfixed64'
  | 'float32'
  | 'float64'
  | 'string'
  | 'bytes'
  | 'bool'
  | 'submsg'
  | 'map';

export interface FieldSpec {
  /** Field number (1..536870911). */
  fieldNum: number;
  /** Field type. */
  type: FieldType;
  /** Optional wire name emitted in Field #0 SchemaMeta (defaults to property key). */
  name?: string;
  /** Optional JS/TS localName (camelCase, matching `@bufbuild/protobuf` `DescField.localName`). */
  localName?: string;
  /** Optional explicit wire encoding override (matching Go struct tag `wire=...`). */
  wire?: WireOverride;
  /** When true, skips encoding when the field holds its zero value or empty array/map. */
  omitEmpty?: boolean;
  /**
   * For `submsg` fields: when true (default for optional/pointer sub-messages),
   * `null` or `undefined` is omitted on the wire; when false (value struct like Go's `Location`),
   * always writes a `WireSubMsg` container even when default.
   * For scalar/enum fields: when true (or `explicitPresence: true`), models Protobuf explicit presence
   * (`proto3_optional` / `proto2` optional), defaulting to `undefined` when unset and omitting `undefined` on the wire.
   */
  optional?: boolean;
  /** Explicit field presence for scalar/enum fields (`proto3_optional` / `proto2` optional). */
  explicitPresence?: boolean;
  /** Optional `oneof` group name (`localName`, e.g. `"result"`). */
  oneof?: string;
  /** Optional `.proto` `oneof` group name (`snake_case`, e.g. `"my_result"`). */
  oneofProtoName?: string;
  /** Nested message schema for `submsg`, `submsg[]`, or `map` with submsg values. Supports lazy thunk for recursive types. */
  subSchema?: MessageSchema<object> | (() => MessageSchema<object>);
  /** Map key type when `type === "map"`. */
  mapKey?: ScalarFieldType;
  /** Map value type when `type === "map"`. */
  mapVal?: ScalarFieldType | 'submsg';
  /** Use `bigint` when decoding 64-bit integer fields (`uint64`, `sint64`, `int64`, `fixed64`, `sfixed64`). */
  useBigInt?: boolean;
  /**
   * Optional non-zero default value for explicit-presence scalar/enum fields
   * (e.g. Protobuf Editions `[default = ...]` or closed-enum non-zero first enumerator).
   */
  defaultValue?: unknown;
}

export interface MarshalOptions {
  /**
   * Sorts `WireMap` keys in ascending order so identical messages always produce
   * byte-for-byte identical wire output.
   */
  deterministic?: boolean;
  /**
   * Emits Field #0 (`Tag = 0x19`, `WireSubMsg = 12`, `omnibuf.v1.SchemaMeta`)
   * at byte 0 of the root message with field names and nested children schemas.
   */
  selfDescribing?: boolean;
  /**
   * Write unknown fields stored on `message.$unknown` to the wire.
   */
  writeUnknownFields?: boolean;
}

export interface CompiledOneof {
  readonly localName: string;
  readonly protoName: string;
  readonly fields: CompiledField[];
}

export interface CompiledField {
  readonly propKey: string;
  readonly fieldNum: number;
  readonly name: string;
  readonly localName: string;
  readonly altKey?: string;
  readonly type: FieldType;
  readonly effectiveType: FieldType;
  readonly wireType: number;
  readonly omitEmpty: boolean;
  readonly optional: boolean;
  readonly explicitPresence: boolean;
  readonly oneof?: string;
  readonly oneofProtoName?: string;
  readonly useBigInt: boolean;
  readonly hasCustomDefault: boolean;
  readonly defaultValue?: unknown;
  readonly isProtoKey?: boolean;
  readonly inObjectProto?: boolean;
  readonly altInObjectProto?: boolean;
  readonly oneofProtoInObjectProto?: boolean;
  mapKeyType?: ScalarFieldType;
  mapValType?: ScalarFieldType | 'submsg';
  mapKeyWT?: number;
  mapValWT?: number;
  readonly resolveSubSchema?: () => MessageSchema<object>;
}

function resolveEffectiveType(type: FieldType, wire?: WireOverride): FieldType {
  if (!wire) return type;
  const isArray = type.endsWith('[]');
  if (isArray) {
    switch (wire) {
      case 'uint':
        return type === 'uint64[]' || type === 'int64[]' || type === 'sint64[]'
          ? 'uint64[]'
          : 'uint32[]';
      case 'sint':
        return type === 'uint64[]' || type === 'int64[]' || type === 'sint64[]'
          ? 'sint64[]'
          : 'sint32[]';
      case 'fixed32':
        return type === 'float32[]'
          ? 'float32[]'
          : type === 'int32[]' || type === 'sint32[]' || type === 'sfixed32[]'
            ? 'sfixed32[]'
            : 'fixed32[]';
      case 'sfixed32':
        return 'sfixed32[]';
      case 'float32':
        return 'float32[]';
      case 'fixed64':
        return type === 'float64[]'
          ? 'float64[]'
          : type === 'int64[]' || type === 'sint64[]' || type === 'sfixed64[]'
            ? 'sfixed64[]'
            : 'fixed64[]';
      case 'sfixed64':
        return 'sfixed64[]';
      case 'float64':
        return 'float64[]';
      case 'string':
        return 'string[]';
      case 'bytes':
        return 'bytes[]';
      default:
        return type;
    }
  }
  switch (wire) {
    case 'uint':
      return type === 'uint64' || type === 'int64' || type === 'sint64' ? 'uint64' : 'uint32';
    case 'sint':
      return type === 'uint64' || type === 'int64' || type === 'sint64' ? 'sint64' : 'sint32';
    case 'fixed32':
      return type === 'float32'
        ? 'float32'
        : type === 'int32' || type === 'sint32' || type === 'sfixed32'
          ? 'sfixed32'
          : 'fixed32';
    case 'sfixed32':
      return 'sfixed32';
    case 'float32':
      return 'float32';
    case 'fixed64':
      return type === 'float64'
        ? 'float64'
        : type === 'int64' || type === 'sint64' || type === 'sfixed64'
          ? 'sfixed64'
          : 'fixed64';
    case 'sfixed64':
      return 'sfixed64';
    case 'float64':
      return 'float64';
    case 'string':
      return 'string';
    case 'bytes':
      return 'bytes';
    default:
      return type;
  }
}

function wireTypeForEffectiveType(t: FieldType): number {
  switch (t) {
    case 'uint32':
    case 'uint64':
      return WireUint;
    case 'sint32':
    case 'sint64':
    case 'int32':
    case 'int64':
    case 'enum':
      return WireSint;
    case 'bool':
      return WireBoolTrue;
    case 'string':
      return WireString;
    case 'bytes':
      return WireBytes;
    case 'submsg':
      return WireSubMsg;
    case 'fixed32':
      return WireFixed32;
    case 'sfixed32':
      return WireSfixed32;
    case 'float32':
      return WireFloat32;
    case 'fixed64':
      return WireFixed64;
    case 'sfixed64':
      return WireSfixed64;
    case 'float64':
      return WireFloat64;
    case 'string[]':
    case 'bytes[]':
    case 'uint32[]':
    case 'uint64[]':
    case 'enum[]':
    case 'bool[]':
    case 'sint32[]':
    case 'sint64[]':
    case 'int32[]':
    case 'int64[]':
    case 'float32[]':
    case 'float64[]':
    case 'fixed32[]':
    case 'fixed64[]':
    case 'sfixed32[]':
    case 'sfixed64[]':
    case 'submsg[]':
      return WireArray;
    case 'map':
      return WireMap;
  }
}

function scalarWireType(t: ScalarFieldType | 'submsg'): number {
  if (t === 'submsg') return WireSubMsg;
  if (t === 'bool') return WireBoolFalse;
  return wireTypeForEffectiveType(t);
}

/**
 * Optional generated fast-path hooks attached to a `MessageSchema<T>` by `protoc-gen-omnibuf-es`.
 */
export interface GeneratedCodecHooks<T extends object = Record<string, unknown>> {
  create?(): T;
  encode?(
    enc: Encoder,
    msg: Partial<T>,
    options?: MarshalOptions,
    depth?: number,
    visiting?: Set<object>,
  ): void;
  decode?(
    data: Uint8Array,
    target?: T,
    depth?: number,
    options?: BinaryReadOptions,
    startPos?: number,
    endPos?: number,
    dv?: DataView,
    budget?: DecodeBudget,
  ): T;
}

const sharedEncoder = new Encoder(8192);
let sharedEncoderInUse = false;

/**
 * Compiled schema codec for a TypeScript interface, plain object, or decorated class.
 * Modeled after `@bufbuild/protobuf` v2 `GenMessage<T>` / `DescMessage`.
 */
export class MessageSchema<
  T extends object = Record<string, unknown>,
  TypeName extends string = string,
> {
  readonly typeName: TypeName;
  readonly shortName: string;
  readonly fields: readonly CompiledField[];
  readonly oneofs: readonly CompiledOneof[];
  private readonly nonOneofFields: readonly CompiledField[];
  private readonly denseByNum: (CompiledField | undefined)[];
  private readonly byNum = new Map<number, CompiledField>();
  private readonly byKey = new Map<string, CompiledField>();
  private readonly oneofByName = new Map<string, CompiledOneof>();
  private readonly factory?: () => T;
  private readonly defaultProto: object | null;
  private readonly precomputedDescMap: PropertyDescriptorMap | null;
  private generatedHooks?: GeneratedCodecHooks<T>;
  private generatedEncode?: GeneratedCodecHooks<T>['encode'];
  private readonly typeNameDesc: PropertyDescriptor;
  private cachedMeta: SchemaMeta | null = null;
  private cachedShallowMeta: SchemaMeta | null = null;
  private cachedField0Det: Uint8Array | null = null;
  private cachedCyclicOrDeep: boolean | null = null;

  constructor(
    typeName: TypeName,
    specs: Record<string, FieldSpec>,
    factory?: () => T,
    generatedHooks?: GeneratedCodecHooks<T>,
  ) {
    this.typeName = typeName;
    this.shortName = shortMessageName(typeName);
    this.factory = factory;
    this.generatedHooks = generatedHooks;
    this.generatedEncode = generatedHooks?.encode;
    this.typeNameDesc = {
      value: typeName,
      enumerable: false,
      writable: true,
      configurable: true,
    };
    const compiled: CompiledField[] = [];
    const oneofMap = new Map<string, CompiledOneof>();

    for (const [propKey, spec] of Object.entries(specs)) {
      if (!Number.isInteger(spec.fieldNum) || spec.fieldNum < 1 || spec.fieldNum > 536870911) {
        throw new Error(
          `omnibuf: field number ${spec.fieldNum} on ${typeName}.${propKey} out of range (1..536870911)`,
        );
      }
      if (spec.fieldNum >= 19000 && spec.fieldNum <= 19999) {
        throw new Error(
          `omnibuf: field number ${spec.fieldNum} on ${typeName}.${propKey} is in Protobuf reserved range (19000..19999)`,
        );
      }
      if (this.byNum.has(spec.fieldNum)) {
        throw new Error(`omnibuf: duplicate field number ${spec.fieldNum} on ${typeName}`);
      }
      const effectiveType = resolveEffectiveType(spec.type, spec.wire);
      const wireType = wireTypeForEffectiveType(effectiveType);
      const subOpt = spec.subSchema;
      const resolveSubSchema = subOpt
        ? typeof subOpt === 'function'
          ? (subOpt as () => MessageSchema<object>)
          : () => subOpt
        : undefined;

      const wireName = spec.name ?? propKey;
      const localName = spec.localName ?? safeObjectProperty(protoCamelCase(wireName));
      const altKey =
        propKey !== wireName ? wireName : propKey !== localName ? localName : undefined;

      const oneofLocal = spec.oneof ? safeObjectProperty(protoCamelCase(spec.oneof)) : undefined;
      const oneofProto = spec.oneofProtoName ?? spec.oneof;
      const explicitPresence =
        spec.explicitPresence ?? (effectiveType !== 'submsg' && spec.optional === true);
      const hasCustomDefault = spec.defaultValue !== undefined;
      const storedDefaultValue =
        spec.defaultValue instanceof Uint8Array ? spec.defaultValue.slice() : spec.defaultValue;

      const cf: CompiledField = {
        propKey,
        fieldNum: spec.fieldNum,
        name: wireName,
        localName,
        altKey,
        type: spec.type,
        effectiveType,
        wireType,
        omitEmpty: spec.omitEmpty ?? false,
        optional: spec.optional ?? effectiveType === 'submsg',
        explicitPresence,
        oneof: oneofLocal,
        oneofProtoName: oneofProto,
        useBigInt: spec.useBigInt ?? false,
        hasCustomDefault,
        defaultValue: storedDefaultValue,
        isProtoKey: propKey === '__proto__',
        inObjectProto: propKey in Object.prototype,
        altInObjectProto: altKey !== undefined && altKey in Object.prototype,
        oneofProtoInObjectProto: oneofProto !== undefined && oneofProto in Object.prototype,
        resolveSubSchema,
      };

      if (effectiveType === 'map') {
        const legacySpec = spec as FieldSpec & {
          mapKeyType?: ScalarFieldType;
          mapValType?: ScalarFieldType | 'submsg';
        };
        const mk = spec.mapKey ?? legacySpec.mapKeyType ?? 'string';
        const mv = spec.mapVal ?? legacySpec.mapValType ?? 'uint64';
        cf.mapKeyType = mk;
        cf.mapValType = mv;
        cf.mapKeyWT = scalarWireType(mk);
        cf.mapValWT = scalarWireType(mv);
        validateMapTypes(cf.mapKeyWT, cf.mapValWT);
      }

      if (oneofLocal) {
        let group = oneofMap.get(oneofLocal);
        if (!group) {
          group = {
            localName: oneofLocal,
            protoName: oneofProto ?? oneofLocal,
            fields: [],
          };
          oneofMap.set(oneofLocal, group);
          this.oneofByName.set(group.localName, group);
          this.oneofByName.set(group.protoName, group);
        }
        group.fields.push(cf);
      }

      compiled.push(cf);
      this.byNum.set(cf.fieldNum, cf);
      this.byKey.set(cf.propKey, cf);
      this.byKey.set(cf.name, cf);
      this.byKey.set(cf.localName, cf);
    }

    // Sort fields by ascending fieldNum for deterministic output
    compiled.sort((a, b) => a.fieldNum - b.fieldNum);
    this.fields = compiled;
    this.nonOneofFields = compiled.filter((f) => !f.oneof);
    this.oneofs = Array.from(oneofMap.values());
    const dense = new Array<CompiledField | undefined>(65);
    for (const cf of compiled) {
      if (cf.fieldNum <= 64) {
        dense[cf.fieldNum] = cf;
      }
    }
    this.denseByNum = dense;

    const customDefaultFields = compiled.filter(
      (cf) => cf.hasCustomDefault && cf.explicitPresence && !cf.oneof,
    );
    if (customDefaultFields.length > 0) {
      const proto = Object.create(Object.prototype) as Record<string, unknown>;
      for (const cf of customDefaultFields) {
        const pk = cf.propKey;
        if (cf.defaultValue instanceof Uint8Array) {
          const defBytes = cf.defaultValue;
          Object.defineProperty(proto, pk, {
            get() {
              return defBytes.slice();
            },
            set(v: unknown) {
              if (v === undefined) {
                delete (this as Record<string, unknown>)[pk];
              } else {
                Object.defineProperty(this, pk, {
                  value: v,
                  writable: true,
                  enumerable: true,
                  configurable: true,
                });
              }
            },
            enumerable: false,
            configurable: true,
          });
        } else {
          Object.defineProperty(proto, pk, {
            value: cf.defaultValue,
            writable: true,
            enumerable: false,
            configurable: true,
          });
        }
      }
      this.defaultProto = proto;
    } else {
      this.defaultProto = null;
    }

    const canUseProtoFastPath =
      !factory &&
      !compiled.some((f) => f.isProtoKey || f.inObjectProto || f.altKey === '__proto__') &&
      !this.oneofs.some(
        (o) =>
          o.localName === '__proto__' ||
          o.protoName === '__proto__' ||
          o.localName in Object.prototype,
      );
    if (canUseProtoFastPath) {
      this.precomputedDescMap = this.buildDescriptorMap();
    } else {
      this.precomputedDescMap = null;
    }
  }

  private buildDescriptorMap(): PropertyDescriptorMap {
    const descMap: PropertyDescriptorMap = {
      $typeName: this.typeNameDesc,
    };
    for (const oneof of this.oneofs) {
      if (oneof.protoName !== oneof.localName) {
        const ln = oneof.localName;
        descMap[oneof.protoName] = {
          get(this: Record<string, unknown>) {
            return this[ln];
          },
          set(this: Record<string, unknown>, v: unknown) {
            this[ln] = v;
          },
          enumerable: false,
          configurable: true,
        };
      }
    }
    for (const f of this.fields) {
      if (f.oneof) {
        const oneofKey = f.oneof;
        const caseName = f.localName;
        const altCaseName = f.name;
        const propKey = f.propKey;
        descMap[propKey] = {
          get(this: Record<string, unknown>) {
            const g = this[oneofKey] as { case?: string; value?: unknown } | null | undefined;
            if (
              g &&
              typeof g === 'object' &&
              (g.case === caseName || g.case === altCaseName || g.case === propKey)
            ) {
              return g.value;
            }
            return f.hasCustomDefault ? cloneCustomDefault(f) : undefined;
          },
          set(this: Record<string, unknown>, v: unknown) {
            if (v === undefined || v === null) {
              const g = this[oneofKey] as { case?: string; value?: unknown } | null | undefined;
              if (
                g &&
                typeof g === 'object' &&
                (g.case === caseName || g.case === altCaseName || g.case === propKey)
              ) {
                this[oneofKey] = { case: undefined };
              }
            } else {
              this[oneofKey] = { case: caseName, value: v };
            }
          },
          enumerable: false,
          configurable: true,
        };
        if (f.altKey) {
          descMap[f.altKey] = {
            get(this: Record<string, unknown>) {
              return this[propKey];
            },
            set(this: Record<string, unknown>, v: unknown) {
              this[propKey] = v;
            },
            enumerable: false,
            configurable: true,
          };
        }
        continue;
      }
      if (f.altKey) {
        const pk = f.propKey;
        const hasCustDef = f.hasCustomDefault && f.explicitPresence;
        descMap[f.altKey] = {
          get(this: Record<string, unknown>) {
            return this[pk];
          },
          set(this: Record<string, unknown>, v: unknown) {
            if (hasCustDef && v === undefined) {
              delete this[pk];
            } else {
              this[pk] = v;
            }
          },
          enumerable: false,
          configurable: true,
        };
      }
    }
    return descMap;
  }

  /**
   * Look up a compiled field by number, `localName` (`camelCase`), `.proto` `name` (`snake_case`),
   * or a `@bufbuild/protobuf` `DescField`-compatible object.
   */
  getField(
    fieldNameOrNum: string | number | { readonly number: number },
  ): CompiledField | undefined {
    if (typeof fieldNameOrNum === 'number') {
      return this.byNum.get(fieldNameOrNum);
    }
    if (
      typeof fieldNameOrNum === 'object' &&
      fieldNameOrNum !== null &&
      'number' in fieldNameOrNum
    ) {
      return this.byNum.get(fieldNameOrNum.number);
    }
    return this.byKey.get(fieldNameOrNum);
  }

  private ensureAccessors(obj: Record<string, unknown>): void {
    if (!('$typeName' in obj)) {
      Object.defineProperty(obj, '$typeName', {
        value: this.typeName,
        enumerable: false,
        writable: true,
        configurable: true,
      });
    }
    for (const oneof of this.oneofs) {
      if (!Object.hasOwn(obj, oneof.localName) || getOwnProp(obj, oneof.localName) === undefined) {
        setOwnProp(obj, oneof.localName, { case: undefined });
      }
      if (oneof.protoName !== oneof.localName && !Object.hasOwn(obj, oneof.protoName)) {
        const ln = oneof.localName;
        const isProtoLn = ln === '__proto__';
        Object.defineProperty(obj, oneof.protoName, {
          get(this: Record<string, unknown>) {
            return isProtoLn ? getOwnProp(this, ln) : this[ln];
          },
          set(this: Record<string, unknown>, v: unknown) {
            if (isProtoLn) {
              setOwnProp(this, ln, v);
            } else {
              this[ln] = v;
            }
          },
          enumerable: false,
          configurable: true,
        });
      }
    }
    for (const f of this.fields) {
      if (f.oneof) {
        const oneofKey = f.oneof;
        const caseName = f.localName;
        const altCaseName = f.name;
        const propDesc = Object.getOwnPropertyDescriptor(obj, f.propKey);
        if (!propDesc || 'value' in propDesc) {
          const initialPlainVal = propDesc?.value;
          Object.defineProperty(obj, f.propKey, {
            get(this: Record<string, unknown>) {
              const g = this[oneofKey] as { case?: string; value?: unknown } | null | undefined;
              if (
                g &&
                typeof g === 'object' &&
                (g.case === caseName || g.case === altCaseName || g.case === f.propKey)
              ) {
                return g.value;
              }
              return f.hasCustomDefault ? cloneCustomDefault(f) : undefined;
            },
            set(this: Record<string, unknown>, v: unknown) {
              if (v === undefined || v === null) {
                const g = this[oneofKey] as { case?: string; value?: unknown } | null | undefined;
                if (
                  g &&
                  typeof g === 'object' &&
                  (g.case === caseName || g.case === altCaseName || g.case === f.propKey)
                ) {
                  this[oneofKey] = { case: undefined };
                }
              } else {
                this[oneofKey] = { case: caseName, value: v };
              }
            },
            enumerable: false,
            configurable: true,
          });
          if (initialPlainVal !== undefined && initialPlainVal !== null) {
            obj[oneofKey] = { case: caseName, value: initialPlainVal };
          }
        }
        if (f.altKey && !Object.hasOwn(obj, f.altKey)) {
          const pk = f.propKey;
          const isProtoPk = Boolean(f.isProtoKey);
          Object.defineProperty(obj, f.altKey, {
            get(this: Record<string, unknown>) {
              return isProtoPk ? getOwnProp(this, pk) : this[pk];
            },
            set(this: Record<string, unknown>, v: unknown) {
              if (isProtoPk) {
                setOwnProp(this, pk, v);
              } else {
                this[pk] = v;
              }
            },
            enumerable: false,
            configurable: true,
          });
        }
        continue;
      }
      if (f.altKey && !Object.hasOwn(obj, f.altKey)) {
        const pk = f.propKey;
        const isProtoPk = Boolean(f.isProtoKey);
        const hasCustDef = f.hasCustomDefault && f.explicitPresence;
        Object.defineProperty(obj, f.altKey, {
          get(this: Record<string, unknown>) {
            return isProtoPk ? getOwnProp(this, pk) : this[pk];
          },
          set(this: Record<string, unknown>, v: unknown) {
            if (hasCustDef && v === undefined) {
              delete this[pk];
            } else if (isProtoPk) {
              setOwnProp(this, pk, v);
            } else {
              this[pk] = v;
            }
          },
          enumerable: false,
          configurable: true,
        });
      }
    }
  }

  /**
   * Attaches generated fast-path hooks (`create`, `encode`, `decode`) to this schema.
   */
  setGeneratedCodec(hooks: GeneratedCodecHooks<T>): this {
    this.generatedHooks = hooks;
    this.generatedEncode = hooks.encode;
    return this;
  }

  /**
   * Creates a default instance with initialized zero/empty fields and `$typeName`.
   * Follows `@bufbuild/protobuf` v2 `create()` semantics:
   * - If `init` is already a message of this schema (`isMessage(init, this)`), returns `init` directly.
   * - Accepts both `camelCase` (`localName`) and `snake_case` (`.proto` `name`) keys in `init`.
   * - Recursively initializes nested message fields, arrays, maps, and `oneof` case/value objects.
   */
  create(
    init?: Partial<T> & Record<string, unknown>,
    creatingAncestors?: Set<MessageSchema<object>>,
  ): T {
    if (init === undefined && this.generatedHooks?.create) {
      return this.generatedHooks.create();
    }
    if (init !== undefined && isMessage(init, this)) {
      return init as T;
    }
    const hasGenCreate = Boolean(this.generatedHooks?.create);
    if (!hasGenCreate && this.precomputedDescMap !== null) {
      const obj: Record<string, unknown> = this.defaultProto
        ? (Object.create(this.defaultProto) as Record<string, unknown>)
        : {};
      let nextCreating: Set<MessageSchema<object>> | undefined;
      if (this.isCyclicOrDeep()) {
        nextCreating = new Set(creatingAncestors);
        nextCreating.add(this as MessageSchema<object>);
      }
      for (let i = 0; i < this.oneofs.length; i++) {
        obj[this.oneofs[i]!.localName] = { case: undefined };
      }
      for (let i = 0; i < this.nonOneofFields.length; i++) {
        const f = this.nonOneofFields[i]!;
        if (f.explicitPresence) {
          if (!f.hasCustomDefault) {
            obj[f.propKey] = undefined;
          }
        } else {
          obj[f.propKey] = defaultFieldValue(f, nextCreating);
        }
      }
      Object.defineProperties(obj, this.precomputedDescMap);
      if (!init) {
        return obj as T;
      }
      return this.applyInitToInstance(obj, init) as T;
    }

    const obj: Record<string, unknown> = (
      hasGenCreate
        ? this.generatedHooks!.create!()
        : this.factory
          ? this.factory()
          : this.defaultProto
            ? Object.create(this.defaultProto)
            : {}
    ) as Record<string, unknown>;
    if (!hasGenCreate) {
      this.ensureAccessors(obj);

      let nextCreating: Set<MessageSchema<object>> | undefined;
      if (this.isCyclicOrDeep()) {
        nextCreating = new Set(creatingAncestors);
        nextCreating.add(this as MessageSchema<object>);
      }

      for (let i = 0; i < this.fields.length; i++) {
        const f = this.fields[i]!;
        if (f.oneof) continue;
        if (f.explicitPresence) {
          if (f.hasCustomDefault) continue;
          if (f.inObjectProto ? !Object.hasOwn(obj, f.propKey) : !(f.propKey in obj)) {
            setFieldOnObj(obj, f, undefined);
          }
          continue;
        }
        const cur = f.inObjectProto ? getOwnProp(obj, f.propKey) : obj[f.propKey];
        if (cur === undefined) {
          setFieldOnObj(obj, f, defaultFieldValue(f, nextCreating));
        }
      }
    }

    if (init) {
      return this.applyInitToInstance(obj, init) as T;
    }
    return obj as T;
  }

  private applyInitToInstance(
    obj: Record<string, unknown>,
    init: Partial<T> & Record<string, unknown>,
  ): Record<string, unknown> {
    const initRec = init as Record<string, unknown>;
    for (const oneof of this.oneofs) {
      const localVal =
        oneof.localName in Object.prototype
          ? getOwnProp(initRec, oneof.localName)
          : initRec[oneof.localName];
      const protoVal =
        oneof.protoName !== oneof.localName
          ? oneof.protoName in Object.prototype
            ? getOwnProp(initRec, oneof.protoName)
            : initRec[oneof.protoName]
          : undefined;
      const initOneof = (localVal ?? protoVal) as
        { case?: string; value?: unknown } | null | undefined;
      if (initOneof && typeof initOneof === 'object' && 'case' in initOneof) {
        if (initOneof.case === undefined) {
          obj[oneof.localName] = { case: undefined };
        } else {
          const matchingField = oneof.fields.find(
            (f) =>
              f.localName === initOneof.case ||
              f.name === initOneof.case ||
              f.propKey === initOneof.case,
          );
          if (matchingField) {
            obj[oneof.localName] = {
              case: matchingField.localName,
              value: initFieldValue(matchingField, initOneof.value),
            };
          }
        }
      }
    }
    for (const f of this.fields) {
      const checkOwn = f.explicitPresence || Boolean(f.oneof);
      const pVal = checkOwn
        ? getOwnDataProp(initRec, f.propKey)
        : f.inObjectProto
          ? getOwnProp(initRec, f.propKey)
          : initRec[f.propKey];
      const initVal =
        pVal !== undefined
          ? pVal
          : f.altKey !== undefined
            ? checkOwn
              ? getOwnDataProp(initRec, f.altKey)
              : f.altInObjectProto
                ? getOwnProp(initRec, f.altKey)
                : initRec[f.altKey]
            : undefined;
      if (initVal !== undefined) {
        if (f.oneof) {
          obj[f.oneof] = {
            case: f.localName,
            value: initFieldValue(f, initVal),
          };
        } else {
          setFieldOnObj(obj, f, initFieldValue(f, initVal));
        }
      }
    }
    if (Array.isArray(initRec.$unknown) && initRec.$unknown.length > 0) {
      Object.defineProperty(obj, '$unknown', {
        value: (initRec.$unknown as UnknownField[]).map((u: UnknownField) => ({
          no: u.no,
          wireType: u.wireType,
          data: u.data.slice(),
        })),
        enumerable: false,
        writable: true,
        configurable: true,
      });
    }
    return obj;
  }

  /**
   * Resets a field or `oneof` group on `msg` back to its default/zero state (matching `@bufbuild/protobuf` `clearField`).
   */
  clearField(
    msg: T,
    fieldNameOrNum: keyof T | string | number | { readonly number: number },
  ): void {
    const rec = msg as Record<string, unknown>;
    if (typeof fieldNameOrNum === 'string') {
      const oneofGroup = this.oneofByName.get(fieldNameOrNum);
      if (oneofGroup) {
        rec[oneofGroup.localName] = { case: undefined };
        return;
      }
    }
    const f = this.getField(fieldNameOrNum as string | number);
    if (!f) {
      throw new Error(`omnibuf: unknown field "${String(fieldNameOrNum)}" on ${this.typeName}`);
    }
    if (f.oneof) {
      const g = rec[f.oneof] as { case?: string } | null | undefined;
      if (
        g &&
        typeof g === 'object' &&
        (g.case === f.localName || g.case === f.name || g.case === f.propKey)
      ) {
        rec[f.oneof] = { case: undefined };
      }
      return;
    }
    if (f.explicitPresence) {
      if (f.hasCustomDefault) {
        delete rec[f.propKey];
        if (f.altKey && !f.altInObjectProto && Object.hasOwn(rec, f.altKey)) {
          const desc = Object.getOwnPropertyDescriptor(rec, f.altKey);
          if (desc && 'value' in desc) {
            delete rec[f.altKey];
          }
        }
      } else {
        setFieldOnObj(rec, f, undefined);
      }
      return;
    }
    setFieldOnObj(rec, f, defaultFieldValue(f));
  }

  /**
   * Deep-clones `msg`, including nested messages, arrays, maps, `oneof` groups, `Uint8Array` buffers, and `$unknown` fields.
   */
  clone(msg: T, depth = 0, visiting?: Set<object>): T {
    if (depth > MaxNestingDepth) {
      throw new Error(
        `omnibuf: clone nesting depth ${depth} exceeds MaxNestingDepth (${MaxNestingDepth})`,
      );
    }
    const activeVisiting = visiting ?? new Set<object>();
    if (msg && typeof msg === 'object') {
      if (activeVisiting.has(msg)) {
        throw new Error('omnibuf: cyclic message reference detected during clone');
      }
      activeVisiting.add(msg);
    }
    try {
      const out = this.create() as Record<string, unknown>;
      const src = msg as Record<string, unknown>;
      for (const f of this.fields) {
        const val = getFieldFromMsg(src, f);
        if (f.oneof) {
          if (val !== undefined) {
            out[f.oneof] = {
              case: f.localName,
              value: cloneFieldValue(f, val, depth, activeVisiting),
            };
          }
        } else if (f.explicitPresence) {
          if (f.hasCustomDefault) {
            if (val !== undefined) {
              setFieldOnObj(out, f, cloneFieldValue(f, val, depth, activeVisiting));
            }
          } else {
            setFieldOnObj(
              out,
              f,
              val === undefined ? undefined : cloneFieldValue(f, val, depth, activeVisiting),
            );
          }
        } else {
          setFieldOnObj(out, f, cloneFieldValue(f, val, depth, activeVisiting));
        }
      }
      if (Array.isArray(src.$unknown) && src.$unknown.length > 0) {
        Object.defineProperty(out, '$unknown', {
          value: (src.$unknown as UnknownField[]).map((u: UnknownField) => ({
            no: u.no,
            wireType: u.wireType,
            data: u.data.slice(),
          })),
          enumerable: false,
          writable: true,
          configurable: true,
        });
      }
      return out as T;
    } finally {
      if (msg && typeof msg === 'object') {
        activeVisiting.delete(msg);
      }
    }
  }

  /**
   * Compares two messages of this schema for deep equality (matching `@bufbuild/protobuf` `equals`).
   */
  equals(
    a: T | null | undefined,
    b: T | null | undefined,
    options?: { unknown?: boolean },
    depth = 0,
    visitingA?: Set<object>,
    visitingB?: Set<object>,
  ): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    if (depth > MaxNestingDepth) {
      throw new Error(
        `omnibuf: equals nesting depth ${depth} exceeds MaxNestingDepth (${MaxNestingDepth})`,
      );
    }
    const activeA = visitingA ?? new Set<object>();
    const activeB = visitingB ?? new Set<object>();
    if (activeA.has(a) || activeB.has(b)) {
      throw new Error('omnibuf: cyclic message reference detected during equals');
    }
    activeA.add(a);
    activeB.add(b);
    try {
      const ma = a as Record<string, unknown>;
      const mb = b as Record<string, unknown>;
      if (
        ma.$typeName !== undefined &&
        mb.$typeName !== undefined &&
        ma.$typeName !== mb.$typeName
      ) {
        return false;
      }
      for (const f of this.fields) {
        const va = getFieldFromMsg(ma, f);
        const vb = getFieldFromMsg(mb, f);
        if (f.oneof || f.explicitPresence) {
          const aPresent = va !== undefined && va !== null;
          const bPresent = vb !== undefined && vb !== null;
          if (aPresent !== bPresent) return false;
          if (!aPresent) continue;
        }
        if (!fieldValuesEqual(f, va, vb, options, depth, activeA, activeB)) {
          return false;
        }
      }
      if (options?.unknown) {
        const ua: UnknownField[] = (ma.$unknown as UnknownField[] | undefined) ?? [];
        const ub: UnknownField[] = (mb.$unknown as UnknownField[] | undefined) ?? [];
        if (ua.length !== ub.length) return false;
        for (let i = 0; i < ua.length; i++) {
          const xa = ua[i]!;
          const xb = ub[i]!;
          if (xa.no !== xb.no || xa.wireType !== xb.wireType || !bytesEqual(xa.data, xb.data)) {
            return false;
          }
        }
      }
      return true;
    } finally {
      activeA.delete(a);
      activeB.delete(b);
    }
  }

  /**
   * Returns a shallow (depth-0 fields only) `SchemaMeta` for cycle termination.
   */
  getShallowSchemaMeta(): SchemaMeta {
    if (this.cachedShallowMeta) return this.cachedShallowMeta;
    const fieldsMap: Record<number, string> = {};
    for (const f of this.fields) {
      fieldsMap[f.fieldNum] = f.name;
    }
    this.cachedShallowMeta = {
      typeName: this.shortName,
      fields: fieldsMap,
    };
    return this.cachedShallowMeta;
  }

  /**
   * Detects whether this schema has recursive (cyclic) sub-message edges.
   */
  isCyclicOrDeep(): boolean {
    if (this.cachedCyclicOrDeep !== null) {
      return this.cachedCyclicOrDeep;
    }
    const visiting = new Set<MessageSchema<object>>();
    const visited = new Set<MessageSchema<object>>();
    const dfs = (node: MessageSchema<object>, depth: number): boolean => {
      if (1 + depth * 2 > MaxNestingDepth) return true;
      if (visiting.has(node)) return true;
      if (visited.has(node)) return false;
      visiting.add(node);
      for (const f of node.fields) {
        if (f.resolveSubSchema) {
          const sub = f.resolveSubSchema();
          if (sub && dfs(sub, depth + 1)) {
            return true;
          }
        }
      }
      visiting.delete(node);
      visited.add(node);
      return false;
    };
    this.cachedCyclicOrDeep = dfs(this as MessageSchema<object>, 0);
    return this.cachedCyclicOrDeep;
  }

  /**
   * Builds the `Field #0` `SchemaMeta` descriptor for this schema up to `MaxNestingDepth` (32).
   * For recursive schemas, follows the actual populated structure of `msg` when provided,
   * and terminates static cycle edges cleanly without exponential expansion.
   */
  getSchemaMeta(
    depth = 0,
    msg?: Record<string, unknown>,
    ancestors?: Set<MessageSchema<object>>,
    baseContainerDepth = 1,
    visitingMsgs?: Set<object>,
  ): SchemaMeta {
    if (depth === 0 && baseContainerDepth === 1 && !msg && this.cachedMeta) {
      return this.cachedMeta;
    }
    if (
      depth === 0 &&
      baseContainerDepth === 1 &&
      msg &&
      !this.isCyclicOrDeep() &&
      this.cachedMeta
    ) {
      return this.cachedMeta;
    }
    const activeMsgs = visitingMsgs ?? new Set<object>();
    if (msg && typeof msg === 'object') {
      if (activeMsgs.has(msg)) {
        throw new Error('omnibuf: cyclic message reference detected during schema encoding');
      }
      activeMsgs.add(msg);
    }
    try {
      const fieldsMap: Record<number, string> = {};
      const childrenMap: Record<number, SchemaMeta> = {};
      const pathAncestors = ancestors ?? new Set<MessageSchema<object>>();
      const nextAncestors = new Set(pathAncestors);
      nextAncestors.add(this as MessageSchema<object>);

      const schemaDepth = baseContainerDepth + depth * 2;
      for (const f of this.fields) {
        fieldsMap[f.fieldNum] = f.name;
        if (f.resolveSubSchema && schemaDepth + 3 <= MaxNestingDepth) {
          const sub = f.resolveSubSchema();
          if (!sub) continue;

          if (msg && typeof msg === 'object') {
            const rawVal = getFieldFromMsg(msg, f);
            if (f.effectiveType === 'submsg') {
              if (rawVal && typeof rawVal === 'object') {
                childrenMap[f.fieldNum] = sub.getSchemaMeta(
                  depth + 1,
                  rawVal as Record<string, unknown>,
                  nextAncestors,
                  baseContainerDepth,
                  activeMsgs,
                );
              } else if (!pathAncestors.has(sub)) {
                childrenMap[f.fieldNum] = sub.getSchemaMeta(
                  depth + 1,
                  undefined,
                  nextAncestors,
                  baseContainerDepth,
                  activeMsgs,
                );
              }
            } else if (f.effectiveType === 'submsg[]') {
              if (Array.isArray(rawVal) && rawVal.length > 0) {
                let merged: SchemaMeta | null = null;
                for (let i = 0; i < rawVal.length; i++) {
                  const elem = rawVal[i];
                  if (elem && typeof elem === 'object') {
                    merged = mergeSchemaMeta(
                      merged,
                      sub.getSchemaMeta(
                        depth + 1,
                        elem,
                        nextAncestors,
                        baseContainerDepth,
                        activeMsgs,
                      ),
                    );
                  }
                }
                if (merged) {
                  childrenMap[f.fieldNum] = merged;
                }
              } else if (!pathAncestors.has(sub)) {
                childrenMap[f.fieldNum] = sub.getSchemaMeta(
                  depth + 1,
                  undefined,
                  nextAncestors,
                  baseContainerDepth,
                  activeMsgs,
                );
              }
            } else if (f.effectiveType === 'map' && f.mapValType === 'submsg') {
              const vals =
                rawVal instanceof Map
                  ? Array.from(rawVal.values())
                  : rawVal && typeof rawVal === 'object'
                    ? Object.values(rawVal)
                    : [];
              if (vals.length > 0) {
                let merged: SchemaMeta | null = null;
                for (let i = 0; i < vals.length; i++) {
                  const v = vals[i];
                  if (v && typeof v === 'object') {
                    merged = mergeSchemaMeta(
                      merged,
                      sub.getSchemaMeta(
                        depth + 1,
                        v,
                        nextAncestors,
                        baseContainerDepth,
                        activeMsgs,
                      ),
                    );
                  }
                }
                if (merged) {
                  childrenMap[f.fieldNum] = merged;
                }
              } else if (!pathAncestors.has(sub)) {
                childrenMap[f.fieldNum] = sub.getSchemaMeta(
                  depth + 1,
                  undefined,
                  nextAncestors,
                  baseContainerDepth,
                  activeMsgs,
                );
              }
            }
          } else if (!pathAncestors.has(sub)) {
            childrenMap[f.fieldNum] = sub.getSchemaMeta(
              depth + 1,
              undefined,
              nextAncestors,
              baseContainerDepth,
              activeMsgs,
            );
          } else {
            childrenMap[f.fieldNum] = sub.getShallowSchemaMeta();
          }
        }
      }
      const meta: SchemaMeta = {
        typeName: this.shortName,
        fields: fieldsMap,
      };
      if (Object.keys(childrenMap).length > 0) {
        meta.children = childrenMap;
      }
      if (depth === 0 && baseContainerDepth === 1 && !msg) {
        this.cachedMeta = meta;
      }
      return meta;
    } finally {
      if (msg && typeof msg === 'object') {
        activeMsgs.delete(msg);
      }
    }
  }

  private getCachedField0Det(): Uint8Array {
    if (!this.cachedField0Det) {
      this.cachedField0Det = encodeField0SchemaMeta(this.getSchemaMeta(0), true);
    }
    return this.cachedField0Det;
  }

  /**
   * Returns pre-encoded deterministic Field #0 bytes.
   */
  getField0Bytes(deterministic = true): Uint8Array {
    if (deterministic) {
      return this.getCachedField0Det().slice();
    }
    return encodeField0SchemaMeta(this.getSchemaMeta(0), false);
  }

  /**
   * Encodes `msg` into a new `Uint8Array`.
   */
  encode(msg: T, options?: BinaryWriteOptions): Uint8Array {
    if (!sharedEncoderInUse) {
      sharedEncoderInUse = true;
      let startPos = 0;
      try {
        startPos = sharedEncoder.beginMessage();
        const genEnc = this.generatedEncode;
        if (genEnc !== undefined && !options?.selfDescribing) {
          genEnc(sharedEncoder, msg, options, 0);
        } else {
          this.encodeInto(sharedEncoder, msg, options);
        }
        return sharedEncoder.endMessage(startPos);
      } catch (err) {
        sharedEncoder.abortMessage(startPos);
        throw err;
      } finally {
        sharedEncoderInUse = false;
      }
    }
    const enc = new Encoder(512);
    this.encodeInto(enc, msg, options);
    return enc.finish();
  }

  /**
   * Encodes `msg` into `enc` in a single forward pass.
   */
  encodeInto(enc: Encoder, msg: T, options?: BinaryWriteOptions): void {
    const genEnc = this.generatedEncode;
    if (genEnc !== undefined && !options?.selfDescribing) {
      genEnc(enc, msg, options, 0);
      return;
    }
    const deterministic = options?.deterministic ?? false;
    const writeUnknown = options?.writeUnknownFields ?? false;
    const selfDescribing = Boolean(options?.selfDescribing);
    if (selfDescribing) {
      if (!this.isCyclicOrDeep()) {
        enc.writeRaw(this.getCachedField0Det());
      } else {
        writeField0SchemaMeta(
          enc,
          this.getSchemaMeta(0, msg as Record<string, unknown>, undefined, 1),
          deterministic,
        );
      }
    }
    if (genEnc !== undefined && (!selfDescribing || !this.isCyclicOrDeep())) {
      genEnc(enc, msg, options, 0);
      return;
    }
    const rootCoveredHops = Math.floor((MaxNestingDepth - 2) / 2);
    this.encodeBody(
      enc,
      msg as Record<string, unknown>,
      deterministic,
      writeUnknown,
      selfDescribing,
      0,
      rootCoveredHops,
    );
  }

  /**
   * Internal single-pass body encoder (used for root and nested sub-messages).
   */
  encodeBody(
    enc: Encoder,
    msg: Record<string, unknown>,
    deterministic: boolean,
    writeUnknown = false,
    selfDescribing = false,
    msgDepth = 0,
    coveredHops = 0,
    visiting?: Set<object>,
  ): void {
    if (msgDepth > MaxNestingDepth) {
      throw new Error(
        `omnibuf: encoding nesting depth ${msgDepth} exceeds MaxNestingDepth (${MaxNestingDepth})`,
      );
    }
    const isObj = msg !== null && msg !== undefined && typeof msg === 'object';
    let pushed = false;
    if (isObj) {
      if (visiting !== undefined) {
        if (visiting.has(msg)) {
          throw new Error('omnibuf: cyclic message reference detected during encoding');
        }
        visiting.add(msg);
      } else {
        enc.pushVisit(msg);
      }
      pushed = true;
    }
    try {
      let activeCovered = coveredHops;
      if (selfDescribing && activeCovered < 0 && msgDepth + 2 <= MaxNestingDepth) {
        const baseDepth = msgDepth + 1;
        writeField0SchemaMeta(enc, this.getSchemaMeta(0, msg, undefined, baseDepth), deterministic);
        activeCovered = Math.floor((MaxNestingDepth - baseDepth - 1) / 2);
      }
      if (this.generatedEncode && (!selfDescribing || !this.isCyclicOrDeep())) {
        if (pushed) {
          if (visiting !== undefined) {
            visiting.delete(msg);
          } else {
            enc.popVisit();
          }
          pushed = false;
        }
        this.generatedEncode(
          enc,
          msg as Partial<T>,
          {
            deterministic,
            writeUnknownFields: writeUnknown,
          },
          msgDepth,
          visiting,
        );
        return;
      }
      for (let i = 0; i < this.fields.length; i++) {
        const f = this.fields[i]!;
        const rawVal = getFieldFromMsg(msg, f);

        if (f.oneof || f.explicitPresence) {
          if (rawVal === undefined || rawVal === null) {
            continue;
          }
        }

        if (f.effectiveType === 'submsg') {
          if (rawVal === null || rawVal === undefined) {
            if (f.optional || f.omitEmpty) {
              continue;
            }
          }
          const subSchema = f.resolveSubSchema?.();
          if (!subSchema) continue;
          if (
            f.omitEmpty &&
            !f.oneof &&
            rawVal &&
            subSchema.isEmptyInstance(rawVal as Record<string, unknown>, msgDepth + 1)
          ) {
            continue;
          }
          enc.beginSubMsg(f.fieldNum);
          if (rawVal) {
            subSchema.encodeBody(
              enc,
              rawVal as Record<string, unknown>,
              deterministic,
              writeUnknown,
              selfDescribing,
              msgDepth + 1,
              activeCovered - 1,
              visiting,
            );
          } else if (!f.optional) {
            subSchema.encodeBody(
              enc,
              subSchema.create() as Record<string, unknown>,
              deterministic,
              writeUnknown,
              selfDescribing,
              msgDepth + 1,
              activeCovered - 1,
              visiting,
            );
          }
          enc.endSubMsg();
          continue;
        }

        if (
          f.omitEmpty &&
          !f.oneof &&
          !f.explicitPresence &&
          isFieldValueEmpty(f, rawVal, msgDepth)
        ) {
          continue;
        }

        encodeFieldValue(
          enc,
          f,
          rawVal,
          deterministic,
          writeUnknown,
          selfDescribing,
          msgDepth,
          activeCovered,
          visiting,
        );
      }

      if (writeUnknown && msg) {
        const unknown = msg.$unknown as UnknownField[] | undefined;
        if (unknown !== undefined && Array.isArray(unknown)) {
          for (let i = 0; i < unknown.length; i++) {
            const uf = unknown[i]!;
            enc.writeTag(uf.no, uf.wireType);
            enc.writeRaw(uf.data);
          }
        }
      }
    } finally {
      if (pushed) {
        if (visiting !== undefined) {
          visiting.delete(msg);
        } else {
          enc.popVisit();
        }
      }
    }
  }

  isEmptyInstance(msg: Record<string, unknown>, depth = 0, visiting?: Set<object>): boolean {
    if (!msg) return true;
    if (depth > MaxNestingDepth) {
      throw new Error(
        `omnibuf: nesting depth ${depth} exceeds MaxNestingDepth (${MaxNestingDepth})`,
      );
    }
    const activeVisiting = visiting ?? new Set<object>();
    if (activeVisiting.has(msg)) {
      throw new Error('omnibuf: cyclic message reference detected');
    }
    activeVisiting.add(msg);
    try {
      for (const f of this.fields) {
        const val = getFieldFromMsg(msg, f);
        if (f.oneof || f.explicitPresence) {
          if (val !== undefined && val !== null) return false;
          continue;
        }
        if (!isFieldValueEmpty(f, val, depth, activeVisiting)) {
          return false;
        }
      }
      return true;
    } finally {
      activeVisiting.delete(msg);
    }
  }

  /**
   * Decodes `data` into `target` (or a newly created instance if omitted).
   */
  decode(
    data: Uint8Array,
    target?: T,
    depth = 0,
    options?: BinaryReadOptions,
    startOffset = 0,
    endOffset = data.length,
    budget?: DecodeBudget,
  ): T {
    const maxDepth = validateRecursionLimit(options?.recursionLimit);
    if (depth === 0) {
      const maxMsgBytes = validateMaxMessageBytes(options?.maxMessageBytes);
      if (endOffset - startOffset > maxMsgBytes) {
        throw new Error(
          `omnibuf: message size ${endOffset - startOffset} exceeds maxMessageBytes (${maxMsgBytes})`,
        );
      }
    }
    const activeBudget = budget ?? createDecodeBudget(options);
    if (
      this.generatedHooks?.decode !== undefined &&
      startOffset === 0 &&
      endOffset === data.length
    ) {
      return this.generatedHooks.decode(
        data,
        target,
        depth,
        options,
        0,
        data.length,
        undefined,
        activeBudget,
      );
    }
    const readUnknown = options?.readUnknownFields ?? true;
    if (depth > maxDepth) {
      throw new Error(`omnibuf: nesting depth ${depth} exceeds MaxNestingDepth (${maxDepth})`);
    }
    activeBudget.consume(1, 64);
    const out: Record<string, unknown> = (target ?? this.create()) as Record<string, unknown>;
    if (target) {
      if (this.defaultProto && Object.getPrototypeOf(out) === Object.prototype) {
        Object.setPrototypeOf(out, this.defaultProto);
      }
      if (this.oneofs.length > 0) {
        this.ensureAccessors(out);
      } else if (!('$typeName' in out)) {
        Object.defineProperty(out, '$typeName', this.typeNameDesc);
      }
      if (!options?.merge) {
        for (let i = 0; i < this.oneofs.length; i++) {
          out[this.oneofs[i]!.localName] = { case: undefined };
        }
        let nextCreating: Set<MessageSchema<object>> | undefined;
        if (this.isCyclicOrDeep()) {
          nextCreating = new Set<MessageSchema<object>>([this as MessageSchema<object>]);
        }
        for (let i = 0; i < this.fields.length; i++) {
          const f = this.fields[i]!;
          if (f.altKey && !f.altInObjectProto && Object.hasOwn(out, f.altKey)) {
            const desc = Object.getOwnPropertyDescriptor(out, f.altKey);
            if (desc && 'value' in desc) {
              delete out[f.altKey];
            }
          }
          if (f.oneof) continue;
          if (f.explicitPresence) {
            if (f.hasCustomDefault) {
              delete out[f.propKey];
            } else {
              setFieldOnObj(out, f, undefined);
            }
          } else {
            setFieldOnObj(out, f, defaultFieldValue(f, nextCreating));
          }
        }
        if (Object.hasOwn(out, '$unknown')) {
          delete out.$unknown;
        }
      }
    }
    const n = endOffset;
    let pos = startOffset;
    let seenMask = 0;
    let seenSet: Set<number> | null = null;
    let unknownFields: UnknownField[] | null = Array.isArray(out.$unknown) ? out.$unknown : null;

    while (pos < n) {
      let tag: number;
      const b0 = data[pos]!;
      if ((b0 & 1) !== 0) {
        tag = b0 >>> 1;
        pos += 1;
      } else if ((b0 & 2) !== 0) {
        if (pos + 2 > n) {
          throw new Error(`omnibuf: truncated tag at ${pos}`);
        }
        tag = ((b0 | (data[pos + 1]! << 8)) >>> 2) >>> 0;
        pos += 2;
      } else {
        const [t64, tn] = decodeVarintBigInt(data, pos, n);
        if (tn === 0 || t64 >> 4n > 536870911n) {
          throw new Error(`omnibuf: truncated or invalid multi-byte tag at ${pos}`);
        }
        tag = Number(t64);
        pos += tn;
      }

      const fieldNum = tag <= 0x7fffffff ? tag >>> 4 : Math.floor(tag / 16);
      const wt = tag & 0x0f;

      if (fieldNum === 0) {
        activeBudget.consume(1);
        const nextPos = validateField0At(data, pos, wt, depth, maxDepth, n);
        if (nextPos < 0) {
          throw new Error(`omnibuf: invalid Field #0 at ${pos}`);
        }
        pos = nextPos;
        continue;
      }

      const f = fieldNum <= 64 ? this.denseByNum[fieldNum] : this.byNum.get(fieldNum);
      if (
        !f ||
        (f.effectiveType !== 'bool' && f.wireType !== wt) ||
        (f.effectiveType === 'bool' && wt !== WireBoolFalse && wt !== WireBoolTrue)
      ) {
        const valStart = pos;
        const valBuf = n === data.length ? data : data.subarray(0, n);
        pos = validateValue(valBuf, pos, wt, depth, maxDepth, activeBudget);
        if (readUnknown) {
          activeBudget.consume(1, 32 + (pos - valStart));
          if (!unknownFields) unknownFields = [];
          unknownFields.push({
            no: fieldNum,
            wireType: wt,
            data: data.subarray(valStart, pos).slice(),
          });
        }
        continue;
      }

      let alreadySeen = Boolean(options?.merge);
      if (fieldNum <= 30) {
        const bit = 1 << fieldNum;
        if ((seenMask & bit) !== 0) alreadySeen = true;
        seenMask |= bit;
      } else {
        if (!seenSet) seenSet = new Set<number>();
        if (seenSet.has(fieldNum)) alreadySeen = true;
        seenSet.add(fieldNum);
      }

      if (f.inObjectProto) {
        const box: Record<string, unknown> = Object.create(null);
        const cur = getOwnProp(out, f.propKey);
        if (cur !== undefined) {
          box[f.propKey] = cur;
        }
        pos = decodeCompiledFieldValue(
          data,
          pos,
          wt,
          f,
          box,
          alreadySeen,
          depth,
          maxDepth,
          options,
          n,
          activeBudget,
        );
        setFieldOnObj(out, f, box[f.propKey]);
      } else {
        pos = decodeCompiledFieldValue(
          data,
          pos,
          wt,
          f,
          out,
          alreadySeen,
          depth,
          maxDepth,
          options,
          n,
          activeBudget,
        );
      }
    }

    if (unknownFields && unknownFields.length > 0 && out.$unknown !== unknownFields) {
      Object.defineProperty(out, '$unknown', {
        value: unknownFields,
        enumerable: false,
        writable: true,
        configurable: true,
      });
    }

    return out as T;
  }
}

function getFieldFromMsg(
  msg: Record<string, unknown> | null | undefined,
  f: CompiledField,
): unknown {
  if (!msg) return undefined;
  if (f.oneof) {
    const group = (msg[f.oneof] ??
      (f.oneofProtoName
        ? f.oneofProtoInObjectProto
          ? getOwnProp(msg, f.oneofProtoName)
          : msg[f.oneofProtoName]
        : undefined)) as { case?: string; value?: unknown } | null | undefined;
    if (group && typeof group === 'object' && 'case' in group) {
      if (group.case === f.localName || group.case === f.name || group.case === f.propKey) {
        return group.value;
      }
      return undefined;
    }
  }
  if (f.explicitPresence || f.oneof) {
    const pv = getOwnDataProp(msg, f.propKey);
    if (pv !== undefined) return pv;
    if (f.altKey !== undefined) {
      return getOwnDataProp(msg, f.altKey);
    }
    return undefined;
  }
  const v = f.inObjectProto ? getOwnProp(msg, f.propKey) : msg[f.propKey];
  if (v !== undefined) return v;
  if (f.altKey !== undefined) {
    return f.altInObjectProto ? getOwnProp(msg, f.altKey) : msg[f.altKey];
  }
  return undefined;
}

function coerce64(val: unknown, useBigInt: boolean, unsigned: boolean): number | bigint {
  if (useBigInt || typeof val === 'string') {
    const b = toBigInt64Input((val ?? 0) as number | bigint | string);
    const clamped = unsigned ? BigInt.asUintN(64, b) : BigInt.asIntN(64, b);
    if (useBigInt) return clamped;
    return unsigned
      ? clamped <= 9007199254740991n
        ? Number(clamped)
        : clamped
      : clamped >= -9007199254740991n && clamped <= 9007199254740991n
        ? Number(clamped)
        : clamped;
  }
  if (typeof val === 'bigint') {
    const clamped = unsigned ? BigInt.asUintN(64, val) : BigInt.asIntN(64, val);
    return clamped >= -9007199254740991n && clamped <= 9007199254740991n
      ? Number(clamped)
      : clamped;
  }
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) {
    throw new Error(`omnibuf: non-finite integer value ${val}`);
  }
  return Math.trunc(n);
}

function initFieldValue(f: CompiledField, val: unknown): unknown {
  if (val === null || val === undefined) {
    return defaultFieldValue(f);
  }
  if (f.effectiveType === 'submsg') {
    const sub = f.resolveSubSchema?.();
    if (!sub) return val;
    return sub.create(val as Record<string, unknown>);
  }
  if (f.effectiveType === 'submsg[]') {
    const sub = f.resolveSubSchema?.();
    if (!Array.isArray(val)) return [];
    return sub ? val.map((item) => sub.create(item as Record<string, unknown>)) : Array.from(val);
  }
  if (f.effectiveType.endsWith('[]')) {
    if (!Array.isArray(val) && !ArrayBuffer.isView(val)) return [];
    const arr = Array.from(val as ArrayLike<unknown>);
    if (f.effectiveType === 'bytes[]') {
      return arr.map((b) =>
        b instanceof Uint8Array
          ? b.slice()
          : typeof b === 'string'
            ? base64ToUint8Array(b)
            : new Uint8Array(0),
      );
    }
    if (f.effectiveType === 'uint64[]' || f.effectiveType === 'fixed64[]') {
      return arr.map((x) => coerce64(x, f.useBigInt, true));
    }
    if (
      f.effectiveType === 'sint64[]' ||
      f.effectiveType === 'int64[]' ||
      f.effectiveType === 'sfixed64[]'
    ) {
      return arr.map((x) => coerce64(x, f.useBigInt, false));
    }
    return arr;
  }
  if (f.effectiveType === 'map') {
    const sub = f.resolveSubSchema?.();
    const isSubMsgVal = f.mapValType === 'submsg' && sub;
    if (val instanceof Map) {
      const m = new Map<unknown, unknown>();
      for (const [k, v] of val.entries()) {
        m.set(k, isSubMsgVal ? sub.create(v as Record<string, unknown>) : v);
      }
      return m;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const mapped = isSubMsgVal ? sub.create(v as Record<string, unknown>) : v;
      if (k === '__proto__') {
        Object.defineProperty(out, k, {
          value: mapped,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      } else {
        out[k] = mapped;
      }
    }
    return out;
  }
  switch (f.effectiveType) {
    case 'bytes':
      return val instanceof Uint8Array
        ? val.slice()
        : typeof val === 'string'
          ? base64ToUint8Array(val)
          : new Uint8Array(0);
    case 'uint64':
    case 'fixed64':
      return coerce64(val, f.useBigInt, true);
    case 'sint64':
    case 'int64':
    case 'sfixed64':
      return coerce64(val, f.useBigInt, false);
    default:
      return val;
  }
}

function cloneFieldValue(
  f: CompiledField,
  val: unknown,
  depth = 0,
  visiting?: Set<object>,
): unknown {
  if (val === null || val === undefined) {
    return f.effectiveType === 'submsg' && f.optional ? null : defaultFieldValue(f);
  }
  if (f.effectiveType === 'submsg') {
    const sub = f.resolveSubSchema?.();
    return sub
      ? sub.clone(val as object, depth + 1, visiting)
      : { ...(val as Record<string, unknown>) };
  }
  if (f.effectiveType === 'submsg[]') {
    const sub = f.resolveSubSchema?.();
    if (!Array.isArray(val)) return [];
    return sub
      ? val.map((item) => sub.clone(item as object, depth + 2, visiting))
      : val.map((x) => ({ ...(x as Record<string, unknown>) }));
  }
  if (f.effectiveType === 'bytes') {
    return val instanceof Uint8Array ? val.slice() : new Uint8Array(0);
  }
  if (f.effectiveType === 'bytes[]') {
    return Array.isArray(val)
      ? val.map((b: unknown) => (b instanceof Uint8Array ? b.slice() : new Uint8Array(0)))
      : [];
  }
  if (f.effectiveType.endsWith('[]')) {
    return Array.isArray(val) ? val.slice() : [];
  }
  if (f.effectiveType === 'map') {
    const sub = f.resolveSubSchema?.();
    const isSubMsgVal = f.mapValType === 'submsg' && sub;
    if (val instanceof Map) {
      const m = new Map<unknown, unknown>();
      for (const [k, v] of val.entries()) {
        m.set(k, isSubMsgVal ? sub.clone(v as object, depth + 2, visiting) : v);
      }
      return m;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const cloned = isSubMsgVal ? sub.clone(v as object, depth + 2, visiting) : v;
      if (k === '__proto__') {
        Object.defineProperty(out, k, {
          value: cloned,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      } else {
        out[k] = cloned;
      }
    }
    return out;
  }
  return val;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function scalarValuesEqual(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    return Object.is(a, b);
  }
  if (a === b) return true;
  if (
    (typeof a === 'number' || typeof a === 'bigint') &&
    (typeof b === 'number' || typeof b === 'bigint')
  ) {
    try {
      return BigInt(a) === BigInt(b);
    } catch {
      return false;
    }
  }
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    return bytesEqual(a, b);
  }
  return false;
}

function fieldValuesEqual(
  f: CompiledField,
  a: unknown,
  b: unknown,
  options?: { unknown?: boolean },
  depth = 0,
  visitingA?: Set<object>,
  visitingB?: Set<object>,
): boolean {
  if (f.effectiveType === 'submsg') {
    const sub = f.resolveSubSchema?.();
    if (!a && !b) return true;
    if (!a || !b) return false;
    return sub
      ? sub.equals(a as object, b as object, options, depth + 1, visitingA, visitingB)
      : a === b;
  }
  if (f.effectiveType === 'submsg[]') {
    const sub = f.resolveSubSchema?.();
    const arrA = Array.isArray(a) ? a : [];
    const arrB = Array.isArray(b) ? b : [];
    if (arrA.length !== arrB.length) return false;
    for (let i = 0; i < arrA.length; i++) {
      if (
        sub &&
        !sub.equals(arrA[i] as object, arrB[i] as object, options, depth + 2, visitingA, visitingB)
      ) {
        return false;
      }
    }
    return true;
  }
  if (f.effectiveType.endsWith('[]')) {
    const arrA = Array.isArray(a) ? a : [];
    const arrB = Array.isArray(b) ? b : [];
    if (arrA.length !== arrB.length) return false;
    for (let i = 0; i < arrA.length; i++) {
      if (!scalarValuesEqual(arrA[i], arrB[i])) return false;
    }
    return true;
  }
  if (f.effectiveType === 'map') {
    const sub = f.resolveSubSchema?.();
    const isSubMsgVal = f.mapValType === 'submsg' && sub;
    const entriesA: [string, unknown][] =
      a instanceof Map
        ? Array.from(a.entries()).map(([k, v]) => [String(k), v])
        : a && typeof a === 'object'
          ? Object.entries(a as Record<string, unknown>)
          : [];
    const entriesB: Map<string, unknown> =
      b instanceof Map
        ? new Map(Array.from(b.entries()).map(([k, v]) => [String(k), v]))
        : b && typeof b === 'object'
          ? new Map(Object.entries(b as Record<string, unknown>))
          : new Map();
    if (entriesA.length !== entriesB.size) return false;
    for (const [k, va] of entriesA) {
      if (!entriesB.has(k)) return false;
      const vb = entriesB.get(k);
      if (isSubMsgVal) {
        if (!sub.equals(va as object, vb as object, options, depth + 2, visitingA, visitingB)) {
          return false;
        }
      } else if (!scalarValuesEqual(va, vb)) {
        return false;
      }
    }
    return true;
  }
  if (f.effectiveType === 'bytes') {
    const ba = a instanceof Uint8Array ? a : new Uint8Array(0);
    const bb = b instanceof Uint8Array ? b : new Uint8Array(0);
    return bytesEqual(ba, bb);
  }
  if (f.effectiveType === 'float32' || f.effectiveType === 'float64') {
    return Object.is(a ?? defaultFieldValue(f), b ?? defaultFieldValue(f));
  }
  return scalarValuesEqual(a ?? defaultFieldValue(f), b ?? defaultFieldValue(f));
}

/**
 * Checks whether `arg` is a `Message` instance, optionally verifying its `$typeName` matches `schema`.
 * Modeled after `@bufbuild/protobuf` v2 `isMessage(arg, schema?)`.
 */
export function isMessage<T extends Message<string> = Message>(
  arg: unknown,
  schema?: { readonly typeName: string; readonly shortName?: string },
): arg is T {
  if (
    typeof arg !== 'object' ||
    arg === null ||
    !('$typeName' in arg) ||
    typeof (arg as { $typeName?: unknown }).$typeName !== 'string'
  ) {
    return false;
  }
  if (schema === undefined) {
    return true;
  }
  const actualType = (arg as { $typeName: string }).$typeName;
  return (
    actualType === schema.typeName ||
    (schema.shortName !== undefined && actualType === schema.shortName)
  );
}

function cloneCustomDefault(f: CompiledField): unknown {
  return f.defaultValue instanceof Uint8Array ? f.defaultValue.slice() : f.defaultValue;
}

function defaultFieldValue(
  f: CompiledField,
  creatingAncestors?: Set<MessageSchema<object>>,
): unknown {
  if (f.explicitPresence) return f.hasCustomDefault ? cloneCustomDefault(f) : undefined;
  if (f.hasCustomDefault) return cloneCustomDefault(f);
  if (f.effectiveType.endsWith('[]')) return [];
  if (f.effectiveType === 'map') return {};
  if (f.effectiveType === 'submsg') {
    if (f.optional) return null;
    const sub = f.resolveSubSchema?.();
    if (!sub) return {};
    if (creatingAncestors?.has(sub)) return null;
    return sub.create(undefined, creatingAncestors);
  }
  switch (f.effectiveType) {
    case 'bool':
      return false;
    case 'string':
      return '';
    case 'bytes':
      return new Uint8Array(0);
    case 'uint64':
    case 'int64':
    case 'sint64':
    case 'fixed64':
    case 'sfixed64':
      return f.useBigInt ? 0n : 0;
    default:
      return 0;
  }
}

function isFieldValueEmpty(
  f: CompiledField,
  val: unknown,
  depth = 0,
  visiting?: Set<object>,
): boolean {
  if (val === null || val === undefined) return true;
  if (f.effectiveType.endsWith('[]')) {
    return !Array.isArray(val) && !ArrayBuffer.isView(val)
      ? true
      : (val as ArrayLike<unknown>).length === 0;
  }
  if (f.effectiveType === 'map') {
    if (val instanceof Map) return val.size === 0;
    return Object.keys(val as Record<string, unknown>).length === 0;
  }
  switch (f.effectiveType) {
    case 'bool':
      return val === false;
    case 'string':
      return val === '';
    case 'bytes':
      return (val as Uint8Array).length === 0;
    case 'submsg': {
      const sub = f.resolveSubSchema?.();
      return sub ? sub.isEmptyInstance(val as Record<string, unknown>, depth + 1, visiting) : true;
    }
    case 'float32':
    case 'float64':
      return Object.is(val, 0);
    default:
      return val === 0 || val === 0n;
  }
}

function encodeFieldValue(
  enc: Encoder,
  f: CompiledField,
  rawVal: unknown,
  deterministic: boolean,
  writeUnknown = false,
  selfDescribing = false,
  msgDepth = 0,
  coveredHops = 0,
  visiting?: Set<object>,
): void {
  const fnum = f.fieldNum;
  if (
    (f.effectiveType.endsWith('[]') || f.effectiveType === 'map') &&
    msgDepth + 1 > MaxNestingDepth
  ) {
    throw new Error(
      `omnibuf: encoding nesting depth ${msgDepth + 1} exceeds MaxNestingDepth (${MaxNestingDepth})`,
    );
  }
  switch (f.effectiveType) {
    case 'uint32':
      enc.writeUint(fnum, Number(rawVal ?? 0) >>> 0);
      break;
    case 'uint64': {
      const v = rawVal ?? 0;
      if (typeof v === 'number' && v >= 0 && v <= 9007199254740991) {
        enc.writeUint(fnum, v);
      } else {
        enc.writeUint(fnum, BigInt.asUintN(64, toBigInt64Input(v as number | bigint | string)));
      }
      break;
    }
    case 'sint32':
    case 'int32':
    case 'enum':
      enc.writeInt(fnum, Number(rawVal ?? 0) | 0);
      break;
    case 'sint64':
    case 'int64':
      enc.writeInt(fnum, (rawVal ?? 0) as number | bigint);
      break;
    case 'bool':
      enc.writeBool(fnum, Boolean(rawVal));
      break;
    case 'string':
      enc.writeString(fnum, String(rawVal ?? ''));
      break;
    case 'bytes':
      enc.writeBytes(
        fnum,
        rawVal instanceof Uint8Array
          ? rawVal
          : typeof rawVal === 'string'
            ? base64ToUint8Array(rawVal)
            : new Uint8Array(0),
      );
      break;
    case 'float32':
      enc.writeFloat32(fnum, Number(rawVal ?? 0));
      break;
    case 'fixed32':
      enc.writeFixed32(fnum, Number(rawVal ?? 0) >>> 0);
      break;
    case 'sfixed32':
      enc.writeSfixed32(fnum, Number(rawVal ?? 0) | 0);
      break;
    case 'float64':
      enc.writeFloat64(fnum, Number(rawVal ?? 0));
      break;
    case 'fixed64':
      enc.writeFixed64(fnum, (rawVal ?? 0) as number | bigint);
      break;
    case 'sfixed64':
      enc.writeSfixed64(fnum, (rawVal ?? 0) as number | bigint);
      break;
    case 'string[]':
      enc.writeStringArr(fnum, Array.isArray(rawVal) ? (rawVal as string[]) : []);
      break;
    case 'bytes[]':
      enc.writeBytesArr(fnum, Array.isArray(rawVal) ? (rawVal as Uint8Array[]) : []);
      break;
    case 'bool[]':
      enc.writeBoolArr(fnum, Array.isArray(rawVal) ? (rawVal as boolean[]) : []);
      break;
    case 'uint32[]':
      enc.writeUint32Arr(fnum, (rawVal ?? []) as ArrayLike<number>);
      break;
    case 'uint64[]':
      enc.writeUintArr(fnum, (rawVal ?? []) as ArrayLike<number | bigint>);
      break;
    case 'sint32[]':
    case 'int32[]':
    case 'enum[]':
    case 'sint64[]':
    case 'int64[]':
      enc.writeSintArr(fnum, (rawVal ?? []) as ArrayLike<number | bigint>);
      break;
    case 'float32[]':
      enc.writeFloat32Arr(fnum, (rawVal ?? []) as ArrayLike<number>);
      break;
    case 'fixed32[]':
      enc.writeFixed32Arr(fnum, (rawVal ?? []) as ArrayLike<number>);
      break;
    case 'sfixed32[]':
      enc.writeSfixed32Arr(fnum, (rawVal ?? []) as ArrayLike<number>);
      break;
    case 'float64[]':
      enc.writeFloat64Arr(fnum, (rawVal ?? []) as ArrayLike<number>);
      break;
    case 'fixed64[]':
      enc.writeFixed64Arr(fnum, (rawVal ?? []) as ArrayLike<number | bigint>);
      break;
    case 'sfixed64[]':
      enc.writeSfixed64Arr(fnum, (rawVal ?? []) as ArrayLike<number | bigint>);
      break;
    case 'submsg[]': {
      const subSchema = f.resolveSubSchema?.();
      if (!subSchema) break;
      const items: unknown[] = Array.isArray(rawVal) ? rawVal : [];
      enc.beginSubMsgArr(fnum);
      for (let i = 0; i < items.length; i++) {
        enc.beginSubMsgElem();
        if (items[i] !== null && items[i] !== undefined) {
          subSchema.encodeBody(
            enc,
            items[i] as Record<string, unknown>,
            deterministic,
            writeUnknown,
            selfDescribing,
            msgDepth + 2,
            coveredHops - 1,
            visiting,
          );
        }
        enc.endSubMsgElem();
      }
      enc.endSubMsgArr();
      break;
    }
    case 'map': {
      encodeMapField(
        enc,
        f,
        rawVal,
        deterministic,
        writeUnknown,
        selfDescribing,
        msgDepth,
        coveredHops,
        visiting,
      );
      break;
    }
  }
}

function encodeMapScalarEntry(enc: Encoder, t: ScalarFieldType, val: unknown): void {
  switch (t) {
    case 'string':
      enc.writeRawStringPayload(String(val ?? ''));
      break;
    case 'bytes':
      enc.writeRawBytesPayload(
        val instanceof Uint8Array
          ? val
          : typeof val === 'string'
            ? base64ToUint8Array(val)
            : new Uint8Array(0),
      );
      break;
    case 'uint32':
      enc.writeRawVarint(Number(val ?? 0) >>> 0);
      break;
    case 'uint64': {
      const v =
        typeof val === 'number' && val >= 0 && val <= 9007199254740991
          ? val
          : BigInt.asUintN(64, toBigInt64Input((val ?? 0) as number | bigint | string));
      enc.writeRawVarint(v);
      break;
    }
    case 'sint32':
    case 'int32':
    case 'enum':
      enc.writeRawVarint(encodeZigZagNumber(Number(val ?? 0) | 0));
      break;
    case 'sint64':
    case 'int64': {
      enc.writeRawVarint(encodeZigZag((val ?? 0) as number | bigint));
      break;
    }
    case 'float32':
      enc.writeRawFloat32(Number(val ?? 0));
      break;
    case 'fixed32':
    case 'sfixed32':
      enc.writeRawFixed32(Number(val ?? 0) >>> 0);
      break;
    case 'float64':
      enc.writeRawFloat64(Number(val ?? 0));
      break;
    case 'fixed64':
    case 'sfixed64': {
      enc.writeRawFixed64((val ?? 0) as number | bigint);
      break;
    }
    case 'bool': {
      const b = val === true || val === 'true' || val === 1;
      enc.writeByte(b ? 1 : 0);
      break;
    }
  }
}

function compareMapKeys(keyType: ScalarFieldType, a: unknown, b: unknown): number {
  switch (keyType) {
    case 'string': {
      return compareUTF8Strings(String(a), String(b));
    }
    case 'bool': {
      const ba = a === true || a === 'true' || a === 1 ? 1 : 0;
      const bb = b === true || b === 'true' || b === 1 ? 1 : 0;
      return ba - bb;
    }
    case 'uint32':
    case 'fixed32': {
      const na = BigInt.asUintN(32, BigInt(a as string | number | bigint | boolean));
      const nb = BigInt.asUintN(32, BigInt(b as string | number | bigint | boolean));
      return na < nb ? -1 : na > nb ? 1 : 0;
    }
    case 'uint64':
    case 'fixed64': {
      const na = BigInt.asUintN(64, BigInt(a as string | number | bigint | boolean));
      const nb = BigInt.asUintN(64, BigInt(b as string | number | bigint | boolean));
      return na < nb ? -1 : na > nb ? 1 : 0;
    }
    default: {
      const na = BigInt(a as string | number | bigint | boolean);
      const nb = BigInt(b as string | number | bigint | boolean);
      return na < nb ? -1 : na > nb ? 1 : 0;
    }
  }
}

function encodeMapField(
  enc: Encoder,
  f: CompiledField,
  rawVal: unknown,
  deterministic: boolean,
  writeUnknown = false,
  selfDescribing = false,
  msgDepth = 0,
  coveredHops = 0,
  visiting?: Set<object>,
): void {
  const keyWT = f.mapKeyWT ?? WireString;
  const valWT = f.mapValWT ?? WireUint;
  const keyType = f.mapKeyType ?? 'string';
  const valType = f.mapValType ?? 'uint64';
  const subSchema = f.resolveSubSchema?.();

  const entries: [unknown, unknown][] =
    rawVal instanceof Map
      ? Array.from(rawVal.entries())
      : rawVal && typeof rawVal === 'object'
        ? Object.entries(rawVal as Record<string, unknown>)
        : [];

  enc.writeTag(f.fieldNum, WireMap);
  enc.beginContainer();
  enc.writeByte(keyWT);
  enc.writeByte(valWT);
  enc.writeRawVarint(entries.length);

  if (deterministic && entries.length > 1) {
    entries.sort((a, b) => compareMapKeys(keyType, a[0], b[0]));
  }

  for (let i = 0; i < entries.length; i++) {
    const [k, v] = entries[i]!;
    encodeMapScalarEntry(enc, keyType, k);
    if (valType === 'submsg') {
      enc.beginContainer();
      if (v && subSchema) {
        subSchema.encodeBody(
          enc,
          v as Record<string, unknown>,
          deterministic,
          writeUnknown,
          selfDescribing,
          msgDepth + 2,
          coveredHops - 1,
          visiting,
        );
      }
      enc.endContainer();
    } else {
      encodeMapScalarEntry(enc, valType, v);
    }
  }
  enc.endContainer();
}

function decodeCompiledFieldValue(
  data: Uint8Array,
  pos: number,
  wt: number,
  f: CompiledField,
  out: Record<string, unknown>,
  alreadySeen: boolean,
  depth: number,
  maxDepth: number,
  options: BinaryReadOptions | undefined,
  endLimit: number,
  budget: DecodeBudget,
): number {
  const key = f.propKey;
  const n = endLimit;
  if ((wt === WireArray || wt === WireMap) && depth + 1 > maxDepth) {
    throw new Error(`omnibuf: nesting depth ${depth + 1} exceeds MaxNestingDepth (${maxDepth})`);
  }

  switch (f.effectiveType) {
    case 'uint32': {
      if (pos < n && (data[pos]! & 7) !== 0) {
        const [v, vn] = decodeVarint(data, pos, n);
        if (vn === 0) throw new Error(`omnibuf: truncated uint32 at ${pos}`);
        out[key] = v >>> 0;
        return pos + vn;
      }
      const [v, vn] = decodeVarintBigInt(data, pos, n);
      if (vn === 0) throw new Error(`omnibuf: truncated uint32 at ${pos}`);
      out[key] = Number(v & 0xffffffffn) >>> 0;
      return pos + vn;
    }
    case 'uint64': {
      const [v, vn] = f.useBigInt
        ? decodeVarintBigInt(data, pos, n)
        : decodeVarintAuto(data, pos, n);
      if (vn === 0) throw new Error(`omnibuf: truncated uint64 at ${pos}`);
      out[key] = v;
      return pos + vn;
    }
    case 'sint32':
    case 'int32':
    case 'enum': {
      if (pos < n && (data[pos]! & 7) !== 0) {
        const [v, vn] = decodeVarint(data, pos, n);
        if (vn === 0) throw new Error(`omnibuf: truncated int32 at ${pos}`);
        out[key] = decodeZigZag32(v);
        return pos + vn;
      }
      const [v, vn] = decodeVarintBigInt(data, pos, n);
      if (vn === 0) throw new Error(`omnibuf: truncated int32 at ${pos}`);
      out[key] = decodeZigZag32(v);
      return pos + vn;
    }
    case 'sint64':
    case 'int64': {
      const [v, vn] = decodeVarintBigInt(data, pos, n);
      if (vn === 0) throw new Error(`omnibuf: truncated int64 at ${pos}`);
      out[key] = f.useBigInt ? decodeZigZagBigInt(v) : decodeZigZagAuto(v);
      return pos + vn;
    }
    case 'bool': {
      out[key] = wt === WireBoolTrue;
      return pos;
    }
    case 'string': {
      if (pos < n && (data[pos]! & 1) !== 0) {
        const sLen = data[pos]! >>> 1;
        const sStart = pos + 1;
        const sEnd = sStart + sLen;
        if (sEnd <= n) {
          budget.consumeBytes(sLen);
          out[key] = decodeUTF8(data, sStart, sEnd);
          return sEnd;
        }
      }
      const [s, nextPos] = readLenSlice(data, pos, 0, n);
      budget.consumeBytes(s.length);
      out[key] = decodeUTF8(s);
      return nextPos;
    }
    case 'bytes': {
      const [b, nextPos] = readLenSlice(data, pos, 0, n);
      budget.consumeBytes(b.length);
      out[key] = options?.zeroCopy ? b : b.slice();
      return nextPos;
    }
    case 'float32': {
      if (n - pos < 4) throw new Error(`omnibuf: truncated float32 at ${pos}`);
      const bits =
        (data[pos]! | (data[pos + 1]! << 8) | (data[pos + 2]! << 16) | (data[pos + 3]! << 24)) >>>
        0;
      out[key] = float32FromBits(bits);
      return pos + 4;
    }
    case 'fixed32': {
      if (n - pos < 4) throw new Error(`omnibuf: truncated fixed32 at ${pos}`);
      const bits =
        (data[pos]! | (data[pos + 1]! << 8) | (data[pos + 2]! << 16) | (data[pos + 3]! << 24)) >>>
        0;
      out[key] = bits;
      return pos + 4;
    }
    case 'sfixed32': {
      if (n - pos < 4) throw new Error(`omnibuf: truncated sfixed32 at ${pos}`);
      const bits =
        data[pos]! | (data[pos + 1]! << 8) | (data[pos + 2]! << 16) | (data[pos + 3]! << 24);
      out[key] = bits | 0;
      return pos + 4;
    }
    case 'float64': {
      if (n - pos < 8) throw new Error(`omnibuf: truncated float64 at ${pos}`);
      out[key] = readFloat64At(data, pos);
      return pos + 8;
    }
    case 'fixed64': {
      if (n - pos < 8) throw new Error(`omnibuf: truncated fixed64 at ${pos}`);
      let u64 = 0n;
      for (let b = 7; b >= 0; b--) {
        u64 = (u64 << 8n) | BigInt(data[pos + b]!);
      }
      out[key] = !f.useBigInt && u64 <= 9007199254740991n ? Number(u64) : u64;
      return pos + 8;
    }
    case 'sfixed64': {
      if (n - pos < 8) throw new Error(`omnibuf: truncated sfixed64 at ${pos}`);
      let u64 = 0n;
      for (let b = 7; b >= 0; b--) {
        u64 = (u64 << 8n) | BigInt(data[pos + b]!);
      }
      const s64 = BigInt.asIntN(64, u64);
      out[key] =
        !f.useBigInt && s64 >= -9007199254740991n && s64 <= 9007199254740991n ? Number(s64) : s64;
      return pos + 8;
    }
    case 'string[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const prev: string[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      const [arr, ok] = appendStringArrBody(prev, body, budget);
      if (!ok) throw new Error(`omnibuf: invalid string array at ${pos}`);
      out[key] = arr;
      return nextPos;
    }
    case 'bytes[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const prev: Uint8Array[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      const [arr, ok] = appendBytesArrBody(prev, body, Boolean(options?.zeroCopy), budget);
      if (!ok) throw new Error(`omnibuf: invalid bytes array at ${pos}`);
      out[key] = arr;
      return nextPos;
    }
    case 'bool[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const prev: boolean[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      const [arr, ok] = appendBoolArrBody(prev, body, budget);
      if (!ok) throw new Error(`omnibuf: invalid bool array at ${pos}`);
      out[key] = arr;
      return nextPos;
    }
    case 'uint32[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const prev: number[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      const [arr, ok] = appendUint32ArrBody(prev, body, budget);
      if (!ok) throw new Error(`omnibuf: invalid uint32 array at ${pos}`);
      out[key] = arr;
      return nextPos;
    }
    case 'enum[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const prev: number[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      const [arr, ok] = appendEnumArrBody(prev, body, budget);
      if (!ok) throw new Error(`omnibuf: invalid enum array at ${pos}`);
      out[key] = arr;
      return nextPos;
    }
    case 'uint64[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const prev: (number | bigint)[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      const startLen = prev.length;
      const [arr, ok] = appendUintArrAutoBody(prev, body, budget);
      if (!ok) throw new Error(`omnibuf: invalid uint64 array at ${pos}`);
      if (f.useBigInt) {
        for (let i = startLen; i < arr.length; i++) {
          arr[i] = BigInt(arr[i]!);
        }
      }
      out[key] = arr;
      return nextPos;
    }
    case 'sint32[]':
    case 'int32[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const prev: number[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      const [arr, ok] = appendEnumArrBody(prev, body, budget);
      if (!ok) throw new Error(`omnibuf: invalid sint32 array at ${pos}`);
      out[key] = arr;
      return nextPos;
    }
    case 'sint64[]':
    case 'int64[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const prev: (number | bigint)[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      const startLen = prev.length;
      const [arr, ok] = appendSintArrAutoBody(prev, body, budget);
      if (!ok) throw new Error(`omnibuf: invalid sint array at ${pos}`);
      if (f.useBigInt) {
        for (let i = startLen; i < arr.length; i++) {
          arr[i] = BigInt(arr[i]!);
        }
      }
      out[key] = arr;
      return nextPos;
    }
    case 'float32[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const prev: number[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      const [arr, ok] = appendFloat32ArrBody(prev, body, budget);
      if (!ok) throw new Error(`omnibuf: invalid float32 array at ${pos}`);
      out[key] = arr;
      return nextPos;
    }
    case 'fixed32[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const [elemType, c, startP, ok] = parseArrayHeader(body);
      if (!ok || elemType !== WireFixed32 || body.length - startP !== c * 4) {
        throw new Error(`omnibuf: invalid fixed32 array at ${pos}`);
      }
      budget.consume(c, 8);
      const prev: number[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      for (let i = 0; i < c; i++) {
        const off = startP + i * 4;
        prev.push(
          (body[off]! | (body[off + 1]! << 8) | (body[off + 2]! << 16) | (body[off + 3]! << 24)) >>>
            0,
        );
      }
      out[key] = prev;
      return nextPos;
    }
    case 'sfixed32[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const [elemType, c, startP, ok] = parseArrayHeader(body);
      if (!ok || elemType !== WireSfixed32 || body.length - startP !== c * 4) {
        throw new Error(`omnibuf: invalid sfixed32 array at ${pos}`);
      }
      budget.consume(c, 8);
      const prev: number[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      for (let i = 0; i < c; i++) {
        const off = startP + i * 4;
        prev.push(
          body[off]! | (body[off + 1]! << 8) | (body[off + 2]! << 16) | (body[off + 3]! << 24) | 0,
        );
      }
      out[key] = prev;
      return nextPos;
    }
    case 'float64[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const prev: number[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      const [arr, ok] = appendFloat64ArrBody(prev, body, budget);
      if (!ok) throw new Error(`omnibuf: invalid float64 array at ${pos}`);
      out[key] = arr;
      return nextPos;
    }
    case 'fixed64[]':
    case 'sfixed64[]': {
      const [body, nextPos] = readLenSlice(data, pos, 2, n);
      const isSigned = f.effectiveType === 'sfixed64[]';
      const expElemType = isSigned ? WireSfixed64 : WireFixed64;
      const [elemType, c, startP, ok] = parseArrayHeader(body);
      if (!ok || elemType !== expElemType || body.length - startP !== c * 8) {
        throw new Error(`omnibuf: invalid fixed64 array at ${pos}`);
      }
      budget.consume(c, 8);
      const prev: (number | bigint)[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      for (let i = 0; i < c; i++) {
        const off = startP + i * 8;
        let u64 = 0n;
        for (let b = 7; b >= 0; b--) {
          u64 = (u64 << 8n) | BigInt(body[off + b]!);
        }
        if (isSigned) {
          const s64 = BigInt.asIntN(64, u64);
          prev.push(
            !f.useBigInt && s64 >= -9007199254740991n && s64 <= 9007199254740991n
              ? Number(s64)
              : s64,
          );
        } else {
          prev.push(!f.useBigInt && u64 <= 9007199254740991n ? Number(u64) : u64);
        }
      }
      out[key] = prev;
      return nextPos;
    }
    case 'submsg': {
      const subSchema = f.resolveSubSchema?.();
      if (!subSchema) {
        throw new Error(`omnibuf: missing subSchema on ${key}`);
      }
      const existing = out[key];
      const hasExisting =
        existing !== undefined && existing !== null && typeof existing === 'object';
      const targetSub = hasExisting ? existing : subSchema.create();
      const shouldMerge = f.oneof ? alreadySeen && hasExisting : alreadySeen;
      const subOpts = shouldMerge
        ? { ...options, merge: true }
        : options?.merge
          ? { ...options, merge: false }
          : options;
      if (pos < n) {
        const lb = data[pos]!;
        if ((lb & 1) !== 0) {
          const subLen = lb >>> 1;
          const sStart = pos + 1;
          const sEnd = sStart + subLen;
          if (sEnd <= n) {
            out[key] = subSchema.decode(data, targetSub, depth + 1, subOpts, sStart, sEnd, budget);
            return sEnd;
          }
        } else if ((lb & 2) !== 0 && pos + 2 <= n) {
          const subLen = (lb | (data[pos + 1]! << 8)) >>> 2;
          const sStart = pos + 2;
          const sEnd = sStart + subLen;
          if (sEnd <= n) {
            out[key] = subSchema.decode(data, targetSub, depth + 1, subOpts, sStart, sEnd, budget);
            return sEnd;
          }
        }
      }
      const [subBytes, nextPos] = readLenSlice(data, pos, 0, n);
      out[key] = subSchema.decode(
        subBytes,
        targetSub,
        depth + 1,
        subOpts,
        0,
        subBytes.length,
        budget,
      );
      return nextPos;
    }
    case 'submsg[]': {
      const subSchema = f.resolveSubSchema?.();
      if (!subSchema) {
        throw new Error(`omnibuf: missing subSchema on ${key}`);
      }
      if (pos < n) {
        let arrLen = -1;
        let arrStart = pos;
        const lb = data[pos]!;
        if ((lb & 1) !== 0) {
          arrLen = lb >>> 1;
          arrStart = pos + 1;
        } else if ((lb & 2) !== 0 && pos + 2 <= n) {
          arrLen = (lb | (data[pos + 1]! << 8)) >>> 2;
          arrStart = pos + 2;
        }
        const arrEnd = arrStart + arrLen;
        if (
          arrLen >= 2 &&
          arrEnd <= n &&
          data[arrStart]! === WireSubMsg &&
          (data[arrStart + 1]! & 1) !== 0
        ) {
          const elemCount = data[arrStart + 1]! >>> 1;
          let p = arrStart + 2;
          if (elemCount <= arrEnd - p && (elemCount > 0 || p === arrEnd)) {
            budget.consume(elemCount, 8);
            const elems: unknown[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
            const origLen = elems.length;
            for (let i = 0; i < elemCount; i++) {
              if (p >= arrEnd) {
                elems.length = origLen;
                throw new Error(`omnibuf: corrupt submsg array at ${pos}`);
              }
              let elNum: number;
              const eb0 = data[p]!;
              if ((eb0 & 1) !== 0) {
                elNum = eb0 >>> 1;
                p += 1;
              } else if ((eb0 & 2) !== 0) {
                if (p + 2 > arrEnd) {
                  elems.length = origLen;
                  throw new Error(`omnibuf: corrupt submsg array at ${pos}`);
                }
                elNum = (eb0 | (data[p + 1]! << 8)) >>> 2;
                p += 2;
              } else {
                const [el, en] = decodeVarintBigInt(data, p, arrEnd);
                if (en === 0 || el > BigInt(arrEnd - (p + en))) {
                  elems.length = origLen;
                  throw new Error(`omnibuf: corrupt submsg array at ${pos}`);
                }
                p += en;
                elNum = Number(el);
              }
              if (p + elNum > arrEnd) {
                elems.length = origLen;
                throw new Error(`omnibuf: corrupt submsg array at ${pos}`);
              }
              elems.push(
                subSchema.decode(
                  data,
                  subSchema.create(),
                  depth + 2,
                  options,
                  p,
                  p + elNum,
                  budget,
                ),
              );
              p += elNum;
            }
            if (p !== arrEnd) {
              elems.length = origLen;
              throw new Error(`omnibuf: corrupt submsg array at ${pos}`);
            }
            out[key] = elems;
            return arrEnd;
          }
        }
      }
      const [arrPayload, nextPos] = readLenSlice(data, pos, 2, n);
      const [elemCount, ok] = countSubMsgArrElems(arrPayload);
      if (!ok) {
        throw new Error(`omnibuf: corrupt submsg array at ${pos}`);
      }
      budget.consume(elemCount, 8);
      const elems: unknown[] = alreadySeen && Array.isArray(out[key]) ? out[key] : [];
      let [, , p] = parseArrayHeader(arrPayload);
      for (let i = 0; i < elemCount; i++) {
        const [el, en] = decodeVarintBigInt(arrPayload, p);
        p += en;
        const elNum = Number(el);
        const elemObj = subSchema.decode(
          arrPayload,
          subSchema.create(),
          depth + 2,
          options,
          p,
          p + elNum,
          budget,
        );
        elems.push(elemObj);
        p += elNum;
      }
      out[key] = elems;
      return nextPos;
    }
    case 'map': {
      const [body, nextPos] = readLenSlice(data, pos, 3, n);
      decodeMapFieldBody(f, out, body, alreadySeen, depth + 1, options, budget);
      return nextPos;
    }
  }
}

function decodeMapScalarEntry(
  body: Uint8Array,
  p: number,
  wt: number,
  subSchema: MessageSchema<object> | undefined,
  depth: number,
  options: BinaryReadOptions | undefined,
  budget: DecodeBudget,
): [val: unknown, nextPos: number] {
  switch (wt) {
    case WireString: {
      if (p < body.length && (body[p]! & 1) !== 0) {
        const sLen = body[p]! >>> 1;
        const sStart = p + 1;
        const sEnd = sStart + sLen;
        if (sEnd <= body.length) {
          budget.consumeBytes(sLen);
          return [decodeUTF8(body, sStart, sEnd), sEnd];
        }
      }
      const [sBytes, nextP] = readLenSlice(body, p, 0);
      budget.consumeBytes(sBytes.length);
      return [decodeUTF8(sBytes), nextP];
    }
    case WireBytes: {
      const [bBytes, nextP] = readLenSlice(body, p, 0);
      budget.consumeBytes(bBytes.length);
      return [options?.zeroCopy ? bBytes : bBytes.slice(), nextP];
    }
    case WireUint: {
      const [v, vn] = decodeVarintAuto(body, p);
      if (vn === 0) throw new Error(`omnibuf: truncated WireMap uint at ${p}`);
      return [v, p + vn];
    }
    case WireSint: {
      const [v, vn] = decodeVarintBigInt(body, p);
      if (vn === 0) throw new Error(`omnibuf: truncated WireMap sint at ${p}`);
      return [decodeZigZagAuto(v), p + vn];
    }
    case WireFixed32:
    case WireSfixed32:
    case WireFloat32: {
      if (body.length - p < 4) {
        throw new Error(`omnibuf: truncated WireMap 32-bit entry at ${p}`);
      }
      const bits =
        (body[p]! | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 0;
      return [bits, p + 4];
    }
    case WireFixed64:
    case WireSfixed64:
    case WireFloat64: {
      if (body.length - p < 8) {
        throw new Error(`omnibuf: truncated WireMap 64-bit entry at ${p}`);
      }
      let u64 = 0n;
      for (let b = 7; b >= 0; b--) {
        u64 = (u64 << 8n) | BigInt(body[p + b]!);
      }
      if (wt === WireFloat64) {
        return [u64, p + 8];
      }
      return [u64 <= 9007199254740991n ? Number(u64) : u64, p + 8];
    }
    case WireBoolFalse: {
      if (body.length - p < 1) {
        throw new Error(`omnibuf: truncated WireMap bool at ${p}`);
      }
      const b = body[p]!;
      if (b !== 0 && b !== 1) {
        throw new Error(`omnibuf: invalid WireMap bool ${b} at ${p}`);
      }
      return [b === 1, p + 1];
    }
    case WireSubMsg: {
      const [subBytes, nextP] = readLenSlice(body, p, 0);
      if (!subSchema) {
        throw new Error(`omnibuf: missing subSchema for WireMap submsg value`);
      }
      const subObj = subSchema.decode(
        subBytes,
        subSchema.create(),
        depth + 1,
        options,
        0,
        subBytes.length,
        budget,
      );
      return [subObj, nextP];
    }
    default:
      throw new Error(`omnibuf: invalid WireMap entry wire type ${wt}`);
  }
}

function convertMapScalarValue(
  v: unknown,
  type: ScalarFieldType | 'submsg' | undefined,
  useBigInt: boolean,
): unknown {
  switch (type) {
    case 'bool':
      return Boolean(v);
    case 'float32':
      return float32FromBits(Number(v));
    case 'float64':
      return float64FromBits(BigInt(v as string | number | bigint | boolean));
    case 'uint32':
      return typeof v === 'number'
        ? v >>> 0
        : Number(BigInt(v as string | number | bigint | boolean) & 0xffffffffn) >>> 0;
    case 'sfixed32':
    case 'int32':
    case 'sint32':
    case 'enum':
      return typeof v === 'number'
        ? v | 0
        : Number(BigInt(v as string | number | bigint | boolean) & 0xffffffffn) | 0;
    case 'sfixed64': {
      const signed = BigInt.asIntN(64, BigInt(v as string | number | bigint | boolean));
      return useBigInt || signed < -9007199254740991n || signed > 9007199254740991n
        ? signed
        : Number(signed);
    }
    default:
      return v;
  }
}

function decodeMapFieldBody(
  f: CompiledField,
  out: Record<string, unknown>,
  body: Uint8Array,
  alreadySeen: boolean,
  depth: number,
  options: BinaryReadOptions | undefined,
  budget: DecodeBudget,
): void {
  const expKeyWT = f.mapKeyWT ?? WireString;
  const expValWT = f.mapValWT ?? WireUint;
  if (body.length < 3 || body[0] !== expKeyWT || body[1] !== expValWT) {
    throw new Error(
      `omnibuf: WireMap header mismatch (got ${body[0]}/${body[1]}, want ${expKeyWT}/${expValWT})`,
    );
  }
  const [count, cn] = decodeVarintBigInt(body, 2);
  if (cn === 0 || count > BigInt(Math.floor((body.length - (2 + cn)) / 2))) {
    throw new Error(`omnibuf: invalid WireMap count ${count}`);
  }
  const subSchema = f.resolveSubSchema?.();
  const existing = out[f.propKey];
  const isMapInstance = existing instanceof Map;
  let targetMap: Map<unknown, unknown> | Record<string, unknown>;
  if (isMapInstance) {
    if (!alreadySeen) existing.clear();
    targetMap = existing;
  } else {
    targetMap =
      alreadySeen && existing && typeof existing === 'object'
        ? (existing as Record<string, unknown>)
        : {};
    out[f.propKey] = targetMap;
  }

  const isKey64 =
    f.useBigInt &&
    (f.mapKeyType === 'uint64' ||
      f.mapKeyType === 'sint64' ||
      f.mapKeyType === 'int64' ||
      f.mapKeyType === 'fixed64' ||
      f.mapKeyType === 'sfixed64');
  const isVal64 =
    f.useBigInt &&
    (f.mapValType === 'uint64' ||
      f.mapValType === 'sint64' ||
      f.mapValType === 'int64' ||
      f.mapValType === 'fixed64' ||
      f.mapValType === 'sfixed64');

  let p = 2 + cn;
  const c = Number(count);
  budget.consume(c, 16);
  for (let i = 0; i < c; i++) {
    const [kv, nextP] = decodeMapScalarEntry(body, p, expKeyWT, undefined, depth, options, budget);
    const [rawVv, nextP2] = decodeMapScalarEntry(
      body,
      nextP,
      expValWT,
      subSchema,
      depth,
      options,
      budget,
    );
    const vv = convertMapScalarValue(
      isVal64 ? BigInt(rawVv as string | number | bigint | boolean) : rawVv,
      f.mapValType,
      f.useBigInt,
    );
    const key = convertMapScalarValue(
      isKey64 ? BigInt(kv as string | number | bigint | boolean) : kv,
      f.mapKeyType,
      f.useBigInt,
    );
    p = nextP2;
    if (targetMap instanceof Map) {
      targetMap.set(key, vv);
    } else {
      const kStr = String(key);
      if (kStr === '__proto__') {
        Object.defineProperty(targetMap, kStr, {
          value: vv,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      } else {
        targetMap[kStr] = vv;
      }
    }
  }
  if (p !== body.length) {
    throw new Error(`omnibuf: WireMap trailing bytes (${p} !== ${body.length})`);
  }
}

/**
 * Defines a declarative `MessageSchema<T>` for plain TypeScript objects or classes.
 */
export function defineMessage<
  T extends object = Record<string, unknown>,
  TypeName extends string = string,
>(
  typeName: TypeName,
  fields: Record<string, FieldSpec>,
  factory?: () => T,
  generatedHooks?: GeneratedCodecHooks<T>,
): MessageSchema<T, TypeName> {
  return new MessageSchema<T, TypeName>(typeName, fields, factory, generatedHooks);
}

// ============================================================================
// TypeScript Class & Field Decorators (Stage 3 Standard + Legacy Experimental)
// ============================================================================

const SCHEMA_SYMBOL = Symbol.for('omnibuf.schema');
const PENDING_FIELDS_SYMBOL = Symbol.for('omnibuf.pendingFields');

const symbolWithMetadata = Symbol as SymbolConstructor & { metadata?: symbol };
if (!symbolWithMetadata.metadata) {
  symbolWithMetadata.metadata = Symbol.for('Symbol.metadata');
}

const classPendingFields = new WeakMap<object, Record<string, FieldSpec>>();
const classSchemaRegistry = new WeakMap<object, MessageSchema<object>>();

export type DecoratorFieldOptions = Partial<Omit<FieldSpec, 'fieldNum'>>;

interface DecoratedConstructor<T extends object = object> {
  new (...args: never[]): T;
  [SCHEMA_SYMBOL]?: MessageSchema<T>;
  __omnibufTypeName?: string;
  [key: symbol]: unknown;
}

/**
 * Field decorator for declaring OmniBuf field metadata on a TypeScript class property.
 * Supports both Stage 3 standard decorators (`(target, context: ClassFieldDecoratorContext)`)
 * and legacy experimental decorators (`(target, propertyKey)`).
 */
export function omnibufField(
  fieldNum: number,
  options: DecoratorFieldOptions = {},
): (target: unknown, contextOrPropKey: ClassFieldDecoratorContext | string | symbol) => void {
  const spec: FieldSpec = {
    ...options,
    fieldNum,
    type: options.type ?? 'string',
  };

  return function (
    target: unknown,
    contextOrPropKey: ClassFieldDecoratorContext | string | symbol,
  ): void {
    // Stage 3 standard decorator: contextOrPropKey is ClassFieldDecoratorContext
    if (
      contextOrPropKey &&
      typeof contextOrPropKey === 'object' &&
      'kind' in contextOrPropKey &&
      'name' in contextOrPropKey
    ) {
      const propKey = String(contextOrPropKey.name);
      if (contextOrPropKey.metadata) {
        const metaObj = contextOrPropKey.metadata as Record<symbol, Record<string, FieldSpec>>;
        if (!Object.hasOwn(metaObj, PENDING_FIELDS_SYMBOL)) {
          const inherited = metaObj[PENDING_FIELDS_SYMBOL];
          const own = Object.create(null) as Record<string, FieldSpec>;
          if (inherited) {
            Object.assign(own, inherited);
          }
          metaObj[PENDING_FIELDS_SYMBOL] = own;
        }
        metaObj[PENDING_FIELDS_SYMBOL]![propKey] = spec;
      }
      // Also attach an initializer so instances without Symbol.metadata still register on constructor
      if (typeof contextOrPropKey.addInitializer === 'function') {
        contextOrPropKey.addInitializer(function (this: unknown) {
          const ctor = (this as { constructor?: object } | null | undefined)?.constructor;
          if (ctor) {
            let map = classPendingFields.get(ctor);
            if (!map) {
              map = Object.create(null) as Record<string, FieldSpec>;
              classPendingFields.set(ctor, map);
            }
            map[propKey] = spec;
          }
        });
      }
      return;
    }

    // Legacy experimental decorator: target is prototype, contextOrPropKey is string | symbol
    const ctor =
      typeof target === 'function'
        ? target
        : (target as { constructor?: object } | null | undefined)?.constructor;
    const propKey = String(contextOrPropKey);
    if (ctor) {
      let map = classPendingFields.get(ctor);
      if (!map) {
        map = Object.create(null) as Record<string, FieldSpec>;
        classPendingFields.set(ctor, map);
      }
      map[propKey] = spec;
    }
  };
}

/**
 * Class decorator that compiles and registers an OmniBuf `MessageSchema` for the class.
 */
export function omnibufMessage(
  typeName?: string,
): <T extends abstract new (...args: never[]) => object>(
  target: T,
  context?: ClassDecoratorContext,
) => T {
  return function <T extends abstract new (...args: never[]) => object>(
    target: T,
    context?: ClassDecoratorContext,
  ): T {
    const name =
      typeName ||
      (context && typeof context === 'object' && context.name
        ? String(context.name)
        : target.name || 'Message');

    const symMeta = symbolWithMetadata.metadata;
    const targetRec = target as unknown as Record<
      symbol,
      Record<symbol, Record<string, FieldSpec>>
    > & {
      __omnibufTypeName?: string;
    };
    const contextMeta = context?.metadata as Record<symbol, Record<string, FieldSpec>> | undefined;
    const metadataFields =
      contextMeta?.[PENDING_FIELDS_SYMBOL] ??
      (symMeta ? targetRec[symMeta]?.[PENDING_FIELDS_SYMBOL] : undefined);

    if (metadataFields) {
      let map = classPendingFields.get(target);
      if (!map) {
        map = Object.create(null) as Record<string, FieldSpec>;
        classPendingFields.set(target, map);
      }
      Object.assign(map, metadataFields);
    }

    targetRec.__omnibufTypeName = name;
    return target;
  };
}

/**
 * Explicitly binds a `MessageSchema<T>` to a class constructor.
 */
export function registerClassSchema<T extends object>(
  ctor: new (...args: never[]) => T,
  schema: MessageSchema<T>,
): void {
  classSchemaRegistry.set(ctor, schema as MessageSchema<object>);
  (ctor as unknown as DecoratedConstructor<T>)[SCHEMA_SYMBOL] = schema;
}

/**
 * Retrieves or compiles the `MessageSchema<T>` for a decorated class constructor or instance.
 */
export function getClassSchema<T extends object>(
  ctorOrInstance: (new (...args: never[]) => T) | T,
): MessageSchema<T> | null {
  const ctor = (
    typeof ctorOrInstance === 'function' ? ctorOrInstance : ctorOrInstance?.constructor
  ) as DecoratedConstructor<T> | undefined;
  if (!ctor || (ctor as unknown) === Object) return null;

  const existing =
    (classSchemaRegistry.get(ctor) as MessageSchema<T> | undefined) ??
    (Object.hasOwn(ctor, SCHEMA_SYMBOL) ? ctor[SCHEMA_SYMBOL] : undefined);
  if (existing) return existing;

  // Trigger a dummy instantiation if Stage 3 addInitializer hasn't run yet
  if (!classPendingFields.has(ctor)) {
    try {
      new ctor();
    } catch {
      // ignore if constructor requires args
    }
  }

  const symMeta = symbolWithMetadata.metadata;
  const metaBag = symMeta
    ? (ctor[symMeta] as Record<symbol, Record<string, FieldSpec>> | undefined)
    : undefined;
  const pending = classPendingFields.get(ctor) ?? metaBag?.[PENDING_FIELDS_SYMBOL];
  if (!pending || Object.keys(pending).length === 0) {
    return null;
  }

  const name =
    (Object.hasOwn(ctor, '__omnibufTypeName') ? ctor.__omnibufTypeName : '') ||
    ctor.name ||
    'Message';
  const schema = new MessageSchema<T>(name, pending, () => new ctor());
  classSchemaRegistry.set(ctor, schema as MessageSchema<object>);
  ctor[SCHEMA_SYMBOL] = schema;
  return schema;
}
