import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Box3, InstancedMesh, Mesh, MeshPhysicalMaterial, SpotLight, Vector3 } from 'three'
import { parseTrackModel } from '../src/scene/trackside/TrackModel.ts'
import { createResources } from '../src/scene/garage/resources.ts'
import { applyTyreDetail } from '../src/scene/car/wheels.ts'
import { carVariantForQuality, createCarModelByteCache, createDRF01Assembly, drf01Placement } from '../src/scene/car/DRF01Model.ts'

const readGlb = async rel => {
  const file = await readFile(new URL('../public/' + rel, import.meta.url))
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)
}
const showBytes = await readGlb(drf01Placement.variants.show.url)
const leveBytes = await readGlb(drf01Placement.variants.leve.url)

// Node has no image decoder: parse a copy without embedded PNG textures (images are verified in GLB JSON below).
const stripImages = bytes => {
  const view = new DataView(bytes), jsonLength = view.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonLength)))
  delete json.images; delete json.textures; delete json.samplers
  for (const material of json.materials ?? []) { delete material.pbrMetallicRoughness?.baseColorTexture; delete material.normalTexture }
  let text = JSON.stringify(json); while (text.length % 4) text += ' '
  const head = new TextEncoder().encode(text), rest = new Uint8Array(bytes, 20 + jsonLength)
  const out = new Uint8Array(20 + head.length + rest.length), outView = new DataView(out.buffer)
  outView.setUint32(0, 0x46546c67, true); outView.setUint32(4, 2, true); outView.setUint32(8, out.length, true)
  outView.setUint32(12, head.length, true); outView.setUint32(16, 0x4e4f534a, true)
  out.set(head, 20); out.set(rest, 20 + head.length); return out.buffer
}
const parseNoImg = bytes => parseTrackModel(stripImages(bytes))
const gltfJson = bytes => {
  const view = new DataView(bytes), len = view.getUint32(12, true)
  return JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, len)))
}
const meshes = root => { const list = []; root.traverse(o => { if (o instanceof Mesh) list.push(o) }); return list }
const triangleCount = root => meshes(root).reduce((sum, mesh) => sum + (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3, 0)

function fixture(dependencies) {
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => null }), baseURI: 'http://local/' }
  const r = createResources()
  const car = createDRF01Assembly(r, dependencies)
  return { r, car }
}

const localDeps = (requested = []) => ({
  bytes: async url => {
    requested.push(url)
    if (url.endsWith('drf01-show-r3.glb')) return showBytes
    if (url.endsWith('drf01-leve-r2.glb')) return leveBytes
    throw new Error('404 ' + url)
  },
  parse: parseNoImg,
})

test('DRF-01 show and leve GLBs fit within byte, dimension and triangle limits', async () => {
  for (const [variant, bytes] of [['show', showBytes], ['leve', leveBytes]]) {
    const spec = drf01Placement.variants[variant]
    assert.ok(bytes.byteLength > 20 && bytes.byteLength <= drf01Placement.maxBytes, `${variant} bytes ${bytes.byteLength}`)
    const view = new DataView(bytes)
    assert.equal(view.getUint32(0, true), 0x46546c67, `${variant} glTF magic`)
    assert.equal(view.getUint32(4, true), 2, `${variant} glTF v2`)
    assert.equal(view.getUint32(8, true), bytes.byteLength, `${variant} length header`)

    const root = await parseNoImg(bytes)
    root.updateMatrixWorld(true)
    const tris = triangleCount(root)
    assert.ok(tris > 0 && tris <= spec.limits.triangles, `${variant} tris ${tris} <= ${spec.limits.triangles}`)
    const size = new Box3().setFromObject(root).getSize(new Vector3())
    const longest = Math.max(size.x, size.y, size.z)
    assert.ok(longest >= spec.limits.longest[0] && longest <= spec.limits.longest[1], `${variant} longest ${longest}`)
    for (const mesh of meshes(root)) {
      for (const attr of ['position', 'normal', 'uv']) {
        assert.ok(mesh.geometry.attributes[attr], `${variant} ${mesh.name} has ${attr}`)
        assert.ok([...mesh.geometry.attributes[attr].array].every(Number.isFinite))
      }
    }
  }
  const showJson = gltfJson(showBytes)
  assert.equal(showJson.images?.length, 1, 'show GLB embeds the decal atlas PNG')
  assert.equal(showJson.images[0].mimeType, 'image/png')
  assert.equal(gltfJson(leveBytes).images?.length ?? 0, 0, 'leve GLB stays texture-free')
})

test('DRF-01 rotates from +X to +Z, stays grounded inside the plinth at 1.05x and keeps livery colours intact', async () => {
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => null }), baseURI: 'http://local/' }
  const r = createResources()
  const plinthCenterZ = 0.05
  const plinthInnerSemiZ = 3.15
  const plinthOuterSemiZ = 3.55
  const plinthOuterSemiX = 3.55 * 0.62

  for (const variant of ['show', 'leve']) {
    const car = createDRF01Assembly(r, localDeps())
    await car.setQuality(variant === 'leve' ? 'low' : 'balanced', 'auto')
    await car.load('http://local/')
    assert.equal(car.status, 'loaded')
    assert.equal(car.variant, variant)

    car.root.updateMatrixWorld(true)
    const placed = car.root.getObjectByName('drf01-glb-' + variant)
    assert.ok(placed, `${variant} mounted`)
    assert.equal(car.root.getObjectByName('DRF-01-original-refined-prototype'), undefined, 'procedural removed after swap')

    const box = new Box3().setFromObject(placed), size = box.getSize(new Vector3())
    // Front points along +Z at 1.05x: length 5.88 m, width 1.995 m, height 1.04 m.
    assert.ok(Math.abs(size.z - 5.6 * drf01Placement.scale) < 0.02, `${variant} length Z = ${size.z}`)
    assert.ok(Math.abs(size.x - 1.9 * drf01Placement.scale) < 0.02, `${variant} width X = ${size.x}`)
    assert.ok(Math.abs(size.y - 0.99 * drf01Placement.scale) < 0.02, `${variant} height Y = ${size.y}`)
    // Centered on the show-car plinth (z = +0.05) with >= 0.20 m clearance inside the 3.15 m inner semi-axis.
    assert.ok(box.min.z > plinthCenterZ - plinthInnerSemiZ + 0.2, `${variant} rear clearance inside plinth: ${box.min.z}`)
    assert.ok(box.max.z < plinthCenterZ + plinthInnerSemiZ - 0.2, `${variant} front clearance inside plinth: ${box.max.z}`)
    assert.ok(Math.abs((box.min.z + box.max.z) / 2 - plinthCenterZ) < 0.01, `${variant} centered on plinth z`)
    assert.ok(Math.abs(box.min.y) < 1e-4, `${variant} grounded on floor y=0`)
    assert.ok(Math.abs(box.min.x + box.max.x) < 1e-3, `${variant} centered on X`)

    // Every vertex stays inside the outer plinth light ring (never crosses the plinth border).
    const p = new Vector3()
    for (const mesh of meshes(placed)) {
      if (mesh instanceof InstancedMesh) continue
      const pos = mesh.geometry.attributes.position
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)
        assert.ok(Math.hypot(p.x / plinthOuterSemiX, (p.z - plinthCenterZ) / plinthOuterSemiZ) < 0.96, `${variant} ${mesh.name} inside plinth ring`)
      }
    }

    // Clearcoat finish on body/carbon while preserving exact livery cyan #17a7b8 and white #f1f1ee.
    const bodyMesh = meshes(placed).find(m => m.material.name === 'mat_body_matte')
    const carbonMesh = meshes(placed).find(m => m.material.name === 'mat_carbon')
    const cyanMesh = meshes(placed).find(m => m.material.name === 'mat_livery_stripe_primary')
    const whiteMesh = meshes(placed).find(m => m.material.name === 'mat_livery_stripe_secondary')
    assert.ok(bodyMesh?.material instanceof MeshPhysicalMaterial && bodyMesh.material.clearcoat >= 0.8 && bodyMesh.material.clearcoatRoughness <= 0.2)
    assert.ok(carbonMesh?.material instanceof MeshPhysicalMaterial && carbonMesh.material.clearcoat >= 0.5)
    assert.equal(cyanMesh?.material.color.getHexString(), '17a7b8', `${variant} cyan stripe untouched`)
    assert.equal(whiteMesh?.material.color.getHexString(), 'f1f1ee', `${variant} white stripe untouched`)

    // Four instanced cyan rim accents stay within tyre width and do not cast shadows.
    const rimAccents = placed.getObjectByName('drf01-rim-accents')
    assert.ok(rimAccents instanceof InstancedMesh && rimAccents.count === 4 && !rimAccents.castShadow)
    assert.equal(rimAccents.material.color.getHexString(), '17a7b8')

    // Overhead showcase SpotLight (shadow-free) turns off on 'light' level and stays on otherwise.
    const spot = car.root.getObjectByName('drf01-showcase-spot')
    assert.ok(spot instanceof SpotLight && !spot.castShadow && spot.visible === true)
    await car.setQuality('low', 'light')
    assert.equal(spot.visible, false, 'showcase spotlight turns off on light profile')

    if (variant === 'show') {
      const noseCenter = new Box3().setFromObject(placed.getObjectByName('nose')).getCenter(new Vector3())
      const rearCenter = new Box3().setFromObject(placed.getObjectByName('aero_rear_main')).getCenter(new Vector3())
      const wheelFl = new Box3().setFromObject(placed.getObjectByName('wheel_fl')).getCenter(new Vector3())
      const wheelFr = new Box3().setFromObject(placed.getObjectByName('wheel_fr')).getCenter(new Vector3())
      assert.ok(noseCenter.z > 1 && rearCenter.z < -2, 'nose ahead (+Z) of rear wing (-Z)')
      assert.ok(wheelFl.z > 1.5 && wheelFl.x > 0.7, 'front-left wheel sits at +X, +Z')
      assert.ok(wheelFr.z > 1.5 && wheelFr.x < -0.7, 'front-right wheel sits at -X, +Z')

      const decalMeshes = meshes(placed).filter(m => m.material.name === 'mat_livery_decals')
      assert.ok(decalMeshes.length > 0, 'show car includes decal meshes')
      assert.ok(decalMeshes.every(m => !m.castShadow && m.receiveShadow && m.material.depthWrite === false))
      const solidMeshes = meshes(placed).filter(m => m.material.name !== 'mat_livery_decals' && !(m instanceof InstancedMesh))
      assert.ok(solidMeshes.every(m => m.castShadow && m.receiveShadow))
    }
    car.dispose()
  }
  r.dispose()
})

test('quality policy maps low/light to leve and balanced/high/max to show, and swaps cleanly', async () => {
  assert.equal(carVariantForQuality('low', 'light'), 'leve')
  assert.equal(carVariantForQuality('low', 'auto'), 'leve')
  assert.equal(carVariantForQuality('low'), 'leve')
  assert.equal(carVariantForQuality('low', 'high'), 'show')
  assert.equal(carVariantForQuality('balanced', 'auto'), 'show')
  assert.equal(carVariantForQuality('balanced', 'high'), 'show')
  assert.equal(carVariantForQuality('balanced', 'max'), 'show')

  const requested = []
  const { r, car } = fixture(localDeps(requested))
  await car.setQuality('low', 'light')
  assert.equal(requested.length, 0, 'nothing fetched before load()')
  await car.load('http://local/')
  assert.equal(requested.length, 1)
  assert.ok(requested[0].endsWith('drf01-leve-r2.glb'))
  assert.equal(car.variant, 'leve')

  const leveModel = car.root.getObjectByName('drf01-glb-leve')
  const leveGeoms = [...new Set(meshes(leveModel).filter(m => !(m instanceof InstancedMesh)).map(m => m.geometry))]
  const rimGeom = leveModel.getObjectByName('drf01-rim-accents').geometry
  let disposedCount = 0, rimGeomDisposed = 0
  leveGeoms.forEach(g => g.addEventListener('dispose', () => disposedCount++))
  rimGeom.addEventListener('dispose', () => rimGeomDisposed++)

  await car.setQuality('balanced', 'auto')
  assert.equal(requested.length, 2)
  assert.ok(requested[1].endsWith('drf01-show-r3.glb'))
  assert.equal(car.variant, 'show')
  assert.equal(car.root.getObjectByName('drf01-glb-leve'), undefined)
  assert.equal(disposedCount, leveGeoms.length, 'previous variant geometries disposed on swap')
  assert.equal(rimGeomDisposed, 0, 'shared rim accent geometry stays alive across quality swaps')
  assert.ok(car.root.getObjectByName('drf01-glb-show').getObjectByName('drf01-rim-accents') instanceof InstancedMesh)

  // Repeated same quality does not re-fetch.
  await car.setQuality('balanced', 'max')
  assert.equal(requested.length, 2)
  car.dispose(); car.dispose(); r.dispose()
  assert.equal(rimGeomDisposed, 1, 'shared rim accent geometry disposed once with resources')
})

test('keeps procedural DRF-01 while loading and stays on fallback when loading fails or exceeds limits', async () => {
  // Pending load keeps procedural visible and dynamic even after applyTyreDetail + r.batch.
  let releaseBytes
  const { r, car } = fixture({
    bytes: () => new Promise(resolve => { releaseBytes = resolve }),
    parse: parseNoImg,
  })
  assert.equal(car.status, 'fallback')
  assert.equal(car.root.getObjectByName('DRF-01-original-refined-prototype'), undefined)
  applyTyreDetail(r, car.root)
  car.keepFallbackDynamic()
  r.batch(car.root)
  assert.equal(car.root.children.filter(c => c.name === 'static-workshop-batch').length, 0, 'fallback stays unbatched so it swaps cleanly')

  const loading = car.load('http://local/')
  assert.equal(car.status, 'loading')
  assert.equal(car.root.getObjectByName('DRF-01-original-refined-prototype'), undefined, 'procedural stays detached during normal load')
  releaseBytes(showBytes)
  await loading
  assert.equal(car.status, 'loaded')
  assert.equal(car.root.getObjectByName('DRF-01-original-refined-prototype'), undefined)
  car.dispose(); r.dispose()

  // Failure modes: HTTP error, corrupt payload, oversized geometry, triangle overflow (show passed into leve limit).
  const failures = [
    { bytes: async () => { throw new Error('404') }, parse: parseNoImg, quality: 'balanced' },
    { bytes: async () => new ArrayBuffer(32), parse: parseNoImg, quality: 'balanced' },
    { bytes: async () => showBytes, parse: async () => { throw new Error('corrupt') }, quality: 'balanced' },
    { bytes: async () => showBytes, parse: async b => { const root = await parseNoImg(b); root.scale.setScalar(5); return root }, quality: 'balanced' },
    { bytes: async () => showBytes, parse: parseNoImg, quality: 'low' }, // 37k tris exceeds leve 5k limit
  ]
  for (const scenario of failures) {
    const f = fixture({ bytes: scenario.bytes, parse: scenario.parse })
    await f.car.setQuality(scenario.quality)
    await f.car.load('http://local/')
    assert.equal(f.car.status, 'fallback')
    assert.equal(f.car.variant, null)
    assert.ok(f.car.root.getObjectByName('DRF-01-original-refined-prototype'), 'procedural fallback remains mounted')
    f.car.dispose(); f.r.dispose()
  }

  // Byte cache rejects payloads above maxBytes without caching failures.
  let calls = 0
  const cache = createCarModelByteCache(async () => {
    calls++
    return new Response(calls === 1 ? new ArrayBuffer(drf01Placement.maxBytes + 1) : leveBytes, { status: 200 })
  })
  await assert.rejects(cache('/car'))
  const cached = await cache('/car')
  assert.equal(cached.byteLength, leveBytes.byteLength)
  assert.equal(await cache('/car'), cached, 'valid bytes are cached')
  assert.equal(calls, 2)
})

test('late cancellation disposes loaded GLB cleanly without attaching it', async () => {
  let resolveBytes
  const root = await parseNoImg(leveBytes)
  const tracked = [...new Set(meshes(root).flatMap(m => [m.geometry, m.material]))]
  const counts = tracked.map(() => 0)
  tracked.forEach((res, i) => res.addEventListener('dispose', () => counts[i]++))

  const { r, car } = fixture({
    bytes: () => new Promise(done => { resolveBytes = done }),
    parse: async () => root,
  })
  await car.setQuality('low')
  const loading = car.load('http://local/')
  car.dispose()
  resolveBytes(leveBytes)
  await loading
  assert.equal(car.status, 'disposed')
  assert.equal(car.root.getObjectByName('drf01-glb-leve'), undefined)
  assert.ok(counts.every(c => c === 1), 'every geometry and material disposed once on late cancel')
  r.dispose()
})
