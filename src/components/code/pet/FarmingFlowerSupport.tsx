import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import beeApproach from '@/assets/farming-daisy/bee-approach.webp'
import beeBody from '@/assets/farming-daisy/bee-body.webp'
import beeDip from '@/assets/farming-daisy/bee-dip.webp'
import beeDown from '@/assets/farming-daisy/bee-down.webp'
import beeFront from '@/assets/farming-daisy/bee-front.webp'
import beeQuarter from '@/assets/farming-daisy/bee-quarter.webp'
import beeTurn from '@/assets/farming-daisy/bee-turn.webp'
import beeWingBack from '@/assets/farming-daisy/bee-wing-back.webp'
import beeWingFront from '@/assets/farming-daisy/bee-wing-front.webp'
import beeGarden from '@/assets/farming-daisy/bee-garden.webp'
import daisyCenter from '@/assets/farming-daisy/daisy-center.webp'
import daisyStem from '@/assets/farming-daisy/daisy-stem.webp'
import petal00 from '@/assets/farming-daisy/petal-00.webp'
import petal01 from '@/assets/farming-daisy/petal-01.webp'
import petal02 from '@/assets/farming-daisy/petal-02.webp'
import petal03 from '@/assets/farming-daisy/petal-03.webp'
import petal04 from '@/assets/farming-daisy/petal-04.webp'
import petal05 from '@/assets/farming-daisy/petal-05.webp'
import petal06 from '@/assets/farming-daisy/petal-06.webp'
import petal07 from '@/assets/farming-daisy/petal-07.webp'
import petal08 from '@/assets/farming-daisy/petal-08.webp'
import petal09 from '@/assets/farming-daisy/petal-09.webp'

/**
 * The About daisy and its bee, drawn in the Farming brand illustration style:
 * flat watercolor washes, dashed ink outlines, and a small smiling bee.
 *
 * Flight modes (exposed as `data-flight` on the bee):
 * - `rest`: hovering at its perch above the daisy, as in the brand artwork;
 * - `follow`: trailing the mouse inside the dialog, and settling just above the
 *   blossom while the pointer is over it, to show that the daisy is clickable;
 * - `collect`: dipping into the heart of the flower before taking off;
 * - `orbit`: circling the bloomed daisy, leaving a fading dashed ink trail.
 * Once the user visits the daisy, orbit replaces rest until the dialog closes.
 * Moving the pointer can lead the bee away from the loop at any time.
 */

export type FlowerState = 'checking' | 'pending' | 'busy' | 'starred' | 'accepted'

export interface FarmingFlowerSupportProps {
  ariaLabel: string
  state: FlowerState
  /** Link mode: opens this URL in a new tab. Otherwise a button. */
  href?: string
  /** Omit for a local replay. */
  onActivate?: () => void
  /** The bee follows the mouse within this element. */
  followWithin?: RefObject<HTMLElement | null>
  testId?: string
  hitTestId?: string
}

type Flight = 'rest' | 'follow' | 'collect' | 'orbit'

const STAGE = { width: 132, height: 122 }
/** Blossom-head centre within the stage. */
const FX = 66
const FY = 44
const DAISY = { x: FX, y: FY }
// Keep the original composition of the garden beside the farmer's shoulder.
// Only the two flowering tips flex independently, each at a fork in its stem.
const GARDEN = { left: 8, top: -6, width: 113, height: 130 }
const BUTTERCUPS = [
  { side: 'left', x: GARDEN.left + GARDEN.width * 0.16, y: GARDEN.top + GARDEN.height * 0.41, bend: -10 },
  { side: 'right', x: GARDEN.left + GARDEN.width * 0.87, y: GARDEN.top + GARDEN.height * 0.59, bend: 9 },
]
/**
 * The daisy is rigged from the brand hero painting: ten petals and a heart that
 * share one canvas and pivot on the heart, plus the stem with its leaf.
 */
const PLANT_CANVAS = { width: 280, height: 276 }
const PLANT_PIVOT = { x: 127, y: 135 }
const PLANT_STEM = { x: 0, y: 176, width: 190, height: 220 }
/** Stem base, around which the whole plant sways in the breeze. */
const PLANT_ROOT = { x: 24, y: 392 }
const FLOWER_SIZE = 62
const PLANT_SCALE = FLOWER_SIZE / PLANT_CANVAS.width
const PETALS = [
  { src: petal00, angle: 37 },
  { src: petal01, angle: 69 },
  { src: petal02, angle: 103 },
  { src: petal03, angle: 134.5 },
  { src: petal04, angle: 166 },
  { src: petal05, angle: 206 },
  { src: petal06, angle: 249.5 },
  { src: petal07, angle: 288.5 },
  { src: petal08, angle: 321 },
  { src: petal09, angle: 358.5 },
]
/** Radial reach of the petals: a little gathered until the daisy has bloomed. */
const PETAL_GATHERED = 0.86
const PETAL_SQUEEZED = 0.78
const BEE_SIZE = 39
// Two separate sequences meet at the original profile. A change of
// heading only uses the level poses. Pitch belongs to a flower visit.
const BEE_POSES = [
  { name: 'front', src: beeFront },
  { name: 'quarter', src: beeQuarter },
  { name: 'turn', src: beeTurn },
  { name: 'side', src: beeBody },
  { name: 'approach', src: beeApproach },
  { name: 'dip', src: beeDip },
  { name: 'down', src: beeDown },
]
const SIDE = 3
const APPROACH = 4
const DIP = 5
const DOWN = 6
const NECTAR_ANGLES = [25, -3, -36, -90]
/** Flight loop around the blossom: a little above it, as bees hover over flowers. */
const LOOP = { x: FX, y: 46, rx: 52, ry: 36 }
const LOOP_TILT = -0.2
const LOOP_SAMPLES = 480
const PERCH_THETA = -0.55
const LOOP_SECONDS = 5.6
const POINTER_IDLE_SECONDS = 1.6

const DASH_GAP = 5.6
const DASH_LENGTH = 2.7
const TRAIL_CLEARANCE = 17
const DASH_POOL = 40
const SAMPLE_SPACING = 0.7
const TRAIL_LENGTH: Record<Flight, number> = { rest: 62, follow: 84, collect: 48, orbit: 138 }

const POLLEN_POOL = 28
const POLLEN_COLORS = ['#f3c64d', '#e8b23a', '#f7d77a', '#e9a92c']

// Speeds are in CSS pixels per second. Return trips never need to catch
// up to a moving point on the far side of the orbit.
const MAX_SPEED = 148
const TURN_SECONDS = 0.22
const FOLLOW_REVERSAL_SECONDS = 0.4
const FOLLOW_REVERSAL_SPEED = 40
const FOLLOW_JITTER = 24
const TWO_PI = Math.PI * 2
const CRUISE_SPEED: Record<Flight, number> = {
  rest: 112, follow: MAX_SPEED, collect: MAX_SPEED, orbit: 112,
}

interface Point {
  x: number
  y: number
}

interface TrailSample extends Point {
  /** Odometer: total distance the bee had flown when it passed here. */
  od: number
}

interface Pollen {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  age: number
  life: number
  phase: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/** Flex about the root and settle after the bee lifts off. */
function stemSpring() {
  let angle = 0
  let velocity = 0
  return (target: number, dt: number) => {
    velocity += (150 * (target - angle) - 10 * velocity) * dt
    angle += velocity * dt
    return `rotate(${angle.toFixed(2)}deg)`
  }
}

/** A loose, slightly lopsided hand-drawn loop, never a compass circle. */
function loopPoint(theta: number): Point {
  const wobble = 1 + 0.05 * Math.sin(2 * theta + 0.6) + 0.025 * Math.sin(3 * theta - 0.9)
  const ox = Math.cos(theta) * LOOP.rx * wobble
  const oy = Math.sin(theta) * LOOP.ry * wobble
  const cos = Math.cos(LOOP_TILT)
  const sin = Math.sin(LOOP_TILT)
  return { x: LOOP.x + ox * cos - oy * sin, y: LOOP.y + ox * sin + oy * cos }
}

interface FlightPath {
  total: number
  perch: number
  at: (s: number) => Point
  nearest: (p: Point) => number
}

function buildFlightPath(): FlightPath {
  const points: Point[] = []
  const lengths = new Float64Array(LOOP_SAMPLES + 1)
  for (let i = 0; i <= LOOP_SAMPLES; i += 1) {
    points.push(loopPoint((i / LOOP_SAMPLES) * TWO_PI))
    if (i > 0) {
      const a = points[i - 1]!
      const b = points[i]!
      lengths[i] = lengths[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y)
    }
  }
  const total = lengths[LOOP_SAMPLES]!
  const at = (s: number): Point => {
    const wrapped = ((s % total) + total) % total
    let lo = 0
    let hi = LOOP_SAMPLES
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (lengths[mid]! <= wrapped) lo = mid
      else hi = mid
    }
    const span = lengths[hi]! - lengths[lo]! || 1
    const t = (wrapped - lengths[lo]!) / span
    const a = points[lo]!
    const b = points[hi]!
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
  }
  const nearest = (p: Point): number => {
    let best = 0
    let bestDistance = Infinity
    for (let i = 0; i < LOOP_SAMPLES; i += 4) {
      const q = points[i]!
      const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2
      if (d < bestDistance) {
        bestDistance = d
        best = lengths[i]!
      }
    }
    return best
  }
  const perchIndex = ((PERCH_THETA + TWO_PI) / TWO_PI) * LOOP_SAMPLES
  const perchLo = Math.floor(perchIndex)
  const perch = lengths[perchLo]! + (lengths[perchLo + 1]! - lengths[perchLo]!) * (perchIndex - perchLo)
  return { total, perch, at, nearest }
}

function sampleAt(samples: TrailSample[], od: number): Point | null {
  if (samples.length === 0) return null
  const first = samples[0]!
  const last = samples[samples.length - 1]!
  if (od <= first.od) return first
  if (od >= last.od) return last
  let lo = 0
  let hi = samples.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (samples[mid]!.od <= od) lo = mid
    else hi = mid
  }
  const a = samples[lo]!
  const b = samples[hi]!
  const t = (od - a.od) / (b.od - a.od || 1)
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

/**
 * Draws the trail from where the bee has actually flown. Dashes are anchored to
 * the odometer, so they stay put on the paper like ink and fade with age.
 */
function renderTrail(
  samples: TrailSample[],
  odNow: number,
  trailLength: number,
  strength: number,
  dashes: Array<SVGLineElement | null>,
) {
  const newestK = Math.floor((odNow - TRAIL_CLEARANCE - DASH_LENGTH) / DASH_GAP)
  const oldestK = Math.ceil((odNow - trailLength) / DASH_GAP)
  let used = 0
  for (let k = newestK; k >= oldestK && used < dashes.length; k -= 1) {
    const dash = dashes[used]
    used += 1
    if (!dash) continue
    const start = k * DASH_GAP
    const a = sampleAt(samples, start)
    const b = sampleAt(samples, start + DASH_LENGTH)
    if (!a || !b) {
      dash.setAttribute('opacity', '0')
      continue
    }
    const age = clamp((odNow - start) / trailLength, 0, 1)
    dash.setAttribute('x1', a.x.toFixed(2))
    dash.setAttribute('y1', a.y.toFixed(2))
    dash.setAttribute('x2', b.x.toFixed(2))
    dash.setAttribute('y2', b.y.toFixed(2))
    dash.setAttribute('opacity', (strength * Math.pow(1 - age, 1.2)).toFixed(3))
  }
  for (let i = used; i < dashes.length; i += 1) dashes[i]?.setAttribute('opacity', '0')
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function petalTransform(angle: number, wobble: number, reach: number): string {
  // Stretch each petal along its own axis around the heart, so it can gather,
  // unfurl and overshoot like a painted petal rather than the whole head scaling.
  return `rotate(${(angle + wobble).toFixed(2)}deg) scale(${reach.toFixed(3)}, ${(0.94 + 0.06 * reach).toFixed(3)}) rotate(${(-angle).toFixed(2)}deg)`
}

function paintBee(bee: HTMLElement, bodies: HTMLElement[], pose: number, beat: number, side: number) {
  const frame = Math.round(pose)
  bodies.forEach((body, i) => {
    const opacity = i === frame ? '1' : '0'
    if (body.style.opacity !== opacity) body.style.opacity = opacity
  })

  // Hold the front drawing steady across the mirror change. The abdomen
  // passes behind the head while both feet and feelers keep their height.
  if (frame === 0) bodies[frame]!.style.transform = `scaleX(${-side})`
  if (frame >= SIDE) {
    const bend = Math.max(0, pose - SIDE)
    const first = Math.floor(bend)
    const start = NECTAR_ANGLES[first]!
    const end = NECTAR_ANGLES[Math.ceil(bend)]!
    const rotation = start + (end - start) * (bend - first) - NECTAR_ANGLES[frame - SIDE]!
    bodies[frame]!.style.transform = `rotate(${rotation.toFixed(2)}deg)`
  }

  // Wing roots spread around the head. Keep the beat continuous even
  // when the far wing and the near wing trade places.
  const spread = pose < SIDE ? Math.min(1, (SIDE - pose) / (SIDE - 0.5)) : (pose - SIDE) / (DOWN - SIDE)
  const fan = pose < SIDE ? spread : spread ** 2
  const back = 15 - 88 * fan + (23 - 2 * spread) * Math.sin(beat + Math.PI * fan)
  const front = 7 + 9 * spread + (28 - 7 * spread) * Math.sin(beat - 0.55 * (1 - spread))
  const backRoot = -23 * fan + 6 * Math.sin(Math.PI * spread)
  bee.style.setProperty('--wing-back', `translateX(${backRoot.toFixed(1)}%) rotate(${back.toFixed(1)}deg)`)
  bee.style.setProperty('--wing-front', `translateX(${(-3 * spread).toFixed(1)}%) rotate(${front.toFixed(1)}deg)`)
}

function FlowerStage({
  burstToken,
  open,
  followWithin,
  hitRef,
}: {
  burstToken: number
  open: boolean
  followWithin?: RefObject<HTMLElement | null>
  hitRef: RefObject<HTMLElement | null>
}) {
  const openRef = useRef(open)
  const petalRefs = useRef<Array<HTMLImageElement | null>>([])
  const heartRef = useRef<HTMLImageElement | null>(null)
  useEffect(() => {
    openRef.current = open
    if (prefersReducedMotion()) {
      petalRefs.current.forEach((el, index) => {
        if (el) el.style.transform = petalTransform(PETALS[index]!.angle, 0, open ? 1 : PETAL_GATHERED)
      })
    }
  }, [open])
  const path = useMemo(() => buildFlightPath(), [])
  const stageRef = useRef<HTMLSpanElement | null>(null)
  const beeRef = useRef<HTMLSpanElement | null>(null)
  const beeFacingRef = useRef<HTMLSpanElement | null>(null)
  const flowerSwayRef = useRef<HTMLSpanElement | null>(null)
  const buttercupRefs = useRef<Array<HTMLImageElement | null>>([])
  const dashRefs = useRef<Array<SVGLineElement | null>>([])
  const pollenRefs = useRef<Array<SVGCircleElement | null>>([])
  const burstRef = useRef({ token: burstToken, handled: burstToken })
  burstRef.current.token = burstToken

  useEffect(() => {
    const stage = stageRef.current
    const bee = beeRef.current
    const facingEl = beeFacingRef.current
    const flowerSway = flowerSwayRef.current
    if (!stage || !bee || !facingEl || !flowerSway) return undefined
    const bodies = Array.from(facingEl.querySelectorAll<HTMLElement>('.code-flower-bee-body'))
    const dashes = dashRefs.current
    const pollenEls = pollenRefs.current
    const petalEls = petalRefs.current
    const heartEl = heartRef.current
    const restingReach = openRef.current ? 1 : PETAL_GATHERED
    const daisySway = stemSpring()
    const companions = BUTTERCUPS.map((flower, index) => ({
      flower, stem: buttercupRefs.current[index], sway: stemSpring(),
    }))
    petalEls.forEach((el, index) => {
      if (el) el.style.transform = petalTransform(PETALS[index]!.angle, 0, restingReach)
    })
    if (heartEl) heartEl.style.transform = ''

    // Resting composition from the brand artwork: the bee hovers upper-right,
    // facing the blossom, with its dashed path curling down behind it.
    const restLength = TRAIL_LENGTH.rest
    const samples: TrailSample[] = []
    for (let d = restLength + 4; d >= 0; d -= SAMPLE_SPACING) {
      const p = path.at(path.perch + d)
      samples.push({ x: p.x, y: p.y, od: restLength + 4 - d })
    }
    let od = restLength + 4
    const perchPoint = path.at(path.perch)
    // Where the bee touches the heart: just above it, so its body sits on the disc.
    const heartPoint = { x: FX, y: FY - 13 }
    let flight: Flight = 'rest'
    bee.dataset.flight = flight
    bee.style.transform = `translate3d(${perchPoint.x.toFixed(2)}px, ${perchPoint.y.toFixed(2)}px, 0)`
    facingEl.style.transform = 'scale(-1, 1)'
    paintBee(bee, bodies, SIDE, 0, -1)
    renderTrail(samples, od, restLength, 0.6, dashes)
    flowerSway.style.transform = ''

    if (prefersReducedMotion()) {
      burstRef.current.handled = burstRef.current.token
      return undefined
    }

    // Each petal is a small damped spring: bouncy enough to unfurl with a little
    // overshoot, and it keeps a faint breeze flutter of its own.
    const petals = PETALS.map(() => ({ reach: restingReach, reachVelocity: 0, wobble: 0, wobbleVelocity: 0, kickAt: -1 }))
    let heartScale = 1
    let heartVelocity = 0

    let position = { ...perchPoint }
    const velocity = { x: 0, y: 0 }
    let s = path.perch
    // Once a bank starts, finish it before accepting another heading.
    let heading = -1
    let turnAge = TURN_SECONDS
    let pose = SIDE
    let abdomen = 0
    let reverseTime = 0
    let hoverSide = 1
    let approach = -1
    let tilt = 0
    let wingPhase = 0
    let visiting = 0
    let trailLength = restLength
    let elapsed = 0
    let collectingSince: number | null = null
    let pulse = 0
    const pollen: Pollen[] = []
    let pointer: { x: number; y: number; movedAt: number } | null = null
    let overFlower: Point | undefined
    let last = performance.now()
    let raf = 0

    const container = followWithin?.current ?? null
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
      pointer = { x: event.clientX, y: event.clientY, movedAt: elapsed }
      const hit = hitRef.current
      const r = hit?.getBoundingClientRect()
      const onDaisy = r && pointer.x >= r.left && pointer.x <= r.right
        && pointer.y >= r.top && pointer.y <= r.bottom
      const rect = stage.getBoundingClientRect()
      const x = (event.clientX - rect.left) * STAGE.width / rect.width
      const y = (event.clientY - rect.top) * STAGE.height / rect.height
      const next = onDaisy ? DAISY : BUTTERCUPS.find(flower => Math.hypot(x - flower.x, y - flower.y) <= 14)
      if (next !== overFlower) visiting = 0
      overFlower = next
    }
    const onPointerLeave = () => {
      pointer = null
      overFlower = undefined
    }
    container?.addEventListener('pointermove', onPointerMove)
    container?.addEventListener('pointerleave', onPointerLeave)

    const burst = () => {
      pulse = 1
      pollen.length = 0
      petals.forEach((petal, index) => {
        petal.kickAt = elapsed + index * 0.028
      })
      heartVelocity += 3.4
      for (let i = 0; i < 18; i += 1) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.9
        const speed = 42 + Math.random() * 54
        pollen.push({
          x: FX + (Math.random() - 0.5) * 8,
          y: FY - 4 + (Math.random() - 0.5) * 8,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 6,
          r: 0.65 + Math.random() * 0.95,
          age: 0,
          life: 1.1 + Math.random() * 0.9,
          phase: Math.random() * TWO_PI,
        })
      }
    }

    const frame = (now: number) => {
      const frameSeconds = (now - last) / 1000
      const dt = clamp(frameSeconds, 0, 0.05)
      last = now
      if (document.visibilityState !== 'hidden' && dt > 0) {
        elapsed += dt
        if (burstRef.current.handled !== burstRef.current.token) {
          burstRef.current.handled = burstRef.current.token
          collectingSince = elapsed
          approach = position.x < FX ? 1 : -1
          // A close click can start inside the usual landing offset. Keep
          // the heart ahead of the bee so braking cannot strand it there.
          heartPoint.x = FX - Math.min(3, Math.abs(position.x - FX)) * approach
          // The movement that led to the click must not interrupt takeoff.
          pointer = null
          pulse = 0
          pollen.length = 0
        }

        // Release pollen on contact, even when the click came from the keyboard
        // and the bee needs time to cross the dialog.
        if (collectingSince !== null) {
          const age = elapsed - collectingSince
          const distance = Math.hypot(position.x - heartPoint.x, position.y - heartPoint.y)
          if ((age > 0.23 && distance < 3) || age > 5) {
            collectingSince = null
            burst()
          }
        }
        const hasVisited = burstRef.current.handled > 0
        let nextFlight: Flight
        if (collectingSince !== null) nextFlight = 'collect'
        else if (pointer && (!hasVisited || elapsed - pointer.movedAt < POINTER_IDLE_SECONDS)) nextFlight = 'follow'
        else nextFlight = hasVisited ? 'orbit' : 'rest'
        if (nextFlight !== flight) {
          if (nextFlight === 'orbit') s = path.nearest(position)
          flight = nextFlight
          bee.dataset.flight = flight
        }

        // A short pause before dipping toward the flower. Start a new visit
        // after each arrival, independent of where the idle animation was.
        const hover = flight === 'follow' ? overFlower : undefined
        if (hover && !visiting) hoverSide = position.x < hover.x ? -1 : 1
        // Start the first dip on arrival even if the bee had to cross the dialog.
        const across = hover ? Math.abs(position.x - hover.x) : 0
        visiting = hover && (hover === DAISY || across <= 32) ? visiting + dt : 0
        const dip = visiting > 0 ? Math.pow(Math.max(0, Math.sin((visiting - 0.22) * 3.5)), 3) : 0
        let target: Point
        let orbitHeading = 0
        if (flight === 'collect') {
          target = heartPoint
        } else if (flight === 'orbit') {
          const fraction = s / path.total
          // Unhurried cruise: a gentle surge and lull each loop, and a slow drift so loops never repeat exactly.
          const pace = 1 + 0.28 * Math.sin(fraction * 2 * TWO_PI + 0.5) + 0.08 * Math.sin(elapsed * 0.37)
          const entry = path.at(s)
          const gap = Math.hypot(position.x - entry.x, position.y - entry.y)
          const advance = (path.total / LOOP_SECONDS) * pace * dt * clamp(2 - gap / 32, 0, 1)
          s = (s + path.total - advance) % path.total
          const breathe = 1 + 0.07 * Math.sin(elapsed * 0.53)
          const base = path.at(s)
          // Look just ahead of the tangent to bank during the vertical
          // part of the loop. Steer to the entry first on long returns.
          if (gap < 22) orbitHeading = Math.sign(path.at(s - 5).x - base.x)
          const liftOff = Math.sin(pulse * Math.PI)
          target = {
            x: LOOP.x + (base.x - LOOP.x) * breathe,
            y: LOOP.y + (base.y - LOOP.y) * breathe - 15 * liftOff + 3 * Math.sin(3 * fraction * TWO_PI),
          }
        } else if (flight === 'follow' && pointer) {
          const stageRect = stage.getBoundingClientRect()
          const wander = { x: 2.4 * Math.sin(elapsed * 1.7), y: 2 * Math.sin(elapsed * 2.3 + 1) }
          if (hover === DAISY) {
            // Over the daisy the bee comes to the blossom, inviting the click.
            target = { x: FX + hoverSide * (12 - dip * 4) + wander.x, y: FY - 36 + wander.y + dip * 7 }
          } else if (hover) {
            // Rise clear of the other stems before dipping to a smaller flower.
            const lift = clamp((across - 16) * 0.7, 0, 38)
            target = {
              x: hover.x + hoverSide * (7 - dip * 5) + wander.x * (1 - dip),
              y: hover.y - 23 + wander.y + dip * 13 - lift,
            }
          } else {
            target = { x: pointer.x - stageRect.left + 6 + wander.x, y: pointer.y - stageRect.top - 16 + wander.y }
          }
          const box = container?.getBoundingClientRect()
          if (box) {
            target.x = clamp(target.x, box.left - stageRect.left + 14, box.right - stageRect.left - 14)
            target.y = clamp(target.y, box.top - stageRect.top + 14, box.bottom - stageRect.top - 14)
          }
        } else {
          target = { x: perchPoint.x + 5 * Math.sin(elapsed * 2.1), y: perchPoint.y + 5 * Math.sin(elapsed * 3.8) }
        }

        // Steer by the displacement to the actual target, including while
        // returning to the perch or joining the orbit from either side.
        const dx = target.x - position.x
        const dy = target.y - position.y
        const distance = Math.hypot(dx, dy)
        const speed = CRUISE_SPEED[flight]
        const gain = speed / Math.hypot(distance, speed / 6)
        // Measure the requested speed before braking. Actual velocity cannot
        // go backwards, so using it here would deadlock a pending reversal.
        const following = flight === 'follow' && !hover
        const nearHeart = Math.hypot(position.x - FX, position.y - FY) < 40
        const hovering = following && nearHeart && Math.hypot(target.x - FX, target.y - FY) < 40
        const reversing = following && !hovering && turnAge >= TURN_SECONDS
          && Math.abs(dx) > FOLLOW_JITTER && dx * gain * heading < -FOLLOW_REVERSAL_SPEED
        reverseTime = reversing ? reverseTime + dt : 0

        let desired = heading
        if (flight === 'collect') desired = approach
        else if (hover) desired = -hoverSide
        else if (hovering) desired = Math.sign(FX - position.x) || heading
        else if (flight === 'rest') desired = position.x < perchPoint.x - 10 ? 1 : -1
        else if (flight === 'orbit') desired = orbitHeading || (Math.abs(dx) > 5 ? Math.sign(dx) : heading)
        else if (reverseTime >= FOLLOW_REVERSAL_SECONDS) desired = -heading

        // Lift out of a feeding pose before swinging the nose sideways.
        const reversingCourse = desired !== heading
        if (reversingCourse && turnAge >= TURN_SECONDS && pose === SIDE) {
          heading = desired
          turnAge = 0
        }
        turnAge = Math.min(TURN_SECONDS, turnAge + frameSeconds)
        const phase = Math.PI * turnAge / TURN_SECONDS
        const facing = -heading * Math.cos(phase)
        const bank = Math.sin(phase)

        // Horizontal acceleration resumes only when the head leads again.
        const steer = 1 - Math.exp(-dt / 0.12)
        const forward = Math.max(0, Math.sign(dx) * facing)
        velocity.x += (dx * gain * forward - velocity.x) * steer
        velocity.y += (dy * gain - velocity.y) * steer
        if (velocity.x * facing <= 0) velocity.x = 0
        if (flight === 'collect' || visiting > 0) {
          // Shed residual horizontal momentum before crossing the landing point.
          velocity.x = Math.sign(velocity.x) * Math.min(Math.abs(velocity.x), Math.abs(dx) * 8)
        }
        const next = { x: position.x + velocity.x * dt, y: position.y + velocity.y * dt }
        od += Math.hypot(next.x - position.x, next.y - position.y)
        position = next
        const tail = samples[samples.length - 1]
        if (!tail || Math.hypot(next.x - tail.x, next.y - tail.y) >= SAMPLE_SPACING) {
          samples.push({ x: next.x, y: next.y, od })
        }
        const keepFrom = od - TRAIL_LENGTH.orbit - 8
        while (samples.length > 2 && samples[1]!.od < keepFrom) samples.shift()

        const { x: vx, y: vy } = velocity
        const moving = Math.hypot(vx, vy)
        const landing = flight === 'collect'
        const nearFlower = landing || visiting > 0
        if (turnAge < TURN_SECONDS) {
          const progress = turnAge / TURN_SECONDS
          pose = SIDE * Math.abs(1 - 2 * progress)
        } else {
          let goal = SIDE
          if (!reversingCourse && nearFlower) {
            if (distance < 48) goal = APPROACH
            if (distance < 30) goal = DIP
            if (landing && distance < 18) goal = DOWN
          }
          const step = dt / 0.078
          pose = Math.max(SIDE, pose)
          pose += clamp(goal - pose, -step, step)
        }

        const cruiseTilt = nearFlower && distance < 24
          ? 3 + 8 * dip
          : 5 + clamp(vy * 0.17, -14, 16) + 2.5 * Math.sin(elapsed * 4.3)
        const pitchChange = (cruiseTilt * facing - tilt) * Math.min(1, dt / (turnAge < TURN_SECONDS ? 0.052 : 0.12))
        tilt += clamp(pitchChange, -2, 2)
        bee.style.transform = `translate3d(${next.x.toFixed(2)}px, ${next.y.toFixed(2)}px, 0)`
        const side = facing < 0 ? -1 : 1
        facingEl.style.transform = `rotate(${tilt.toFixed(2)}deg) scaleX(${side})`

        // The tail follows the vertical motion with a lag. On takeoff it
        // hangs low, then lifts into the slipstream as speed builds.
        const tailTarget = clamp(-vy * 0.11 - moving * 0.035 + 5 * pulse, -10, 10)
        abdomen += (tailTarget - abdomen) * (1 - Math.exp(-dt / 0.18))
        const beat = 4.6 + 2.8 * Math.min(1, moving / 115) + 1.4 * pulse
        wingPhase += dt * TWO_PI * beat * (1 + 0.35 * bank)
        paintBee(bee, bodies, pose, wingPhase, side)
        if (Math.round(pose) === SIDE) {
          const sway = abdomen + 3.6 * Math.sin(elapsed * 5.2) + 1.1 * Math.sin(elapsed * 8.4)
          const nod = 2.5 * Math.sin(elapsed * 3.3) - 3 * bank
          const twitch = 4 * Math.sin(elapsed * 6.2) + 2 * Math.sin(elapsed * 12.5) - moving * 0.038
          bodies[SIDE]!.style.setProperty('--bee-nod', `${nod.toFixed(2)}deg`)
          bodies[SIDE]!.style.setProperty('--bee-tail', `${sway.toFixed(2)}deg`)
          bodies[SIDE]!.style.setProperty('--bee-feelers', `${twitch.toFixed(2)}deg`)
        }

        trailLength += (TRAIL_LENGTH[flight] - trailLength) * Math.min(1, dt / 0.6)
        renderTrail(samples, od, trailLength, flight === 'orbit' ? 0.72 : 0.6, dashes)

        // The blossom leans faintly toward a nearby bee and nods when it blooms.
        const flowerOffset = position.x - FX
        const proximity = clamp(1 - Math.hypot(flowerOffset, position.y - FY) / 72, 0, 1)
        const breeze = Math.sin(elapsed * 1.15) * 0.9 + Math.sin(elapsed * 2.7 + 1.3) * 0.45
        const lean = clamp(flowerOffset / 30, -1, 1) * 4.5 * proximity + breeze
        pulse = Math.max(0, pulse - dt / 0.55)
        const squeezing = collectingSince !== null
          && Math.hypot(position.x - heartPoint.x, position.y - heartPoint.y) < 14
        flowerSway.style.transform = daisySway(lean + (squeezing ? 5 : 0), dt)
        for (const { flower, stem, sway } of companions) {
          if (!stem) continue
          const gap = Math.hypot(position.x - hoverSide * 4 - flower.x, position.y + 13 - flower.y)
          const pressure = visiting > 0 && hover === flower ? clamp((10 - gap) / 6, 0, 1) : 0
          const wind = breeze + 0.8 * Math.sin(elapsed * 1.8 + flower.x)
          stem.style.transform = sway(wind + pressure * flower.bend, dt)
        }

        // Petals: gathered until bloomed, squeezed while the bee pushes into the
        // heart, then unfurling one after another with a springy overshoot.
        const reachTarget = squeezing ? PETAL_SQUEEZED : openRef.current ? 1 : PETAL_GATHERED
        const flutter = 1.4 + 3.2 * proximity + (flight === 'orbit' ? 1.2 : 0)
        petals.forEach((petal, index) => {
          if (petal.kickAt >= 0 && elapsed >= petal.kickAt) {
            petal.kickAt = -1
            petal.reachVelocity += 2.6
            petal.wobbleVelocity += (index % 2 === 0 ? 1 : -1) * 80
          }
          const reachAcceleration = 190 * (reachTarget - petal.reach) - 2 * 0.32 * 13.8 * petal.reachVelocity
          petal.reachVelocity += reachAcceleration * dt
          petal.reach += petal.reachVelocity * dt
          const breezeWobble = flutter * Math.sin(elapsed * (1.9 + index * 0.07) + index * 0.9)
          const wobbleAcceleration = 160 * (breezeWobble - petal.wobble) - 2 * 0.45 * 12.6 * petal.wobbleVelocity
          petal.wobbleVelocity += wobbleAcceleration * dt
          petal.wobble += petal.wobbleVelocity * dt
          const el = petalEls[index]
          if (el) el.style.transform = petalTransform(PETALS[index]!.angle, petal.wobble, petal.reach)
        })
        const heartTarget = squeezing ? 0.9 : 1
        heartVelocity += (260 * (heartTarget - heartScale) - 2 * 0.38 * 16 * heartVelocity) * dt
        heartScale += heartVelocity * dt
        if (heartEl) heartEl.style.transform = `scale(${heartScale.toFixed(3)})`

        // A few grains shake loose behind the bee during its first upswing.
        while (flight === 'orbit' && pollen.length < POLLEN_POOL && (pollen.length - 17) * 0.05 < 1 - pulse) {
          pollen.push({
            x: position.x - vx * 0.1, y: position.y + 8,
            vx: -vx * 0.15, vy: 12 + Math.random() * 10, r: 0.8 + Math.random() * 0.9,
            age: 0, life: 0.85, phase: Math.random() * TWO_PI,
          })
        }
        for (let i = 0; i < pollenEls.length; i += 1) {
          const el = pollenEls[i]
          const grain = pollen[i]
          if (!el) continue
          if (!grain || grain.age >= grain.life) {
            if (el.getAttribute('opacity') !== '0') el.setAttribute('opacity', '0')
            continue
          }
          grain.age += dt
          const drag = Math.exp(-1.7 * dt)
          grain.vx = grain.vx * drag + Math.sin(grain.age * 5 + grain.phase) * 9 * dt
          grain.vy = grain.vy * drag - 7 * dt
          grain.x += grain.vx * dt
          grain.y += grain.vy * dt
          const t = grain.age / grain.life
          const fade = t < 0.12 ? t / 0.12 : Math.pow(1 - (t - 0.12) / 0.88, 1.4)
          el.setAttribute('cx', grain.x.toFixed(2))
          el.setAttribute('cy', grain.y.toFixed(2))
          el.setAttribute('r', (grain.r * (1 - 0.35 * t)).toFixed(2))
          el.setAttribute('opacity', (0.9 * fade).toFixed(3))
        }
      }
      raf = window.requestAnimationFrame(frame)
    }

    raf = window.requestAnimationFrame(frame)
    return () => {
      window.cancelAnimationFrame(raf)
      container?.removeEventListener('pointermove', onPointerMove)
      container?.removeEventListener('pointerleave', onPointerLeave)
      flowerSway.style.transform = ''
      for (const { stem } of companions) {
        if (stem) stem.style.transform = ''
      }
    }
  }, [followWithin, hitRef, path])

  const k = PLANT_SCALE
  const pivotX = PLANT_PIVOT.x * k
  const pivotY = PLANT_PIVOT.y * k

  return (
    <span
      ref={stageRef}
      className="code-flower-stage"
      aria-hidden="true"
      style={{
        width: STAGE.width,
        height: STAGE.height,
        ['--flower-bee-size' as string]: `${BEE_SIZE}px`,
      }}
    >
      <svg className="code-flower-trail" viewBox={`0 0 ${STAGE.width} ${STAGE.height}`} width={STAGE.width} height={STAGE.height}>
        {Array.from({ length: DASH_POOL }, (_, index) => (
          <line
            key={index}
            ref={element => {
              dashRefs.current[index] = element
            }}
            x1="0"
            y1="0"
            x2="0"
            y2="0"
            opacity="0"
          />
        ))}
      </svg>
      <span className="code-flower-garden" style={GARDEN}>
        <img className="code-flower-leaves" src={beeGarden} alt="" draggable={false} />
        {BUTTERCUPS.map(({ side }, i) => (
          <img
            key={side}
            ref={element => { buttercupRefs.current[i] = element }}
            className="code-flower-buttercup"
            data-side={side}
            src={beeGarden}
            alt=""
            draggable={false}
          />
        ))}
      </span>
      <span
        className="code-flower-plant"
        style={{
          left: FX - pivotX,
          top: FY - pivotY,
          width: PLANT_CANVAS.width * k,
          height: PLANT_CANVAS.height * k,
        }}
      >
        <span
          ref={flowerSwayRef}
          className="code-flower-plant-sway"
          style={{ transformOrigin: `${PLANT_ROOT.x * k}px ${PLANT_ROOT.y * k}px` }}
        >
          <img
            className="code-flower-stem"
            src={daisyStem}
            alt=""
            draggable={false}
            style={{
              left: PLANT_STEM.x * k,
              top: PLANT_STEM.y * k,
              width: PLANT_STEM.width * k,
              height: PLANT_STEM.height * k,
            }}
          />
          <span className="code-flower-daisy">
            {PETALS.map((petal, index) => (
              <img
                key={index}
                ref={element => {
                  petalRefs.current[index] = element
                }}
                className="code-flower-petal"
                src={petal.src}
                alt=""
                draggable={false}
                style={{ transformOrigin: `${pivotX}px ${pivotY}px` }}
              />
            ))}
            <img
              ref={heartRef}
              className="code-flower-heart"
              src={daisyCenter}
              alt=""
              draggable={false}
              style={{ transformOrigin: `${pivotX}px ${pivotY}px` }}
            />
          </span>
        </span>
      </span>
      <svg className="code-flower-pollen" viewBox={`0 0 ${STAGE.width} ${STAGE.height}`} width={STAGE.width} height={STAGE.height}>
        {Array.from({ length: POLLEN_POOL }, (_, index) => (
          <circle
            key={index}
            ref={element => {
              pollenRefs.current[index] = element
            }}
            cx="0"
            cy="0"
            r="1"
            fill={POLLEN_COLORS[index % POLLEN_COLORS.length]}
            opacity="0"
          />
        ))}
      </svg>
      <span ref={beeRef} className="code-flower-bee-orbit" data-flight="rest">
        <span ref={beeFacingRef} className="code-flower-bee-facing">
          <span className="code-flower-bee-bob">
            <span className="code-flower-bee-sprite">
              <img className="code-flower-wing-back" src={beeWingBack} alt="" draggable={false} />
              {BEE_POSES.map(({ name, src }, index) => (
                <span
                  key={name}
                  className="code-flower-bee-body"
                  data-pose={name}
                  style={{ opacity: index === SIDE ? 1 : 0 }}
                >
                  {index === SIDE ? (
                    <>
                      <img className="code-flower-bee-tail" src={src} alt="" draggable={false} />
                      <span className="code-flower-bee-face">
                        <img className="code-flower-bee-feelers" src={src} alt="" draggable={false} />
                        <img className="code-flower-bee-head" src={src} alt="" draggable={false} />
                      </span>
                    </>
                  ) : (
                    <img src={src} alt="" draggable={false} />
                  )}
                </span>
              ))}
              <img className="code-flower-wing-front" src={beeWingFront} alt="" draggable={false} />
            </span>
          </span>
        </span>
      </span>
    </span>
  )
}

export function FarmingFlowerSupport({
  ariaLabel,
  state,
  href,
  onActivate,
  followWithin,
  testId,
  hitTestId,
}: FarmingFlowerSupportProps) {
  const bloomed = state === 'starred' || state === 'accepted'
  const busy = state === 'busy'
  const hitRef = useRef<HTMLElement | null>(null)
  // Only the user's own clicks celebrate; a status that arrives later (such as
  // the first probe finding an existing star) just changes how the daisy looks.
  const [burstToken, setBurstToken] = useState(0)

  const handleClick = useCallback(() => {
    // Immediate feedback on every click; the caller decides whether any request
    // is needed (none for a verified star, which only replays the celebration).
    setBurstToken(count => count + 1)
    onActivate?.()
  }, [onActivate])

  const className = [
    'code-flower-trigger',
    bloomed ? 'is-bloomed' : '',
    busy ? 'is-busy' : '',
  ].filter(Boolean).join(' ')

  return (
    <span className={className} data-testid={testId} data-bloomed={bloomed ? 'true' : 'false'} data-state={state}>
      <FlowerStage burstToken={burstToken} open={bloomed} followWithin={followWithin} hitRef={hitRef} />
      {href ? (
        <a
          ref={element => {
            hitRef.current = element
          }}
          className="code-flower-hit"
          href={href}
          target="_blank"
          rel="noreferrer"
          aria-label={ariaLabel}
          data-testid={hitTestId}
          onClick={handleClick}
        />
      ) : (
        <button
          ref={element => {
            hitRef.current = element
          }}
          type="button"
          className="code-flower-hit"
          disabled={busy || state === 'checking'}
          aria-label={ariaLabel}
          data-testid={hitTestId}
          onClick={handleClick}
        />
      )}
    </span>
  )
}
