// DRF-01 car inspection mode: unit checks (orbit bounds & obstacle clearance, aspect framing,
// polar lift, damping, reduced motion) and browser checks against preview on 127.0.0.1:5175
// (override via DRF_INSPECT_URL). Set DRF_CAR_INSPECT_CAPTURE_DIR to save v2 screenshots.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import {
  clampInspectDistance,
  clampInspectPolar,
  computeFitDistanceForBounds,
  computeInspectCameraPose,
  computeInspectCameraPosition,
  computeInspectDistanceBounds,
  createCarInspectController,
  defaultCarBounds,
  initialInspectPose,
  inspectLimits,
  inspectObstacles,
} from '../src/scene/camera/inspect.ts'
import { openBrowser } from './cdpBrowser.mjs'

const base = process.env.DRF_INSPECT_URL ?? 'http://127.0.0.1:5175/'
const captureDir = process.env.DRF_CAR_INSPECT_CAPTURE_DIR

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const insideBox = (p, box, eps = 1e-4) =>
  p[0] > box.min[0] + eps && p[0] < box.max[0] - eps &&
  p[1] > box.min[1] + eps && p[1] < box.max[1] - eps &&
  p[2] > box.min[2] + eps && p[2] < box.max[2] - eps

test('inspect orbit clamps polar/distance and keeps every pose clear of the car, floor, ceiling, walls and props', () => {
  assert.equal(clampInspectPolar(0), inspectLimits.minPolar)
  assert.equal(clampInspectPolar(Math.PI), inspectLimits.maxPolar)
  assert.equal(clampInspectDistance(0.5), inspectLimits.minDistance)
  assert.equal(clampInspectDistance(50), inspectLimits.maxDistance)

  // Real DRF-01 bounding box (room-local) with generous safety margin.
  const carKeepOut = { min: [-1.15, 0, -3.05], max: [1.15, 1.15, 3.15] }

  let checked = 0
  for (let ai = 0; ai < 72; ai++) {
    const azimuth = -Math.PI + (ai / 72) * Math.PI * 2
    for (let pi = 0; pi <= 20; pi++) {
      const polar = inspectLimits.minPolar + (pi / 20) * (inspectLimits.maxPolar - inspectLimits.minPolar)
      for (let di = 0; di <= 14; di++) {
        const distance = inspectLimits.minDistance + (di / 14) * (inspectLimits.maxDistance - inspectLimits.minDistance)
        const p = computeInspectCameraPosition(azimuth, polar, distance)
        checked++
        assert.ok(p.every(Number.isFinite), 'finite position')
        assert.ok(p[1] >= inspectLimits.floorY - 1e-4, `above floor: y=${p[1]}`)
        assert.ok(p[1] <= inspectLimits.ceilingY + 1e-4, `below ceiling lights: y=${p[1]}`)
        assert.ok(p[2] >= inspectLimits.minZ - 1e-4 && p[2] <= inspectLimits.maxZ + 1e-4, `within Z walls: z=${p[2]}`)
        assert.ok(Math.abs(p[0]) <= inspectLimits.maxAbsX + 1e-4, `within X walls: x=${p[0]}`)
        assert.equal(insideBox(p, carKeepOut), false, `outside DRF-01 box at [${p.map(n => n.toFixed(2))}]`)
        for (const [name, box] of Object.entries(inspectObstacles)) {
          assert.equal(insideBox(p, box), false, `clear of ${name} at [${p.map(n => n.toFixed(2))}]`)
        }
      }
    }
  }
  assert.equal(checked, 72 * 21 * 15)

  // Portrait-distance sweep (up to 12.2 m): polar lift keeps every pose inside room/props bounds.
  const portraitBounds390 = computeInspectDistanceBounds({ aspect: 390 / 844, fovDeg: 63, carBounds: defaultCarBounds })
  assert.ok(portraitBounds390.entryDistance > 10, `390x844 entry distance adapts to narrow FOV (${portraitBounds390.entryDistance})`)
  assert.ok(portraitBounds390.minDistance > inspectLimits.minDistance + 2, `390x844 min zoom adapts (${portraitBounds390.minDistance})`)

  for (let ai = 0; ai < 72; ai++) {
    const azimuth = -Math.PI + (ai / 72) * Math.PI * 2
    for (const polar of [0.85, 1.15, 1.32, 1.45]) {
      const resolved = computeInspectCameraPose(azimuth, polar, portraitBounds390.entryDistance, {
        minDistance: portraitBounds390.minDistance,
        maxDistance: portraitBounds390.maxDistance,
      })
      const p = resolved.position
      assert.ok(p[1] >= inspectLimits.floorY - 1e-4 && p[1] <= inspectLimits.ceilingY + 1e-4, `portrait Y in bounds: ${p[1]}`)
      assert.ok(p[2] >= inspectLimits.minZ - 1e-4 && p[2] <= inspectLimits.maxZ + 1e-4, `portrait Z in bounds: ${p[2]}`)
      assert.ok(Math.abs(p[0]) <= inspectLimits.maxAbsX + 1e-4, `portrait X in bounds: ${p[0]}`)
      assert.equal(insideBox(p, carKeepOut), false, 'portrait pose clears DRF-01')
      for (const [name, box] of Object.entries(inspectObstacles)) {
        assert.equal(insideBox(p, box), false, `portrait pose clears ${name}`)
      }
    }
  }

  // When hitting a side or rear wall at portrait distance, polar lifts (decreases) to gain clearance without clipping.
  const sidePose = computeInspectCameraPose(Math.PI / 2, 1.32, 10.6, { minDistance: 6, maxDistance: 12 })
  assert.ok(sidePose.polar < 1.32 - 0.1, `side wall lifts polar (${sidePose.polar})`)
  assert.ok(sidePose.position[0] <= inspectLimits.maxAbsX + 1e-4 && sidePose.position[1] <= inspectLimits.ceilingY + 1e-4)

  const rearPose = computeInspectCameraPose(Math.PI, 1.32, 10.6, { minDistance: 6, maxDistance: 12 })
  assert.ok(rearPose.polar < 1.32 - 0.1, `rear glass lifts polar (${rearPose.polar})`)
  assert.ok(rearPose.position[2] >= inspectLimits.minZ - 1e-4 && rearPose.position[1] <= inspectLimits.ceilingY + 1e-4)

  // Wide screens keep v1 framing (1440x900 and 844x390 unchanged).
  for (const vp of [{ aspect: 1440 / 900, fovDeg: 43 }, { aspect: 844 / 390, fovDeg: 43 }]) {
    const pose = initialInspectPose(vp)
    const bounds = computeInspectDistanceBounds(vp)
    assert.equal(pose.distance, 4.75)
    assert.equal(pose.azimuth, 0.62)
    assert.equal(pose.polar, 1.26)
    assert.equal(bounds.minDistance, inspectLimits.minDistance)
    assert.equal(bounds.maxDistance, inspectLimits.maxDistance)
  }

  // Portrait fit helper honors custom car bounds & margin.
  const d320 = computeFitDistanceForBounds(0.42, 1.32, 320 / 844, 74, defaultCarBounds, 0.1)
  assert.ok(d320 > 10 && d320 < 10.7, `320x844 fit distance (${d320})`)
})

test('inspect controller handles smooth transitions, damping, exact return pose and reduced motion cuts', () => {
  const savedReturn = {
    position: [4.8, 1.85, 7.05],
    lookAt: [0, 0.8, 0.15],
    zoneId: 'garage',
    projectId: null,
    mobileFrame: false,
  }

  // Normal motion: smooth entry, damped orbit/zoom, smooth exact return.
  const ctrl = createCarInspectController()
  const entered = ctrl.enter(savedReturn.position, savedReturn.lookAt, savedReturn, false, false)
  assert.equal(entered.phase, 'entering')
  assert.deepEqual(entered.position, savedReturn.position)

  const mid = ctrl.tick(inspectLimits.enterDurationMs / 2, false)
  assert.equal(mid.phase, 'entering')
  assert.equal(mid.animating, true)
  assert.ok(dist3(mid.position, savedReturn.position) > 0.5)

  const arrived = ctrl.tick(inspectLimits.enterDurationMs, false)
  assert.equal(arrived.phase, 'active')
  assert.equal(arrived.animating, false)
  const expectedInitial = initialInspectPose(false)
  assert.ok(dist3(arrived.position, computeInspectCameraPosition(expectedInitial.azimuth, expectedInitial.polar, expectedInitial.distance)) < 1e-6)
  assert.deepEqual(arrived.lookAt, inspectLimits.target)

  // Orbit and zoom clamp properly and settle via damping.
  ctrl.orbit(1.2, -5, false)
  ctrl.zoom(0.1, false)
  const damped = ctrl.tick(16, false)
  assert.equal(damped.animating, true)
  assert.ok(ctrl.angles.azimuth > expectedInitial.azimuth && ctrl.angles.azimuth < expectedInitial.azimuth + 1.2)
  assert.equal(ctrl.angles.targetPolar, inspectLimits.minPolar)
  assert.equal(ctrl.angles.targetDistance, inspectLimits.minDistance)
  let last = damped
  for (let i = 0; i < 200 && last.animating; i++) last = ctrl.tick(16, false)
  assert.equal(last.animating, false)

  // Exit returns smoothly to the exact saved pose.
  const exiting = ctrl.exit(last.position, last.lookAt, false)
  assert.equal(exiting.phase, 'exiting')
  const exitMid = ctrl.tick(inspectLimits.exitDurationMs / 2, false)
  assert.equal(exitMid.phase, 'exiting')
  assert.equal(exitMid.animating, true)
  const exitDone = ctrl.tick(inspectLimits.exitDurationMs, false)
  assert.equal(exitDone.phase, 'idle')
  assert.equal(exitDone.justSettledExit, true)
  assert.deepEqual(exitDone.position, savedReturn.position)
  assert.deepEqual(exitDone.lookAt, savedReturn.lookAt)

  // Reduced motion: direct cut in, zero inertia on orbit/zoom, direct cut out.
  const rm = createCarInspectController()
  const rmEnter = rm.enter(savedReturn.position, savedReturn.lookAt, savedReturn, false, true)
  assert.equal(rmEnter.phase, 'active')
  assert.ok(dist3(rmEnter.position, computeInspectCameraPosition(expectedInitial.azimuth, expectedInitial.polar, expectedInitial.distance)) < 1e-6)
  rm.orbit(0.8, 0.1, true)
  rm.zoom(0.85, true)
  const rmTick = rm.tick(16, true)
  assert.equal(rmTick.animating, false, 'no inertia under reduced motion')
  assert.equal(rm.angles.azimuth, rm.angles.targetAzimuth)
  assert.equal(rm.angles.distance, rm.angles.targetDistance)
  const rmExit = rm.exit(rmTick.position, rmTick.lookAt, true)
  assert.equal(rmExit.phase, 'idle')
  assert.deepEqual(rmExit.position, savedReturn.position)
  assert.deepEqual(rmExit.lookAt, savedReturn.lookAt)
})

test('DRF-01 inspection in browser: click, hover, orbit/zoom limits, Escape, button, history back, keyboard, reduced motion and mobile', { timeout: 240000 }, async () => {
  if (captureDir) await mkdir(captureDir, { recursive: true })
  const b = await openBrowser(base)

  const readCamera = () => b.evaluate(`(() => {
    const c = document.querySelector('.drf-scene__canvas')
    const parse = s => (s || '').split(',').map(Number)
    return {
      pos: parse(c?.dataset.sceneCameraPosition),
      target: parse(c?.dataset.sceneCameraTarget),
      phase: c?.dataset.sceneInspectPhase ?? 'idle',
      azimuth: Number(c?.dataset.sceneInspectAzimuth ?? 'NaN'),
      polar: Number(c?.dataset.sceneInspectPolar ?? 'NaN'),
      distance: Number(c?.dataset.sceneInspectDistance ?? 'NaN'),
      minDistance: Number(c?.dataset.sceneInspectMinDistance ?? 'NaN'),
      maxDistance: Number(c?.dataset.sceneInspectMaxDistance ?? 'NaN'),
      carNdc: c?.dataset.sceneInspectCarNdc ? JSON.parse(c.dataset.sceneInspectCarNdc) : [],
      cursor: c?.style.cursor ?? '',
      touchAction: c?.style.touchAction ?? '',
    }
  })()`)

  // Wait for the DRF-01 show/leve GLB or fallback and locate a clear click point on the car.
  const findCarPoint = () => b.evaluate(`(() => {
    const c = document.querySelector('.drf-scene__canvas')
    const r = c.getBoundingClientRect()
    return { x: Math.round(r.left + r.width * 0.50), y: Math.round(r.top + r.height * 0.56) }
  })()`)

  const mouse = (type, x, y, extra = {}) => b.command('Input.dispatchMouseEvent', {
    type, x, y, button: type === 'mouseMoved' ? 'none' : 'left',
    buttons: type === 'mousePressed' || extra.dragging ? 1 : 0,
    clickCount: type === 'mousePressed' || type === 'mouseReleased' ? 1 : 0,
    ...extra,
  })

  const drag = async (x0, y0, dx, dy, steps = 8) => {
    await mouse('mousePressed', x0, y0)
    for (let i = 1; i <= steps; i++) {
      await mouse('mouseMoved', x0 + (dx * i) / steps, y0 + (dy * i) / steps, { dragging: true })
      await b.frames()
    }
    await mouse('mouseReleased', x0 + dx, y0 + dy)
  }

  const waitSettledInspect = async () => {
    await b.waitFor(`document.querySelector('.drf-scene__canvas')?.dataset.sceneInspectPhase === 'active'`, 120)
    await new Promise(r => setTimeout(r, 450))
    await b.frames()
  }

  const waitIdle = async () => {
    await b.waitFor(`document.querySelector('.drf-scene__canvas')?.dataset.sceneInspectPhase === 'idle'`, 120)
    await b.frames()
  }

  const shot = async name => {
    if (!captureDir) return
    await b.frames()
    await writeFile(`${captureDir}/${name}.png`, Buffer.from(await b.screenshot(), 'base64'))
  }

  try {
    // 1. Desktop 1440x900 (full motion, PT): click car, orbit, zoom limits, Escape, button, history back, keyboard.
    await b.viewport(1440, 900, false)
    await b.load('/?lang=pt&mode=immersive#garage', { quality: 'high', reduced: false })
    await new Promise(r => setTimeout(r, 900))
    await b.frames()

    const beforeDesktop = await readCamera()
    assert.equal(beforeDesktop.phase, 'idle')

    const carPt = await findCarPoint()
    // Hover over DRF-01 sets pointer cursor.
    await mouse('mouseMoved', carPt.x, carPt.y)
    await b.frames()
    const hoverState = await readCamera()
    assert.equal(hoverState.cursor, 'pointer', 'hovering DRF-01 shows pointer cursor on desktop')

    // Click DRF-01 enters inspection with smooth transition.
    await mouse('mousePressed', carPt.x, carPt.y)
    await mouse('mouseReleased', carPt.x, carPt.y)
    await b.waitFor(`['entering','active'].includes(document.querySelector('.drf-scene__canvas')?.dataset.sceneInspectPhase)`, 60)
    await waitSettledInspect()

    const hudInspect = await b.evaluate(`(() => {
      const exitBtn = document.querySelector('#drf-car-inspect-exit')
      const hint = document.querySelector('#drf-car-inspect-hint')
      const r = exitBtn?.getBoundingClientRect()
      const hidden = sel => {
        const el = document.querySelector(sel)
        return !el || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      }
      const visibleHotspots = [...document.querySelectorAll('[data-scene-hotspot]')].filter(el => getComputedStyle(el).visibility !== 'hidden').length
      return {
        exitText: exitBtn?.textContent?.trim(),
        exitW: r?.width ?? 0,
        exitH: r?.height ?? 0,
        exitFocused: document.activeElement === exitBtn,
        hintText: hint?.textContent?.trim(),
        headerHidden: hidden('.drf-hud-header'),
        navHidden: hidden('.drf-hud-nav'),
        showcaseHidden: hidden('#drf-showcase'),
        visibleHotspots,
      }
    })()`)
    assert.equal(hudInspect.exitText, 'Voltar à garagem')
    assert.ok(hudInspect.exitW >= 44 && hudInspect.exitH >= 44, `exit button >= 44px (${hudInspect.exitW}x${hudInspect.exitH})`)
    assert.equal(hudInspect.exitFocused, true, 'focus moves to exit button on entering inspection')
    assert.equal(hudInspect.hintText, 'Arraste para girar · role para aproximar')
    assert.equal(hudInspect.headerHidden, true, 'header hidden during inspection')
    assert.equal(hudInspect.navHidden, true, 'zone nav hidden during inspection')
    assert.equal(hudInspect.showcaseHidden, true, 'showcase hidden during inspection')
    assert.equal(hudInspect.visibleHotspots, 0, '3D hotspot markers hidden during inspection')

    const inspectAngle1 = await readCamera()
    assert.equal(inspectAngle1.phase, 'active')
    assert.equal(inspectAngle1.touchAction, 'none')
    assert.ok(Math.abs(inspectAngle1.distance - 4.75) < 0.01, `1440x900 entry distance stays at v1 4.75 m (${inspectAngle1.distance})`)
    assert.ok(Math.abs(inspectAngle1.azimuth - 0.62) < 0.01, `1440x900 entry azimuth stays at v1 0.62 (${inspectAngle1.azimuth})`)
    assert.ok(Math.abs(inspectAngle1.polar - 1.26) < 0.01, `1440x900 entry polar stays at v1 1.26 (${inspectAngle1.polar})`)
    await shot('1440x900-01-inspecao-entrada')

    // Drag to rotate + wheel zoom in/out within bounds.
    await drag(720, 460, -240, -60)
    await b.command('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 460, deltaX: 0, deltaY: -4000 })
    await new Promise(r => setTimeout(r, 500))
    await b.frames()
    const inspectAngle2 = await readCamera()
    assert.ok(Math.abs(inspectAngle2.azimuth - inspectAngle1.azimuth) > 0.6, 'drag changes azimuth')
    assert.ok(inspectAngle2.polar >= inspectLimits.minPolar - 1e-3 && inspectAngle2.polar <= inspectLimits.maxPolar + 1e-3, 'polar stays clamped')
    assert.ok(Math.abs(inspectAngle2.distance - inspectLimits.minDistance) < 0.05, `zoom in clamps at minDistance (${inspectAngle2.distance})`)

    // Drag extreme upward + zoom out to test opposite bounds.
    await drag(720, 460, -320, 400)
    await b.command('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 460, deltaX: 0, deltaY: 6000 })
    await new Promise(r => setTimeout(r, 500))
    await b.frames()
    const inspectAngle3 = await readCamera()
    assert.ok(Math.abs(inspectAngle3.polar - inspectLimits.minPolar) < 0.05, `polar clamps at minPolar (${inspectAngle3.polar})`)
    assert.ok(Math.abs(inspectAngle3.distance - inspectLimits.maxDistance) < 0.05, `zoom out clamps at maxDistance (${inspectAngle3.distance})`)

    // Escape exits and restores exact original camera position & lookAt.
    await b.key('Escape')
    await waitIdle()
    const afterEscape = await readCamera()
    assert.ok(dist3(afterEscape.pos, beforeDesktop.pos) < 0.002, `Escape restores camera position (${afterEscape.pos} vs ${beforeDesktop.pos})`)
    assert.ok(dist3(afterEscape.target, beforeDesktop.target) < 0.002, `Escape restores camera target (${afterEscape.target} vs ${beforeDesktop.target})`)

    // Keyboard entry via HUD button "Inspecionar DRF-01", then exit via button restores focus to trigger & camera pose.
    const triggerCheck = await b.evaluate(`(() => {
      const btn = document.querySelector('#drf-car-inspect-trigger')
      const r = btn?.getBoundingClientRect()
      btn?.focus()
      return { text: btn?.textContent?.trim(), w: r?.width ?? 0, h: r?.height ?? 0, focused: document.activeElement === btn }
    })()`)
    assert.equal(triggerCheck.text, 'Inspecionar DRF-01')
    assert.ok(triggerCheck.w >= 44 && triggerCheck.h >= 44, 'HUD inspect button >= 44px')
    assert.equal(triggerCheck.focused, true)
    await b.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 })
    await b.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await waitSettledInspect()
    assert.equal(await b.evaluate(`document.activeElement?.id`), 'drf-car-inspect-exit', 'focus lands on exit button')
    await b.click('#drf-car-inspect-exit')
    await waitIdle()
    await b.waitFor(`document.activeElement?.id === 'drf-car-inspect-trigger'`, 40)
    const afterButton = await readCamera()
    assert.ok(dist3(afterButton.pos, beforeDesktop.pos) < 0.002, 'button exit restores exact camera position')
    assert.ok(dist3(afterButton.target, beforeDesktop.target) < 0.002, 'button exit restores exact camera target')

    // Browser Back button exits inspection without leaving the site.
    const urlBeforeBack = await b.evaluate('location.href')
    await b.click('#drf-car-inspect-trigger')
    await waitSettledInspect()
    await b.evaluate('history.back(); true')
    await waitIdle()
    assert.equal(await b.evaluate('location.href'), urlBeforeBack, 'browser back stays on the site')
    const afterBack = await readCamera()
    assert.ok(dist3(afterBack.pos, beforeDesktop.pos) < 0.002, 'browser back restores camera position')

    // 2. Reduced motion (1440x900, EN): instant entry without flight, EN labels, instant exit.
    await b.load('/?lang=en&mode=immersive#garage', { quality: 'high', reduced: true })
    await new Promise(r => setTimeout(r, 700))
    await b.frames()
    const beforeReduced = await readCamera()
    assert.equal(await b.evaluate(`document.querySelector('#drf-car-inspect-trigger')?.textContent?.trim()`), 'Inspect DRF-01')
    await b.click('#drf-car-inspect-trigger')
    await b.frames()
    const reducedEntered = await readCamera()
    assert.equal(reducedEntered.phase, 'active', 'reduced motion cuts straight to active (no entering flight)')
    assert.equal(await b.evaluate(`document.querySelector('#drf-car-inspect-exit')?.textContent?.trim()`), 'Back to garage')
    assert.equal(await b.evaluate(`document.querySelector('#drf-car-inspect-hint')?.textContent?.trim()`), 'Drag to rotate · scroll to zoom')
    await b.key('Escape')
    await b.frames()
    const reducedExited = await readCamera()
    assert.equal(reducedExited.phase, 'idle', 'reduced motion exits immediately without flight')
    assert.ok(dist3(reducedExited.pos, beforeReduced.pos) < 0.002, 'reduced motion exit restores position')

    // 3. Mobile portrait 390x844 and 320x844 (touch enabled): all 8 car bounding-box corners fit with margin,
    // touch hint copy, adapted min zoom, polar lift clearance, exact return & v2 prints.
    for (const [width, height, label] of [[390, 844, '390x844'], [320, 844, '320x844']]) {
      await b.viewport(width, height, true)
      await b.command('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
      await b.load(`/?lang=pt&mode=immersive&insp=${label}#garage`, { quality: 'high', reduced: false })
      await new Promise(r => setTimeout(r, 900))
      await b.frames()

      const mobileLayout = await b.evaluate(`(() => {
        const trigger = document.querySelector('#drf-car-inspect-trigger')?.getBoundingClientRect()
        const credit = document.querySelector('.drf-hud-credit')?.getBoundingClientRect()
        const header = document.querySelector('.drf-hud-header')?.getBoundingClientRect()
        const overlaps = (a, b) => !!a && !!b && a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5
        return {
          w: trigger?.width ?? 0,
          h: trigger?.height ?? 0,
          overlapsCredit: overlaps(trigger, credit),
          overlapsHeader: overlaps(trigger, header),
          overflowX: document.documentElement.scrollWidth > innerWidth,
        }
      })()`)
      assert.ok(mobileLayout.w >= 44 && mobileLayout.h >= 44, `${label} trigger >= 44px`)
      if (width >= 390) assert.equal(mobileLayout.overlapsCredit, false, `${label} trigger clears author credit`)
      assert.equal(mobileLayout.overlapsHeader, false, `${label} trigger clears header`)
      assert.equal(mobileLayout.overflowX, false, `${label} no horizontal overflow`)

      const beforeMobile = await readCamera()

      // Click/tap directly on DRF-01 in the scene.
      const pt = await findCarPoint()
      await mouse('mousePressed', pt.x, pt.y)
      await mouse('mouseReleased', pt.x, pt.y)
      await waitSettledInspect()
      const mAngle1 = await readCamera()
      assert.equal(mAngle1.touchAction, 'none', `${label} sets touch-action: none during inspection`)
      assert.equal(
        await b.evaluate(`document.querySelector('#drf-car-inspect-hint')?.textContent?.trim()`),
        'Arraste para girar · pinça para aproximar',
        `${label} shows touch hint in PT`,
      )
      assert.equal(mAngle1.carNdc.length, 8, `${label} reports all 8 projected car corners`)
      for (const [cx, cy, cz] of mAngle1.carNdc) {
        assert.ok(cz > -1 && cz < 1, `${label} car corner in front of camera (z=${cz})`)
        assert.ok(Math.abs(cx) <= 0.92, `${label} car corner fits horizontally with >=8% margin (x=${cx})`)
        assert.ok(Math.abs(cy) <= 0.92, `${label} car corner fits vertically with >=8% margin (y=${cy})`)
      }
      assert.ok(mAngle1.minDistance > 5.5, `${label} minDistance adapts to portrait aspect (${mAngle1.minDistance})`)
      await shot(`${label}-01-inspecao-entrada`)

      // Rotate to second angle + zoom in and verify min zoom clamps at portrait minDistance.
      await drag(Math.round(width * 0.5), Math.round(height * 0.5), Math.round(-width * 0.45), -35)
      await b.command('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Math.round(width * 0.5), y: Math.round(height * 0.5), deltaX: 0, deltaY: -4000 })
      await new Promise(r => setTimeout(r, 500))
      await b.frames()
      const mAngle2 = await readCamera()
      assert.ok(Math.abs(mAngle2.azimuth - mAngle1.azimuth) > 0.3, `${label} drag rotates car`)
      assert.ok(Math.abs(mAngle2.distance - mAngle1.minDistance) < 0.08, `${label} zoom-in clamps at portrait minDistance (${mAngle2.distance} vs ${mAngle1.minDistance})`)
      await shot(`${label}-02-inspecao-angulo-2`)

      // Rotate to third angle (higher, opposite side) + zoom out.
      await drag(Math.round(width * 0.5), Math.round(height * 0.5), Math.round(-width * 0.55), 140)
      await b.command('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Math.round(width * 0.5), y: Math.round(height * 0.5), deltaX: 0, deltaY: 2500 })
      await new Promise(r => setTimeout(r, 500))
      await b.frames()
      await shot(`${label}-03-inspecao-angulo-3`)

      // Exit via button and verify exact return.
      await b.click('#drf-car-inspect-exit')
      await waitIdle()
      const afterMobile = await readCamera()
      assert.ok(dist3(afterMobile.pos, beforeMobile.pos) < 0.002, `${label} restores camera position`)
      assert.ok(dist3(afterMobile.target, beforeMobile.target) < 0.002, `${label} restores camera target`)
    }

    // Verify touch hint in English at 390x844 (reduced motion for quick check).
    await b.viewport(390, 844, true)
    await b.command('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    await b.load('/?lang=en&mode=immersive&insp=390en#garage', { quality: 'high', reduced: true })
    await new Promise(r => setTimeout(r, 700))
    await b.frames()
    await b.click('#drf-car-inspect-trigger')
    await b.frames()
    assert.equal(
      await b.evaluate(`document.querySelector('#drf-car-inspect-hint')?.textContent?.trim()`),
      'Drag to rotate · pinch to zoom',
      '390x844 shows touch hint in EN',
    )
    await b.key('Escape')
    await b.frames()

    // 4. Mobile landscape 844x390 (touch enabled): entry pose stays identical to v1, touch hint, exact return & print.
    await b.viewport(844, 390, true)
    await b.command('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    await b.load('/?lang=pt&mode=immersive&insp=844x390#garage', { quality: 'high', reduced: false })
    await new Promise(r => setTimeout(r, 900))
    await b.frames()

    const landLayout = await b.evaluate(`(() => {
      const trigger = document.querySelector('#drf-car-inspect-trigger')?.getBoundingClientRect()
      const credit = document.querySelector('.drf-hud-credit')?.getBoundingClientRect()
      const header = document.querySelector('.drf-hud-header')?.getBoundingClientRect()
      const overlaps = (a, b) => !!a && !!b && a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5
      return {
        w: trigger?.width ?? 0,
        h: trigger?.height ?? 0,
        overlapsCredit: overlaps(trigger, credit),
        overlapsHeader: overlaps(trigger, header),
        overflowX: document.documentElement.scrollWidth > innerWidth,
      }
    })()`)
    assert.ok(landLayout.w >= 44 && landLayout.h >= 44, '844x390 trigger >= 44px')
    assert.equal(landLayout.overlapsCredit, false, '844x390 trigger clears author credit')
    assert.equal(landLayout.overlapsHeader, false, '844x390 trigger clears header')
    assert.equal(landLayout.overflowX, false, '844x390 no horizontal overflow')

    const beforeLandscape = await readCamera()
    const ptLand = await findCarPoint()
    await mouse('mousePressed', ptLand.x, ptLand.y)
    await mouse('mouseReleased', ptLand.x, ptLand.y)
    await waitSettledInspect()
    const landAngle1 = await readCamera()
    assert.equal(landAngle1.touchAction, 'none', '844x390 sets touch-action: none during inspection')
    assert.equal(
      await b.evaluate(`document.querySelector('#drf-car-inspect-hint')?.textContent?.trim()`),
      'Arraste para girar · pinça para aproximar',
      '844x390 shows touch hint in PT',
    )
    assert.ok(Math.abs(landAngle1.distance - 4.75) < 0.01, `844x390 entry distance stays at v1 4.75 m (${landAngle1.distance})`)
    assert.ok(Math.abs(landAngle1.azimuth - 0.62) < 0.01, `844x390 entry azimuth stays at v1 0.62 (${landAngle1.azimuth})`)
    assert.ok(Math.abs(landAngle1.polar - 1.26) < 0.01, `844x390 entry polar stays at v1 1.26 (${landAngle1.polar})`)
    await shot('844x390-01-inspecao-entrada')

    await drag(422, 195, -280, -35)
    await new Promise(r => setTimeout(r, 400))
    await b.frames()
    const landAngle2 = await readCamera()
    assert.ok(Math.abs(landAngle2.azimuth - landAngle1.azimuth) > 0.3, '844x390 drag rotates car')

    await b.click('#drf-car-inspect-exit')
    await waitIdle()
    const afterLandscape = await readCamera()
    assert.ok(dist3(afterLandscape.pos, beforeLandscape.pos) < 0.002, '844x390 restores camera position')
    assert.ok(dist3(afterLandscape.target, beforeLandscape.target) < 0.002, '844x390 restores camera target')

    assert.deepEqual(b.errors, [], 'no console or network errors')
  } finally {
    await b.close()
  }
})
