import { ACESFilmicToneMapping, Box3, BoxGeometry, Color, DirectionalLight, Fog, Group, HemisphereLight, Mesh, MeshBasicMaterial, PCFShadowMap, PerspectiveCamera, PointLight, Raycaster, Scene, Vector2, Vector3, WebGLRenderer } from 'three'
import type { CatmullRomCurve3, Group as SceneGroup, WebGLRenderTarget } from 'three'
import type { ExperienceState, SceneEvent, SceneProps, SceneHandle, ZoneId } from '../contracts/index.ts'
import { createResources } from './garage/resources.ts'
import { createGarage } from './garage/Garage.ts'
import { buildCameraPath, cameraEase, framings, hotspotVolumes, mobileFramings, programmeFramings, roomElevation } from './camera/framing.ts'
import { carInspectCommandEvent, createCarInspectController, inspectLimits, notifyCarInspectState } from './camera/inspect.ts'
import type { CarInspectCommand, InspectCarBounds, InspectSource, InspectViewport, Vec3 } from './camera/inspect.ts'
import { createTrackOpening } from './trackside/TrackOpening.ts'
import { createPassScheduler, canSchedulePass } from './trackside/scheduler.ts'
import type { TracksideConfig } from './trackside/scheduler.ts'
import { createTrackPass } from './trackside/TrackPass.ts'
import { createTrackAudio } from './trackside/audio.ts'
import { createWorkshopEnvironment } from './garage/environment.ts'
import { tracksidePose } from './trackside/preparation.ts'
import { personalDetailLayout } from './garage/personalDetails.ts'
import { cappedFrameMs, createDprGovernor, type FrameCadence } from './dprGovernor.ts'
import { createPitLevel, pitLevelHiddenFrom, setPitLevelQuality } from './garage/pitLevel.ts'
import { createCircuit } from './trackside/circuit.ts'
import { createSkyline, setSkylineQuality } from './trackside/skyline.ts'
import { estimateTextureBytes } from './textureBytes.ts'
import { openShowcase, showcaseIdForEgg } from './showcase/showcaseCatalog.ts'
import { setBrushedAnisotropy } from './garage/surfaceFinish.ts'
import { reportsReduction, screenScale, sunShadowMapSize, textAnisotropyFor } from './qualityDetail.ts'

export function clampHeroTooltip(button: {left:number;top:number;width:number;height:number}, label: {width:number;height:number}, free: {left:number;top:number;right:number;bottom:number}) {
  const preferred=button.left+button.width+label.width<=free.right?button.left+button.width:button.left-label.width
  return {
    left:Math.max(free.left,Math.min(preferred,free.right-label.width)),
    top:Math.max(free.top,Math.min(button.top+(button.height-label.height)/2,free.bottom-label.height)),
    fits:label.width<=free.right-free.left&&label.height<=free.bottom-free.top,
  }
}

// M37: longest wait for parallel shader linking; past it the first frame is drawn the old, blocking way.
export const firstFrameCompileLimitMs = 8000

/**
 * M37: holds the first draw until every shader program is linked, so the driver links them in parallel instead of
 * blocking the main thread. `pass()` is asked by each animation frame; when it answers true the caller draws in that
 * same frame, so nothing can land between the check and the draw.
 * `compile` prepares the scene as it is now (already linked programs come from the cache) and settles when three.js
 * thinks they are ready; it returns null when the browser cannot link in parallel. `linked` checks all programs:
 * three.js only follows the last variant of a material shared by different kinds of mesh.
 */
export function createFirstFrameGate({ compile, linked, requestFrame, limitMs = firstFrameCompileLimitMs }: {
  compile: () => Promise<unknown> | null
  linked: () => boolean
  requestFrame: () => void
  limitMs?: number
}) {
  let phase: 'idle' | 'waiting' | 'open' = 'idle'
  let timer: ReturnType<typeof setTimeout> | null = null
  function open() {
    phase = 'open'
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  function settle(failed: boolean) {
    if (phase !== 'waiting') return
    if (failed) open(); else phase = 'idle'
    requestFrame()
  }
  return {
    pass() {
      if (phase !== 'idle') return phase === 'open'
      // One deadline for the whole wait, however many times the scene changes meanwhile.
      if (timer === null) timer = setTimeout(() => { open(); requestFrame() }, limitMs)
      phase = 'waiting'
      try {
        const compiling = compile()
        if (compiling) {
          compiling.then(() => settle(false), () => settle(true))
          if (!linked()) return false
        }
      } catch { /* The draw below compiles on its own; a real failure there is reported as today. */ }
      open()
      return true
    },
    dispose: open,
  }
}

type Transition = {
  sequence: number
  elapsedMs: number
  durationMs: number
  path: CatmullRomCurve3
  fromLookAt: Vector3
  toLookAt: Vector3
}
export type GarageRenderer = SceneHandle & {
  update: (state: ExperienceState, contentIndex: SceneProps['contentIndex']) => void
  /** M36: easter egg files wait while the entry screen covers the scene. */
  setEntryOpen: (open: boolean) => void
  dispose: () => void
}

export function createGarageRenderer(canvas: HTMLCanvasElement, onEvent: (event: SceneEvent) => void, config: TracksideConfig = {}): GarageRenderer {
  let renderer: WebGLRenderer | null = null
  let resizeObserver: ResizeObserver | null = null
  let propsChanged = () => {}
  let disposed = false, failed = false, ready = false
  let frameId: number | null = null
  let state: ExperienceState | null = null
  let transition: Transition | null = null
  let latestSequence = -1, settledSequence = -1
  let previousIndex: SceneProps['contentIndex'] | null = null
  let previousLocale: ExperienceState['locale'] | null = null
  let previousProject: string | null = null
  let environmentTarget: WebGLRenderTarget | null = null
  let lastTimestamp: number | null = null, lastRenderedAt = 0, loopRenderedAt: number | null = null, ambientTimeMs = 0
  let mobileFrame = false, invalidated = true
  // The first draw used to link every program synchronously (~4 s blocked on ANGLE/D3D11). Asked from render(), after
  // update() applied the final lights, shadow, quality and camera; environment and fog are set at creation.
  const firstFrame = createFirstFrameGate({
    compile: () => renderer?.extensions.has('KHR_parallel_shader_compile') ? renderer.compileAsync(scene, camera) : null,
    linked: () => (renderer?.info.programs ?? []).every(program => (program as unknown as { isReady: () => boolean }).isReady()),
    requestFrame: () => requestFrame(),
  })
  let renderedFrames = 0
  const dprGovernor = createDprGovernor(() => window.devicePixelRatio)
  const scheduler = createPassScheduler({ initialIntervalMs: [5000, 8000], ...config })
  const audio = createTrackAudio({ onUnavailable: () => onEvent({ type: 'AUDIO_STATUS', status: 'unavailable' }) })
  const audioForward = new Vector3()
  function publishAudio() {
    const snapshot = audio.diagnostics
    canvas.dataset.sceneAudioContext = snapshot.context
    canvas.dataset.sceneAudioAssets = String(snapshot.assets)
    canvas.dataset.sceneAudioPassStarts = String(snapshot.passStarts)
    canvas.dataset.sceneAudioPass = snapshot.passId ?? 'idle'
    canvas.dataset.sceneAudioVolume = String(snapshot.volume)
    canvas.dataset.sceneAudioBytes = String(snapshot.retainedBytes)
  }
  function requestAudioFromGesture() {
    return audio.requestAudioFromGesture().then(result => { publishAudio(); return result })
  }
  function muteAudio() { audio.muteAudio(); publishAudio() }
  function setAudioVolume(volume: number) { audio.setAudioVolume(volume); publishAudio() }
  let trackTimeMs = 0
  let pass: ReturnType<typeof createTrackPass> | null = null
  const resources = createResources(() => { if (!disposed) { invalidated = true; canvas.dataset.sceneScreenLayouts = JSON.stringify(garage?.screenLayouts ?? []); requestFrame() } })
  const scene = new Scene()
  // M16 4a: the technical room (garage, its lights, pick volumes and the camera) sits on the slab above the pit.
  // Framings stay room-local; only lookAt targets, audio and DOM anchors convert to world space.
  const room = new Group(); room.name = 'elevated-technical-room'; room.position.y = roomElevation
  room.updateMatrixWorld(true); scene.add(room)
  const worldLookAt = new Vector3(), listener = new Vector3()
  // Far plane past the fog's end: the race's entry and exit dissolve into fog instead of being clipped.
  const camera = new PerspectiveCamera(46, 1, .1, 130)
  const lookAt = new Vector3(...framings.garage.lookAt)
  const destination = new Vector3(), target = new Vector3()
  const sun = new DirectionalLight('#d8edff', 2)
  const workshopLight = new PointLight('#ffdfb8', 65, 12, 2)
  const benchLight = new PointLight('#ffe1bd', 28, 8, 2)
  const rimLight = new PointLight('#c5e7ff', 105, 16, 2)
  let garage: ReturnType<typeof createGarage> | null = null
  let reportedReduced = false
  let opening: ReturnType<typeof createTrackOpening> | null = null
  let pitLevel: SceneGroup | null = null, skyline: SceneGroup | null = null
  const raycaster = new Raycaster(), pointer = new Vector2()
  const pickVolumes: Mesh[] = []
  const availableZones = new Set<ZoneId>()
  const carInspect = createCarInspectController()
  const inspectPointers = new Map<number, { x: number; y: number }>()
  let inspectPinchDistance = 0
  const inspectSpread = () => { const [a, b] = [...inspectPointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y) }
  const carBox = new Box3(), carHit = new Vector3(), carCorner = new Vector3()

  function readCarRoomBounds(): InspectCarBounds | undefined {
    const carRoot = garage?.garage.getObjectByName('DRF-01-assembly')
    if (!carRoot) return undefined
    carBox.makeEmpty()
    carRoot.updateMatrixWorld(true)
    carRoot.traverse(object => {
      if (object instanceof Mesh && object.visible) carBox.expandByObject(object)
    })
    if (carBox.isEmpty()) return undefined
    return {
      min: [carBox.min.x, carBox.min.y - roomElevation, carBox.min.z],
      max: [carBox.max.x, carBox.max.y - roomElevation, carBox.max.z],
    }
  }
  function currentInspectViewport(): InspectViewport {
    return { aspect: camera.aspect, fovDeg: camera.fov, carBounds: readCarRoomBounds() }
  }

  function framingFor(zoneId: ZoneId, projectId: string | null, mobile: boolean) {
    return zoneId === 'garage' && projectId !== null
      ? programmeFramings[mobile ? 'mobile' : 'desktop']
      : (mobile ? mobileFramings : framings)[zoneId]
  }
  function cancelInspectAndNotify() {
    const wasInspecting = carInspect.isInspecting
    if (!carInspect.isEngaged) return
    carInspect.cancel()
    inspectPointers.clear()
    inspectPinchDistance = 0
    canvas.style.touchAction = ''
    canvas.style.cursor = ''
    canvas.dataset.sceneInspectPhase = 'idle'
    if (wasInspecting) notifyCarInspectState({ active: false, phase: 'idle' })
  }
  function enterCarInspect(source: InspectSource) {
    if (!active() || !ready || !state || state.panelOpen || carInspect.isInspecting) return
    const currentPos: Vec3 = [camera.position.x, camera.position.y, camera.position.z]
    const currentLookAt: Vec3 = [lookAt.x, lookAt.y, lookAt.z]
    const savedReturn = {
      position: (transition ? [destination.x, destination.y, destination.z] : currentPos) as Vec3,
      lookAt: (transition ? [target.x, target.y, target.z] : currentLookAt) as Vec3,
      zoneId: state.target.zoneId,
      projectId: state.target.projectId,
      mobileFrame,
    }
    transition = null
    const entered = carInspect.enter(currentPos, currentLookAt, savedReturn, currentInspectViewport(), state.reducedMotion)
    camera.position.set(...entered.position)
    lookAt.set(...entered.lookAt)
    canvas.style.touchAction = 'none'
    canvas.style.cursor = 'grab'
    canvas.dataset.sceneInspectPhase = entered.phase
    notifyCarInspectState({ active: true, phase: entered.phase, source })
    invalidated = true
    requestFrame()
  }
  function exitCarInspectNow(source: InspectSource) {
    if (!state || !carInspect.isInspecting) return
    inspectPointers.clear()
    inspectPinchDistance = 0
    canvas.style.touchAction = ''
    canvas.style.cursor = ''
    const saved = carInspect.returnPose
    const overrideReturn = saved && saved.mobileFrame !== mobileFrame
      ? framingFor(saved.zoneId, saved.projectId, mobileFrame)
      : undefined
    const exited = carInspect.exit(
      [camera.position.x, camera.position.y, camera.position.z],
      [lookAt.x, lookAt.y, lookAt.z],
      state.reducedMotion,
      overrideReturn,
    )
    if (!exited) return
    camera.position.set(...exited.position)
    lookAt.set(...exited.lookAt)
    canvas.dataset.sceneInspectPhase = exited.phase
    notifyCarInspectState({ active: false, phase: exited.phase, source })
    invalidated = true
    requestFrame()
  }
  function onInspectCommand(event: Event) {
    const detail = (event as CustomEvent<CarInspectCommand>).detail
    if (!detail) return
    if (detail.action === 'enter') enterCarInspect(detail.source ?? 'button')
    else if (detail.action === 'exit') exitCarInspectNow(detail.source ?? 'button')
    else if (detail.action === 'nudge' && carInspect.isInspecting && state) {
      if (detail.dAzimuth || detail.dPolar) carInspect.orbit(detail.dAzimuth ?? 0, detail.dPolar ?? 0, state.reducedMotion)
      if (detail.zoomFactor && detail.zoomFactor !== 1) carInspect.zoom(detail.zoomFactor, state.reducedMotion)
      invalidated = true
      requestFrame()
    }
  }
  function inspectPointerDown(event: PointerEvent) {
    if (!carInspect.isInspecting || !active()) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    canvas.setPointerCapture?.(event.pointerId)
    inspectPointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (inspectPointers.size === 2) inspectPinchDistance = inspectSpread()
    canvas.style.cursor = 'grabbing'
  }
  function inspectPointerMove(event: PointerEvent) {
    if (!carInspect.isInspecting || !active()) return
    const previous = inspectPointers.get(event.pointerId)
    if (!previous) return
    const next = { x: event.clientX, y: event.clientY }
    inspectPointers.set(event.pointerId, next)
    if (inspectPointers.size === 2) {
      const now = inspectSpread()
      if (inspectPinchDistance > 0 && now > 0) carInspect.zoom(inspectPinchDistance / now, Boolean(state?.reducedMotion))
      inspectPinchDistance = now
    } else {
      const dx = next.x - previous.x, dy = next.y - previous.y
      carInspect.orbit(-dx * inspectLimits.rotateSpeed, -dy * inspectLimits.rotateSpeed, Boolean(state?.reducedMotion))
    }
    invalidated = true
    requestFrame()
  }
  function inspectPointerUp(event: PointerEvent) {
    if (!inspectPointers.has(event.pointerId)) return
    inspectPointers.delete(event.pointerId)
    inspectPinchDistance = inspectPointers.size === 2 ? inspectSpread() : 0
    if (carInspect.isInspecting) canvas.style.cursor = inspectPointers.size > 0 ? 'grabbing' : 'grab'
  }
  function inspectWheel(event: WheelEvent) {
    if (!carInspect.isInspecting || !active()) return
    event.preventDefault()
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1
    carInspect.zoom(Math.exp(event.deltaY * scale * 0.001), Boolean(state?.reducedMotion))
    invalidated = true
    requestFrame()
  }
  function inspectTouchMove(event: TouchEvent) {
    if (carInspect.isInspecting) event.preventDefault()
  }

  function cancelFrame() {
    if (frameId !== null) cancelAnimationFrame(frameId)
    frameId = null
  }
  function dispose() {
    if (disposed) return
    disposed = true
    cancelFrame()
    firstFrame.dispose()
    transition = null
    lastTimestamp = null; loopRenderedAt = null
    resizeObserver?.disconnect()
    cancelInspectAndNotify()
    window.removeEventListener(carInspectCommandEvent, onInspectCommand)
    canvas.removeEventListener('webglcontextlost', contextLost)
    canvas.removeEventListener('click', selectHotspot)
    canvas.removeEventListener('pointermove', hoverHotspot)
    canvas.removeEventListener('pointerleave', clearHover)
    canvas.removeEventListener('pointerdown', inspectPointerDown)
    canvas.removeEventListener('pointermove', inspectPointerMove)
    canvas.removeEventListener('pointerup', inspectPointerUp)
    canvas.removeEventListener('pointercancel', inspectPointerUp)
    canvas.removeEventListener('wheel', inspectWheel)
    canvas.removeEventListener('touchmove', inspectTouchMove)
    canvas.style.touchAction = ''
    canvas.style.cursor = ''
    if (import.meta.env.DEV) delete (canvas as HTMLCanvasElement & { drfDebugTrackside?: unknown }).drfDebugTrackside
    scheduler.reset(); pass?.dispose(); garage?.disposeProps(); audio.dispose()
    opening?.restore()
    scene.environment = null
    environmentTarget?.dispose()
    scene.clear()
    sun.shadow.map?.dispose()
    renderer?.dispose()
    resources.dispose()
    renderer = null
  }
  function fail(status: 'unavailable' | 'error') {
    if (failed || disposed) return
    failed = true
    dispose()
    onEvent({ type: 'SCENE_STATUS', status })
  }
  function contextLost(event: Event) {
    event.preventDefault()
    // Terminal for this attempt. The Lead's boundary exposes manual retry.
    fail('unavailable')
  }
  function active() { return !disposed && !failed && state?.mode === 'immersive' && state.documentVisible }
  function ambientActive() { return active() && state?.ambientEnabled && !state.reducedMotion && !state.panelOpen }
  function pick(event: MouseEvent): ZoneId | null {
    if (!active() || !ready || state?.panelOpen) return null
    const bounds = canvas.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return null
    pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1, 1 - (event.clientY - bounds.top) / bounds.height * 2)
    raycaster.setFromCamera(pointer, camera)
    const hit = raycaster.intersectObjects(pickVolumes, false)[0]
    return hit ? hit.object.userData.zoneId as ZoneId : null
  }
  // Fila 25: an easter egg under the pointer opens the inspection showcase. Boxes, not triangles: a click or a
  // hover never walks the ~150k triangles of the props; nearest box wins, within reading distance of the camera.
  const eggBox = new Box3(), eggHit = new Vector3()
  function pickEgg(event: MouseEvent): string | null {
    if (!active() || !ready || state?.panelOpen || !garage) return null
    const bounds = canvas.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return null
    pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1, 1 - (event.clientY - bounds.top) / bounds.height * 2)
    raycaster.setFromCamera(pointer, camera)
    let best: string | null = null, nearest = 7
    for (const group of garage.easterEggRoot.children) {
      if (!group.visible || !group.name.startsWith('easter-egg-')) continue
      eggBox.setFromObject(group)
      if (eggBox.isEmpty() || !raycaster.ray.intersectBox(eggBox, eggHit)) continue
      const distance = eggHit.distanceTo(raycaster.ray.origin), id = showcaseIdForEgg(group.name.slice('easter-egg-'.length))
      if (id && distance < nearest) { nearest = distance; best = id }
    }
    return best
  }
  function pickCar(event: MouseEvent): boolean {
    if (!active() || !ready || state?.panelOpen || !garage || carInspect.isEngaged) return false
    const carRoot = garage.garage.getObjectByName('DRF-01-assembly')
    if (!carRoot) return false
    const bounds = canvas.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return false
    pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1, 1 - (event.clientY - bounds.top) / bounds.height * 2)
    raycaster.setFromCamera(pointer, camera)
    carBox.makeEmpty()
    carRoot.updateMatrixWorld(true)
    carRoot.traverse(object => {
      if (object instanceof Mesh && object.visible) carBox.expandByObject(object)
    })
    if (carBox.isEmpty() || !raycaster.ray.intersectBox(carBox, carHit)) return false
    return carHit.distanceTo(raycaster.ray.origin) < 16
  }
  function selectHotspot(event: MouseEvent) {
    if (carInspect.isEngaged) return
    const egg = pickEgg(event)
    if (egg) { openShowcase(egg); return }
    if (pickCar(event)) { enterCarInspect('canvas'); return }
    const zoneId = pick(event)
    if (zoneId && availableZones.has(zoneId)) onEvent({ type: 'SELECT_TARGET', target: { zoneId, projectId: null } })
  }
  function hoverHotspot(event: PointerEvent) {
    if (carInspect.isInspecting) { canvas.style.cursor = inspectPointers.size > 0 ? 'grabbing' : 'grab'; return }
    canvas.style.cursor = pickEgg(event) || pickCar(event) || pick(event) ? 'pointer' : ''
  }
  function clearHover() { if (!carInspect.isInspecting) canvas.style.cursor = '' }

  function resize() {
    if (!renderer || !state || !active()) return
    invalidated = true
    const width = canvas.clientWidth, height = canvas.clientHeight
    if (width < 1 || height < 1) return
    dprGovernor.setLevel(state.qualityLevel)
    dprGovernor.setQuality(state.quality)
    dprGovernor.interrupt()
    const dpr = dprGovernor.dpr
    renderer.setPixelRatio(dpr)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.fov = camera.aspect < .42 ? 74 : camera.aspect < 1 ? 63 : 43
    const nextMobile = camera.aspect < 1
    garage?.setMobile(nextMobile)
    if (nextMobile !== mobileFrame) {
      mobileFrame = nextMobile
      if (!carInspect.isEngaged) moveCamera(!ready || state.reducedMotion)
    }
    if (carInspect.isEngaged) carInspect.setViewport(currentInspectViewport(), Boolean(state.reducedMotion))
    camera.updateProjectionMatrix()
    canvas.dataset.sceneDpr = String(dpr)
    canvas.dataset.sceneDprState = dprGovernor.state
    requestFrame()
  }
  function render(nowMs: number) {
    frameId = null
    if (!renderer || !state || !active()) return
    if (!firstFrame.pass()) return
    try {
      // This RAF timestamp is the only future Trackside monotonic clock as well.
      const delta = lastTimestamp === null ? 0 : Math.max(0, Math.min(100, nowMs - lastTimestamp))
      lastTimestamp = nowMs
      trackTimeMs += delta
      const inspectStep = carInspect.tick(delta, state.reducedMotion)
      if (inspectStep) {
        camera.position.set(...inspectStep.position)
        lookAt.set(...inspectStep.lookAt)
      }
      const inspectAnimating = Boolean(inspectStep?.animating)
      const inspectTraveling = carInspect.phase === 'entering' || carInspect.phase === 'exiting'
      const current = transition
      if (current && current.sequence === state.navigationSeq) {
        current.elapsedMs += delta
        const progress = Math.min(1, current.elapsedMs / current.durationMs)
        const eased = cameraEase(progress)
        camera.position.copy(current.path.getPointAt(eased))
        lookAt.lerpVectors(current.fromLookAt, current.toLookAt, eased)
        if (progress >= 1) transition = null
      }
      const eligible = canSchedulePass(state, ready && !transition && !inspectTraveling && settledSequence === state.navigationSeq)
      const snapshot = scheduler.tick(trackTimeMs, state, ready && !transition && !inspectTraveling && settledSequence === state.navigationSeq)
      pass?.update(snapshot.event, snapshot.progress, snapshot.visual)
      camera.getWorldDirection(audioForward)
      const audioPosition = snapshot.event ? tracksidePose(snapshot.event, snapshot.progress).position : [0, 0, 0]
      audio.updatePass(snapshot.event, snapshot.progress, snapshot.started,
        audioPosition,
        camera.getWorldPosition(listener).toArray(), audioForward.toArray())
      publishAudio()
      canvas.dataset.sceneReducedMotion = String(state.reducedMotion)
      canvas.dataset.sceneAmbientEnabled = String(state.ambientEnabled)
      canvas.dataset.scenePassX = pass?.vehicle.position.x.toFixed(3) ?? '0'
      canvas.dataset.scenePassZ = pass?.vehicle.position.z.toFixed(3) ?? '0'
      canvas.dataset.scenePass = snapshot.event?.id ?? 'idle'
      canvas.dataset.scenePassProgress = snapshot.event ? snapshot.progress.toFixed(4) : '0'
      canvas.dataset.scenePassVisual = String(Boolean(snapshot.event && snapshot.visual))
      canvas.dataset.scenePassNextMs = String(snapshot.nextMs ?? '')
      canvas.dataset.sceneClockMs = String(Math.round(trackTimeMs))
      canvas.dataset.sceneTrackModel = pass?.modelStatus ?? 'fallback'
      canvas.dataset.sceneHandgripModel = garage?.handgripStatus ?? 'fallback'
      if (garage) canvas.dataset.sceneEasterEggs = Object.values(garage.easterEggStatus).filter(status => status === 'loaded').length.toString()
      const animate = ambientActive()
      if (animate) { ambientTimeMs += delta; garage?.updateAmbient(ambientTimeMs, camera) }
      if (!invalidated && ready && !current && !inspectAnimating && !animate && eligible && state.reducedMotion) { loopRenderedAt = null; requestFrame(); return }
      // Idle ambience is capped at 30 rendered fps; camera travel retains native pacing.
      const cadence: FrameCadence = !current && !inspectAnimating && ready && (animate || eligible) ? 'capped' : 'native'
      if (cadence === 'capped' && nowMs - lastRenderedAt < cappedFrameMs) { requestFrame(); return }
      // Only rendered frames of one continuous loop measure pacing; a restarted loop has no interval yet.
      if (loopRenderedAt !== null && dprGovernor.sample(nowMs - loopRenderedAt, cadence)) resize()
      canvas.dataset.sceneDprState = dprGovernor.state
      const reduced = reportsReduction(state.qualityLevel) && dprGovernor.state !== 'full'
      if (reduced !== state.qualityReduced && reduced !== reportedReduced) { reportedReduced = reduced; onEvent({ type: 'QUALITY_REDUCED', reduced }) }
      loopRenderedAt = nowMs
      camera.lookAt(room.localToWorld(worldLookAt.copy(lookAt)))
      if (pitLevel) pitLevel.visible = !pitLevelHiddenFrom(camera.position)
      renderer.render(scene, camera)
      canvas.dataset.sceneRenderedFrames = String(++renderedFrames)
      canvas.dataset.sceneFrameTimestamp = nowMs.toFixed(3)
      canvas.dataset.sceneScreenUploads = String(garage?.screenUploads ?? 0)
      invalidated = false
      lastRenderedAt = nowMs
      canvas.dataset.sceneDrawCalls = String(renderer.info.render.calls)
      canvas.dataset.sceneTriangles = String(renderer.info.render.triangles)
      canvas.dataset.sceneGeometryCount = String(renderer.info.memory.geometries)
      canvas.dataset.sceneTextureCount = String(renderer.info.memory.textures)
      // Evidence only: estimated GPU bytes of the scene-owned textures that were actually uploaded.
      if (import.meta.env.DEV) { const gpu = renderer.properties; canvas.dataset.sceneTextureBytes = String(estimateTextureBytes(scene, map => gpu.has(map) && Boolean((gpu.get(map) as { __webglTexture?: unknown }).__webglTexture)).bytes) }
      canvas.dataset.sceneCameraQuaternion = camera.quaternion.toArray().map(n => n.toFixed(5)).join(',')
      canvas.dataset.sceneCameraPosition = camera.position.toArray().map(n => n.toFixed(4)).join(',')
      canvas.dataset.sceneCameraTarget = lookAt.toArray().map(n => n.toFixed(4)).join(',')
      canvas.dataset.sceneInspectPhase = carInspect.phase
      if (carInspect.isInspecting) {
        const { azimuth, polar, distance } = carInspect.angles
        const { minDistance, maxDistance } = carInspect.bounds
        canvas.dataset.sceneInspectAzimuth = azimuth.toFixed(4)
        canvas.dataset.sceneInspectPolar = polar.toFixed(4)
        canvas.dataset.sceneInspectDistance = distance.toFixed(4)
        canvas.dataset.sceneInspectMinDistance = minDistance.toFixed(4)
        canvas.dataset.sceneInspectMaxDistance = maxDistance.toFixed(4)
        const bounds = readCarRoomBounds()
        if (bounds) {
          const corners: [number, number, number][] = []
          for (const x of [bounds.min[0], bounds.max[0]])
            for (const y of [bounds.min[1], bounds.max[1]])
              for (const z of [bounds.min[2], bounds.max[2]]) {
                carCorner.set(x, y, z)
                room.localToWorld(carCorner).project(camera)
                corners.push([Number(carCorner.x.toFixed(4)), Number(carCorner.y.toFixed(4)), Number(carCorner.z.toFixed(4))])
              }
          canvas.dataset.sceneInspectCarNdc = JSON.stringify(corners)
        } else {
          delete canvas.dataset.sceneInspectCarNdc
        }
      } else {
        delete canvas.dataset.sceneInspectAzimuth
        delete canvas.dataset.sceneInspectPolar
        delete canvas.dataset.sceneInspectDistance
        delete canvas.dataset.sceneInspectMinDistance
        delete canvas.dataset.sceneInspectMaxDistance
        delete canvas.dataset.sceneInspectCarNdc
      }
      canvas.dataset.sceneAmbient = animate ? 'running' : 'paused'
      canvas.dataset.sceneAmbientMs = String(Math.round(ambientTimeMs))
      // Local scene-owned anchors only: never scroll, focus or move the UI's panels.
      const projected = new Vector3()
      for (const [id, volume] of Object.entries(hotspotVolumes)) {
        const button = canvas.parentElement?.parentElement?.querySelector<HTMLElement>('[data-scene-hotspot="' + id + '"]')
        if (!button) continue
        const heroGarage=id==='garage'&&state.target.zoneId==='garage'&&state.target.projectId===null
        if(id==='garage')button.dataset.sceneHeroAnchor=String(heroGarage)
        const rec=heroGarage?personalDetailLayout.find(detail=>detail.id==='rec-pe'):undefined
        // M29: keep marker 02 on the top bezel of the Telemetry monitor above "Auditoria", aligned with 04/05 and clear of the garage raycast pick point.
        const telemetryAnchor=id==='telemetry'?([-5.32,2.6,-4.95] as const):undefined
        projected.set(...(rec?.position??telemetryAnchor??volume.anchor))
        if(rec)projected.x+=1.15 // beside the authored plaque, not over its lettering
        room.localToWorld(projected).project(camera)
        const inside = !carInspect.isEngaged && projected.z > -1 && projected.z < 1 && Math.abs(projected.x) < .88 && Math.abs(projected.y) < .76
        button.style.visibility = inside ? '' : 'hidden'
        button.style.left = ((projected.x + 1) * 50) + '%'
        button.style.top = ((1 - projected.y) * 50) + '%'
        const label = button.querySelector<HTMLElement>('.drf-scene__hotspot-label')
        if (label && inside) {
          const bounds = button.getBoundingClientRect(), stage = canvas.getBoundingClientRect()
          const labelWidth = label.getBoundingClientRect().width, left = bounds.left - stage.left
          const preferred = left + bounds.width + labelWidth <= stage.width - 8 ? bounds.width : -labelWidth
          const offset = Math.max(8 - left, Math.min(preferred, stage.width - 8 - left - labelWidth))
          button.style.setProperty('--scene-label-offset', offset + 'px')
          if(heroGarage){
            const header=document.querySelector('.drf-hud-header')?.getBoundingClientRect()
            const showcase=document.querySelector('.drf-showcase')?.getBoundingClientRect()
            const free={left:stage.left+8,right:stage.right-8,top:Math.max(stage.top,header?.bottom??stage.top)+8,bottom:Math.min(stage.bottom,showcase?.top??stage.bottom)-8}
            const placed=clampHeroTooltip(bounds,label.getBoundingClientRect(),free)
            button.style.setProperty('--scene-label-offset',(placed.left-bounds.left)+'px')
            button.style.setProperty('--scene-label-top',(placed.top-bounds.top)+'px')
            button.style.setProperty('--scene-label-shift','0%')
          }else{
            button.style.removeProperty('--scene-label-top');button.style.removeProperty('--scene-label-shift')
          }
        }
      }
      if (!ready) {
        ready = true
        onEvent({ type: 'SCENE_STATUS', status: 'ready' })
      }
      if (!transition && settledSequence !== state.navigationSeq) {
        settledSequence = state.navigationSeq
        canvas.dataset.sceneCameraSeq = String(settledSequence)
        onEvent({ type: 'CAMERA_SETTLED', navigationSeq: settledSequence })
      }
      if (transition || inspectAnimating || animate || eligible) requestFrame()
      else { lastTimestamp = null; loopRenderedAt = null; dprGovernor.interrupt() }
    } catch { fail('error') }
  }
  function requestFrame() {
    if (frameId === null && active()) frameId = requestAnimationFrame(render)
  }
  function moveCamera(instant: boolean) {
    if (!state) return
    const framing = state.target.zoneId === 'garage' && state.target.projectId !== null
      ? programmeFramings[mobileFrame ? 'mobile' : 'desktop']
      : (mobileFrame ? mobileFramings : framings)[state.target.zoneId]
    destination.set(...framing.position); target.set(...framing.lookAt)
    if (instant) { transition = null; camera.position.copy(destination); lookAt.copy(target) }
    else if (camera.position.distanceTo(destination) < .02 && lookAt.distanceTo(target) < .02) transition = null
    else transition = { sequence: state.navigationSeq, elapsedMs: 0,
      ...buildCameraPath(camera.position, destination), fromLookAt: lookAt.clone(), toLookAt: target.clone() }
  }

  if (import.meta.env.DEV) {
    (canvas as HTMLCanvasElement & { drfDebugTrackside?: unknown }).drfDebugTrackside = { audio: () => audio.diagnostics,
      solo: (layer: 'ventilation' | 'workshop' | 'pass' | null) => audio.debugSolo(layer),
      // Evidence only (world coordinates): looks at the exterior from outside the room. Never shipped.
      view: (position: readonly [number, number, number], target: readonly [number, number, number]) => {
        transition = null; camera.position.set(position[0], position[1] - roomElevation, position[2])
        lookAt.set(target[0], target[1] - roomElevation, target[2]); invalidated = true; requestFrame(); return true
      },
      trigger: (direction: 'left-to-right' | 'right-to-left' = 'left-to-right') => {
      if (!state || state.reducedMotion || !canSchedulePass(state, ready && !transition && settledSequence === state.navigationSeq)) return false
      if (!scheduler.requestSoon(trackTimeMs, direction)) return false
      requestFrame(); return true
    } }
  }
  onEvent({ type: 'SCENE_STATUS', status: 'loading' })
  try {
    // Check actual WebGL2 availability without letting Three log a thrown creation error.
    // Native multisampling also smooths the thin workshop structure at DPR 1.
    // The quality policy (dprGovernor) caps both at 1.5; low falls back to 1 under sustained load.
    const msaa = true
    const context = canvas.getContext('webgl2', { alpha: false, antialias: msaa, powerPreference: 'low-power' })
    if (!context) {
      fail('unavailable')
      return { update: () => {}, setEntryOpen: () => {}, dispose, requestAudioFromGesture, muteAudio, setAudioVolume }
    }
    window.addEventListener(carInspectCommandEvent, onInspectCommand)
    canvas.addEventListener('webglcontextlost', contextLost)
    canvas.addEventListener('click', selectHotspot)
    canvas.addEventListener('pointermove', hoverHotspot)
    canvas.addEventListener('pointerleave', clearHover)
    canvas.addEventListener('pointerdown', inspectPointerDown)
    canvas.addEventListener('pointermove', inspectPointerMove)
    canvas.addEventListener('pointerup', inspectPointerUp)
    canvas.addEventListener('pointercancel', inspectPointerUp)
    canvas.addEventListener('wheel', inspectWheel, { passive: false })
    canvas.addEventListener('touchmove', inspectTouchMove, { passive: false })
    renderer = new WebGLRenderer({ canvas, context, antialias: msaa, alpha: false })
    canvas.dataset.sceneMsaa = String(context.getContextAttributes()?.antialias ?? false)
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.05
    renderer.shadowMap.type = PCFShadowMap
    scene.background = new Color('#a6bdc9')
    // M16 4a: pushed back so the straight at z -52 (≈ 60 m from the room) reads through light haze.
    scene.fog = new Fog('#a6bdc9', 50, 125)
    environmentTarget = createWorkshopEnvironment(renderer)
    scene.environment = environmentTarget.texture
    scene.environmentIntensity = .55
    scene.add(new HemisphereLight('#b4c5de', '#28202a', .4))
    sun.position.set(1.5, 6, -12)
    sun.target.position.set(0, .5, 0); room.add(sun.target)
    sun.shadow.intensity = .45
    sun.castShadow = true
    sun.shadow.mapSize.set(1024, 1024)
    Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 30 })
    sun.shadow.bias = -.0005
    sun.shadow.normalBias = .04
    room.add(sun)
    workshopLight.position.set(-3.25, 1.6, 1.5)
    benchLight.position.set(-6.2, 2.5, -2.8)
    rimLight.position.set(2.6, 2.6, -3.5)
    room.add(workshopLight, benchLight, rimLight)
    // Applied before the garage builds its canvas text, so first upload already uses it (the first update applies the level).
    const textAnisotropy = textAnisotropyFor('auto', renderer.capabilities.getMaxAnisotropy())
    resources.setTextAnisotropy(textAnisotropy); canvas.dataset.sceneTextAnisotropy = String(textAnisotropy)
    garage = createGarage(resources)
    opening = createTrackOpening(resources)
    pass = createTrackPass(resources, opening)
    scene.add(pass.vehicle)
    void pass.load().then(()=>{if(!disposed){invalidated=true;requestFrame()}})
    resources.batch(garage.garage)
    // Optional prop models arrive after the static batches; the procedural stand-ins cover the wait and any failure.
    // M16 fila 19: deferred past the first frame (rAF, then a fresh task) so start-up stays one task shorter.
    const props = garage
    // New casters (helmet stand, scarf) and late models refresh the manual shadow map once when they land.
    propsChanged = () => { if (disposed || !renderer) return; if (state?.quality === 'balanced') renderer.shadowMap.needsUpdate = true; invalidated = true; requestFrame() }
    requestAnimationFrame(()=>setTimeout(()=>{if(disposed)return;const loading=props.loadProps();propsChanged();void loading.then(propsChanged)},0))
    resources.batch(opening.track)
    // M16 4b: boxes, circuit dressing and horizon are built instanced/merged, so they skip the generic batcher.
    pitLevel = createPitLevel(resources); skyline = createSkyline(resources)
    room.add(garage.garage, opening.anchors)
    scene.add(opening.track, pitLevel, createCircuit(resources), skyline)
    canvas.dataset.sceneRoomElevation = String(roomElevation)
    const pickShape = resources.geometry(new BoxGeometry(1, 1, 1))
    const pickMaterial = resources.material(new MeshBasicMaterial({ visible: false }))
    for (const [zoneId, volume] of Object.entries(hotspotVolumes)) {
      const mesh = new Mesh(pickShape, pickMaterial)
      mesh.position.set(...volume.position)
      mesh.scale.set(...volume.size)
      mesh.userData.zoneId = zoneId
      mesh.name = `hotspot-${zoneId}`
      room.add(mesh)
      pickVolumes.push(mesh)
    }
    camera.position.set(...framings.garage.position)
    room.add(camera)
    camera.lookAt(room.localToWorld(worldLookAt.copy(lookAt)))
    resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(canvas)
  } catch { fail('error') }

  return {
    requestAudioFromGesture, muteAudio, setAudioVolume,
    setEntryOpen(open) {
      if (disposed || failed || !garage) return
      const loading = garage.holdEasterEggs(open)
      if (!open) void loading.then(propsChanged)
    },
    update(nextState, index) {
      if (disposed || failed || !renderer || !garage) return
      // An old delivery must never supersede a newer camera request.
      if (nextState.navigationSeq < latestSequence) return
      const previous = state
      invalidated = true
      state = nextState
      audio.update(state)
      audio.setAudioVolume(state.audioVolume)
      if (state.audio === 'off' || state.audio === 'unavailable') audio.muteAudio()
      if (previousIndex !== index || previousLocale !== state.locale || previousProject !== state.target.projectId) {
        availableZones.clear()
        for (const entry of index) if (entry.projectId === null) availableZones.add(entry.zoneId)
        garage.updateLabels(index, state.locale, state.target.projectId)
        canvas.dataset.sceneScreenLayouts = JSON.stringify(garage.screenLayouts)
        previousIndex = index
        previousLocale = state.locale
        previousProject = state.target.projectId
      }
      if (previous?.qualityLevel !== state.qualityLevel) {
        // Fila 17b: level detail (screen texels, text anisotropy, sun shadow map); DPR follows in resize().
        const level = state.qualityLevel, anisotropy = textAnisotropyFor(level, renderer.capabilities.getMaxAnisotropy())
        resources.setTextAnisotropy(anisotropy); canvas.dataset.sceneTextAnisotropy = String(anisotropy)
        garage?.setScreenScale(screenScale[level])
        canvas.dataset.sceneScreenResolution = (garage?.screenResolution ?? [0, 0]).join('x')
        const edge = sunShadowMapSize[level]
        if (sun.shadow.mapSize.x !== edge) { sun.shadow.mapSize.set(edge, edge); sun.shadow.map?.dispose(); sun.shadow.map = null; renderer.shadowMap.needsUpdate = true }
        canvas.dataset.sceneQualityLevel = level
        reportedReduced = false
        if (previous) resize()
      }
      // M16 fila 19/21: Leve keeps a selection of the easter eggs and never downloads the rest; other levels show all
      // twelve (on the light profile each file is fetched when its station is framed).
      if (garage && (previous?.quality !== state.quality || previous?.qualityLevel !== state.qualityLevel))
        void garage.setQuality(state.quality, state.qualityLevel).then(()=>{if(!disposed){invalidated=true;requestFrame()}})
      if (garage && previous?.target.zoneId !== state.target.zoneId)
        void garage.setZone(state.target.zoneId).then(()=>{if(!disposed){invalidated=true;requestFrame()}})
      if (previous?.quality !== state.quality) {
        const shadows = state.quality === 'balanced'
        // Design §4: low drops the box props and keeps one horizon plane.
        if (pitLevel) setPitLevelQuality(pitLevel, state.quality)
        if (skyline) setSkylineQuality(skyline, state.quality)
        canvas.dataset.sceneQuality = state.quality
        renderer.shadowMap.enabled = shadows
        renderer.shadowMap.needsUpdate = shadows
        renderer.shadowMap.autoUpdate = false
        workshopLight.visible = true
        benchLight.visible = shadows
        rimLight.visible = shadows
        setBrushedAnisotropy(resources.palette.metal, shadows)
        resize()
      }
      if (previous && previous.reducedMotion !== state.reducedMotion) { scheduler.reset(); pass?.restore() }
      const sequenceChanged = latestSequence !== state.navigationSeq
      const instant = !previous || state.reducedMotion
      if (sequenceChanged || state.panelOpen) cancelInspectAndNotify()
      if (sequenceChanged || (instant && transition)) {
        latestSequence = state.navigationSeq
        scheduler.reset(); pass?.restore()
        opening?.restore()
        moveCamera(instant)
      }
      if (!canSchedulePass(state, ready && !transition && settledSequence === state.navigationSeq)) {
        audio.cancelPass()
        scheduler.reset(); pass?.restore()
        canvas.dataset.scenePass = 'idle'; canvas.dataset.scenePassVisual = 'false'
        canvas.dataset.scenePassProgress = '0'; canvas.dataset.scenePassNextMs = ''
      }
      if (!active()) { cancelFrame(); lastTimestamp = null; loopRenderedAt = null; dprGovernor.interrupt(); opening?.restore(); return }
      if (!previous?.documentVisible) resize()
      requestFrame()
    },
    dispose,
  }
}
