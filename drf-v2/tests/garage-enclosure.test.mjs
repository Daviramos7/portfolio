import test from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Group, Mesh, PerspectiveCamera, Raycaster, Vector2, Vector3 } from 'three'
import { createResources } from '../src/scene/garage/resources.ts'
import { createGarage } from '../src/scene/garage/Garage.ts'
import { facade } from '../src/scene/garage/facade.ts'
import { garageShellLayout } from '../src/scene/garage/garageShell.ts'
import { createPitLevel } from '../src/scene/garage/pitLevel.ts'
import { createTrackOpening } from '../src/scene/trackside/TrackOpening.ts'
import { createCircuit } from '../src/scene/trackside/circuit.ts'
import { createSkyline } from '../src/scene/trackside/skyline.ts'
import { framings, mobileFramings, roomElevation } from '../src/scene/camera/framing.ts'
import {
  computeInspectCameraPose,
  computeInspectDistanceBounds,
  defaultCarBounds,
  inspectLimits,
} from '../src/scene/camera/inspect.ts'

/**
 * Declared intentional openings where exterior scenery and sky/horizon haze are expected to be
 * visible from inside the elevated technical room. Every ray missing solid interior geometry must
 * pass through a declared opening; any other empty ray counts toward unintended void (budget <= 1%).
 */
export const intentionalOpenings = [
  {
    id: 'rear-glass-facade',
    description: 'Panoramic glass facade overlooking the pit lane, circuit straight, Recife fiction skyline and sky.',
    z: facade.z,
    halfWidth: facade.halfWidth,
    minY: facade.sill,
    maxY: facade.head,
  },
]

function hitsDeclaredOpening(originLocal, dirLocal) {
  for (const opening of intentionalOpenings) {
    if (dirLocal.z >= -1e-6) continue
    const t = (opening.z - originLocal.z) / dirLocal.z
    if (t <= 0) continue
    const x = originLocal.x + dirLocal.x * t
    const y = originLocal.y + dirLocal.y * t
    if (
      Math.abs(x) <= opening.halfWidth + 0.02 &&
      y >= opening.minY - 0.02 &&
      y <= opening.maxY + 0.02
    ) {
      return opening.id
    }
  }
  return null
}

test('inspection sweep (360 deg x 3 polars x 3 distances in 1440x900 and 390x844) keeps unintended void <= 1%', () => {
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
    baseURI: 'http://127.0.0.1:5175/',
  }
  const r = createResources()
  const room = new Group()
  room.position.y = roomElevation
  const built = createGarage(r)
  r.batch(built.garage)
  room.add(built.garage)

  const opening = createTrackOpening(r)
  r.batch(opening.track)
  const exterior = new Group()
  exterior.add(opening.track, createPitLevel(r), createCircuit(r), createSkyline(r))

  room.updateMatrixWorld(true)
  exterior.updateMatrixWorld(true)

  const interiorMeshes = []
  built.garage.traverse(obj => {
    if (!(obj instanceof Mesh) || !obj.visible) return
    if (obj.name === 'fake-glass-facade' || obj.name === 'fan-contact-shadow') return
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material
    if (mat?.transparent && mat.depthWrite === false) return
    interiorMeshes.push(obj)
  })
  // Test large structural surfaces (floor, wall/ceiling static batches) first for fast first-hit exit.
  const priorityMat = m => (m === r.palette.panel || m === r.palette.floor || m === r.palette.black || m === r.palette.structure ? 0 : 1)
  interiorMeshes.sort((a, b) => priorityMat(a.material) - priorityMat(b.material))

  const exteriorMeshes = []
  exterior.traverse(obj => {
    if (obj instanceof Mesh && obj.visible) exteriorMeshes.push(obj)
  })

  const raycaster = new Raycaster()
  raycaster.near = 0.1
  raycaster.far = 130
  const hitAny = meshes => {
    for (let i = 0; i < meshes.length; i++) {
      if (raycaster.intersectObject(meshes[i], false).length > 0) return true
    }
    return false
  }

  const ndc = new Vector2()
  const originLocal = new Vector3()
  const targetWorld = new Vector3(
    inspectLimits.target[0],
    inspectLimits.target[1] + roomElevation,
    inspectLimits.target[2],
  )
  const polars = [
    inspectLimits.minPolar,
    (inspectLimits.minPolar + inspectLimits.maxPolar) * 0.5,
    inspectLimits.maxPolar,
  ]
  const viewports = [
    { name: '1440x900', width: 1440, height: 900, fov: 43, cols: 16, rows: 10 },
    { name: '390x844', width: 390, height: 844, fov: 63, cols: 10, rows: 16 },
  ]

  let checkedPoses = 0
  let maxVoidFrac = 0
  let windowSkyRays = 0

  for (const vp of viewports) {
    const aspect = vp.width / vp.height
    const bounds = computeInspectDistanceBounds({ aspect, fovDeg: vp.fov, carBounds: defaultCarBounds })
    const distances = [
      bounds.minDistance,
      (bounds.minDistance + bounds.maxDistance) * 0.5,
      bounds.maxDistance,
    ]
    const cam = new PerspectiveCamera(vp.fov, aspect, 0.1, 130)

    for (const dist of distances) {
      for (const polar of polars) {
        for (let ai = 0; ai < 24; ai++) {
          const azDeg = ai * 15
          const resolved = computeInspectCameraPose((azDeg * Math.PI) / 180, polar, dist, {
            minDistance: bounds.minDistance,
            maxDistance: bounds.maxDistance,
            allowPolarLift: true,
          })
          cam.position.set(
            resolved.position[0],
            resolved.position[1] + roomElevation,
            resolved.position[2],
          )
          cam.lookAt(targetWorld)
          cam.updateMatrixWorld(true)
          originLocal.set(resolved.position[0], resolved.position[1], resolved.position[2])

          let total = 0
          let unintendedVoid = 0
          for (let row = 0; row < vp.rows; row++) {
            const yNdc = 1 - ((row + 0.5) / vp.rows) * 2
            for (let col = 0; col < vp.cols; col++) {
              const xNdc = ((col + 0.5) / vp.cols) * 2 - 1
              total++
              ndc.set(xNdc, yNdc)
              raycaster.setFromCamera(ndc, cam)
              if (hitAny(interiorMeshes)) continue
              if (hitsDeclaredOpening(originLocal, raycaster.ray.direction)) {
                if (!hitAny(exteriorMeshes)) windowSkyRays++
                continue
              }
              unintendedVoid++
            }
          }
          const voidFrac = unintendedVoid / total
          if (voidFrac > maxVoidFrac) maxVoidFrac = voidFrac
          assert.ok(
            voidFrac <= 0.01,
            `${vp.name} az=${azDeg}deg pol=${polar.toFixed(2)} d=${dist.toFixed(2)}m has unintended void ${(voidFrac * 100).toFixed(2)}% > 1%`,
          )
          checkedPoses++
        }
      }
    }
  }

  assert.equal(checkedPoses, 24 * 3 * 3 * 2, 'checked all 432 sweep poses across both viewports')
  assert.ok(maxVoidFrac <= 0.01, `max unintended void ${(maxVoidFrac * 100).toFixed(2)}% <= 1%`)
  assert.ok(windowSkyRays > 0, 'rear glass facade still exposes intentional exterior sky')
  r.dispose()
})

test('garage shell seals the front opening cleanly behind all approved cameras without adding textures', () => {
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
    baseURI: 'http://127.0.0.1:5175/',
  }
  const r = createResources()
  const { garage } = createGarage(r)
  garage.updateMatrixWorld(true)

  const shell = garage.getObjectByName('garage-enclosure-shell')
  assert.ok(shell, 'garage-enclosure-shell group exists')
  const frontWall = garage.getObjectByName('front-enclosure-wall')
  assert.ok(frontWall, 'front-enclosure-wall exists')
  const wallBox = new Box3().setFromObject(frontWall)
  assert.ok(wallBox.min.x <= -8.35 && wallBox.max.x >= 8.35, 'front wall spans full room width')
  assert.ok(wallBox.min.y <= 0 && wallBox.max.y >= 4.6, 'front wall spans floor to ceiling')

  // Front inner face stays well behind every approved zone camera and the inspection maxZ limit.
  assert.ok(garageShellLayout.frontInnerZ > inspectLimits.maxZ + 1.0)
  for (const views of [framings, mobileFramings]) {
    for (const [zone, framing] of Object.entries(views)) {
      assert.ok(
        framing.position[2] < garageShellLayout.frontInnerZ - 1.0,
        `${zone} camera z=${framing.position[2]} stays clear of front wall`,
      )
    }
  }

  r.dispose()
})
