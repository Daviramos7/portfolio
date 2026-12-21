import type { ZoneId } from '../../contracts/index.ts'

// Pure TypeScript (no runtime three.js import) so HUD components can dispatch/listen
// without pulling three.js into the initial bundle chunk.
export type Vec3 = readonly [number, number, number]
export type InspectPhase = 'idle' | 'entering' | 'active' | 'exiting'
export type InspectSource = 'canvas' | 'button' | 'keyboard' | 'escape' | 'popstate'

export type InspectReturnPose = Readonly<{
  position: Vec3
  lookAt: Vec3
  zoneId: ZoneId
  projectId: string | null
  mobileFrame: boolean
}>

export type InspectCarBounds = Readonly<{
  min: Vec3
  max: Vec3
}>

export type InspectViewport = Readonly<{
  aspect: number
  fovDeg: number
  carBounds?: InspectCarBounds
}>

export type InspectDistanceBounds = Readonly<{
  minDistance: number
  maxDistance: number
  entryDistance: number
}>

export type InspectPositionOptions = Readonly<{
  minDistance?: number
  maxDistance?: number
  allowPolarLift?: boolean
}>

export type InspectResolvedPose = Readonly<{
  position: Vec3
  polar: number
  distance: number
}>

export type CarInspectCommand =
  | { action: 'enter'; source?: InspectSource }
  | { action: 'exit'; source?: InspectSource }
  | { action: 'nudge'; dAzimuth?: number; dPolar?: number; zoomFactor?: number }

export type CarInspectStateDetail = Readonly<{
  active: boolean
  phase: InspectPhase
  source?: InspectSource
}>

export const carInspectCommandEvent = 'drf:car-inspect:command'
export const carInspectStateEvent = 'drf:car-inspect:state'

export function requestCarInspect(source: InspectSource = 'button') {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<CarInspectCommand>(carInspectCommandEvent, { detail: { action: 'enter', source } }))
}

export function exitCarInspect(source: InspectSource = 'button') {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<CarInspectCommand>(carInspectCommandEvent, { detail: { action: 'exit', source } }))
}

export function nudgeCarInspect(dAzimuth = 0, dPolar = 0, zoomFactor = 1) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<CarInspectCommand>(carInspectCommandEvent, { detail: { action: 'nudge', dAzimuth, dPolar, zoomFactor } }))
}

export function notifyCarInspectState(detail: CarInspectStateDetail) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<CarInspectStateDetail>(carInspectStateEvent, { detail }))
}

// Room-local geometry derived from DRF01Model.ts (5.88 x 1.995 x 1.04 m centered at [0, 0.52, 0.05])
// and Garage.ts (floor y=-0.007, lights y=3.89, rear glass z=-6.2, side walls |x|=8.4, benches/props).
export const defaultCarBounds: InspectCarBounds = {
  min: [-0.9975, 0, -2.89],
  max: [0.9975, 1.0395, 2.99],
}

export const inspectLimits = {
  target: [0, 0.52, 0.05] as Vec3,
  minPolar: 0.72,
  maxPolar: 1.48,
  minDistance: 3.6,
  maxDistance: 5.8,
  portraitMargin: 0.1,
  ceilingY: 3.55,
  floorY: 0.45,
  minZ: -5.45,
  maxZ: 9.5,
  maxAbsX: 6.0,
  enterDurationMs: 800,
  exitDurationMs: 750,
  rotateSpeed: 0.0065,
  dampingRate: 0.012,
} as const

type Aabb = Readonly<{ min: Vec3; max: Vec3 }>

// Room-local obstacle keep-out boxes (padded ~0.30 m for camera near-plane clearance).
export const inspectObstacles = {
  // Right-side assembly bench (Garage.ts: x [4.55..7.05], y [0..1.15], z [-1.625..-0.775])
  serviceBench: { min: [4.2, 0, -1.95], max: [7.35, 1.45, -0.45] } as Aabb,
  // Rear-left Telemetry console (x [-7.65..-3.75], y [0..2.65], z [-5.35..-4.15])
  telemetryConsole: { min: [-7.9, 0, -5.6], max: [-3.45, 2.95, -3.75] } as Aabb,
  // Rear-right Pit Wall console (x [3.85..7.65], y [0..2.65], z [-5.25..-4.05])
  pitWallConsole: { min: [3.55, 0, -5.5], max: [7.9, 2.95, -3.75] } as Aabb,
  // Portable lamp tripod (x [-3.6..-2.9], y [0..1.73], z [1.25..1.9])
  lampStand: { min: [-3.82, 0, 1.03], max: [-2.68, 1.95, 2.12] } as Aabb,
} as const

const outerObstacles: readonly Aabb[] = [
  inspectObstacles.serviceBench,
  inspectObstacles.telemetryConsole,
  inspectObstacles.pitWallConsole,
]

const wideEntryPose = { azimuth: 0.62, polar: 1.26, distance: 4.75 } as const
const portraitEntryAngles = { azimuth: 0.42, polar: 1.32 } as const

export function clampInspectPolar(polar: number): number {
  return Math.min(inspectLimits.maxPolar, Math.max(inspectLimits.minPolar, polar))
}

export function clampInspectDistance(
  distance: number,
  minDistance: number = inspectLimits.minDistance,
  maxDistance: number = inspectLimits.maxDistance,
): number {
  return Math.min(maxDistance, Math.max(minDistance, distance))
}

export function carBoundsCorners(bounds: InspectCarBounds = defaultCarBounds): Vec3[] {
  const [minX, minY, minZ] = bounds.min
  const [maxX, maxY, maxZ] = bounds.max
  return [
    [minX, minY, minZ], [minX, minY, maxZ],
    [minX, maxY, minZ], [minX, maxY, maxZ],
    [maxX, minY, minZ], [maxX, minY, maxZ],
    [maxX, maxY, minZ], [maxX, maxY, maxZ],
  ]
}

/**
 * Exact camera distance along (azimuth, polar) required for all 8 corners of the car bounding box
 * to fit within the effective horizontal and vertical FOV with the requested NDC margin.
 */
export function computeFitDistanceForBounds(
  azimuth: number,
  polar: number,
  aspect: number,
  fovDeg: number,
  bounds: InspectCarBounds = defaultCarBounds,
  margin: number = inspectLimits.portraitMargin,
): number {
  const safeAspect = Number.isFinite(aspect) && aspect > 0.05 ? aspect : 1
  const safeFov = Number.isFinite(fovDeg) && fovDeg > 1 && fovDeg < 175 ? fovDeg : 43
  const maxNdc = Math.max(0.2, Math.min(0.98, 1 - margin))
  const tanV = Math.tan((safeFov * Math.PI) / 360)
  const tanH = tanV * safeAspect

  const sinP = Math.sin(polar), cosP = Math.cos(polar)
  const sinA = Math.sin(azimuth), cosA = Math.cos(azimuth)
  const dir: Vec3 = [sinP * sinA, cosP, sinP * cosA]
  const right: Vec3 = [cosA, 0, -sinA]
  const camUp: Vec3 = [-cosP * sinA, sinP, -cosP * cosA]
  const [tx, ty, tz] = inspectLimits.target

  let needed: number = inspectLimits.minDistance
  for (const [cx, cy, cz] of carBoundsCorners(bounds)) {
    const vx = cx - tx, vy = cy - ty, vz = cz - tz
    const depthOffset = vx * dir[0] + vy * dir[1] + vz * dir[2]
    const lateral = Math.abs(vx * right[0] + vy * right[1] + vz * right[2])
    const vertical = Math.abs(vx * camUp[0] + vy * camUp[1] + vz * camUp[2])
    const dH = depthOffset + lateral / (maxNdc * tanH)
    const dV = depthOffset + vertical / (maxNdc * tanV)
    needed = Math.max(needed, dH, dV)
  }
  return needed
}

function normalizeViewport(mobileOrViewport: boolean | InspectViewport): InspectViewport {
  if (typeof mobileOrViewport === 'boolean') {
    return mobileOrViewport
      ? { aspect: 390 / 844, fovDeg: 63, carBounds: defaultCarBounds }
      : { aspect: 1440 / 900, fovDeg: 43, carBounds: defaultCarBounds }
  }
  return mobileOrViewport
}

export function computeInspectDistanceBounds(viewport?: InspectViewport): InspectDistanceBounds {
  if (!viewport || !Number.isFinite(viewport.aspect) || viewport.aspect >= 1) {
    return {
      minDistance: inspectLimits.minDistance,
      maxDistance: inspectLimits.maxDistance,
      entryDistance: wideEntryPose.distance,
    }
  }
  const fit = computeFitDistanceForBounds(
    portraitEntryAngles.azimuth,
    portraitEntryAngles.polar,
    viewport.aspect,
    viewport.fovDeg,
    viewport.carBounds ?? defaultCarBounds,
    inspectLimits.portraitMargin,
  )
  const entryDistance = Math.max(5.2, fit)
  const minDistance = Math.max(inspectLimits.minDistance, entryDistance * 0.6)
  const maxDistance = Math.max(inspectLimits.maxDistance, entryDistance * 1.15)
  return { minDistance, maxDistance, entryDistance }
}

export function initialInspectPose(mobileOrViewport: boolean | InspectViewport): { azimuth: number; polar: number; distance: number } {
  const viewport = normalizeViewport(mobileOrViewport)
  if (viewport.aspect >= 1) return { ...wideEntryPose }
  const { entryDistance } = computeInspectDistanceBounds(viewport)
  return {
    azimuth: portraitEntryAngles.azimuth,
    polar: portraitEntryAngles.polar,
    distance: entryDistance,
  }
}

function easeQuintic(progress: number): number {
  const p = Math.min(1, Math.max(0, progress))
  return p * p * p * (10 + p * (-15 + p * 6))
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

function rayBoxInterval(origin: Vec3, dir: Vec3, box: Aabb): [number, number] | null {
  let tMin = -Infinity
  let tMax = Infinity
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dir[i]) < 1e-8) {
      if (origin[i] < box.min[i] || origin[i] > box.max[i]) return null
    } else {
      let t1 = (box.min[i] - origin[i]) / dir[i]
      let t2 = (box.max[i] - origin[i]) / dir[i]
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
      tMin = Math.max(tMin, t1)
      tMax = Math.min(tMax, t2)
      if (tMin > tMax) return null
    }
  }
  return tMax >= 0 ? [Math.max(0, tMin), tMax] : null
}

function maxSafeDistanceForRay(azimuth: number, polar: number, maxLimit: number): { maxT: number; dir: Vec3; ceilingLimited: boolean } {
  const [tx, ty, tz] = inspectLimits.target
  const sinP = Math.sin(polar)
  const dir: Vec3 = [sinP * Math.sin(azimuth), Math.cos(polar), sinP * Math.cos(azimuth)]

  let maxT = maxLimit
  let ceilingLimited = false
  if (dir[1] > 1e-4) {
    const ceilT = (inspectLimits.ceilingY - ty) / dir[1]
    if (ceilT < maxT) { maxT = ceilT; ceilingLimited = true }
  }
  if (dir[1] < -1e-4) {
    const floorT = (inspectLimits.floorY - ty) / dir[1]
    if (floorT < maxT) { maxT = floorT; ceilingLimited = false }
  }
  if (dir[2] < -1e-4) {
    const t = (inspectLimits.minZ - tz) / dir[2]
    if (t < maxT) { maxT = t; ceilingLimited = false }
  }
  if (dir[2] > 1e-4) {
    const t = (inspectLimits.maxZ - tz) / dir[2]
    if (t < maxT) { maxT = t; ceilingLimited = false }
  }
  if (dir[0] < -1e-4) {
    const t = (-inspectLimits.maxAbsX - tx) / dir[0]
    if (t < maxT) { maxT = t; ceilingLimited = false }
  }
  if (dir[0] > 1e-4) {
    const t = (inspectLimits.maxAbsX - tx) / dir[0]
    if (t < maxT) { maxT = t; ceilingLimited = false }
  }

  for (const box of outerObstacles) {
    const hit = rayBoxInterval(inspectLimits.target, dir, box)
    if (hit && hit[0] >= inspectLimits.minDistance && hit[0] < maxT) {
      maxT = hit[0]
      ceilingLimited = false
    }
  }
  return { maxT, dir, ceilingLimited }
}

/**
 * Computes a room-local camera pose on the clamped sphere around DRF-01,
 * ensuring the camera stays clear of the car, floor, ceiling trusses, walls and props.
 * If the requested distance hits a room/prop boundary, lifts the camera (smaller polar)
 * within [minPolar, maxPolar] rather than clipping through the boundary.
 */
export function computeInspectCameraPose(
  azimuth: number,
  polar: number,
  distance: number,
  options: InspectPositionOptions = {},
): InspectResolvedPose {
  const minLimit = Math.max(inspectLimits.minDistance, options.minDistance ?? inspectLimits.minDistance)
  const maxLimit = Math.max(minLimit, options.maxDistance ?? inspectLimits.maxDistance)
  const basePolar = clampInspectPolar(polar)
  const d = clampInspectDistance(distance, minLimit, maxLimit)
  const [tx, ty, tz] = inspectLimits.target

  let bestPolar = basePolar
  let best = maxSafeDistanceForRay(azimuth, basePolar, maxLimit)

  if (options.allowPolarLift !== false && best.maxT < d - 1e-4) {
    // Prefer lifting the camera (smaller polar) to clear horizontal walls and props.
    const samples = 24
    let firstPassingHigh: number | null = null
    let lastFailingHigh = basePolar
    let peakPolar = basePolar
    let peak = best
    if (basePolar > inspectLimits.minPolar + 1e-4) {
      for (let step = 1; step <= samples; step++) {
        const candidate = basePolar - ((basePolar - inspectLimits.minPolar) * step) / samples
        const evaluated = maxSafeDistanceForRay(azimuth, candidate, maxLimit)
        if (evaluated.maxT > peak.maxT + 1e-5) {
          peak = evaluated
          peakPolar = candidate
        }
        if (evaluated.maxT >= d - 1e-4) {
          firstPassingHigh = candidate
          break
        }
        lastFailingHigh = candidate
      }
      if (firstPassingHigh !== null) {
        // Bisect for the smallest polar lift that clears d smoothly.
        let lo = firstPassingHigh, hi = lastFailingHigh
        for (let i = 0; i < 12; i++) {
          const mid = (lo + hi) * 0.5
          if (maxSafeDistanceForRay(azimuth, mid, maxLimit).maxT >= d - 1e-4) lo = mid
          else hi = mid
        }
        bestPolar = lo
        best = maxSafeDistanceForRay(azimuth, bestPolar, maxLimit)
      } else if (peak.maxT > best.maxT + 1e-5) {
        // Refine around peakPolar with golden-section search for smooth orbit motion.
        const span = (basePolar - inspectLimits.minPolar) / samples
        let a = Math.max(inspectLimits.minPolar, peakPolar - span)
        let b = Math.min(basePolar, peakPolar + span)
        const phi = 0.6180339887498949
        for (let i = 0; i < 12; i++) {
          const c = b - (b - a) * phi
          const e = a + (b - a) * phi
          if (maxSafeDistanceForRay(azimuth, c, maxLimit).maxT >= maxSafeDistanceForRay(azimuth, e, maxLimit).maxT) b = e
          else a = c
        }
        bestPolar = (a + b) * 0.5
        best = maxSafeDistanceForRay(azimuth, bestPolar, maxLimit)
      }
    }

    // If the ceiling itself was the active constraint, allow a slight polar increase to stay below ceilingY.
    if (best.maxT < d - 1e-4 && best.ceilingLimited && basePolar < inspectLimits.maxPolar - 1e-4) {
      for (let step = 1; step <= 16; step++) {
        const candidate = basePolar + ((inspectLimits.maxPolar - basePolar) * step) / 16
        const evaluated = maxSafeDistanceForRay(azimuth, candidate, maxLimit)
        if (evaluated.maxT > best.maxT + 1e-5) {
          best = evaluated
          bestPolar = candidate
          if (best.maxT >= d - 1e-4) break
        }
      }
    }
  }

  let effectiveT = Math.max(inspectLimits.minDistance, Math.min(d, best.maxT))

  // Keep camera clear of the nearby portable lamp tripod without clipping into the car.
  const lampHit = rayBoxInterval(inspectLimits.target, best.dir, inspectObstacles.lampStand)
  if (lampHit && effectiveT >= lampHit[0] && effectiveT <= lampHit[1]) {
    const cleared = lampHit[1] + 0.04
    if (cleared <= best.maxT) effectiveT = cleared
  }

  return {
    position: [tx + best.dir[0] * effectiveT, ty + best.dir[1] * effectiveT, tz + best.dir[2] * effectiveT],
    polar: bestPolar,
    distance: effectiveT,
  }
}

/**
 * Computes a room-local camera position on the clamped sphere around DRF-01,
 * ensuring the camera stays clear of the car, floor, ceiling trusses, walls and props.
 */
export function computeInspectCameraPosition(
  azimuth: number,
  polar: number,
  distance: number,
  options?: InspectPositionOptions,
): Vec3 {
  return computeInspectCameraPose(azimuth, polar, distance, options).position
}

export type InspectTickResult = Readonly<{
  phase: InspectPhase
  position: Vec3
  lookAt: Vec3
  animating: boolean
  justSettledExit: boolean
}>

export function createCarInspectController() {
  let phase: InspectPhase = 'idle'
  let azimuth = 0.62
  let polar = 1.28
  let distance = 4.3
  let targetAzimuth = azimuth
  let targetPolar = polar
  let targetDistance = distance
  let activeMinDistance: number = inspectLimits.minDistance
  let activeMaxDistance: number = inspectLimits.maxDistance

  let returnPose: InspectReturnPose | null = null
  let transitionElapsedMs = 0
  let transitionDurationMs = 0
  let fromPos: Vec3 = [0, 0, 0]
  let fromLookAt: Vec3 = [0, 0, 0]
  let exitPos: Vec3 = [0, 0, 0]
  let exitLookAt: Vec3 = [0, 0, 0]

  const positionOptions = (): InspectPositionOptions => ({
    minDistance: activeMinDistance,
    maxDistance: activeMaxDistance,
    allowPolarLift: true,
  })

  function setViewport(viewport: InspectViewport, instant = false) {
    const bounds = computeInspectDistanceBounds(viewport)
    activeMinDistance = bounds.minDistance
    activeMaxDistance = bounds.maxDistance
    targetDistance = clampInspectDistance(targetDistance, activeMinDistance, activeMaxDistance)
    if (instant) distance = targetDistance
  }

  function enter(
    currentPos: Vec3,
    currentLookAt: Vec3,
    savedReturn: InspectReturnPose,
    mobileOrViewport: boolean | InspectViewport,
    instant: boolean,
  ): { position: Vec3; lookAt: Vec3; phase: InspectPhase } {
    if (phase === 'idle') returnPose = savedReturn
    const viewport = normalizeViewport(mobileOrViewport)
    const bounds = computeInspectDistanceBounds(viewport)
    activeMinDistance = bounds.minDistance
    activeMaxDistance = bounds.maxDistance

    const initial = initialInspectPose(viewport)
    azimuth = targetAzimuth = initial.azimuth
    polar = targetPolar = initial.polar
    distance = targetDistance = initial.distance

    const toPos = computeInspectCameraPosition(azimuth, polar, distance, positionOptions())
    const toLookAt = inspectLimits.target

    if (instant) {
      phase = 'active'
      transitionElapsedMs = 0
      transitionDurationMs = 0
      return { position: toPos, lookAt: toLookAt, phase }
    }

    phase = 'entering'
    transitionElapsedMs = 0
    transitionDurationMs = inspectLimits.enterDurationMs
    fromPos = [...currentPos]
    fromLookAt = [...currentLookAt]
    return { position: [...currentPos], lookAt: [...currentLookAt], phase }
  }

  function exit(
    currentPos: Vec3,
    currentLookAt: Vec3,
    instant: boolean,
    overrideReturn?: { position: Vec3; lookAt: Vec3 },
  ): { position: Vec3; lookAt: Vec3; phase: InspectPhase } | null {
    if (phase === 'idle' || !returnPose) return null
    const destPos = overrideReturn?.position ?? returnPose.position
    const destLookAt = overrideReturn?.lookAt ?? returnPose.lookAt

    if (instant) {
      phase = 'idle'
      transitionElapsedMs = 0
      transitionDurationMs = 0
      returnPose = null
      return { position: [...destPos], lookAt: [...destLookAt], phase }
    }

    phase = 'exiting'
    transitionElapsedMs = 0
    transitionDurationMs = inspectLimits.exitDurationMs
    fromPos = [...currentPos]
    fromLookAt = [...currentLookAt]
    exitPos = [...destPos]
    exitLookAt = [...destLookAt]
    return { position: [...currentPos], lookAt: [...currentLookAt], phase }
  }

  function cancel() {
    phase = 'idle'
    returnPose = null
    transitionElapsedMs = 0
    transitionDurationMs = 0
  }

  function orbit(dAzimuth: number, dPolar: number, instant: boolean) {
    if (phase !== 'active' && phase !== 'entering') return
    targetAzimuth += dAzimuth
    targetPolar = clampInspectPolar(targetPolar + dPolar)
    if (instant) {
      azimuth = targetAzimuth
      polar = targetPolar
    }
  }

  function zoom(factor: number, instant: boolean) {
    if ((phase !== 'active' && phase !== 'entering') || !Number.isFinite(factor) || factor <= 0) return
    targetDistance = clampInspectDistance(targetDistance * factor, activeMinDistance, activeMaxDistance)
    if (instant) {
      distance = targetDistance
    }
  }

  function tick(dtMs: number, reducedMotion: boolean): InspectTickResult | null {
    if (phase === 'idle') return null

    if (phase === 'entering') {
      if (reducedMotion || transitionDurationMs <= 0) {
        phase = 'active'
        azimuth = targetAzimuth
        polar = targetPolar
        distance = targetDistance
        return {
          phase,
          position: computeInspectCameraPosition(azimuth, polar, distance, positionOptions()),
          lookAt: inspectLimits.target,
          animating: false,
          justSettledExit: false,
        }
      }
      transitionElapsedMs += Math.max(0, dtMs)
      const progress = Math.min(1, transitionElapsedMs / transitionDurationMs)
      const eased = easeQuintic(progress)
      const toPos = computeInspectCameraPosition(targetAzimuth, targetPolar, targetDistance, positionOptions())
      if (progress >= 1) {
        phase = 'active'
        azimuth = targetAzimuth
        polar = targetPolar
        distance = targetDistance
        return {
          phase,
          position: toPos,
          lookAt: inspectLimits.target,
          animating: false,
          justSettledExit: false,
        }
      }
      return {
        phase,
        position: lerpVec3(fromPos, toPos, eased),
        lookAt: lerpVec3(fromLookAt, inspectLimits.target, eased),
        animating: true,
        justSettledExit: false,
      }
    }

    if (phase === 'exiting') {
      if (reducedMotion || transitionDurationMs <= 0) {
        phase = 'idle'
        returnPose = null
        return {
          phase,
          position: [...exitPos],
          lookAt: [...exitLookAt],
          animating: false,
          justSettledExit: true,
        }
      }
      transitionElapsedMs += Math.max(0, dtMs)
      const progress = Math.min(1, transitionElapsedMs / transitionDurationMs)
      const eased = easeQuintic(progress)
      if (progress >= 1) {
        phase = 'idle'
        returnPose = null
        return {
          phase,
          position: [...exitPos],
          lookAt: [...exitLookAt],
          animating: false,
          justSettledExit: true,
        }
      }
      return {
        phase,
        position: lerpVec3(fromPos, exitPos, eased),
        lookAt: lerpVec3(fromLookAt, exitLookAt, eased),
        animating: true,
        justSettledExit: false,
      }
    }

    // phase === 'active'
    if (reducedMotion) {
      azimuth = targetAzimuth
      polar = targetPolar
      distance = targetDistance
      return {
        phase,
        position: computeInspectCameraPosition(azimuth, polar, distance, positionOptions()),
        lookAt: inspectLimits.target,
        animating: false,
        justSettledExit: false,
      }
    }

    const da = targetAzimuth - azimuth
    const dp = targetPolar - polar
    const dd = targetDistance - distance
    const settled = Math.abs(da) < 1e-4 && Math.abs(dp) < 1e-4 && Math.abs(dd) < 1e-4
    if (settled) {
      azimuth = targetAzimuth
      polar = targetPolar
      distance = targetDistance
    } else {
      const k = 1 - Math.exp(-Math.max(0, dtMs) * inspectLimits.dampingRate)
      azimuth += da * k
      polar += dp * k
      distance += dd * k
    }

    return {
      phase,
      position: computeInspectCameraPosition(azimuth, polar, distance, positionOptions()),
      lookAt: inspectLimits.target,
      animating: !settled,
      justSettledExit: false,
    }
  }

  return {
    enter,
    exit,
    cancel,
    setViewport,
    orbit,
    zoom,
    tick,
    get phase() { return phase },
    get isInspecting() { return phase === 'entering' || phase === 'active' },
    get isEngaged() { return phase !== 'idle' },
    get returnPose() { return returnPose },
    get bounds() { return { minDistance: activeMinDistance, maxDistance: activeMaxDistance } },
    get angles() { return { azimuth, polar, distance, targetAzimuth, targetPolar, targetDistance } },
  }
}
