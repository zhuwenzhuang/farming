import { Decompress } from 'fzstd'
import {
  parseBlend, extractObjects, extractMaterials, extractMeshes,
  readAttributeStorage, readAttributeAsFloats, type BlendFileData,
} from 'jsblender'

const MiB = 1024 * 1024
const maxSource = 128 * MiB
const maxDecoded = 320 * MiB
const maxElements = 4_000_000
class BudgetExceeded extends Error {}

interface Shape {
  positions: Float32Array
  indices: Uint32Array
  normals?: Float32Array
  color: number[]
  matrix: Float32Array
}
export type BlendMessage =
  | { kind: 'geometry'; shapes: Shape[] }
  | { kind: 'thumbnail'; pixels: Uint8ClampedArray; width: number; height: number }
  | { kind: 'error'; reason: 'unsupported' | 'large' | 'failed' }

const send = (message: BlendMessage, buffers: Transferable[] = []) =>
  self.postMessage(message, { transfer: buffers })

// TEST is a bottom-up RGBA preview before the datablocks. Never scan arbitrary
// binary payloads for a marker or trust the image dimensions without its size.
function thumbnail(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const modern = bytes[7] === 49 && bytes[8] === 55
  const stride = modern ? 32 : bytes[7] === 45 ? 24 : 20
  const little = modern || bytes[8] === 118
  for (let i = modern ? 17 : 12; i + stride + 8 <= bytes.length;) {
    const tag = String.fromCharCode(...bytes.subarray(i, i + 4))
    const size = modern ? Number(view.getBigUint64(i + 16, true)) : view.getUint32(i + 4, little)
    i += stride
    if (i + size > bytes.length) return
    if (tag === 'TEST') {
      const width = view.getUint32(i, little)
      const height = view.getUint32(i + 4, little)
      if (!width || !height || width > 512 || height > 512 || size !== 8 + width * height * 4) return
      const pixels = new Uint8ClampedArray(size - 8)
      for (let row = 0; row < height; row++) {
        const start = i + 8 + row * width * 4
        pixels.set(bytes.subarray(start, start + width * 4), (height - 1 - row) * width * 4)
      }
      send({ kind: 'thumbnail', pixels, width, height }, [pixels.buffer])
      return
    }
    if (tag !== 'REND') return
    i += size
  }
}

function decode(input: Uint8Array, prefixOnly: boolean) {
  if (input[0] !== 0x28 || input[1] !== 0xb5 || input[2] !== 0x2f || input[3] !== 0xfd) return input
  let size = 0
  const chunks: Uint8Array[] = []
  const decoder = new Decompress(chunk => {
    size += chunk.length
    if (size > (prefixOnly ? 4 * MiB : maxDecoded)) throw new BudgetExceeded()
    chunks.push(chunk.slice())
  })
  for (let i = 0; i < input.length; i += 65536) {
    decoder.push(input.subarray(i, i + 65536), !prefixOnly && i + 65536 >= input.length)
    if (prefixOnly && size >= MiB) break
  }
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length }
  return result
}

type Geometry = Omit<Shape, 'matrix'>
function readCurves(file: BlendFileData, colors: Map<string, number[]>) {
  const { reader: r } = file
  const curves = new Map<string, Geometry>()
  let total = 0
  for (const block of file.blocks) {
    if (block.code !== 'CV') continue
    const layout = r.layoutOf('Curves')
    const nameField = r.fieldOf(r.layoutOf('ID'), 'name')
    const nameAt = (base: number) => r.readCString(base + nameField.offset, nameField.size).slice(2)
    const base = block.dataOffset
    const g = base + r.fieldOf(layout, 'geometry').offset
    const field = (key: string) => r.fieldOf(r.layoutOf('CurvesGeometry'), key)
    const count = r.readInt32(g + field('curve_size').offset)
    const offsets = r.followPointer(g + field('curve_offsets').offset, base)
    if (count <= 0 || !offsets || (count + 1) * 4 > offsets.size) continue
    const attr = readAttributeStorage(r, g, field('attribute_storage')).find(a => a.name === 'position')
    if (!attr || attr.elementSize !== 12 || count > attr.length) continue
    total += attr.length
    if (total > maxElements) throw new BudgetExceeded()
    const positions = readAttributeAsFloats(r, attr)
    if (!positions) continue
    const ends = r.readInt32Array(offsets.dataOffset, count + 1)
    const indices = new Uint32Array(2 * attr.length)
    let n = 0
    for (let i = 0; i < count; i++) {
      const end = ends[i + 1]!
      if (ends[i]! < 0 || end < ends[i]! || end > attr.length) throw new Error('Invalid curve offsets')
      for (let p = ends[i]! + 1; p < end; p++) { indices[n++] = p - 1; indices[n++] = p }
    }
    const slots = r.followPointer(base + r.fieldOf(layout, 'mat').offset, base)
    const material = slots && r.followPointer(slots.dataOffset, base)
    const color = material && colors.get(nameAt(material.dataOffset))
    if (n) curves.set(nameAt(base), { positions, indices: indices.subarray(0, n), color: color || [.25, .25, .25] })
  }
  return curves
}

function geometry(file: BlendFileData) {
  const { reader: r } = file
  const layout = r.layoutOf('Mesh')
  let total = 0
  for (const block of file.blocks) {
    if (block.code !== 'ME') continue
    for (const key of ['totvert', 'totpoly', 'totloop', 'totedge']) {
      const count = r.readInt32(block.dataOffset + r.fieldOf(layout, key).offset)
      total += count
      if (count < 0 || total > maxElements * 4) throw new BudgetExceeded()
    }
  }
  const colors = new Map<string, number[]>()
  for (const m of extractMaterials(file)) colors.set(m.name, m.shader?.principled?.baseColor || m.diffuse)
  const meshes = new Map<string, Geometry>()
  for (const mesh of extractMeshes(file)) {
    if (!mesh.triangles.length) continue
    meshes.set(mesh.name, {
      positions: mesh.vertices, normals: mesh.vertexNormals, indices: mesh.triangles,
      color: colors.get(mesh.materialSlotNames[0] || '') || [.52, .5, .46],
    })
  }
  const curves = readCurves(file, colors)
  const shapes: Shape[] = []
  const buffers = new Set<Transferable>()
  let indexCount = 0
  for (const obj of extractObjects(file)) {
    if (!obj.dataName) continue
    const shape = (obj.type === 1 ? meshes : obj.type === 27 ? curves : null)?.get(obj.dataName)
    if (!shape) continue
    indexCount += shape.indices.length
    if (shapes.length >= 5000 || indexCount > maxElements * 3) throw new BudgetExceeded()
    shapes.push({ ...shape, matrix: obj.worldMatrix })
    for (const array of [shape.positions, shape.indices, shape.normals]) {
      if (array && array.buffer instanceof ArrayBuffer) buffers.add(array.buffer)
    }
  }
  if (!shapes.length) throw new Error('No supported geometry')
  send({ kind: 'geometry', shapes }, [...buffers])
}

self.onmessage = async ({ data }: MessageEvent<{ src: string; size: number }>) => {
  const large = data.size > maxSource
  const length = large ? MiB : data.size
  try {
    const response = await fetch(data.src, { headers: { Range: 'bytes=0-' + (length - 1) } })
    if (response.status !== 206 || Number(response.headers.get('Content-Length')) !== length) throw new Error()
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength !== length) throw new Error()
    try {
      const bytes = decode(new Uint8Array(buffer), large)
      const header = new TextDecoder().decode(bytes.subarray(0, 17))
      if (!header.startsWith('BLENDER')) throw new Error()
      thumbnail(bytes)
      if (large) throw new BudgetExceeded()
      if (!header.startsWith('BLENDER17-01v05')) throw new Error()
      geometry(parseBlend(bytes))
    } catch (error) {
      send({ kind: 'error', reason: large || error instanceof BudgetExceeded ? 'large' : 'unsupported' })
    }
  } catch { send({ kind: 'error', reason: 'failed' }) }
}
