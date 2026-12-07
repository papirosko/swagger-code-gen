import {describe, expect, it} from '@jest/globals';
import {spawnSync} from 'child_process';
import fs from 'fs';
import path from 'path';
import {HashSet} from 'scats';
import {pathToFileURL} from 'url';
import {resolvePaths, resolveSchemas, resolveSchemasTypes} from '../src/components-parse.js';
import {Renderer} from '../src/renderer.js';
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

function makeSpec(includeDataSchema: boolean) {
  const data = includeDataSchema
    ? {
      type: 'string',
      contentMediaType: 'application/json',
      contentSchema: {$ref: '#/components/schemas/UserEvent'}
    }
    : {type: 'string'};

  return {
    components: {
      schemas: {
        UserEvent: {
          type: 'object',
          required: ['value'],
          properties: {
            value: {type: 'integer'}
          }
        },
        UserEventType: {
          type: 'string',
          enum: ['updated']
        }
      }
    },
    paths: {
      '/events': {
        get: {
          operationId: 'getEvents',
          responses: {
            200: {
              content: {
                'text/event-stream': includeDataSchema
                  ? {
                    itemSchema: {
                      type: 'object',
                      required: ['event', 'data'],
                      properties: {
                        event: {$ref: '#/components/schemas/UserEventType'},
                        data
                      }
                    }
                  }
                  : {}
              }
            }
          }
        }
      }
    }
  };
}

async function renderSseClient(includeDataSchema: boolean): Promise<{tmpDir: string; targetFile: string}> {
  const spec = makeSpec(includeDataSchema);
  const schemaTypes = resolveSchemasTypes(spec);
  const schemas = resolveSchemas(spec, schemaTypes, options);
  const methods = resolvePaths(spec, schemaTypes, options, schemas);
  const tmpRoot = path.join(process.cwd(), 'tmp');
  fs.mkdirSync(tmpRoot, {recursive: true});
  const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'sse-parser-'));
  const targetFile = path.join(tmpDir, 'client.ts');

  await new Renderer().renderToFile(schemas.values, methods, false, TargetProfileResolver.browser(), targetFile);
  return {tmpDir, targetFile};
}

function runRuntimeCheck(tmpDir: string, targetFile: string, assertions: string): string {
  const runtimeScript = path.join(tmpDir, 'runtime-check.mjs');
  fs.writeFileSync(runtimeScript, `
import {getEvents} from ${JSON.stringify(pathToFileURL(targetFile).href)};

${assertions}
console.log('sse-runtime-ok');
`, 'utf8');

  const result = spawnSync(process.execPath, ['--loader', 'ts-node/esm/transpile-only', runtimeScript], {
    cwd: tmpDir,
    encoding: 'utf8'
  });
  if (result.status !== 0) {
    throw new Error(`SSE runtime check failed\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`);
  }
  return result.stdout;
}

describe('SSE parser', () => {
  it('parses JSON data when the event frame is split between chunks', async () => {
    const {tmpDir, targetFile} = await renderSseClient(true);
    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('AsyncIterable<{ event: UserEventType; data: UserEvent;');
    expect(output).toContain('async function* parseSseEvents');

    const stdout = runRuntimeCheck(tmpDir, targetFile, `
const encoder = new TextEncoder();
const chunks = [
  'event: upd',
  'ated\\ndata: {"value":',
  '7}\\r',
  '\\n\\r',
  '\\n'
].map(chunk => encoder.encode(chunk));
const body = new ReadableStream({
  start(controller) {
    chunks.forEach(chunk => controller.enqueue(chunk));
    controller.close();
  }
});
const response = new Response(body, {headers: {'content-type': 'text/event-stream'}});
const events = [];
for await (const event of getEvents({apiPrefix: 'http://localhost', requestExecutor: async () => response})) {
  events.push(event);
}
if (JSON.stringify(events) !== JSON.stringify([{event: 'updated', data: {value: 7}}])) {
  throw new Error('Expected the split SSE frame to produce one typed JSON event: ' + JSON.stringify(events));
}
`);

    expect(stdout).toContain('sse-runtime-ok');
  });

  it('decodes JSON in data according to contentSchema', async () => {
    const {tmpDir, targetFile} = await renderSseClient(true);
    const stdout = runRuntimeCheck(tmpDir, targetFile, `
const response = new Response('event: updated\\ndata: {"value":12}\\n\\n', {
  headers: {'content-type': 'text/event-stream'}
});
const iterator = getEvents({apiPrefix: 'http://localhost', requestExecutor: async () => response});
const result = await iterator[Symbol.asyncIterator]().next();
if (result.done || result.value.data.value !== 12 || result.value.event !== 'updated') {
  throw new Error('Expected JSON data and the declared event type');
}
`);

    expect(stdout).toContain('sse-runtime-ok');
  });

  it('uses string data when the event stream has no item schema', async () => {
    const {tmpDir, targetFile} = await renderSseClient(false);
    const output = fs.readFileSync(targetFile, 'utf8');
    expect(output).toContain('AsyncIterable<{ event: string; data: string;');

    const stdout = runRuntimeCheck(tmpDir, targetFile, `
const response = new Response('data: plain text\\n\\n', {
  headers: {'content-type': 'text/event-stream'}
});
const iterator = getEvents({apiPrefix: 'http://localhost', requestExecutor: async () => response});
const result = await iterator[Symbol.asyncIterator]().next();
if (result.done || result.value.event !== 'message' || result.value.data !== 'plain text') {
  throw new Error('Expected fallback SSE data to remain a string');
}
`);

    expect(stdout).toContain('sse-runtime-ok');
  });
});
