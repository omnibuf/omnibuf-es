import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  create as pbCreate,
  createFileRegistry,
  fromBinary as pbFromBinary,
  toBinary as pbToBinary,
} from '@bufbuild/protobuf';
import {
  Edition,
  FeatureSet_EnumType,
  FeatureSet_FieldPresence,
  FeatureSet_JsonFormat,
  FeatureSet_MessageEncoding,
  FeatureSet_RepeatedFieldEncoding,
  FeatureSet_Utf8Validation,
  FieldDescriptorProto_Label,
  FieldDescriptorProto_Type,
  FileDescriptorSetSchema,
} from '@bufbuild/protobuf/wkt';
import {
  DescriptorRegistry,
  clearField,
  clone,
  create,
  equals,
  fromBinary,
  mergeFromBinary,
  parseBinaryFileDescriptorSet,
  resolveEditionFile,
  schemaFromProtobufDesc,
  toBinary,
  type FileDescriptorSetJSON,
  type ProtobufDescMessage,
} from '../src/index.js';

function buildFullEditionFds(edition: Edition) {
  return pbCreate(FileDescriptorSetSchema, {
    file: [
      {
        name: 'edition_full.proto',
        package: 'ed',
        syntax: 'editions',
        edition,
        options: {
          features: {
            fieldPresence: FeatureSet_FieldPresence.IMPLICIT,
            jsonFormat: FeatureSet_JsonFormat.LEGACY_BEST_EFFORT,
          },
        },
        enumType: [
          {
            name: 'Color',
            value: [
              { name: 'COLOR_UNSPECIFIED', number: 0 },
              { name: 'COLOR_RED', number: 1 },
              { name: 'COLOR_NEG', number: -2 },
            ],
          },
        ],
        messageType: [
          {
            name: 'Child',
            options: { features: { fieldPresence: FeatureSet_FieldPresence.EXPLICIT } },
            field: [
              {
                name: 'id',
                number: 1,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.INT32,
              },
              {
                name: 'tag',
                number: 2,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.STRING,
              },
            ],
          },
          {
            name: 'Envelope',
            options: { features: { fieldPresence: FeatureSet_FieldPresence.EXPLICIT } },
            oneofDecl: [{ name: 'choice' }],
            field: [
              {
                name: 'exp_int',
                number: 1,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.INT32,
                defaultValue: '0',
              },
              {
                name: 'imp_int',
                number: 2,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.INT32,
                options: { features: { fieldPresence: FeatureSet_FieldPresence.IMPLICIT } },
              },
              {
                name: 'exp_bool',
                number: 3,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.BOOL,
                defaultValue: 'false',
              },
              {
                name: 'exp_str',
                number: 4,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.STRING,
                defaultValue: '',
              },
              {
                name: 'exp_bytes',
                number: 5,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.BYTES,
                defaultValue: '',
              },
              {
                name: 'exp_double',
                number: 6,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.DOUBLE,
                defaultValue: '0.0',
              },
              {
                name: 'exp_color',
                number: 7,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.ENUM,
                typeName: '.ed.Color',
                defaultValue: 'COLOR_UNSPECIFIED',
              },
              {
                name: 'delim_child',
                number: 8,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.MESSAGE,
                typeName: '.ed.Child',
                options: { features: { messageEncoding: FeatureSet_MessageEncoding.DELIMITED } },
              },
              {
                name: 'delim_list',
                number: 9,
                label: FieldDescriptorProto_Label.REPEATED,
                type: FieldDescriptorProto_Type.MESSAGE,
                typeName: '.ed.Child',
                options: { features: { messageEncoding: FeatureSet_MessageEncoding.DELIMITED } },
              },
              {
                name: 'packed_nums',
                number: 10,
                label: FieldDescriptorProto_Label.REPEATED,
                type: FieldDescriptorProto_Type.INT32,
                options: {
                  features: { repeatedFieldEncoding: FeatureSet_RepeatedFieldEncoding.PACKED },
                },
              },
              {
                name: 'expanded_nums',
                number: 11,
                label: FieldDescriptorProto_Label.REPEATED,
                type: FieldDescriptorProto_Type.INT32,
                options: {
                  features: { repeatedFieldEncoding: FeatureSet_RepeatedFieldEncoding.EXPANDED },
                },
              },
              {
                name: 'scores',
                number: 12,
                label: FieldDescriptorProto_Label.REPEATED,
                type: FieldDescriptorProto_Type.MESSAGE,
                typeName: '.ed.Envelope.ScoresEntry',
              },
              {
                name: 'children_by_name',
                number: 13,
                label: FieldDescriptorProto_Label.REPEATED,
                type: FieldDescriptorProto_Type.MESSAGE,
                typeName: '.ed.Envelope.ChildrenByNameEntry',
              },
              {
                name: 'choice_int',
                number: 14,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.INT32,
                oneofIndex: 0,
              },
              {
                name: 'choice_bool',
                number: 15,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.BOOL,
                oneofIndex: 0,
              },
            ],
            nestedType: [
              {
                name: 'ScoresEntry',
                options: { mapEntry: true },
                field: [
                  {
                    name: 'key',
                    number: 1,
                    label: FieldDescriptorProto_Label.OPTIONAL,
                    type: FieldDescriptorProto_Type.STRING,
                  },
                  {
                    name: 'value',
                    number: 2,
                    label: FieldDescriptorProto_Label.OPTIONAL,
                    type: FieldDescriptorProto_Type.INT32,
                  },
                ],
              },
              {
                name: 'ChildrenByNameEntry',
                options: { mapEntry: true },
                field: [
                  {
                    name: 'key',
                    number: 1,
                    label: FieldDescriptorProto_Label.OPTIONAL,
                    type: FieldDescriptorProto_Type.STRING,
                  },
                  {
                    name: 'value',
                    number: 2,
                    label: FieldDescriptorProto_Label.OPTIONAL,
                    type: FieldDescriptorProto_Type.MESSAGE,
                    typeName: '.ed.Child',
                  },
                ],
              },
              {
                name: 'NestedImplicit',
                options: { features: { fieldPresence: FeatureSet_FieldPresence.IMPLICIT } },
                field: [
                  {
                    name: 'imp_val',
                    number: 1,
                    label: FieldDescriptorProto_Label.OPTIONAL,
                    type: FieldDescriptorProto_Type.INT32,
                  },
                  {
                    name: 'exp_val',
                    number: 2,
                    label: FieldDescriptorProto_Label.OPTIONAL,
                    type: FieldDescriptorProto_Type.INT32,
                    options: { features: { fieldPresence: FeatureSet_FieldPresence.EXPLICIT } },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
}

test('editions 2023, 2024, and 2026 round-trip with byte-for-byte equivalence across DescriptorRegistry and DescMessage', () => {
  for (const edition of [Edition.EDITION_2023, Edition.EDITION_2024, Edition.EDITION_2026]) {
    const fdsMsg = buildFullEditionFds(edition);
    const fdsBytes = pbToBinary(FileDescriptorSetSchema, fdsMsg);
    const parsed = parseBinaryFileDescriptorSet(fdsBytes);
    assert.equal(parsed.file?.[0]?.syntax, 'editions');
    assert.equal(parsed.file?.[0]?.edition, edition);

    const reg = new DescriptorRegistry(parsed);
    const pbReg = createFileRegistry(pbFromBinary(FileDescriptorSetSchema, fdsBytes));
    const envelopeDesc = pbReg.getMessage('ed.Envelope')!;
    const nestedDesc = pbReg.getMessage('ed.Envelope.NestedImplicit')!;
    assert.ok(envelopeDesc);
    assert.ok(nestedDesc);

    // 1. Absent explicit fields decode as undefined; implicit field decodes as 0
    const emptyRegWire = reg.encode('ed.Envelope', {}, { deterministic: true });
    const emptyDescWire = toBinary(envelopeDesc, create(envelopeDesc), { deterministic: true });
    assert.deepEqual(emptyRegWire, emptyDescWire);

    const emptyDecodedReg = reg.decode('ed.Envelope', emptyRegWire);
    const emptyDecodedDesc = fromBinary<Record<string, unknown>>(envelopeDesc, emptyDescWire);
    for (const key of ['exp_int', 'exp_bool', 'exp_str', 'exp_bytes', 'exp_double', 'exp_color']) {
      assert.equal(emptyDecodedReg[key], undefined);
    }
    for (const key of ['expInt', 'expBool', 'expStr', 'expBytes', 'expDouble', 'expColor']) {
      assert.equal(emptyDecodedDesc[key], undefined);
    }
    assert.equal(emptyDecodedReg.imp_int, 0);
    assert.equal(emptyDecodedDesc.impInt, 0);
    assert.equal(emptyDecodedReg.delim_child, null);
    assert.equal(emptyDecodedDesc.delimChild, null);

    // 2. Explicit zeros / false / "" / empty bytes / enum 0 differ on wire from absent and round-trip
    const explicitZerosInput = {
      expInt: 0,
      impInt: 0,
      expBool: false,
      expStr: '',
      expBytes: new Uint8Array(0),
      expDouble: 0.0,
      expColor: 0,
      delimChild: { id: 0, tag: '' },
      delimList: [{ id: 1, tag: 'first' }, { id: 2 }],
      packedNums: [1, -2, 3],
      expandedNums: [4, -5, 6],
      scores: { beta: 2, alpha: 1 },
      childrenByName: { one: { id: 10, tag: 'ten' } },
      choice: { case: 'choiceBool', value: false },
    };
    const zeroRegWire = reg.encode('ed.Envelope', explicitZerosInput, {
      deterministic: true,
      selfDescribing: true,
    });
    const zeroDescWire = toBinary(envelopeDesc, create(envelopeDesc, explicitZerosInput), {
      deterministic: true,
      selfDescribing: true,
    });
    assert.deepEqual(zeroRegWire, zeroDescWire);
    assert.notDeepEqual(reg.encode('ed.Envelope', {}), reg.encode('ed.Envelope', { expInt: 0 }));
    assert.notDeepEqual(
      reg.encode('ed.Envelope', {}),
      reg.encode('ed.Envelope', { expBool: false }),
    );
    assert.notDeepEqual(reg.encode('ed.Envelope', {}), reg.encode('ed.Envelope', { expStr: '' }));
    assert.notDeepEqual(
      reg.encode('ed.Envelope', {}),
      reg.encode('ed.Envelope', { expBytes: new Uint8Array(0) }),
    );

    const decodedReg = reg.decode('ed.Envelope', zeroRegWire);
    const decodedDesc = fromBinary<Record<string, unknown>>(envelopeDesc, zeroDescWire);
    assert.equal(decodedReg.exp_int, 0);
    assert.equal(decodedReg.exp_bool, false);
    assert.equal(decodedReg.exp_str, '');
    assert.deepEqual(decodedReg.exp_bytes, new Uint8Array(0));
    assert.equal(decodedReg.exp_double, 0);
    assert.equal(decodedReg.exp_color, 0);
    assert.equal((decodedReg.delim_child as Record<string, unknown>).id, 0);
    assert.equal((decodedReg.delim_child as Record<string, unknown>).tag, '');
    assert.deepEqual(decodedReg.packed_nums, [1, -2, 3]);
    assert.deepEqual(decodedReg.expanded_nums, [4, -5, 6]);
    assert.deepEqual(decodedReg.scores, { alpha: 1, beta: 2 });
    assert.deepEqual(decodedReg.choice, { case: 'choiceBool', value: false });

    assert.equal(decodedDesc.expInt, 0);
    assert.equal(decodedDesc.expBool, false);
    assert.equal(decodedDesc.expStr, '');
    assert.deepEqual(decodedDesc.expBytes, new Uint8Array(0));
    assert.equal(decodedDesc.expDouble, 0);
    assert.equal(decodedDesc.expColor, 0);
    assert.deepEqual(decodedDesc.choice, { case: 'choiceBool', value: false });

    // Open enum preserves unknown integer values
    const unknownEnumWire = reg.encode('ed.Envelope', { expColor: 777 });
    assert.equal(reg.decode('ed.Envelope', unknownEnumWire).exp_color, 777);
    assert.equal(fromBinary<Record<string, unknown>>(envelopeDesc, unknownEnumWire).expColor, 777);

    // clearField resets explicit presence back to undefined
    clearField(envelopeDesc, decodedDesc, 'expInt');
    assert.equal(decodedDesc.expInt, undefined);
    assert.equal(equals(envelopeDesc, decodedDesc, fromBinary(envelopeDesc, zeroDescWire)), false);

    // Nested message override: implicit vs explicit
    const nestedWire = reg.encode('ed.Envelope.NestedImplicit', {});
    assert.deepEqual(nestedWire, toBinary(nestedDesc, create(nestedDesc)));
    assert.equal(reg.decode('ed.Envelope.NestedImplicit', nestedWire).imp_val, 0);
    assert.equal(reg.decode('ed.Envelope.NestedImplicit', nestedWire).exp_val, undefined);
    assert.equal(fromBinary<Record<string, unknown>>(nestedDesc, nestedWire).impVal, 0);
    assert.equal(fromBinary<Record<string, unknown>>(nestedDesc, nestedWire).expVal, undefined);
  }
});

test('editions ignore unset (0 / *_UNKNOWN) child features and allow descriptor option extensions', () => {
  const fds: FileDescriptorSetJSON = {
    file: [
      {
        name: 'custom_opts.proto',
        package: 'opts',
        syntax: 'editions',
        edition: 'EDITION_2026',
        options: {
          features: {
            fieldPresence: 'IMPLICIT',
            defaultSymbolVisibility: 'STRICT',
            enforceNamingStyle: 'STYLE2026',
            enforceProtoLimits: 'PROTO_LIMITS2026',
          },
        },
        extension: [
          {
            name: 'my_msg_opt',
            extendee: '.google.protobuf.MessageOptions',
            number: 50001,
            label: 1,
            type: 9,
          },
          {
            name: 'my_field_opt',
            extendee: '.google.protobuf.FieldOptions',
            number: 50002,
            label: 1,
            type: 5,
          },
        ],
        messageType: [
          {
            name: 'Item',
            options: {
              features: {
                fieldPresence: 0,
                enumType: 'ENUM_TYPE_UNKNOWN',
              },
            },
            field: [
              {
                name: 'inherited_implicit',
                number: 1,
                type: 5,
                label: 1,
                options: { features: { fieldPresence: 0 } },
              },
              {
                name: 'overridden_explicit',
                number: 2,
                type: 5,
                label: 1,
                options: { features: { fieldPresence: 'EXPLICIT' } },
              },
            ],
          },
        ],
      },
    ],
  };
  const reg = new DescriptorRegistry(fds);
  const decoded = reg.decode('opts.Item', reg.encode('opts.Item', {}));
  assert.equal(decoded.inherited_implicit, 0);
  assert.equal(decoded.overridden_explicit, undefined);
});

test('editions consistently reject unsupported versions, LEGACY_REQUIRED, UTF-8 NONE, extensions, and extension ranges', () => {
  // 1. Unsupported editions across resolveEditionFile, DescriptorRegistry, and DescMessage
  for (const badEdition of [0, 900, 1003, 9999, 'EDITION_UNSTABLE']) {
    assert.throws(
      () => resolveEditionFile({ name: 'bad.proto', syntax: 'editions', edition: badEdition }),
      /unsupported protobuf edition/,
    );
    assert.throws(
      () =>
        new DescriptorRegistry({
          file: [{ name: 'bad.proto', syntax: 'editions', edition: badEdition, messageType: [] }],
        }),
      /unsupported protobuf edition/,
    );
    const syntheticDesc: ProtobufDescMessage = {
      typeName: 'bad.Msg',
      file: {
        name: 'bad.proto',
        edition: badEdition,
        proto: { syntax: 'editions', edition: badEdition },
      },
      fields: [],
    };
    assert.throws(() => schemaFromProtobufDesc(syntheticDesc), /unsupported protobuf edition/);
  }

  // EDITION_UNSTABLE via real createFileRegistry (which collapses file.edition to 1002 while keeping proto.edition = 9999)
  const unstableFds = pbCreate(FileDescriptorSetSchema, {
    file: [
      {
        name: 'unstable.proto',
        package: 'u',
        syntax: 'editions',
        edition: Edition.EDITION_UNSTABLE,
        messageType: [{ name: 'M', field: [] }],
      },
    ],
  });
  const unstableReg = createFileRegistry(unstableFds);
  assert.throws(
    () => schemaFromProtobufDesc(unstableReg.getMessage('u.M')!),
    /unsupported protobuf edition/,
  );

  // 2. LEGACY_REQUIRED
  const reqFds = pbCreate(FileDescriptorSetSchema, {
    file: [
      {
        name: 'req.proto',
        package: 'req',
        syntax: 'editions',
        edition: Edition.EDITION_2024,
        messageType: [
          {
            name: 'RequiredMsg',
            field: [
              {
                name: 'id',
                number: 1,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.INT32,
                options: { features: { fieldPresence: FeatureSet_FieldPresence.LEGACY_REQUIRED } },
              },
            ],
          },
        ],
      },
    ],
  });
  const reqBytes = pbToBinary(FileDescriptorSetSchema, reqFds);
  assert.throws(
    () => new DescriptorRegistry(parseBinaryFileDescriptorSet(reqBytes)),
    /LEGACY_REQUIRED/,
  );
  assert.throws(
    () => schemaFromProtobufDesc(createFileRegistry(reqFds).getMessage('req.RequiredMsg')!),
    /LEGACY_REQUIRED/,
  );

  // 4. utf8_validation = NONE on singular string, repeated string, map<string, int32>, map<int32, string>, and oneof string
  const utf8Cases: Array<{
    name: string;
    build: () => ReturnType<typeof pbCreate<typeof FileDescriptorSetSchema>>;
  }> = [
    {
      name: 'singular string',
      build: () =>
        pbCreate(FileDescriptorSetSchema, {
          file: [
            {
              name: 'u1.proto',
              package: 'u',
              syntax: 'editions',
              edition: Edition.EDITION_2023,
              messageType: [
                {
                  name: 'M',
                  field: [
                    {
                      name: 's',
                      number: 1,
                      label: FieldDescriptorProto_Label.OPTIONAL,
                      type: FieldDescriptorProto_Type.STRING,
                      options: { features: { utf8Validation: FeatureSet_Utf8Validation.NONE } },
                    },
                  ],
                },
              ],
            },
          ],
        }),
    },
    {
      name: 'repeated string',
      build: () =>
        pbCreate(FileDescriptorSetSchema, {
          file: [
            {
              name: 'u2.proto',
              package: 'u',
              syntax: 'editions',
              edition: Edition.EDITION_2024,
              messageType: [
                {
                  name: 'M',
                  field: [
                    {
                      name: 'tags',
                      number: 1,
                      label: FieldDescriptorProto_Label.REPEATED,
                      type: FieldDescriptorProto_Type.STRING,
                      options: { features: { utf8Validation: FeatureSet_Utf8Validation.NONE } },
                    },
                  ],
                },
              ],
            },
          ],
        }),
    },
    {
      name: 'map<string, int32>',
      build: () =>
        pbCreate(FileDescriptorSetSchema, {
          file: [
            {
              name: 'u3.proto',
              package: 'u',
              syntax: 'editions',
              edition: Edition.EDITION_2026,
              options: { features: { utf8Validation: FeatureSet_Utf8Validation.NONE } },
              messageType: [
                {
                  name: 'M',
                  field: [
                    {
                      name: 'm',
                      number: 1,
                      label: FieldDescriptorProto_Label.REPEATED,
                      type: FieldDescriptorProto_Type.MESSAGE,
                      typeName: '.u.M.MEntry',
                    },
                  ],
                  nestedType: [
                    {
                      name: 'MEntry',
                      options: { mapEntry: true },
                      field: [
                        {
                          name: 'key',
                          number: 1,
                          label: FieldDescriptorProto_Label.OPTIONAL,
                          type: FieldDescriptorProto_Type.STRING,
                        },
                        {
                          name: 'value',
                          number: 2,
                          label: FieldDescriptorProto_Label.OPTIONAL,
                          type: FieldDescriptorProto_Type.INT32,
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        }),
    },
    {
      name: 'map<int32, string> field-level override',
      build: () =>
        pbCreate(FileDescriptorSetSchema, {
          file: [
            {
              name: 'u4.proto',
              package: 'u',
              syntax: 'editions',
              edition: Edition.EDITION_2026,
              messageType: [
                {
                  name: 'M',
                  field: [
                    {
                      name: 'm',
                      number: 1,
                      label: FieldDescriptorProto_Label.REPEATED,
                      type: FieldDescriptorProto_Type.MESSAGE,
                      typeName: '.u.M.MEntry',
                      options: { features: { utf8Validation: FeatureSet_Utf8Validation.NONE } },
                    },
                  ],
                  nestedType: [
                    {
                      name: 'MEntry',
                      options: { mapEntry: true },
                      field: [
                        {
                          name: 'key',
                          number: 1,
                          label: FieldDescriptorProto_Label.OPTIONAL,
                          type: FieldDescriptorProto_Type.INT32,
                        },
                        {
                          name: 'value',
                          number: 2,
                          label: FieldDescriptorProto_Label.OPTIONAL,
                          type: FieldDescriptorProto_Type.STRING,
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        }),
    },
    {
      name: 'oneof string override',
      build: () =>
        pbCreate(FileDescriptorSetSchema, {
          file: [
            {
              name: 'u5.proto',
              package: 'u',
              syntax: 'editions',
              edition: Edition.EDITION_2023,
              messageType: [
                {
                  name: 'M',
                  oneofDecl: [
                    {
                      name: 'choice',
                      options: { features: { utf8Validation: FeatureSet_Utf8Validation.NONE } },
                    },
                  ],
                  field: [
                    {
                      name: 's',
                      number: 1,
                      label: FieldDescriptorProto_Label.OPTIONAL,
                      type: FieldDescriptorProto_Type.STRING,
                      oneofIndex: 0,
                    },
                  ],
                },
              ],
            },
          ],
        }),
    },
  ];
  for (const tc of utf8Cases) {
    const fdsMsg = tc.build();
    const bytes = pbToBinary(FileDescriptorSetSchema, fdsMsg);
    assert.throws(
      () => new DescriptorRegistry(parseBinaryFileDescriptorSet(bytes)),
      /UTF-8 NONE/,
      `DescriptorRegistry should reject UTF-8 NONE for ${tc.name}`,
    );
    assert.throws(
      () => schemaFromProtobufDesc(createFileRegistry(fdsMsg).getMessage('u.M')!),
      /UTF-8 NONE/,
      `schemaFromProtobufDesc should reject UTF-8 NONE for ${tc.name}`,
    );
  }

  // 4. Non-zero default on implicit-presence field is rejected
  const impDefFds = pbCreate(FileDescriptorSetSchema, {
    file: [
      {
        name: 'imp_def.proto',
        package: 'impdef',
        syntax: 'editions',
        edition: Edition.EDITION_2026,
        messageType: [
          {
            name: 'M',
            field: [
              {
                name: 'val',
                number: 1,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.INT32,
                defaultValue: '42',
                options: { features: { fieldPresence: FeatureSet_FieldPresence.IMPLICIT } },
              },
            ],
          },
        ],
      },
    ],
  });
  assert.throws(
    () =>
      new DescriptorRegistry(
        parseBinaryFileDescriptorSet(pbToBinary(FileDescriptorSetSchema, impDefFds)),
      ),
    /implicit-presence.*default/i,
  );
  assert.throws(
    () => schemaFromProtobufDesc(createFileRegistry(impDefFds).getMessage('impdef.M')!),
    /implicit-presence.*default/i,
  );

  // 5. Non-option extensions and extension ranges (with or without extend declarations) rejected in Editions
  const extFds = pbCreate(FileDescriptorSetSchema, {
    file: [
      {
        name: 'ext.proto',
        package: 'ext',
        syntax: 'editions',
        edition: Edition.EDITION_2023,
        messageType: [
          {
            name: 'Base',
            extensionRange: [{ start: 100, end: 200 }],
            field: [
              {
                name: 'id',
                number: 1,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.INT32,
              },
            ],
          },
        ],
        extension: [
          {
            name: 'extra',
            extendee: '.ext.Base',
            number: 100,
            label: FieldDescriptorProto_Label.OPTIONAL,
            type: FieldDescriptorProto_Type.STRING,
          },
        ],
      },
    ],
  });
  const extBytes = pbToBinary(FileDescriptorSetSchema, extFds);
  assert.throws(() => new DescriptorRegistry(parseBinaryFileDescriptorSet(extBytes)), /extension/i);
  assert.throws(
    () => schemaFromProtobufDesc(createFileRegistry(extFds).getMessage('ext.Base')!),
    /extension/i,
  );

  const rangeOnlyFds = pbCreate(FileDescriptorSetSchema, {
    file: [
      {
        name: 'range_only.proto',
        package: 'rng',
        syntax: 'editions',
        edition: Edition.EDITION_2026,
        messageType: [
          {
            name: 'Base',
            extensionRange: [{ start: 100, end: 200 }],
            field: [
              {
                name: 'id',
                number: 1,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.INT32,
              },
            ],
          },
        ],
      },
    ],
  });
  const rangeOnlyBytes = pbToBinary(FileDescriptorSetSchema, rangeOnlyFds);
  assert.throws(
    () => new DescriptorRegistry(parseBinaryFileDescriptorSet(rangeOnlyBytes)),
    /extension range/i,
  );
  assert.throws(
    () => schemaFromProtobufDesc(createFileRegistry(rangeOnlyFds).getMessage('rng.Base')!),
    /extension range/i,
  );

  // 6. Legacy proto2 TYPE_GROUP remains rejected across DescriptorRegistry and DescMessage
  const p2GroupFds = pbCreate(FileDescriptorSetSchema, {
    file: [
      {
        name: 'p2grp.proto',
        package: 'p2grp',
        syntax: 'proto2',
        messageType: [
          {
            name: 'Holder',
            field: [
              {
                name: 'grp',
                number: 1,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.GROUP,
                typeName: '.p2grp.Holder.Grp',
              },
            ],
            nestedType: [
              {
                name: 'Grp',
                field: [
                  {
                    name: 'x',
                    number: 1,
                    label: FieldDescriptorProto_Label.OPTIONAL,
                    type: FieldDescriptorProto_Type.INT32,
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
  const p2GroupBytes = pbToBinary(FileDescriptorSetSchema, p2GroupFds);
  assert.throws(
    () => new DescriptorRegistry(parseBinaryFileDescriptorSet(p2GroupBytes)),
    /TYPE_GROUP/,
  );
  assert.throws(
    () => schemaFromProtobufDesc(createFileRegistry(p2GroupFds).getMessage('p2grp.Holder')!),
    /TYPE_GROUP/,
  );
});

test('editions CLOSED enums (local, nested, imported proto2/editions, repeated, map value) default to first enumerator and preserve unknown values', () => {
  const fdsMsg = pbCreate(FileDescriptorSetSchema, {
    file: [
      {
        name: 'legacy_p2.proto',
        package: 'legacy',
        syntax: 'proto2',
        enumType: [
          {
            name: 'OldClosed',
            value: [
              { name: 'OLD_FIRST', number: 7 },
              { name: 'OLD_NEG', number: -4 },
            ],
          },
        ],
      },
      {
        name: 'closed_ed.proto',
        package: 'ce',
        syntax: 'editions',
        edition: Edition.EDITION_2026,
        dependency: ['legacy_p2.proto'],
        enumType: [
          {
            name: 'Priority',
            options: { features: { enumType: FeatureSet_EnumType.CLOSED } },
            value: [
              { name: 'PRIORITY_LOW', number: 5 },
              { name: 'PRIORITY_HIGH', number: 10 },
              { name: 'PRIORITY_NEG', number: -3 },
            ],
          },
        ],
        messageType: [
          {
            name: 'ClosedHolder',
            options: { features: { enumType: FeatureSet_EnumType.CLOSED } },
            enumType: [
              {
                name: 'NestedState',
                value: [
                  { name: 'STATE_INIT', number: -9 },
                  { name: 'STATE_READY', number: 1 },
                ],
              },
            ],
            oneofDecl: [{ name: 'pick' }],
            field: [
              {
                name: 'priority',
                number: 1,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.ENUM,
                typeName: '.ce.Priority',
              },
              {
                name: 'explicit_priority',
                number: 2,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.ENUM,
                typeName: '.ce.Priority',
                defaultValue: 'PRIORITY_NEG',
              },
              {
                name: 'nested_state',
                number: 3,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.ENUM,
                typeName: '.ce.ClosedHolder.NestedState',
              },
              {
                name: 'imported_old',
                number: 4,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.ENUM,
                typeName: '.legacy.OldClosed',
              },
              {
                name: 'priority_list',
                number: 5,
                label: FieldDescriptorProto_Label.REPEATED,
                type: FieldDescriptorProto_Type.ENUM,
                typeName: '.ce.Priority',
              },
              {
                name: 'priority_map',
                number: 6,
                label: FieldDescriptorProto_Label.REPEATED,
                type: FieldDescriptorProto_Type.MESSAGE,
                typeName: '.ce.ClosedHolder.PriorityMapEntry',
              },
              {
                name: 'pick_priority',
                number: 7,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.ENUM,
                typeName: '.ce.Priority',
                oneofIndex: 0,
              },
            ],
            nestedType: [
              {
                name: 'PriorityMapEntry',
                options: { mapEntry: true },
                field: [
                  {
                    name: 'key',
                    number: 1,
                    label: FieldDescriptorProto_Label.OPTIONAL,
                    type: FieldDescriptorProto_Type.STRING,
                  },
                  {
                    name: 'value',
                    number: 2,
                    label: FieldDescriptorProto_Label.OPTIONAL,
                    type: FieldDescriptorProto_Type.ENUM,
                    typeName: '.ce.Priority',
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });

  const fdsBytes = pbToBinary(FileDescriptorSetSchema, fdsMsg);
  const parsed = parseBinaryFileDescriptorSet(fdsBytes);
  const reg = new DescriptorRegistry(parsed);
  const pbReg = createFileRegistry(pbFromBinary(FileDescriptorSetSchema, fdsBytes));
  const desc = pbReg.getMessage('ce.ClosedHolder')!;

  // 1. Absent closed enums resolve to first declared enumerator (or explicit default) and encode as absent
  const emptyReg = reg.encode('ce.ClosedHolder', {}, { deterministic: true });
  const emptyDesc = toBinary(desc, create(desc), { deterministic: true });
  const emptyPbNative = toBinary(desc, pbCreate(desc), { deterministic: true });
  assert.deepEqual(emptyReg, emptyDesc);
  assert.deepEqual(emptyReg, emptyPbNative);

  const decEmptyReg = reg.decode('ce.ClosedHolder', emptyReg);
  const decEmptyDesc = fromBinary<Record<string, unknown>>(desc, emptyDesc);
  assert.equal(decEmptyReg.priority, 5);
  assert.equal(decEmptyReg.explicit_priority, -3);
  assert.equal(decEmptyReg.nested_state, -9);
  assert.equal(decEmptyReg.imported_old, 7);
  assert.equal(decEmptyReg.pick_priority, 5);

  assert.equal(decEmptyDesc.priority, 5);
  assert.equal(decEmptyDesc.explicitPriority, -3);
  assert.equal(decEmptyDesc.nestedState, -9);
  assert.equal(decEmptyDesc.importedOld, 7);
  assert.equal(decEmptyDesc.pickPriority, 5);

  // Re-encoding decoded absent message keeps absent fields off the wire
  assert.deepEqual(reg.encode('ce.ClosedHolder', decEmptyReg, { deterministic: true }), emptyReg);
  assert.deepEqual(toBinary(desc, decEmptyDesc, { deterministic: true }), emptyDesc);

  // 2. Present values equal to first enumerator or explicit 0 stay on wire; unknown positive/negative round-trip
  const presentEqualDefault = {
    priority: 5,
    explicitPriority: -3,
    nestedState: 0,
    importedOld: 7,
    priorityList: [5, 0, -3, 999, -777],
    priorityMap: { first: 5, zero: 0, unkNeg: -42, unkPos: 12345 },
    pick: { case: 'pickPriority', value: -88 },
  };
  const wireReg = reg.encode('ce.ClosedHolder', presentEqualDefault, { deterministic: true });
  const wireDesc = toBinary(desc, create(desc, presentEqualDefault), { deterministic: true });
  assert.deepEqual(wireReg, wireDesc);
  assert.notDeepEqual(wireReg, emptyReg);

  const decPresentReg = reg.decode('ce.ClosedHolder', wireReg);
  const decPresentDesc = fromBinary<Record<string, unknown>>(desc, wireDesc);
  assert.equal(decPresentReg.priority, 5);
  assert.equal(decPresentReg.explicit_priority, -3);
  assert.equal(decPresentReg.nested_state, 0);
  assert.equal(decPresentReg.imported_old, 7);
  assert.deepEqual(decPresentReg.priority_list, [5, 0, -3, 999, -777]);
  assert.deepEqual(decPresentReg.priority_map, { first: 5, unkNeg: -42, unkPos: 12345, zero: 0 });
  assert.deepEqual(decPresentReg.pick, { case: 'pickPriority', value: -88 });

  assert.equal(decPresentDesc.priority, 5);
  assert.equal(decPresentDesc.explicitPriority, -3);
  assert.equal(decPresentDesc.nestedState, 0);
  assert.equal(decPresentDesc.importedOld, 7);
  assert.deepEqual(decPresentDesc.priorityList, [5, 0, -3, 999, -777]);
  assert.deepEqual(decPresentDesc.priorityMap, { first: 5, unkNeg: -42, unkPos: 12345, zero: 0 });
  assert.deepEqual(decPresentDesc.pick, { case: 'pickPriority', value: -88 });

  // Re-encoding preserves present fields (including ones equal to default!)
  assert.deepEqual(toBinary(desc, decPresentDesc, { deterministic: true }), wireDesc);
  assert.equal(equals(desc, decEmptyDesc, decPresentDesc), false);

  // Unknown negative and positive values on singular closed enum round-trip
  const unkWire = reg.encode('ce.ClosedHolder', { priority: -123456, importedOld: 987654 });
  assert.equal(reg.decode('ce.ClosedHolder', unkWire).priority, -123456);
  assert.equal(reg.decode('ce.ClosedHolder', unkWire).imported_old, 987654);
  assert.equal(fromBinary<Record<string, unknown>>(desc, unkWire).priority, -123456);
  assert.equal(fromBinary<Record<string, unknown>>(desc, unkWire).importedOld, 987654);
});

test('editions non-zero [default = ...] across all scalar and enum types, presence preservation, and replace/merge/clearField semantics', () => {
  const fdsMsg = pbCreate(FileDescriptorSetSchema, {
    file: [
      {
        name: 'defaults.proto',
        package: 'def',
        syntax: 'editions',
        edition: Edition.EDITION_2026,
        enumType: [
          {
            name: 'Color',
            value: [
              { name: 'COLOR_ZERO', number: 0 },
              { name: 'COLOR_RED', number: 1 },
              { name: 'COLOR_NEG', number: -5 },
            ],
          },
        ],
        messageType: [
          {
            name: 'AllDefaults',
            field: [
              {
                name: 'b',
                number: 1,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.BOOL,
                defaultValue: 'true',
              },
              {
                name: 'i32',
                number: 2,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.INT32,
                defaultValue: '-42',
              },
              {
                name: 'i64',
                number: 3,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.INT64,
                defaultValue: '-9223372036854775808',
              },
              {
                name: 'u32',
                number: 4,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.UINT32,
                defaultValue: '4294967295',
              },
              {
                name: 'u64',
                number: 5,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.UINT64,
                defaultValue: '18446744073709551615',
              },
              {
                name: 's32',
                number: 6,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.SINT32,
                defaultValue: '-100',
              },
              {
                name: 's64',
                number: 7,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.SINT64,
                defaultValue: '9007199254740993',
              },
              {
                name: 'fx32',
                number: 8,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.FIXED32,
                defaultValue: '123456',
              },
              {
                name: 'fx64',
                number: 9,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.FIXED64,
                defaultValue: '9876543210123',
              },
              {
                name: 'sfx32',
                number: 10,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.SFIXED32,
                defaultValue: '-123456',
              },
              {
                name: 'sfx64',
                number: 11,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.SFIXED64,
                defaultValue: '-9876543210123',
              },
              {
                name: 'f_neg0',
                number: 12,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.FLOAT,
                defaultValue: '-0',
              },
              {
                name: 'f_inf',
                number: 13,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.FLOAT,
                defaultValue: 'inf',
              },
              {
                name: 'f_ninf',
                number: 14,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.FLOAT,
                defaultValue: '-inf',
              },
              {
                name: 'f_nan',
                number: 15,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.FLOAT,
                defaultValue: 'nan',
              },
              {
                name: 'd_neg0',
                number: 16,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.DOUBLE,
                defaultValue: '-0.0',
              },
              {
                name: 'd_inf',
                number: 17,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.DOUBLE,
                defaultValue: 'inf',
              },
              {
                name: 'd_ninf',
                number: 18,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.DOUBLE,
                defaultValue: '-inf',
              },
              {
                name: 'd_nan',
                number: 19,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.DOUBLE,
                defaultValue: 'nan',
              },
              {
                name: 'str',
                number: 20,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.STRING,
                defaultValue: 'hello\n\t"world"!é🚀',
              },
              {
                name: 'raw',
                number: 21,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.BYTES,
                defaultValue: String.raw`\000\001\a\b\f\n\r\t\v\\\'\"\?\376\377abc`,
              },
              {
                name: 'color',
                number: 22,
                label: FieldDescriptorProto_Label.OPTIONAL,
                type: FieldDescriptorProto_Type.ENUM,
                typeName: '.def.Color',
                defaultValue: 'COLOR_NEG',
              },
            ],
          },
        ],
      },
    ],
  });

  const expectedRaw = new Uint8Array([
    0x00, 0x01, 0x07, 0x08, 0x0c, 0x0a, 0x0d, 0x09, 0x0b, 0x5c, 0x27, 0x22, 0x3f, 0xfe, 0xff, 0x61,
    0x62, 0x63,
  ]);
  const fdsBytes = pbToBinary(FileDescriptorSetSchema, fdsMsg);
  const reg = new DescriptorRegistry(parseBinaryFileDescriptorSet(fdsBytes));
  const pbReg = createFileRegistry(pbFromBinary(FileDescriptorSetSchema, fdsBytes));
  const desc = pbReg.getMessage('def.AllDefaults')!;
  const schema = schemaFromProtobufDesc<Record<string, unknown>>(desc);

  // 1. Absent fields resolve to declared defaults and encode to 0 bytes
  const emptyMsg = create(desc);
  assert.equal(toBinary(desc, emptyMsg).byteLength, 0);
  assert.equal(reg.encode('def.AllDefaults', {}).byteLength, 0);

  const decEmptyReg = reg.decode('def.AllDefaults', new Uint8Array(0));
  const decEmptyDesc = fromBinary<Record<string, unknown>>(desc, new Uint8Array(0));

  assert.equal(decEmptyReg.b, true);
  assert.equal(decEmptyReg.i32, -42);
  assert.equal(decEmptyReg.i64, -9223372036854775808n);
  assert.equal(decEmptyReg.u32, 4294967295);
  assert.equal(decEmptyReg.u64, 18446744073709551615n);
  assert.equal(decEmptyReg.s32, -100);
  assert.equal(decEmptyReg.s64, 9007199254740993n);
  assert.equal(decEmptyReg.fx32, 123456);
  assert.equal(decEmptyReg.fx64, 9876543210123);
  assert.equal(decEmptyReg.sfx32, -123456);
  assert.equal(decEmptyReg.sfx64, -9876543210123);
  assert.ok(Object.is(decEmptyReg.f_neg0, -0));
  assert.equal(decEmptyReg.f_inf, Number.POSITIVE_INFINITY);
  assert.equal(decEmptyReg.f_ninf, Number.NEGATIVE_INFINITY);
  assert.ok(Number.isNaN(decEmptyReg.f_nan));
  assert.ok(Object.is(decEmptyReg.d_neg0, -0));
  assert.equal(decEmptyReg.d_inf, Number.POSITIVE_INFINITY);
  assert.equal(decEmptyReg.d_ninf, Number.NEGATIVE_INFINITY);
  assert.ok(Number.isNaN(decEmptyReg.d_nan));
  assert.equal(decEmptyReg.str, 'hello\n\t"world"!é🚀');
  assert.deepEqual(decEmptyReg.raw, expectedRaw);
  assert.equal(decEmptyReg.color, -5);

  assert.equal(decEmptyDesc.b, true);
  assert.equal(decEmptyDesc.i32, -42);
  assert.equal(decEmptyDesc.i64, -9223372036854775808n);
  assert.equal(decEmptyDesc.fx64, 9876543210123n);
  assert.equal(decEmptyDesc.sfx64, -9876543210123n);
  assert.ok(Object.is(decEmptyDesc.fNeg0, -0));
  assert.ok(Object.is(decEmptyDesc.dNeg0, -0));
  assert.equal(decEmptyDesc.dInf, Number.POSITIVE_INFINITY);
  assert.equal(decEmptyDesc.dNinf, Number.NEGATIVE_INFINITY);
  assert.ok(Number.isNaN(decEmptyDesc.dNan));
  assert.equal(decEmptyDesc.str, 'hello\n\t"world"!é🚀');
  assert.deepEqual(decEmptyDesc.raw, expectedRaw);
  assert.equal(decEmptyDesc.color, -5);

  // Defensive copy on bytes default: mutating returned default does not corrupt subsequent reads
  (decEmptyDesc.raw as Uint8Array)[0] = 0xaa;
  assert.equal((decEmptyDesc.raw as Uint8Array)[0], 0x00);

  // Re-encoding decoded absent message stays 0 bytes
  assert.equal(toBinary(desc, decEmptyDesc).byteLength, 0);
  assert.equal(reg.encode('def.AllDefaults', decEmptyReg).byteLength, 0);

  // 2. Present explicit zeros (+0.0, false, 0, "", empty bytes) and present values equal to defaults stay on wire
  const explicitZeros = create(desc, {
    b: false,
    i32: 0,
    fNeg0: +0,
    dNeg0: +0,
    str: '',
    raw: new Uint8Array(0),
    color: 0,
  });
  const zeroWire = toBinary(desc, explicitZeros);
  assert.ok(zeroWire.byteLength > 0);
  assert.deepEqual(zeroWire, reg.encode('def.AllDefaults', explicitZeros));
  const decZero = fromBinary<Record<string, unknown>>(desc, zeroWire);
  assert.equal(decZero.b, false);
  assert.equal(decZero.i32, 0);
  assert.ok(Object.is(decZero.fNeg0, +0));
  assert.ok(Object.is(decZero.dNeg0, +0));
  assert.equal(decZero.str, '');
  assert.deepEqual(decZero.raw, new Uint8Array(0));
  assert.equal(decZero.color, 0);
  assert.equal(decZero.u32, 4294967295); // still absent -> default

  const equalToDefault = create(desc, {
    b: true,
    i32: -42,
    fNeg0: -0,
    dNeg0: -0,
    color: -5,
  });
  const eqDefWire = toBinary(desc, equalToDefault);
  assert.ok(eqDefWire.byteLength > 0);
  assert.equal(equals(desc, emptyMsg, equalToDefault), false);
  assert.equal(equals(desc, create(desc, { dNeg0: -0 }), create(desc, { dNeg0: +0 })), false);
  const decEqDef = fromBinary<Record<string, unknown>>(desc, eqDefWire);
  assert.ok(Object.is(decEqDef.fNeg0, -0));
  assert.ok(Object.is(decEqDef.dNeg0, -0));
  assert.deepEqual(toBinary(desc, decEqDef), eqDefWire);

  // 3. clone preserves absent vs present; clearField & replace-mode decode clear back to absent/default
  const cloned = clone(desc, decZero);
  assert.deepEqual(toBinary(desc, cloned), zeroWire);
  clearField(desc, cloned, 'b');
  clearField(desc, cloned, 'dNeg0');
  assert.equal(cloned.b, true);
  assert.ok(Object.is(cloned.dNeg0, -0));
  assert.equal(Object.hasOwn(cloned, 'b'), false);
  assert.equal(Object.hasOwn(cloned, 'dNeg0'), false);

  // Replace mode clears previously present fields back to absent/default
  const dirtyTarget = create(desc, { b: false, i32: 99, dNeg0: +0, raw: Uint8Array.from([9]) });
  schema.decode(new Uint8Array(0), dirtyTarget);
  assert.equal(dirtyTarget.b, true);
  assert.equal(dirtyTarget.i32, -42);
  assert.ok(Object.is(dirtyTarget.dNeg0, -0));
  assert.deepEqual(dirtyTarget.raw, expectedRaw);
  assert.equal(toBinary(desc, dirtyTarget).byteLength, 0);

  // Merge mode preserves previously present fields while keeping other absent fields at default
  const mergeTarget = create(desc, { b: false });
  mergeFromBinary(desc, mergeTarget, toBinary(desc, create(desc, { i32: 7 })));
  assert.equal(mergeTarget.b, false);
  assert.equal(mergeTarget.i32, 7);
  assert.equal(mergeTarget.u32, 4294967295);
  assert.equal(Object.hasOwn(mergeTarget, 'u32'), false);
});
