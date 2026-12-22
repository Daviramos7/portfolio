import { Box3, Color, Group, InstancedMesh, Matrix4, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, SpotLight, TorusGeometry } from 'three'
import type { Material } from 'three'
import type { Quality, QualityLevel } from '../../contracts/index.ts'
import type { Resources, Vec3 } from '../garage/resources.ts'
import { createPropModelLease } from '../garage/propModel.ts'
import type { PropModelLimits } from '../garage/propModel.ts'
import { parseTrackModel } from '../trackside/TrackModel.ts'
import { createDRF01 } from './DRF01.ts'

export type CarModelVariant = 'show' | 'leve'

// DRF-01 2026 GLBs (docs/production/ASSETS.md): authored at 1:1 real scale (5.60 x 1.90 x 0.99 m, origin at ground
// between axles, front along +X). Rotated -90 deg around Y so the nose faces +Z.
// Scaled to 1.05 (5.88 x 1.995 x 1.04 m) and recentered on the show-car plinth (z = +0.05; zShift = -0.118) so the
// car gains presence on 390/320 viewports while keeping 21 cm clearance on both ends of the 3.15 m inner plinth axis.
export const drf01Placement = {
  position: [0, 0, -0.118] as Vec3,
  rotationY: -Math.PI / 2,
  scale: 1.05,
  maxBytes: 2 * 1024 * 1024,
  fallbackDelayMs: 8000,
  variants: {
    show: {
      url: 'models/car/drf01-show-r3.glb',
      limits: { longest: [5.0, 6.2], triangles: 60000 } as PropModelLimits,
    },
    leve: {
      url: 'models/car/drf01-leve-r2.glb',
      limits: { longest: [5.0, 6.2], triangles: 5000 } as PropModelLimits,
    },
  },
} as const

// Wheel rim accent positions in GLB-local coordinates (front +X, up +Y, lateral +/-Z; 18" rim radius = 0.2286 m).
// Placed inside the tyre outer face (|z| = 0.95 m) so the footprint width stays untouched.
const rimAccentCoords: readonly Vec3[] = [
  [1.7, 0.355, -0.937],
  [1.7, 0.355, 0.937],
  [-1.7, 0.355, -0.933],
  [-1.7, 0.355, 0.933],
]

// Same policy as TrackModel / propModel: cache validated CPU bytes only; each renderer parses and owns its own graph.
// The show GLB is ~1.43 MB (above the 1 MiB prop/track cap), so DRF-01 uses its own bounded cache (2 MiB ceiling).
export function createCarModelByteCache(fetcher: typeof fetch = fetch, maxBytes: number = drf01Placement.maxBytes) {
  const pending = new Map<string, Promise<ArrayBuffer>>()
  return (url: string) => {
    let result = pending.get(url)
    if (!result) {
      result = fetcher(url).then(async response => {
        if (!response.ok) throw new Error('Car model HTTP ' + response.status)
        const bytes = await response.arrayBuffer(), header = new DataView(bytes)
        if (bytes.byteLength > maxBytes || bytes.byteLength < 20 || header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== bytes.byteLength)
          throw new Error('Invalid bounded car GLB')
        return bytes
      }).catch(error => { pending.delete(url); throw error })
      pending.set(url, result)
    }
    return result
  }
}

const defaultCarBytes = createCarModelByteCache()
export type CarModelDependencies = {
  bytes: (url: string) => Promise<ArrayBuffer>
  parse: (bytes: ArrayBuffer) => Promise<Group>
  fallbackDelayMs?: number
}

export function carVariantForQuality(quality: Quality, level: QualityLevel = quality === 'low' ? 'light' : 'max'): CarModelVariant {
  return quality === 'low' && level !== 'high' && level !== 'max' ? 'leve' : 'show'
}

function isDecalMaterial(material: Material) {
  return material.name === 'mat_livery_decals' || material.transparent
}

function createCarFinishMaterials(r: Resources) {
  // Clearcoat gloss over dark graphite body & carbon so curved panels catch workshop reflections instead of crushing
  // into a flat black silhouette on mobile, while leaving cyan #17a7b8 and white #f1f1ee livery stripes untouched.
  return {
    mat_body_matte: r.material(new MeshPhysicalMaterial({
      name: 'mat_body_matte',
      color: new Color('#22262d'),
      metalness: 0.12,
      roughness: 0.36,
      clearcoat: 0.92,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.45,
    })),
    mat_carbon: r.material(new MeshPhysicalMaterial({
      name: 'mat_carbon',
      color: new Color('#2b2f37'),
      metalness: 0.18,
      roughness: 0.34,
      clearcoat: 0.6,
      clearcoatRoughness: 0.2,
      envMapIntensity: 1.25,
    })),
    mat_rim_metal: r.material(new MeshStandardMaterial({
      name: 'mat_rim_metal',
      color: new Color('#5c6472'),
      metalness: 0.86,
      roughness: 0.25,
      envMapIntensity: 1.5,
    })),
    mat_tyre_rubber: r.material(new MeshStandardMaterial({
      name: 'mat_tyre_rubber',
      color: new Color('#202227'),
      metalness: 0,
      roughness: 0.78,
      envMapIntensity: 0.8,
    })),
    rimAccent: r.material(new MeshStandardMaterial({
      name: 'drf01-rim-accent',
      color: new Color('#17a7b8'),
      metalness: 0.12,
      roughness: 0.28,
      emissive: new Color('#17a7b8'),
      emissiveIntensity: 0.16,
      envMapIntensity: 1.1,
    })),
  }
}

export function createDRF01Assembly(r: Resources, dependencies: CarModelDependencies = { bytes: defaultCarBytes, parse: parseTrackModel }) {
  const root = new Group()
  root.name = 'DRF-01-assembly'
  const fallback = createDRF01(r)
  const keepFallbackDynamic = () => { fallback.traverse(object => { object.userData.dynamic = true }) }
  keepFallbackDynamic()
  const fallbackDelayMs = dependencies.fallbackDelayMs ?? drf01Placement.fallbackDelayMs

  const finish = createCarFinishMaterials(r)
  const rimAccentGeometry = r.geometry(new TorusGeometry(0.226, 0.0085, 6, 32))

  // Overhead showroom spotlight parented to the car group (castShadow = false: 0 extra draw calls / shadow passes).
  // Softly lifts the sculpted sidepod and wheel silhouette from above without blowing out the floor; off on 'light'.
  const showcaseLight = new SpotLight('#e4f0fa', 36, 8.5, Math.PI / 4.4, 0.84, 2)
  showcaseLight.name = 'drf01-showcase-spot'
  showcaseLight.position.set(1.35, 3.85, 1.45)
  showcaseLight.target.position.set(0, 0.32, 0.05)
  showcaseLight.castShadow = false
  showcaseLight.visible = true
  root.add(showcaseLight, showcaseLight.target)

  let desiredVariant: CarModelVariant | null = null
  let activeVariant: CarModelVariant | null = null
  let activeLease: ReturnType<typeof createPropModelLease> | null = null
  let activeRimAccents: InstancedMesh | null = null
  let pendingLease: ReturnType<typeof createPropModelLease> | null = null
  let base: string | null = null
  let disposed = false
  let inFlight: Promise<void> | null = null
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null

  function clearFallbackTimer() {
    if (fallbackTimer === null) return
    clearTimeout(fallbackTimer)
    fallbackTimer = null
  }

  function armFallbackTimer() {
    if (disposed || activeLease || fallback.parent || fallbackTimer !== null) return
    fallbackTimer = setTimeout(() => {
      fallbackTimer = null
      if (!disposed && !activeLease && !fallback.parent) root.add(fallback)
    }, fallbackDelayMs)
  }

  function createRimAccents() {
    const mesh = new InstancedMesh(rimAccentGeometry, finish.rimAccent, rimAccentCoords.length)
    mesh.name = 'drf01-rim-accents'
    mesh.castShadow = false
    mesh.receiveShadow = true
    mesh.userData.dynamic = true
    const matrix = new Matrix4()
    rimAccentCoords.forEach(([x, y, z], index) => {
      matrix.makeTranslation(x, y, z)
      mesh.setMatrixAt(index, matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
    return mesh
  }

  function applyFinishMaterial(material: Material): Material {
    if (material.name === 'mat_body_matte') return finish.mat_body_matte
    if (material.name === 'mat_carbon') return finish.mat_carbon
    if (material.name === 'mat_rim_metal') return finish.mat_rim_metal
    if (material.name === 'mat_tyre_rubber') return finish.mat_tyre_rubber
    return material
  }

  function prepareCarModel(model: Group, variant: CarModelVariant) {
    model.name = 'drf01-glb-' + variant
    model.position.set(...drf01Placement.position)
    model.rotation.set(0, drf01Placement.rotationY, 0)
    model.scale.setScalar(drf01Placement.scale)
    model.traverse(object => {
      object.userData.dynamic = true
      if (!(object instanceof Mesh)) return
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      const decal = materials.some(isDecalMaterial)
      object.castShadow = !decal
      object.receiveShadow = true
      if (decal) {
        for (const material of materials) {
          if (!isDecalMaterial(material)) continue
          material.depthWrite = false
          material.polygonOffset = true
          material.polygonOffsetFactor = -2
          material.polygonOffsetUnits = -2
        }
      } else if (Array.isArray(object.material)) {
        object.material = object.material.map(applyFinishMaterial)
      } else {
        object.material = applyFinishMaterial(object.material)
      }
    })
    const rimAccents = createRimAccents()
    model.add(rimAccents)
    model.updateMatrixWorld(true)
    const lowest = new Box3().setFromObject(model).min.y
    if (Number.isFinite(lowest) && Math.abs(lowest) > 1e-4) model.position.y -= lowest
    return { model, rimAccents }
  }

  function disposeRimAccents() {
    activeRimAccents?.removeFromParent()
    activeRimAccents?.dispose()
    activeRimAccents = null
  }

  function runLoad(from: string): Promise<void> {
    if (disposed) return Promise.resolve()
    const target = desiredVariant ?? 'show'
    if (target === activeVariant && activeLease?.status === 'loaded') return Promise.resolve()
    const spec = drf01Placement.variants[target]
    const lease = createPropModelLease(model => {
      clearFallbackTimer()
      const prepared = prepareCarModel(model, target)
      disposeRimAccents()
      activeLease?.dispose()
      fallback.removeFromParent()
      root.add(prepared.model)
      activeLease = lease
      activeRimAccents = prepared.rimAccents
      activeVariant = target
    }, spec.limits, dependencies)
    pendingLease = lease
    return lease.load(new URL(spec.url, from).href).then(() => {
      if (pendingLease === lease) pendingLease = null
      if (lease.status !== 'loaded') {
        clearFallbackTimer()
        lease.dispose()
        if (!disposed && !activeLease && !fallback.parent) root.add(fallback)
      }
      if (!disposed && base !== null) {
        const nextTarget = desiredVariant ?? 'show'
        if (nextTarget !== target && nextTarget !== activeVariant) return runLoad(base)
      }
    })
  }

  function sync() {
    if (disposed || base === null) return Promise.resolve()
    if (inFlight) return inFlight
    const task = runLoad(base).finally(() => { if (inFlight === task) inFlight = null })
    inFlight = task
    return task
  }

  return {
    root,
    fallback,
    keepFallbackDynamic,
    setQuality(quality: Quality, level?: QualityLevel) {
      desiredVariant = carVariantForQuality(quality, level)
      const effectiveLevel = level ?? (quality === 'low' ? 'light' : 'max')
      showcaseLight.visible = effectiveLevel !== 'light'
      return sync()
    },
    load(from = document.baseURI) {
      base = from
      armFallbackTimer()
      return sync()
    },
    dispose() {
      if (disposed) return
      disposed = true
      clearFallbackTimer()
      disposeRimAccents()
      pendingLease?.dispose()
      pendingLease = null
      activeLease?.dispose()
      activeLease = null
      activeVariant = null
    },
    get status() {
      if (disposed) return 'disposed' as const
      return pendingLease?.status ?? activeLease?.status ?? ('fallback' as const)
    },
    get variant() {
      return activeVariant
    },
  }
}
