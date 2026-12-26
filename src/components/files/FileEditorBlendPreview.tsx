import { useEffect, useRef, useState } from 'react'
import {
  Box3, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, Group, HemisphereLight,
  LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { BlendMessage } from '@/workers/blend-preview.worker'
import type { CodeCopy } from '../code/copy'

type Model = Extract<BlendMessage, { kind: 'geometry' }>
type State = 'loading' | 'ready' | 'failed' | 'unsupported' | 'large' | 'webgl'

function createViewer(canvas: HTMLCanvasElement, model: Model, lost: () => void) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
  const scene = new Scene()
  const camera = new PerspectiveCamera()
  const controls = new OrbitControls(camera, canvas)
  const group = new Group()
  const surfaces: MeshStandardMaterial[] = []
  const curves: LineSegments[] = []
  const geometries = new Map<Uint32Array, BufferGeometry>()
  const draw = () => renderer.render(scene, camera)
  const observer = new ResizeObserver(resize)
  function dispose() {
    observer.disconnect()
    canvas.removeEventListener('webglcontextlost', lost)
    controls.dispose()
    geometries.forEach(g => g.dispose())
    surfaces.forEach(m => m.dispose())
    curves.forEach(line => { if (!Array.isArray(line.material)) line.material.dispose() })
    renderer.dispose()
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    renderer.setPixelRatio(Math.min(2, devicePixelRatio, 4096 / Math.max(w, h)))
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.fov = 2 * Math.atan(.32 * Math.max(1, 1.4 / camera.aspect)) * 180 / Math.PI
    camera.updateProjectionMatrix()
    draw()
  }
  try {
    canvas.addEventListener('webglcontextlost', lost)
    group.rotation.x = -Math.PI / 2
    const sun = new DirectionalLight(0xffffff, 2.6)
    sun.position.set(2, 4, 3)
    scene.add(group, sun, new HemisphereLight(0xffffff, 0xebe6de, 1.6))
    for (const shape of model.shapes) {
      let geometry = geometries.get(shape.indices)
      if (!geometry) {
        geometry = new BufferGeometry()
        geometries.set(shape.indices, geometry)
        geometry.setAttribute('position', new BufferAttribute(shape.positions, 3))
        geometry.setIndex(new BufferAttribute(shape.indices, 1))
        if (shape.normals) geometry.setAttribute('normal', new BufferAttribute(shape.normals, 3))
      }
      const color = new Color().fromArray(shape.color)
      const matrix = new Matrix4().fromArray(shape.matrix)
      if (shape.normals) {
        const material = new MeshStandardMaterial({ color, side: DoubleSide })
        surfaces.push(material)
        const mesh = new Mesh(geometry, material)
        mesh.applyMatrix4(matrix)
        group.add(mesh)
      } else {
        const line = new LineSegments(geometry, new LineBasicMaterial({ color, transparent: true, opacity: .72 }))
        curves.push(line)
        line.applyMatrix4(matrix)
        group.add(line)
      }
    }
    // A large enclosing volume (e.g. fog) would completely obscure the subject
    // with a solid preview material. Keep it available via the scene toggle.
    group.updateMatrixWorld()
    const boxes = group.children.map(child => new Box3().setFromObject(child))
    const largest = boxes.reduce((a, b) => a.getSize(new Vector3()).lengthSq() > b.getSize(new Vector3()).lengthSq() ? a : b)
    const rest = new Box3()
    for (const box of boxes) if (box !== largest) rest.union(box)
    const enclosure = !rest.isEmpty() && largest.containsBox(rest)
      && largest.getSize(new Vector3()).length() > 3 * rest.getSize(new Vector3()).length()
      ? group.children[boxes.indexOf(largest)] : null
    function fit(full: boolean) {
      if (enclosure) enclosure.visible = full
      const box = enclosure && !full ? rest : new Box3().setFromObject(group)
      const size = box.getSize(new Vector3()).length()
      if (!Number.isFinite(size) || !size) throw new Error('Invalid bounds')
      box.getCenter(controls.target)
      camera.position.copy(controls.target).addScaledVector(new Vector3(1, .65, 1).normalize(), size * 1.12)
      camera.near = size / 1000
      camera.far = size * 30
      controls.minDistance = size / 100
      controls.maxDistance = size * 10
      controls.update()
      resize()
    }
    fit(false)
    controls.addEventListener('change', draw)
    observer.observe(canvas)
    return {
      dispose, fit, hasEnclosure: !!enclosure, hasMeshes: !!surfaces.length, hasCurves: !!curves.length,
      wire(value: boolean) { surfaces.forEach(material => { material.wireframe = value }); draw() },
      hair(value: boolean) { curves.forEach(line => { line.visible = value }); draw() },
    }
  } catch (error) { dispose(); throw error }
}

export default function FileEditorBlendPreview({ src, label, size, copy }: {
  src: string; label: string; size: number; copy: CodeCopy
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const poster = useRef<HTMLCanvasElement>(null)
  const viewer = useRef<ReturnType<typeof createViewer> | null>(null)
  const [state, setState] = useState<State>('loading')
  const [attempt, retry] = useState(0)
  const [wire, setWire] = useState(false)
  const [hair, setHair] = useState(true)
  const [full, setFull] = useState(false)
  const words = copy.blend
  useEffect(() => {
    setState('loading')
    setWire(false)
    setHair(true)
    setFull(false)
    let worker: Worker
    try {
      worker = new Worker(new URL('../../workers/blend-preview.worker.ts', import.meta.url), { type: 'module' })
    } catch { setState('failed'); return }
    const timer = setTimeout(() => finish('failed'), 30000)
    function finish(value: State) {
      clearTimeout(timer)
      worker.terminate()
      setState(value)
    }
    worker.onerror = () => finish('failed')
    worker.onmessage = ({ data }: MessageEvent<BlendMessage>) => {
      if (data.kind === 'thumbnail') {
        const image = poster.current!
        image.width = data.width
        image.height = data.height
        image.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(data.pixels), data.width, data.height), 0, 0)
      } else if (data.kind === 'error') finish(data.reason)
      else {
        try {
          viewer.current = createViewer(canvas.current!, data, () => setState('webgl'))
          finish('ready')
        } catch { finish('webgl') }
      }
    }
    worker.postMessage({ src, size })
    return () => {
      worker.onmessage = null
      worker.onerror = null
      clearTimeout(timer)
      worker.terminate()
      viewer.current?.dispose()
      viewer.current = null
    }
  }, [src, size, attempt])
  const active = state === 'ready' && viewer.current
  return <>
    <canvas key={attempt} ref={canvas} aria-label={label} className="code-blend-canvas" data-testid="code-blend-preview" />
    <div className="code-blend-notice" hidden={!!active}>
      <canvas ref={poster} width={0} height={0} aria-hidden="true" />
      {!active && state !== 'ready' && <span role={state === 'loading' ? 'status' : 'alert'}>{words[state]}</span>}
      {(state === 'failed' || state === 'webgl') && <button className="code-feedback-action" onClick={() => retry(n => n + 1)}>{copy.retry}</button>}
    </div>
    {active && <div className="code-blend-controls" role="group" aria-label={words.preview}>
      {active.hasCurves && active.hasMeshes && <button aria-pressed={hair} onClick={() => { active.hair(!hair); setHair(!hair) }}>{words.curves}</button>}
      {active.hasMeshes && <button aria-pressed={wire} onClick={() => { active.wire(!wire); setWire(!wire) }}>{words.wire}</button>}
      {active.hasEnclosure && <button aria-pressed={full} onClick={() => { active.fit(!full); setFull(!full) }}>{words.full}</button>}
      <button onClick={() => active.fit(full)}>{words.reset}</button>
    </div>}
    {active && <span className="code-blend-caption">{words.preview}</span>}
  </>
}
