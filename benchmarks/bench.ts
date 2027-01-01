import { writeFileSync } from 'node:fs';
import { cpus, platform, arch as osArch } from 'node:os';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  create as createBufMsg,
  createFileRegistry,
  fromBinary as bufFromBinary,
  toBinary as bufToBinary,
} from '@bufbuild/protobuf';
import { FileDescriptorProtoSchema } from '@bufbuild/protobuf/wkt';
import { encode as msgpackEncode, decode as msgpackDecode } from '@msgpack/msgpack';
import avsc from 'avsc';
import * as capnp from 'capnp-es';
import * as flatbuffers from 'flatbuffers';
import googleProtobuf from 'google-protobuf';
import protobufjs from 'protobufjs';
import {
  OpaquePeerUpdate,
  PeerUpdateSchema,
  createPeerUpdate,
  fromBinary,
  toBinary,
  type PeerUpdate,
} from '../packages/omnibuf-node/src/index.js';

// ============================================================================
// 1. Canonical SamplePeerUpdate Workload (matching Go omnibuf_bench_test.go)
// ============================================================================

function createSamplePeerUpdate(): PeerUpdate {
  return createPeerUpdate({
    asn: 64512,
    routerId: 'edge-rtr-fra01.core.backbone.net',
    active: true,
    uptimeSec: 1849203,
    rssiDbm: -62,
    cpuLoad: 0.42875,
    tags: ['tier1', 'ebgp', 'eu-central', 'ixp-de-cix'],
    prefixes: [167772160, 172032000, 3232235520, 2886729728, 134744072, 134743040],
    location: {
      region: 'eu-central-1',
      datacenter: 'FRA-Equinix-FR5',
      city: 'Frankfurt',
      rack: 42,
      latitude: 50.1109,
      longitude: 8.6821,
    },
    neighbors: [
      {
        peerAsn: 3356,
        router: 'ae0.fra1.level3.net',
        latencyUs: 850,
        established: true,
      },
      {
        peerAsn: 1299,
        router: 'ffm-b5-link.telia.net',
        latencyUs: 920,
        established: true,
      },
      {
        peerAsn: 174,
        router: 'be2040.ccr41.fra03.atlas.cogentco.com',
        latencyUs: 1120,
        established: true,
      },
      {
        peerAsn: 2914,
        router: 'ae-12.r24.frnkge08.de.bb.gin.ntt.net',
        latencyUs: 980,
        established: false,
      },
    ],
    sequence: 9876543210,
  });
}

function createLargeNestedPeerUpdate(): PeerUpdate {
  const p = createSamplePeerUpdate();
  p.location!.datacenter = 'd'.repeat(20480);
  p.neighbors[0]!.router = 'n'.repeat(18432);
  return p;
}

function createManyNeighborsPeerUpdate(): PeerUpdate {
  const p = createSamplePeerUpdate();
  const base = p.neighbors;
  const expanded = [];
  for (let r = 0; r < 8; r++) {
    for (let i = 0; i < base.length; i++) {
      const nb = base[i]!;
      expanded.push({
        $typeName: 'omnibuf.bench.Neighbor' as const,
        peerAsn: nb.peerAsn,
        router: nb.router,
        latencyUs: nb.latencyUs,
        established: nb.established,
      });
    }
  }
  p.neighbors = expanded;
  return p;
}

// ============================================================================
// 2. Setup @bufbuild/protobuf v2 (protobuf-es), protobufjs, google-protobuf,
//    FlatBuffers, Cap'n Proto (capnp-es), and Apache Avro (avsc)
// ============================================================================

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const peerFileProto = createBufMsg(FileDescriptorProtoSchema, {
  name: 'peer.proto',
  package: 'omnibuf.bench',
  syntax: 'proto3',
  messageType: [
    {
      name: 'Location',
      field: [
        { name: 'region', number: 1, label: 1, type: 9, jsonName: 'region' },
        { name: 'datacenter', number: 2, label: 1, type: 9, jsonName: 'datacenter' },
        { name: 'city', number: 3, label: 1, type: 9, jsonName: 'city' },
        { name: 'rack', number: 4, label: 1, type: 13, jsonName: 'rack' },
        { name: 'latitude', number: 5, label: 1, type: 2, jsonName: 'latitude' },
        { name: 'longitude', number: 6, label: 1, type: 2, jsonName: 'longitude' },
      ],
    },
    {
      name: 'Neighbor',
      field: [
        { name: 'peer_asn', number: 1, label: 1, type: 13, jsonName: 'peerAsn' },
        { name: 'router', number: 2, label: 1, type: 9, jsonName: 'router' },
        { name: 'latency_us', number: 3, label: 1, type: 13, jsonName: 'latencyUs' },
        { name: 'established', number: 4, label: 1, type: 8, jsonName: 'established' },
      ],
    },
    {
      name: 'PeerUpdate',
      field: [
        { name: 'asn', number: 1, label: 1, type: 13, jsonName: 'asn' },
        { name: 'router_id', number: 2, label: 1, type: 9, jsonName: 'routerId' },
        { name: 'active', number: 3, label: 1, type: 8, jsonName: 'active' },
        { name: 'uptime_sec', number: 4, label: 1, type: 4, jsonName: 'uptimeSec' },
        { name: 'rssi_dbm', number: 5, label: 1, type: 17, jsonName: 'rssiDbm' },
        { name: 'cpu_load', number: 6, label: 1, type: 1, jsonName: 'cpuLoad' },
        { name: 'tags', number: 7, label: 3, type: 9, jsonName: 'tags' },
        { name: 'prefixes', number: 8, label: 3, type: 13, jsonName: 'prefixes' },
        {
          name: 'location',
          number: 9,
          label: 1,
          type: 11,
          typeName: '.omnibuf.bench.Location',
          jsonName: 'location',
        },
        {
          name: 'neighbors',
          number: 10,
          label: 3,
          type: 11,
          typeName: '.omnibuf.bench.Neighbor',
          jsonName: 'neighbors',
        },
        { name: 'sequence', number: 11, label: 1, type: 4, jsonName: 'sequence' },
      ],
    },
  ],
});

const peerRegistry = createFileRegistry(peerFileProto);
const BufPeerUpdateDesc = peerRegistry.getMessage('omnibuf.bench.PeerUpdate')!;

// protobufjs schema
const pbjsRoot = protobufjs.Root.fromJSON({
  nested: {
    omnibuf: {
      nested: {
        bench: {
          nested: {
            Location: {
              fields: {
                region: { type: 'string', id: 1 },
                datacenter: { type: 'string', id: 2 },
                city: { type: 'string', id: 3 },
                rack: { type: 'uint32', id: 4 },
                latitude: { type: 'float', id: 5 },
                longitude: { type: 'float', id: 6 },
              },
            },
            Neighbor: {
              fields: {
                peerAsn: { type: 'uint32', id: 1 },
                router: { type: 'string', id: 2 },
                latencyUs: { type: 'uint32', id: 3 },
                established: { type: 'bool', id: 4 },
              },
            },
            PeerUpdate: {
              fields: {
                asn: { type: 'uint32', id: 1 },
                routerId: { type: 'string', id: 2 },
                active: { type: 'bool', id: 3 },
                uptimeSec: { type: 'uint64', id: 4 },
                rssiDbm: { type: 'sint32', id: 5 },
                cpuLoad: { type: 'double', id: 6 },
                tags: { rule: 'repeated', type: 'string', id: 7 },
                prefixes: { rule: 'repeated', type: 'uint32', id: 8, options: { packed: true } },
                location: { type: 'Location', id: 9 },
                neighbors: { rule: 'repeated', type: 'Neighbor', id: 10 },
                sequence: { type: 'uint64', id: 11 },
              },
            },
          },
        },
      },
    },
  },
});
const PbjsPeerUpdate = pbjsRoot.lookupType('omnibuf.bench.PeerUpdate');

// google-protobuf BinaryWriter / BinaryReader codec (exact protoc-gen-js style)
function encodeGoogleProtobuf(
  msg: PeerUpdate,
  writer = new googleProtobuf.BinaryWriter(),
): Uint8Array {
  writer.reset();
  if (msg.asn !== 0) writer.writeUint32(1, msg.asn);
  if (msg.routerId.length > 0) writer.writeString(2, msg.routerId);
  if (msg.active) writer.writeBool(3, msg.active);
  if (msg.uptimeSec !== 0) writer.writeUint64(4, Number(msg.uptimeSec));
  if (msg.rssiDbm !== 0) writer.writeSint32(5, msg.rssiDbm);
  if (msg.cpuLoad !== 0) writer.writeDouble(6, msg.cpuLoad);
  if (msg.tags.length > 0) writer.writeRepeatedString(7, msg.tags);
  if (msg.prefixes.length > 0) writer.writePackedUint32(8, msg.prefixes);
  if (msg.location) {
    writer.writeMessage(9, msg.location, (loc, w) => {
      if (loc.region.length > 0) w.writeString(1, loc.region);
      if (loc.datacenter.length > 0) w.writeString(2, loc.datacenter);
      if (loc.city.length > 0) w.writeString(3, loc.city);
      if (loc.rack !== 0) w.writeUint32(4, loc.rack);
      if (loc.latitude !== 0) w.writeFloat(5, loc.latitude);
      if (loc.longitude !== 0) w.writeFloat(6, loc.longitude);
    });
  }
  for (let i = 0; i < msg.neighbors.length; i++) {
    writer.writeMessage(10, msg.neighbors[i]!, (nb, w) => {
      if (nb.peerAsn !== 0) w.writeUint32(1, nb.peerAsn);
      if (nb.router.length > 0) w.writeString(2, nb.router);
      if (nb.latencyUs !== 0) w.writeUint32(3, nb.latencyUs);
      if (nb.established) w.writeBool(4, nb.established);
    });
  }
  if (msg.sequence !== 0) writer.writeUint64(11, Number(msg.sequence));
  return writer.getResultBuffer();
}

function decodeGoogleProtobuf(bytes: Uint8Array): PeerUpdate {
  const reader = new googleProtobuf.BinaryReader(bytes);
  const out: PeerUpdate = {
    $typeName: 'omnibuf.bench.PeerUpdate',
    asn: 0,
    routerId: '',
    active: false,
    uptimeSec: 0,
    rssiDbm: 0,
    cpuLoad: 0,
    tags: [],
    prefixes: [],
    location: null,
    neighbors: [],
    sequence: 0,
  };
  while (reader.nextField()) {
    if (reader.isEndGroup()) break;
    switch (reader.getFieldNumber()) {
      case 1:
        out.asn = reader.readUint32();
        break;
      case 2:
        out.routerId = reader.readString();
        break;
      case 3:
        out.active = reader.readBool();
        break;
      case 4:
        out.uptimeSec = reader.readUint64();
        break;
      case 5:
        out.rssiDbm = reader.readSint32();
        break;
      case 6:
        out.cpuLoad = reader.readDouble();
        break;
      case 7:
        out.tags.push(reader.readString());
        break;
      case 8: {
        reader.readPackableUint32Into(out.prefixes);
        break;
      }
      case 9: {
        const loc = {
          $typeName: 'omnibuf.bench.Location' as const,
          region: '',
          datacenter: '',
          city: '',
          rack: 0,
          latitude: 0,
          longitude: 0,
        };
        reader.readMessage(loc, (m, r) => {
          while (r.nextField()) {
            if (r.isEndGroup()) break;
            switch (r.getFieldNumber()) {
              case 1:
                m.region = r.readString();
                break;
              case 2:
                m.datacenter = r.readString();
                break;
              case 3:
                m.city = r.readString();
                break;
              case 4:
                m.rack = r.readUint32();
                break;
              case 5:
                m.latitude = r.readFloat();
                break;
              case 6:
                m.longitude = r.readFloat();
                break;
              default:
                r.skipField();
                break;
            }
          }
        });
        out.location = loc;
        break;
      }
      case 10: {
        const nb = {
          $typeName: 'omnibuf.bench.Neighbor' as const,
          peerAsn: 0,
          router: '',
          latencyUs: 0,
          established: false,
        };
        reader.readMessage(nb, (m, r) => {
          while (r.nextField()) {
            if (r.isEndGroup()) break;
            switch (r.getFieldNumber()) {
              case 1:
                m.peerAsn = r.readUint32();
                break;
              case 2:
                m.router = r.readString();
                break;
              case 3:
                m.latencyUs = r.readUint32();
                break;
              case 4:
                m.established = r.readBool();
                break;
              default:
                r.skipField();
                break;
            }
          }
        });
        out.neighbors.push(nb);
        break;
      }
      case 11:
        out.sequence = reader.readUint64();
        break;
      default:
        reader.skipField();
        break;
    }
  }
  return out;
}

// ============================================================================
// 2b. FlatBuffers (flatbuffers npm package) — Canonical 600B Wire Layout
// ============================================================================

function readU16LE(b: Uint8Array, off: number): number {
  return b[off]! | (b[off + 1]! << 8);
}

function readI32LE(b: Uint8Array, off: number): number {
  return b[off]! | (b[off + 1]! << 8) | (b[off + 2]! << 16) | (b[off + 3]! << 24);
}

function readU32LE(b: Uint8Array, off: number): number {
  return (b[off]! | (b[off + 1]! << 8) | (b[off + 2]! << 16) | (b[off + 3]! << 24)) >>> 0;
}

function encodeFlatBuffers(b: flatbuffers.Builder, p: PeerUpdate): Uint8Array {
  b.clear();

  const loc = p.location;
  const regOff = b.createString(loc?.region ?? '');
  const dcOff = b.createString(loc?.datacenter ?? '');
  const cityOff = b.createString(loc?.city ?? '');

  b.startObject(6);
  b.addFieldOffset(0, regOff, 0);
  b.addFieldOffset(1, dcOff, 0);
  b.addFieldOffset(2, cityOff, 0);
  b.addFieldInt32(3, loc?.rack ?? 0, 0);
  b.addFieldFloat32(4, loc?.latitude ?? 0, 0);
  b.addFieldFloat32(5, loc?.longitude ?? 0, 0);
  const locOff = b.endObject();

  const nCount = p.neighbors.length;
  const neighOffs = new Array<number>(nCount);
  for (let i = nCount - 1; i >= 0; i--) {
    const nb = p.neighbors[i]!;
    const rtrOff = b.createString(nb.router);
    b.startObject(4);
    b.addFieldInt32(0, nb.peerAsn, 0);
    b.addFieldOffset(1, rtrOff, 0);
    b.addFieldInt32(2, nb.latencyUs, 0);
    b.addFieldInt8(3, nb.established ? 1 : 0, 0);
    neighOffs[i] = b.endObject();
  }
  b.startVector(4, nCount, 4);
  for (let i = nCount - 1; i >= 0; i--) {
    b.addOffset(neighOffs[i]!);
  }
  const neighborsVecOff = b.endVector();

  const tCount = p.tags.length;
  const tagOffs = new Array<number>(tCount);
  for (let i = tCount - 1; i >= 0; i--) {
    tagOffs[i] = b.createString(p.tags[i]!);
  }
  b.startVector(4, tCount, 4);
  for (let i = tCount - 1; i >= 0; i--) {
    b.addOffset(tagOffs[i]!);
  }
  const tagsVecOff = b.endVector();

  const pCount = p.prefixes.length;
  b.startVector(4, pCount, 4);
  for (let i = pCount - 1; i >= 0; i--) {
    b.addInt32(p.prefixes[i]!);
  }
  const prefixesVecOff = b.endVector();

  const routerIdOff = b.createString(p.routerId);

  b.startObject(11);
  b.addFieldInt32(0, p.asn, 0);
  b.addFieldOffset(1, routerIdOff, 0);
  b.addFieldInt8(2, p.active ? 1 : 0, 0);
  b.addFieldInt64(3, BigInt(p.uptimeSec), 0n);
  b.addFieldInt32(4, p.rssiDbm, 0);
  b.addFieldFloat64(5, p.cpuLoad, 0);
  b.addFieldOffset(6, tagsVecOff, 0);
  b.addFieldOffset(7, prefixesVecOff, 0);
  b.addFieldOffset(8, locOff, 0);
  b.addFieldOffset(9, neighborsVecOff, 0);
  b.addFieldInt64(10, BigInt(p.sequence), 0n);
  const root = b.endObject();

  b.finish(root);
  return b.asUint8Array();
}

function readFlatString(bytes: Uint8Array, fieldPos: number): string {
  const strPos = fieldPos + readU32LE(bytes, fieldPos);
  const len = readU32LE(bytes, strPos);
  return textDecoder.decode(bytes.subarray(strPos + 4, strPos + 4 + len));
}

function decodeFlatBuffers(bytes: Uint8Array): PeerUpdate {
  const bb = new flatbuffers.ByteBuffer(bytes);
  const rootPos = bb.readInt32(0);

  const out: PeerUpdate = {
    $typeName: 'omnibuf.bench.PeerUpdate',
    asn: 0,
    routerId: '',
    active: false,
    uptimeSec: 0,
    rssiDbm: 0,
    cpuLoad: 0,
    tags: [],
    prefixes: [],
    location: null,
    neighbors: [],
    sequence: 0,
  };

  let o = bb.__offset(rootPos, 4);
  if (o !== 0) out.asn = bb.readUint32(rootPos + o);

  o = bb.__offset(rootPos, 6);
  if (o !== 0) out.routerId = readFlatString(bytes, rootPos + o);

  o = bb.__offset(rootPos, 8);
  if (o !== 0) out.active = bb.readInt8(rootPos + o) !== 0;

  o = bb.__offset(rootPos, 10);
  if (o !== 0) out.uptimeSec = Number(bb.readUint64(rootPos + o));

  o = bb.__offset(rootPos, 12);
  if (o !== 0) out.rssiDbm = bb.readInt32(rootPos + o);

  o = bb.__offset(rootPos, 14);
  if (o !== 0) out.cpuLoad = bb.readFloat64(rootPos + o);

  o = bb.__offset(rootPos, 16);
  if (o !== 0) {
    const vecLen = bb.__vector_len(rootPos + o);
    const vecStart = bb.__vector(rootPos + o);
    const tags = new Array<string>(vecLen);
    for (let i = 0; i < vecLen; i++) {
      tags[i] = readFlatString(bytes, vecStart + i * 4);
    }
    out.tags = tags;
  }

  o = bb.__offset(rootPos, 18);
  if (o !== 0) {
    const vecLen = bb.__vector_len(rootPos + o);
    const vecStart = bb.__vector(rootPos + o);
    const prefixes = new Array<number>(vecLen);
    for (let i = 0; i < vecLen; i++) {
      prefixes[i] = bb.readUint32(vecStart + i * 4);
    }
    out.prefixes = prefixes;
  }

  o = bb.__offset(rootPos, 20);
  if (o !== 0) {
    const locPos = bb.__indirect(rootPos + o);
    const loc = {
      $typeName: 'omnibuf.bench.Location' as const,
      region: '',
      datacenter: '',
      city: '',
      rack: 0,
      latitude: 0,
      longitude: 0,
    };
    let lo = bb.__offset(locPos, 4);
    if (lo !== 0) loc.region = readFlatString(bytes, locPos + lo);
    lo = bb.__offset(locPos, 6);
    if (lo !== 0) loc.datacenter = readFlatString(bytes, locPos + lo);
    lo = bb.__offset(locPos, 8);
    if (lo !== 0) loc.city = readFlatString(bytes, locPos + lo);
    lo = bb.__offset(locPos, 10);
    if (lo !== 0) loc.rack = bb.readUint32(locPos + lo);
    lo = bb.__offset(locPos, 12);
    if (lo !== 0) loc.latitude = bb.readFloat32(locPos + lo);
    lo = bb.__offset(locPos, 14);
    if (lo !== 0) loc.longitude = bb.readFloat32(locPos + lo);
    out.location = loc;
  }

  o = bb.__offset(rootPos, 22);
  if (o !== 0) {
    const vecLen = bb.__vector_len(rootPos + o);
    const vecStart = bb.__vector(rootPos + o);
    const neighbors = new Array<PeerUpdate['neighbors'][number]>(vecLen);
    for (let i = 0; i < vecLen; i++) {
      const nbPos = bb.__indirect(vecStart + i * 4);
      const nb = {
        $typeName: 'omnibuf.bench.Neighbor' as const,
        peerAsn: 0,
        router: '',
        latencyUs: 0,
        established: false,
      };
      let no = bb.__offset(nbPos, 4);
      if (no !== 0) nb.peerAsn = bb.readUint32(nbPos + no);
      no = bb.__offset(nbPos, 6);
      if (no !== 0) nb.router = readFlatString(bytes, nbPos + no);
      no = bb.__offset(nbPos, 8);
      if (no !== 0) nb.latencyUs = bb.readUint32(nbPos + no);
      no = bb.__offset(nbPos, 10);
      if (no !== 0) nb.established = bb.readInt8(nbPos + no) !== 0;
      neighbors[i] = nb;
    }
    out.neighbors = neighbors;
  }

  o = bb.__offset(rootPos, 24);
  if (o !== 0) out.sequence = Number(bb.readUint64(rootPos + o));

  return out;
}

// Direct zero-copy FlatBuffers vtable offset lookup for location.city
function lookupFlatBuffersCity(bytes: Uint8Array): string {
  const rootPos = readU32LE(bytes, 0);
  const vtablePos = rootPos - readI32LE(bytes, rootPos);
  const vtableLen = readU16LE(bytes, vtablePos);
  if (20 >= vtableLen) return '';
  const locSlot = readU16LE(bytes, vtablePos + 20);
  if (locSlot === 0) return '';

  const locFieldPos = rootPos + locSlot;
  const locPos = locFieldPos + readU32LE(bytes, locFieldPos);
  const locVtablePos = locPos - readI32LE(bytes, locPos);
  const locVtableLen = readU16LE(bytes, locVtablePos);
  if (8 >= locVtableLen) return '';
  const citySlot = readU16LE(bytes, locVtablePos + 8);
  if (citySlot === 0) return '';

  return readFlatString(bytes, locPos + citySlot);
}

// ============================================================================
// 2c. Cap'n Proto (capnp-es runtime, zero external capnpc) — Canonical 560B
// ============================================================================
//
// Layout matches omnibuf-go/benchmarks/peer_codecs_test.go & peer.capnp:
//   PeerUpdate: 40 data bytes (5 words), 5 pointers
//     data: asn@0 (u32), active@bit32 (bool), uptimeSec@8 (u64),
//           rssiDbm@16 (i32), cpuLoad@24 (f64), sequence@32 (u64)
//     ptrs: 0=routerId, 1=tags, 2=prefixes, 3=location, 4=neighbors
//   Location:   16 data bytes (2 words), 3 pointers
//     data: rack@0 (u32), latitude@4 (f32), longitude@8 (f32)
//     ptrs: 0=region, 1=datacenter, 2=city
//   Neighbor:   16 data bytes (2 words), 1 pointer
//     data: peerAsn@0 (u32), latencyUs@4 (u32), established@bit64 (bool)
//     ptrs: 0=router

class CapnpLocation extends capnp.Struct {
  static readonly _capnp = {
    displayName: 'Location',
    id: '0',
    size: new capnp.ObjectSize(16, 3),
  };
}

class CapnpNeighbor extends capnp.Struct {
  static readonly _capnp = {
    displayName: 'Neighbor',
    id: '1',
    size: new capnp.ObjectSize(16, 1),
  };
}

const CapnpNeighborList = capnp.CompositeList(CapnpNeighbor);

class CapnpPeerUpdate extends capnp.Struct {
  static readonly _capnp = {
    displayName: 'PeerUpdate',
    id: '2',
    size: new capnp.ObjectSize(40, 5),
  };
}

function encodeCapnp(p: PeerUpdate): Uint8Array {
  const msg = new capnp.Message();
  const root = msg.initRoot(CapnpPeerUpdate);

  capnp.utils.setUint32(0, p.asn, root);
  capnp.utils.setBit(32, p.active, root);
  capnp.utils.setUint64(8, BigInt(p.uptimeSec), root);
  capnp.utils.setInt32(16, p.rssiDbm, root);
  capnp.utils.setFloat64(24, p.cpuLoad, root);
  capnp.utils.setUint64(32, BigInt(p.sequence), root);

  capnp.utils.setText(0, p.routerId, root);

  const tagsList = capnp.utils.initList(1, capnp.TextList, p.tags.length, root);
  for (let i = 0; i < p.tags.length; i++) {
    tagsList.set(i, p.tags[i]!);
  }

  const prefList = capnp.utils.initList(2, capnp.Uint32List, p.prefixes.length, root);
  for (let i = 0; i < p.prefixes.length; i++) {
    prefList.set(i, p.prefixes[i]!);
  }

  const loc = p.location;
  if (loc) {
    const locSt = capnp.utils.initStructAt(3, CapnpLocation, root);
    capnp.utils.setUint32(0, loc.rack, locSt);
    capnp.utils.setFloat32(4, loc.latitude, locSt);
    capnp.utils.setFloat32(8, loc.longitude, locSt);
    capnp.utils.setText(0, loc.region, locSt);
    capnp.utils.setText(1, loc.datacenter, locSt);
    capnp.utils.setText(2, loc.city, locSt);
  }

  const neighList = capnp.utils.initList(4, CapnpNeighborList, p.neighbors.length, root);
  for (let i = 0; i < p.neighbors.length; i++) {
    const nb = p.neighbors[i]!;
    const elem = neighList.get(i);
    capnp.utils.setUint32(0, nb.peerAsn, elem);
    capnp.utils.setUint32(4, nb.latencyUs, elem);
    capnp.utils.setBit(64, nb.established, elem);
    capnp.utils.setText(0, nb.router, elem);
  }

  return new Uint8Array(msg.toArrayBuffer());
}

function decodeCapnp(buf: ArrayBuffer): PeerUpdate {
  const msg = new capnp.Message(buf, false);
  const root = msg.getRoot(CapnpPeerUpdate);

  const tagsList = capnp.utils.getList(1, capnp.TextList, root);
  const tLen = tagsList.length;
  const tags = new Array<string>(tLen);
  for (let i = 0; i < tLen; i++) {
    tags[i] = tagsList.get(i);
  }

  const prefList = capnp.utils.getList(2, capnp.Uint32List, root);
  const pLen = prefList.length;
  const prefixes = new Array<number>(pLen);
  for (let i = 0; i < pLen; i++) {
    prefixes[i] = prefList.get(i);
  }

  const locSt = capnp.utils.getStruct(3, CapnpLocation, root);
  const location = {
    $typeName: 'omnibuf.bench.Location' as const,
    region: capnp.utils.getText(0, locSt),
    datacenter: capnp.utils.getText(1, locSt),
    city: capnp.utils.getText(2, locSt),
    rack: capnp.utils.getUint32(0, locSt),
    latitude: capnp.utils.getFloat32(4, locSt),
    longitude: capnp.utils.getFloat32(8, locSt),
  };

  const neighList = capnp.utils.getList(4, CapnpNeighborList, root);
  const nLen = neighList.length;
  const neighbors = new Array<PeerUpdate['neighbors'][number]>(nLen);
  for (let i = 0; i < nLen; i++) {
    const elem = neighList.get(i);
    neighbors[i] = {
      $typeName: 'omnibuf.bench.Neighbor' as const,
      peerAsn: capnp.utils.getUint32(0, elem),
      router: capnp.utils.getText(0, elem),
      latencyUs: capnp.utils.getUint32(4, elem),
      established: capnp.utils.getBit(64, elem),
    };
  }

  return {
    $typeName: 'omnibuf.bench.PeerUpdate',
    asn: capnp.utils.getUint32(0, root),
    routerId: capnp.utils.getText(0, root),
    active: capnp.utils.getBit(32, root),
    uptimeSec: Number(capnp.utils.getUint64(8, root)),
    rssiDbm: capnp.utils.getInt32(16, root),
    cpuLoad: capnp.utils.getFloat64(24, root),
    tags,
    prefixes,
    location,
    neighbors,
    sequence: Number(capnp.utils.getUint64(32, root)),
  };
}

// Direct zero-copy Cap'n Proto in-place 64-bit pointer traversal for location.city
function lookupCapnpCity(bytes: Uint8Array): string {
  const segStart = 8; // skip 8-byte single-segment framing header
  // Word 0 of segment 0 is the root struct pointer
  const rootLo = readI32LE(bytes, segStart);
  const rootHi = readU32LE(bytes, segStart + 4);
  const rootOffWords = 1 + (rootLo >> 2);
  const rootDataWords = rootHi & 0xffff;

  // Pointer 3 in PeerUpdate is Location
  const locPtrWordIdx = rootOffWords + rootDataWords + 3;
  const locPtrPos = segStart + locPtrWordIdx * 8;
  const locLo = readI32LE(bytes, locPtrPos);
  const locHi = readU32LE(bytes, locPtrPos + 4);
  const locOffWords = locPtrWordIdx + 1 + (locLo >> 2);
  const locDataWords = locHi & 0xffff;

  // Pointer 2 in Location is City (NUL-terminated Text list pointer)
  const cityPtrWordIdx = locOffWords + locDataWords + 2;
  const cityPtrPos = segStart + cityPtrWordIdx * 8;
  const cityLo = readI32LE(bytes, cityPtrPos);
  const cityHi = readU32LE(bytes, cityPtrPos + 4);
  const cityOffBytes = segStart + (cityPtrWordIdx + 1 + (cityLo >> 2)) * 8;
  const cityLen = (cityHi >>> 3) - 1;
  if (cityLen < 0) return '';
  return textDecoder.decode(bytes.subarray(cityOffBytes, cityOffBytes + cityLen));
}

// ============================================================================
// 2d. Apache Avro (avsc npm package, Raw Binary) — Canonical 313B Wire Layout
// ============================================================================

interface AvroLocation {
  region: string;
  datacenter: string;
  city: string;
  rack: number;
  latitude: number;
  longitude: number;
}

interface AvroNeighbor {
  peer_asn: number;
  router: string;
  latency_us: number;
  established: boolean;
}

interface AvroPeerUpdate {
  asn: number;
  router_id: string;
  active: boolean;
  uptime_sec: number;
  rssi_dbm: number;
  cpu_load: number;
  tags: string[];
  prefixes: number[];
  location: AvroLocation;
  neighbors: AvroNeighbor[];
  sequence: number;
}

const avroPeerType = avsc.Type.forSchema(
  {
    type: 'record',
    name: 'PeerUpdate',
    namespace: 'omnibuf.bench.v1',
    fields: [
      { name: 'asn', type: 'int' },
      { name: 'router_id', type: 'string' },
      { name: 'active', type: 'boolean' },
      { name: 'uptime_sec', type: 'long' },
      { name: 'rssi_dbm', type: 'int' },
      { name: 'cpu_load', type: 'double' },
      { name: 'tags', type: { type: 'array', items: 'string' } },
      { name: 'prefixes', type: { type: 'array', items: 'int' } },
      {
        name: 'location',
        type: {
          type: 'record',
          name: 'Location',
          fields: [
            { name: 'region', type: 'string' },
            { name: 'datacenter', type: 'string' },
            { name: 'city', type: 'string' },
            { name: 'rack', type: 'int' },
            { name: 'latitude', type: 'float' },
            { name: 'longitude', type: 'float' },
          ],
        },
      },
      {
        name: 'neighbors',
        type: {
          type: 'array',
          items: {
            type: 'record',
            name: 'Neighbor',
            fields: [
              { name: 'peer_asn', type: 'int' },
              { name: 'router', type: 'string' },
              { name: 'latency_us', type: 'int' },
              { name: 'established', type: 'boolean' },
            ],
          },
        },
      },
      { name: 'sequence', type: 'long' },
    ],
  },
  { omitRecordMethods: true },
);

const avroCityOnlyType = avsc.Type.forSchema(
  {
    type: 'record',
    name: 'PeerUpdate',
    namespace: 'omnibuf.bench.v1',
    fields: [
      {
        name: 'location',
        type: {
          type: 'record',
          name: 'Location',
          fields: [{ name: 'city', type: 'string' }],
        },
      },
    ],
  },
  { omitRecordMethods: true },
);
const avroCityResolver = avroCityOnlyType.createResolver(avroPeerType);

function toAvroPeerUpdate(p: PeerUpdate): AvroPeerUpdate {
  return {
    asn: p.asn | 0,
    router_id: p.routerId,
    active: p.active,
    uptime_sec: Number(p.uptimeSec),
    rssi_dbm: p.rssiDbm | 0,
    cpu_load: p.cpuLoad,
    tags: [...p.tags],
    prefixes: p.prefixes.map((v) => v | 0),
    location: {
      region: p.location!.region,
      datacenter: p.location!.datacenter,
      city: p.location!.city,
      rack: p.location!.rack | 0,
      latitude: p.location!.latitude,
      longitude: p.location!.longitude,
    },
    neighbors: p.neighbors.map((n) => ({
      peer_asn: n.peerAsn | 0,
      router: n.router,
      latency_us: n.latencyUs | 0,
      established: n.established,
    })),
    sequence: Number(p.sequence),
  };
}

function consumeDecodedAvroPeer(m: AvroPeerUpdate): void {
  let acc = ((m.asn | 0) + m.router_id.length + (m.active ? 1 : 0)) | 0;
  acc = (acc + u64Low(m.uptime_sec) + (m.rssi_dbm | 0) + ((m.cpu_load * 1000) | 0)) | 0;
  const tags = m.tags;
  for (let i = 0; i < tags.length; i++) {
    acc = (acc + tags[i]!.length) | 0;
  }
  const prefixes = m.prefixes;
  for (let i = 0; i < prefixes.length; i++) {
    acc = (acc + (prefixes[i]! | 0)) | 0;
  }
  const loc = m.location;
  if (loc) {
    acc =
      (acc +
        loc.region.length +
        loc.datacenter.length +
        loc.city.length +
        (loc.rack | 0) +
        ((loc.latitude * 100) | 0) +
        ((loc.longitude * 100) | 0)) |
      0;
  }
  const neighbors = m.neighbors;
  for (let i = 0; i < neighbors.length; i++) {
    const nb = neighbors[i]!;
    acc =
      (acc +
        (nb.peer_asn | 0) +
        nb.router.length +
        (nb.latency_us | 0) +
        (nb.established ? 1 : 0)) |
      0;
  }
  acc = (acc + u64Low(m.sequence)) | 0;
  benchSink = (benchSink + acc) | 0;
}

// ============================================================================
// 3. Benchmark Runner Utility
// ============================================================================

interface BenchResult {
  name: string;
  opsPerSec: number;
  nsPerOp: number;
  bytes?: number;
}

function runBench(
  name: string,
  fn: () => unknown,
  options?: { warmupMs?: number; sampleMs?: number; bytes?: number },
): BenchResult {
  const warmupMs = options?.warmupMs ?? 200;
  const sampleMs = options?.sampleMs ?? 600;

  // Warmup
  const warmStart = performance.now();
  while (performance.now() - warmStart < warmupMs) {
    for (let i = 0; i < 200; i++) fn();
  }

  // Timed run
  let iterations = 0;
  const batch = 500;
  const start = performance.now();
  let elapsedMs = 0;
  while (elapsedMs < sampleMs) {
    for (let i = 0; i < batch; i++) {
      fn();
    }
    iterations += batch;
    elapsedMs = performance.now() - start;
  }

  const totalNs = elapsedMs * 1e6;
  const nsPerOp = totalNs / iterations;
  const opsPerSec = (iterations / elapsedMs) * 1000;
  return { name, opsPerSec, nsPerOp, bytes: options?.bytes };
}

const outputLines: string[] = [];
function logLine(line = ''): void {
  console.log(line);
  outputLines.push(line);
}

function printTable(title: string, results: BenchResult[], baselineIdx = 0): void {
  logLine(`\n### ${title}\n`);
  const showBytes = results.some((r) => r.bytes !== undefined);
  const baselineNs = results[baselineIdx]?.nsPerOp ?? 1;

  if (showBytes) {
    logLine(
      '| Codec / Operation | Latency (ns/op) | Throughput (ops/sec) | Wire Size (B) | vs Baseline |',
    );
    logLine('|---|---:|---:|---:|---:|');
  } else {
    logLine('| Codec / Operation | Latency (ns/op) | Throughput (ops/sec) | vs Baseline |');
    logLine('|---|---:|---:|---:|');
  }

  for (const r of results) {
    const nsStr = r.nsPerOp.toFixed(0).padStart(6);
    const opsStr = Math.round(r.opsPerSec).toLocaleString('en-US');
    const ratio = r.nsPerOp / baselineNs;
    const relStr =
      Math.abs(ratio - 1) < 0.03
        ? '1.00x (baseline)'
        : ratio > 1
          ? `${ratio.toFixed(2)}x slower`
          : `${(1 / ratio).toFixed(2)}x faster`;
    if (showBytes) {
      logLine(`| ${r.name} | ${nsStr} ns | ${opsStr} | ${r.bytes ?? '-'} | ${relStr} |`);
    } else {
      logLine(`| ${r.name} | ${nsStr} ns | ${opsStr} | ${relStr} |`);
    }
  }
}

// ============================================================================
// 4. Execute Benchmarks
// ============================================================================

export let benchSink = 0;

function consumeBytes(out: Uint8Array): void {
  const len = out.byteLength;
  benchSink = (benchSink + len + (len > 0 ? out[0]! + out[len - 1]! : 0)) | 0;
}

function u64Low(v: unknown): number {
  if (typeof v === 'number') return v | 0;
  if (typeof v === 'bigint') return Number(v & 0x7fffffffn) | 0;
  return Number(v) | 0;
}

interface DecodedPeerLike {
  asn: number;
  routerId: string;
  active: boolean;
  uptimeSec: number | bigint;
  rssiDbm: number;
  cpuLoad: number;
  tags: string[];
  prefixes: number[];
  location?: {
    region: string;
    datacenter: string;
    city: string;
    rack: number;
    latitude: number;
    longitude: number;
  } | null;
  neighbors: Array<{
    peerAsn: number;
    router: string;
    latencyUs: number;
    established: boolean;
  }>;
  sequence: number | bigint;
}

function consumeDecodedPeer(m: DecodedPeerLike): void {
  let acc = ((m.asn | 0) + m.routerId.length + (m.active ? 1 : 0)) | 0;
  acc = (acc + u64Low(m.uptimeSec) + (m.rssiDbm | 0) + ((m.cpuLoad * 1000) | 0)) | 0;
  const tags = m.tags;
  for (let i = 0; i < tags.length; i++) {
    acc = (acc + tags[i].length) | 0;
  }
  const prefixes = m.prefixes;
  for (let i = 0; i < prefixes.length; i++) {
    acc = (acc + (prefixes[i] | 0)) | 0;
  }
  const loc = m.location;
  if (loc) {
    acc =
      (acc +
        loc.region.length +
        loc.datacenter.length +
        loc.city.length +
        (loc.rack | 0) +
        ((loc.latitude * 100) | 0) +
        ((loc.longitude * 100) | 0)) |
      0;
  }
  const neighbors = m.neighbors;
  for (let i = 0; i < neighbors.length; i++) {
    const nb = neighbors[i];
    acc =
      (acc + (nb.peerAsn | 0) + nb.router.length + (nb.latencyUs | 0) + (nb.established ? 1 : 0)) |
      0;
  }
  acc = (acc + u64Low(m.sequence)) | 0;
  benchSink = (benchSink + acc) | 0;
}

function toBufPeerUpdate(p: PeerUpdate) {
  return createBufMsg(BufPeerUpdateDesc, {
    asn: p.asn,
    routerId: p.routerId,
    active: p.active,
    uptimeSec: BigInt(p.uptimeSec),
    rssiDbm: p.rssiDbm,
    cpuLoad: p.cpuLoad,
    tags: [...p.tags],
    prefixes: [...p.prefixes],
    location: {
      region: p.location!.region,
      datacenter: p.location!.datacenter,
      city: p.location!.city,
      rack: p.location!.rack,
      latitude: p.location!.latitude,
      longitude: p.location!.longitude,
    },
    neighbors: p.neighbors.map((n) => ({
      peerAsn: n.peerAsn,
      router: n.router,
      latencyUs: n.latencyUs,
      established: n.established,
    })),
    sequence: BigInt(p.sequence),
  });
}

const sample = createSamplePeerUpdate();
const bufSample = toBufPeerUpdate(sample);
const avroSample = toAvroPeerUpdate(sample);

const largeSample = createLargeNestedPeerUpdate();
const bufLargeSample = toBufPeerUpdate(largeSample);
const avroLargeSample = toAvroPeerUpdate(largeSample);

const manyNeighborsSample = createManyNeighborsPeerUpdate();
const bufManyNeighborsSample = toBufPeerUpdate(manyNeighborsSample);
const avroManyNeighborsSample = toAvroPeerUpdate(manyNeighborsSample);
const grownDC = 'd'.repeat(20480);

const gpbWriter = new googleProtobuf.BinaryWriter();
const fbBuilder = new flatbuffers.Builder(1024);
const largeFbBuilder = new flatbuffers.Builder(65536);
const growFbBuilder = new flatbuffers.Builder(65536);

const omnibufBytes = toBinary(PeerUpdateSchema, sample);
const protobufEsBytes = bufToBinary(BufPeerUpdateDesc, bufSample);
const pbjsBytes = PbjsPeerUpdate.encode(sample).finish();
const gpbBytes = encodeGoogleProtobuf(sample);
const flatbuffersBytes = encodeFlatBuffers(fbBuilder, sample).slice();
const capnpBytes = encodeCapnp(sample);
const capnpArrayBuf = capnpBytes.buffer.slice(
  capnpBytes.byteOffset,
  capnpBytes.byteOffset + capnpBytes.byteLength,
);
const avroBytes = avroPeerType.toBuffer(avroSample);
const msgpackBytes = msgpackEncode(sample);
const jsonBytes = textEncoder.encode(JSON.stringify(sample));

const largeOmnibufBytes = toBinary(PeerUpdateSchema, largeSample);
const largeProtobufEsBytes = bufToBinary(BufPeerUpdateDesc, bufLargeSample);
const largePbjsBytes = PbjsPeerUpdate.encode(largeSample).finish();
const largeGpbBytes = encodeGoogleProtobuf(largeSample);
const largeFlatbuffersBytes = encodeFlatBuffers(largeFbBuilder, largeSample).slice();
const largeCapnpBytes = encodeCapnp(largeSample);
const largeAvroBytes = avroPeerType.toBuffer(avroLargeSample);
const largeMsgpackBytes = msgpackEncode(largeSample);
const largeJsonBytes = textEncoder.encode(JSON.stringify(largeSample));

const manyOmnibufBytes = toBinary(PeerUpdateSchema, manyNeighborsSample);
const manyProtobufEsBytes = bufToBinary(BufPeerUpdateDesc, bufManyNeighborsSample);
const manyPbjsBytes = PbjsPeerUpdate.encode(manyNeighborsSample).finish();
const manyGpbBytes = encodeGoogleProtobuf(manyNeighborsSample);
const manyFlatbuffersBytes = encodeFlatBuffers(growFbBuilder, manyNeighborsSample).slice();
const manyCapnpBytes = encodeCapnp(manyNeighborsSample);
const manyCapnpArrayBuf = manyCapnpBytes.buffer.slice(
  manyCapnpBytes.byteOffset,
  manyCapnpBytes.byteOffset + manyCapnpBytes.byteLength,
);
const manyAvroBytes = avroPeerType.toBuffer(avroManyNeighborsSample);
const manyMsgpackBytes = msgpackEncode(manyNeighborsSample);
const manyJsonBytes = textEncoder.encode(JSON.stringify(manyNeighborsSample));

// Verify exact canonical wire sizes for competitor codecs
if (flatbuffersBytes.byteLength !== 600) {
  throw new Error(
    `Expected FlatBuffers PeerUpdate wire size 600 B, got ${flatbuffersBytes.byteLength}`,
  );
}
if (capnpBytes.byteLength !== 560) {
  throw new Error(`Expected Cap'n Proto PeerUpdate wire size 560 B, got ${capnpBytes.byteLength}`);
}
// avsc encodes Avro arrays with positive block counts (309 B); hamba/avro in Go emits
// optional negative block counts with block byte-size prefixes (+1B tags, +1B prefixes, +2B neighbors = 313 B).
if (avroBytes.byteLength !== 309) {
  throw new Error(
    `Expected Avro (Raw Binary) PeerUpdate wire size 309 B, got ${avroBytes.byteLength}`,
  );
}

// Verify every decoder materializes the exact same 11-field checksum before timing
{
  const decodedSamples: Array<[string, DecodedPeerLike]> = [
    ['OmniBuf', fromBinary(PeerUpdateSchema, omnibufBytes, { readUnknownFields: false })],
    ['protobufjs', PbjsPeerUpdate.decode(pbjsBytes) as unknown as DecodedPeerLike],
    [
      '@bufbuild/protobuf (protobuf-es)',
      bufFromBinary(BufPeerUpdateDesc, protobufEsBytes) as unknown as DecodedPeerLike,
    ],
    ['google-protobuf', decodeGoogleProtobuf(gpbBytes)],
    ['FlatBuffers', decodeFlatBuffers(flatbuffersBytes)],
    ["Cap'n Proto", decodeCapnp(capnpArrayBuf)],
    ['@msgpack/msgpack', msgpackDecode(msgpackBytes) as DecodedPeerLike],
    ['JSON', JSON.parse(textDecoder.decode(jsonBytes)) as DecodedPeerLike],
  ];
  benchSink = 0;
  consumeDecodedPeer(decodedSamples[0]![1]);
  const expectedChecksum = benchSink;
  for (let i = 1; i < decodedSamples.length; i++) {
    const [codecName, decoded] = decodedSamples[i]!;
    benchSink = 0;
    consumeDecodedPeer(decoded);
    if (benchSink !== expectedChecksum) {
      throw new Error(
        `Decoded PeerUpdate checksum mismatch for ${codecName}: got ${benchSink}, expected ${expectedChecksum}`,
      );
    }
  }
  benchSink = 0;
  consumeDecodedAvroPeer(avroPeerType.fromBuffer(avroBytes) as AvroPeerUpdate);
  if (benchSink !== expectedChecksum) {
    throw new Error(
      `Decoded PeerUpdate checksum mismatch for Avro (Raw Binary): got ${benchSink}, expected ${expectedChecksum}`,
    );
  }

  // Verify direct zero-copy and projected city lookups return "Frankfurt"
  if (lookupFlatBuffersCity(flatbuffersBytes) !== 'Frankfurt') {
    throw new Error('FlatBuffers zero-copy city lookup mismatch');
  }
  if (lookupCapnpCity(capnpBytes) !== 'Frankfurt') {
    throw new Error("Cap'n Proto zero-copy city lookup mismatch");
  }
  const avroCityRec = avroCityOnlyType.fromBuffer(avroBytes, avroCityResolver) as {
    location: { city: string };
  };
  if (avroCityRec.location.city !== 'Frankfurt') {
    throw new Error('Avro projected city lookup mismatch');
  }

  // Verify Cap'n Proto in-place mutations decode back with exact expected field changes
  {
    const seqMsg = new capnp.Message(capnpArrayBuf, false);
    const seqRoot = seqMsg.getRoot(CapnpPeerUpdate);
    const seqLoc = capnp.utils.getStruct(3, CapnpLocation, seqRoot);
    if (capnp.utils.getText(2, seqLoc) === 'Frankfurt') {
      capnp.utils.setUint64(32, capnp.utils.getUint64(32, seqRoot) + 1n, seqRoot);
    }
    const seqDecoded = decodeCapnp(seqMsg.toArrayBuffer());
    if (seqDecoded.sequence !== Number(sample.sequence) + 1) {
      throw new Error(`Cap'n Proto mutate_sequence mismatch: got ${seqDecoded.sequence}`);
    }

    const growMsg = decodeCapnp(manyCapnpArrayBuf);
    if (growMsg.location?.city === 'Frankfurt') {
      growMsg.location.datacenter = grownDC;
    }
    const growBytes = encodeCapnp(growMsg);
    const growDecoded = decodeCapnp(
      growBytes.buffer.slice(growBytes.byteOffset, growBytes.byteOffset + growBytes.byteLength),
    );
    if (
      growDecoded.location?.datacenter !== grownDC ||
      growDecoded.neighbors.length !== manyNeighborsSample.neighbors.length
    ) {
      throw new Error("Cap'n Proto mutate_embedded_grow verification failed");
    }
  }
}

const cpuModel = cpus()[0]?.model ?? 'unknown';
logLine('============================================================================');
logLine(
  `OmniBuf-ES Benchmark Suite (Node.js ${process.version} / ${platform()}-${osArch()} / ${cpuModel})`,
);
logLine('Workload: Canonical PeerUpdate (nested submessage, 4 neighbors, arrays, scalars)');
logLine('============================================================================');

// 1. Full Message Encode Speed
const marshalResults: BenchResult[] = [
  runBench('OmniBuf', () => consumeBytes(toBinary(PeerUpdateSchema, sample)), {
    bytes: omnibufBytes.byteLength,
  }),
  runBench('protobufjs', () => consumeBytes(PbjsPeerUpdate.encode(sample).finish()), {
    bytes: pbjsBytes.byteLength,
  }),
  runBench(
    '@bufbuild/protobuf (protobuf-es)',
    () => consumeBytes(bufToBinary(BufPeerUpdateDesc, bufSample)),
    { bytes: protobufEsBytes.byteLength },
  ),
  runBench('google-protobuf', () => consumeBytes(encodeGoogleProtobuf(sample, gpbWriter)), {
    bytes: gpbBytes.byteLength,
  }),
  runBench('FlatBuffers', () => consumeBytes(encodeFlatBuffers(fbBuilder, sample)), {
    bytes: flatbuffersBytes.byteLength,
  }),
  runBench("Cap'n Proto", () => consumeBytes(encodeCapnp(sample)), {
    bytes: capnpBytes.byteLength,
  }),
  runBench('Avro (Raw Binary)', () => consumeBytes(avroPeerType.toBuffer(avroSample)), {
    bytes: avroBytes.byteLength,
  }),
  runBench('@msgpack/msgpack', () => consumeBytes(msgpackEncode(sample)), {
    bytes: msgpackBytes.byteLength,
  }),
  runBench('JSON', () => consumeBytes(textEncoder.encode(JSON.stringify(sample))), {
    bytes: jsonBytes.byteLength,
  }),
];
printTable('1. Full Message Encode Speed', marshalResults, 0);

// 2. Full Message Decode Speed
const unmarshalResults: BenchResult[] = [
  runBench('OmniBuf', () =>
    consumeDecodedPeer(fromBinary(PeerUpdateSchema, omnibufBytes, { readUnknownFields: false })),
  ),
  runBench('protobufjs', () =>
    consumeDecodedPeer(PbjsPeerUpdate.decode(pbjsBytes) as unknown as DecodedPeerLike),
  ),
  runBench('@bufbuild/protobuf (protobuf-es)', () =>
    consumeDecodedPeer(
      bufFromBinary(BufPeerUpdateDesc, protobufEsBytes) as unknown as DecodedPeerLike,
    ),
  ),
  runBench('google-protobuf', () => consumeDecodedPeer(decodeGoogleProtobuf(gpbBytes))),
  runBench('FlatBuffers', () => consumeDecodedPeer(decodeFlatBuffers(flatbuffersBytes))),
  runBench("Cap'n Proto", () => consumeDecodedPeer(decodeCapnp(capnpArrayBuf))),
  runBench('Avro (Raw Binary)', () =>
    consumeDecodedAvroPeer(avroPeerType.fromBuffer(avroBytes) as AvroPeerUpdate),
  ),
  runBench('@msgpack/msgpack', () =>
    consumeDecodedPeer(msgpackDecode(msgpackBytes) as DecodedPeerLike),
  ),
  runBench('JSON', () =>
    consumeDecodedPeer(JSON.parse(textDecoder.decode(jsonBytes)) as DecodedPeerLike),
  ),
];
printTable('2. Full Message Decode Speed', unmarshalResults, 0);

// 3. Read a Single Nested Field
const lookupCityResults: BenchResult[] = [
  runBench('OmniBuf', () => {
    const view = new OpaquePeerUpdate(omnibufBytes);
    const city = view.location()?.city;
    if (city !== 'Frankfurt') throw new Error('lookup failed');
    benchSink = (benchSink + city.length) | 0;
  }),
  runBench('protobufjs', () => {
    const m = PbjsPeerUpdate.decode(pbjsBytes) as unknown as DecodedPeerLike;
    const city = m.location?.city;
    if (city !== 'Frankfurt') throw new Error('lookup failed');
    benchSink = (benchSink + city.length) | 0;
  }),
  runBench('@bufbuild/protobuf (protobuf-es)', () => {
    const m = bufFromBinary(BufPeerUpdateDesc, protobufEsBytes) as unknown as DecodedPeerLike;
    const city = m.location?.city;
    if (city !== 'Frankfurt') throw new Error('lookup failed');
    benchSink = (benchSink + city.length) | 0;
  }),
  runBench('google-protobuf', () => {
    const m = decodeGoogleProtobuf(gpbBytes);
    const city = m.location?.city;
    if (city !== 'Frankfurt') throw new Error('lookup failed');
    benchSink = (benchSink + city.length) | 0;
  }),
  runBench('FlatBuffers', () => {
    const city = lookupFlatBuffersCity(flatbuffersBytes);
    if (city !== 'Frankfurt') throw new Error('lookup failed');
    benchSink = (benchSink + city.length) | 0;
  }),
  runBench("Cap'n Proto", () => {
    const city = lookupCapnpCity(capnpBytes);
    if (city !== 'Frankfurt') throw new Error('lookup failed');
    benchSink = (benchSink + city.length) | 0;
  }),
  runBench('Avro (Raw Binary)', () => {
    const m = avroCityOnlyType.fromBuffer(avroBytes, avroCityResolver) as {
      location?: { city: string };
    };
    const city = m.location?.city;
    if (city !== 'Frankfurt') throw new Error('lookup failed');
    benchSink = (benchSink + city.length) | 0;
  }),
  runBench('@msgpack/msgpack', () => {
    const m = msgpackDecode(msgpackBytes) as DecodedPeerLike;
    const city = m.location?.city;
    if (city !== 'Frankfurt') throw new Error('lookup failed');
    benchSink = (benchSink + city.length) | 0;
  }),
  runBench('JSON', () => {
    const m = JSON.parse(textDecoder.decode(jsonBytes));
    const city = m.location?.city as string | undefined;
    if (city !== 'Frankfurt') throw new Error('lookup failed');
    benchSink = (benchSink + city.length) | 0;
  }),
];
printTable('3. Read a Single Nested Field', lookupCityResults, 0);

// 4. Selective Single-Field Mutation
const mutateResults: BenchResult[] = [
  runBench('OmniBuf', () => {
    const view = new OpaquePeerUpdate(omnibufBytes);
    if (view.getLocation()?.city === 'Frankfurt') {
      view.setSequence(Number(view.getSequence()) + 1);
    }
    consumeBytes(view.marshal());
  }),
  runBench('protobufjs', () => {
    const m = PbjsPeerUpdate.decode(pbjsBytes) as unknown as DecodedPeerLike;
    if (m.location?.city === 'Frankfurt') {
      m.sequence = Number(m.sequence) + 1;
    }
    consumeBytes(PbjsPeerUpdate.encode(m).finish());
  }),
  runBench('@bufbuild/protobuf (protobuf-es)', () => {
    const m = bufFromBinary(BufPeerUpdateDesc, protobufEsBytes);
    const rec = m as unknown as DecodedPeerLike;
    if (rec.location?.city === 'Frankfurt') {
      rec.sequence = BigInt(rec.sequence) + 1n;
    }
    consumeBytes(bufToBinary(BufPeerUpdateDesc, m));
  }),
  runBench('google-protobuf', () => {
    const m = decodeGoogleProtobuf(gpbBytes);
    if (m.location?.city === 'Frankfurt') {
      m.sequence = Number(m.sequence) + 1;
    }
    consumeBytes(encodeGoogleProtobuf(m, gpbWriter));
  }),
  runBench('FlatBuffers', () => {
    const m = decodeFlatBuffers(flatbuffersBytes);
    if (m.location?.city === 'Frankfurt') {
      m.sequence = Number(m.sequence) + 1;
    }
    consumeBytes(encodeFlatBuffers(fbBuilder, m));
  }),
  runBench("Cap'n Proto", () => {
    const msg = new capnp.Message(capnpArrayBuf, false);
    const root = msg.getRoot(CapnpPeerUpdate);
    const loc = capnp.utils.getStruct(3, CapnpLocation, root);
    if (capnp.utils.getText(2, loc) === 'Frankfurt') {
      capnp.utils.setUint64(32, capnp.utils.getUint64(32, root) + 1n, root);
    }
    consumeBytes(new Uint8Array(msg.toArrayBuffer()));
  }),
  runBench('Avro (Raw Binary)', () => {
    const m = avroPeerType.fromBuffer(avroBytes) as AvroPeerUpdate;
    if (m.location.city === 'Frankfurt') {
      m.sequence += 1;
    }
    consumeBytes(avroPeerType.toBuffer(m));
  }),
  runBench('@msgpack/msgpack', () => {
    const m = msgpackDecode(msgpackBytes) as DecodedPeerLike;
    if (m.location?.city === 'Frankfurt') {
      m.sequence = Number(m.sequence) + 1;
    }
    consumeBytes(msgpackEncode(m));
  }),
  runBench('JSON', () => {
    const m = JSON.parse(textDecoder.decode(jsonBytes));
    if (m.location?.city === 'Frankfurt') {
      m.sequence = Number(m.sequence) + 1;
    }
    consumeBytes(textEncoder.encode(JSON.stringify(m)));
  }),
];
printTable('4. Selective Single-Field Mutation', mutateResults, 0);

// 5. Large Embedded Message Encode
const largeEncodeResults: BenchResult[] = [
  runBench('OmniBuf', () => consumeBytes(toBinary(PeerUpdateSchema, largeSample)), {
    bytes: largeOmnibufBytes.byteLength,
  }),
  runBench('protobufjs', () => consumeBytes(PbjsPeerUpdate.encode(largeSample).finish()), {
    bytes: largePbjsBytes.byteLength,
  }),
  runBench(
    '@bufbuild/protobuf (protobuf-es)',
    () => consumeBytes(bufToBinary(BufPeerUpdateDesc, bufLargeSample)),
    { bytes: largeProtobufEsBytes.byteLength },
  ),
  runBench('google-protobuf', () => consumeBytes(encodeGoogleProtobuf(largeSample, gpbWriter)), {
    bytes: largeGpbBytes.byteLength,
  }),
  runBench('FlatBuffers', () => consumeBytes(encodeFlatBuffers(largeFbBuilder, largeSample)), {
    bytes: largeFlatbuffersBytes.byteLength,
  }),
  runBench("Cap'n Proto", () => consumeBytes(encodeCapnp(largeSample)), {
    bytes: largeCapnpBytes.byteLength,
  }),
  runBench('Avro (Raw Binary)', () => consumeBytes(avroPeerType.toBuffer(avroLargeSample)), {
    bytes: largeAvroBytes.byteLength,
  }),
  runBench('@msgpack/msgpack', () => consumeBytes(msgpackEncode(largeSample)), {
    bytes: largeMsgpackBytes.byteLength,
  }),
  runBench('JSON', () => consumeBytes(textEncoder.encode(JSON.stringify(largeSample))), {
    bytes: largeJsonBytes.byteLength,
  }),
];
printTable('5. Large Embedded Message Encode', largeEncodeResults, 0);

// 6. Embedded Message Growth
const embeddedGrowResults: BenchResult[] = [
  runBench('OmniBuf', () => {
    const view = new OpaquePeerUpdate(manyOmnibufBytes);
    const loc = view.getLocation();
    if (loc && loc.city === 'Frankfurt') {
      view.setLocation({
        $typeName: 'omnibuf.bench.Location',
        region: loc.region,
        datacenter: grownDC,
        city: loc.city,
        rack: loc.rack,
        latitude: loc.latitude,
        longitude: loc.longitude,
      });
    }
    consumeBytes(view.marshal());
  }),
  runBench('protobufjs', () => {
    const m = PbjsPeerUpdate.decode(manyPbjsBytes) as unknown as DecodedPeerLike;
    if (m.location?.city === 'Frankfurt') {
      m.location.datacenter = grownDC;
    }
    consumeBytes(PbjsPeerUpdate.encode(m).finish());
  }),
  runBench('@bufbuild/protobuf (protobuf-es)', () => {
    const m = bufFromBinary(BufPeerUpdateDesc, manyProtobufEsBytes);
    const rec = m as unknown as DecodedPeerLike;
    if (rec.location?.city === 'Frankfurt') {
      rec.location.datacenter = grownDC;
    }
    consumeBytes(bufToBinary(BufPeerUpdateDesc, m));
  }),
  runBench('google-protobuf', () => {
    const m = decodeGoogleProtobuf(manyGpbBytes);
    if (m.location?.city === 'Frankfurt') {
      m.location.datacenter = grownDC;
    }
    consumeBytes(encodeGoogleProtobuf(m, gpbWriter));
  }),
  runBench('FlatBuffers', () => {
    const m = decodeFlatBuffers(manyFlatbuffersBytes);
    if (m.location?.city === 'Frankfurt') {
      m.location.datacenter = grownDC;
    }
    consumeBytes(encodeFlatBuffers(growFbBuilder, m));
  }),
  runBench("Cap'n Proto", () => {
    const m = decodeCapnp(manyCapnpArrayBuf);
    if (m.location?.city === 'Frankfurt') {
      m.location.datacenter = grownDC;
    }
    consumeBytes(encodeCapnp(m));
  }),
  runBench('Avro (Raw Binary)', () => {
    const m = avroPeerType.fromBuffer(manyAvroBytes) as AvroPeerUpdate;
    if (m.location.city === 'Frankfurt') {
      m.location.datacenter = grownDC;
    }
    consumeBytes(avroPeerType.toBuffer(m));
  }),
  runBench('@msgpack/msgpack', () => {
    const m = msgpackDecode(manyMsgpackBytes) as DecodedPeerLike;
    if (m.location?.city === 'Frankfurt') {
      m.location.datacenter = grownDC;
    }
    consumeBytes(msgpackEncode(m));
  }),
  runBench('JSON', () => {
    const m = JSON.parse(textDecoder.decode(manyJsonBytes));
    if (m.location?.city === 'Frankfurt') {
      m.location.datacenter = grownDC;
    }
    consumeBytes(textEncoder.encode(JSON.stringify(m)));
  }),
];
printTable('6. Embedded Message Growth', embeddedGrowResults, 0);

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rawTxtPath = resolve(repoRoot, 'testdata/benchmarks.txt');
const rawJsonPath = resolve(repoRoot, 'testdata/benchmarks.json');

writeFileSync(rawTxtPath, `${outputLines.join('\n')}\n`, 'utf8');
writeFileSync(
  rawJsonPath,
  `${JSON.stringify(
    {
      runtime: `Node.js ${process.version}`,
      platform: platform(),
      arch: osArch(),
      cpu: cpuModel,
      workload: 'PeerUpdate',
      categories: [
        {
          id: 'encode',
          title: 'Full Message Encode Speed',
          results: marshalResults.map((r) => ({
            name: r.name,
            nsPerOp: Math.round(r.nsPerOp),
            opsPerSec: Math.round(r.opsPerSec),
            wireBytes: r.bytes,
          })),
        },
        {
          id: 'decode',
          title: 'Full Message Decode Speed',
          results: unmarshalResults.map((r) => ({
            name: r.name,
            nsPerOp: Math.round(r.nsPerOp),
            opsPerSec: Math.round(r.opsPerSec),
          })),
        },
        {
          id: 'lookup_city',
          title: 'Read a Single Nested Field',
          results: lookupCityResults.map((r) => ({
            name: r.name,
            nsPerOp: Math.round(r.nsPerOp),
            opsPerSec: Math.round(r.opsPerSec),
          })),
        },
        {
          id: 'mutate_sequence',
          title: 'Selective Single-Field Mutation',
          results: mutateResults.map((r) => ({
            name: r.name,
            nsPerOp: Math.round(r.nsPerOp),
            opsPerSec: Math.round(r.opsPerSec),
          })),
        },
        {
          id: 'encode_nested_shift',
          title: 'Large Embedded Message Encode',
          results: largeEncodeResults.map((r) => ({
            name: r.name,
            nsPerOp: Math.round(r.nsPerOp),
            opsPerSec: Math.round(r.opsPerSec),
            wireBytes: r.bytes,
          })),
        },
        {
          id: 'mutate_embedded_grow',
          title: 'Embedded Message Growth',
          results: embeddedGrowResults.map((r) => ({
            name: r.name,
            nsPerOp: Math.round(r.nsPerOp),
            opsPerSec: Math.round(r.opsPerSec),
          })),
        },
      ],
    },
    null,
    2,
  )}\n`,
  'utf8',
);
console.log(`\nSaved raw benchmark data to ${rawTxtPath} and ${rawJsonPath}`);
