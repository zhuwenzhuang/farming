import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const IMAGE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/:\-]*@sha256:[a-f0-9]{64}$/;
const TOOL_PATTERN = /^[a-z][a-z0-9_]*$/;
const ANNOTATIONS = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'];

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function generateComputerToolManifest({ driverVersion, sourceImage, inventory }) {
  if (!VERSION_PATTERN.test(driverVersion || '')) throw new Error('An exact Driver version is required');
  if (!IMAGE_PATTERN.test(sourceImage || '')) throw new Error('An immutable source image digest is required');
  if (!object(inventory) || !Array.isArray(inventory.tools) || inventory.tools.length === 0) {
    throw new Error('A complete raw tools/list result is required');
  }
  if (inventory.nextCursor) throw new Error('A paginated inventory is incomplete');
  const names = new Set();
  const tools = inventory.tools.map(tool => {
    if (!object(tool) || !TOOL_PATTERN.test(tool.name || '') || tool.name.startsWith('computer_')) {
      throw new Error('Each inventory tool must have one unprefixed upstream name');
    }
    if (names.has(tool.name)) throw new Error(`Duplicate upstream tool: ${tool.name}`);
    names.add(tool.name);
    if (typeof tool.description !== 'string' || !object(tool.inputSchema) || tool.inputSchema.type !== 'object') {
      throw new Error(`Incomplete tool contract: ${tool.name}`);
    }
    if (!object(tool.annotations) || ANNOTATIONS.some(key => typeof tool.annotations[key] !== 'boolean')) {
      throw new Error(`Incomplete safety annotations: ${tool.name}`);
    }
    if (!Array.isArray(tool.capabilities) || tool.capabilities.some(value => typeof value !== 'string') || !object(tool.risk)) {
      throw new Error(`Raw capability and risk metadata are required: ${tool.name}`);
    }
    if (tool._meta !== undefined && !object(tool._meta)) throw new Error(`Invalid metadata: ${tool.name}`);
    const { name, description, inputSchema, annotations, capabilities, risk, _meta: upstreamMeta, ...additional } = tool;
    return {
      name: `computer_${name}`,
      upstreamName: name,
      description,
      inputSchema,
      annotations,
      ...additional,
      _meta: {
        ...upstreamMeta,
        'farming.dev/upstream': 'cua-driver',
        'farming.dev/capabilities': capabilities,
        'farming.dev/risk': risk,
      },
    };
  });
  const sourceDriverRelease = `https://github.com/trycua/cua/releases/tag/cua-driver-rs-v${driverVersion}`;
  const manifest = { version: 1, driverVersion, sourceImage, sourceDriverRelease, toolCount: tools.length, tools };
  const bytes = JSON.stringify(manifest, null, 2) + '\n';
  return { manifest, bytes, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
}

export async function main(arguments_) {
  const expected = ['--input', '--output', '--driver-version', '--source-image'];
  const options = {};
  if (arguments_.length !== expected.length * 2) throw new Error('Usage: generate-computer-tool-manifest.mjs --input RAW_JSON --output FILE --driver-version VERSION --source-image IMAGE@sha256:DIGEST');
  for (let index = 0; index < arguments_.length; index += 2) {
    const key = arguments_[index];
    if (!expected.includes(key) || options[key] !== undefined || !arguments_[index + 1] || arguments_[index + 1].startsWith('--')) {
      throw new Error('Each required generation option must be supplied exactly once');
    }
    options[key] = arguments_[index + 1];
  }
  const input = path.resolve(options['--input']);
  const output = path.resolve(options['--output']);
  if (input === output) throw new Error('Raw inventory and generated manifest must have separate paths');
  const inventory = JSON.parse(await fs.readFile(input, 'utf8'));
  const generated = generateComputerToolManifest({ driverVersion: options['--driver-version'], sourceImage: options['--source-image'], inventory });
  await fs.writeFile(output, generated.bytes);
  return { driverVersion: generated.manifest.driverVersion, sourceImage: generated.manifest.sourceImage, toolCount: generated.manifest.toolCount, schemaSha256: generated.sha256 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(receipt => console.log(JSON.stringify(receipt))).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
