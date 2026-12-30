import {
  ProtoScalarType,
  buildEnumMetaMap,
  isDescriptorOptionExtension,
  resolveEditionFile,
  resolveEnumMeta,
  resolveNonZeroFieldDefault,
  parseFieldDescriptorType,
  protoCamelCase,
  safeObjectProperty,
  type DescriptorProtoJSON,
  type EnumDescriptorProtoJSON,
  type FileDescriptorProtoJSON,
  type FileDescriptorSetJSON,
} from '@omnibuf/core';

export interface GeneratedFile {
  name: string;
  content: string;
}

function isRepeated(label: string | number | undefined): boolean {
  return label === 3 || label === 'LABEL_REPEATED';
}

function toPascalCase(snake: string): string {
  return snake
    .split('_')
    .map((p) => (p.length > 0 ? p[0]!.toUpperCase() + p.slice(1) : ''))
    .join('');
}

function posixRelativeImport(fromProto: string, toProto: string): string {
  const fromParts = fromProto.replace(/\\/g, '/').split('/');
  fromParts.pop();
  const toBase = toProto.replace(/\\/g, '/').replace(/\.proto$/, '') + '_omnibuf.pb.js';
  const toParts = toBase.split('/');

  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length - 1 &&
    fromParts[common] === toParts[common]
  ) {
    common++;
  }
  const upCount = fromParts.length - common;
  const relParts: string[] = [];
  for (let i = 0; i < upCount; i++) relParts.push('..');
  for (let i = common; i < toParts.length; i++) relParts.push(toParts[i]!);
  const rel = relParts.join('/');
  return rel.startsWith('.') ? rel : `./${rel}`;
}

interface MessageSymbolInfo {
  fullProtoName: string; // e.g. "pkg.Outer.Inner" (no leading dot)
  fileProtoName: string; // e.g. "dir/file.proto"
  exportName: string; // e.g. "Outer_Inner" in its defining file
  desc: DescriptorProtoJSON;
}

interface EnumSymbolInfo {
  fullProtoName: string;
  fileProtoName: string;
  exportName: string;
  desc: EnumDescriptorProtoJSON;
}

interface MapEntryInfo {
  keyType: number;
  valType: number;
  valTypeName?: string;
}

interface SymbolRegistry {
  messages: Map<string, MessageSymbolInfo>;
  enums: Map<string, EnumSymbolInfo>;
  mapEntries: Map<string, MapEntryInfo>;
}

function buildSymbolRegistry(files: FileDescriptorProtoJSON[]): SymbolRegistry {
  const messages = new Map<string, MessageSymbolInfo>();
  const enums = new Map<string, EnumSymbolInfo>();
  const mapEntries = new Map<string, MapEntryInfo>();

  for (const file of files) {
    const fileName = file.name ?? 'messages.proto';
    const pkg = file.package ?? '';
    const usedExportNames = new Set<string>(['$ob', 'globalThis']);
    const allocateExportName = (base: string): string => {
      let candidate = base;
      let suffix = 1;
      while (usedExportNames.has(candidate)) {
        candidate = `${base}$${suffix++}`;
      }
      usedExportNames.add(candidate);
      return candidate;
    };

    for (const en of file.enumType ?? []) {
      const enName = en.name ?? 'Enum';
      const fullProtoName = pkg ? `${pkg}.${enName}` : enName;
      enums.set(fullProtoName, {
        fullProtoName,
        fileProtoName: fileName,
        exportName: allocateExportName(enName),
        desc: en,
      });
    }

    const visitMessage = (
      protoPrefix: string,
      tsPrefix: string,
      msg: DescriptorProtoJSON,
    ): void => {
      const msgName = msg.name ?? 'Message';
      const fullProtoName = protoPrefix ? `${protoPrefix}.${msgName}` : msgName;
      const rawExportName = tsPrefix ? `${tsPrefix}_${msgName}` : msgName;

      if (msg.options?.mapEntry) {
        const kf = (msg.field ?? []).find((x) => x.number === 1);
        const vf = (msg.field ?? []).find((x) => x.number === 2);
        mapEntries.set(fullProtoName, {
          keyType: parseFieldDescriptorType(kf?.type),
          valType: parseFieldDescriptorType(vf?.type),
          valTypeName: vf?.typeName,
        });
        return;
      }

      const exportName = allocateExportName(rawExportName);
      messages.set(fullProtoName, {
        fullProtoName,
        fileProtoName: fileName,
        exportName,
        desc: msg,
      });

      for (const en of msg.enumType ?? []) {
        const enName = en.name ?? 'Enum';
        const enFull = `${fullProtoName}.${enName}`;
        enums.set(enFull, {
          fullProtoName: enFull,
          fileProtoName: fileName,
          exportName: allocateExportName(`${exportName}_${enName}`),
          desc: en,
        });
      }

      for (const nested of msg.nestedType ?? []) {
        visitMessage(fullProtoName, exportName, nested);
      }
    };

    for (const msg of file.messageType ?? []) {
      visitMessage(pkg, '', msg);
    }
  }

  return { messages, enums, mapEntries };
}

function resolveCandidateName<T>(
  rawTypeName: string | undefined,
  enclosingFullProtoName: string,
  pkg: string,
  table: Map<string, T>,
): T | undefined {
  if (!rawTypeName) return undefined;
  if (rawTypeName.startsWith('.')) {
    const clean = rawTypeName.slice(1);
    return table.get(clean);
  }
  // Relative lookup from innermost enclosing message scope outward to package and root
  const parts = enclosingFullProtoName ? enclosingFullProtoName.split('.') : [];
  for (let i = parts.length; i >= 0; i--) {
    const scope = parts.slice(0, i).join('.');
    const candidate = scope ? `${scope}.${rawTypeName}` : rawTypeName;
    const hit = table.get(candidate);
    if (hit) return hit;
  }
  if (pkg) {
    const hit = table.get(`${pkg}.${rawTypeName}`);
    if (hit) return hit;
  }
  return table.get(rawTypeName);
}

interface ResolvedOneof {
  index: number;
  protoName: string;
  localName: string;
  emitProtoAlias: boolean;
  fields: ResolvedField[];
}

interface ResolvedField {
  number: number;
  name: string;
  localName: string;
  emitNameAlias: boolean;
  pascalName: string;
  storageProp: string;
  getterName: string;
  setterName: string;
  hasName?: string;
  shorthandMethods: string[];
  type: number;
  repeated: boolean;
  isMap: boolean;
  mapKeyType: number;
  mapValType: number;
  subMsgSymbol?: string;
  mapValMsgSymbol?: string;
  enumSymbol?: string;
  oneofLocalName?: string;
  oneofProtoName?: string;
  explicitPresence: boolean;
  hasCustomDefault: boolean;
  defaultExpr?: string;
  defaultIsBytes?: boolean;
}

function emitDefaultLiteralExpr(type: number, val: unknown, enumSymbol?: string): string {
  switch (type) {
    case ProtoScalarType.BOOL:
      return val ? 'true' : 'false';
    case ProtoScalarType.STRING:
      return JSON.stringify(String(val))
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
    case ProtoScalarType.BYTES:
      return `new globalThis.Uint8Array([${Array.from(val as Uint8Array).join(', ')}])`;
    case ProtoScalarType.FLOAT:
    case ProtoScalarType.DOUBLE: {
      const n = val as number;
      if (Object.is(n, -0)) return '-0';
      if (n === Number.POSITIVE_INFINITY) return 'globalThis.Infinity';
      if (n === Number.NEGATIVE_INFINITY) return '-globalThis.Infinity';
      if (Number.isNaN(n)) return 'globalThis.NaN';
      return String(n);
    }
    case ProtoScalarType.ENUM:
      return enumSymbol ? `(${String(val)} as ${enumSymbol})` : String(val);
    case ProtoScalarType.INT64:
    case ProtoScalarType.UINT64:
    case ProtoScalarType.SINT64:
    case ProtoScalarType.FIXED64:
    case ProtoScalarType.SFIXED64:
      return typeof val === 'bigint' ? `${val.toString()}n` : String(val);
    default:
      return String(val);
  }
}

function tsTypeForField(f: ResolvedField): string {
  if (f.isMap) {
    const valTs = tsTypeForField({
      ...f,
      isMap: false,
      repeated: false,
      type: f.mapValType,
      subMsgSymbol: f.mapValMsgSymbol,
      oneofLocalName: undefined,
      explicitPresence: false,
      hasCustomDefault: false,
    }).replace(' | null', '');
    return `{ [key: string]: ${valTs} }`;
  }
  let base: string;
  switch (f.type) {
    case ProtoScalarType.UINT64:
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT64:
    case ProtoScalarType.FIXED64:
    case ProtoScalarType.SFIXED64:
      base = '(number | bigint)';
      break;
    case ProtoScalarType.STRING:
      base = 'string';
      break;
    case ProtoScalarType.BOOL:
      base = 'boolean';
      break;
    case ProtoScalarType.BYTES:
      base = 'globalThis.Uint8Array';
      break;
    case ProtoScalarType.ENUM:
      base = f.enumSymbol ?? 'number';
      break;
    case ProtoScalarType.MESSAGE:
      base = f.subMsgSymbol ?? '{ [key: string]: any }';
      break;
    default:
      base = 'number';
      break;
  }
  if (f.repeated) return `${base}[]`;
  if (f.type === ProtoScalarType.MESSAGE) {
    return f.oneofLocalName ? `${base} | null | undefined` : `${base} | null`;
  }
  if (f.explicitPresence || f.oneofLocalName) {
    return f.hasCustomDefault ? base : `${base} | undefined`;
  }
  return base;
}

function tsSetterTypeForField(f: ResolvedField): string {
  const t = tsTypeForField(f);
  if ((f.explicitPresence || f.oneofLocalName) && f.hasCustomDefault) {
    return `${t} | undefined`;
  }
  return t;
}

function defaultValueExprForField(f: ResolvedField): string {
  if (f.isMap) return '{}';
  if (f.repeated) return '[]';
  if (f.hasCustomDefault && f.defaultExpr !== undefined) return f.defaultExpr;
  if (f.explicitPresence) return 'undefined';
  switch (f.type) {
    case ProtoScalarType.STRING:
      return "''";
    case ProtoScalarType.BOOL:
      return 'false';
    case ProtoScalarType.BYTES:
      return 'new globalThis.Uint8Array(0)';
    case ProtoScalarType.MESSAGE:
      return 'null';
    case ProtoScalarType.ENUM:
      return '0 as any';
    default:
      return '0';
  }
}

function schemaTypeString(f: { type: number; repeated: boolean; isMap: boolean }): string {
  if (f.isMap) return 'map';
  const suffix = f.repeated ? '[]' : '';
  switch (f.type) {
    case ProtoScalarType.UINT32:
      return `uint32${suffix}`;
    case ProtoScalarType.UINT64:
      return `uint64${suffix}`;
    case ProtoScalarType.INT32:
      return `int32${suffix}`;
    case ProtoScalarType.ENUM:
      return `enum${suffix}`;
    case ProtoScalarType.INT64:
      return `int64${suffix}`;
    case ProtoScalarType.SINT32:
      return `sint32${suffix}`;
    case ProtoScalarType.SINT64:
      return `sint64${suffix}`;
    case ProtoScalarType.FIXED32:
      return `fixed32${suffix}`;
    case ProtoScalarType.SFIXED32:
      return `sfixed32${suffix}`;
    case ProtoScalarType.FIXED64:
      return `fixed64${suffix}`;
    case ProtoScalarType.SFIXED64:
      return `sfixed64${suffix}`;
    case ProtoScalarType.FLOAT:
      return `float32${suffix}`;
    case ProtoScalarType.DOUBLE:
      return `float64${suffix}`;
    case ProtoScalarType.BOOL:
      return `bool${suffix}`;
    case ProtoScalarType.STRING:
      return `string${suffix}`;
    case ProtoScalarType.BYTES:
      return `bytes${suffix}`;
    case ProtoScalarType.MESSAGE:
      return `submsg${suffix}`;
    default:
      return `uint32${suffix}`;
  }
}

function mapWireType(type: number): number {
  switch (type) {
    case ProtoScalarType.UINT32:
    case ProtoScalarType.UINT64:
      return 0;
    case ProtoScalarType.INT32:
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.SINT64:
    case ProtoScalarType.ENUM:
      return 1;
    case ProtoScalarType.BOOL:
      return 2;
    case ProtoScalarType.FIXED32:
      return 4;
    case ProtoScalarType.FIXED64:
      return 5;
    case ProtoScalarType.SFIXED32:
      return 6;
    case ProtoScalarType.SFIXED64:
      return 7;
    case ProtoScalarType.FLOAT:
      return 8;
    case ProtoScalarType.DOUBLE:
      return 9;
    case ProtoScalarType.STRING:
      return 10;
    case ProtoScalarType.BYTES:
      return 11;
    case ProtoScalarType.MESSAGE:
      return 12;
    default:
      return 0;
  }
}

function emitMapPayload(
  type: number,
  subMsgSymbol: string | undefined,
  value: string,
  depthExpr = 'depth',
  visitingExpr = '__visiting',
): string {
  switch (type) {
    case ProtoScalarType.STRING:
      return `enc.writeRawStringPayload(${value});`;
    case ProtoScalarType.BYTES:
      return `enc.writeRawBytesPayload(${value});`;
    case ProtoScalarType.BOOL:
      return `enc.writeByte(${value} === true || globalThis.String(${value}) === 'true' ? 1 : 0);`;
    case ProtoScalarType.MESSAGE:
      return `enc.beginContainer(); if (${value}) encode${subMsgSymbol}(enc, ${value}, options, ${depthExpr} + 2, ${visitingExpr}); enc.endContainer();`;
    case ProtoScalarType.FLOAT:
      return `enc.writeRawFloat32(globalThis.Number(${value}));`;
    case ProtoScalarType.DOUBLE:
      return `enc.writeRawFloat64(globalThis.Number(${value}));`;
    case ProtoScalarType.FIXED32:
      return `enc.writeRawFixed32(globalThis.Number(${value}) >>> 0);`;
    case ProtoScalarType.SFIXED32:
      return `enc.writeRawFixed32(globalThis.Number(${value}) | 0);`;
    case ProtoScalarType.FIXED64:
    case ProtoScalarType.SFIXED64:
      return `enc.writeRawFixed64($ob.toBigInt64Input(${value}));`;
    case ProtoScalarType.INT32:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.ENUM:
      return `enc.writeRawVarint($ob.encodeZigZag(globalThis.Number(${value}) | 0));`;
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT64:
      return `enc.writeRawVarint($ob.encodeZigZag($ob.toBigInt64Input(${value})));`;
    case ProtoScalarType.UINT32:
      return `enc.writeRawVarint(globalThis.Number(${value}) >>> 0);`;
    default:
      return `enc.writeRawVarint($ob.toBigInt64Input(${value}));`;
  }
}

function emitFieldValueAccess(f: ResolvedField, objExpr: string): string {
  if (f.oneofLocalName) {
    const g = `((${objExpr} as any).${f.oneofLocalName} ?? ${f.oneofProtoName && f.oneofProtoName !== f.oneofLocalName ? `(${objExpr} as any).${f.oneofProtoName}` : 'undefined'})`;
    const ownFallback = f.emitNameAlias
      ? `(globalThis.Object.getOwnPropertyDescriptor(${objExpr}, ${JSON.stringify(f.localName)})?.value ?? globalThis.Object.getOwnPropertyDescriptor(${objExpr}, ${JSON.stringify(f.name)})?.value)`
      : `globalThis.Object.getOwnPropertyDescriptor(${objExpr}, ${JSON.stringify(f.localName)})?.value`;
    return `((${g} && typeof ${g} === 'object' && 'case' in ${g}) ? ((${g}.case === ${JSON.stringify(f.localName)} || ${g}.case === ${JSON.stringify(f.name)}) ? (${g}.value as any) : undefined) : ${ownFallback})`;
  }
  if (f.explicitPresence) {
    return f.emitNameAlias
      ? `(globalThis.Object.getOwnPropertyDescriptor(${objExpr}, ${JSON.stringify(f.localName)})?.value ?? globalThis.Object.getOwnPropertyDescriptor(${objExpr}, ${JSON.stringify(f.name)})?.value)`
      : `globalThis.Object.getOwnPropertyDescriptor(${objExpr}, ${JSON.stringify(f.localName)})?.value`;
  }
  return f.emitNameAlias
    ? `(${objExpr}.${f.localName} ?? ${objExpr}.${f.name})`
    : `${objExpr}.${f.localName}`;
}

interface LocalMessageMeta {
  fields: ResolvedField[];
  staticMinBytes: number;
  isLeaf: boolean;
  allChildrenAreLeaves: boolean;
  inlineFlatLeaf: boolean;
  needsDataView: boolean;
  needsEncodeView: boolean;
  needsStrWriter: boolean;
  smallScalar: {
    typicalMaxBytes: number;
    absMaxBytes: number;
    canInlineLoop: boolean;
  } | null;
}

function tagByteWidth(fieldNum: number): number {
  if (fieldNum <= 7) return 1;
  if (fieldNum <= 1023) return 2;
  if (fieldNum <= 33554431) return 4;
  return 9;
}

function computeLocalMessageMeta(fields: ResolvedField[]): LocalMessageMeta {
  let staticMinBytes = 0;
  let allSmallScalar = fields.length > 0;
  let typicalMaxBytes = 0;
  let absMaxBytes = 0;
  let allSmallTags = true;
  let isLeaf = true;
  let needsDataView = false;
  let needsStrWriter = false;
  let inlineFlatLeaf = fields.length > 0 && fields.length <= 12;

  for (const f of fields) {
    if (
      f.type === ProtoScalarType.MESSAGE ||
      (f.isMap && f.mapValType === ProtoScalarType.MESSAGE)
    ) {
      isLeaf = false;
    }
    if (!f.isMap && (f.type === ProtoScalarType.FLOAT || f.type === ProtoScalarType.DOUBLE)) {
      needsDataView = true;
    }
    if (!f.isMap && f.type === ProtoScalarType.STRING && f.number <= 1023) {
      needsStrWriter = true;
    }
    if (f.isMap || f.repeated || f.oneofLocalName || f.explicitPresence) {
      allSmallScalar = false;
      inlineFlatLeaf = false;
      continue;
    }
    const tw = tagByteWidth(f.number);
    if (f.number > 7) allSmallTags = false;
    if (f.number > 1023) inlineFlatLeaf = false;
    switch (f.type) {
      case ProtoScalarType.DOUBLE:
      case ProtoScalarType.FIXED64:
      case ProtoScalarType.SFIXED64:
        staticMinBytes += tw + 8;
        if (f.type === ProtoScalarType.DOUBLE) {
          typicalMaxBytes += tw + 8;
          absMaxBytes += tw + 8;
        } else {
          allSmallScalar = false;
        }
        break;
      case ProtoScalarType.FLOAT:
      case ProtoScalarType.FIXED32:
      case ProtoScalarType.SFIXED32:
        staticMinBytes += tw + 4;
        typicalMaxBytes += tw + 4;
        absMaxBytes += tw + 4;
        break;
      case ProtoScalarType.BOOL:
        staticMinBytes += tw;
        typicalMaxBytes += tw;
        absMaxBytes += tw;
        break;
      case ProtoScalarType.INT32:
      case ProtoScalarType.SINT32:
      case ProtoScalarType.ENUM:
      case ProtoScalarType.UINT32:
        staticMinBytes += tw + 1;
        typicalMaxBytes += tw + 4;
        absMaxBytes += tw + 9;
        break;
      case ProtoScalarType.INT64:
      case ProtoScalarType.SINT64:
      case ProtoScalarType.UINT64:
      case ProtoScalarType.STRING:
        staticMinBytes += tw + 1;
        allSmallScalar = false;
        break;
      case ProtoScalarType.BYTES:
        staticMinBytes += tw + 1;
        allSmallScalar = false;
        inlineFlatLeaf = false;
        break;
      default:
        allSmallScalar = false;
        inlineFlatLeaf = false;
        break;
    }
  }

  return {
    fields,
    staticMinBytes,
    isLeaf,
    allChildrenAreLeaves: isLeaf,
    inlineFlatLeaf: isLeaf && inlineFlatLeaf,
    needsDataView,
    needsEncodeView: needsDataView,
    needsStrWriter,
    smallScalar:
      allSmallScalar && absMaxBytes <= 127
        ? { typicalMaxBytes, absMaxBytes, canInlineLoop: allSmallTags }
        : null,
  };
}

function emitFlatTagCode(fieldNum: number, wireType: number): { bytes: number; code: string } {
  const tag = fieldNum * 16 + wireType;
  if (tag <= 127) {
    return { bytes: 1, code: `buf[p++] = ${(tag << 1) | 1};` };
  }
  const u16 = (tag << 2) | 2;
  return {
    bytes: 2,
    code: `buf[p++] = ${u16 & 0xff}; buf[p++] = ${(u16 >>> 8) & 0xff};`,
  };
}

function flatScalarMaxBytes(f: ResolvedField): number {
  if (f.isMap || f.repeated || f.number > 1023) return 0;
  const tw = f.number <= 7 ? 1 : 2;
  switch (f.type) {
    case ProtoScalarType.BOOL:
      return tw;
    case ProtoScalarType.FLOAT:
    case ProtoScalarType.FIXED32:
    case ProtoScalarType.SFIXED32:
      return tw + 4;
    case ProtoScalarType.DOUBLE:
    case ProtoScalarType.FIXED64:
    case ProtoScalarType.SFIXED64:
      return tw + 8;
    case ProtoScalarType.UINT32:
    case ProtoScalarType.UINT64:
    case ProtoScalarType.INT32:
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.SINT64:
    case ProtoScalarType.ENUM:
      return tw + 9;
    default:
      return 0;
  }
}

function emitFlatScalarWrite(
  f: ResolvedField,
  valExpr: string,
  indent: string,
  hasView: boolean,
  hasStrWriter: boolean,
): string {
  const num = f.number;
  const refresh =
    (hasView ? ' view = enc.rawView;' : '') +
    (hasStrWriter ? ' strWriter = enc.rawStrWriter;' : '');
  switch (f.type) {
    case ProtoScalarType.BOOL: {
      const fTag = (num << 4) | 2;
      const tTag = (num << 4) | 3;
      if (tTag <= 127) {
        return `${indent}buf[p++] = ${valExpr} ? ${(tTag << 1) | 1} : ${(fTag << 1) | 1};`;
      }
      const fu16 = (fTag << 2) | 2;
      const tu16 = (tTag << 2) | 2;
      return `${indent}{ const __bt = ${valExpr} ? ${tu16} : ${fu16}; buf[p++] = __bt & 0xff; buf[p++] = (__bt >>> 8) & 0xff; }`;
    }
    case ProtoScalarType.UINT32: {
      const tag = emitFlatTagCode(num, 0);
      return [
        `${indent}{`,
        `${indent}  const __iv = globalThis.Number(${valExpr} ?? 0) >>> 0;`,
        `${indent}  ${tag.code}`,
        `${indent}  if (__iv <= 127) {`,
        `${indent}    buf[p++] = (__iv << 1) | 1;`,
        `${indent}  } else if (__iv <= 16383) {`,
        `${indent}    const __u16 = (__iv << 2) | 2;`,
        `${indent}    buf[p++] = __u16 & 0xff;`,
        `${indent}    buf[p++] = (__u16 >>> 8) & 0xff;`,
        `${indent}  } else if (__iv <= 536870911) {`,
        `${indent}    const __w32 = ((__iv << 3) | 4) >>> 0;`,
        `${indent}    buf[p++] = __w32 & 0xff;`,
        `${indent}    buf[p++] = (__w32 >>> 8) & 0xff;`,
        `${indent}    buf[p++] = (__w32 >>> 16) & 0xff;`,
        `${indent}    buf[p++] = (__w32 >>> 24) & 0xff;`,
        `${indent}  } else {`,
        `${indent}    buf[p++] = 0;`,
        `${indent}    buf[p++] = __iv & 0xff;`,
        `${indent}    buf[p++] = (__iv >>> 8) & 0xff;`,
        `${indent}    buf[p++] = (__iv >>> 16) & 0xff;`,
        `${indent}    buf[p++] = (__iv >>> 24) & 0xff;`,
        `${indent}    buf[p++] = 0; buf[p++] = 0; buf[p++] = 0; buf[p++] = 0;`,
        `${indent}  }`,
        `${indent}}`,
      ].join('\n');
    }
    case ProtoScalarType.UINT64: {
      const tag = emitFlatTagCode(num, 0);
      return [
        `${indent}{`,
        `${indent}  const __v64 = ${valExpr} ?? 0;`,
        `${indent}  ${tag.code}`,
        `${indent}  if (typeof __v64 === 'number' && __v64 >= 0 && __v64 <= 9007199254740991) {`,
        `${indent}    if (__v64 <= 536870911) {`,
        `${indent}      const __iv = __v64 >>> 0;`,
        `${indent}      if (__iv <= 127) {`,
        `${indent}        buf[p++] = (__iv << 1) | 1;`,
        `${indent}      } else if (__iv <= 16383) {`,
        `${indent}        const __u16 = (__iv << 2) | 2;`,
        `${indent}        buf[p++] = __u16 & 0xff;`,
        `${indent}        buf[p++] = (__u16 >>> 8) & 0xff;`,
        `${indent}      } else {`,
        `${indent}        const __w32 = ((__iv << 3) | 4) >>> 0;`,
        `${indent}        buf[p++] = __w32 & 0xff;`,
        `${indent}        buf[p++] = (__w32 >>> 8) & 0xff;`,
        `${indent}        buf[p++] = (__w32 >>> 16) & 0xff;`,
        `${indent}        buf[p++] = (__w32 >>> 24) & 0xff;`,
        `${indent}      }`,
        `${indent}    } else {`,
        `${indent}      const __lo = __v64 >>> 0;`,
        `${indent}      const __hi = globalThis.Math.floor(__v64 / 0x100000000) >>> 0;`,
        `${indent}      buf[p++] = 0;`,
        `${indent}      buf[p++] = __lo & 0xff;`,
        `${indent}      buf[p++] = (__lo >>> 8) & 0xff;`,
        `${indent}      buf[p++] = (__lo >>> 16) & 0xff;`,
        `${indent}      buf[p++] = (__lo >>> 24) & 0xff;`,
        `${indent}      buf[p++] = __hi & 0xff;`,
        `${indent}      buf[p++] = (__hi >>> 8) & 0xff;`,
        `${indent}      buf[p++] = (__hi >>> 16) & 0xff;`,
        `${indent}      buf[p++] = (__hi >>> 24) & 0xff;`,
        `${indent}    }`,
        `${indent}  } else {`,
        `${indent}    p = $ob.writeVarintAt(buf, p, __v64 as any);`,
        `${indent}  }`,
        `${indent}}`,
      ].join('\n');
    }
    case ProtoScalarType.INT32:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.ENUM: {
      const tag = emitFlatTagCode(num, 1);
      return [
        `${indent}{`,
        `${indent}  const __si = globalThis.Number(${valExpr} ?? 0) | 0;`,
        `${indent}  const __iv = ((__si << 1) ^ (__si >> 31)) >>> 0;`,
        `${indent}  ${tag.code}`,
        `${indent}  if (__iv <= 127) {`,
        `${indent}    buf[p++] = (__iv << 1) | 1;`,
        `${indent}  } else if (__iv <= 16383) {`,
        `${indent}    const __u16 = (__iv << 2) | 2;`,
        `${indent}    buf[p++] = __u16 & 0xff;`,
        `${indent}    buf[p++] = (__u16 >>> 8) & 0xff;`,
        `${indent}  } else if (__iv <= 536870911) {`,
        `${indent}    const __w32 = ((__iv << 3) | 4) >>> 0;`,
        `${indent}    buf[p++] = __w32 & 0xff;`,
        `${indent}    buf[p++] = (__w32 >>> 8) & 0xff;`,
        `${indent}    buf[p++] = (__w32 >>> 16) & 0xff;`,
        `${indent}    buf[p++] = (__w32 >>> 24) & 0xff;`,
        `${indent}  } else {`,
        `${indent}    buf[p++] = 0;`,
        `${indent}    buf[p++] = __iv & 0xff;`,
        `${indent}    buf[p++] = (__iv >>> 8) & 0xff;`,
        `${indent}    buf[p++] = (__iv >>> 16) & 0xff;`,
        `${indent}    buf[p++] = (__iv >>> 24) & 0xff;`,
        `${indent}    buf[p++] = 0; buf[p++] = 0; buf[p++] = 0; buf[p++] = 0;`,
        `${indent}  }`,
        `${indent}}`,
      ].join('\n');
    }
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT64: {
      const tag = emitFlatTagCode(num, 1);
      return [
        `${indent}{`,
        `${indent}  const __v64 = ${valExpr} ?? 0;`,
        `${indent}  ${tag.code}`,
        `${indent}  if (typeof __v64 === 'number' && __v64 >= -4503599627370496 && __v64 <= 4503599627370495) {`,
        `${indent}    const __t = globalThis.Math.trunc(__v64);`,
        `${indent}    if (__t >= -268435456 && __t <= 268435455) {`,
        `${indent}      const __si = __t | 0;`,
        `${indent}      const __iv = ((__si << 1) ^ (__si >> 31)) >>> 0;`,
        `${indent}      if (__iv <= 127) {`,
        `${indent}        buf[p++] = (__iv << 1) | 1;`,
        `${indent}      } else if (__iv <= 16383) {`,
        `${indent}        const __u16 = (__iv << 2) | 2;`,
        `${indent}        buf[p++] = __u16 & 0xff;`,
        `${indent}        buf[p++] = (__u16 >>> 8) & 0xff;`,
        `${indent}      } else {`,
        `${indent}        const __w32 = ((__iv << 3) | 4) >>> 0;`,
        `${indent}        buf[p++] = __w32 & 0xff;`,
        `${indent}        buf[p++] = (__w32 >>> 8) & 0xff;`,
        `${indent}        buf[p++] = (__w32 >>> 16) & 0xff;`,
        `${indent}        buf[p++] = (__w32 >>> 24) & 0xff;`,
        `${indent}      }`,
        `${indent}    } else {`,
        `${indent}      const __zz = __t >= 0 ? __t * 2 : -__t * 2 - 1;`,
        `${indent}      const __lo = __zz >>> 0;`,
        `${indent}      const __hi = globalThis.Math.floor(__zz / 0x100000000) >>> 0;`,
        `${indent}      buf[p++] = 0;`,
        `${indent}      buf[p++] = __lo & 0xff;`,
        `${indent}      buf[p++] = (__lo >>> 8) & 0xff;`,
        `${indent}      buf[p++] = (__lo >>> 16) & 0xff;`,
        `${indent}      buf[p++] = (__lo >>> 24) & 0xff;`,
        `${indent}      buf[p++] = __hi & 0xff;`,
        `${indent}      buf[p++] = (__hi >>> 8) & 0xff;`,
        `${indent}      buf[p++] = (__hi >>> 16) & 0xff;`,
        `${indent}      buf[p++] = (__hi >>> 24) & 0xff;`,
        `${indent}    }`,
        `${indent}  } else {`,
        `${indent}    p = $ob.writeVarintAt(buf, p, $ob.encodeZigZagNumber(__v64 as any));`,
        `${indent}  }`,
        `${indent}}`,
      ].join('\n');
    }
    case ProtoScalarType.FLOAT: {
      const tag = emitFlatTagCode(num, 8);
      return [
        `${indent}${tag.code}`,
        `${indent}view.setFloat32(p, ${valExpr} ?? 0, true);`,
        `${indent}p += 4;`,
      ].join('\n');
    }
    case ProtoScalarType.DOUBLE: {
      const tag = emitFlatTagCode(num, 9);
      return [
        `${indent}${tag.code}`,
        `${indent}view.setFloat64(p, ${valExpr} ?? 0, true);`,
        `${indent}p += 8;`,
      ].join('\n');
    }
    case ProtoScalarType.FIXED32: {
      const tag = emitFlatTagCode(num, 4);
      return [
        `${indent}{`,
        `${indent}  const __u = globalThis.Number(${valExpr} ?? 0) >>> 0;`,
        `${indent}  ${tag.code}`,
        `${indent}  buf[p++] = __u & 0xff;`,
        `${indent}  buf[p++] = (__u >>> 8) & 0xff;`,
        `${indent}  buf[p++] = (__u >>> 16) & 0xff;`,
        `${indent}  buf[p++] = (__u >>> 24) & 0xff;`,
        `${indent}}`,
      ].join('\n');
    }
    case ProtoScalarType.SFIXED32: {
      const tag = emitFlatTagCode(num, 6);
      return [
        `${indent}{`,
        `${indent}  const __u = (globalThis.Number(${valExpr} ?? 0) | 0) >>> 0;`,
        `${indent}  ${tag.code}`,
        `${indent}  buf[p++] = __u & 0xff;`,
        `${indent}  buf[p++] = (__u >>> 8) & 0xff;`,
        `${indent}  buf[p++] = (__u >>> 16) & 0xff;`,
        `${indent}  buf[p++] = (__u >>> 24) & 0xff;`,
        `${indent}}`,
      ].join('\n');
    }
    case ProtoScalarType.FIXED64: {
      const tag = emitFlatTagCode(num, 5);
      return [
        `${indent}{`,
        `${indent}  const __v64 = ${valExpr} ?? 0;`,
        `${indent}  ${tag.code}`,
        `${indent}  if (typeof __v64 === 'number' && __v64 >= 0 && __v64 <= 9007199254740991) {`,
        `${indent}    const __t = globalThis.Math.trunc(__v64);`,
        `${indent}    const __lo = __t >>> 0;`,
        `${indent}    const __hi = globalThis.Math.floor(__t / 0x100000000) >>> 0;`,
        `${indent}    buf[p++] = __lo & 0xff; buf[p++] = (__lo >>> 8) & 0xff; buf[p++] = (__lo >>> 16) & 0xff; buf[p++] = (__lo >>> 24) & 0xff;`,
        `${indent}    buf[p++] = __hi & 0xff; buf[p++] = (__hi >>> 8) & 0xff; buf[p++] = (__hi >>> 16) & 0xff; buf[p++] = (__hi >>> 24) & 0xff;`,
        `${indent}  } else {`,
        `${indent}    enc.setPos(p); enc.writeRawFixed64(__v64 as any); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
        `${indent}  }`,
        `${indent}}`,
      ].join('\n');
    }
    case ProtoScalarType.SFIXED64: {
      const tag = emitFlatTagCode(num, 7);
      return [
        `${indent}{`,
        `${indent}  const __v64 = ${valExpr} ?? 0;`,
        `${indent}  ${tag.code}`,
        `${indent}  if (typeof __v64 === 'number' && __v64 >= -9007199254740991 && __v64 <= 9007199254740991) {`,
        `${indent}    const __t = globalThis.Math.trunc(__v64);`,
        `${indent}    const __lo = __t >>> 0;`,
        `${indent}    const __hi = globalThis.Math.floor(__t / 0x100000000) | 0;`,
        `${indent}    buf[p++] = __lo & 0xff; buf[p++] = (__lo >>> 8) & 0xff; buf[p++] = (__lo >>> 16) & 0xff; buf[p++] = (__lo >>> 24) & 0xff;`,
        `${indent}    buf[p++] = __hi & 0xff; buf[p++] = (__hi >>> 8) & 0xff; buf[p++] = (__hi >>> 16) & 0xff; buf[p++] = (__hi >>> 24) & 0xff;`,
        `${indent}  } else {`,
        `${indent}    enc.setPos(p); enc.writeRawFixed64(__v64 as any); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
        `${indent}  }`,
        `${indent}}`,
      ].join('\n');
    }
    default:
      return '';
  }
}

function emitFlatStringWrite(
  fieldNum: number,
  strExpr: string,
  indent: string,
  hasView: boolean,
  hasStrWriter: boolean,
  alreadyLocalVar = false,
): string {
  const tag = emitFlatTagCode(fieldNum, 10);
  const refresh =
    (hasView ? ' view = enc.rawView;' : '') +
    (hasStrWriter ? ' strWriter = enc.rawStrWriter;' : '');
  const sVar = alreadyLocalVar ? strExpr : '__s';
  const bindLine = alreadyLocalVar ? [] : [`${indent}  const __s = ${strExpr};`];
  return [
    `${indent}{`,
    ...bindLine,
    `${indent}  const __sn = ${sVar}.length;`,
    `${indent}  if (__sn === 0) {`,
    `${indent}    if (p + ${tag.bytes + 1} > buf.length) { enc.setPos(p); enc.ensureCapacity(${tag.bytes + 1}); buf = enc.rawBuf;${refresh} }`,
    `${indent}    ${tag.code}`,
    `${indent}    buf[p++] = 1;`,
    `${indent}  } else if (__sn <= 16) {`,
    `${indent}    if (p + ${tag.bytes + 1} + __sn > buf.length) { enc.setPos(p); enc.ensureCapacity(${tag.bytes + 1} + __sn * 3); buf = enc.rawBuf;${refresh} }`,
    `${indent}    ${tag.code}`,
    `${indent}    const __base = p + 1;`,
    `${indent}    let __i = 0;`,
    `${indent}    for (; __i < __sn; __i++) {`,
    `${indent}      const __c = ${sVar}.charCodeAt(__i);`,
    `${indent}      if (__c >= 0x80) break;`,
    `${indent}      buf[__base + __i] = __c;`,
    `${indent}    }`,
    `${indent}    if (__i === __sn) {`,
    `${indent}      buf[p] = (__sn << 1) | 1;`,
    `${indent}      p = __base + __sn;`,
    `${indent}    } else {`,
    `${indent}      enc.setPos(p);`,
    `${indent}      enc.writeRawStringPayload(${sVar});`,
    `${indent}      buf = enc.rawBuf;${refresh}`,
    `${indent}      p = enc.rawPos;`,
    `${indent}    }`,
    ...(hasStrWriter
      ? [
          `${indent}  } else if (__sn <= 42 && strWriter !== null) {`,
          `${indent}    if (p + ${tag.bytes + 1} + __sn * 3 > buf.length) { enc.setPos(p); enc.ensureCapacity(${tag.bytes + 1} + __sn * 3); buf = enc.rawBuf;${refresh} }`,
          `${indent}    ${tag.code}`,
          `${indent}    const __w = strWriter!(${sVar}, p + 1);`,
          `${indent}    buf[p] = (__w << 1) | 1;`,
          `${indent}    p += 1 + __w;`,
        ]
      : []),
    `${indent}  } else {`,
    `${indent}    if (p + ${tag.bytes} > buf.length) { enc.setPos(p); enc.ensureCapacity(${tag.bytes}); buf = enc.rawBuf;${refresh} }`,
    `${indent}    ${tag.code}`,
    `${indent}    enc.setPos(p);`,
    `${indent}    enc.writeRawStringPayload(${sVar});`,
    `${indent}    buf = enc.rawBuf;${refresh}`,
    `${indent}    p = enc.rawPos;`,
    `${indent}  }`,
    `${indent}}`,
  ].join('\n');
}

function emitInlineFlatLeafBody(
  subMeta: LocalMessageMeta,
  objVar: string,
  preloadedStrings: Map<number, string>,
  indent: string,
  hasView: boolean,
  hasStrWriter: boolean,
): string {
  const out: string[] = [];
  const refresh =
    (hasView ? ' view = enc.rawView;' : '') +
    (hasStrWriter ? ' strWriter = enc.rawStrWriter;' : '');
  const fields = subMeta.fields;
  let i = 0;
  while (i < fields.length) {
    const f = fields[i]!;
    const maxB = flatScalarMaxBytes(f);
    if (maxB > 0) {
      let runMax = maxB;
      let j = i + 1;
      while (j < fields.length) {
        const mb = flatScalarMaxBytes(fields[j]!);
        if (mb === 0) break;
        runMax += mb;
        j++;
      }
      out.push(
        `${indent}if (p + ${runMax} > buf.length) { enc.setPos(p); enc.ensureCapacity(${runMax}); buf = enc.rawBuf;${refresh} }`,
      );
      for (let k = i; k < j; k++) {
        const sf = fields[k]!;
        out.push(
          emitFlatScalarWrite(sf, emitFieldValueAccess(sf, objVar), indent, hasView, hasStrWriter),
        );
      }
      i = j;
      continue;
    }
    if (f.type === ProtoScalarType.STRING) {
      const preVar = preloadedStrings.get(f.number);
      if (preVar !== undefined) {
        out.push(emitFlatStringWrite(f.number, preVar, indent, hasView, hasStrWriter, true));
      } else {
        out.push(
          emitFlatStringWrite(
            f.number,
            `${emitFieldValueAccess(f, objVar)} ?? ''`,
            indent,
            hasView,
            hasStrWriter,
            false,
          ),
        );
      }
    }
    i++;
  }
  out.push(
    `${indent}if (__writeUnknown) {`,
    `${indent}  const __unk = (${objVar} as any).$unknown;`,
    `${indent}  if (__unk !== undefined && globalThis.Array.isArray(__unk)) {`,
    `${indent}    enc.setPos(p);`,
    `${indent}    for (let __ui = 0; __ui < __unk.length; __ui++) {`,
    `${indent}      const __uf = __unk[__ui] as $ob.UnknownField;`,
    `${indent}      enc.writeTag(__uf.no, __uf.wireType);`,
    `${indent}      enc.writeRaw(__uf.data);`,
    `${indent}    }`,
    `${indent}    buf = enc.rawBuf;${refresh}`,
    `${indent}    p = enc.rawPos;`,
    `${indent}  }`,
    `${indent}}`,
  );
  return out.join('\n');
}

function emitFlatEncodeFields(
  fields: ResolvedField[],
  msgMeta: LocalMessageMeta,
  localMeta: Map<string, LocalMessageMeta>,
  indent: string,
  hasView: boolean,
  hasStrWriter: boolean,
): string {
  const out: string[] = [];
  const refresh =
    (hasView ? ' view = enc.rawView;' : '') +
    (hasStrWriter ? ' strWriter = enc.rawStrWriter;' : '');
  const allChildrenAreLeaves = msgMeta.allChildrenAreLeaves;

  const emitChildCycleCheck = (childExpr: string, ci: string): string => {
    if (allChildrenAreLeaves) {
      return `${ci}if ((${childExpr} as unknown) === (msg as unknown) || (depth > 0 && (visiting !== undefined ? visiting.has(${childExpr}) : enc.hasVisit(${childExpr})))) throw new globalThis.Error('omnibuf: cyclic message reference detected during encoding');`;
    }
    return `${ci}if (visiting !== undefined ? visiting.has(${childExpr}) : enc.hasVisit(${childExpr})) throw new globalThis.Error('omnibuf: cyclic message reference detected during encoding');`;
  };

  let idx = 0;
  while (idx < fields.length) {
    const f = fields[idx]!;
    const maxB = flatScalarMaxBytes(f);
    if (maxB > 0) {
      let runMax = maxB;
      let j = idx + 1;
      while (j < fields.length) {
        const mb = flatScalarMaxBytes(fields[j]!);
        if (mb === 0) break;
        runMax += mb;
        j++;
      }
      out.push(
        `${indent}if (p + ${runMax} > buf.length) { enc.setPos(p); enc.ensureCapacity(${runMax}); buf = enc.rawBuf;${refresh} }`,
      );
      for (let k = idx; k < j; k++) {
        const sf = fields[k]!;
        const rawAccess = emitFieldValueAccess(sf, 'msg');
        if (sf.oneofLocalName || sf.explicitPresence) {
          out.push(
            `${indent}{`,
            `${indent}  const __v = ${rawAccess};`,
            `${indent}  if (__v !== undefined && __v !== null) {`,
            emitFlatScalarWrite(sf, '__v', `${indent}    `, hasView, hasStrWriter),
            `${indent}  }`,
            `${indent}}`,
          );
        } else {
          out.push(emitFlatScalarWrite(sf, rawAccess, indent, hasView, hasStrWriter));
        }
      }
      idx = j;
      continue;
    }

    const rawAccess = emitFieldValueAccess(f, 'msg');

    // Flat STRING field (plain, optional, or oneof)
    if (!f.isMap && !f.repeated && f.type === ProtoScalarType.STRING && f.number <= 1023) {
      if (f.oneofLocalName || f.explicitPresence) {
        out.push(
          `${indent}{`,
          `${indent}  const __v = ${rawAccess};`,
          `${indent}  if (__v !== undefined && __v !== null) {`,
          emitFlatStringWrite(f.number, '__v', `${indent}    `, hasView, hasStrWriter, true),
          `${indent}  }`,
          `${indent}}`,
        );
      } else {
        out.push(
          emitFlatStringWrite(f.number, `${rawAccess} ?? ''`, indent, hasView, hasStrWriter, false),
        );
      }
      idx++;
      continue;
    }

    // Flat repeated STRING fast path
    if (!f.isMap && f.repeated && f.type === ProtoScalarType.STRING && f.number <= 1023) {
      const tag = emitFlatTagCode(f.number, 13);
      out.push(
        `${indent}{`,
        `${indent}  if (depth + 1 > $ob.MaxNestingDepth) throw new globalThis.Error(\`omnibuf: encoding nesting depth \${depth + 1} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`);`,
        `${indent}  const __arr = ${rawAccess} ?? [];`,
        `${indent}  const __cnt = __arr.length;`,
        `${indent}  if (__cnt <= 127) {`,
        `${indent}    let __useFast = true;`,
        `${indent}    if (__cnt > 16) {`,
        `${indent}      let __minB = 2 + __cnt;`,
        `${indent}      for (let __i = 0; __i < __cnt; __i++) { __minB += __arr[__i]!.length; if (__minB > 16383) { __useFast = false; break; } }`,
        `${indent}    }`,
        `${indent}    if (__useFast) {`,
        `${indent}      if (p + ${tag.bytes + 4} > buf.length) { enc.setPos(p); enc.ensureCapacity(${tag.bytes + 4}); buf = enc.rawBuf;${refresh} }`,
        `${indent}      ${tag.code}`,
        `${indent}      const __lp = p;`,
        `${indent}      p += 2;`,
        `${indent}      buf[p++] = 10;`,
        `${indent}      buf[p++] = (__cnt << 1) | 1;`,
        `${indent}      for (let __i = 0; __i < __cnt; __i++) {`,
        `${indent}        const __s = __arr[__i]!;`,
        `${indent}        const __sn = __s.length;`,
        `${indent}        if (__sn === 0) {`,
        `${indent}          if (p >= buf.length) { enc.setPos(p); enc.ensureCapacity(1); buf = enc.rawBuf;${refresh} }`,
        `${indent}          buf[p++] = 1;`,
        `${indent}        } else if (__sn <= 16) {`,
        `${indent}          if (p + 1 + __sn > buf.length) { enc.setPos(p); enc.ensureCapacity(1 + __sn * 3); buf = enc.rawBuf;${refresh} }`,
        `${indent}          const __base = p + 1;`,
        `${indent}          let __j = 0;`,
        `${indent}          for (; __j < __sn; __j++) { const __c = __s.charCodeAt(__j); if (__c >= 0x80) break; buf[__base + __j] = __c; }`,
        `${indent}          if (__j === __sn) {`,
        `${indent}            buf[p] = (__sn << 1) | 1;`,
        `${indent}            p = __base + __sn;`,
        `${indent}          } else {`,
        `${indent}            enc.setPos(p); enc.writeRawStringPayload(__s); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
        `${indent}          }`,
        ...(hasStrWriter
          ? [
              `${indent}        } else if (__sn <= 42 && strWriter !== null) {`,
              `${indent}          if (p + 1 + __sn * 3 > buf.length) { enc.setPos(p); enc.ensureCapacity(1 + __sn * 3); buf = enc.rawBuf;${refresh} }`,
              `${indent}          const __w = strWriter!(__s, p + 1);`,
              `${indent}          buf[p] = (__w << 1) | 1;`,
              `${indent}          p += 1 + __w;`,
            ]
          : []),
        `${indent}        } else {`,
        `${indent}          enc.setPos(p); enc.writeRawStringPayload(__s); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
        `${indent}        }`,
        `${indent}      }`,
        `${indent}      const __sl = p - __lp - 2;`,
        `${indent}      if (__sl <= 16383) {`,
        `${indent}        const __u16 = (__sl << 2) | 2;`,
        `${indent}        buf[__lp] = __u16 & 0xff;`,
        `${indent}        buf[__lp + 1] = (__u16 >>> 8) & 0xff;`,
        `${indent}      } else {`,
        `${indent}        enc.setPos(p); enc.patchContainerLen(__lp, 2); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
        `${indent}      }`,
        `${indent}    } else {`,
        `${indent}      enc.setPos(p); enc.writeStringArr(${f.number}, __arr); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
        `${indent}    }`,
        `${indent}  } else {`,
        `${indent}    enc.setPos(p); enc.writeStringArr(${f.number}, __arr); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
        `${indent}  }`,
        `${indent}}`,
      );
      idx++;
      continue;
    }

    // Flat repeated UINT32 fast path
    if (!f.isMap && f.repeated && f.type === ProtoScalarType.UINT32 && f.number <= 1023) {
      const tag = emitFlatTagCode(f.number, 13);
      out.push(
        `${indent}{`,
        `${indent}  if (depth + 1 > $ob.MaxNestingDepth) throw new globalThis.Error(\`omnibuf: encoding nesting depth \${depth + 1} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`);`,
        `${indent}  const __arr = ${rawAccess} ?? [];`,
        `${indent}  const __cnt = __arr.length;`,
        `${indent}  if (__cnt <= 127) {`,
        `${indent}    const __maxB = ${tag.bytes + 4} + __cnt * 9;`,
        `${indent}    if (p + __maxB > buf.length) { enc.setPos(p); enc.ensureCapacity(__maxB); buf = enc.rawBuf;${refresh} }`,
        `${indent}    ${tag.code}`,
        `${indent}    const __lp = p;`,
        `${indent}    p += 2;`,
        `${indent}    buf[p++] = 0;`,
        `${indent}    buf[p++] = (__cnt << 1) | 1;`,
        `${indent}    for (let __i = 0; __i < __cnt; __i++) {`,
        `${indent}      const __iv = __arr[__i]! >>> 0;`,
        `${indent}      if (__iv <= 127) {`,
        `${indent}        buf[p++] = (__iv << 1) | 1;`,
        `${indent}      } else if (__iv <= 16383) {`,
        `${indent}        const __u16 = (__iv << 2) | 2;`,
        `${indent}        buf[p++] = __u16 & 0xff; buf[p++] = (__u16 >>> 8) & 0xff;`,
        `${indent}      } else if (__iv <= 536870911) {`,
        `${indent}        const __w32 = ((__iv << 3) | 4) >>> 0;`,
        `${indent}        buf[p++] = __w32 & 0xff; buf[p++] = (__w32 >>> 8) & 0xff; buf[p++] = (__w32 >>> 16) & 0xff; buf[p++] = (__w32 >>> 24) & 0xff;`,
        `${indent}      } else {`,
        `${indent}        buf[p++] = 0; buf[p++] = __iv & 0xff; buf[p++] = (__iv >>> 8) & 0xff; buf[p++] = (__iv >>> 16) & 0xff; buf[p++] = (__iv >>> 24) & 0xff; buf[p++] = 0; buf[p++] = 0; buf[p++] = 0; buf[p++] = 0;`,
        `${indent}      }`,
        `${indent}    }`,
        `${indent}    const __u16 = ((p - __lp - 2) << 2) | 2;`,
        `${indent}    buf[__lp] = __u16 & 0xff;`,
        `${indent}    buf[__lp + 1] = (__u16 >>> 8) & 0xff;`,
        `${indent}  } else {`,
        `${indent}    enc.setPos(p); enc.writeUint32Arr(${f.number}, __arr); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
        `${indent}  }`,
        `${indent}}`,
      );
      idx++;
      continue;
    }

    // Flat singular inlineFlatLeaf MESSAGE (plain or oneof)
    if (
      !f.isMap &&
      !f.repeated &&
      f.type === ProtoScalarType.MESSAGE &&
      f.number <= 1023 &&
      f.subMsgSymbol &&
      localMeta.get(f.subMsgSymbol)?.inlineFlatLeaf
    ) {
      const subMeta = localMeta.get(f.subMsgSymbol)!;
      const tag = emitFlatTagCode(f.number, 12);
      const strFields = subMeta.fields.filter((sf) => sf.type === ProtoScalarType.STRING);
      const preloaded = new Map<number, string>();
      const preloadLines: string[] = [];
      const lenTerms: string[] = [String(subMeta.staticMinBytes)];
      strFields.forEach((sf, si) => {
        const vn = `__ls${si}`;
        preloaded.set(sf.number, vn);
        preloadLines.push(
          `${indent}    const ${vn} = (${emitFieldValueAccess(sf, '__subVal')} ?? '') as string;`,
        );
        lenTerms.push(`${vn}.length`);
      });
      const inlineBody = emitInlineFlatLeafBody(
        subMeta,
        '__subVal',
        preloaded,
        `${indent}    `,
        hasView,
        hasStrWriter,
      );
      out.push(
        `${indent}{`,
        `${indent}  const __subVal = ${rawAccess};`,
        `${indent}  if (__subVal !== null && __subVal !== undefined) {`,
        `${indent}    if (depth + 1 > $ob.MaxNestingDepth) throw new globalThis.Error(\`omnibuf: encoding nesting depth \${depth + 1} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`);`,
        emitChildCycleCheck('__subVal', `${indent}    `),
        ...preloadLines,
        `${indent}    const __minSub = ${lenTerms.join(' + ')};`,
        `${indent}    const __subRes: 2 | 4 = __minSub > 16383 ? 4 : 2;`,
        `${indent}    const __need = __subRes === 4 ? ${tag.bytes + 4} + __minSub + 64 : ${tag.bytes + 2};`,
        `${indent}    if (p + __need > buf.length) { enc.setPos(p); enc.ensureCapacity(__need); buf = enc.rawBuf;${refresh} }`,
        `${indent}    ${tag.code}`,
        `${indent}    const __lp = p;`,
        `${indent}    p += __subRes;`,
        inlineBody,
        `${indent}    const __sl = p - __lp - __subRes;`,
        `${indent}    if (__subRes === 2) {`,
        `${indent}      if (__sl <= 16383) {`,
        `${indent}        const __u16 = (__sl << 2) | 2;`,
        `${indent}        buf[__lp] = __u16 & 0xff;`,
        `${indent}        buf[__lp + 1] = (__u16 >>> 8) & 0xff;`,
        `${indent}      } else {`,
        `${indent}        enc.setPos(p); enc.patchContainerLen(__lp, 2); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
        `${indent}      }`,
        `${indent}    } else if (__sl > 16383 && __sl <= 536870911) {`,
        `${indent}      const __w32 = ((__sl << 3) | 4) >>> 0;`,
        `${indent}      buf[__lp] = __w32 & 0xff; buf[__lp + 1] = (__w32 >>> 8) & 0xff; buf[__lp + 2] = (__w32 >>> 16) & 0xff; buf[__lp + 3] = (__w32 >>> 24) & 0xff;`,
        `${indent}    } else {`,
        `${indent}      enc.setPos(p); enc.patchContainerLen(__lp, 4); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
        `${indent}    }`,
        `${indent}  }`,
        `${indent}}`,
      );
      idx++;
      continue;
    }

    // Flat repeated inlineFlatLeaf MESSAGE (when not already smallScalar.canInlineLoop)
    if (
      !f.isMap &&
      f.repeated &&
      f.type === ProtoScalarType.MESSAGE &&
      f.number <= 1023 &&
      f.subMsgSymbol
    ) {
      const subMeta = localMeta.get(f.subMsgSymbol);
      if (subMeta && subMeta.inlineFlatLeaf && !subMeta.smallScalar?.canInlineLoop) {
        const tag = emitFlatTagCode(f.number, 13);
        const strFields = subMeta.fields.filter((sf) => sf.type === ProtoScalarType.STRING);
        const preloaded = new Map<number, string>();
        const elemPreloadLines: string[] = [];
        const elemLenTerms: string[] = [String(subMeta.staticMinBytes)];
        const scanLenTerms: string[] = [];
        strFields.forEach((sf, si) => {
          const vn = `__es${si}`;
          preloaded.set(sf.number, vn);
          const acc = emitFieldValueAccess(sf, '__item');
          elemPreloadLines.push(`${indent}      const ${vn} = (${acc} ?? '') as string;`);
          elemLenTerms.push(`${vn}.length`);
          scanLenTerms.push(`((${acc})?.length ?? 0)`);
        });
        const inlineBody = emitInlineFlatLeafBody(
          subMeta,
          '__item',
          preloaded,
          `${indent}      `,
          hasView,
          hasStrWriter,
        );
        const staticElemMin = 2 + subMeta.staticMinBytes;
        const scanLines =
          scanLenTerms.length > 0
            ? [
                `${indent}  let __arrMin = 6 + __arrLen * ${staticElemMin};`,
                `${indent}  if (__arrMin <= 16383) {`,
                `${indent}    for (let __i = 0; __i < __arrLen; __i++) {`,
                `${indent}      const __item = __arr[__i];`,
                `${indent}      if (__item !== null && __item !== undefined) {`,
                `${indent}        __arrMin += ${scanLenTerms.join(' + ')};`,
                `${indent}        if (__arrMin > 16383) break;`,
                `${indent}      }`,
                `${indent}    }`,
                `${indent}  }`,
              ]
            : [`${indent}  const __arrMin = 6 + __arrLen * ${staticElemMin};`];
        out.push(
          `${indent}{`,
          `${indent}  if (depth + 1 > $ob.MaxNestingDepth) throw new globalThis.Error(\`omnibuf: encoding nesting depth \${depth + 1} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`);`,
          `${indent}  const __arr = ${rawAccess} ?? [];`,
          `${indent}  const __arrLen = __arr.length;`,
          `${indent}  if (__arrLen > 0 && depth + 2 > $ob.MaxNestingDepth) throw new globalThis.Error(\`omnibuf: encoding nesting depth \${depth + 2} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`);`,
          ...scanLines,
          `${indent}  const __arrRes: 2 | 4 = __arrMin > 16383 ? 4 : 2;`,
          `${indent}  const __hdrNeed = ${tag.bytes} + __arrRes + 5 + (__arrRes === 4 ? __arrMin + 64 : 0);`,
          `${indent}  if (p + __hdrNeed > buf.length) { enc.setPos(p); enc.ensureCapacity(__hdrNeed); buf = enc.rawBuf;${refresh} }`,
          `${indent}  ${tag.code}`,
          `${indent}  const __arrLp = p;`,
          `${indent}  p += __arrRes;`,
          `${indent}  buf[p++] = 12;`,
          `${indent}  if (__arrLen <= 127) {`,
          `${indent}    buf[p++] = (__arrLen << 1) | 1;`,
          `${indent}  } else if (__arrLen <= 16383) {`,
          `${indent}    const __c16 = (__arrLen << 2) | 2;`,
          `${indent}    buf[p++] = __c16 & 0xff; buf[p++] = (__c16 >>> 8) & 0xff;`,
          `${indent}  } else {`,
          `${indent}    const __c32 = ((__arrLen << 3) | 4) >>> 0;`,
          `${indent}    buf[p++] = __c32 & 0xff; buf[p++] = (__c32 >>> 8) & 0xff; buf[p++] = (__c32 >>> 16) & 0xff; buf[p++] = (__c32 >>> 24) & 0xff;`,
          `${indent}  }`,
          `${indent}  for (let __i = 0; __i < __arrLen; __i++) {`,
          `${indent}    const __item = __arr[__i];`,
          `${indent}    if (__item === null || __item === undefined) {`,
          `${indent}      if (p + 2 > buf.length) { enc.setPos(p); enc.ensureCapacity(2); buf = enc.rawBuf;${refresh} }`,
          `${indent}      buf[p++] = 2; buf[p++] = 0;`,
          `${indent}      continue;`,
          `${indent}    }`,
          emitChildCycleCheck('__item', `${indent}    `),
          ...elemPreloadLines,
          `${indent}    const __elemMin = ${elemLenTerms.join(' + ')};`,
          `${indent}    const __elemRes: 2 | 4 = __elemMin > 16383 ? 4 : 2;`,
          `${indent}    const __elemNeed = __elemRes === 4 ? 4 + __elemMin + 64 : 2;`,
          `${indent}    if (p + __elemNeed > buf.length) { enc.setPos(p); enc.ensureCapacity(__elemNeed); buf = enc.rawBuf;${refresh} }`,
          `${indent}    const __elp = p;`,
          `${indent}    p += __elemRes;`,
          inlineBody,
          `${indent}    const __esl = p - __elp - __elemRes;`,
          `${indent}    if (__elemRes === 2) {`,
          `${indent}      if (__esl <= 16383) {`,
          `${indent}        const __u16 = (__esl << 2) | 2;`,
          `${indent}        buf[__elp] = __u16 & 0xff; buf[__elp + 1] = (__u16 >>> 8) & 0xff;`,
          `${indent}      } else {`,
          `${indent}        enc.setPos(p); enc.patchContainerLen(__elp, 2); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
          `${indent}      }`,
          `${indent}    } else if (__esl > 16383 && __esl <= 536870911) {`,
          `${indent}      const __w32 = ((__esl << 3) | 4) >>> 0;`,
          `${indent}      buf[__elp] = __w32 & 0xff; buf[__elp + 1] = (__w32 >>> 8) & 0xff; buf[__elp + 2] = (__w32 >>> 16) & 0xff; buf[__elp + 3] = (__w32 >>> 24) & 0xff;`,
          `${indent}    } else {`,
          `${indent}      enc.setPos(p); enc.patchContainerLen(__elp, 4); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
          `${indent}    }`,
          `${indent}  }`,
          `${indent}  const __asl = p - __arrLp - __arrRes;`,
          `${indent}  if (__arrRes === 2) {`,
          `${indent}    if (__asl <= 16383) {`,
          `${indent}      const __u16 = (__asl << 2) | 2;`,
          `${indent}      buf[__arrLp] = __u16 & 0xff; buf[__arrLp + 1] = (__u16 >>> 8) & 0xff;`,
          `${indent}    } else {`,
          `${indent}      enc.setPos(p); enc.patchContainerLen(__arrLp, 2); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
          `${indent}    }`,
          `${indent}  } else if (__asl > 16383 && __asl <= 536870911) {`,
          `${indent}    const __w32 = ((__asl << 3) | 4) >>> 0;`,
          `${indent}    buf[__arrLp] = __w32 & 0xff; buf[__arrLp + 1] = (__w32 >>> 8) & 0xff; buf[__arrLp + 2] = (__w32 >>> 16) & 0xff; buf[__arrLp + 3] = (__w32 >>> 24) & 0xff;`,
          `${indent}  } else {`,
          `${indent}    enc.setPos(p); enc.patchContainerLen(__arrLp, 4); buf = enc.rawBuf;${refresh} p = enc.rawPos;`,
          `${indent}  }`,
          `${indent}}`,
        );
        idx++;
        continue;
      }
    }

    // Fallback for maps, bytes, other repeated arrays, non-inlined sub-messages, or fieldNum > 1023
    out.push(`${indent}enc.setPos(p);`);
    out.push(emitEncodeField(f, 'msg', indent, localMeta, 'depth', 'visiting'));
    out.push(`${indent}buf = enc.rawBuf;${refresh} p = enc.rawPos;`);
    idx++;
  }

  return out.join('\n');
}

function emitInlineScalarElementField(f: ResolvedField, indent: string): string {
  const val = emitFieldValueAccess(f, 'item');
  const num = f.number;
  switch (f.type) {
    case ProtoScalarType.BOOL: {
      const falseTag = (((num << 4) | 2) << 1) | 1;
      const trueTag = (((num << 4) | 3) << 1) | 1;
      return `${indent}buf[p++] = ${val} ? ${trueTag} : ${falseTag};`;
    }
    case ProtoScalarType.DOUBLE: {
      const tagByte = (((num << 4) | 9) << 1) | 1;
      return [
        `${indent}buf[p++] = ${tagByte};`,
        `${indent}view.setFloat64(p, ${val} ?? 0, true);`,
        `${indent}p += 8;`,
      ].join('\n');
    }
    case ProtoScalarType.FLOAT: {
      const tagByte = (((num << 4) | 8) << 1) | 1;
      return [
        `${indent}buf[p++] = ${tagByte};`,
        `${indent}view.setFloat32(p, ${val} ?? 0, true);`,
        `${indent}p += 4;`,
      ].join('\n');
    }
    case ProtoScalarType.FIXED32: {
      const tagByte = (((num << 4) | 4) << 1) | 1;
      return [
        `${indent}buf[p++] = ${tagByte};`,
        `${indent}view.setUint32(p, globalThis.Number(${val} ?? 0) >>> 0, true);`,
        `${indent}p += 4;`,
      ].join('\n');
    }
    case ProtoScalarType.SFIXED32: {
      const tagByte = (((num << 4) | 6) << 1) | 1;
      return [
        `${indent}buf[p++] = ${tagByte};`,
        `${indent}view.setUint32(p, (globalThis.Number(${val} ?? 0) | 0) >>> 0, true);`,
        `${indent}p += 4;`,
      ].join('\n');
    }
    case ProtoScalarType.UINT32: {
      const tagByte = (((num << 4) | 0) << 1) | 1;
      return [
        `${indent}{`,
        `${indent}  const iv = globalThis.Number(${val} ?? 0) >>> 0;`,
        `${indent}  buf[p++] = ${tagByte};`,
        `${indent}  if (iv <= 127) {`,
        `${indent}    buf[p++] = (iv << 1) | 1;`,
        `${indent}  } else if (iv <= 16383) {`,
        `${indent}    const u16 = (iv << 2) | 2;`,
        `${indent}    buf[p++] = u16 & 0xff;`,
        `${indent}    buf[p++] = (u16 >>> 8) & 0xff;`,
        `${indent}  } else if (iv <= 536870911) {`,
        `${indent}    const w32 = ((iv << 3) | 4) >>> 0;`,
        `${indent}    buf[p++] = w32 & 0xff;`,
        `${indent}    buf[p++] = (w32 >>> 8) & 0xff;`,
        `${indent}    buf[p++] = (w32 >>> 16) & 0xff;`,
        `${indent}    buf[p++] = (w32 >>> 24) & 0xff;`,
        `${indent}  } else {`,
        `${indent}    buf[p++] = 0;`,
        `${indent}    view.setUint32(p, iv, true);`,
        `${indent}    view.setUint32(p + 4, 0, true);`,
        `${indent}    p += 8;`,
        `${indent}  }`,
        `${indent}}`,
      ].join('\n');
    }
    case ProtoScalarType.INT32:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.ENUM: {
      const tagByte = (((num << 4) | 1) << 1) | 1;
      return [
        `${indent}{`,
        `${indent}  const v = globalThis.Number(${val} ?? 0) | 0;`,
        `${indent}  const iv = ((v << 1) ^ (v >> 31)) >>> 0;`,
        `${indent}  buf[p++] = ${tagByte};`,
        `${indent}  if (iv <= 127) {`,
        `${indent}    buf[p++] = (iv << 1) | 1;`,
        `${indent}  } else if (iv <= 16383) {`,
        `${indent}    const u16 = (iv << 2) | 2;`,
        `${indent}    buf[p++] = u16 & 0xff;`,
        `${indent}    buf[p++] = (u16 >>> 8) & 0xff;`,
        `${indent}  } else if (iv <= 536870911) {`,
        `${indent}    const w32 = ((iv << 3) | 4) >>> 0;`,
        `${indent}    buf[p++] = w32 & 0xff;`,
        `${indent}    buf[p++] = (w32 >>> 8) & 0xff;`,
        `${indent}    buf[p++] = (w32 >>> 16) & 0xff;`,
        `${indent}    buf[p++] = (w32 >>> 24) & 0xff;`,
        `${indent}  } else {`,
        `${indent}    buf[p++] = 0;`,
        `${indent}    view.setUint32(p, iv, true);`,
        `${indent}    view.setUint32(p + 4, 0, true);`,
        `${indent}    p += 8;`,
        `${indent}  }`,
        `${indent}}`,
      ].join('\n');
    }
    default:
      return '';
  }
}

function emitEncodeField(
  f: ResolvedField,
  objExpr: string,
  indent: string,
  localMeta?: Map<string, LocalMessageMeta>,
  depthExpr = 'depth',
  visitingExpr = '__visiting',
): string {
  const rawAccess = emitFieldValueAccess(f, objExpr);

  if (f.oneofLocalName || f.explicitPresence) {
    const innerField: ResolvedField = {
      ...f,
      oneofLocalName: undefined,
      explicitPresence: false,
    };
    const innerCode = emitEncodeScalarOrSubMsgWithVar(
      innerField,
      '__v',
      `${indent}  `,
      localMeta,
      depthExpr,
      visitingExpr,
    );
    return [
      `${indent}{`,
      `${indent}  const __v = ${rawAccess};`,
      `${indent}  if (__v !== undefined && __v !== null) {`,
      innerCode,
      `${indent}  }`,
      `${indent}}`,
    ].join('\n');
  }

  return emitEncodeScalarOrSubMsgWithVar(f, rawAccess, indent, localMeta, depthExpr, visitingExpr);
}

function emitEncodeScalarOrSubMsgWithVar(
  f: ResolvedField,
  val: string,
  indent: string,
  localMeta?: Map<string, LocalMessageMeta>,
  depthExpr = 'depth',
  visitingExpr = '__visiting',
): string {
  const num = f.number;
  if (f.isMap) {
    const kw = mapWireType(f.mapKeyType);
    const vw = mapWireType(f.mapValType);
    const sort =
      f.mapKeyType === ProtoScalarType.STRING
        ? '$ob.compareUTF8Strings(a, b)'
        : f.mapKeyType === ProtoScalarType.BOOL
          ? 'globalThis.Number(a === "true") - globalThis.Number(b === "true")'
          : 'globalThis.BigInt(a) < globalThis.BigInt(b) ? -1 : globalThis.BigInt(a) > globalThis.BigInt(b) ? 1 : 0';
    return [
      `${indent}{`,
      `${indent}  if (${depthExpr} + 1 > $ob.MaxNestingDepth) throw new globalThis.Error(\`omnibuf: encoding nesting depth \${${depthExpr} + 1} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`);`,
      `${indent}  const entries = globalThis.Object.entries(${val} ?? {});`,
      `${indent}  if (options?.deterministic) entries.sort(([a], [b]) => ${sort});`,
      `${indent}  enc.writeTag(${num}, 14); enc.beginContainer(3 + entries.length * 2);`,
      `${indent}  enc.writeByte(${kw}); enc.writeByte(${vw}); enc.writeRawVarint(entries.length);`,
      `${indent}  for (const [k, v] of entries) {`,
      `${indent}    ${emitMapPayload(f.mapKeyType, undefined, 'k', depthExpr, visitingExpr)}`,
      `${indent}    ${emitMapPayload(f.mapValType, f.mapValMsgSymbol, 'v', depthExpr, visitingExpr)}`,
      `${indent}  }`,
      `${indent}  enc.endContainer();`,
      `${indent}}`,
    ].join('\n');
  }
  if (f.repeated) {
    const depthCheck = `${indent}if (${depthExpr} + 1 > $ob.MaxNestingDepth) throw new globalThis.Error(\`omnibuf: encoding nesting depth \${${depthExpr} + 1} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`);\n`;
    switch (f.type) {
      case ProtoScalarType.UINT32:
        return `${depthCheck}${indent}enc.writeUint32Arr(${num}, ${val} ?? []);`;
      case ProtoScalarType.UINT64:
        return `${depthCheck}${indent}enc.writeUintArr(${num}, ${val} ?? []);`;
      case ProtoScalarType.INT32:
      case ProtoScalarType.INT64:
      case ProtoScalarType.SINT32:
      case ProtoScalarType.SINT64:
      case ProtoScalarType.ENUM:
        return `${depthCheck}${indent}enc.writeSintArr(${num}, ${val} ?? []);`;
      case ProtoScalarType.FIXED32:
        return `${depthCheck}${indent}enc.writeFixed32Arr(${num}, ${val} ?? []);`;
      case ProtoScalarType.SFIXED32:
        return `${depthCheck}${indent}enc.writeSfixed32Arr(${num}, ${val} ?? []);`;
      case ProtoScalarType.FIXED64:
        return `${depthCheck}${indent}enc.writeFixed64Arr(${num}, ${val} ?? []);`;
      case ProtoScalarType.SFIXED64:
        return `${depthCheck}${indent}enc.writeSfixed64Arr(${num}, ${val} ?? []);`;
      case ProtoScalarType.FLOAT:
        return `${depthCheck}${indent}enc.writeFloat32Arr(${num}, ${val} ?? []);`;
      case ProtoScalarType.DOUBLE:
        return `${depthCheck}${indent}enc.writeFloat64Arr(${num}, ${val} ?? []);`;
      case ProtoScalarType.BOOL:
        return `${depthCheck}${indent}enc.writeBoolArr(${num}, ${val} ?? []);`;
      case ProtoScalarType.BYTES:
        return `${depthCheck}${indent}enc.writeBytesArr(${num}, ${val} ?? []);`;
      case ProtoScalarType.STRING:
        return `${depthCheck}${indent}enc.writeStringArr(${num}, ${val} ?? []);`;
      case ProtoScalarType.MESSAGE: {
        const sub = f.subMsgSymbol!;
        const subMeta = localMeta?.get(sub);
        const small = subMeta?.smallScalar ?? null;
        if (small && small.canInlineLoop) {
          const elemEst = 1 + small.typicalMaxBytes;
          const elemMax = 1 + small.absMaxBytes;
          const fieldLines = subMeta!.fields.map((sf) =>
            emitInlineScalarElementField(sf, `${indent}    `),
          );
          return [
            `${indent}{`,
            `${indent}  if (${depthExpr} + 1 > $ob.MaxNestingDepth) throw new globalThis.Error(\`omnibuf: encoding nesting depth \${${depthExpr} + 1} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`);`,
            `${indent}  const arr = ${val} ?? [];`,
            `${indent}  const arrLen = arr.length;`,
            `${indent}  if (arrLen > 0 && ${depthExpr} + 2 > $ob.MaxNestingDepth) throw new globalThis.Error(\`omnibuf: encoding nesting depth \${${depthExpr} + 2} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`);`,
            `${indent}  enc.beginSubMsgArr(${num}, 6 + arrLen * ${elemEst}, arrLen);`,
            `${indent}  const writeUnknown = options?.writeUnknownFields === true;`,
            `${indent}  let buf = enc.rawBuf;`,
            `${indent}  let view = enc.rawView;`,
            `${indent}  let p = enc.rawPos;`,
            `${indent}  for (let i = 0; i < arrLen; i++) {`,
            `${indent}    const item = arr[i];`,
            `${indent}    if (p + ${elemMax} > buf.length) {`,
            `${indent}      enc.setPos(p);`,
            `${indent}      enc.ensureCapacity((arrLen - i) * ${elemEst} + ${elemMax});`,
            `${indent}      buf = enc.rawBuf;`,
            `${indent}      view = enc.rawView;`,
            `${indent}    }`,
            `${indent}    if (item === null || item === undefined) {`,
            `${indent}      buf[p++] = 0x01;`,
            `${indent}      continue;`,
            `${indent}    }`,
            `${indent}    if (writeUnknown && (item as any).$unknown !== undefined) {`,
            `${indent}      enc.setPos(p);`,
            `${indent}      const lp = enc.beginSmallSubMsgElem(${small.absMaxBytes});`,
            `${indent}      encode${sub}(enc, item, options, ${depthExpr} + 2, ${visitingExpr});`,
            `${indent}      enc.endSmallSubMsgElem(lp);`,
            `${indent}      buf = enc.rawBuf;`,
            `${indent}      view = enc.rawView;`,
            `${indent}      p = enc.rawPos;`,
            `${indent}      continue;`,
            `${indent}    }`,
            `${indent}    const lp = p++;`,
            ...fieldLines,
            `${indent}    buf[lp] = ((p - lp - 1) << 1) | 1;`,
            `${indent}  }`,
            `${indent}  enc.setPos(p);`,
            `${indent}  enc.endSubMsgArr();`,
            `${indent}}`,
          ].join('\n');
        }
        if (small) {
          const elemEst = 1 + small.typicalMaxBytes;
          return [
            `${indent}{`,
            `${indent}  if (${depthExpr} + 1 > $ob.MaxNestingDepth) throw new globalThis.Error(\`omnibuf: encoding nesting depth \${${depthExpr} + 1} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`);`,
            `${indent}  const arr = ${val} ?? [];`,
            `${indent}  const arrLen = arr.length;`,
            `${indent}  enc.beginSubMsgArr(${num}, 6 + arrLen * ${elemEst}, arrLen);`,
            `${indent}  for (let i = 0; i < arrLen; i++) {`,
            `${indent}    const item = arr[i];`,
            `${indent}    const lp = enc.beginSmallSubMsgElem(${small.absMaxBytes});`,
            `${indent}    if (item !== null && item !== undefined) encode${sub}(enc, item, options, ${depthExpr} + 2, ${visitingExpr});`,
            `${indent}    enc.endSmallSubMsgElem(lp);`,
            `${indent}  }`,
            `${indent}  enc.endSubMsgArr();`,
            `${indent}}`,
          ].join('\n');
        }
        const staticElemMin = 2 + (subMeta?.staticMinBytes ?? 0);
        const itemCycleCond =
          visitingExpr === 'undefined'
            ? 'enc.hasVisit(item)'
            : `${visitingExpr} !== undefined ? ${visitingExpr}.has(item) : enc.hasVisit(item)`;
        return [
          `${indent}{`,
          `${indent}  if (${depthExpr} + 1 > $ob.MaxNestingDepth) throw new globalThis.Error(\`omnibuf: encoding nesting depth \${${depthExpr} + 1} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`);`,
          `${indent}  const arr = ${val} ?? [];`,
          `${indent}  let arrMin = 6 + arr.length * ${staticElemMin};`,
          `${indent}  let hasLargeElem = false;`,
          `${indent}  if (arrMin <= 16383) {`,
          `${indent}    arrMin = 6 + arr.length * 2;`,
          `${indent}    for (let i = 0; i < arr.length; i++) {`,
          `${indent}      const item = arr[i];`,
          `${indent}      if (item !== null && item !== undefined) {`,
          `${indent}        if (${itemCycleCond}) throw new globalThis.Error('omnibuf: cyclic message reference detected during encoding');`,
          `${indent}        const em = minBytes${sub}(item, ${depthExpr} + 2, ${visitingExpr});`,
          `${indent}        if (em > 16383) hasLargeElem = true;`,
          `${indent}        arrMin += em;`,
          `${indent}      }`,
          `${indent}      if (arrMin > 16383) break;`,
          `${indent}    }`,
          `${indent}  }`,
          `${indent}  enc.beginSubMsgArr(${num}, arrMin, arr.length);`,
          `${indent}  for (let i = 0; i < arr.length; i++) {`,
          `${indent}    const item = arr[i];`,
          `${indent}    if (item !== null && item !== undefined && (${itemCycleCond})) throw new globalThis.Error('omnibuf: cyclic message reference detected during encoding');`,
          `${indent}    const elemMin = hasLargeElem && item !== null && item !== undefined ? minBytes${sub}(item, ${depthExpr} + 2, ${visitingExpr}) : 0;`,
          `${indent}    enc.beginSubMsgElem(elemMin);`,
          `${indent}    if (item !== null && item !== undefined) encode${sub}(enc, item, options, ${depthExpr} + 2, ${visitingExpr});`,
          `${indent}    enc.endSubMsgElem();`,
          `${indent}  }`,
          `${indent}  enc.endSubMsgArr();`,
          `${indent}}`,
        ].join('\n');
      }
      default:
        return '';
    }
  }

  switch (f.type) {
    case ProtoScalarType.UINT32:
      return `${indent}enc.writeUint(${num}, globalThis.Number(${val} ?? 0) >>> 0);`;
    case ProtoScalarType.UINT64:
      return `${indent}enc.writeUint(${num}, ${val} ?? 0);`;
    case ProtoScalarType.INT32:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.ENUM:
      return `${indent}enc.writeInt(${num}, globalThis.Number(${val} ?? 0) | 0);`;
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT64:
      return `${indent}enc.writeInt(${num}, ${val} ?? 0);`;
    case ProtoScalarType.FIXED32:
      return `${indent}enc.writeFixed32(${num}, globalThis.Number(${val} ?? 0) >>> 0);`;
    case ProtoScalarType.SFIXED32:
      return `${indent}enc.writeSfixed32(${num}, globalThis.Number(${val} ?? 0) | 0);`;
    case ProtoScalarType.FIXED64:
      return `${indent}enc.writeFixed64(${num}, ${val} ?? 0);`;
    case ProtoScalarType.SFIXED64:
      return `${indent}enc.writeSfixed64(${num}, ${val} ?? 0);`;
    case ProtoScalarType.FLOAT:
      return `${indent}enc.writeFloat32(${num}, ${val} ?? 0);`;
    case ProtoScalarType.DOUBLE:
      return `${indent}enc.writeFloat64(${num}, ${val} ?? 0);`;
    case ProtoScalarType.BOOL:
      return `${indent}enc.writeBool(${num}, !!(${val}));`;
    case ProtoScalarType.STRING:
      return `${indent}enc.writeString(${num}, ${val} ?? '');`;
    case ProtoScalarType.BYTES:
      return `${indent}enc.writeBytes(${num}, ${val} ?? new globalThis.Uint8Array(0));`;
    case ProtoScalarType.MESSAGE: {
      const sub = f.subMsgSymbol!;
      const cycleCond =
        visitingExpr === 'undefined'
          ? 'enc.hasVisit(subVal)'
          : `${visitingExpr} !== undefined ? ${visitingExpr}.has(subVal) : enc.hasVisit(subVal)`;
      return [
        `${indent}{`,
        `${indent}  const subVal = ${val};`,
        `${indent}  if (subVal !== null && subVal !== undefined) {`,
        `${indent}    if (${cycleCond}) throw new globalThis.Error('omnibuf: cyclic message reference detected during encoding');`,
        `${indent}    enc.beginSubMsg(${num}, minBytes${sub}(subVal, ${depthExpr} + 1, ${visitingExpr}));`,
        `${indent}    encode${sub}(enc, subVal, options, ${depthExpr} + 1, ${visitingExpr});`,
        `${indent}    enc.endSubMsg();`,
        `${indent}  }`,
        `${indent}}`,
      ].join('\n');
    }
    default:
      return '';
  }
}

function expectedWireTypeNum(f: ResolvedField): number {
  if (f.isMap) return 14;
  if (f.repeated) return 13;
  switch (f.type) {
    case ProtoScalarType.UINT32:
    case ProtoScalarType.UINT64:
      return 0;
    case ProtoScalarType.INT32:
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.SINT64:
    case ProtoScalarType.ENUM:
      return 1;
    case ProtoScalarType.FIXED32:
      return 4;
    case ProtoScalarType.FIXED64:
      return 5;
    case ProtoScalarType.SFIXED32:
      return 6;
    case ProtoScalarType.SFIXED64:
      return 7;
    case ProtoScalarType.FLOAT:
      return 8;
    case ProtoScalarType.DOUBLE:
      return 9;
    case ProtoScalarType.STRING:
      return 10;
    case ProtoScalarType.BYTES:
      return 11;
    case ProtoScalarType.MESSAGE:
      return 12;
    default:
      return 0;
  }
}

function emitAssignDecodedField(f: ResolvedField, valExpr: string): string {
  if (f.oneofLocalName) {
    return `(out as any).${f.oneofLocalName} = { case: ${JSON.stringify(f.localName)}, value: ${valExpr} };`;
  }
  return `out.${f.localName} = ${valExpr};`;
}

function emitDecodeMapEntryInline(
  type: number,
  subMsgSymbol: string | undefined,
  wtVar: string,
  targetVar: string,
  indent: string,
): string {
  switch (type) {
    case ProtoScalarType.STRING:
      return [
        `${indent}if (${wtVar} !== 10 || p >= body.length) throw new globalThis.Error('omnibuf: invalid map string wire type');`,
        `${indent}const __sb = body[p]!;`,
        `${indent}if ((__sb & 1) !== 0) {`,
        `${indent}  const __sl = __sb >>> 1;`,
        `${indent}  p += 1;`,
        `${indent}  if (p + __sl > body.length) throw new globalThis.Error('omnibuf: truncated map string');`,
        `${indent}  activeBudget.consumeBytes(__sl);`,
        `${indent}  ${targetVar} = $ob.decodeUTF8(body, p, p + __sl);`,
        `${indent}  p += __sl;`,
        `${indent}} else {`,
        `${indent}  const [__s, __np] = $ob.readLenSlice(body, p, 0);`,
        `${indent}  activeBudget.consumeBytes(__s.length);`,
        `${indent}  ${targetVar} = $ob.decodeUTF8(__s); p = __np;`,
        `${indent}}`,
      ].join('\n');
    case ProtoScalarType.BYTES:
      return [
        `${indent}if (${wtVar} !== 11) throw new globalThis.Error('omnibuf: invalid map bytes wire type');`,
        `${indent}const [__b, __np] = $ob.readLenSlice(body, p, 0);`,
        `${indent}activeBudget.consumeBytes(__b.length);`,
        `${indent}${targetVar} = options?.zeroCopy ? __b : __b.slice(); p = __np;`,
      ].join('\n');
    case ProtoScalarType.BOOL:
      return [
        `${indent}if (${wtVar} !== 2 || p >= body.length || (body[p]! !== 0 && body[p]! !== 1)) throw new globalThis.Error('omnibuf: invalid map bool');`,
        `${indent}${targetVar} = body[p++]! === 1;`,
      ].join('\n');
    case ProtoScalarType.UINT32:
      return [
        `${indent}if (${wtVar} !== 0) throw new globalThis.Error('omnibuf: invalid map uint32 wire type');`,
        `${indent}const [__u, __un] = $ob.decodeVarintBigInt(body, p);`,
        `${indent}if (__un === 0) throw new globalThis.Error('omnibuf: truncated map uint32');`,
        `${indent}${targetVar} = globalThis.Number(__u & 0xffffffffn) >>> 0; p += __un;`,
      ].join('\n');
    case ProtoScalarType.UINT64:
      return [
        `${indent}if (${wtVar} !== 0) throw new globalThis.Error('omnibuf: invalid map uint64 wire type');`,
        `${indent}const [__u, __un] = $ob.decodeVarintAuto(body, p);`,
        `${indent}if (__un === 0) throw new globalThis.Error('omnibuf: truncated map uint64');`,
        `${indent}${targetVar} = __u; p += __un;`,
      ].join('\n');
    case ProtoScalarType.INT32:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.ENUM:
      return [
        `${indent}if (${wtVar} !== 1) throw new globalThis.Error('omnibuf: invalid map sint32/enum wire type');`,
        `${indent}const [__u, __un] = $ob.decodeVarintBigInt(body, p);`,
        `${indent}if (__un === 0) throw new globalThis.Error('omnibuf: truncated map sint32/enum');`,
        `${indent}${targetVar} = $ob.decodeZigZag32(__u); p += __un;`,
      ].join('\n');
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT64:
      return [
        `${indent}if (${wtVar} !== 1) throw new globalThis.Error('omnibuf: invalid map sint64 wire type');`,
        `${indent}const [__u, __un] = $ob.decodeVarintBigInt(body, p);`,
        `${indent}if (__un === 0) throw new globalThis.Error('omnibuf: truncated map sint64');`,
        `${indent}${targetVar} = $ob.decodeZigZagAuto(__u); p += __un;`,
      ].join('\n');
    case ProtoScalarType.FLOAT:
      return [
        `${indent}if (${wtVar} !== 8 || body.length - p < 4) throw new globalThis.Error('omnibuf: invalid map float32');`,
        `${indent}const __bits = (body[p]! | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 0;`,
        `${indent}${targetVar} = $ob.float32FromBits(__bits); p += 4;`,
      ].join('\n');
    case ProtoScalarType.FIXED32:
      return [
        `${indent}if (${wtVar} !== 4 || body.length - p < 4) throw new globalThis.Error('omnibuf: invalid map fixed32');`,
        `${indent}${targetVar} = (body[p]! | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 0; p += 4;`,
      ].join('\n');
    case ProtoScalarType.SFIXED32:
      return [
        `${indent}if (${wtVar} !== 6 || body.length - p < 4) throw new globalThis.Error('omnibuf: invalid map sfixed32');`,
        `${indent}${targetVar} = (body[p]! | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) | 0; p += 4;`,
      ].join('\n');
    case ProtoScalarType.DOUBLE:
      return [
        `${indent}if (${wtVar} !== 9 || body.length - p < 8) throw new globalThis.Error('omnibuf: invalid map float64');`,
        `${indent}${targetVar} = $ob.readFloat64At(body, p); p += 8;`,
      ].join('\n');
    case ProtoScalarType.FIXED64:
      return [
        `${indent}if (${wtVar} !== 5 || body.length - p < 8) throw new globalThis.Error('omnibuf: invalid map fixed64');`,
        `${indent}const __lo = (body[p]! | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 0;`,
        `${indent}const __hi = (body[p + 4]! | (body[p + 5]! << 8) | (body[p + 6]! << 16) | (body[p + 7]! << 24)) >>> 0;`,
        `${indent}${targetVar} = __hi <= 0x1fffff ? __hi * 0x100000000 + __lo : (globalThis.BigInt(__hi) << 32n) | globalThis.BigInt(__lo); p += 8;`,
      ].join('\n');
    case ProtoScalarType.SFIXED64:
      return [
        `${indent}if (${wtVar} !== 7 || body.length - p < 8) throw new globalThis.Error('omnibuf: invalid map sfixed64');`,
        `${indent}const __lo = (body[p]! | (body[p + 1]! << 8) | (body[p + 2]! << 16) | (body[p + 3]! << 24)) >>> 0;`,
        `${indent}const __hi = (body[p + 4]! | (body[p + 5]! << 8) | (body[p + 6]! << 16) | (body[p + 7]! << 24)) | 0;`,
        `${indent}${targetVar} = ((__hi >= -0x1fffff && __hi <= 0x1fffff) || (__hi === -0x200000 && __lo !== 0)) ? __hi * 0x100000000 + __lo : (globalThis.BigInt(__hi) << 32n) + globalThis.BigInt(__lo); p += 8;`,
      ].join('\n');
    case ProtoScalarType.MESSAGE:
      return [
        `${indent}if (${wtVar} !== 12) throw new globalThis.Error('omnibuf: invalid map submsg wire type');`,
        `${indent}const [__sub, __np] = $ob.readLenSlice(body, p, 0);`,
        `${indent}${targetVar} = decode${subMsgSymbol}(__sub, undefined, depth + 2, options, 0, __sub.length, undefined, activeBudget); p = __np;`,
      ].join('\n');
    default:
      return '';
  }
}

function emitInlineFixedArrDecode(
  prop: string,
  indent: string,
  opts: {
    elemWT: number;
    elemSize: number;
    errMsg: string;
    tsElemType: string;
    needsView: boolean;
    readBodyLines: string[];
    fallbackAppend?: string;
  },
): string {
  const { elemWT, elemSize, errMsg, tsElemType, needsView, readBodyLines, fallbackAppend } = opts;
  const fallbackBody = fallbackAppend
    ? [
        `${indent}  const prev = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
        `${indent}  const [arr, ok] = ${fallbackAppend}(prev, body, activeBudget);`,
        `${indent}  if (!ok) throw new globalThis.Error(${JSON.stringify(errMsg)});`,
        `${indent}  ${prop} = arr;`,
      ]
    : [
        `${indent}  const [elemType, c, startP, ok] = $ob.parseArrayHeader(body);`,
        `${indent}  if (!ok || elemType !== ${elemWT} || body.length - startP !== c * ${elemSize}) throw new globalThis.Error(${JSON.stringify(errMsg)});`,
        `${indent}  activeBudget.consume(c, 8);`,
        `${indent}  const dst: ${tsElemType}[] = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
        `${indent}  const baseIdx = dst.length;`,
        `${indent}  dst.length = baseIdx + c;`,
        `${indent}  let p = startP;`,
        `${indent}  for (let i = 0; i < c; i++) {`,
        ...readBodyLines.map((l) => `${indent}    ${l.replace(/\bbuf\[/g, 'body[')}`),
        `${indent}    p += ${elemSize};`,
        `${indent}  }`,
        `${indent}  ${prop} = dst;`,
      ];
  return [
    `${indent}if (pos >= n) throw new globalThis.Error(${JSON.stringify(errMsg)});`,
    `${indent}const lb = buf[pos]!;`,
    `${indent}let bodyLen = 0;`,
    `${indent}if ((lb & 1) !== 0) {`,
    `${indent}  bodyLen = lb >>> 1;`,
    `${indent}  pos += 1;`,
    `${indent}} else if ((lb & 2) !== 0) {`,
    `${indent}  if (pos + 2 > n) throw new globalThis.Error(${JSON.stringify(errMsg)});`,
    `${indent}  bodyLen = (lb | (buf[pos + 1]! << 8)) >>> 2;`,
    `${indent}  pos += 2;`,
    `${indent}} else if ((lb & 4) !== 0) {`,
    `${indent}  if (pos + 4 > n) throw new globalThis.Error(${JSON.stringify(errMsg)});`,
    `${indent}  bodyLen = ((lb | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16) | (buf[pos + 3]! << 24)) >>> 3) >>> 0;`,
    `${indent}  pos += 4;`,
    `${indent}} else {`,
    `${indent}  const [body, nextPos] = $ob.readLenSlice(buf, pos, 2, n);`,
    ...fallbackBody,
    `${indent}  pos = nextPos;`,
    `${indent}  break;`,
    `${indent}}`,
    `${indent}const bodyEnd = pos + bodyLen;`,
    `${indent}if (bodyLen < 2 || bodyEnd > n || buf[pos]! !== ${elemWT}) throw new globalThis.Error(${JSON.stringify(errMsg)});`,
    `${indent}let count = -1;`,
    `${indent}let p = pos + 1;`,
    `${indent}const cb = buf[p]!;`,
    `${indent}if ((cb & 1) !== 0) {`,
    `${indent}  count = cb >>> 1;`,
    `${indent}  p += 1;`,
    `${indent}} else if ((cb & 2) !== 0) {`,
    `${indent}  if (p + 2 > bodyEnd) throw new globalThis.Error(${JSON.stringify(errMsg)});`,
    `${indent}  count = (cb | (buf[p + 1]! << 8)) >>> 2;`,
    `${indent}  p += 2;`,
    `${indent}} else if ((cb & 4) !== 0) {`,
    `${indent}  if (p + 4 > bodyEnd) throw new globalThis.Error(${JSON.stringify(errMsg)});`,
    `${indent}  count = ((cb | (buf[p + 1]! << 8) | (buf[p + 2]! << 16) | (buf[p + 3]! << 24)) >>> 3) >>> 0;`,
    `${indent}  p += 4;`,
    `${indent}}`,
    `${indent}if (count >= 0) {`,
    `${indent}  if (bodyEnd - p !== count * ${elemSize}) throw new globalThis.Error(${JSON.stringify(errMsg)});`,
    `${indent}  activeBudget.consume(count, 8);`,
    `${indent}  let dst: ${tsElemType}[];`,
    `${indent}  let baseIdx = 0;`,
    `${indent}  if (!alreadySeen) { dst = new globalThis.Array<${tsElemType}>(count); ${prop} = dst; } else {`,
    `${indent}    dst = ${prop};`,
    `${indent}    if (!globalThis.Array.isArray(dst)) { dst = new globalThis.Array<${tsElemType}>(count); ${prop} = dst; } else { baseIdx = dst.length; dst.length = baseIdx + count; }`,
    `${indent}  }`,
    ...(needsView
      ? [
          `${indent}  if (count > 0) {`,
          `${indent}    if (view === undefined) view = new globalThis.DataView(buf.buffer, buf.byteOffset, buf.byteLength);`,
          `${indent}    for (let i = 0; i < count; i++) {`,
          ...readBodyLines.map((l) => `${indent}      ${l}`),
          `${indent}      p += ${elemSize};`,
          `${indent}    }`,
          `${indent}  }`,
        ]
      : [
          `${indent}  for (let i = 0; i < count; i++) {`,
          ...readBodyLines.map((l) => `${indent}    ${l}`),
          `${indent}    p += ${elemSize};`,
          `${indent}  }`,
        ]),
    `${indent}  pos = bodyEnd;`,
    `${indent}  break;`,
    `${indent}}`,
    `${indent}{`,
    `${indent}  const body = buf.subarray(pos, bodyEnd);`,
    ...fallbackBody,
    `${indent}}`,
    `${indent}pos = bodyEnd;`,
  ].join('\n');
}

function emitDecodeFieldCaseBody(
  f: ResolvedField,
  indent: string,
  localMeta?: Map<string, LocalMessageMeta>,
): string {
  const prop = `out.${f.localName}`;
  if (f.isMap) {
    const expKeyWT = mapWireType(f.mapKeyType);
    const expValWT = mapWireType(f.mapValType);
    return [
      `${indent}if (depth + 1 > maxDepth) throw new globalThis.Error(\`omnibuf: nesting depth \${depth + 1} exceeds MaxNestingDepth (\${maxDepth})\`);`,
      `${indent}const [body, nextPos] = $ob.readLenSlice(buf, pos, 3, n);`,
      `${indent}const keyWT = body[0]!;`,
      `${indent}const valWT = body[1]!;`,
      `${indent}$ob.validateMapTypes(keyWT, valWT);`,
      `${indent}if (keyWT !== ${expKeyWT} || valWT !== ${expValWT}) throw new globalThis.Error('omnibuf: WireMap header mismatch');`,
      `${indent}const [count, cn] = $ob.decodeVarintBigInt(body, 2);`,
      `${indent}if (cn === 0 || count > globalThis.BigInt(globalThis.Math.floor((body.length - (2 + cn)) / 2))) throw new globalThis.Error('omnibuf: invalid map count');`,
      `${indent}const dst: { [key: string]: any } = alreadySeen && ${prop} && typeof ${prop} === 'object' ? ${prop} : {};`,
      `${indent}let p = 2 + cn;`,
      `${indent}const c = globalThis.Number(count);`,
      `${indent}activeBudget.consume(c, 16);`,
      `${indent}for (let i = 0; i < c; i++) {`,
      `${indent}  let kVal: any;`,
      `${indent}  let vVal: any;`,
      `${indent}  {`,
      emitDecodeMapEntryInline(f.mapKeyType, undefined, 'keyWT', 'kVal', `${indent}    `),
      `${indent}  }`,
      `${indent}  {`,
      emitDecodeMapEntryInline(f.mapValType, f.mapValMsgSymbol, 'valWT', 'vVal', `${indent}    `),
      `${indent}  }`,
      `${indent}  const __kStr = globalThis.String(kVal);`,
      `${indent}  if (__kStr === '__proto__') {`,
      `${indent}    globalThis.Object.defineProperty(dst, __kStr, { value: vVal, writable: true, enumerable: true, configurable: true });`,
      `${indent}  } else {`,
      `${indent}    dst[__kStr] = vVal;`,
      `${indent}  }`,
      `${indent}}`,
      `${indent}if (p !== body.length) throw new globalThis.Error('omnibuf: map trailing bytes');`,
      `${indent}${prop} = dst;`,
      `${indent}pos = nextPos;`,
    ].join('\n');
  }

  if (f.repeated) {
    const depthGuard = `${indent}if (depth + 1 > maxDepth) throw new globalThis.Error(\`omnibuf: nesting depth \${depth + 1} exceeds MaxNestingDepth (\${maxDepth})\`);\n`;
    const bodyCode = ((): string => {
      switch (f.type) {
        case ProtoScalarType.STRING:
          return [
            `${indent}if (pos >= n) throw new globalThis.Error('omnibuf: invalid string array');`,
            `${indent}const lb = buf[pos]!;`,
            `${indent}let bodyLen = 0;`,
            `${indent}if ((lb & 1) !== 0) {`,
            `${indent}  bodyLen = lb >>> 1;`,
            `${indent}  pos += 1;`,
            `${indent}} else if ((lb & 2) !== 0) {`,
            `${indent}  if (pos + 2 > n) throw new globalThis.Error('omnibuf: invalid string array');`,
            `${indent}  bodyLen = (lb | (buf[pos + 1]! << 8)) >>> 2;`,
            `${indent}  pos += 2;`,
            `${indent}} else if ((lb & 4) !== 0) {`,
            `${indent}  if (pos + 4 > n) throw new globalThis.Error('omnibuf: invalid string array');`,
            `${indent}  bodyLen = ((lb | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16) | (buf[pos + 3]! << 24)) >>> 3) >>> 0;`,
            `${indent}  pos += 4;`,
            `${indent}} else {`,
            `${indent}  const [body, nextPos] = $ob.readLenSlice(buf, pos, 2, n);`,
            `${indent}  const prev = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
            `${indent}  const [arr, ok] = $ob.appendStringArrBody(prev, body, activeBudget);`,
            `${indent}  if (!ok) throw new globalThis.Error('omnibuf: invalid string array');`,
            `${indent}  ${prop} = arr; pos = nextPos;`,
            `${indent}  break;`,
            `${indent}}`,
            `${indent}const bodyEnd = pos + bodyLen;`,
            `${indent}if (bodyLen < 2 || bodyEnd > n) throw new globalThis.Error('omnibuf: invalid string array');`,
            `${indent}if (buf[pos]! === 10) {`,
            `${indent}  let count = -1;`,
            `${indent}  let p = pos + 1;`,
            `${indent}  const cb = buf[p]!;`,
            `${indent}  if ((cb & 1) !== 0) {`,
            `${indent}    count = cb >>> 1;`,
            `${indent}    p += 1;`,
            `${indent}  } else if ((cb & 2) !== 0) {`,
            `${indent}    if (p + 2 > bodyEnd) throw new globalThis.Error('omnibuf: invalid string array');`,
            `${indent}    count = (cb | (buf[p + 1]! << 8)) >>> 2;`,
            `${indent}    p += 2;`,
            `${indent}  }`,
            `${indent}  if (count >= 0) {`,
            `${indent}    if (count > bodyEnd - p) throw new globalThis.Error('omnibuf: invalid string array');`,
            `${indent}    activeBudget.consume(count, 8);`,
            `${indent}    let dst: string[];`,
            `${indent}    let baseIdx = 0;`,
            `${indent}    if (!alreadySeen) { dst = new globalThis.Array<string>(count); ${prop} = dst; } else {`,
            `${indent}      dst = ${prop};`,
            `${indent}      if (!globalThis.Array.isArray(dst)) { dst = new globalThis.Array<string>(count); ${prop} = dst; } else { baseIdx = dst.length; dst.length = baseIdx + count; }`,
            `${indent}    }`,
            `${indent}    try {`,
            `${indent}      for (let i = 0; i < count; i++) {`,
            `${indent}        if (p >= bodyEnd) throw new globalThis.Error('omnibuf: invalid string array');`,
            `${indent}        const sb = buf[p]!;`,
            `${indent}        if ((sb & 1) !== 0) {`,
            `${indent}          const sLen = sb >>> 1;`,
            `${indent}          p += 1;`,
            `${indent}          if (p + sLen > bodyEnd) throw new globalThis.Error('omnibuf: invalid string array');`,
            `${indent}          activeBudget.consumeBytes(sLen);`,
            `${indent}          dst[baseIdx + i] = $ob.decodeUTF8Len(buf, p, sLen);`,
            `${indent}          p += sLen;`,
            `${indent}        } else {`,
            `${indent}          const [sLen, sn] = $ob.decodeVarintBigInt(buf, p, bodyEnd);`,
            `${indent}          if (sn === 0 || sLen > globalThis.BigInt(bodyEnd - (p + sn))) throw new globalThis.Error('omnibuf: invalid string array');`,
            `${indent}          p += sn;`,
            `${indent}          const sLenNum = globalThis.Number(sLen);`,
            `${indent}          activeBudget.consumeBytes(sLenNum);`,
            `${indent}          dst[baseIdx + i] = $ob.decodeUTF8(buf, p, p + sLenNum);`,
            `${indent}          p += sLenNum;`,
            `${indent}        }`,
            `${indent}      }`,
            `${indent}      if (p !== bodyEnd) throw new globalThis.Error('omnibuf: invalid string array');`,
            `${indent}    } catch (err) {`,
            `${indent}      if (alreadySeen) dst.length = baseIdx;`,
            `${indent}      throw err;`,
            `${indent}    }`,
            `${indent}    pos = bodyEnd;`,
            `${indent}    break;`,
            `${indent}  }`,
            `${indent}}`,
            `${indent}const prev = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
            `${indent}const [arr, ok] = $ob.appendStringArrBody(prev, buf.subarray(pos, bodyEnd), activeBudget);`,
            `${indent}if (!ok) throw new globalThis.Error('omnibuf: invalid string array');`,
            `${indent}${prop} = arr; pos = bodyEnd;`,
          ].join('\n');
        case ProtoScalarType.BYTES:
          return [
            `${indent}const [body, nextPos] = $ob.readLenSlice(buf, pos, 2, n);`,
            `${indent}const prev = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
            `${indent}const [arr, ok] = $ob.appendBytesArrBody(prev, body, globalThis.Boolean(options?.zeroCopy), activeBudget);`,
            `${indent}if (!ok) throw new globalThis.Error('omnibuf: invalid bytes array');`,
            `${indent}${prop} = arr; pos = nextPos;`,
          ].join('\n');
        case ProtoScalarType.BOOL:
          return [
            `${indent}const [body, nextPos] = $ob.readLenSlice(buf, pos, 2, n);`,
            `${indent}const prev = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
            `${indent}const [arr, ok] = $ob.appendBoolArrBody(prev, body, activeBudget);`,
            `${indent}if (!ok) throw new globalThis.Error('omnibuf: invalid bool array');`,
            `${indent}${prop} = arr; pos = nextPos;`,
          ].join('\n');
        case ProtoScalarType.UINT32:
          return [
            `${indent}if (pos >= n) throw new globalThis.Error('omnibuf: invalid uint32 array');`,
            `${indent}const lb = buf[pos]!;`,
            `${indent}let bodyLen = 0;`,
            `${indent}if ((lb & 1) !== 0) {`,
            `${indent}  bodyLen = lb >>> 1;`,
            `${indent}  pos += 1;`,
            `${indent}} else if ((lb & 2) !== 0) {`,
            `${indent}  if (pos + 2 > n) throw new globalThis.Error('omnibuf: invalid uint32 array');`,
            `${indent}  bodyLen = (lb | (buf[pos + 1]! << 8)) >>> 2;`,
            `${indent}  pos += 2;`,
            `${indent}} else {`,
            `${indent}  const [body, nextPos] = $ob.readLenSlice(buf, pos, 2, n);`,
            `${indent}  const prev = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
            `${indent}  const [arr, ok] = $ob.appendUint32ArrBody(prev, body, activeBudget);`,
            `${indent}  if (!ok) throw new globalThis.Error('omnibuf: invalid uint32 array');`,
            `${indent}  ${prop} = arr as any; pos = nextPos;`,
            `${indent}  break;`,
            `${indent}}`,
            `${indent}const bodyEnd = pos + bodyLen;`,
            `${indent}if (bodyLen < 2 || bodyEnd > n) throw new globalThis.Error('omnibuf: invalid uint32 array');`,
            `${indent}if (buf[pos]! === 0 && (buf[pos + 1]! & 1) !== 0) {`,
            `${indent}  const count = buf[pos + 1]! >>> 1;`,
            `${indent}  let p = pos + 2;`,
            `${indent}  if (count > bodyEnd - p) throw new globalThis.Error('omnibuf: invalid uint32 array');`,
            `${indent}  activeBudget.consume(count, 8);`,
            `${indent}  let dst: number[];`,
            `${indent}  let baseIdx = 0;`,
            `${indent}  if (!alreadySeen) { dst = new globalThis.Array<number>(count); ${prop} = dst as any; } else {`,
            `${indent}    dst = ${prop} as number[];`,
            `${indent}    if (!globalThis.Array.isArray(dst)) { dst = new globalThis.Array<number>(count); ${prop} = dst as any; } else { baseIdx = dst.length; dst.length = baseIdx + count; }`,
            `${indent}  }`,
            `${indent}  try {`,
            `${indent}    for (let i = 0; i < count; i++) {`,
            `${indent}      if (p >= bodyEnd) throw new globalThis.Error('omnibuf: invalid uint32 array');`,
            `${indent}      const vb = buf[p]!;`,
            `${indent}      if ((vb & 1) !== 0) {`,
            `${indent}        dst[baseIdx + i] = vb >>> 1;`,
            `${indent}        p += 1;`,
            `${indent}      } else if ((vb & 2) !== 0) {`,
            `${indent}        if (p + 2 > bodyEnd) throw new globalThis.Error('omnibuf: invalid uint32 array');`,
            `${indent}        dst[baseIdx + i] = (vb | (buf[p + 1]! << 8)) >>> 2;`,
            `${indent}        p += 2;`,
            `${indent}      } else if ((vb & 4) !== 0) {`,
            `${indent}        if (p + 4 > bodyEnd) throw new globalThis.Error('omnibuf: invalid uint32 array');`,
            `${indent}        dst[baseIdx + i] = ((vb | (buf[p + 1]! << 8) | (buf[p + 2]! << 16) | (buf[p + 3]! << 24)) >>> 3) >>> 0;`,
            `${indent}        p += 4;`,
            `${indent}      } else {`,
            `${indent}        if (vb !== 0 || p + 9 > bodyEnd) throw new globalThis.Error('omnibuf: invalid uint32 array');`,
            `${indent}        dst[baseIdx + i] = (buf[p + 1]! | (buf[p + 2]! << 8) | (buf[p + 3]! << 16) | (buf[p + 4]! << 24)) >>> 0;`,
            `${indent}        p += 9;`,
            `${indent}      }`,
            `${indent}    }`,
            `${indent}    if (p !== bodyEnd) throw new globalThis.Error('omnibuf: invalid uint32 array');`,
            `${indent}  } catch (err) {`,
            `${indent}    if (alreadySeen) dst.length = baseIdx;`,
            `${indent}    throw err;`,
            `${indent}  }`,
            `${indent}  pos = bodyEnd;`,
            `${indent}  break;`,
            `${indent}}`,
            `${indent}const prev = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
            `${indent}const [arr, ok] = $ob.appendUint32ArrBody(prev, buf.subarray(pos, bodyEnd), activeBudget);`,
            `${indent}if (!ok) throw new globalThis.Error('omnibuf: invalid uint32 array');`,
            `${indent}${prop} = arr as any; pos = bodyEnd;`,
          ].join('\n');
        case ProtoScalarType.ENUM:
          return [
            `${indent}const [body, nextPos] = $ob.readLenSlice(buf, pos, 2, n);`,
            `${indent}const prev = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
            `${indent}const [arr, ok] = $ob.appendEnumArrBody(prev, body, activeBudget);`,
            `${indent}if (!ok) throw new globalThis.Error('omnibuf: invalid enum array');`,
            `${indent}${prop} = arr as any; pos = nextPos;`,
          ].join('\n');
        case ProtoScalarType.UINT64:
          return [
            `${indent}const [body, nextPos] = $ob.readLenSlice(buf, pos, 2, n);`,
            `${indent}const prev = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
            `${indent}const [arr, ok] = $ob.appendUintArrAutoBody(prev, body, activeBudget);`,
            `${indent}if (!ok) throw new globalThis.Error('omnibuf: invalid uint64 array');`,
            `${indent}${prop} = arr; pos = nextPos;`,
          ].join('\n');
        case ProtoScalarType.INT32:
        case ProtoScalarType.SINT32:
          return [
            `${indent}const [body, nextPos] = $ob.readLenSlice(buf, pos, 2, n);`,
            `${indent}const prev = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
            `${indent}const [arr, ok] = $ob.appendSint32ArrBody(prev, body, activeBudget);`,
            `${indent}if (!ok) throw new globalThis.Error('omnibuf: invalid sint32 array');`,
            `${indent}${prop} = arr as any; pos = nextPos;`,
          ].join('\n');
        case ProtoScalarType.INT64:
        case ProtoScalarType.SINT64:
          return [
            `${indent}const [body, nextPos] = $ob.readLenSlice(buf, pos, 2, n);`,
            `${indent}const prev = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
            `${indent}const [arr, ok] = $ob.appendSintArrAutoBody(prev, body, activeBudget);`,
            `${indent}if (!ok) throw new globalThis.Error('omnibuf: invalid sint array');`,
            `${indent}${prop} = arr as any; pos = nextPos;`,
          ].join('\n');
        case ProtoScalarType.FLOAT:
          return emitInlineFixedArrDecode(prop, indent, {
            elemWT: 8,
            elemSize: 4,
            errMsg: 'omnibuf: invalid float32 array',
            tsElemType: 'number',
            needsView: true,
            readBodyLines: ['dst[baseIdx + i] = view.getFloat32(p, true);'],
            fallbackAppend: '$ob.appendFloat32ArrBody',
          });
        case ProtoScalarType.DOUBLE:
          return emitInlineFixedArrDecode(prop, indent, {
            elemWT: 9,
            elemSize: 8,
            errMsg: 'omnibuf: invalid float64 array',
            tsElemType: 'number',
            needsView: true,
            readBodyLines: ['dst[baseIdx + i] = view.getFloat64(p, true);'],
            fallbackAppend: '$ob.appendFloat64ArrBody',
          });
        case ProtoScalarType.FIXED32:
        case ProtoScalarType.SFIXED32: {
          const expElemType = f.type === ProtoScalarType.SFIXED32 ? 6 : 4;
          const castOp = f.type === ProtoScalarType.SFIXED32 ? '| 0' : '>>> 0';
          return emitInlineFixedArrDecode(prop, indent, {
            elemWT: expElemType,
            elemSize: 4,
            errMsg: 'omnibuf: invalid fixed32 array',
            tsElemType: 'number',
            needsView: false,
            readBodyLines: [
              `dst[baseIdx + i] = (buf[p]! | (buf[p + 1]! << 8) | (buf[p + 2]! << 16) | (buf[p + 3]! << 24)) ${castOp};`,
            ],
          });
        }
        case ProtoScalarType.FIXED64:
        case ProtoScalarType.SFIXED64: {
          const isSigned = f.type === ProtoScalarType.SFIXED64;
          const expElemType = isSigned ? 7 : 5;
          return emitInlineFixedArrDecode(prop, indent, {
            elemWT: expElemType,
            elemSize: 8,
            errMsg: 'omnibuf: invalid fixed64 array',
            tsElemType: '(number | bigint)',
            needsView: false,
            readBodyLines: isSigned
              ? [
                  'const lo = (buf[p]! | (buf[p + 1]! << 8) | (buf[p + 2]! << 16) | (buf[p + 3]! << 24)) >>> 0;',
                  'const hi = (buf[p + 4]! | (buf[p + 5]! << 8) | (buf[p + 6]! << 16) | (buf[p + 7]! << 24)) | 0;',
                  'dst[baseIdx + i] = ((hi >= -0x1fffff && hi <= 0x1fffff) || (hi === -0x200000 && lo !== 0)) ? hi * 0x100000000 + lo : (globalThis.BigInt(hi) << 32n) + globalThis.BigInt(lo);',
                ]
              : [
                  'const lo = (buf[p]! | (buf[p + 1]! << 8) | (buf[p + 2]! << 16) | (buf[p + 3]! << 24)) >>> 0;',
                  'const hi = (buf[p + 4]! | (buf[p + 5]! << 8) | (buf[p + 6]! << 16) | (buf[p + 7]! << 24)) >>> 0;',
                  'dst[baseIdx + i] = hi <= 0x1fffff ? hi * 0x100000000 + lo : (globalThis.BigInt(hi) << 32n) | globalThis.BigInt(lo);',
                ],
          });
        }
        case ProtoScalarType.MESSAGE: {
          const sub = f.subMsgSymbol!;
          const subNeedsView = localMeta?.get(sub)?.needsDataView ?? true;
          const viewInitLines = subNeedsView
            ? [
                `${indent}      if (view === undefined && elemCount > 0) view = new globalThis.DataView(buf.buffer, buf.byteOffset, buf.byteLength);`,
              ]
            : [];
          const viewArg = subNeedsView ? ', view, activeBudget' : ', undefined, activeBudget';
          return [
            `${indent}if (pos >= n) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}let arrLen = 0;`,
            `${indent}const lb = buf[pos]!;`,
            `${indent}if ((lb & 1) !== 0) {`,
            `${indent}  arrLen = lb >>> 1;`,
            `${indent}  pos += 1;`,
            `${indent}} else if ((lb & 2) !== 0) {`,
            `${indent}  if (pos + 2 > n) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}  arrLen = (lb | (buf[pos + 1]! << 8)) >>> 2;`,
            `${indent}  pos += 2;`,
            `${indent}} else if ((lb & 4) !== 0) {`,
            `${indent}  if (pos + 4 > n) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}  arrLen = ((lb | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16) | (buf[pos + 3]! << 24)) >>> 3) >>> 0;`,
            `${indent}  pos += 4;`,
            `${indent}} else {`,
            `${indent}  const [arrPayload, nextPos] = $ob.readLenSlice(buf, pos, 2, n);`,
            `${indent}  const [elemCount, ok] = $ob.countSubMsgArrElems(arrPayload);`,
            `${indent}  if (!ok) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}  activeBudget.consume(elemCount, 8);`,
            `${indent}  const elems = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
            `${indent}  let [, , p] = $ob.parseArrayHeader(arrPayload);`,
            `${indent}  for (let i = 0; i < elemCount; i++) {`,
            `${indent}    const [el, en] = $ob.decodeVarintBigInt(arrPayload, p);`,
            `${indent}    p += en;`,
            `${indent}    const elNum = globalThis.Number(el);`,
            `${indent}    elems.push(decode${sub}(arrPayload, undefined, depth + 2, options, p, p + elNum, undefined, activeBudget));`,
            `${indent}    p += elNum;`,
            `${indent}  }`,
            `${indent}  ${prop} = elems; pos = nextPos;`,
            `${indent}  break;`,
            `${indent}}`,
            `${indent}const arrEnd = pos + arrLen;`,
            `${indent}if (arrLen < 2 || arrEnd > n) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}if (buf[pos]! === 12) {`,
            `${indent}  let elemCount = -1;`,
            `${indent}  let p = pos + 1;`,
            `${indent}  const cb = buf[p]!;`,
            `${indent}  if ((cb & 1) !== 0) {`,
            `${indent}    elemCount = cb >>> 1;`,
            `${indent}    p += 1;`,
            `${indent}  } else if ((cb & 2) !== 0) {`,
            `${indent}    if (p + 2 > arrEnd) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}    elemCount = (cb | (buf[p + 1]! << 8)) >>> 2;`,
            `${indent}    p += 2;`,
            `${indent}  } else if ((cb & 4) !== 0) {`,
            `${indent}    if (p + 4 > arrEnd) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}    elemCount = ((cb | (buf[p + 1]! << 8) | (buf[p + 2]! << 16) | (buf[p + 3]! << 24)) >>> 3) >>> 0;`,
            `${indent}    p += 4;`,
            `${indent}  }`,
            `${indent}  if (elemCount >= 0) {`,
            `${indent}    if (elemCount === 0 ? p !== arrEnd : elemCount > arrEnd - p) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}    activeBudget.consume(elemCount, 8);`,
            `${indent}    let elems: ${sub}[];`,
            `${indent}    let baseIdx = 0;`,
            `${indent}    if (!alreadySeen) { elems = new globalThis.Array<${sub}>(elemCount); ${prop} = elems; } else {`,
            `${indent}      elems = ${prop};`,
            `${indent}      if (!globalThis.Array.isArray(elems)) { elems = new globalThis.Array<${sub}>(elemCount); ${prop} = elems; } else { baseIdx = elems.length; elems.length = baseIdx + elemCount; }`,
            `${indent}    }`,
            `${indent}    try {`,
            ...viewInitLines,
            `${indent}      for (let i = 0; i < elemCount; i++) {`,
            `${indent}        if (p >= arrEnd) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}        let elNum = 0;`,
            `${indent}        const eb0 = buf[p]!;`,
            `${indent}        if ((eb0 & 1) !== 0) {`,
            `${indent}          elNum = eb0 >>> 1;`,
            `${indent}          p += 1;`,
            `${indent}        } else if ((eb0 & 2) !== 0) {`,
            `${indent}          if (p + 2 > arrEnd) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}          elNum = (eb0 | (buf[p + 1]! << 8)) >>> 2;`,
            `${indent}          p += 2;`,
            `${indent}        } else if ((eb0 & 4) !== 0) {`,
            `${indent}          if (p + 4 > arrEnd) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}          elNum = ((eb0 | (buf[p + 1]! << 8) | (buf[p + 2]! << 16) | (buf[p + 3]! << 24)) >>> 3) >>> 0;`,
            `${indent}          p += 4;`,
            `${indent}        } else {`,
            `${indent}          const [el, en] = $ob.decodeVarintBigInt(buf, p, arrEnd);`,
            `${indent}          if (en === 0 || el > globalThis.BigInt(arrEnd - (p + en))) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}          p += en;`,
            `${indent}          elNum = globalThis.Number(el);`,
            `${indent}        }`,
            `${indent}        if (p + elNum > arrEnd) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}        elems[baseIdx + i] = decode${sub}(buf, undefined, depth + 2, options, p, p + elNum${viewArg});`,
            `${indent}        p += elNum;`,
            `${indent}      }`,
            `${indent}      if (p !== arrEnd) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}    } catch (err) {`,
            `${indent}      if (alreadySeen) elems.length = baseIdx;`,
            `${indent}      throw err;`,
            `${indent}    }`,
            `${indent}    pos = arrEnd;`,
            `${indent}    break;`,
            `${indent}  }`,
            `${indent}}`,
            `${indent}const arrPayload = buf.subarray(pos, arrEnd);`,
            `${indent}const [elemCount, ok] = $ob.countSubMsgArrElems(arrPayload);`,
            `${indent}if (!ok) throw new globalThis.Error('omnibuf: corrupt submsg array');`,
            `${indent}activeBudget.consume(elemCount, 8);`,
            `${indent}const elems = alreadySeen && globalThis.Array.isArray(${prop}) ? ${prop} : [];`,
            `${indent}let [, , p] = $ob.parseArrayHeader(arrPayload);`,
            `${indent}for (let i = 0; i < elemCount; i++) {`,
            `${indent}  const [el, en] = $ob.decodeVarintBigInt(arrPayload, p);`,
            `${indent}  p += en;`,
            `${indent}  const elNum = globalThis.Number(el);`,
            `${indent}  elems.push(decode${sub}(arrPayload, undefined, depth + 2, options, p, p + elNum, undefined, activeBudget));`,
            `${indent}  p += elNum;`,
            `${indent}}`,
            `${indent}${prop} = elems; pos = arrEnd;`,
          ].join('\n');
        }
        default:
          return '';
      }
    })();
    return bodyCode ? depthGuard + bodyCode : '';
  }

  switch (f.type) {
    case ProtoScalarType.UINT32:
      return [
        `${indent}if (pos >= n) throw new globalThis.Error('omnibuf: truncated uint32');`,
        `${indent}const vb = buf[pos]!;`,
        `${indent}let u32Val = 0;`,
        `${indent}if ((vb & 1) !== 0) {`,
        `${indent}  u32Val = vb >>> 1;`,
        `${indent}  pos += 1;`,
        `${indent}} else if ((vb & 2) !== 0) {`,
        `${indent}  if (pos + 2 > n) throw new globalThis.Error('omnibuf: truncated uint32');`,
        `${indent}  u32Val = (vb | (buf[pos + 1]! << 8)) >>> 2;`,
        `${indent}  pos += 2;`,
        `${indent}} else if ((vb & 4) !== 0) {`,
        `${indent}  if (pos + 4 > n) throw new globalThis.Error('omnibuf: truncated uint32');`,
        `${indent}  u32Val = ((vb | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16) | (buf[pos + 3]! << 24)) >>> 3) >>> 0;`,
        `${indent}  pos += 4;`,
        `${indent}} else {`,
        `${indent}  if (vb !== 0 || pos + 9 > n) throw new globalThis.Error('omnibuf: truncated uint32');`,
        `${indent}  u32Val = (buf[pos + 1]! | (buf[pos + 2]! << 8) | (buf[pos + 3]! << 16) | (buf[pos + 4]! << 24)) >>> 0;`,
        `${indent}  pos += 9;`,
        `${indent}}`,
        `${indent}${emitAssignDecodedField(f, 'u32Val as any')}`,
      ].join('\n');
    case ProtoScalarType.UINT64:
      return [
        `${indent}if (pos >= n) throw new globalThis.Error('omnibuf: truncated uint64');`,
        `${indent}const vb = buf[pos]!;`,
        `${indent}let u64Val: number | bigint;`,
        `${indent}if ((vb & 1) !== 0) {`,
        `${indent}  u64Val = vb >>> 1;`,
        `${indent}  pos += 1;`,
        `${indent}} else if ((vb & 2) !== 0) {`,
        `${indent}  if (pos + 2 > n) throw new globalThis.Error('omnibuf: truncated uint64');`,
        `${indent}  u64Val = (vb | (buf[pos + 1]! << 8)) >>> 2;`,
        `${indent}  pos += 2;`,
        `${indent}} else if ((vb & 4) !== 0) {`,
        `${indent}  if (pos + 4 > n) throw new globalThis.Error('omnibuf: truncated uint64');`,
        `${indent}  u64Val = ((vb | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16) | (buf[pos + 3]! << 24)) >>> 3) >>> 0;`,
        `${indent}  pos += 4;`,
        `${indent}} else {`,
        `${indent}  if (vb !== 0 || pos + 9 > n) throw new globalThis.Error('omnibuf: truncated uint64');`,
        `${indent}  const lo = (buf[pos + 1]! | (buf[pos + 2]! << 8) | (buf[pos + 3]! << 16) | (buf[pos + 4]! << 24)) >>> 0;`,
        `${indent}  const hi = (buf[pos + 5]! | (buf[pos + 6]! << 8) | (buf[pos + 7]! << 16) | (buf[pos + 8]! << 24)) >>> 0;`,
        `${indent}  u64Val = hi <= 0x1fffff ? hi * 0x100000000 + lo : (globalThis.BigInt(hi) << 32n) | globalThis.BigInt(lo);`,
        `${indent}  pos += 9;`,
        `${indent}}`,
        `${indent}${emitAssignDecodedField(f, 'u64Val')}`,
      ].join('\n');
    case ProtoScalarType.INT32:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.ENUM:
      return [
        `${indent}if (pos >= n) throw new globalThis.Error('omnibuf: truncated int32/enum');`,
        `${indent}const vb = buf[pos]!;`,
        `${indent}let i32Val = 0;`,
        `${indent}if ((vb & 1) !== 0) {`,
        `${indent}  const u = vb >>> 1;`,
        `${indent}  i32Val = (u >>> 1) ^ -(u & 1);`,
        `${indent}  pos += 1;`,
        `${indent}} else if ((vb & 2) !== 0) {`,
        `${indent}  if (pos + 2 > n) throw new globalThis.Error('omnibuf: truncated int32/enum');`,
        `${indent}  const u = (vb | (buf[pos + 1]! << 8)) >>> 2;`,
        `${indent}  i32Val = (u >>> 1) ^ -(u & 1);`,
        `${indent}  pos += 2;`,
        `${indent}} else if ((vb & 4) !== 0) {`,
        `${indent}  if (pos + 4 > n) throw new globalThis.Error('omnibuf: truncated int32/enum');`,
        `${indent}  const u = ((vb | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16) | (buf[pos + 3]! << 24)) >>> 3) >>> 0;`,
        `${indent}  i32Val = (u >>> 1) ^ -(u & 1);`,
        `${indent}  pos += 4;`,
        `${indent}} else {`,
        `${indent}  const [v, vn] = $ob.decodeVarintBigInt(buf, pos, n);`,
        `${indent}  if (vn === 0) throw new globalThis.Error('omnibuf: truncated int32/enum');`,
        `${indent}  i32Val = $ob.decodeZigZag32(v);`,
        `${indent}  pos += vn;`,
        `${indent}}`,
        `${indent}${emitAssignDecodedField(f, 'i32Val as any')}`,
      ].join('\n');
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT64:
      return [
        `${indent}if (pos >= n) throw new globalThis.Error('omnibuf: truncated int64');`,
        `${indent}const vb = buf[pos]!;`,
        `${indent}let i64Val: number | bigint;`,
        `${indent}if ((vb & 1) !== 0) {`,
        `${indent}  const u = vb >>> 1;`,
        `${indent}  i64Val = (u >>> 1) ^ -(u & 1);`,
        `${indent}  pos += 1;`,
        `${indent}} else if ((vb & 2) !== 0) {`,
        `${indent}  if (pos + 2 > n) throw new globalThis.Error('omnibuf: truncated int64');`,
        `${indent}  const u = (vb | (buf[pos + 1]! << 8)) >>> 2;`,
        `${indent}  i64Val = (u >>> 1) ^ -(u & 1);`,
        `${indent}  pos += 2;`,
        `${indent}} else if ((vb & 4) !== 0) {`,
        `${indent}  if (pos + 4 > n) throw new globalThis.Error('omnibuf: truncated int64');`,
        `${indent}  const u = ((vb | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16) | (buf[pos + 3]! << 24)) >>> 3) >>> 0;`,
        `${indent}  i64Val = (u >>> 1) ^ -(u & 1);`,
        `${indent}  pos += 4;`,
        `${indent}} else {`,
        `${indent}  if (vb !== 0 || pos + 9 > n) throw new globalThis.Error('omnibuf: truncated int64');`,
        `${indent}  const lo = (buf[pos + 1]! | (buf[pos + 2]! << 8) | (buf[pos + 3]! << 16) | (buf[pos + 4]! << 24)) >>> 0;`,
        `${indent}  const hi = (buf[pos + 5]! | (buf[pos + 6]! << 8) | (buf[pos + 7]! << 16) | (buf[pos + 8]! << 24)) >>> 0;`,
        `${indent}  if (hi < 0x3fffff || (hi === 0x3fffff && lo !== 0xffffffff)) {`,
        `${indent}    const half = hi * 2147483648 + (lo >>> 1);`,
        `${indent}    i64Val = (lo & 1) === 0 ? half : -(half + 1);`,
        `${indent}  } else {`,
        `${indent}    const u64 = (globalThis.BigInt(hi) << 32n) | globalThis.BigInt(lo);`,
        `${indent}    i64Val = globalThis.BigInt.asIntN(64, (u64 >> 1n) ^ -(u64 & 1n));`,
        `${indent}  }`,
        `${indent}  pos += 9;`,
        `${indent}}`,
        `${indent}${emitAssignDecodedField(f, 'i64Val')}`,
      ].join('\n');
    case ProtoScalarType.BOOL:
      return `${indent}${emitAssignDecodedField(f, 'wt === 3')}`;
    case ProtoScalarType.STRING:
      return [
        `${indent}if (pos >= n) throw new globalThis.Error('omnibuf: truncated string');`,
        `${indent}const sb = buf[pos]!;`,
        `${indent}if ((sb & 1) !== 0) {`,
        `${indent}  const sLen = sb >>> 1;`,
        `${indent}  pos += 1;`,
        `${indent}  if (pos + sLen > n) throw new globalThis.Error('omnibuf: truncated string');`,
        `${indent}  activeBudget.consumeBytes(sLen);`,
        `${indent}  ${emitAssignDecodedField(f, '$ob.decodeUTF8Len(buf, pos, sLen)')}`,
        `${indent}  pos += sLen;`,
        `${indent}} else {`,
        `${indent}  const [s, nextPos] = $ob.readLenSlice(buf, pos, 0, n);`,
        `${indent}  activeBudget.consumeBytes(s.length);`,
        `${indent}  ${emitAssignDecodedField(f, '$ob.decodeUTF8(s)')}`,
        `${indent}  pos = nextPos;`,
        `${indent}}`,
      ].join('\n');
    case ProtoScalarType.BYTES:
      return [
        `${indent}const [b, nextPos] = $ob.readLenSlice(buf, pos, 0, n);`,
        `${indent}activeBudget.consumeBytes(b.length);`,
        `${indent}${emitAssignDecodedField(f, 'options?.zeroCopy ? b : b.slice()')}`,
        `${indent}pos = nextPos;`,
      ].join('\n');
    case ProtoScalarType.FLOAT:
      return [
        `${indent}if (n - pos < 4) throw new globalThis.Error('omnibuf: truncated float32');`,
        `${indent}if (view === undefined) view = new globalThis.DataView(buf.buffer, buf.byteOffset, buf.byteLength);`,
        `${indent}${emitAssignDecodedField(f, 'view.getFloat32(pos, true)')}`,
        `${indent}pos += 4;`,
      ].join('\n');
    case ProtoScalarType.FIXED32:
      return [
        `${indent}if (n - pos < 4) throw new globalThis.Error('omnibuf: truncated fixed32');`,
        `${indent}const bits = (buf[pos]! | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16) | (buf[pos + 3]! << 24)) >>> 0;`,
        `${indent}${emitAssignDecodedField(f, 'bits')}`,
        `${indent}pos += 4;`,
      ].join('\n');
    case ProtoScalarType.SFIXED32:
      return [
        `${indent}if (n - pos < 4) throw new globalThis.Error('omnibuf: truncated sfixed32');`,
        `${indent}const bits = (buf[pos]! | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16) | (buf[pos + 3]! << 24)) | 0;`,
        `${indent}${emitAssignDecodedField(f, 'bits')}`,
        `${indent}pos += 4;`,
      ].join('\n');
    case ProtoScalarType.DOUBLE:
      return [
        `${indent}if (n - pos < 8) throw new globalThis.Error('omnibuf: truncated float64');`,
        `${indent}if (view === undefined) view = new globalThis.DataView(buf.buffer, buf.byteOffset, buf.byteLength);`,
        `${indent}${emitAssignDecodedField(f, 'view.getFloat64(pos, true)')}`,
        `${indent}pos += 8;`,
      ].join('\n');
    case ProtoScalarType.FIXED64:
      return [
        `${indent}if (n - pos < 8) throw new globalThis.Error('omnibuf: truncated fixed64');`,
        `${indent}const lo = (buf[pos]! | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16) | (buf[pos + 3]! << 24)) >>> 0;`,
        `${indent}const hi = (buf[pos + 4]! | (buf[pos + 5]! << 8) | (buf[pos + 6]! << 16) | (buf[pos + 7]! << 24)) >>> 0;`,
        `${indent}${emitAssignDecodedField(f, 'hi <= 0x1fffff ? hi * 0x100000000 + lo : (globalThis.BigInt(hi) << 32n) | globalThis.BigInt(lo)')}`,
        `${indent}pos += 8;`,
      ].join('\n');
    case ProtoScalarType.SFIXED64:
      return [
        `${indent}if (n - pos < 8) throw new globalThis.Error('omnibuf: truncated sfixed64');`,
        `${indent}const lo = (buf[pos]! | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16) | (buf[pos + 3]! << 24)) >>> 0;`,
        `${indent}const hi = (buf[pos + 4]! | (buf[pos + 5]! << 8) | (buf[pos + 6]! << 16) | (buf[pos + 7]! << 24)) | 0;`,
        `${indent}${emitAssignDecodedField(f, '((hi >= -0x1fffff && hi <= 0x1fffff) || (hi === -0x200000 && lo !== 0)) ? hi * 0x100000000 + lo : (globalThis.BigInt(hi) << 32n) + globalThis.BigInt(lo)')}`,
        `${indent}pos += 8;`,
      ].join('\n');
    case ProtoScalarType.MESSAGE: {
      const sub = f.subMsgSymbol!;
      const subNeedsView = localMeta?.get(sub)?.needsDataView ?? true;
      const viewArg = subNeedsView ? ', view, activeBudget' : ', undefined, activeBudget';
      const existingExpr = f.oneofLocalName
        ? `((out as any).${f.oneofLocalName}?.case === ${JSON.stringify(f.localName)} ? (out as any).${f.oneofLocalName}.value : undefined)`
        : prop;
      const mergeExpr = f.oneofLocalName
        ? 'alreadySeen && existing !== undefined && existing !== null'
        : 'alreadySeen';
      return [
        `${indent}if (pos >= n) throw new globalThis.Error('omnibuf: truncated submsg');`,
        `${indent}let subLen = 0;`,
        `${indent}const lb = buf[pos]!;`,
        `${indent}if ((lb & 1) !== 0) {`,
        `${indent}  subLen = lb >>> 1;`,
        `${indent}  pos += 1;`,
        `${indent}} else if ((lb & 2) !== 0) {`,
        `${indent}  if (pos + 2 > n) throw new globalThis.Error('omnibuf: truncated submsg');`,
        `${indent}  subLen = (lb | (buf[pos + 1]! << 8)) >>> 2;`,
        `${indent}  pos += 2;`,
        `${indent}} else {`,
        `${indent}  const [subBytes, nextPos] = $ob.readLenSlice(buf, pos, 0, n);`,
        `${indent}  const existing = ${existingExpr};`,
        `${indent}  const doMerge = ${mergeExpr};`,
        `${indent}  const decodedSub = decode${sub}(subBytes, doMerge ? (existing ?? undefined) : undefined, depth + 1, doMerge ? { ...options, merge: true } : options, 0, subBytes.length, undefined, activeBudget);`,
        `${indent}  ${emitAssignDecodedField(f, 'decodedSub')}`,
        `${indent}  pos = nextPos;`,
        `${indent}  break;`,
        `${indent}}`,
        `${indent}if (pos + subLen > n) throw new globalThis.Error('omnibuf: truncated submsg');`,
        `${indent}const existing = ${existingExpr};`,
        `${indent}const doMerge = ${mergeExpr};`,
        `${indent}const decodedSub = decode${sub}(buf, doMerge ? (existing ?? undefined) : undefined, depth + 1, doMerge ? { ...options, merge: true } : options, pos, pos + subLen${viewArg});`,
        `${indent}${emitAssignDecodedField(f, 'decodedSub')}`,
        `${indent}pos += subLen;`,
      ].join('\n');
    }
    default:
      return '';
  }
}

function wireMaskForField(f: ResolvedField): number {
  switch (f.type) {
    case ProtoScalarType.UINT32:
    case ProtoScalarType.UINT64:
      return 1 << 0;
    case ProtoScalarType.INT32:
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT32:
    case ProtoScalarType.SINT64:
    case ProtoScalarType.ENUM:
      return 1 << 1;
    case ProtoScalarType.BOOL:
      return (1 << 2) | (1 << 3);
    case ProtoScalarType.FIXED32:
      return 1 << 4;
    case ProtoScalarType.FIXED64:
      return 1 << 5;
    case ProtoScalarType.SFIXED32:
      return 1 << 6;
    case ProtoScalarType.SFIXED64:
      return 1 << 7;
    case ProtoScalarType.FLOAT:
      return 1 << 8;
    case ProtoScalarType.DOUBLE:
      return 1 << 9;
    case ProtoScalarType.STRING:
      return 1 << 10;
    case ProtoScalarType.BYTES:
      return 1 << 11;
    case ProtoScalarType.MESSAGE:
      return 1 << 12;
    default:
      return 1 << 0;
  }
}

function emitOpaqueGetterBody(f: ResolvedField, oneof?: ResolvedOneof): string {
  const num = f.number;
  if (f.isMap) {
    const keyKind = schemaTypeString({ type: f.mapKeyType, repeated: false, isMap: false });
    const valKind = schemaTypeString({ type: f.mapValType, repeated: false, isMap: false });
    const subDecoder = f.mapValMsgSymbol
      ? `(sub) => decode${f.mapValMsgSymbol}(sub, undefined, this._depth + 2)`
      : 'undefined';
    return `if (this._depth + 1 > $ob.MaxNestingDepth) { throw new globalThis.Error(\`omnibuf: nesting depth \${this._depth + 1} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`); } if (this.${f.storageProp} === undefined) { this.${f.storageProp} = $ob.readTypedMap(this._raw, ${num}, ${JSON.stringify(keyKind)}, ${JSON.stringify(valKind)}, ${subDecoder}, this._depth)[0]; } return this.${f.storageProp}!;`;
  }
  if (f.repeated) {
    let readExpr: string;
    switch (f.type) {
      case ProtoScalarType.STRING:
        readExpr = `$ob.readStringArr(__src, ${num}, this._depth)[0]`;
        break;
      case ProtoScalarType.BYTES:
        readExpr = `$ob.readBytesArr(__src, ${num}, this._depth)[0]`;
        break;
      case ProtoScalarType.BOOL:
        readExpr = `$ob.readBoolArr(__src, ${num}, this._depth)[0]`;
        break;
      case ProtoScalarType.UINT32:
        readExpr = `$ob.readUint32Arr(__src, ${num}, this._depth)[0] as any`;
        break;
      case ProtoScalarType.ENUM:
        readExpr = `$ob.readEnumArr(__src, ${num}, this._depth)[0] as any`;
        break;
      case ProtoScalarType.UINT64:
        readExpr = `$ob.readUintArr(__src, ${num}, this._depth)[0]`;
        break;
      case ProtoScalarType.SINT32:
      case ProtoScalarType.INT32:
        readExpr = `$ob.readSint32Arr(__src, ${num}, this._depth)[0]`;
        break;
      case ProtoScalarType.SINT64:
      case ProtoScalarType.INT64:
        readExpr = `$ob.readSintArr(__src, ${num}, this._depth)[0]`;
        break;
      case ProtoScalarType.FLOAT:
        readExpr = `$ob.readFloat32Arr(__src, ${num}, this._depth)[0]`;
        break;
      case ProtoScalarType.DOUBLE:
        readExpr = `$ob.readFloat64Arr(__src, ${num}, this._depth)[0]`;
        break;
      case ProtoScalarType.FIXED32:
        readExpr = `$ob.readFixed32Arr(__src, ${num}, this._depth)[0]`;
        break;
      case ProtoScalarType.SFIXED32:
        readExpr = `$ob.readSfixed32Arr(__src, ${num}, this._depth)[0]`;
        break;
      case ProtoScalarType.FIXED64:
        readExpr = `$ob.readFixed64Arr(__src, ${num}, this._depth)[0]`;
        break;
      case ProtoScalarType.SFIXED64:
        readExpr = `$ob.readSfixed64Arr(__src, ${num}, this._depth)[0]`;
        break;
      case ProtoScalarType.MESSAGE:
        readExpr = `$ob.readSubMsgArrDecoded(__src, ${num}, (sub) => decode${f.subMsgSymbol}(sub, undefined, this._depth + 2), this._depth)[0]`;
        break;
      default:
        readExpr = `[]`;
        break;
    }
    return `if (this._depth + 1 > $ob.MaxNestingDepth) { throw new globalThis.Error(\`omnibuf: nesting depth \${this._depth + 1} exceeds MaxNestingDepth (\${$ob.MaxNestingDepth})\`); } if (this.${f.storageProp} === undefined) { const __src = this._sliceField(${num}); this.${f.storageProp} = __src ? ${readExpr} : []; } return this.${f.storageProp}!;`;
  }
  if (f.explicitPresence || f.oneofLocalName) {
    const srcExpr = oneof ? 'slice' : '__src';
    const absentExpr =
      f.hasCustomDefault && f.defaultExpr !== undefined ? f.defaultExpr : 'undefined';
    const oneofPreamble = oneof
      ? `const slice = $ob.activeOneofSlice(this._raw, ${num}, [${oneof.fields.map((of) => `[${of.number}, ${wireMaskForField(of)}]`).join(', ')}], this._depth); if (!slice) return ${absentExpr}; `
      : `const __src = this._sliceField(${num}); if (!__src) return ${absentExpr}; `;
    switch (f.type) {
      case ProtoScalarType.UINT32:
        return `${oneofPreamble}const [v, ok] = $ob.readUint32(${srcExpr}, ${num}, this._depth); return (ok ? v : ${absentExpr}) as any;`;
      case ProtoScalarType.ENUM:
        return `${oneofPreamble}const [v, ok] = $ob.readEnum(${srcExpr}, ${num}, this._depth); return (ok ? v : ${absentExpr}) as any;`;
      case ProtoScalarType.UINT64:
        return `${oneofPreamble}const [v, ok] = $ob.readUintAuto(${srcExpr}, ${num}, this._depth); return ok ? v : ${absentExpr};`;
      case ProtoScalarType.INT32:
      case ProtoScalarType.SINT32:
        return `${oneofPreamble}const [v, ok] = $ob.readInt32(${srcExpr}, ${num}, this._depth); return ok ? v : ${absentExpr};`;
      case ProtoScalarType.INT64:
      case ProtoScalarType.SINT64:
        return `${oneofPreamble}const [v, ok] = $ob.readIntAuto(${srcExpr}, ${num}, this._depth); return ok ? v : ${absentExpr};`;
      case ProtoScalarType.BOOL:
        return `${oneofPreamble}const [v, ok] = $ob.readBool(${srcExpr}, ${num}, this._depth); return ok ? v : ${absentExpr};`;
      case ProtoScalarType.STRING:
        return `${oneofPreamble}const [v, ok] = $ob.readString(${srcExpr}, ${num}, this._depth); return ok ? v : ${absentExpr};`;
      case ProtoScalarType.BYTES:
        return `${oneofPreamble}const [v, ok] = $ob.readBytes(${srcExpr}, ${num}, this._depth); return ok ? v : ${absentExpr};`;
      case ProtoScalarType.FIXED32:
        return `${oneofPreamble}const [v, ok] = $ob.readFixed32(${srcExpr}, ${num}, this._depth); return ok ? v : ${absentExpr};`;
      case ProtoScalarType.SFIXED32:
        return `${oneofPreamble}const [v, ok] = $ob.readSfixed32(${srcExpr}, ${num}, this._depth); return ok ? v : ${absentExpr};`;
      case ProtoScalarType.FLOAT:
        return `${oneofPreamble}const [v, ok] = $ob.readFloat32(${srcExpr}, ${num}, this._depth); return ok ? v : ${absentExpr};`;
      case ProtoScalarType.FIXED64:
        return `${oneofPreamble}const [v, ok] = $ob.readFixed64Auto(${srcExpr}, ${num}, this._depth); return ok ? v : ${absentExpr};`;
      case ProtoScalarType.SFIXED64:
        return `${oneofPreamble}const [v, ok] = $ob.readSfixed64Auto(${srcExpr}, ${num}, this._depth); return ok ? v : ${absentExpr};`;
      case ProtoScalarType.DOUBLE:
        return `${oneofPreamble}const [v, ok] = $ob.readFloat64(${srcExpr}, ${num}, this._depth); return ok ? v : ${absentExpr};`;
      case ProtoScalarType.MESSAGE:
        return `${oneofPreamble}const [v, ok] = $ob.readSubMsgMerged<${f.subMsgSymbol}>(${srcExpr}, ${num}, (sub, target, merge, s, e) => decode${f.subMsgSymbol}(sub, target, this._depth + 1, merge ? { merge: true } : undefined, s, e), this._depth); return ok ? v : undefined;`;
      default:
        return `return ${absentExpr} as any;`;
    }
  }
  switch (f.type) {
    case ProtoScalarType.UINT32:
      return `const __src = this._sliceField(${num}); return (__src ? $ob.readUint32(__src, ${num}, this._depth)[0] : 0) as any;`;
    case ProtoScalarType.ENUM: {
      const enumDef = f.hasCustomDefault && f.defaultExpr !== undefined ? f.defaultExpr : '0';
      return `const __src = this._sliceField(${num}); return (__src ? $ob.readEnum(__src, ${num}, this._depth)[0] : ${enumDef}) as any;`;
    }
    case ProtoScalarType.UINT64:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readUintAuto(__src, ${num}, this._depth)[0] : 0;`;
    case ProtoScalarType.INT32:
    case ProtoScalarType.SINT32:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readInt32(__src, ${num}, this._depth)[0] : 0;`;
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT64:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readIntAuto(__src, ${num}, this._depth)[0] : 0;`;
    case ProtoScalarType.BOOL:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readBool(__src, ${num}, this._depth)[0] : false;`;
    case ProtoScalarType.STRING:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readString(__src, ${num}, this._depth)[0] : '';`;
    case ProtoScalarType.BYTES:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readBytes(__src, ${num}, this._depth)[0] : new globalThis.Uint8Array(0);`;
    case ProtoScalarType.FIXED32:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readFixed32(__src, ${num}, this._depth)[0] : 0;`;
    case ProtoScalarType.SFIXED32:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readSfixed32(__src, ${num}, this._depth)[0] : 0;`;
    case ProtoScalarType.FLOAT:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readFloat32(__src, ${num}, this._depth)[0] : 0;`;
    case ProtoScalarType.FIXED64:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readFixed64Auto(__src, ${num}, this._depth)[0] : 0;`;
    case ProtoScalarType.SFIXED64:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readSfixed64Auto(__src, ${num}, this._depth)[0] : 0;`;
    case ProtoScalarType.DOUBLE:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readFloat64(__src, ${num}, this._depth)[0] : 0;`;
    case ProtoScalarType.MESSAGE:
      return `if (this.${f.storageProp} === undefined) { const __src = this._sliceField(${num}); this.${f.storageProp} = __src ? $ob.readSubMsgMerged<${f.subMsgSymbol}>(__src, ${num}, (sub, target, merge, s, e) => decode${f.subMsgSymbol}(sub, target, this._depth + 1, merge ? { merge: true } : undefined, s, e), this._depth)[0] : null; } return this.${f.storageProp};`;
    default:
      return `const __src = this._sliceField(${num}); return __src ? $ob.readUint(__src, ${num}, this._depth)[0] : 0;`;
  }
}

function emitOpaqueHasBody(f: ResolvedField, oneof?: ResolvedOneof): string {
  const num = f.number;
  const preamble = oneof
    ? `const __src = $ob.activeOneofSlice(this._raw, ${num}, [${oneof.fields.map((of) => `[${of.number}, ${wireMaskForField(of)}]`).join(', ')}], this._depth); if (!__src) return false; `
    : `const __src = this._sliceField(${num}); if (!__src) return false; `;
  switch (f.type) {
    case ProtoScalarType.UINT32:
      return `${preamble}return $ob.readUint32(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.ENUM:
      return `${preamble}return $ob.readEnum(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.UINT64:
      return `${preamble}return $ob.readUintAuto(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.INT32:
    case ProtoScalarType.SINT32:
      return `${preamble}return $ob.readInt32(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.INT64:
    case ProtoScalarType.SINT64:
      return `${preamble}return $ob.readIntAuto(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.BOOL:
      return `${preamble}return $ob.readBool(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.STRING:
      return `${preamble}return $ob.readStringBytes(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.BYTES:
      return `${preamble}return $ob.readBytesView(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.FIXED32:
      return `${preamble}return $ob.readFixed32(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.SFIXED32:
      return `${preamble}return $ob.readSfixed32(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.FLOAT:
      return `${preamble}return $ob.readFloat32(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.FIXED64:
      return `${preamble}return $ob.readFixed64(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.SFIXED64:
      return `${preamble}return $ob.readSfixed64(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.DOUBLE:
      return `${preamble}return $ob.readFloat64(__src, ${num}, this._depth)[1];`;
    case ProtoScalarType.MESSAGE:
      return `${preamble}return $ob.readSubMsg(__src, ${num}, this._depth)[1];`;
    default:
      return `${preamble}return false;`;
  }
}

/**
 * Generate a TypeScript module (`*_omnibuf.pb.ts`) for a `FileDescriptorProtoJSON`.
 */
export function generateFileCode(
  file: FileDescriptorProtoJSON,
  allFiles?: FileDescriptorProtoJSON[],
): GeneratedFile {
  const origFile = file;
  const rawAllFiles = allFiles && allFiles.length > 0 ? allFiles : [file];
  const enumMetaMap = buildEnumMetaMap(rawAllFiles);
  file = resolveEditionFile(file, rawAllFiles);
  const resolvedAllFiles = rawAllFiles.map((f) => (f === origFile ? file : f));
  const fileName = file.name ?? 'messages.proto';
  const safeFileComment = fileName.replace(/[\r\n]+/g, ' ');
  const isProto2 = file.syntax === 'proto2';
  if ((file.extension ?? []).some((ext) => !isDescriptorOptionExtension(ext))) {
    throw new Error(`omnibuf: proto2 extensions are not supported (${safeFileComment})`);
  }
  const pkg = file.package ?? '';
  const registry = buildSymbolRegistry(resolvedAllFiles);

  // Collect all enums and messages declared in THIS file in declaration order
  const localEnums: EnumSymbolInfo[] = [];
  const localMessages: MessageSymbolInfo[] = [];
  const localExportNames = new Set<string>(['$ob', 'globalThis']);

  const registerMessageExports = (exportName: string): void => {
    localExportNames.add(exportName);
    localExportNames.add(`${exportName}Msg`);
    localExportNames.add(`${exportName}Schema`);
    localExportNames.add(`create${exportName}`);
    localExportNames.add(`encode${exportName}`);
    localExportNames.add(`marshal${exportName}OmniBuf`);
    localExportNames.add(`decode${exportName}`);
    localExportNames.add(`unmarshal${exportName}OmniBuf`);
    localExportNames.add(`Opaque${exportName}`);
  };

  for (const en of file.enumType ?? []) {
    const enName = en.name ?? 'Enum';
    const fullProtoName = pkg ? `${pkg}.${enName}` : enName;
    const info = registry.enums.get(fullProtoName);
    if (info) {
      localEnums.push(info);
      localExportNames.add(info.exportName);
    }
  }

  const collectLocalMessages = (protoPrefix: string, msg: DescriptorProtoJSON): void => {
    const msgName = msg.name ?? 'Message';
    const fullProtoName = protoPrefix ? `${protoPrefix}.${msgName}` : msgName;
    if (msg.options?.mapEntry) return;
    const info = registry.messages.get(fullProtoName);
    if (info) {
      localMessages.push(info);
      registerMessageExports(info.exportName);
    }
    for (const en of msg.enumType ?? []) {
      const enFull = `${fullProtoName}.${en.name ?? 'Enum'}`;
      const enInfo = registry.enums.get(enFull);
      if (enInfo) {
        localEnums.push(enInfo);
        localExportNames.add(enInfo.exportName);
      }
    }
    for (const nested of msg.nestedType ?? []) {
      collectLocalMessages(fullProtoName, nested);
    }
  };

  for (const msg of file.messageType ?? []) {
    collectLocalMessages(pkg, msg);
  }

  // Track external imports by fileProtoName -> Map<originalExport, localAlias>
  const externalImports = new Map<string, Map<string, string>>();

  const hasImportedMessageCollision = (candidate: string): boolean =>
    localExportNames.has(candidate) ||
    localExportNames.has(`${candidate}Schema`) ||
    localExportNames.has(`encode${candidate}`) ||
    localExportNames.has(`decode${candidate}`);

  const ensureImportedSymbol = (
    targetFile: string,
    exportName: string,
    fullProtoName: string,
    isMessage: boolean,
  ): string => {
    if (targetFile === fileName) {
      return exportName;
    }
    let fileImports = externalImports.get(targetFile);
    if (!fileImports) {
      fileImports = new Map<string, string>();
      externalImports.set(targetFile, fileImports);
    }
    const existingAlias = fileImports.get(exportName);
    if (existingAlias) return existingAlias;

    let alias = exportName;
    if (isMessage ? hasImportedMessageCollision(alias) : localExportNames.has(alias)) {
      alias = fullProtoName.replace(/\./g, '_');
    }
    while (isMessage ? hasImportedMessageCollision(alias) : localExportNames.has(alias)) {
      alias = `${alias}$`;
    }
    localExportNames.add(alias);
    fileImports.set(exportName, alias);
    if (isMessage) {
      localExportNames.add(`${alias}Schema`);
      localExportNames.add(`minBytes${alias}`);
      localExportNames.add(`encode${alias}`);
      localExportNames.add(`decode${alias}`);
      localExportNames.add(`Opaque${alias}`);
      fileImports.set(`${exportName}Schema`, `${alias}Schema`);
      fileImports.set(`minBytes${exportName}`, `minBytes${alias}`);
      fileImports.set(`encode${exportName}`, `encode${alias}`);
      fileImports.set(`decode${exportName}`, `decode${alias}`);
      fileImports.set(`Opaque${exportName}`, `Opaque${alias}`);
    }
    return alias;
  };

  const resolveMessageSymbol = (
    rawTypeName: string | undefined,
    enclosingFullProtoName: string,
  ): string => {
    const info = resolveCandidateName(rawTypeName, enclosingFullProtoName, pkg, registry.messages);
    if (!info) {
      const clean = (rawTypeName ?? 'unknown').replace(/^\./, '');
      const parts = clean.split('.');
      return parts[parts.length - 1] || clean;
    }
    return ensureImportedSymbol(info.fileProtoName, info.exportName, info.fullProtoName, true);
  };

  const resolveEnumSymbol = (
    rawTypeName: string | undefined,
    enclosingFullProtoName: string,
  ): string | undefined => {
    const info = resolveCandidateName(rawTypeName, enclosingFullProtoName, pkg, registry.enums);
    if (!info) return undefined;
    return ensureImportedSymbol(info.fileProtoName, info.exportName, info.fullProtoName, false);
  };

  // Pre-resolve fields and oneofs for all local messages so imports are populated first
  const resolvedByMessage = new Map<string, { fields: ResolvedField[]; oneofs: ResolvedOneof[] }>();

  for (const msgInfo of localMessages) {
    const msg = msgInfo.desc;
    const fullProtoName = msgInfo.fullProtoName;
    if ((msg.extension ?? []).some((ext) => !isDescriptorOptionExtension(ext))) {
      throw new Error(`omnibuf: proto2 extensions are not supported (${fullProtoName})`);
    }
    const fields: ResolvedField[] = [];
    const oneofsMap = new Map<number, ResolvedOneof>();
    const usedInterfaceProps = new Set<string>([
      '$typeName',
      '$unknown',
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

    // Pre-allocate real oneof group names first so fields cannot collide with their enclosing oneof property
    for (let idx = 0; idx < (msg.oneofDecl ?? []).length; idx++) {
      const decl = msg.oneofDecl![idx]!;
      const isSyntheticOptional = (msg.field ?? []).some(
        (fld) => fld.oneofIndex === idx && fld.proto3Optional,
      );
      if (isSyntheticOptional || !decl.name) continue;
      const protoName = decl.name;
      let localName = safeObjectProperty(protoCamelCase(protoName));
      while (usedInterfaceProps.has(localName)) {
        localName = `${localName}$`;
      }
      usedInterfaceProps.add(localName);
      oneofsMap.set(idx, {
        index: idx,
        protoName,
        localName,
        emitProtoAlias: false,
        fields: [],
      });
    }

    for (const f of msg.field ?? []) {
      const num = f.number ?? 0;
      const name = f.name ?? `field_${num}`;
      if (!Number.isInteger(num) || num < 1 || num > 536870911) {
        throw new Error(
          `omnibuf: field number ${num} on ${fullProtoName}.${name} out of range (1..536870911)`,
        );
      }
      if (num >= 19000 && num <= 19999) {
        throw new Error(
          `omnibuf: field number ${num} on ${fullProtoName}.${name} is in Protobuf reserved range (19000..19999)`,
        );
      }
      let localName = safeObjectProperty(protoCamelCase(name));
      while (usedInterfaceProps.has(localName)) {
        localName = `${localName}$`;
      }
      usedInterfaceProps.add(localName);

      const type = parseFieldDescriptorType(f.type);
      if (type === ProtoScalarType.GROUP) {
        throw new Error(
          `omnibuf: proto2 groups (TYPE_GROUP) are not supported (${fullProtoName}.${name})`,
        );
      }
      const rep = isRepeated(f.label);

      const mapEntry =
        type === ProtoScalarType.MESSAGE
          ? resolveCandidateName(f.typeName, fullProtoName, pkg, registry.mapEntries)
          : undefined;

      const oneofGroup =
        f.oneofIndex !== undefined && !f.proto3Optional ? oneofsMap.get(f.oneofIndex) : undefined;
      const oneofProtoName = oneofGroup?.protoName;
      const oneofLocalName = oneofGroup?.localName;
      const explicitPresence =
        !oneofLocalName &&
        !rep &&
        type !== ProtoScalarType.MESSAGE &&
        (Boolean(f.proto3Optional) || isProto2);

      let rf: ResolvedField;
      if (type === ProtoScalarType.MESSAGE && mapEntry) {
        rf = {
          number: num,
          name,
          localName,
          emitNameAlias: false,
          pascalName: toPascalCase(name),
          storageProp: '',
          getterName: '',
          setterName: '',
          shorthandMethods: [],
          type,
          repeated: false,
          isMap: true,
          mapKeyType: mapEntry.keyType,
          mapValType: mapEntry.valType,
          mapValMsgSymbol:
            mapEntry.valType === ProtoScalarType.MESSAGE
              ? resolveMessageSymbol(mapEntry.valTypeName, fullProtoName)
              : undefined,
          explicitPresence: false,
          hasCustomDefault: false,
        };
      } else {
        const enumSymbol =
          type === ProtoScalarType.ENUM ? resolveEnumSymbol(f.typeName, fullProtoName) : undefined;
        const enumMeta =
          type === ProtoScalarType.ENUM
            ? resolveEnumMeta(f.typeName, fullProtoName, pkg, enumMetaMap)
            : undefined;
        const customDefault =
          !rep && type !== ProtoScalarType.MESSAGE && (explicitPresence || Boolean(oneofLocalName))
            ? resolveNonZeroFieldDefault(type, f.defaultValue, enumMeta, false)
            : !rep && type === ProtoScalarType.ENUM && enumMeta && !enumMeta.open
              ? resolveNonZeroFieldDefault(type, undefined, enumMeta, false)
              : undefined;
        const hasCustomDefault = customDefault !== undefined;
        const defaultExpr = hasCustomDefault
          ? emitDefaultLiteralExpr(type, customDefault, enumSymbol)
          : undefined;
        rf = {
          number: num,
          name,
          localName,
          emitNameAlias: false,
          pascalName: toPascalCase(name),
          storageProp: '',
          getterName: '',
          setterName: '',
          shorthandMethods: [],
          type,
          repeated: rep,
          isMap: false,
          mapKeyType: ProtoScalarType.STRING,
          mapValType: ProtoScalarType.UINT64,
          subMsgSymbol:
            type === ProtoScalarType.MESSAGE
              ? resolveMessageSymbol(f.typeName, fullProtoName)
              : undefined,
          enumSymbol,
          oneofLocalName,
          oneofProtoName,
          explicitPresence,
          hasCustomDefault,
          defaultExpr,
          defaultIsBytes: hasCustomDefault && type === ProtoScalarType.BYTES,
        };
      }

      if (oneofGroup) {
        oneofGroup.fields.push(rf);
      }

      fields.push(rf);
    }

    fields.sort((a, b) => a.number - b.number);

    // Allocate optional snake_case aliases on the interface only if they don't collide
    for (const oneof of oneofsMap.values()) {
      if (oneof.protoName !== oneof.localName && !usedInterfaceProps.has(oneof.protoName)) {
        oneof.emitProtoAlias = true;
        usedInterfaceProps.add(oneof.protoName);
      }
    }
    for (const f of fields) {
      if (f.name !== f.localName && !usedInterfaceProps.has(f.name)) {
        f.emitNameAlias = true;
        usedInterfaceProps.add(f.name);
      }
    }

    // Allocate Opaque<Message> member names (storage, getX/setX, and non-colliding shorthand methods)
    const usedOpaqueMembers = new Set<string>([
      '__proto__',
      'constructor',
      '_raw',
      '_dirtyMask',
      '_dirtySet',
      'raw',
      'marshal',
      'hasOwnProperty',
      'isPrototypeOf',
      'propertyIsEnumerable',
      'toLocaleString',
      'toString',
      'toJSON',
      'valueOf',
    ]);

    for (const f of fields) {
      let storageProp = `_${f.localName}`;
      while (usedOpaqueMembers.has(storageProp)) {
        storageProp = `${storageProp}$`;
      }
      usedOpaqueMembers.add(storageProp);
      f.storageProp = storageProp;

      let getterName = `get${f.pascalName}`;
      let setterName = `set${f.pascalName}`;
      while (usedOpaqueMembers.has(getterName) || usedOpaqueMembers.has(setterName)) {
        getterName = `${getterName}$`;
        setterName = `${setterName}$`;
      }
      usedOpaqueMembers.add(getterName);
      usedOpaqueMembers.add(setterName);
      f.getterName = getterName;
      f.setterName = setterName;
    }

    for (const f of fields) {
      const tracksPresence =
        f.explicitPresence ||
        Boolean(f.oneofLocalName) ||
        (!f.repeated && !f.isMap && f.type === ProtoScalarType.MESSAGE);
      if (tracksPresence) {
        const candidateHas = `has${f.pascalName}`;
        if (!usedOpaqueMembers.has(candidateHas)) {
          usedOpaqueMembers.add(candidateHas);
          f.hasName = candidateHas;
        }
      }
    }

    for (const f of fields) {
      if (!usedOpaqueMembers.has(f.localName)) {
        usedOpaqueMembers.add(f.localName);
        f.shorthandMethods.push(f.localName);
      }
      if (f.name !== f.localName && !usedOpaqueMembers.has(f.name)) {
        usedOpaqueMembers.add(f.name);
        f.shorthandMethods.push(f.name);
      }
    }

    resolvedByMessage.set(msgInfo.exportName, {
      fields,
      oneofs: Array.from(oneofsMap.values()).filter((o) => o.fields.length > 0),
    });
  }

  const lines: string[] = [];
  lines.push('// Code generated by protoc-gen-omnibuf-es. DO NOT EDIT.');
  lines.push(`// source: ${safeFileComment}`);
  lines.push('/* eslint-disable @typescript-eslint/no-unused-vars */');
  lines.push('');
  lines.push("import * as $ob from '@omnibuf/core';");

  for (const [depFile, specMap] of externalImports.entries()) {
    const specs: string[] = [];
    for (const [orig, alias] of specMap.entries()) {
      specs.push(orig === alias ? orig : `${orig} as ${alias}`);
    }
    const importPath = posixRelativeImport(fileName, depFile);
    lines.push(`import { ${specs.join(', ')} } from ${JSON.stringify(importPath)};`);
  }
  lines.push('');

  // Emit Enums
  for (const enInfo of localEnums) {
    lines.push(`export enum ${enInfo.exportName} {`);
    for (const val of enInfo.desc.value ?? []) {
      if (val.name !== undefined && val.number !== undefined) {
        lines.push(`  ${val.name} = ${val.number},`);
      }
    }
    lines.push('}');
    lines.push('');
  }

  const localMessageMeta = new Map<string, LocalMessageMeta>();
  for (const msgInfo of localMessages) {
    const { fields } = resolvedByMessage.get(msgInfo.exportName)!;
    localMessageMeta.set(msgInfo.exportName, computeLocalMessageMeta(fields));
  }
  for (const msgInfo of localMessages) {
    const meta = localMessageMeta.get(msgInfo.exportName)!;
    let allLeaves = true;
    for (const f of meta.fields) {
      if (
        f.type === ProtoScalarType.MESSAGE ||
        (f.isMap && f.mapValType === ProtoScalarType.MESSAGE)
      ) {
        const sym = f.isMap ? f.mapValMsgSymbol : f.subMsgSymbol;
        const subMeta = sym ? localMessageMeta.get(sym) : undefined;
        if (!subMeta || !subMeta.isLeaf) {
          allLeaves = false;
        }
        if (!f.isMap && f.number <= 1023 && subMeta && subMeta.inlineFlatLeaf) {
          if (subMeta.needsEncodeView) meta.needsEncodeView = true;
          if (subMeta.needsStrWriter) meta.needsStrWriter = true;
        }
      }
    }
    meta.allChildrenAreLeaves = allLeaves;
  }
  // Propagate transitive DataView requirements across local sub-message references
  let dvChanged = true;
  while (dvChanged) {
    dvChanged = false;
    for (const msgInfo of localMessages) {
      const meta = localMessageMeta.get(msgInfo.exportName)!;
      if (meta.needsDataView) continue;
      for (const f of meta.fields) {
        if (!f.isMap && f.type === ProtoScalarType.MESSAGE && f.subMsgSymbol) {
          const subMeta = localMessageMeta.get(f.subMsgSymbol);
          if (subMeta === undefined || subMeta.needsDataView) {
            meta.needsDataView = true;
            dvChanged = true;
            break;
          }
        }
      }
    }
  }

  // Emit Messages
  for (const msgInfo of localMessages) {
    const msgName = msgInfo.exportName;
    const fullTypeName = msgInfo.fullProtoName;
    const { fields, oneofs } = resolvedByMessage.get(msgName)!;
    const msgMeta = localMessageMeta.get(msgName)!;
    const oneofByLocalName = new Map<string, ResolvedOneof>();
    for (const oneof of oneofs) {
      oneofByLocalName.set(oneof.localName, oneof);
    }
    const maxField = fields.reduce((acc, f) => Math.max(acc, f.number), 0);

    // 1. Interface (extending protobuf-es Message<FullTypeName>)
    lines.push(
      `export interface ${msgName} extends $ob.Message<${JSON.stringify(fullTypeName)}> {`,
    );
    for (const oneof of oneofs) {
      const variants = oneof.fields.map(
        (f) =>
          `{ case: ${JSON.stringify(f.localName)}; value: ${tsTypeForField({ ...f, oneofLocalName: undefined, explicitPresence: false }).replace(' | null', '')} }`,
      );
      variants.push('{ case: undefined; value?: undefined }');
      lines.push(`  ${oneof.localName}: ${variants.join(' | ')};`);
      if (oneof.emitProtoAlias) {
        lines.push(`  ${oneof.protoName}?: ${variants.join(' | ')};`);
      }
    }
    for (const f of fields) {
      if (f.oneofLocalName) {
        lines.push(`  ${f.localName}?: ${tsTypeForField(f)};`);
        if (f.emitNameAlias) {
          lines.push(`  ${f.name}?: ${tsTypeForField(f)};`);
        }
      } else {
        const optMod = f.explicitPresence && !f.hasCustomDefault ? '?' : '';
        lines.push(`  ${f.localName}${optMod}: ${tsTypeForField(f)};`);
        if (f.emitNameAlias) {
          lines.push(`  ${f.name}?: ${tsTypeForField(f)};`);
        }
      }
    }
    lines.push('}');
    lines.push('');

    // 2. Compiled MessageSchema
    lines.push(
      `export const ${msgName}Schema: $ob.MessageSchema<${msgName}, ${JSON.stringify(fullTypeName)}> = $ob.defineMessage<${msgName}, ${JSON.stringify(fullTypeName)}>(`,
    );
    lines.push(`  ${JSON.stringify(fullTypeName)},`);
    lines.push('  {');
    for (const f of fields) {
      const st = schemaTypeString(f);
      const nameProp = f.localName !== f.name ? `, name: ${JSON.stringify(f.name)}` : '';
      const oneofProp = f.oneofLocalName
        ? `, oneof: ${JSON.stringify(f.oneofLocalName)}, oneofProtoName: ${JSON.stringify(f.oneofProtoName)}`
        : '';
      const presenceProp = f.explicitPresence ? ', explicitPresence: true' : '';
      const defaultProp =
        f.hasCustomDefault && f.defaultExpr !== undefined ? `, defaultValue: ${f.defaultExpr}` : '';
      if (f.isMap) {
        const key = schemaTypeString({ type: f.mapKeyType, repeated: false, isMap: false });
        const value = schemaTypeString({ type: f.mapValType, repeated: false, isMap: false });
        const sub = f.mapValMsgSymbol ? `, subSchema: () => ${f.mapValMsgSymbol}Schema` : '';
        lines.push(
          `    ${f.localName}: { fieldNum: ${f.number}${nameProp}, type: 'map', mapKey: '${key}', mapVal: '${value}'${sub} },`,
        );
      } else if (f.subMsgSymbol) {
        lines.push(
          `    ${f.localName}: { fieldNum: ${f.number}${nameProp}${oneofProp}${presenceProp}, type: '${st}', subSchema: () => ${f.subMsgSymbol}Schema },`,
        );
      } else {
        lines.push(
          `    ${f.localName}: { fieldNum: ${f.number}${nameProp}${oneofProp}${presenceProp}${defaultProp}, type: '${st}' },`,
        );
      }
    }
    lines.push('  }');
    lines.push(');');
    lines.push('');

    // 2b. Hidden-Class Message Implementation
    lines.push(`class ${msgName}Msg implements ${msgName} {`);
    lines.push(`  declare $typeName: ${JSON.stringify(fullTypeName)};`);
    lines.push('  declare $unknown?: $ob.UnknownField[] | undefined;');
    for (const oneof of oneofs) {
      const variants = oneof.fields.map(
        (f) =>
          `{ case: ${JSON.stringify(f.localName)}; value: ${tsTypeForField({ ...f, oneofLocalName: undefined, explicitPresence: false }).replace(' | null', '')} }`,
      );
      variants.push('{ case: undefined; value?: undefined }');
      const unionTs = variants.join(' | ');
      lines.push(`  ${oneof.localName}: ${unionTs} = { case: undefined };`);
      if (oneof.emitProtoAlias) {
        lines.push(`  get ${oneof.protoName}(): ${unionTs} { return this.${oneof.localName}; }`);
        lines.push(
          `  set ${oneof.protoName}(v: ${unionTs} | undefined) { this.${oneof.localName} = v ?? { case: undefined }; }`,
        );
      }
    }
    for (const f of fields) {
      if (f.oneofLocalName) {
        const caseCheck =
          f.name !== f.localName
            ? `g?.case === ${JSON.stringify(f.localName)} || g?.case === ${JSON.stringify(f.name)}`
            : `g?.case === ${JSON.stringify(f.localName)}`;
        const inactiveExpr =
          f.hasCustomDefault && f.defaultExpr !== undefined ? f.defaultExpr : 'undefined';
        lines.push(
          `  get ${f.localName}(): ${tsTypeForField(f)} { const g = this.${f.oneofLocalName} as any; return (${caseCheck}) ? g.value : ${inactiveExpr}; }`,
        );
        lines.push(
          `  set ${f.localName}(v: ${tsSetterTypeForField(f)}) { if (v === undefined || v === null) { const g = this.${f.oneofLocalName} as any; if (${caseCheck}) this.${f.oneofLocalName} = { case: undefined }; } else { this.${f.oneofLocalName} = { case: ${JSON.stringify(f.localName)}, value: v as any }; } }`,
        );
        if (f.emitNameAlias) {
          lines.push(`  get ${f.name}(): ${tsTypeForField(f)} { return this.${f.localName}; }`);
          lines.push(`  set ${f.name}(v: ${tsSetterTypeForField(f)}) { this.${f.localName} = v; }`);
        }
      } else if (f.explicitPresence && f.hasCustomDefault) {
        lines.push(`  declare ${f.localName}: ${tsTypeForField(f)};`);
        if (f.emitNameAlias) {
          lines.push(`  get ${f.name}(): ${tsTypeForField(f)} { return this.${f.localName}; }`);
          lines.push(
            `  set ${f.name}(v: ${tsTypeForField(f)} | undefined) { if (v === undefined) { delete (this as any).${f.localName}; } else { this.${f.localName} = v; } }`,
          );
        }
      } else {
        lines.push(`  ${f.localName}: ${tsTypeForField(f)} = ${defaultValueExprForField(f)};`);
        if (f.emitNameAlias) {
          lines.push(`  get ${f.name}(): ${tsTypeForField(f)} { return this.${f.localName}; }`);
          lines.push(
            `  set ${f.name}(v: ${tsTypeForField(f)} | undefined) { this.${f.localName} = v as any; }`,
          );
        }
      }
    }
    lines.push('}');
    lines.push(
      `globalThis.Object.defineProperty(${msgName}Msg.prototype, '$typeName', { value: ${JSON.stringify(fullTypeName)}, enumerable: false, writable: true, configurable: true });`,
    );
    lines.push(
      `globalThis.Object.defineProperty(${msgName}Msg.prototype, '$unknown', { value: undefined, enumerable: false, writable: true, configurable: true });`,
    );
    for (const f of fields) {
      if (
        !f.oneofLocalName &&
        f.explicitPresence &&
        f.hasCustomDefault &&
        f.defaultExpr !== undefined
      ) {
        if (f.defaultIsBytes) {
          lines.push(
            `globalThis.Object.defineProperty(${msgName}Msg.prototype, ${JSON.stringify(f.localName)}, { get() { return ${f.defaultExpr}; }, set(v: any) { if (v === undefined) { delete (this as any).${f.localName}; } else { globalThis.Object.defineProperty(this, ${JSON.stringify(f.localName)}, { value: v, writable: true, enumerable: true, configurable: true }); } }, enumerable: false, configurable: true });`,
          );
        } else {
          lines.push(
            `globalThis.Object.defineProperty(${msgName}Msg.prototype, ${JSON.stringify(f.localName)}, { value: ${f.defaultExpr}, writable: true, enumerable: false, configurable: true });`,
          );
        }
      }
    }
    lines.push('');

    // 3. Factory
    lines.push(
      `export function create${msgName}(init?: $ob.MessageInitShape<typeof ${msgName}Schema>): ${msgName} {`,
    );
    lines.push(`  if (init === undefined) return new ${msgName}Msg();`);
    lines.push(`  return ${msgName}Schema.create(init);`);
    lines.push('}');
    lines.push('');

    // 4. Single-pass Encoder & fast >16 KiB container size estimator
    lines.push(
      `export function minBytes${msgName}(msg: Partial<${msgName}>, depth = 0, visiting?: globalThis.Set<object>): number {`,
    );
    lines.push(
      '  if (depth > $ob.MaxNestingDepth || (visiting !== undefined && visiting.has(msg))) {',
    );
    lines.push(
      "    throw new globalThis.Error('omnibuf: cyclic message reference or nesting depth limit exceeded');",
    );
    lines.push('  }');
    lines.push(`  let sz = ${msgMeta.staticMinBytes};`);
    for (const f of fields) {
      if (f.isMap || f.oneofLocalName || f.explicitPresence) continue;
      const val = emitFieldValueAccess(f, 'msg');
      if (f.repeated) {
        switch (f.type) {
          case ProtoScalarType.DOUBLE:
          case ProtoScalarType.FIXED64:
          case ProtoScalarType.SFIXED64:
            lines.push(
              `  { const a = ${val}; if (a !== undefined && a !== null) sz += a.length * 8; }`,
            );
            break;
          case ProtoScalarType.FLOAT:
          case ProtoScalarType.FIXED32:
          case ProtoScalarType.SFIXED32:
            lines.push(
              `  { const a = ${val}; if (a !== undefined && a !== null) sz += a.length * 4; }`,
            );
            break;
          case ProtoScalarType.BOOL:
          case ProtoScalarType.UINT32:
          case ProtoScalarType.UINT64:
          case ProtoScalarType.INT32:
          case ProtoScalarType.INT64:
          case ProtoScalarType.SINT32:
          case ProtoScalarType.SINT64:
          case ProtoScalarType.ENUM:
            lines.push(
              `  { const a = ${val}; if (a !== undefined && a !== null) sz += a.length; }`,
            );
            break;
          case ProtoScalarType.STRING:
            lines.push(
              `  { const a = ${val}; if (a !== undefined && a !== null) { for (let i = 0; i < a.length && sz <= 16383; i++) sz += 1 + a[i]!.length; } }`,
            );
            break;
          case ProtoScalarType.BYTES:
            lines.push(
              `  { const a = ${val}; if (a !== undefined && a !== null) { for (let i = 0; i < a.length && sz <= 16383; i++) sz += 1 + a[i]!.length; } }`,
            );
            break;
          case ProtoScalarType.MESSAGE: {
            const sub = f.subMsgSymbol!;
            const subMeta = localMessageMeta.get(sub);
            if (subMeta?.isLeaf) {
              lines.push(
                `  { const a = ${val}; if (a !== undefined && a !== null) { for (let i = 0; i < a.length && sz <= 16383; i++) { const el = a[i]; if (el !== null && el !== undefined) sz += 2 + minBytes${sub}(el, depth + 2, visiting); } } }`,
              );
            } else {
              const elemStatic = 2 + (subMeta?.staticMinBytes ?? 0);
              lines.push(
                `  { const a = ${val}; if (a !== undefined && a !== null) sz += a.length * ${elemStatic}; }`,
              );
            }
            break;
          }
        }
        continue;
      }
      if (f.type === ProtoScalarType.STRING) {
        lines.push(`  { const s = ${val}; if (typeof s === 'string') sz += s.length; }`);
      } else if (f.type === ProtoScalarType.BYTES) {
        lines.push(`  { const b = ${val}; if (b !== null && b !== undefined) sz += b.length; }`);
      } else if (f.type === ProtoScalarType.MESSAGE && f.subMsgSymbol) {
        const subMeta = localMessageMeta.get(f.subMsgSymbol);
        if (subMeta?.isLeaf) {
          lines.push(
            `  { const m = ${val}; if (m !== null && m !== undefined) sz += 2 + minBytes${f.subMsgSymbol}(m, depth + 1, visiting); }`,
          );
        }
      }
    }
    lines.push('  return sz;');
    lines.push('}');
    lines.push('');
    lines.push(
      `export function encode${msgName}(enc: $ob.Encoder, msg: Partial<${msgName}>, options?: $ob.MarshalOptions, depth = 0, visiting?: globalThis.Set<object>): void {`,
    );
    lines.push('  if (depth > $ob.MaxNestingDepth) {');
    lines.push(
      '    throw new globalThis.Error(`omnibuf: encoding nesting depth ${depth} exceeds MaxNestingDepth (${$ob.MaxNestingDepth})`);',
    );
    lines.push('  }');
    const hasEncView = msgMeta.needsEncodeView;
    const hasStrWriter = msgMeta.needsStrWriter;
    const emitUnknownTail = (ind: string): void => {
      lines.push(`${ind}if (__writeUnknown) {`);
      lines.push(`${ind}  const __unk = (msg as any).$unknown;`);
      lines.push(`${ind}  if (__unk !== undefined && globalThis.Array.isArray(__unk)) {`);
      lines.push(`${ind}    enc.setPos(p);`);
      lines.push(`${ind}    for (let __ui = 0; __ui < __unk.length; __ui++) {`);
      lines.push(`${ind}      const __uf = __unk[__ui] as $ob.UnknownField;`);
      lines.push(`${ind}      enc.writeTag(__uf.no, __uf.wireType);`);
      lines.push(`${ind}      enc.writeRaw(__uf.data);`);
      lines.push(`${ind}    }`);
      lines.push(`${ind}    p = enc.rawPos;`);
      lines.push(`${ind}  }`);
      lines.push(`${ind}}`);
      lines.push(`${ind}enc.setPos(p);`);
    };
    if (msgMeta.isLeaf) {
      lines.push('  const __writeUnknown = options?.writeUnknownFields === true;');
      lines.push('  let buf = enc.rawBuf;');
      if (hasEncView) lines.push('  let view = enc.rawView;');
      if (hasStrWriter) lines.push('  let strWriter = enc.rawStrWriter;');
      lines.push('  let p = enc.rawPos;');
      lines.push(
        emitFlatEncodeFields(fields, msgMeta, localMessageMeta, '  ', hasEncView, hasStrWriter),
      );
      emitUnknownTail('  ');
    } else if (msgMeta.allChildrenAreLeaves) {
      lines.push(
        '  if (depth > 0 && (visiting !== undefined ? visiting.has(msg) : enc.hasVisit(msg))) {',
      );
      lines.push(
        "    throw new globalThis.Error('omnibuf: cyclic message reference detected during encoding');",
      );
      lines.push('  }');
      lines.push('  const __writeUnknown = options?.writeUnknownFields === true;');
      lines.push('  let buf = enc.rawBuf;');
      if (hasEncView) lines.push('  let view = enc.rawView;');
      if (hasStrWriter) lines.push('  let strWriter = enc.rawStrWriter;');
      lines.push('  let p = enc.rawPos;');
      lines.push(
        emitFlatEncodeFields(fields, msgMeta, localMessageMeta, '  ', hasEncView, hasStrWriter),
      );
      emitUnknownTail('  ');
    } else {
      lines.push('  if (visiting !== undefined) {');
      lines.push('    if (visiting.has(msg)) {');
      lines.push(
        "      throw new globalThis.Error('omnibuf: cyclic message reference detected during encoding');",
      );
      lines.push('    }');
      lines.push('    visiting.add(msg);');
      lines.push('  } else {');
      lines.push('    enc.pushVisit(msg);');
      lines.push('  }');
      lines.push('  try {');
      lines.push('    const __writeUnknown = options?.writeUnknownFields === true;');
      lines.push('    let buf = enc.rawBuf;');
      if (hasEncView) lines.push('    let view = enc.rawView;');
      if (hasStrWriter) lines.push('    let strWriter = enc.rawStrWriter;');
      lines.push('    let p = enc.rawPos;');
      lines.push(
        emitFlatEncodeFields(fields, msgMeta, localMessageMeta, '    ', hasEncView, hasStrWriter),
      );
      emitUnknownTail('    ');
      lines.push('  } finally {');
      lines.push('    if (visiting !== undefined) {');
      lines.push('      visiting.delete(msg);');
      lines.push('    } else {');
      lines.push('      enc.popVisit();');
      lines.push('    }');
      lines.push('  }');
    }
    lines.push('}');
    lines.push('');

    lines.push(
      `export function marshal${msgName}OmniBuf(msg: Partial<${msgName}>, options?: $ob.MarshalOptions): globalThis.Uint8Array {`,
    );
    lines.push(`  if (options?.selfDescribing && ${msgName}Schema.isCyclicOrDeep()) {`);
    lines.push(`    return ${msgName}Schema.encode(msg as ${msgName}, options);`);
    lines.push('  }');
    lines.push('  const enc = new $ob.Encoder(256);');
    lines.push('  if (options?.selfDescribing) {');
    lines.push(
      `    $ob.writeField0SchemaMeta(enc, ${msgName}Schema.getSchemaMeta(0, msg as { [key: string]: any }), globalThis.Boolean(options.deterministic));`,
    );
    lines.push('  }');
    lines.push(`  encode${msgName}(enc, msg, options);`);
    lines.push('  return enc.finish();');
    lines.push('}');
    lines.push('');

    // 5. Reflection-Free Specialized Decoder
    const use32Mask = maxField <= 30;
    const seenTrackedFields = fields.filter(
      (f) => f.repeated || f.isMap || f.type === ProtoScalarType.MESSAGE,
    );
    const needsSeenTracking = seenTrackedFields.length > 0;
    const needsSeenSet = seenTrackedFields.some((f) => f.number > 30);
    const needsDataView = msgMeta.needsDataView;
    lines.push(
      `export function decode${msgName}(buf: globalThis.Uint8Array, target?: ${msgName}, depth = 0, options?: $ob.BinaryReadOptions, startPos = 0, endPos = buf.length, dv?: globalThis.DataView, budget?: $ob.DecodeBudget): ${msgName} {`,
    );
    lines.push('  const maxDepth = $ob.validateRecursionLimit(options?.recursionLimit);');
    lines.push('  if (depth === 0) {');
    lines.push('    const maxMsgBytes = $ob.validateMaxMessageBytes(options?.maxMessageBytes);');
    lines.push('    if (endPos - startPos > maxMsgBytes) {');
    lines.push(
      '      throw new globalThis.Error(`omnibuf: message size ${endPos - startPos} exceeds maxMessageBytes (${maxMsgBytes})`);',
    );
    lines.push('    }');
    lines.push('  }');
    lines.push('  const readUnknown = options?.readUnknownFields ?? true;');
    lines.push('  if (depth > maxDepth) {');
    lines.push(
      '    throw new globalThis.Error(`omnibuf: nesting depth ${depth} exceeds MaxNestingDepth (${maxDepth})`);',
    );
    lines.push('  }');
    lines.push('  const activeBudget = budget ?? $ob.createDecodeBudget(options);');
    lines.push('  activeBudget.consume(1, 64);');
    lines.push(`  const out: ${msgName} = target ?? new ${msgName}Msg();`);
    lines.push('  let unknownFields: $ob.UnknownField[] | null = null;');
    lines.push('  if (target !== undefined) {');
    lines.push(`    if (!(out instanceof ${msgName}Msg)) {`);
    lines.push(`      globalThis.Object.setPrototypeOf(out, ${msgName}Msg.prototype);`);
    lines.push('    }');
    lines.push('    if (!options?.merge) {');
    for (const oneof of oneofs) {
      for (const ofld of oneof.fields) {
        lines.push(
          `      if (globalThis.Object.hasOwn(out, ${JSON.stringify(ofld.localName)})) delete (out as any).${ofld.localName};`,
        );
        if (ofld.emitNameAlias) {
          lines.push(
            `      if (globalThis.Object.hasOwn(out, ${JSON.stringify(ofld.name)})) delete (out as any).${ofld.name};`,
          );
        }
      }
    }
    for (const f of fields) {
      if (!f.oneofLocalName && f.emitNameAlias) {
        lines.push(
          `      if (globalThis.Object.hasOwn(out, ${JSON.stringify(f.name)})) delete (out as any).${f.name};`,
        );
      }
      if (!f.oneofLocalName && f.explicitPresence && f.hasCustomDefault) {
        lines.push(`      delete (out as any).${f.localName};`);
      }
    }
    lines.push(`      globalThis.Object.assign(out, new ${msgName}Msg());`);
    lines.push(
      "      if (globalThis.Object.hasOwn(out, '$unknown')) delete (out as any).$unknown;",
    );
    lines.push('    }');
    lines.push(
      '    if (globalThis.Array.isArray((out as any).$unknown)) unknownFields = (out as any).$unknown;',
    );
    lines.push('  }');
    lines.push('  const n = endPos;');
    lines.push('  let pos = startPos;');
    if (needsDataView) {
      lines.push('  let view = dv;');
    }
    if (needsSeenTracking) {
      lines.push('  const isMerge = options?.merge === true;');
      lines.push('  let seenMask = 0;');
      if (needsSeenSet) {
        lines.push('  let seenSet: globalThis.Set<number> | null = null;');
      }
    }
    lines.push('  while (pos < n) {');
    lines.push('    let tag = 0;');
    lines.push('    const b0 = buf[pos]!;');
    lines.push('    if ((b0 & 1) !== 0) {');
    lines.push('      tag = b0 >>> 1;');
    lines.push('      pos += 1;');
    lines.push('    } else if ((b0 & 2) !== 0) {');
    lines.push("      if (pos + 2 > n) throw new globalThis.Error('omnibuf: truncated tag');");
    lines.push('      tag = ((b0 | (buf[pos + 1]! << 8)) >>> 2) >>> 0;');
    lines.push('      pos += 2;');
    lines.push('    } else {');
    lines.push('      const [t64, tn] = $ob.decodeVarintBigInt(buf, pos, n);');
    lines.push(
      "      if (tn === 0 || t64 >> 4n > 536870911n) throw new globalThis.Error('omnibuf: invalid tag');",
    );
    lines.push('      tag = globalThis.Number(t64);');
    lines.push('      pos += tn;');
    lines.push('    }');
    lines.push('    switch (tag) {');
    lines.push('      case 12: {');
    lines.push('        activeBudget.consume(1);');
    lines.push('        const nextPos = $ob.validateField0At(buf, pos, 12, depth, maxDepth, n);');
    lines.push("        if (nextPos < 0) throw new globalThis.Error('omnibuf: invalid Field #0');");
    lines.push('        pos = nextPos;');
    lines.push('        break;');
    lines.push('      }');
    for (const f of fields) {
      if (!f.isMap && !f.repeated && f.type === ProtoScalarType.BOOL) {
        lines.push(`      case ${f.number * 16 + 2}: {`);
        lines.push(`        ${emitAssignDecodedField(f, 'false')}`);
        lines.push('        break;');
        lines.push('      }');
        lines.push(`      case ${f.number * 16 + 3}: {`);
        lines.push(`        ${emitAssignDecodedField(f, 'true')}`);
        lines.push('        break;');
        lines.push('      }');
        continue;
      }
      const tagVal = f.number * 16 + expectedWireTypeNum(f);
      lines.push(`      case ${tagVal}: {`);
      if (f.repeated || f.isMap || f.type === ProtoScalarType.MESSAGE) {
        if (f.number <= 30) {
          const bitLit = 1 << f.number;
          lines.push(`        const alreadySeen = isMerge || (seenMask & ${bitLit}) !== 0;`);
          lines.push(`        seenMask |= ${bitLit};`);
        } else {
          lines.push(
            `        const alreadySeen = isMerge || (seenSet !== null && seenSet.has(${f.number}));`,
          );
          lines.push('        if (!seenSet) seenSet = new globalThis.Set<number>();');
          lines.push(`        seenSet.add(${f.number});`);
        }
      }
      lines.push(emitDecodeFieldCaseBody(f, '        ', localMessageMeta));
      lines.push('        break;');
      lines.push('      }');
    }
    lines.push('      default: {');
    lines.push(
      '        const fieldNum = tag <= 0x7fffffff ? tag >>> 4 : globalThis.Math.floor(tag / 16);',
    );
    lines.push('        const wt = tag & 0x0f;');
    lines.push(
      "        if (fieldNum === 0) throw new globalThis.Error('omnibuf: invalid Field #0');",
    );
    lines.push('        const valStart = pos;');
    lines.push(
      '        pos = $ob.validateValue(n < buf.length ? buf.subarray(0, n) : buf, pos, wt, depth, maxDepth, activeBudget);',
    );
    lines.push('        if (readUnknown) {');
    lines.push('          activeBudget.consume(1, 32 + (pos - valStart));');
    lines.push('          if (!unknownFields) unknownFields = [];');
    lines.push(
      '          unknownFields.push({ no: fieldNum, wireType: wt, data: buf.subarray(valStart, pos).slice() });',
    );
    lines.push('        }');
    lines.push('        break;');
    lines.push('      }');
    lines.push('    }');
    lines.push('  }');
    lines.push(
      '  if (unknownFields !== null && unknownFields.length > 0 && (out as any).$unknown !== unknownFields) {',
    );
    lines.push(
      "    globalThis.Object.defineProperty(out, '$unknown', { value: unknownFields, enumerable: false, writable: true, configurable: true });",
    );
    lines.push('  }');
    lines.push('  return out;');
    lines.push('}');
    lines.push('');

    lines.push(
      `export function unmarshal${msgName}OmniBuf(buf: globalThis.Uint8Array, options?: $ob.BinaryReadOptions): ${msgName} {`,
    );
    lines.push(`  return decode${msgName}(buf, undefined, 0, options);`);
    lines.push('}');
    lines.push('');
    lines.push(`${msgName}Schema.setGeneratedCodec({`);
    lines.push(`  create: () => new ${msgName}Msg(),`);
    lines.push(`  encode: encode${msgName},`);
    lines.push(`  decode: decode${msgName},`);
    lines.push('});');
    lines.push(
      `$ob.registerClassSchema(${msgName}Msg as unknown as new () => ${msgName}, ${msgName}Schema);`,
    );
    lines.push('');

    // 6. Lazy Opaque<Message> View with once-per-packet field index, dirty bitmask/Set & spliceFields
    const opaqueMethodNames = new Set<string>([
      'raw',
      'marshal',
      'marshalValidated',
      'tryMarshal',
      '_sliceField',
    ]);
    for (const f of fields) {
      opaqueMethodNames.add(f.getterName);
      opaqueMethodNames.add(f.setterName);
      if (f.hasName) opaqueMethodNames.add(f.hasName);
      for (const sh of f.shorthandMethods) opaqueMethodNames.add(sh);
    }
    const nestedOpaqueFields = fields.filter(
      (f) => !f.repeated && !f.isMap && f.type === ProtoScalarType.MESSAGE && f.subMsgSymbol,
    );

    lines.push(`export class Opaque${msgName} {`);
    lines.push('  private _raw: globalThis.Uint8Array;');
    lines.push('  private _depth: number;');
    lines.push('  private _readCount = 0;');
    lines.push('  private _fieldIndex: globalThis.Map<number, $ob.OpaqueFieldSpan> | null = null;');
    if (use32Mask) {
      lines.push('  private _dirtyMask = 0;');
    } else {
      lines.push('  private _dirtySet: globalThis.Set<number> | null = null;');
    }
    for (const f of fields) {
      lines.push(`  private ${f.storageProp}?: ${tsSetterTypeForField(f)};`);
    }
    for (const f of nestedOpaqueFields) {
      lines.push(`  private _opaque_${f.localName}?: Opaque${f.subMsgSymbol} | null;`);
    }
    lines.push('');
    lines.push('  constructor(raw: globalThis.Uint8Array, depth = 0) {');
    lines.push('    this._raw = raw;');
    lines.push('    this._depth = depth;');
    lines.push('  }');
    lines.push('');
    lines.push('  private _sliceField(fieldNum: number): globalThis.Uint8Array | null {');
    lines.push('    if (this._fieldIndex === null) {');
    lines.push('      if (this._readCount < 2) {');
    lines.push('        this._readCount++;');
    lines.push('        return this._raw;');
    lines.push('      }');
    lines.push('      this._fieldIndex = $ob.indexTopLevelFields(this._raw, this._depth);');
    lines.push('    }');
    lines.push('    return $ob.sliceIndexedField(this._raw, this._fieldIndex, fieldNum);');
    lines.push('  }');
    lines.push('');
    lines.push('  raw(): globalThis.Uint8Array {');
    lines.push('    return this._raw;');
    lines.push('  }');
    lines.push('');

    for (const f of fields) {
      const oneofGroup = f.oneofLocalName ? oneofByLocalName.get(f.oneofLocalName) : undefined;

      lines.push(`  ${f.getterName}(): ${tsTypeForField(f)} {`);
      if (use32Mask) {
        lines.push(`    if ((this._dirtyMask & (1 << ${f.number})) !== 0) {`);
      } else {
        lines.push(`    if (this._dirtySet !== null && this._dirtySet.has(${f.number})) {`);
      }
      if (
        f.hasCustomDefault &&
        f.defaultExpr !== undefined &&
        (f.explicitPresence || f.oneofLocalName)
      ) {
        lines.push(
          `      return this.${f.storageProp} !== undefined ? this.${f.storageProp} : ${f.defaultExpr};`,
        );
      } else if (f.explicitPresence || f.oneofLocalName) {
        lines.push(`      return this.${f.storageProp};`);
      } else {
        lines.push(`      return this.${f.storageProp}!;`);
      }
      lines.push('    }');
      lines.push(`    ${emitOpaqueGetterBody(f, oneofGroup)}`);
      lines.push('  }');
      lines.push('');

      if (f.hasName) {
        lines.push(`  ${f.hasName}(): boolean {`);
        if (use32Mask) {
          lines.push(`    if ((this._dirtyMask & (1 << ${f.number})) !== 0) {`);
        } else {
          lines.push(`    if (this._dirtySet !== null && this._dirtySet.has(${f.number})) {`);
        }
        lines.push(
          `      return this.${f.storageProp} !== undefined && this.${f.storageProp} !== null;`,
        );
        lines.push('    }');
        lines.push(`    ${emitOpaqueHasBody(f, oneofGroup)}`);
        lines.push('  }');
        lines.push('');
      }

      // Zero-copy subarray view helper for bytes / bytes[] fields
      if (!f.isMap && f.type === ProtoScalarType.BYTES) {
        const viewName = `${f.getterName}View`;
        if (!opaqueMethodNames.has(viewName)) {
          opaqueMethodNames.add(viewName);
          if (f.repeated) {
            lines.push(`  ${viewName}(): globalThis.Uint8Array[] {`);
            if (use32Mask) {
              lines.push(`    if ((this._dirtyMask & (1 << ${f.number})) !== 0) {`);
            } else {
              lines.push(`    if (this._dirtySet !== null && this._dirtySet.has(${f.number})) {`);
            }
            lines.push(`      return this.${f.storageProp} ?? [];`);
            lines.push('    }');
            lines.push(`    if (this._depth + 1 > $ob.MaxNestingDepth) {`);
            lines.push(
              '      throw new globalThis.Error(`omnibuf: nesting depth ${this._depth + 1} exceeds MaxNestingDepth (${$ob.MaxNestingDepth})`);',
            );
            lines.push('    }');
            lines.push(`    const __src = this._sliceField(${f.number});`);
            lines.push(
              `    return __src ? $ob.readBytesArrView(__src, ${f.number}, this._depth)[0] : [];`,
            );
            lines.push('  }');
            lines.push('');
          } else if (f.explicitPresence || f.oneofLocalName) {
            const viewRet = f.hasCustomDefault
              ? 'globalThis.Uint8Array'
              : 'globalThis.Uint8Array | undefined';
            const viewAbsent =
              f.hasCustomDefault && f.defaultExpr !== undefined ? f.defaultExpr : 'undefined';
            lines.push(`  ${viewName}(): ${viewRet} {`);
            if (use32Mask) {
              lines.push(`    if ((this._dirtyMask & (1 << ${f.number})) !== 0) {`);
            } else {
              lines.push(`    if (this._dirtySet !== null && this._dirtySet.has(${f.number})) {`);
            }
            if (f.hasCustomDefault && f.defaultExpr !== undefined) {
              lines.push(
                `      return this.${f.storageProp} !== undefined ? this.${f.storageProp} : ${f.defaultExpr};`,
              );
            } else {
              lines.push(`      return this.${f.storageProp};`);
            }
            lines.push('    }');
            if (oneofGroup) {
              lines.push(
                `    const slice = $ob.activeOneofSlice(this._raw, ${f.number}, [${oneofGroup.fields.map((of) => `[${of.number}, ${wireMaskForField(of)}]`).join(', ')}], this._depth); if (!slice) return ${viewAbsent};`,
              );
              lines.push(
                `    const [v, ok] = $ob.readBytesView(slice, ${f.number}, this._depth); return ok ? v : ${viewAbsent};`,
              );
            } else {
              lines.push(
                `    const __src = this._sliceField(${f.number}); if (!__src) return ${viewAbsent};`,
              );
              lines.push(
                `    const [v, ok] = $ob.readBytesView(__src, ${f.number}, this._depth); return ok ? v : ${viewAbsent};`,
              );
            }
            lines.push('  }');
            lines.push('');
          } else {
            lines.push(`  ${viewName}(): globalThis.Uint8Array {`);
            if (use32Mask) {
              lines.push(`    if ((this._dirtyMask & (1 << ${f.number})) !== 0) {`);
            } else {
              lines.push(`    if (this._dirtySet !== null && this._dirtySet.has(${f.number})) {`);
            }
            lines.push(`      return this.${f.storageProp}!;`);
            lines.push('    }');
            lines.push(`    const __src = this._sliceField(${f.number});`);
            lines.push(
              `    return __src ? $ob.readBytesView(__src, ${f.number}, this._depth)[0] : new globalThis.Uint8Array(0);`,
            );
            lines.push('  }');
            lines.push('');
          }
        }
      }

      // Lazy nested Opaque caching helper for singular sub-message fields
      if (!f.repeated && !f.isMap && f.type === ProtoScalarType.MESSAGE && f.subMsgSymbol) {
        const opaqueGetterName = `get${f.pascalName}Opaque`;
        if (!opaqueMethodNames.has(opaqueGetterName)) {
          opaqueMethodNames.add(opaqueGetterName);
          lines.push(`  ${opaqueGetterName}(): Opaque${f.subMsgSymbol} | undefined {`);
          lines.push(`    if (this._depth + 1 > $ob.MaxNestingDepth) {`);
          lines.push(
            '      throw new globalThis.Error(`omnibuf: nesting depth ${this._depth + 1} exceeds MaxNestingDepth (${$ob.MaxNestingDepth})`);',
          );
          lines.push('    }');
          lines.push(`    if (this._opaque_${f.localName} !== undefined) {`);
          lines.push(`      return this._opaque_${f.localName} ?? undefined;`);
          lines.push('    }');
          if (use32Mask) {
            lines.push(`    if ((this._dirtyMask & (1 << ${f.number})) !== 0) {`);
          } else {
            lines.push(`    if (this._dirtySet !== null && this._dirtySet.has(${f.number})) {`);
          }
          lines.push(`      const dirtyVal = this.${f.storageProp};`);
          lines.push('      if (dirtyVal == null) {');
          lines.push(`        this._opaque_${f.localName} = null;`);
          lines.push('        return undefined;');
          lines.push('      }');
          lines.push('      const enc = new $ob.Encoder(64);');
          lines.push(`      encode${f.subMsgSymbol}(enc, dirtyVal);`);
          lines.push(
            `      const nested = new Opaque${f.subMsgSymbol}(enc.finish(), this._depth + 1);`,
          );
          lines.push(`      this._opaque_${f.localName} = nested;`);
          lines.push('      return nested;');
          lines.push('    }');
          if (oneofGroup) {
            lines.push(
              `    const __src = $ob.activeOneofSlice(this._raw, ${f.number}, [${oneofGroup.fields.map((of) => `[${of.number}, ${wireMaskForField(of)}]`).join(', ')}], this._depth);`,
            );
          } else {
            lines.push(`    const __src = this._sliceField(${f.number});`);
          }
          lines.push('    if (!__src) {');
          lines.push(`      this._opaque_${f.localName} = null;`);
          lines.push('      return undefined;');
          lines.push('    }');
          lines.push(`    const [sub, ok] = $ob.readSubMsg(__src, ${f.number}, this._depth);`);
          lines.push('    if (!ok) {');
          lines.push(`      this._opaque_${f.localName} = null;`);
          lines.push('      return undefined;');
          lines.push('    }');
          lines.push(`    const nested = new Opaque${f.subMsgSymbol}(sub, this._depth + 1);`);
          lines.push(`    this._opaque_${f.localName} = nested;`);
          lines.push('    return nested;');
          lines.push('  }');
          lines.push('');
        }
      }

      for (const shorthand of f.shorthandMethods) {
        lines.push(`  ${shorthand}(): ${tsTypeForField(f)} {`);
        lines.push(`    return this.${f.getterName}();`);
        lines.push('  }');
        lines.push('');
      }

      lines.push(`  ${f.setterName}(val: ${tsSetterTypeForField(f)}): void {`);
      if (oneofGroup) {
        const absentCheck = f.hasName ? `!this.${f.hasName}()` : `this.${f.getterName}() == null`;
        lines.push(`    if (val == null && ${absentCheck}) return;`);
        for (const ofld of oneofGroup.fields) {
          if (ofld.number !== f.number) {
            lines.push(`    this.${ofld.storageProp} = undefined;`);
            if (
              !ofld.repeated &&
              !ofld.isMap &&
              ofld.type === ProtoScalarType.MESSAGE &&
              ofld.subMsgSymbol
            ) {
              lines.push(`    this._opaque_${ofld.localName} = undefined;`);
            }
          }
        }
      }
      lines.push(`    this.${f.storageProp} = val;`);
      if (!f.repeated && !f.isMap && f.type === ProtoScalarType.MESSAGE && f.subMsgSymbol) {
        lines.push(`    this._opaque_${f.localName} = undefined;`);
      }
      if (use32Mask) {
        const dirtyMaskExpr = oneofGroup
          ? oneofGroup.fields.map((of) => `(1 << ${of.number})`).join(' | ')
          : `1 << ${f.number}`;
        lines.push(`    this._dirtyMask |= (${dirtyMaskExpr});`);
      } else {
        lines.push('    if (!this._dirtySet) this._dirtySet = new globalThis.Set<number>();');
        if (oneofGroup) {
          for (const ofld of oneofGroup.fields) {
            lines.push(`    this._dirtySet.add(${ofld.number});`);
          }
        } else {
          lines.push(`    this._dirtySet.add(${f.number});`);
        }
      }
      lines.push('  }');
      lines.push('');
    }

    lines.push('  /** @internal */');
    lines.push('  _isDirty(): boolean {');
    if (use32Mask) {
      lines.push('    if (this._dirtyMask !== 0) return true;');
    } else {
      lines.push('    if (this._dirtySet !== null && this._dirtySet.size > 0) return true;');
    }
    for (const nf of nestedOpaqueFields) {
      lines.push(`    if (this._opaque_${nf.localName}?._isDirty()) return true;`);
    }
    lines.push('    return false;');
    lines.push('  }');
    lines.push('');

    lines.push('  marshal(options?: $ob.MarshalOptions): globalThis.Uint8Array {');
    if (nestedOpaqueFields.length > 0) {
      lines.push(
        '    let __dirtyNested: globalThis.Map<number, globalThis.Uint8Array> | null = null;',
      );
      for (const nf of nestedOpaqueFields) {
        lines.push(`    if (this._opaque_${nf.localName}?._isDirty()) {`);
        lines.push('      if (!__dirtyNested) __dirtyNested = new globalThis.Map();');
        lines.push(
          `      __dirtyNested.set(${nf.number}, this._opaque_${nf.localName}.marshal());`,
        );
        lines.push('    }');
      }
    }
    lines.push('    let outBuf: globalThis.Uint8Array;');
    if (use32Mask) {
      if (nestedOpaqueFields.length > 0) {
        lines.push('    let __mask = this._dirtyMask;');
        lines.push('    if (__dirtyNested) {');
        lines.push('      for (const __fn of __dirtyNested.keys()) __mask |= (1 << __fn);');
        lines.push('    }');
        lines.push('    if (__mask !== 0) {');
        lines.push(
          `      outBuf = $ob.spliceFields(this._raw, __mask, ${maxField}, (enc, fnum) => {`,
        );
      } else {
        lines.push('    if (this._dirtyMask !== 0) {');
        lines.push(
          `      outBuf = $ob.spliceFields(this._raw, this._dirtyMask, ${maxField}, (enc, fnum) => {`,
        );
      }
    } else {
      if (nestedOpaqueFields.length > 0) {
        lines.push('    let __set = this._dirtySet;');
        lines.push('    if (__dirtyNested) {');
        lines.push('      __set = new globalThis.Set(__set ?? undefined);');
        lines.push('      for (const __fn of __dirtyNested.keys()) __set.add(__fn);');
        lines.push('    }');
        lines.push('    if (__set !== null && __set.size > 0) {');
        lines.push(
          `      outBuf = $ob.spliceFields(this._raw, __set, ${maxField}, (enc, fnum) => {`,
        );
      } else {
        lines.push('    if (this._dirtySet !== null && this._dirtySet.size > 0) {');
        lines.push(
          `      outBuf = $ob.spliceFields(this._raw, this._dirtySet, ${maxField}, (enc, fnum) => {`,
        );
      }
    }
    if (nestedOpaqueFields.length > 0) {
      lines.push('        const __nestedBytes = __dirtyNested?.get(fnum);');
      lines.push('        if (__nestedBytes !== undefined) {');
      lines.push('          enc.writeTag(fnum, $ob.WireSubMsg);');
      lines.push('          enc.writeRawVarint(__nestedBytes.length);');
      lines.push('          enc.writeRaw(__nestedBytes);');
      lines.push('          return;');
      lines.push('        }');
    }
    lines.push('        switch (fnum) {');
    for (const f of fields) {
      lines.push(`          case ${f.number}: {`);
      lines.push(
        `            const msg = { ${f.localName}: this.${f.storageProp} } as Partial<${msgName}>;`,
      );
      lines.push(
        emitEncodeField(f, 'msg', '            ', localMessageMeta, 'this._depth', 'undefined'),
      );
      lines.push('            break;');
      lines.push('          }');
    }
    lines.push('        }');
    lines.push('      }, undefined, this._depth);');
    lines.push('    } else {');
    lines.push('      $ob.validateMessage(this._raw, this._depth);');
    lines.push('      outBuf = this._raw.slice();');
    lines.push('    }');
    lines.push('    if (options?.selfDescribing && !$ob.readField0SchemaMeta(outBuf)[1]) {');
    lines.push(
      `      const f0 = $ob.encodeField0SchemaMeta(${msgName}Schema.getSchemaMeta(0), globalThis.Boolean(options.deterministic));`,
    );
    lines.push('      const withF0 = new globalThis.Uint8Array(f0.length + outBuf.length);');
    lines.push('      withF0.set(f0, 0);');
    lines.push('      withF0.set(outBuf, f0.length);');
    lines.push('      return withF0;');
    lines.push('    }');
    lines.push('    return outBuf;');
    lines.push('  }');
    lines.push('');
    lines.push('  marshalValidated(options?: $ob.MarshalOptions): globalThis.Uint8Array {');
    lines.push('    const out = this.marshal(options);');
    lines.push('    $ob.validateMessage(out, this._depth);');
    lines.push('    return out;');
    lines.push('  }');
    lines.push('');
    lines.push(
      '  tryMarshal(options?: $ob.MarshalOptions): { ok: true; value: globalThis.Uint8Array } | { ok: false; error: globalThis.Error } {',
    );
    lines.push('    try {');
    lines.push('      return { ok: true, value: this.marshalValidated(options) };');
    lines.push('    } catch (err) {');
    lines.push(
      '      return { ok: false, error: err instanceof globalThis.Error ? err : new globalThis.Error(globalThis.String(err)) };',
    );
    lines.push('    }');
    lines.push('  }');
    lines.push('}');
    lines.push('');
  }

  const baseName = fileName.replace(/\.proto$/, '');
  return {
    name: `${baseName}_omnibuf.pb.ts`,
    content: lines.join('\n'),
  };
}

/**
 * Generate TypeScript files for all files in a `FileDescriptorSetJSON`.
 */
export function generateFromDescriptorSet(fds: FileDescriptorSetJSON): GeneratedFile[] {
  const allFiles = fds.file ?? [];
  const out: GeneratedFile[] = [];
  for (const file of allFiles) {
    out.push(generateFileCode(file, allFiles));
  }
  return out;
}
