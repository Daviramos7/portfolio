import { Group } from 'three'
import type { Resources, Vec3 } from './resources.ts'

/**
 * Room-local architectural closure for the front (+Z) end of the elevated workshop and rear backing
 * plates on freestanding signs/screens exposed during 360-degree DRF-01 inspection.
 *
 * All main shell pieces sit at z >= 7.8 (strictly behind all five approved zone cameras and well
 * behind the mobile garage camera at z = 9.6 and inspectLimits.maxZ = 9.5) and reuse only the
 * existing palette materials and unit cube/cylinder primitives so r.batch() merges them into the
 * existing static workshop batches without adding new textures.
 */
export const garageShellLayout = {
  frontWallZ: 11.35,
  frontInnerZ: 11.23,
  doorHalfWidth: 2.75,
  doorHeight: 3.45,
  sideExtensionStartZ: 7.8,
  extraTrussZ: 9.0,
} as const

export function createGarageShell(r: Resources, garage: Group) {
  const shell = new Group()
  shell.name = 'garage-enclosure-shell'
  const { black, carbon, light, metal, panel, polymer, accent, structure } = r.palette
  const { frontWallZ, frontInnerZ, doorHalfWidth, doorHeight, sideExtensionStartZ, extraTrussZ } = garageShellLayout

  // Full-width, full-height front wall sealed cleanly into floor (z <= 11.5), ceiling (y = 4.54..4.76)
  // and both side walls (inner faces x = +/-8.3).
  r.box(shell, [16.8, 4.68, .24], [0, 2.33, frontWallZ], panel).name = 'front-enclosure-wall'
  r.box(shell, [16.6, .18, .06], [0, .09, frontInnerZ - .02], carbon).name = 'front-wall-baseboard'
  r.box(shell, [16.6, .2, .14], [0, 4.5, frontInnerZ - .05], black).name = 'front-wall-cornice'

  // Continue side-wall trim, pilasters, cove lights, ceiling conduits and floor expansion joints
  // from their previous stop (~z 7..7.8) seamlessly into the front wall.
  const extLen = frontInnerZ - sideExtensionStartZ
  const extMidZ = sideExtensionStartZ + extLen * .5
  for (const side of [-1, 1] as const) {
    r.box(shell, [.04, .22, extLen], [side * 8.26, .55, extMidZ], accent)
    r.box(shell, [.045, .06, extLen], [side * 8.24, 3.4, extMidZ], metal)
    for (const z of [8, 10]) {
      r.box(shell, [.15, 4.5, .12], [side * 8.18, 2.25, z], metal)
    }
    r.box(shell, [.18, 4.5, .18], [side * 8.18, 2.25, frontInnerZ - .08], metal)
    for (const z of [8.7, 10.35]) {
      r.box(shell, [.1, .08, 1.5], [side * 8.05, 3.82, z], light)
    }
    // Side ceiling conduit continuation (existing conduit ends at z = 7) + ceiling hangers.
    r.rod(shell, [side * 7.6, 4.02, 7], [side * 7.6, 4.02, frontInnerZ], .13, metal)
    for (const z of [7, 9, 11]) {
      r.rod(shell, [side * 7.6, 4.03, z], [side * 7.6, 4.42, z], .02, metal)
    }
    // Longitudinal floor expansion joints continued from z = 7.5 to the front baseboard.
    r.box(shell, [.016, .005, frontInnerZ - 7.5], [side * 5.8, .001, 7.5 + (frontInnerZ - 7.5) * .5], black)
  }

  // Roof truss continuation at z = 9.0 (matching the 2.9 m spacing of -5.5, -2.6, 0.3, 3.2, 6.1)
  // plus front wall header beam at z = 11.1.
  r.box(shell, [16.7, .15, .15], [0, 4.32, extraTrussZ], structure)
  r.box(shell, [16.5, .1, .12], [0, 4.04, extraTrussZ], structure)
  for (let x = -7; x < 8; x += 2) {
    r.rod(shell, [x, 4.04, extraTrussZ], [x + 1.2, 4.32, extraTrussZ], .026, structure)
  }
  for (const side of [-1, 1] as const) {
    r.box(shell, [3.2, .09, .42], [side * 3.7, 3.95, extraTrussZ], black)
    r.box(shell, [2.95, .025, .28], [side * 3.7, 3.89, extraTrussZ], light)
  }
  r.box(shell, [16.6, .16, .16], [0, 4.32, frontInnerZ - .13], structure)

  // Central closed motorsport service bay roller-shutter door (paddock/corridor access side).
  const doorWidth = doorHalfWidth * 2
  const doorZ = frontInnerZ - .04
  for (const side of [-1, 1] as const) {
    r.box(shell, [.18, doorHeight + .17, .22], [side * (doorHalfWidth + .09), (doorHeight + .17) * .5, frontInnerZ - .09], structure)
  }
  r.box(shell, [doorWidth + .36, .22, .24], [0, doorHeight + .1, frontInnerZ - .1], structure)
  r.box(shell, [doorWidth, .36, .34], [0, doorHeight + .39, frontInnerZ - .15], carbon)
  r.box(shell, [doorWidth, .055, .04], [0, doorHeight + .23, frontInnerZ - .33], accent)
  r.box(shell, [doorWidth - .6, .045, .07], [0, doorHeight - .03, frontInnerZ - .23], light)
  r.box(shell, [doorWidth, doorHeight, .08], [0, doorHeight * .5, doorZ], polymer).name = 'front-bay-shutter'
  for (let i = 0; i < 11; i++) {
    const y = .24 + i * .3
    r.box(shell, [doorWidth - .02, .14, .045], [0, y, doorZ - .05], i % 2 === 0 ? structure : carbon)
  }
  r.box(shell, [doorWidth + .1, .012, .22], [0, .006, frontInnerZ - .15], metal)

  // Flanking front-wall bays: continuous red stripe, brushed upper rail, pilasters, recessed
  // acoustic panels and shallow technical service cabinets (front face z = 10.97, > 1.35 m behind
  // all zone and inspection cameras).
  const flankInnerX = doorHalfWidth + .18
  const flankOuterX = 8.18
  const flankWidth = flankOuterX - flankInnerX
  const flankMidX = (flankInnerX + flankOuterX) * .5
  for (const side of [-1, 1] as const) {
    r.box(shell, [flankWidth, .22, .04], [side * flankMidX, .55, frontInnerZ - .02], accent)
    r.box(shell, [flankWidth, .06, .045], [side * flankMidX, 3.4, frontInnerZ - .03], metal)
    r.box(shell, [.12, 4.5, .14], [side * 5.55, 2.25, frontInnerZ - .06], metal)

    // Inner bay recessed dark trim panel.
    const innerBayX = side * 4.22
    r.box(shell, [2.1, 1.55, .04], [innerBayX, 1.95, frontInnerZ - .02], carbon)
    r.box(shell, [1.96, 1.41, .025], [innerBayX, 1.95, frontInnerZ - .04], structure)
    r.box(shell, [1.96, .03, .035], [innerBayX, 1.95, frontInnerZ - .05], metal)

    // Outer bay shallow technical service cabinet with vertical conduit feeds.
    const cabX = side * 6.86
    r.box(shell, [1.85, 2.15, .26], [cabX, 1.075, frontInnerZ - .13], polymer)
    r.box(shell, [1.9, .06, .29], [cabX, 2.17, frontInnerZ - .14], metal)
    r.box(shell, [.035, 1.85, .03], [cabX, 1.08, frontInnerZ - .27], black)
    for (const dx of [-.14, .14]) {
      r.box(shell, [.03, .28, .04], [cabX + dx, 1.18, frontInnerZ - .28], metal)
    }
    for (const y of [1.92, 1.98, 2.04]) {
      r.box(shell, [1.45, .018, .02], [cabX, y, frontInnerZ - .27], metal)
    }
    for (const dx of [-.45, .45]) {
      r.rod(shell, [cabX + dx, 2.2, frontInnerZ - .11], [cabX + dx, 4.35, frontInnerZ - .11], .028, structure)
    }
  }

  // Finished backs for single-sided freestanding zone signs and recessed wall mounting cleats
  // behind side-wall stations. Inset from front faces with castShadow = false so existing zone
  // views and the sun shadow map stay untouched.
  const quietBox = (size: Vec3, position: Vec3, mat: typeof structure) => {
    const mesh = r.box(shell, size, position, mat)
    mesh.castShadow = false
    return mesh
  }
  quietBox([2.74, .64, .035], [-5.7, 3.03, -5.055], polymer) // telemetry sign back
  quietBox([2.74, .64, .035], [5.75, 3.03, -5.085], polymer) // pit-wall sign back
  quietBox([.035, .64, 2.74], [-7.685, 2.95, 2.1], polymer) // driver-profile sign back
  quietBox([.035, .64, 2.74], [7.695, 3.45, 1.9], polymer) // strategy-room sign back
  for (const y of [1.6, 2.7]) {
    quietBox([.32, .14, 1.6], [8.13, y, 1.9], structure) // strategy screen rear wall cleats
  }
  for (const y of [.8, 1.9]) {
    quietBox([.25, .14, 1.6], [-8.17, y, 2.1], structure) // driver-profile locker rear wall cleats
  }

  garage.add(shell)
  return shell
}
