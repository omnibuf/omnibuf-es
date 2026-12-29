import {
  buildEnumMetaMap,
  isDescriptorOptionExtension,
  isSupportedEdition,
  isZeroDecodedDefaultValue,
  parseProtoDefaultValue,
  resolveEditionFiles,
  resolveEnumMeta,
  resolveNonZeroFieldDefault,
} from './editions.js';
import { base64ToUint8Array, readField0SchemaMeta, uint8ArrayToBase64 } from './blind.js';
import { MaxNestingDepth, decodeUTF8 } from './wire.js';
import {
  defineMessage,
  protoCamelCase,
  safeObjectProperty,
  type ArrayFieldType,
  type BinaryReadOptions,
  type BinaryWriteOptions,
  type FieldSpec,
  type MarshalOptions,
  type MessageSchema,
  type ScalarFieldType,
} from './schema.js';

/**
 * Minimal structural typing for `@bufbuild/protobuf` v1 & v2 `DescFile`, `DescEnum`,
 * `DescExtension`, `DescMessage`, and `DescField`.
 */
export interface ProtobufDescEnum {
  readonly name?: string;
  readonly typeName?: string;
  readonly open?: boolean;
  readonly values?: readonly { readonly name?: string; readonly number?: number }[];
  readonly proto?: {
    readonly name?: string;
    readonly options?: { readonly features?: EditionFeatures };
  };
}

export interface ProtobufDescExtension {
  readonly name?: string;
  readonly typeName?: string;
  readonly extendee?: { readonly typeName?: string };
  readonly proto?: { readonly name?: string; readonly extendee?: string };
}

export interface ProtobufDescFile {
  readonly name?: string;
  readonly edition?: number | string;
  readonly enums?: readonly ProtobufDescEnum[];
  readonly extensions?: readonly ProtobufDescExtension[];
  readonly proto?: {
    readonly name?: string;
    readonly syntax?: string;
    readonly edition?: number | string;
    readonly extension?: readonly FieldDescriptorProtoJSON[];
    readonly options?: { readonly features?: EditionFeatures };
  };
}

export interface ProtobufDescField {
  readonly number: number;
  readonly name: string;
  readonly localName?: string;
  readonly jsonName?: string;
  readonly protoName?: string;
  readonly fieldKind: 'scalar' | 'enum' | 'message' | 'list' | 'map';
  readonly scalar?: number;
  readonly listKind?: 'scalar' | 'enum' | 'message';
  readonly message?: ProtobufDescMessage;
  readonly enum?: ProtobufDescEnum;
  readonly mapKey?: number;
  readonly mapKind?: 'scalar' | 'enum' | 'message';
  readonly longAsString?: boolean;
  readonly presence?: number | string;
  readonly opt?: boolean;
  readonly utf8Validation?: boolean;
  readonly delimitedEncoding?: boolean;
  readonly getDefaultValue?: () => unknown;
  readonly proto?: {
    readonly label?: number | string;
    readonly type?: number | string;
    readonly defaultValue?: string;
    readonly proto3Optional?: boolean;
    readonly options?: { readonly features?: EditionFeatures };
  };
  readonly oneof?: {
    readonly name: string;
    readonly localName?: string;
    readonly proto?: {
      readonly options?: { readonly features?: EditionFeatures };
    };
  };
  readonly mapValue?: {
    readonly kind: 'scalar' | 'enum' | 'message';
    readonly scalar?: number;
    readonly message?: ProtobufDescMessage;
    readonly enum?: ProtobufDescEnum;
  };
}

export interface ProtobufDescMessage {
  readonly typeName: string;
  readonly fields: readonly ProtobufDescField[];
  readonly file?: ProtobufDescFile;
  readonly nestedEnums?: readonly ProtobufDescEnum[];
  readonly nestedExtensions?: readonly ProtobufDescExtension[];
  readonly proto?: {
    readonly extension?: readonly FieldDescriptorProtoJSON[];
    readonly extensionRange?: readonly { readonly start?: number; readonly end?: number }[];
    readonly options?: { readonly features?: EditionFeatures };
  };
}

/**
 * JSON or binary-decoded `google.protobuf.FileDescriptorSet` structure.
 */
export interface FileDescriptorSetJSON {
  file?: FileDescriptorProtoJSON[];
}

export interface FileDescriptorProtoJSON {
  name?: string;
  package?: string;
  dependency?: string[];
  messageType?: DescriptorProtoJSON[];
  enumType?: EnumDescriptorProtoJSON[];
  extension?: FieldDescriptorProtoJSON[];
  syntax?: string;
  edition?: number | string;
  options?: { features?: EditionFeatures };
}

export interface EditionFeatures {
  fieldPresence?: number | string;
  enumType?: number | string;
  repeatedFieldEncoding?: number | string;
  utf8Validation?: number | string;
  messageEncoding?: number | string;
  jsonFormat?: number | string;
  enforceNamingStyle?: number | string;
  defaultSymbolVisibility?: number | string;
  enforceProtoLimits?: number | string;
}

export interface EnumDescriptorProtoJSON {
  options?: { features?: EditionFeatures };
  name?: string;
  value?: Array<{ name?: string; number?: number }>;
}

export interface OneofDescriptorProtoJSON {
  options?: { features?: EditionFeatures };
  name?: string;
}

export interface DescriptorProtoJSON {
  name?: string;
  field?: FieldDescriptorProtoJSON[];
  extension?: FieldDescriptorProtoJSON[];
  extensionRange?: Array<{ start?: number; end?: number }>;
  nestedType?: DescriptorProtoJSON[];
  enumType?: EnumDescriptorProtoJSON[];
  oneofDecl?: OneofDescriptorProtoJSON[];
  options?: {
    mapEntry?: boolean;
    features?: EditionFeatures;
  };
}

export interface FieldDescriptorProtoJSON {
  name?: string;
  extendee?: string;
  number?: number;
  label?: string | number;
  type?: string | number;
  typeName?: string;
  defaultValue?: string;
  jsonName?: string;
  oneofIndex?: number;
  proto3Optional?: boolean;
  options?: { features?: EditionFeatures };
}

/**
 * Protobuf ScalarType numbers (matching `google.protobuf.FieldDescriptorProto.Type` & `@bufbuild/protobuf` `ScalarType`).
 */
export const ProtoScalarType = {
  DOUBLE: 1,
  FLOAT: 2,
  INT64: 3,
  UINT64: 4,
  INT32: 5,
  FIXED64: 6,
  FIXED32: 7,
  BOOL: 8,
  STRING: 9,
  GROUP: 10,
  MESSAGE: 11,
  BYTES: 12,
  UINT32: 13,
  ENUM: 14,
  SFIXED32: 15,
  SFIXED64: 16,
  SINT32: 17,
  SINT64: 18,
} as const;

export function parseFieldDescriptorType(t: string | number | undefined): number {
  if (typeof t === 'number') return t;
  switch (t) {
    case 'TYPE_DOUBLE':
      return ProtoScalarType.DOUBLE;
    case 'TYPE_FLOAT':
      return ProtoScalarType.FLOAT;
    case 'TYPE_INT64':
      return ProtoScalarType.INT64;
    case 'TYPE_UINT64':
      return ProtoScalarType.UINT64;
    case 'TYPE_INT32':
      return ProtoScalarType.INT32;
    case 'TYPE_FIXED64':
      return ProtoScalarType.FIXED64;
    case 'TYPE_FIXED32':
      return ProtoScalarType.FIXED32;
    case 'TYPE_BOOL':
      return ProtoScalarType.BOOL;
    case 'TYPE_STRING':
      return ProtoScalarType.STRING;
    case 'TYPE_GROUP':
      return ProtoScalarType.GROUP;
    case 'TYPE_MESSAGE':
      return ProtoScalarType.MESSAGE;
    case 'TYPE_BYTES':
      return ProtoScalarType.BYTES;
    case 'TYPE_UINT32':
      return ProtoScalarType.UINT32;
    case 'TYPE_ENUM':
      return ProtoScalarType.ENUM;
    case 'TYPE_SFIXED32':
      return ProtoScalarType.SFIXED32;
    case 'TYPE_SFIXED64':
      return ProtoScalarType.SFIXED64;
    case 'TYPE_SINT32':
      return ProtoScalarType.SINT32;
    case 'TYPE_SINT64':
      return ProtoScalarType.SINT64;
    default:
      throw new Error(`omnibuf: unsupported FieldDescriptorProto.Type: ${String(t)}`);
  }
}

function isRepeatedLabel(label: string | number | undefined): boolean {
  return label === 3 || label === 'LABEL_REPEATED';
}

function shortMessageName(typeName: string): string {
  const clean = typeName.replace(/^\./, '');
  const parts = clean.split('.');
  return parts[parts.length - 1] || clean;
}

function scalarTypeFromProto(protoType: number): {
  scalar: ScalarFieldType;
  array: ArrayFieldType;
} {
  switch (protoType) {
    case ProtoScalarType.UINT32:
      return { scalar: 'uint32', array: 'uint32[]' };
    case ProtoScalarType.UINT64:
      return { scalar: 'uint64', array: 'uint64[]' };
    case ProtoScalarType.INT32:
      return { scalar: 'int32', array: 'int32[]' };
    case ProtoScalarType.ENUM:
      return { scalar: 'enum', array: 'enum[]' };
    case ProtoScalarType.INT64:
      return { scalar: 'int64', array: 'int64[]' };
    case ProtoScalarType.SINT32:
      return { scalar: 'sint32', array: 'sint32[]' };
    case ProtoScalarType.SINT64:
      return { scalar: 'sint64', array: 'sint64[]' };
    case ProtoScalarType.FIXED32:
      return { scalar: 'fixed32', array: 'fixed32[]' };
    case ProtoScalarType.SFIXED32:
      return { scalar: 'sfixed32', array: 'sfixed32[]' };
    case ProtoScalarType.FIXED64:
      return { scalar: 'fixed64', array: 'fixed64[]' };
    case ProtoScalarType.SFIXED64:
      return { scalar: 'sfixed64', array: 'sfixed64[]' };
    case ProtoScalarType.FLOAT:
      return { scalar: 'float32', array: 'float32[]' };
    case ProtoScalarType.DOUBLE:
      return { scalar: 'float64', array: 'float64[]' };
    case ProtoScalarType.BOOL:
      return { scalar: 'bool', array: 'bool[]' };
    case ProtoScalarType.STRING:
      return { scalar: 'string', array: 'string[]' };
    case ProtoScalarType.BYTES:
      return { scalar: 'bytes', array: 'bytes[]' };
    case ProtoScalarType.GROUP:
      throw new Error('omnibuf: proto2 groups (TYPE_GROUP) are not supported');
    default:
      throw new Error(`omnibuf: unsupported scalar type ${protoType}`);
  }
}

function is64BitProtoScalar(protoType: number | undefined): boolean {
  return (
    protoType === ProtoScalarType.INT64 ||
    protoType === ProtoScalarType.UINT64 ||
    protoType === ProtoScalarType.FIXED64 ||
    protoType === ProtoScalarType.SFIXED64 ||
    protoType === ProtoScalarType.SINT64
  );
}

const compiledProtobufDescCache = new WeakMap<
  ProtobufDescMessage,
  MessageSchema<Record<string, unknown>>
>();

function inspectDescFileEdition(file: ProtobufDescFile | undefined): { isEditions: boolean } {
  if (!file) return { isEditions: false };
  const fileLabel = file.proto?.name ?? file.name ?? 'unknown';
  if (file.proto?.syntax === 'editions') {
    if (!isSupportedEdition(file.proto.edition)) {
      throw new Error(
        `omnibuf: unsupported protobuf edition ${String(file.proto.edition)} (${fileLabel})`,
      );
    }
    return { isEditions: true };
  }
  if (
    file.proto?.syntax === 'proto2' ||
    file.proto?.syntax === 'proto3' ||
    file.proto?.syntax === ''
  ) {
    if (
      file.edition !== undefined &&
      file.edition !== 998 &&
      file.edition !== 'EDITION_PROTO2' &&
      file.edition !== 999 &&
      file.edition !== 'EDITION_PROTO3'
    ) {
      if (!isSupportedEdition(file.edition)) {
        throw new Error(
          `omnibuf: unsupported protobuf edition ${String(file.edition)} (${fileLabel})`,
        );
      }
      return { isEditions: true };
    }
    return { isEditions: false };
  }
  if (file.edition !== undefined) {
    if (
      file.edition === 998 ||
      file.edition === 'EDITION_PROTO2' ||
      file.edition === 999 ||
      file.edition === 'EDITION_PROTO3'
    ) {
      return { isEditions: false };
    }
    if (!isSupportedEdition(file.edition)) {
      throw new Error(
        `omnibuf: unsupported protobuf edition ${String(file.edition)} (${fileLabel})`,
      );
    }
    return { isEditions: true };
  }
  return { isEditions: false };
}

function validateDescExtensions(
  exts: readonly ProtobufDescExtension[] | undefined,
  protoExts: readonly FieldDescriptorProtoJSON[] | undefined,
  ownerLabel: string,
  isEditions: boolean,
): void {
  const kind = isEditions ? 'editions' : 'proto2';
  if (exts !== undefined) {
    for (const ext of exts) {
      const extendee = ext.extendee?.typeName ?? ext.proto?.extendee;
      if (!isDescriptorOptionExtension({ extendee })) {
        throw new Error(
          `omnibuf: ${kind} extensions are not supported (${ownerLabel}.${ext.name ?? 'extension'})`,
        );
      }
    }
    return;
  }
  if (protoExts !== undefined) {
    for (const ext of protoExts) {
      if (!isDescriptorOptionExtension(ext)) {
        throw new Error(
          `omnibuf: ${kind} extensions are not supported (${ownerLabel}.${ext.name ?? 'extension'})`,
        );
      }
    }
  }
}

/**
 * Compile a `@bufbuild/protobuf` `DescMessage` (v1 or v2) into an OmniBuf `MessageSchema`.
 * Automatically maps `localName` (`camelCase`) and `.proto` `name` (`snake_case`) so both
 * property conventions work on message instances while emitting `.proto` `snake_case` in `Field #0`.
 */
export function schemaFromProtobufDesc<T extends object = Record<string, unknown>>(
  desc: ProtobufDescMessage,
  options?: {
    useBigInt?: boolean;
    optionalSubMessages?: boolean;
  },
): MessageSchema<T> {
  if (!options) {
    const cached = compiledProtobufDescCache.get(desc);
    if (cached) return cached as unknown as MessageSchema<T>;
  }
  const cache = new Map<string, MessageSchema<Record<string, unknown>>>();
  const building = new Set<string>();
  const validatedFiles = new Set<ProtobufDescFile>();
  const optionalSubMessages = options?.optionalSubMessages ?? true;

  function validateMessage(d: ProtobufDescMessage): boolean {
    const { isEditions } = inspectDescFileEdition(d.file);
    if (d.file && !validatedFiles.has(d.file)) {
      const fileLabel = d.file.proto?.name ?? d.file.name ?? d.typeName;
      validateDescExtensions(d.file.extensions, d.file.proto?.extension, fileLabel, isEditions);
      validatedFiles.add(d.file);
    }
    if (isEditions && (d.proto?.extensionRange?.length ?? 0) > 0) {
      throw new Error(`omnibuf: editions extension ranges are not supported (${d.typeName})`);
    }
    validateDescExtensions(d.nestedExtensions, d.proto?.extension, d.typeName, isEditions);
    return isEditions;
  }

  function validateField(d: ProtobufDescMessage, f: ProtobufDescField, isEditions: boolean): void {
    const fieldLabel = `${d.typeName}.${f.name}`;
    const oneofPresence = f.oneof?.proto?.options?.features?.fieldPresence;
    if (
      f.presence === 3 ||
      f.presence === 'LEGACY_REQUIRED' ||
      oneofPresence === 3 ||
      oneofPresence === 'LEGACY_REQUIRED' ||
      (isEditions && (f.proto?.label === 2 || f.proto?.label === 'LABEL_REQUIRED'))
    ) {
      throw new Error(`omnibuf: editions LEGACY_REQUIRED fields are not supported (${fieldLabel})`);
    }
    if (
      !isEditions &&
      (f.proto?.type === ProtoScalarType.GROUP || f.proto?.type === 'TYPE_GROUP')
    ) {
      throw new Error(`omnibuf: proto2 groups (TYPE_GROUP) are not supported (${fieldLabel})`);
    }
    if (!isEditions) return;

    const mapKind = f.mapKind ?? f.mapValue?.kind ?? 'scalar';
    const mapValScalar = f.scalar ?? f.mapValue?.scalar;

    const isStringField =
      (f.fieldKind === 'scalar' && f.scalar === ProtoScalarType.STRING) ||
      (f.fieldKind === 'list' && f.listKind === 'scalar' && f.scalar === ProtoScalarType.STRING) ||
      (f.fieldKind === 'map' &&
        (f.mapKey === ProtoScalarType.STRING ||
          (mapKind === 'scalar' && mapValScalar === ProtoScalarType.STRING)));
    const isUtf8None = (v: unknown): boolean => v === 3 || v === 'NONE';
    const isUtf8Verify = (v: unknown): boolean => v === 2 || v === 'VERIFY';
    const fieldUtf8 = f.proto?.options?.features?.utf8Validation;
    const oneofUtf8 = f.oneof?.proto?.options?.features?.utf8Validation;
    const msgUtf8 = d.proto?.options?.features?.utf8Validation;
    const fileUtf8 = d.file?.proto?.options?.features?.utf8Validation;
    // Resolve inherited utf8_validation: field > oneof > message > file > default (VERIFY)
    let effectiveUtf8: unknown = fieldUtf8;
    if (!isUtf8None(effectiveUtf8) && !isUtf8Verify(effectiveUtf8)) effectiveUtf8 = oneofUtf8;
    if (!isUtf8None(effectiveUtf8) && !isUtf8Verify(effectiveUtf8)) effectiveUtf8 = msgUtf8;
    if (!isUtf8None(effectiveUtf8) && !isUtf8Verify(effectiveUtf8)) effectiveUtf8 = fileUtf8;
    const utf8None = f.utf8Validation === false || isUtf8None(effectiveUtf8);
    if (isStringField && utf8None) {
      throw new Error(`omnibuf: editions UTF-8 NONE is not supported (${fieldLabel})`);
    }
  }

  function resolveDescFieldCustomDefault(
    f: ProtobufDescField,
    scalarNum: number,
    useBigInt: boolean,
    isExplicitOrOneof: boolean,
  ): unknown {
    let rawVal: unknown;
    if (f.proto?.defaultValue !== undefined && f.proto.defaultValue !== '') {
      const enumValues = f.enum?.values
        ? new Map(
            f.enum.values
              .filter((v) => v.name !== undefined && v.number !== undefined)
              .map((v) => [v.name!, v.number! | 0]),
          )
        : undefined;
      rawVal = parseProtoDefaultValue(scalarNum, f.proto.defaultValue, {
        enumValues,
        useBigInt,
      });
    } else if (typeof f.getDefaultValue === 'function') {
      const defVal = f.getDefaultValue();
      if (defVal !== undefined) {
        if (scalarNum === ProtoScalarType.FLOAT && typeof defVal === 'number') {
          rawVal = Math.fround(defVal);
        } else if (is64BitProtoScalar(scalarNum) && typeof defVal === 'bigint') {
          if (useBigInt) {
            rawVal = defVal;
          } else {
            rawVal =
              defVal >= -9007199254740991n && defVal <= 9007199254740991n ? Number(defVal) : defVal;
          }
        } else if (is64BitProtoScalar(scalarNum) && typeof defVal === 'number' && useBigInt) {
          rawVal = BigInt(defVal);
        } else {
          rawVal = defVal;
        }
      }
    }
    if (
      rawVal === undefined &&
      f.fieldKind === 'enum' &&
      f.enum?.open === false &&
      f.enum.values &&
      f.enum.values.length > 0 &&
      f.enum.values[0]?.number !== undefined
    ) {
      rawVal = f.enum.values[0].number | 0;
    }
    if (rawVal === undefined || isZeroDecodedDefaultValue(scalarNum, rawVal)) {
      return undefined;
    }
    if (!isExplicitOrOneof && f.proto?.defaultValue !== undefined && f.proto.defaultValue !== '') {
      throw new Error(
        `omnibuf: editions implicit-presence field cannot have non-zero default value "${f.proto.defaultValue}" (${f.name})`,
      );
    }
    return rawVal;
  }

  function build(d: ProtobufDescMessage): MessageSchema<Record<string, unknown>> {
    const existing = cache.get(d.typeName);
    if (existing) return existing;

    const isEditions = validateMessage(d);

    building.add(d.typeName);
    const specs: Record<string, FieldSpec> = Object.create(null);

    for (const f of d.fields) {
      validateField(d, f, isEditions);
      // Support both @bufbuild/protobuf v2 (`localName` + `name`) and v1 (`name` + `protoName`)
      const propKey =
        f.localName ?? (f.protoName ? f.name : safeObjectProperty(protoCamelCase(f.name)));
      const protoName = f.protoName ?? f.name;
      const defaultUseBigInt =
        options?.useBigInt !== undefined
          ? options.useBigInt
          : typeof f.longAsString === 'boolean'
            ? !f.longAsString
            : true;
      const oneofProtoName = f.oneof?.name;
      const oneofLocalName = f.oneof
        ? (f.oneof.localName ?? safeObjectProperty(protoCamelCase(f.oneof.name)))
        : undefined;
      const isExplicitPresence =
        !oneofLocalName &&
        (f.presence === 1 ||
          f.presence === 'EXPLICIT' ||
          f.opt === true ||
          f.proto?.proto3Optional === true);

      if (f.fieldKind === 'scalar' || f.fieldKind === 'enum') {
        const scalarNum =
          f.fieldKind === 'enum' ? ProtoScalarType.ENUM : (f.scalar ?? ProtoScalarType.UINT32);
        const { scalar } = scalarTypeFromProto(scalarNum);
        const fieldUseBigInt = is64BitProtoScalar(scalarNum) ? defaultUseBigInt : false;
        const customDefault = resolveDescFieldCustomDefault(
          f,
          scalarNum,
          fieldUseBigInt,
          isExplicitPresence || Boolean(oneofLocalName),
        );
        specs[propKey] = {
          fieldNum: f.number,
          name: protoName,
          localName: propKey,
          type: scalar,
          useBigInt: fieldUseBigInt,
          oneof: oneofLocalName,
          oneofProtoName,
          explicitPresence: isExplicitPresence,
          ...(customDefault !== undefined ? { defaultValue: customDefault } : {}),
        };
      } else if (f.fieldKind === 'message') {
        if (!f.message) throw new Error(`omnibuf: missing message descriptor for field ${f.name}`);
        const msgDesc = f.message;
        if (!cache.has(msgDesc.typeName) && !building.has(msgDesc.typeName)) {
          build(msgDesc);
        }
        specs[propKey] = {
          fieldNum: f.number,
          name: protoName,
          localName: propKey,
          type: 'submsg',
          optional: optionalSubMessages,
          oneof: oneofLocalName,
          oneofProtoName,
          subSchema: () => cache.get(msgDesc.typeName) ?? build(msgDesc),
        };
      } else if (f.fieldKind === 'list') {
        if (f.listKind === 'message') {
          if (!f.message) {
            throw new Error(`omnibuf: missing message descriptor for list field ${f.name}`);
          }
          const msgDesc = f.message;
          if (!cache.has(msgDesc.typeName) && !building.has(msgDesc.typeName)) {
            build(msgDesc);
          }
          specs[propKey] = {
            fieldNum: f.number,
            name: protoName,
            localName: propKey,
            type: 'submsg[]',
            subSchema: () => cache.get(msgDesc.typeName) ?? build(msgDesc),
          };
        } else {
          const scalarNum =
            f.listKind === 'enum' ? ProtoScalarType.ENUM : (f.scalar ?? ProtoScalarType.UINT32);
          const { array } = scalarTypeFromProto(scalarNum);
          specs[propKey] = {
            fieldNum: f.number,
            name: protoName,
            localName: propKey,
            type: array,
            useBigInt: is64BitProtoScalar(scalarNum) ? defaultUseBigInt : false,
          };
        }
      } else if (f.fieldKind === 'map') {
        const keyScalar = f.mapKey ?? ProtoScalarType.STRING;
        const { scalar: mapKey } = scalarTypeFromProto(keyScalar);
        const mapKind = f.mapKind ?? f.mapValue?.kind ?? 'scalar';
        if (mapKind === 'message') {
          const valMsg = f.message ?? f.mapValue?.message;
          if (!valMsg) {
            throw new Error(`omnibuf: missing map value message descriptor for ${f.name}`);
          }
          if (!cache.has(valMsg.typeName) && !building.has(valMsg.typeName)) {
            build(valMsg);
          }
          specs[propKey] = {
            fieldNum: f.number,
            name: protoName,
            localName: propKey,
            type: 'map',
            mapKey,
            mapVal: 'submsg',
            useBigInt: is64BitProtoScalar(keyScalar) ? defaultUseBigInt : false,
            subSchema: () => cache.get(valMsg.typeName) ?? build(valMsg),
          };
        } else {
          const valScalar =
            mapKind === 'enum'
              ? ProtoScalarType.ENUM
              : (f.scalar ?? f.mapValue?.scalar ?? ProtoScalarType.STRING);
          const { scalar: mapVal } = scalarTypeFromProto(valScalar);
          specs[propKey] = {
            fieldNum: f.number,
            name: protoName,
            localName: propKey,
            type: 'map',
            mapKey,
            mapVal,
            useBigInt:
              is64BitProtoScalar(keyScalar) || is64BitProtoScalar(valScalar)
                ? defaultUseBigInt
                : false,
          };
        }
      }
    }

    const cleanTypeName = d.typeName.replace(/^\./, '');
    const compiledSchema = defineMessage(cleanTypeName, specs);
    building.delete(d.typeName);
    cache.set(d.typeName, compiledSchema);
    if (!options) {
      compiledProtobufDescCache.set(d, compiledSchema);
    }
    return compiledSchema;
  }

  return build(desc) as unknown as MessageSchema<T>;
}

/**
 * Marshal a `@bufbuild/protobuf` message (or plain object matching `DescMessage`) into OmniBuf wire format.
 */
export function marshalProto<T extends object>(
  desc: ProtobufDescMessage,
  msg: T,
  options?: BinaryWriteOptions & { useBigInt?: boolean; optionalSubMessages?: boolean },
): Uint8Array {
  const schema = schemaFromProtobufDesc<T>(
    desc,
    options?.useBigInt !== undefined || options?.optionalSubMessages !== undefined
      ? { useBigInt: options.useBigInt, optionalSubMessages: options.optionalSubMessages }
      : undefined,
  );
  return schema.encode(msg, options);
}

/**
 * Unmarshal an OmniBuf packet using a `@bufbuild/protobuf` `DescMessage`.
 */
export function unmarshalProto<T extends object>(
  desc: ProtobufDescMessage,
  buf: Uint8Array,
  options?: BinaryReadOptions & { useBigInt?: boolean; optionalSubMessages?: boolean },
): T {
  const schema = schemaFromProtobufDesc<T>(
    desc,
    options?.useBigInt !== undefined || options?.optionalSubMessages !== undefined
      ? { useBigInt: options.useBigInt, optionalSubMessages: options.optionalSubMessages }
      : undefined,
  );
  return schema.decode(buf, undefined, 0, options);
}

/**
 * Registry of compiled `MessageSchema` codecs built from a `google.protobuf.FileDescriptorSet`.
 * Supports Tier 2 dynamic Protobuf encoding/decoding directly from `.fds.json` or `.fds.pb` descriptors,
 * matching Go's `protoreflect` codec (`MarshalProtoReflect` / `UnmarshalProtoReflect`) byte-for-byte.
 */
export class DescriptorRegistry {
  private readonly schemas = new Map<string, MessageSchema<Record<string, unknown>>>();

  constructor(fds: FileDescriptorSetJSON, options?: { useBigInt?: boolean }) {
    const rawFiles = fds.file ?? [];
    const enumMetaMap = buildEnumMetaMap(rawFiles);
    fds = { ...fds, file: fds.file ? resolveEditionFiles(fds.file) : undefined };
    const rawMap = new Map<string, DescriptorProtoJSON>();
    const syntaxMap = new Map<string, string>();
    const pkgMap = new Map<string, string>();
    const useBigInt = options?.useBigInt ?? false;

    const registerRecursive = (
      prefix: string,
      desc: DescriptorProtoJSON,
      syntax: string,
      pkg: string,
      depth = 0,
    ) => {
      if (depth > MaxNestingDepth) {
        throw new Error(
          `omnibuf: FileDescriptorSet message nesting depth ${depth} exceeds MaxNestingDepth (${MaxNestingDepth})`,
        );
      }
      if ((desc.extension ?? []).some((ext) => !isDescriptorOptionExtension(ext))) {
        throw new Error(`omnibuf: proto2 extensions are not supported (${desc.name ?? prefix})`);
      }
      const fullName = prefix ? `${prefix}.${desc.name ?? ''}` : (desc.name ?? '');
      rawMap.set(fullName, desc);
      syntaxMap.set(fullName, syntax);
      pkgMap.set(fullName, pkg);
      for (const nested of desc.nestedType ?? []) {
        registerRecursive(fullName, nested, syntax, pkg, depth + 1);
      }
    };

    for (const file of fds.file ?? []) {
      if ((file.extension ?? []).some((ext) => !isDescriptorOptionExtension(ext))) {
        throw new Error(
          `omnibuf: proto2 extensions are not supported (${file.name ?? 'file.proto'})`,
        );
      }
      const pkg = file.package ?? '';
      const syntax = file.syntax ?? '';
      for (const msg of file.messageType ?? []) {
        registerRecursive(pkg, msg, syntax, pkg);
      }
    }

    const resolveMessageTarget = (
      rawTypeName: string | undefined,
      enclosingFullName: string,
    ): [resolvedName: string, target: DescriptorProtoJSON] => {
      if (!rawTypeName) {
        throw new Error(`omnibuf: missing typeName on message field in ${enclosingFullName}`);
      }
      if (rawTypeName.startsWith('.')) {
        const clean = rawTypeName.slice(1);
        const hit = rawMap.get(clean);
        if (!hit) {
          throw new Error(
            `omnibuf: unresolved message type "${rawTypeName}" in ${enclosingFullName}`,
          );
        }
        return [clean, hit];
      }
      const parts = enclosingFullName ? enclosingFullName.split('.') : [];
      for (let i = parts.length; i >= 0; i--) {
        const scope = parts.slice(0, i).join('.');
        const candidate = scope ? `${scope}.${rawTypeName}` : rawTypeName;
        const hit = rawMap.get(candidate);
        if (hit) return [candidate, hit];
      }
      const pkg = pkgMap.get(enclosingFullName) ?? '';
      if (pkg) {
        const candidate = `${pkg}.${rawTypeName}`;
        const hit = rawMap.get(candidate);
        if (hit) return [candidate, hit];
      }
      const rootHit = rawMap.get(rawTypeName);
      if (rootHit) return [rawTypeName, rootHit];
      throw new Error(`omnibuf: unresolved message type "${rawTypeName}" in ${enclosingFullName}`);
    };

    const building = new Set<string>();
    const compile = (
      fullName: string,
      desc: DescriptorProtoJSON,
    ): MessageSchema<Record<string, unknown>> => {
      const existing = this.schemas.get(fullName);
      if (existing) return existing;

      building.add(fullName);
      const specs: Record<string, FieldSpec> = Object.create(null);
      const isProto2 = syntaxMap.get(fullName) === 'proto2';

      for (const f of desc.field ?? []) {
        const num = f.number ?? 0;
        const protoName = f.name ?? `field_${num}`;
        const typeNum = parseFieldDescriptorType(f.type);
        if (typeNum === ProtoScalarType.GROUP) {
          throw new Error(
            `omnibuf: proto2 groups (TYPE_GROUP) are not supported (${fullName}.${protoName})`,
          );
        }
        const repeated = isRepeatedLabel(f.label);
        const hasRealOneof =
          f.oneofIndex !== undefined && !f.proto3Optional && desc.oneofDecl?.[f.oneofIndex]?.name;
        const oneofProtoName = hasRealOneof ? desc.oneofDecl![f.oneofIndex!]!.name : undefined;
        const oneofLocalName = oneofProtoName
          ? safeObjectProperty(protoCamelCase(oneofProtoName))
          : undefined;
        const explicitPresence =
          !oneofLocalName && !repeated && (Boolean(f.proto3Optional) || isProto2);

        if (typeNum === ProtoScalarType.MESSAGE) {
          const [cleanTypeName, target] = resolveMessageTarget(f.typeName, fullName);
          if (target.options?.mapEntry) {
            const kf = (target.field ?? []).find((x) => x.number === 1);
            const vf = (target.field ?? []).find((x) => x.number === 2);
            const kTypeNum = parseFieldDescriptorType(kf?.type);
            const vTypeNum = parseFieldDescriptorType(vf?.type);
            const { scalar: mapKey } = scalarTypeFromProto(kTypeNum);
            if (vTypeNum === ProtoScalarType.MESSAGE) {
              const [valTargetName, valTarget] = resolveMessageTarget(vf?.typeName, cleanTypeName);
              if (!this.schemas.has(valTargetName) && !building.has(valTargetName)) {
                compile(valTargetName, valTarget);
              }
              specs[protoName] = {
                fieldNum: num,
                name: protoName,
                type: 'map',
                mapKey,
                mapVal: 'submsg',
                useBigInt,
                subSchema: () =>
                  this.schemas.get(valTargetName) ?? compile(valTargetName, valTarget),
              };
            } else {
              const { scalar: mapVal } = scalarTypeFromProto(vTypeNum);
              specs[protoName] = {
                fieldNum: num,
                name: protoName,
                type: 'map',
                mapKey,
                mapVal,
                useBigInt,
              };
            }
          } else {
            if (!this.schemas.has(cleanTypeName) && !building.has(cleanTypeName)) {
              compile(cleanTypeName, target);
            }
            specs[protoName] = {
              fieldNum: num,
              name: protoName,
              type: repeated ? 'submsg[]' : 'submsg',
              optional: !repeated,
              oneof: oneofLocalName,
              oneofProtoName,
              subSchema: () => this.schemas.get(cleanTypeName) ?? compile(cleanTypeName, target),
            };
          }
        } else {
          const { scalar, array } = scalarTypeFromProto(typeNum);
          const pkg = pkgMap.get(fullName) ?? '';
          const enumMeta =
            typeNum === ProtoScalarType.ENUM
              ? resolveEnumMeta(f.typeName, fullName, pkg, enumMetaMap)
              : undefined;
          const customDefault =
            !repeated && (explicitPresence || Boolean(oneofLocalName))
              ? resolveNonZeroFieldDefault(
                  typeNum,
                  f.defaultValue,
                  enumMeta,
                  is64BitProtoScalar(typeNum) ? useBigInt : false,
                )
              : !repeated && typeNum === ProtoScalarType.ENUM && enumMeta && !enumMeta.open
                ? resolveNonZeroFieldDefault(typeNum, undefined, enumMeta, false)
                : undefined;
          specs[protoName] = {
            fieldNum: num,
            name: protoName,
            type: repeated ? array : scalar,
            useBigInt,
            oneof: oneofLocalName,
            oneofProtoName,
            explicitPresence,
            ...(customDefault !== undefined ? { defaultValue: customDefault } : {}),
          };
        }
      }

      const shortName = desc.name ?? shortMessageName(fullName);
      const compiledSchema = defineMessage(fullName, specs);
      building.delete(fullName);
      this.schemas.set(fullName, compiledSchema);
      if (!rawMap.has(shortName) && !this.schemas.has(shortName)) {
        this.schemas.set(shortName, compiledSchema);
      }
      return compiledSchema;
    };

    for (const [fullName, desc] of rawMap.entries()) {
      if (desc.options?.mapEntry) continue;
      compile(fullName, desc);
    }
  }

  getSchema(typeName: string): MessageSchema<Record<string, unknown>> | undefined {
    const clean = typeName.replace(/^\./, '');
    return this.schemas.get(clean);
  }

  getSchemaOrThrow(typeName: string): MessageSchema<Record<string, unknown>> {
    const s = this.getSchema(typeName);
    if (!s) {
      throw new Error(`omnibuf: message descriptor not found for "${typeName}"`);
    }
    return s;
  }

  encode(typeName: string, value: Record<string, unknown>, options?: MarshalOptions): Uint8Array {
    const schema = this.getSchemaOrThrow(typeName);
    return schema.encode(value, options);
  }

  decode(typeName: string, buf: Uint8Array): Record<string, unknown> {
    const schema = this.getSchemaOrThrow(typeName);
    return schema.decode(buf);
  }
}

/**
 * Decode a binary `google.protobuf.FileDescriptorSet` (standard Protobuf wire format)
 * into `FileDescriptorSetJSON` without requiring any external protobuf runtime.
 */
export function parseBinaryFileDescriptorSet(buf: Uint8Array): FileDescriptorSetJSON {
  function readPbVarint(b: Uint8Array, pos: number): [bigint, number] {
    let result = 0n;
    let shift = 0n;
    while (pos < b.length) {
      if (shift >= 64n) {
        throw new Error('omnibuf: protobuf varint overflow');
      }
      const byte = b[pos++]!;
      if (shift === 63n && byte > 1) {
        throw new Error('omnibuf: protobuf varint overflow');
      }
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return [result, pos];
      shift += 7n;
    }
    throw new Error('omnibuf: unexpected EOF in protobuf varint');
  }

  function readPbBytes(b: Uint8Array, pos: number): [Uint8Array, number] {
    const [len, p2] = readPbVarint(b, pos);
    if (len > BigInt(b.length - p2)) {
      throw new Error('omnibuf: truncated protobuf length-delimited field');
    }
    const n = Number(len);
    return [b.subarray(p2, p2 + n), p2 + n];
  }

  function skipPbField(b: Uint8Array, pos: number, wireType: number): number {
    switch (wireType) {
      case 0: {
        const [, nextPos] = readPbVarint(b, pos);
        return nextPos;
      }
      case 1: {
        if (b.length - pos < 8) {
          throw new Error('omnibuf: truncated protobuf 64-bit field');
        }
        return pos + 8;
      }
      case 2: {
        const [, nextPos] = readPbBytes(b, pos);
        return nextPos;
      }
      case 5: {
        if (b.length - pos < 4) {
          throw new Error('omnibuf: truncated protobuf 32-bit field');
        }
        return pos + 4;
      }
      default:
        throw new Error(`omnibuf: unsupported protobuf wire type ${wireType}`);
    }
  }

  function decodeFeaturesOption(b: Uint8Array, optionNumber: number): EditionFeatures {
    const out: EditionFeatures = {};
    const featureKeys: Record<number, keyof EditionFeatures> = {
      1: 'fieldPresence',
      2: 'enumType',
      3: 'repeatedFieldEncoding',
      4: 'utf8Validation',
      5: 'messageEncoding',
      6: 'jsonFormat',
      7: 'enforceNamingStyle',
      8: 'defaultSymbolVisibility',
      9: 'enforceProtoLimits',
    };
    let pos = 0;
    while (pos < b.length) {
      const [tag, p] = readPbVarint(b, pos);
      pos = p;
      if (Number(tag >> 3n) === optionNumber && Number(tag & 7n) === 2) {
        const [features, next] = readPbBytes(b, pos);
        pos = next;
        let fp = 0;
        while (fp < features.length) {
          const [ft, start] = readPbVarint(features, fp);
          fp = start;
          if (Number(ft & 7n) !== 0) {
            fp = skipPbField(features, fp, Number(ft & 7n));
            continue;
          }
          const [value, end] = readPbVarint(features, fp);
          fp = end;
          const key = featureKeys[Number(ft >> 3n)];
          if (key) out[key] = Number(value);
        }
      } else {
        pos = skipPbField(b, pos, Number(tag & 7n));
      }
    }
    return out;
  }

  function decodeFieldDescriptor(b: Uint8Array): FieldDescriptorProtoJSON {
    const out: FieldDescriptorProtoJSON = {};
    let pos = 0;
    while (pos < b.length) {
      const [tag, p1] = readPbVarint(b, pos);
      pos = p1;
      const fieldNum = Number(tag >> 3n);
      const wt = Number(tag & 7n);
      if (wt === 2 && fieldNum === 8) {
        const [sub, nextPos] = readPbBytes(b, pos);
        out.options = { features: decodeFeaturesOption(sub, 21) };
        pos = nextPos;
        continue;
      }
      if (
        wt === 2 &&
        (fieldNum === 1 || fieldNum === 2 || fieldNum === 6 || fieldNum === 7 || fieldNum === 10)
      ) {
        const [sub, nextPos] = readPbBytes(b, pos);
        const str = decodeUTF8(sub);
        pos = nextPos;
        if (fieldNum === 1) out.name = str;
        else if (fieldNum === 2) out.extendee = str;
        else if (fieldNum === 6) out.typeName = str;
        else if (fieldNum === 7) out.defaultValue = str;
        else if (fieldNum === 10) out.jsonName = str;
      } else if (
        wt === 0 &&
        (fieldNum === 3 || fieldNum === 4 || fieldNum === 5 || fieldNum === 9 || fieldNum === 17)
      ) {
        const [val, p2] = readPbVarint(b, pos);
        pos = p2;
        if (fieldNum === 3) out.number = Number(val);
        else if (fieldNum === 4) out.label = Number(val);
        else if (fieldNum === 5) out.type = Number(val);
        else if (fieldNum === 9) out.oneofIndex = Number(val);
        else if (fieldNum === 17) out.proto3Optional = val !== 0n;
      } else {
        pos = skipPbField(b, pos, wt);
      }
    }
    return out;
  }

  function decodeOneofDescriptor(b: Uint8Array): OneofDescriptorProtoJSON {
    const out: OneofDescriptorProtoJSON = {};
    let pos = 0;
    while (pos < b.length) {
      const [tag, p1] = readPbVarint(b, pos);
      pos = p1;
      const fieldNum = Number(tag >> 3n);
      const wt = Number(tag & 7n);
      if (wt === 2 && fieldNum === 2) {
        const [sub, nextPos] = readPbBytes(b, pos);
        out.options = { features: decodeFeaturesOption(sub, 1) };
        pos = nextPos;
        continue;
      }
      if (wt === 2 && fieldNum === 1) {
        const [sub, nextPos] = readPbBytes(b, pos);
        out.name = decodeUTF8(sub);
        pos = nextPos;
      } else {
        pos = skipPbField(b, pos, wt);
      }
    }
    return out;
  }

  function decodeEnumValueDescriptor(b: Uint8Array): { name?: string; number?: number } {
    const out: { name?: string; number?: number } = {};
    let pos = 0;
    while (pos < b.length) {
      const [tag, p1] = readPbVarint(b, pos);
      pos = p1;
      const fieldNum = Number(tag >> 3n);
      const wt = Number(tag & 7n);
      if (wt === 2 && fieldNum === 1) {
        const [sub, nextPos] = readPbBytes(b, pos);
        out.name = decodeUTF8(sub);
        pos = nextPos;
      } else if (wt === 0 && fieldNum === 2) {
        const [val, p2] = readPbVarint(b, pos);
        out.number = Number(BigInt.asIntN(32, val));
        pos = p2;
      } else {
        pos = skipPbField(b, pos, wt);
      }
    }
    return out;
  }

  function decodeEnumDescriptor(b: Uint8Array): EnumDescriptorProtoJSON {
    const out: EnumDescriptorProtoJSON = { value: [] };
    let pos = 0;
    while (pos < b.length) {
      const [tag, p1] = readPbVarint(b, pos);
      pos = p1;
      const fieldNum = Number(tag >> 3n);
      const wt = Number(tag & 7n);
      if (wt === 2 && fieldNum === 3) {
        const [sub, nextPos] = readPbBytes(b, pos);
        out.options = { features: decodeFeaturesOption(sub, 7) };
        pos = nextPos;
        continue;
      }
      if (wt === 2 && (fieldNum === 1 || fieldNum === 2)) {
        const [sub, nextPos] = readPbBytes(b, pos);
        pos = nextPos;
        if (fieldNum === 1) out.name = decodeUTF8(sub);
        else if (fieldNum === 2) out.value!.push(decodeEnumValueDescriptor(sub));
      } else {
        pos = skipPbField(b, pos, wt);
      }
    }
    return out;
  }

  function decodeMessageOptions(b: Uint8Array): { mapEntry?: boolean; features?: EditionFeatures } {
    const out: { mapEntry?: boolean; features?: EditionFeatures } = {
      features: decodeFeaturesOption(b, 12),
    };
    let pos = 0;
    while (pos < b.length) {
      const [tag, p1] = readPbVarint(b, pos);
      pos = p1;
      const fieldNum = Number(tag >> 3n);
      const wt = Number(tag & 7n);
      if (wt === 0 && fieldNum === 7) {
        const [val, p2] = readPbVarint(b, pos);
        pos = p2;
        out.mapEntry = val !== 0n;
      } else {
        pos = skipPbField(b, pos, wt);
      }
    }
    return out;
  }

  function decodeExtensionRange(b: Uint8Array): { start?: number; end?: number } {
    const out: { start?: number; end?: number } = {};
    let pos = 0;
    while (pos < b.length) {
      const [tag, p1] = readPbVarint(b, pos);
      pos = p1;
      const fieldNum = Number(tag >> 3n);
      const wt = Number(tag & 7n);
      if (wt === 0 && (fieldNum === 1 || fieldNum === 2)) {
        const [val, p2] = readPbVarint(b, pos);
        const num = Number(BigInt.asIntN(32, val));
        if (fieldNum === 1) out.start = num;
        else out.end = num;
        pos = p2;
      } else {
        pos = skipPbField(b, pos, wt);
      }
    }
    return out;
  }

  function decodeDescriptorProto(b: Uint8Array, depth = 0): DescriptorProtoJSON {
    if (depth > MaxNestingDepth) {
      throw new Error(
        `omnibuf: descriptor nesting depth ${depth} exceeds MaxNestingDepth (${MaxNestingDepth})`,
      );
    }
    const out: DescriptorProtoJSON = {
      field: [],
      extension: [],
      extensionRange: [],
      nestedType: [],
      enumType: [],
      oneofDecl: [],
    };
    let pos = 0;
    while (pos < b.length) {
      const [tag, p1] = readPbVarint(b, pos);
      pos = p1;
      const fieldNum = Number(tag >> 3n);
      const wt = Number(tag & 7n);
      if (
        wt === 2 &&
        (fieldNum === 1 ||
          fieldNum === 2 ||
          fieldNum === 3 ||
          fieldNum === 4 ||
          fieldNum === 5 ||
          fieldNum === 6 ||
          fieldNum === 7 ||
          fieldNum === 8)
      ) {
        const [sub, nextPos] = readPbBytes(b, pos);
        pos = nextPos;
        if (fieldNum === 1) out.name = decodeUTF8(sub);
        else if (fieldNum === 2) out.field!.push(decodeFieldDescriptor(sub));
        else if (fieldNum === 3) out.nestedType!.push(decodeDescriptorProto(sub, depth + 1));
        else if (fieldNum === 4) out.enumType!.push(decodeEnumDescriptor(sub));
        else if (fieldNum === 5) out.extensionRange!.push(decodeExtensionRange(sub));
        else if (fieldNum === 6) out.extension!.push(decodeFieldDescriptor(sub));
        else if (fieldNum === 7) out.options = decodeMessageOptions(sub);
        else if (fieldNum === 8) out.oneofDecl!.push(decodeOneofDescriptor(sub));
      } else {
        pos = skipPbField(b, pos, wt);
      }
    }
    return out;
  }

  function decodeFileDescriptor(b: Uint8Array): FileDescriptorProtoJSON {
    const out: FileDescriptorProtoJSON = {
      dependency: [],
      messageType: [],
      enumType: [],
      extension: [],
    };
    let pos = 0;
    while (pos < b.length) {
      const [tag, p1] = readPbVarint(b, pos);
      pos = p1;
      const fieldNum = Number(tag >> 3n);
      const wt = Number(tag & 7n);
      if (wt === 2 && fieldNum === 8) {
        const [sub, nextPos] = readPbBytes(b, pos);
        out.options = { features: decodeFeaturesOption(sub, 50) };
        pos = nextPos;
        continue;
      }
      if (wt === 0 && fieldNum === 14) {
        const [value, nextPos] = readPbVarint(b, pos);
        out.edition = Number(value);
        pos = nextPos;
        continue;
      }
      if (
        wt === 2 &&
        (fieldNum === 1 ||
          fieldNum === 2 ||
          fieldNum === 3 ||
          fieldNum === 4 ||
          fieldNum === 5 ||
          fieldNum === 7 ||
          fieldNum === 12)
      ) {
        const [sub, nextPos] = readPbBytes(b, pos);
        pos = nextPos;
        if (fieldNum === 1) out.name = decodeUTF8(sub);
        else if (fieldNum === 2) out.package = decodeUTF8(sub);
        else if (fieldNum === 3) out.dependency!.push(decodeUTF8(sub));
        else if (fieldNum === 4) out.messageType!.push(decodeDescriptorProto(sub, 0));
        else if (fieldNum === 5) out.enumType!.push(decodeEnumDescriptor(sub));
        else if (fieldNum === 7) out.extension!.push(decodeFieldDescriptor(sub));
        else if (fieldNum === 12) out.syntax = decodeUTF8(sub);
      } else {
        pos = skipPbField(b, pos, wt);
      }
    }
    return out;
  }

  const fds: FileDescriptorSetJSON = { file: [] };
  let pos = 0;
  while (pos < buf.length) {
    const [tag, p1] = readPbVarint(buf, pos);
    pos = p1;
    const fieldNum = Number(tag >> 3n);
    const wt = Number(tag & 7n);
    if (wt === 2 && fieldNum === 1) {
      const [sub, nextPos] = readPbBytes(buf, pos);
      pos = nextPos;
      fds.file!.push(decodeFileDescriptor(sub));
    } else {
      pos = skipPbField(buf, pos, wt);
    }
  }
  return fds;
}

export {
  base64ToUint8Array as base64Decode,
  uint8ArrayToBase64 as base64Encode,
  readField0SchemaMeta,
};
