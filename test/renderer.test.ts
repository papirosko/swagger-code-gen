import {describe, expect, it} from '@jest/globals';
import {spawnSync} from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {HashSet} from 'scats';
import {pathToFileURL} from 'url';
import {Renderer} from '../src/renderer.js';
import {
  filterUsedSchemas,
  resolvePaths,
  resolveSchemas,
  resolveSchemasTypes
} from '../src/components-parse.js';
import {GenerationOptions} from '../src/schemas.js';
import {TargetProfileResolver} from '../src/target-profile.js';

const options: GenerationOptions = {
  referencedObjectsNullableByDefault: false,
  includeTags: HashSet.from<string>([]),
  excludeTags: HashSet.from<string>([]),
  onlyUsedSchemas: false,
  includeSchemasByMask: HashSet.from<string>([]),
  preserveUnknownFields: false
};
const browserTarget = TargetProfileResolver.browser();
const nodeFetch3Target = TargetProfileResolver.resolve(
  TargetProfileResolver.optionsFromStrings('node-fetch3', undefined, undefined)
);

describe('Renderer', () => {
  it('renders schemas and methods to file using templates', async () => {
    const spec = {
      components: {
        schemas: {
          Pet: {
            title: 'Pet',
            type: 'object',
            properties: {
              id: { type: 'integer' },
              name: { type: 'string' }
            }
          },
          Status: {
            title: 'Status',
            type: 'string',
            enum: ['NEW', 'OLD']
          }
        }
      },
      paths: {
        '/pets': {
          get: {
            tags: ['public'],
            operationId: 'listPets',
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {
                      type: 'array',
                      items: { $ref: '#/components/schemas/Pet' }
                    }
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, false, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('export interface Pet');
    expect(output).toContain('export enum Status');
    expect(output).toContain('async function listPets');
    expect(output).not.toContain('parseSseEvents');
  });


  it('renders shared-object allOf models with shared array fields', async () => {
    const spec = {
      components: {
        schemas: {
          BaseEntity: {
            type: 'object',
            required: ['id'],
            properties: {
              id: { type: 'string' }
            }
          },
          SharedTag: {
            type: 'object',
            required: ['label'],
            properties: {
              label: { type: 'string' }
            }
          },
          CreateWidgetRequest: {
            allOf: [
              { $ref: '#/components/schemas/BaseEntity' },
              {
                type: 'object',
                required: ['primaryTag', 'related'],
                properties: {
                  primaryTag: { $ref: '#/components/schemas/SharedTag' },
                  related: {
                    type: 'array',
                    items: { $ref: '#/components/schemas/SharedTag' }
                  }
                }
              }
            ]
          },
          WidgetResponse: {
            allOf: [
              { $ref: '#/components/schemas/BaseEntity' },
              {
                type: 'object',
                required: ['primaryTag', 'related', 'status'],
                properties: {
                  primaryTag: { $ref: '#/components/schemas/SharedTag' },
                  related: {
                    type: 'array',
                    items: { $ref: '#/components/schemas/SharedTag' }
                  },
                  status: { type: 'string' }
                }
              }
            ]
          }
        }
      },
      paths: {
        '/widgets': {
          post: {
            operationId: 'createWidget',
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/CreateWidgetRequest' }
                }
              }
            },
            responses: {
              200: {
                description: 'ok',
                content: {
                  'application/json': {
                    schema: { $ref: '#/components/schemas/WidgetResponse' }
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, false, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('export interface CreateWidgetRequest extends BaseEntity');
    expect(output).toContain('readonly \'primaryTag\': SharedTag;');
    expect(output).toContain('readonly \'related\': ReadonlyArray<SharedTag>;');
    expect(output).toContain('export interface WidgetResponse extends BaseEntity');
    expect(output).toContain('body: CreateWidgetRequest,');
    expect(output).toContain('Promise<WidgetResponse>');
  });

  it('wraps scats unknown responses to Option at runtime', async () => {
    const spec = {
      components: {
        schemas: {}
      },
      paths: {
        '/edo/message': {
          get: {
            operationId: 'edo_message',
            responses: {
              200: {
                description: 'ok',
                content: {
                  'application/json': {}
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('Promise<TryLike<Option<any>>>');
    expect(output).toContain('.map(res => option(res) as unknown as Option<any>)');
  });

  it('escapes reserved property names in scats DTO fields', async () => {
    const spec = {
      components: {
        schemas: {
          KeywordDto: {
            type: 'object',
            properties: {
              function: { type: 'string' }
            },
            required: ['function']
          }
        }
      },
      paths: {}
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('readonly $function: string,');
    expect(output).toContain('json[\'function\']');
  });

  it('disambiguates collisions after identifier escaping', async () => {
    const spec = {
      components: {
        schemas: {
          KeywordCollisionDto: {
            type: 'object',
            properties: {
              function: { type: 'string' },
              $function: { type: 'string' }
            },
            required: ['function', '$function']
          }
        }
      },
      paths: {}
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('readonly $function: string,');
    expect(output).toContain('readonly $function_1: string,');
  });

  it('escapes reserved parameter names in method signatures', async () => {
    const spec = {
      components: {
        schemas: {}
      },
      paths: {
        '/keywords': {
          get: {
            operationId: 'getKeywords',
            parameters: [
              {
                in: 'query',
                name: 'function',
                required: true,
                schema: { type: 'string' }
              }
            ],
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: { type: 'string' }
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, false, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('export async function getKeywords(');
    expect(output).toContain('$function: string,');
    expect(output).toContain('queryParams.push(`function=${encodeParamValue($function)}`);');
  });

  it('renders void responses for no-content operations', async () => {
    const spec = {
      components: {
        schemas: {}
      },
      paths: {
        '/jobs/{jobId}': {
          delete: {
            operationId: 'deleteJob',
            parameters: [
              {
                in: 'path',
                name: 'jobId',
                required: true,
                schema: { type: 'string' }
              }
            ],
            responses: {
              204: {
                description: 'deleted'
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('export async function deleteJob(');
    expect(output).toContain('jobId: string,');
    expect(output).toContain('): Promise<void>');
    expect(output).toContain('Promise<TryLike<void>>');
    expect(output).toContain('`${requestOptions.apiPrefix}/jobs/${encodeURIComponent(String(jobId))}${query}`');
  });

  it('renders cookie params and encoded repeated query params', async () => {
    const spec = {
      components: {
        schemas: {}
      },
      paths: {
        '/reports': {
          get: {
            operationId: 'getReports',
            parameters: [
              {
                in: 'query',
                name: 'ids',
                required: true,
                schema: {
                  type: 'array',
                  items: { type: 'string' }
                }
              },
              {
                in: 'cookie',
                name: 'session_id',
                required: false,
                schema: { type: 'string' }
              }
            ],
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: { type: 'string' }
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, false, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('ids.forEach(p => {');
    expect(output).toContain('const queryParams: string[] = [];');
    expect(output).toContain('queryParams.push(`ids=${encodeParamValue(p)}`);');
    expect(output).toContain('const cookieParams: string[] = [];');
    expect(output).toContain('cookieParams.push(`session_id=${encodeParamValue(session_id)}`);');
    expect(output).toContain('headers[\'Cookie\'] = headers[\'Cookie\'] ? `${headers[\'Cookie\']}; ${cookieParams.join(\'; \')}` : cookieParams.join(\'; \');');
  });

  it('renders wrapped scats union types in DTOs and methods', async () => {
    const spec = {
      components: {
        schemas: {
          Foo: {
            type: 'object',
            required: ['id'],
            properties: {
              id: {type: 'string'}
            }
          },
          UnionCarrier: {
            type: 'object',
            properties: {
              payload: {
                anyOf: [
                  {$ref: '#/components/schemas/Foo'},
                  {type: 'string'},
                  {type: 'null'}
                ]
              },
              items: {
                oneOf: [
                  {
                    type: 'array',
                    items: {$ref: '#/components/schemas/Foo'}
                  },
                  {
                    type: 'array',
                    items: {type: 'string'}
                  }
                ]
              }
            }
          }
        }
      },
      paths: {
        '/union': {
          post: {
            operationId: 'submitUnion',
            requestBody: {
              required: false,
              content: {
                'application/json': {
                  schema: {
                    anyOf: [
                      {$ref: '#/components/schemas/Foo'},
                      {type: 'string'},
                      {type: 'null'}
                    ]
                  }
                }
              }
            },
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {$ref: '#/components/schemas/UnionCarrier'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('readonly payload: Option<Foo | string>,');
    expect(output).toContain('readonly items: Collection<Foo | string>,');
    expect(output).toContain('body: Option<Foo | string>,');
    expect(output).toContain('if (typeof value === \'object\' && typeof value[Symbol.iterator] === \'function\') {');
    expect(output).toContain('return Array.from(value as Iterable<any>, item => scatsToJsonValue(item));');
    expect(output).toContain('body.map(value => scatsToJsonValue(value)).orUndefined,');
    expect(output).toContain('\'payload\': this.payload.map(value => scatsToJsonValue(value)).orUndefined,');
  });

  it('renders scats response arrays of DTO refs with direct item mapping', async () => {
    const spec = {
      components: {
        schemas: {
          Pet: {
            type: 'object',
            required: ['id'],
            properties: {
              id: {type: 'string'}
            }
          }
        }
      },
      paths: {
        '/pets': {
          get: {
            operationId: 'listPetsWrapped',
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {
                      type: 'array',
                      items: {$ref: '#/components/schemas/Pet'}
                    }
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('Promise<TryLike<Collection<PetDto>>>');
    expect(output).toContain('.map(i => PetDto.fromJson(i))');
    expect(output).toContain('as unknown as Collection<PetDto>');
  });

  it('renders scats mixed union responses as Option-wrapped branch unions', async () => {
    const spec = {
      components: {
        schemas: {
          Foo: {
            type: 'object',
            required: ['id'],
            properties: {
              id: {type: 'string'}
            }
          }
        }
      },
      paths: {
        '/union-response': {
          get: {
            operationId: 'getUnionResponse',
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {
                      anyOf: [
                        {$ref: '#/components/schemas/Foo'},
                        {type: 'string'},
                        {type: 'null'}
                      ]
                    }
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('Promise<TryLike<Option<Foo | string>>>');
    expect(output).toContain('.map(res => option(res) as unknown as Option<Foo | string>)');
  });

  it('renders inline-object response arrays without nonexistent fromJson calls', async () => {
    const spec = {
      components: {
        schemas: {
          InlineCarrier: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  oneOf: [
                    {
                      type: 'object',
                      required: ['note'],
                      properties: {
                        note: {type: 'string'}
                      }
                    },
                    {type: 'string'}
                  ]
                }
              }
            }
          }
        }
      },
      paths: {
        '/inline-array-response': {
          get: {
            operationId: 'getInlineArrayResponse',
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {$ref: '#/components/schemas/InlineCarrier'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('readonly items: Collection<{ note: string } | string>,');
    expect(output).toContain('as unknown as Collection<{ note: string } | string>');
    expect(output).not.toContain('Collection<{ note: string } | string>.fromJson');
  });

  it('keeps schemas referenced from nested union array types when only used schemas are generated', async () => {
    const spec = {
      components: {
        schemas: {
          ChatMessage: {
            type: 'object',
            properties: {
              content: {
                oneOf: [
                  {type: 'string'},
                  {
                    type: 'array',
                    items: {$ref: '#/components/schemas/ChatContentItems'}
                  }
                ]
              }
            }
          },
          ChatContentItems: {
            oneOf: [
              {$ref: '#/components/schemas/ChatContentText'}
            ]
          },
          ChatContentText: {
            type: 'object',
            required: ['type', 'text'],
            properties: {
              type: {type: 'string'},
              text: {type: 'string'}
            }
          },
          UnusedSchema: {
            type: 'object',
            properties: {
              id: {type: 'string'}
            }
          }
        }
      },
      paths: {
        '/chat': {
          post: {
            tags: ['Chat'],
            operationId: 'createChatCompletion',
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/ChatMessage'}
                }
              }
            },
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {$ref: '#/components/schemas/ChatMessage'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const onlyUsedOptions = {
      ...options,
      includeTags: HashSet.from(['Chat']),
      onlyUsedSchemas: true
    };
    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, onlyUsedOptions);
    const methods = resolvePaths(spec, types, onlyUsedOptions, schemasMap);
    const usedSchemas = filterUsedSchemas(methods, schemasMap, onlyUsedOptions.includeSchemasByMask);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(usedSchemas.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('readonly content: Option<string | Collection<ChatContentItems>>');
    expect(output).toContain('export type ChatContentItems = ChatContentText;');
    expect(output).toContain('export class ChatContentTextDto');
    expect(output).not.toContain('UnusedSchema');
  });

  it('renders anonymous object array responses as inline object arrays', async () => {
    const spec = {
      components: {
        schemas: {}
      },
      paths: {
        '/attestations/repositories': {
          get: {
            operationId: 'listAttestationRepositories',
            responses: {
              200: {
                description: 'ok',
                content: {
                  'application/json': {
                    schema: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          id: {type: 'integer'},
                          name: {type: 'string'}
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('): Promise<ReadonlyArray<{ id?: number; name?: string }>>');
    expect(output).toContain('Promise<TryLike<Collection<{ id?: number; name?: string }>>>');
    expect(output).not.toContain('ReadonlyArray<$>');
    expect(output).not.toContain('Collection<$>');
  });

  it('escapes dto field names that collide with generated helper methods', async () => {
    const spec = {
      components: {
        schemas: {
          FieldUpdateOperation: {
            type: 'object',
            properties: {
              copy: {type: 'string'},
              value: {type: 'string'}
            }
          }
        }
      },
      paths: {}
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('readonly $copy: Option<string>,');
    expect(output).toContain('fields.$copy === undefined ? this.$copy : fields.$copy,');
    expect(output).toContain('\'copy\': this.$copy.map(value => scatsToJsonValue(value)).orUndefined,');
  });

  it('keeps explicit nulls when copying required nullable alias fields', async () => {
    const spec = {
      components: {
        schemas: {
          Metadata: {
            anyOf: [
              {type: 'object'},
              {type: 'null'}
            ]
          },
          Assistant: {
            type: 'object',
            required: ['metadata'],
            properties: {
              metadata: {$ref: '#/components/schemas/Metadata'}
            }
          }
        }
      },
      paths: {}
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('export type Metadata = object | null;');
    expect(output).toContain('readonly metadata: Metadata,');
    expect(output).toContain('fields.metadata === undefined ? this.metadata : fields.metadata,');
    expect(output).not.toContain('option(fields.metadata).getOrElseValue(this.metadata)');
  });

  it('serializes collection-wrapped nullable arrays with toArray instead of Option helpers', async () => {
    const spec = {
      components: {
        schemas: {
          CollectionCarrier: {
            type: 'object',
            properties: {
              items: {
                anyOf: [
                  {
                    type: 'array',
                    items: {type: 'string'}
                  },
                  {type: 'null'}
                ]
              }
            }
          }
        }
      },
      paths: {}
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('readonly items: Collection<string>,');
    expect(output).toContain('\'items\': this.items');
    expect(output).toContain('.toArray,');
    expect(output).not.toContain('\'items\': this.items.map(value => scatsToJsonValue(value)).orNull');
    expect(output).not.toContain('\'items\': this.items.map(value => scatsToJsonValue(value)).orUndefined');
  });

  it('does not treat scalar-or-array binary unions as pure collections in scats DTOs', async () => {
    const spec = {
      components: {
        schemas: {
          BinaryCarrier: {
            type: 'object',
            required: ['files'],
            properties: {
              files: {
                anyOf: [
                  {type: 'string', format: 'binary'},
                  {
                    type: 'array',
                    items: {type: 'string', format: 'binary'}
                  }
                ]
              }
            }
          }
        }
      },
      paths: {}
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, nodeFetch3Target, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('readonly files: Blob | Buffer | Collection<Blob | Buffer>,');
    expect(output).toContain('if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {');
    expect(output).toContain('\'files\': scatsToJsonValue(this.files),');
    expect(output).toContain('json[\'files\'] as unknown as Blob | Buffer | Collection<Blob | Buffer>,');
    expect(output).not.toContain('Collection.from(option(json[\'files\']).getOrElseValue([]))');
  });

  it('casts octet-stream request bodies to BodyInit for node-fetch', async () => {
    const spec = {
      components: {
        schemas: {
          Asset: {
            type: 'object',
            properties: {
              id: {type: 'integer'}
            }
          }
        }
      },
      paths: {
        '/assets': {
          post: {
            operationId: 'uploadAsset',
            requestBody: {
              content: {
                'application/octet-stream': {
                  schema: {type: 'string', format: 'binary'}
                }
              }
            },
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {$ref: '#/components/schemas/Asset'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('body?: Blob | Buffer,');
    expect(output).toContain('bodySerialised = body == null ? null : body as unknown as BodyInit;');
    expect(output).not.toContain('bodySerialised = body ?? null;');
  });

  it('maps object refs named like binary built-ins to DTOs in scats responses', async () => {
    const spec = {
      components: {
        schemas: {
          blob: {
            type: 'object',
            required: ['sha'],
            properties: {
              sha: {type: 'string'}
            }
          },
          file: {
            type: 'object',
            required: ['id'],
            properties: {
              id: {type: 'string'}
            }
          }
        }
      },
      paths: {
        '/blob': {
          get: {
            operationId: 'getBlob',
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {$ref: '#/components/schemas/blob'}
                  }
                }
              }
            }
          }
        },
        '/file': {
          get: {
            operationId: 'getFile',
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {$ref: '#/components/schemas/file'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('export interface $Blob');
    expect(output).toContain('export class $BlobDto');
    expect(output).toContain('Promise<TryLike<$BlobDto>>');
    expect(output).toContain('.map(res => $BlobDto.fromJson(res))');
    expect(output).not.toContain('.map(res => Blob.fromJson(res))');
    expect(output).toContain('export interface $File');
    expect(output).toContain('export class $FileDto');
    expect(output).toContain('Promise<TryLike<$FileDto>>');
    expect(output).toContain('.map(res => $FileDto.fromJson(res))');
    expect(output).not.toContain('.map(res => File.fromJson(res))');
  });

  it('includes inherited allOf properties in scats dto constructor and toJson', async () => {
    const spec = {
      components: {
        schemas: {
          ParentConfig: {
            type: 'object',
            required: ['id', 'role'],
            properties: {
              id: {type: 'string'},
              role: {type: 'string'}
            }
          },
          ChildConfig: {
            allOf: [
              {$ref: '#/components/schemas/ParentConfig'},
              {
                type: 'object',
                properties: {
                  value: {type: 'string'}
                }
              }
            ]
          }
        }
      },
      paths: {}
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('constructor(');
    expect(output).toContain('readonly id: string,');
    expect(output).toContain('readonly role: string,');
    expect(output).toContain('readonly value: Option<string>,');
    expect(output).toContain('\'id\': scatsToJsonValue(this.id),');
    expect(output).toContain('\'role\': scatsToJsonValue(this.role),');
    expect(output).toContain('\'value\': this.value.map(value => scatsToJsonValue(value)).orUndefined,');
  });



  it('parses simple object responses into scats DTO instances at runtime', async () => {
    const spec = {
      components: {
        schemas: {
          SimpleUser: {
            type: 'object',
            required: ['login'],
            properties: {
              id: {type: 'integer'},
              login: {type: 'string'},
              email: {
                type: 'string',
                nullable: true
              }
            }
          }
        }
      },
      paths: {
        '/simple-user': {
          get: {
            operationId: 'getSimpleUser',
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {$ref: '#/components/schemas/SimpleUser'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpRoot = path.join(process.cwd(), 'tmp');
    fs.mkdirSync(tmpRoot, {recursive: true});
    const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');
    const runtimeScript = path.join(tmpDir, 'runtime-check.mjs');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('export class SimpleUserDto');
    expect(output).toContain('.map(res => SimpleUserDto.fromJson(res))');

    fs.writeFileSync(
      runtimeScript,
      `import { SimpleUserDto } from ${JSON.stringify(pathToFileURL(targetFile).href)};

const payload = {
  id: 202,
  login: 'simple-user',
  email: null
};

const parsed = SimpleUserDto.fromJson(payload);
if (typeof parsed.id?.getOrElseValue !== 'function') {
  throw new Error('Expected id to be a scats Option');
}
if (parsed.id.getOrElseValue(-1) !== 202) {
  throw new Error('Expected parsed id value');
}
if (parsed.login !== 'simple-user') {
  throw new Error('Expected parsed login value');
}
if (parsed.email.isEmpty !== true) {
  throw new Error('Expected parsed email to be empty Option');
}
console.log('runtime-ok');
`,
      'utf8'
    );

    const result = spawnSync(process.execPath, ['--loader', 'ts-node/esm/transpile-only', runtimeScript], {
      cwd: tmpDir,
      encoding: 'utf8'
    });

    if (result.status !== 0) {
      throw new Error(`Runtime parser check failed
STDOUT:
${result.stdout}
STDERR:
${result.stderr}`);
    }

    expect(result.stdout).toContain('runtime-ok');
  });


  it('does not emit unknown field helpers when preserve flag is disabled', async () => {
    const spec = {
      components: {
        schemas: {
          ErrorEnvelope: {
            type: 'object',
            properties: {
              error: {type: 'boolean'},
              data: {type: 'object'}
            }
          }
        }
      },
      paths: {}
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).not.toContain('readonly $unknownFields');
    expect(output).not.toContain('static readonly $knownFields');
    expect(output).not.toContain('$unknown<T = unknown>');
  });

  it('preserves unknown fields in scats dto round-trips when flag is enabled', async () => {
    const spec = {
      components: {
        schemas: {
          ErrorEnvelope: {
            type: 'object',
            properties: {
              error: {type: 'boolean'},
              data: {type: 'object'}
            }
          }
        }
      },
      paths: {}
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpRoot = path.join(process.cwd(), 'tmp');
    fs.mkdirSync(tmpRoot, {recursive: true});
    const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');
    const runtimeScript = path.join(tmpDir, 'runtime-check.mjs');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile, true);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('static readonly $knownFields = HashSet.of(\'error\', \'data\');');
    expect(output).toContain('readonly $unknownFields: Readonly<Record<string, unknown>> = {},');
    expect(output).toContain('$unknown<T = unknown>(fieldName: string): Option<T>');
    expect(output).toContain('...this.$unknownFields,');

    fs.writeFileSync(
      runtimeScript,
      `import { ErrorEnvelopeDto } from ${JSON.stringify(pathToFileURL(targetFile).href)};

const payload = {
  error: true,
  data: null,
  message: 'Only latin characters are allowed',
  field: 'card_surname'
};

const parsed = ErrorEnvelopeDto.fromJson(payload);
if (parsed.error.getOrElseValue(false) !== true) {
  throw new Error('Expected known field to be parsed');
}
if (parsed.$unknown('message').getOrElse(() => '') !== 'Only latin characters are allowed') {
  throw new Error('Expected unknown message field to be preserved');
}
if (parsed.$unknown('field').getOrElse(() => '') !== 'card_surname') {
  throw new Error('Expected unknown field name to be preserved');
}
const serialized = parsed.toJson;
if (serialized['message'] !== 'Only latin characters are allowed') {
  throw new Error('Expected unknown message field to survive toJson');
}
if (serialized['field'] !== 'card_surname') {
  throw new Error('Expected unknown field name to survive toJson');
}
console.log('runtime-ok');
`,
      'utf8'
    );

    const result = spawnSync(process.execPath, ['--loader', 'ts-node/esm/transpile-only', runtimeScript], {
      cwd: tmpDir,
      encoding: 'utf8'
    });

    if (result.status !== 0) {
      throw new Error(`Runtime parser check failed
STDOUT:
${result.stdout}
STDERR:
${result.stderr}`);
    }

    expect(result.stdout).toContain('runtime-ok');
  });

  it('preserves Locpay-style error fields outside the schema when flag is enabled', async () => {
    const spec = {
      components: {
        schemas: {
          ProposalCreateResponse: {
            type: 'object',
            properties: {
              error: {type: 'boolean'},
              data: {type: 'object'}
            }
          }
        }
      },
      paths: {
        '/order/create': {
          post: {
            operationId: 'proposalCreate',
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      payment_type: {type: 'string'}
                    }
                  }
                }
              }
            },
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {$ref: '#/components/schemas/ProposalCreateResponse'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpRoot = path.join(process.cwd(), 'tmp');
    fs.mkdirSync(tmpRoot, {recursive: true});
    const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');
    const runtimeScript = path.join(tmpDir, 'runtime-check.mjs');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile, true);

    fs.writeFileSync(
      runtimeScript,
      `import { ProposalCreateResponseDto } from ${JSON.stringify(pathToFileURL(targetFile).href)};

const payload = {
  error: true,
  message: 'Только латиница',
  field: 'card_surname'
};

const parsed = ProposalCreateResponseDto.fromJson(payload);
if (parsed.error.getOrElseValue(false) !== true) {
  throw new Error('Expected error flag');
}
if (parsed.$unknown('message').getOrElse(() => '') !== 'Только латиница') {
  throw new Error('Expected locpay message to be preserved');
}
if (parsed.$unknown('field').getOrElse(() => '') !== 'card_surname') {
  throw new Error('Expected locpay field to be preserved');
}
console.log('runtime-ok');
`,
      'utf8'
    );

    const result = spawnSync(process.execPath, ['--loader', 'ts-node/esm/transpile-only', runtimeScript], {
      cwd: tmpDir,
      encoding: 'utf8'
    });

    if (result.status !== 0) {
      throw new Error(`Runtime parser check failed
STDOUT:
${result.stdout}
STDERR:
${result.stderr}`);
    }

    expect(result.stdout).toContain('runtime-ok');
  });

  it('keeps nested anyOf object response branches as raw JSON at runtime', async () => {
    const spec = {
      components: {
        schemas: {
          'Users.User': {
            type: 'object',
            required: ['login'],
            properties: {
              id: {type: 'integer'},
              login: {type: 'string'},
              type: {
                type: 'string',
                enum: ['MASTER', 'USER']
              },
              createdAt: {type: 'string'},
              description: {type: 'string'},
              firstName: {type: 'string'},
              lastName: {type: 'string'},
              middleName: {type: 'string'},
              balance: {type: 'number'}
            }
          },
          'Users.User.Child': {
            allOf: [
              {$ref: '#/components/schemas/Users.User'},
              {
                type: 'object',
                required: ['type'],
                properties: {
                  type: {
                    type: 'string',
                    enum: ['USER']
                  },
                  email: {
                    type: 'string',
                    nullable: true
                  },
                  password: {
                    type: 'string',
                    nullable: true
                  }
                }
              }
            ]
          },
          'Users.User.Master': {
            allOf: [
              {$ref: '#/components/schemas/Users.User'},
              {
                type: 'object',
                required: ['type', 'email'],
                properties: {
                  type: {
                    type: 'string',
                    enum: ['MASTER']
                  },
                  email: {
                    type: 'string'
                  }
                }
              }
            ]
          },
          'UserGetResponse.get': {
            type: 'object',
            required: ['response'],
            properties: {
              response: {
                anyOf: [
                  {$ref: '#/components/schemas/Users.User.Master'},
                  {$ref: '#/components/schemas/Users.User.Child'}
                ]
              }
            }
          }
        }
      },
      paths: {
        '/user': {
          get: {
            operationId: 'user.get',
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {$ref: '#/components/schemas/UserGetResponse.get'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpRoot = path.join(process.cwd(), 'tmp');
    fs.mkdirSync(tmpRoot, {recursive: true});
    const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');
    const runtimeScript = path.join(tmpDir, 'runtime-check.mjs');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, true, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('readonly response: UsersUserMaster | UsersUserChild,');
    expect(output).not.toContain('readonly response: UsersUserMasterDto | UsersUserChildDto,');

    fs.writeFileSync(
      runtimeScript,
      `import { UserGetResponseGetDto } from ${JSON.stringify(pathToFileURL(targetFile).href)};

const payload = {
  response: {
    id: 10101,
    login: 'synthetic-user',
    type: 'USER',
    createdAt: '2026-08-10T12:00:00Z',
    description: 'Synthetic user for parser regression test',
    firstName: 'Test',
    lastName: 'User',
    middleName: '',
    balance: 12.5,
    email: null,
    password: null
  }
};

const parsed = UserGetResponseGetDto.fromJson(payload);
if (parsed.response.type !== 'USER') {
  throw new Error('Expected USER branch');
}
if (typeof parsed.response.id?.getOrElseValue === 'function') {
  throw new Error('Expected response.id to stay raw JSON');
}
if (parsed.response.id !== 10101) {
  throw new Error('Expected parsed response.id value');
}
if (parsed.response.firstName !== 'Test') {
  throw new Error('Expected parsed response.firstName value');
}
if (parsed.response.email !== null) {
  throw new Error('Expected parsed response.email to stay null');
}
console.log('runtime-ok');
`,
      'utf8'
    );

    const result = spawnSync(process.execPath, ['--loader', 'ts-node/esm/transpile-only', runtimeScript], {
      cwd: tmpDir,
      encoding: 'utf8'
    });

    if (result.status !== 0) {
      throw new Error(`Runtime parser check failed\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`);
    }

    expect(result.stdout).toContain('runtime-ok');
  });

  it('aliases fetch Response import when schema names include Response', async () => {
    const spec = {
      components: {
        schemas: {
          Response: {
            type: 'object',
            properties: {
              ok: {type: 'boolean'}
            }
          }
        }
      },
      paths: {
        '/response': {
          get: {
            operationId: 'getResponseAlias',
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {$ref: '#/components/schemas/Response'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, false, nodeFetch3Target, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('import fetch, {Request, Response as FetchResponse, BodyInit} from \'node-fetch\';');
    expect(output).toContain('requestExecutor?: (request: Request) => Promise<FetchResponse>;');
    expect(output).toContain('async function readResponseText(response: FetchResponse, signal?: AbortSignal): Promise<string>');
  });

  it('serializes array header params to comma separated strings', async () => {
    const spec = {
      components: {
        schemas: {}
      },
      paths: {
        '/headers': {
          get: {
            operationId: 'getWithHeaderArray',
            parameters: [
              {
                in: 'header',
                name: 'openai-beta',
                required: false,
                schema: {
                  type: 'array',
                  items: {type: 'string'}
                }
              }
            ],
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: {type: 'string'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, false, browserTarget, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('...(openaiBeta != null ? {\'openai-beta\': openaiBeta.join(\',\')} : {}),');
  });

  it('renders browser target with global multipart and ArrayBuffer binary responses', async () => {
    const spec = {
      components: {
        schemas: {}
      },
      paths: {
        '/upload': {
          post: {
            operationId: 'uploadFile',
            requestBody: {
              content: {
                'multipart/form-data': {
                  schema: {
                    type: 'object',
                    properties: {
                      file: {type: 'string', format: 'binary'},
                      label: {type: 'string'}
                    }
                  }
                }
              }
            },
            responses: {
              200: {
                content: {
                  'application/octet-stream': {
                    schema: {type: 'string', format: 'binary'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');
    const target = TargetProfileResolver.resolve(TargetProfileResolver.optionsFromStrings(undefined, undefined, undefined));

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, false, target, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).not.toContain('from \'node-fetch\'');
    expect(output).not.toContain('from \'form-data\'');
    expect(output).not.toContain('node:buffer');
    expect(output).toContain('if (value instanceof File)');
    expect(output).toContain('bodySerialised = body != null ? objectToForm(body) : null;');
    expect(output).toContain('): Promise<ArrayBuffer> {');
    expect(output).toContain('return new ArrayBuffer(0) as T;');
  });

  it('renders node-fetch3 target with form-data multipart and Buffer binary responses', async () => {
    const spec = {
      components: {
        schemas: {}
      },
      paths: {
        '/upload': {
          post: {
            operationId: 'uploadFile',
            requestBody: {
              content: {
                'multipart/form-data': {
                  schema: {
                    type: 'object',
                    properties: {
                      file: {type: 'string', format: 'binary'},
                      label: {type: 'string'}
                    }
                  }
                }
              }
            },
            responses: {
              200: {
                content: {
                  'application/octet-stream': {
                    schema: {type: 'string', format: 'binary'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');
    const target = TargetProfileResolver.resolve(TargetProfileResolver.optionsFromStrings('node-fetch3', undefined, undefined));

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, false, target, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('import fetch, {Request, Response as FetchResponse, BodyInit} from \'node-fetch\';');
    expect(output).toContain('import FormData from \'form-data\';');
    expect(output).toContain('import {Buffer} from \'node:buffer\';');
    expect(output).not.toContain('if (value instanceof File)');
    expect(output).toContain('res.append(name, value);');
    expect(output).toContain('bodySerialised = body != null ? objectToForm(body) as unknown as BodyInit : null;');
    expect(output).toContain('): Promise<Buffer> {');
    expect(output).toContain('return Buffer.alloc(0) as T;');
    expect(output).toContain('return Buffer.from(await readResponseArrayBuffer(postProcessed, timeoutState.signal)) as T;');
  });

  it('renders node18 overrides for form-data multipart and Buffer binary responses', async () => {
    const spec = {
      components: {
        schemas: {}
      },
      paths: {
        '/download': {
          get: {
            operationId: 'downloadFile',
            responses: {
              200: {
                content: {
                  'application/octet-stream': {
                    schema: {type: 'string', format: 'binary'}
                  }
                }
              }
            }
          }
        }
      }
    };

    const types = resolveSchemasTypes(spec);
    const schemasMap = resolveSchemas(spec, types, options);
    const methods = resolvePaths(spec, types, options, schemasMap);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-'));
    const targetFile = path.join(tmpDir, 'client.ts');
    const target = TargetProfileResolver.resolve(TargetProfileResolver.optionsFromStrings('node18', 'form-data', 'buffer'));

    const renderer = new Renderer();
    await renderer.renderToFile(schemasMap.values, methods, false, target, targetFile);

    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).not.toContain('from \'node-fetch\'');
    expect(output).toContain('import FormData from \'form-data\';');
    expect(output).toContain('import {Buffer} from \'node:buffer\';');
    expect(output).toContain('requestExecutor?: (request: Request) => Promise<Response>;');
    expect(output).toContain('): Promise<Buffer> {');
  });
});
