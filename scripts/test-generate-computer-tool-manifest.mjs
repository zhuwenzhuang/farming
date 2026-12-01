import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { generateComputerToolManifest, main } from './generate-computer-tool-manifest.mjs';

const sourceImage = `example.test/desktop@sha256:${'a'.repeat(64)}`;
function fixture() {
  return {
    driverVersion: '0.36.0',
    sourceImage,
    inventory: {
      tools: [{
        name: 'type_text',
        description: 'Type text into the exact window.',
        inputSchema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string' } }, required: ['text'] },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
        capabilities: ['input.keyboard.type'],
        risk: { version: '1', class: 'r1', enforcement: 'metadata_only' },
        outputSchema: { type: 'object', properties: { verified: { type: 'boolean' } } },
        _meta: { 'example.test/contract': '1' },
      }],
    },
  };
}

test('generation preserves the exact schema, safety and output contract deterministically', () => {
  const input = fixture();
  const generated = generateComputerToolManifest(input);
  const tool = generated.manifest.tools[0];
  assert.equal(generated.manifest.toolCount, 1);
  assert.equal(generated.manifest.sourceDriverRelease, 'https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.36.0');
  assert.equal(tool.name, 'computer_type_text');
  assert.equal(tool.upstreamName, 'type_text');
  assert.deepEqual(tool.inputSchema, input.inventory.tools[0].inputSchema);
  assert.deepEqual(tool.annotations, input.inventory.tools[0].annotations);
  assert.deepEqual(tool.outputSchema, input.inventory.tools[0].outputSchema);
  assert.deepEqual(tool._meta['farming.dev/capabilities'], ['input.keyboard.type']);
  assert.deepEqual(tool._meta['farming.dev/risk'], input.inventory.tools[0].risk);
  assert.equal(tool._meta['example.test/contract'], '1');
  assert.match(generated.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(generateComputerToolManifest(input), generated);
});

test('generation rejects ambiguous identity and incomplete inventory', () => {
  for (const change of [
    { driverVersion: 'latest' }, { sourceImage: 'desktop:latest' }, { sourceImage: `-bad@sha256:${'a'.repeat(64)}` },
    { inventory: { tools: [] } }, { inventory: { tools: fixture().inventory.tools, nextCursor: 'next' } },
    { inventory: { tools: fixture().inventory.tools.concat(fixture().inventory.tools) } },
  ]) assert.throws(() => generateComputerToolManifest({ ...fixture(), ...change }));
});

test('generation rejects documentation projections that drop authoritative metadata', () => {
  for (const key of ['inputSchema', 'description', 'annotations', 'capabilities', 'risk']) {
    const input = fixture();
    delete input.inventory.tools[0][key];
    assert.throws(() => generateComputerToolManifest(input));
  }
  const input = fixture();
  delete input.inventory.tools[0].annotations.openWorldHint;
  assert.throws(() => generateComputerToolManifest(input));
});

test('generation rejects prefixed names and non-object schemas without mutating its input', () => {
  const input = fixture();
  const before = structuredClone(input);
  generateComputerToolManifest(input);
  assert.deepEqual(input, before);
  input.inventory.tools[0].name = 'computer_type_text';
  assert.throws(() => generateComputerToolManifest(input));
  input.inventory.tools[0].name = 'type_text';
  input.inventory.tools[0].inputSchema.type = 'string';
  assert.throws(() => generateComputerToolManifest(input));
});

test('CLI validates before writing and preserves the raw receipt', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'farming-computer-manifest-'));
  try {
    const input = path.join(directory, 'raw.json');
    const output = path.join(directory, 'generated.json');
    const raw = JSON.stringify(fixture().inventory);
    await fs.writeFile(input, raw);
    const args = ['--input', input, '--output', output, '--driver-version', '0.36.0', '--source-image', sourceImage];
    const receipt = await main(args);
    assert.equal(receipt.toolCount, 1);
    assert.equal(await fs.readFile(input, 'utf8'), raw);
    assert.equal(await fs.readFile(output, 'utf8'), generateComputerToolManifest(fixture()).bytes);
    await assert.rejects(main(['--input', input, '--output', input, '--driver-version', '0.36.0', '--source-image', sourceImage]));
    await assert.rejects(main(args.concat(['--unexpected', 'value'])));
    await assert.rejects(main(['--input', input, '--input', input, '--driver-version', '0.36.0', '--source-image', sourceImage]));
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
