import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { SpotLight } from 'three'
import { parseTrackModel } from '../src/scene/trackside/TrackModel.ts'
import { createResources } from '../src/scene/garage/resources.ts'
import { createDRF01Assembly, drf01Placement } from '../src/scene/car/DRF01Model.ts'

const readGlb = async rel => {
  const file = await readFile(new URL('../public/' + rel, import.meta.url))
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)
}
const showBytes = await readGlb(drf01Placement.variants.show.url)
const leveBytes = await readGlb(drf01Placement.variants.leve.url)

// Node has no image decoder: parse a copy without embedded PNG textures.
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
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

function fixture(dependencies) {
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => null }), baseURI: 'http://local/' }
  const r = createResources()
  const car = createDRF01Assembly(r, dependencies)
  return { r, car }
}

test('normal load below fallbackDelayMs never attaches procedural and mounts drf01-glb-show', async () => {
  assert.equal(drf01Placement.fallbackDelayMs, 8000)

  const { r, car } = fixture({
    bytes: async () => {
      await delay(15)
      return showBytes
    },
    parse: parseNoImg,
    fallbackDelayMs: 200,
  })

  assert.equal(car.fallback.parent, null, 'procedural is not attached on creation')
  assert.ok(car.root.getObjectByName('drf01-showcase-spot') instanceof SpotLight, 'showcase light remains attached on creation')

  let fallbackEverAttached = false
  const originalAdd = car.root.add.bind(car.root)
  car.root.add = (...objects) => {
    if (objects.includes(car.fallback)) fallbackEverAttached = true
    return originalAdd(...objects)
  }

  const loading = car.load('http://local/')
  assert.equal(car.status, 'loading')
  assert.equal(car.fallback.parent, null)
  await loading

  assert.equal(fallbackEverAttached, false, 'procedural was never attached during normal load')
  assert.equal(car.fallback.parent, null)
  assert.equal(car.status, 'loaded')
  assert.equal(car.variant, 'show')
  assert.ok(car.root.getObjectByName('drf01-glb-show'), 'drf01-glb-show is mounted at the end')
  assert.equal(car.root.getObjectByName('DRF-01-original-refined-prototype'), undefined)
  car.dispose(); r.dispose()
})

test('failed GLB attaches procedural immediately without waiting for fallbackDelayMs', async () => {
  const { r, car } = fixture({
    bytes: async () => { throw new Error('404') },
    parse: parseNoImg,
    fallbackDelayMs: 60000,
  })

  assert.equal(car.fallback.parent, null)
  const startedAt = Date.now()
  await car.load('http://local/')
  const elapsedMs = Date.now() - startedAt

  assert.ok(elapsedMs < 500, `failed load attached procedural immediately (${elapsedMs} ms)`)
  assert.equal(car.status, 'fallback')
  assert.equal(car.variant, null)
  assert.equal(car.fallback.parent, car.root)
  assert.ok(car.root.getObjectByName('DRF-01-original-refined-prototype'))
  car.dispose(); r.dispose()
})

test('slow GLB beyond fallbackDelayMs shows procedural then swaps cleanly to drf01-glb-show', async () => {
  let releaseBytes
  const { r, car } = fixture({
    bytes: () => new Promise(resolve => { releaseBytes = resolve }),
    parse: parseNoImg,
    fallbackDelayMs: 20,
  })

  const loading = car.load('http://local/')
  assert.equal(car.status, 'loading')
  assert.equal(car.fallback.parent, null)

  await delay(50)
  assert.equal(car.status, 'loading', 'status reflects pending lease while GLB is still loading')
  assert.equal(car.fallback.parent, car.root, 'procedural attaches after fallbackDelayMs')
  assert.ok(car.root.getObjectByName('DRF-01-original-refined-prototype'))

  releaseBytes(showBytes)
  await loading

  assert.equal(car.status, 'loaded')
  assert.equal(car.variant, 'show')
  assert.equal(car.fallback.parent, null, 'procedural is detached once GLB arrives')
  assert.equal(car.root.getObjectByName('DRF-01-original-refined-prototype'), undefined)
  assert.ok(car.root.getObjectByName('drf01-glb-show'))
  car.dispose(); r.dispose()
})

test('dispose before fallbackDelayMs cancels timer and never attaches procedural', async () => {
  let releaseBytes
  const { r, car } = fixture({
    bytes: () => new Promise(resolve => { releaseBytes = resolve }),
    parse: parseNoImg,
    fallbackDelayMs: 20,
  })

  const loading = car.load('http://local/')
  assert.equal(car.fallback.parent, null)
  car.dispose()

  await delay(50)
  assert.equal(car.fallback.parent, null, 'procedural never attached after dispose')
  assert.equal(car.status, 'disposed')

  releaseBytes(showBytes)
  await loading
  assert.equal(car.fallback.parent, null)
  assert.equal(car.root.getObjectByName('drf01-glb-show'), undefined)
  r.dispose()
})

test('variant swap with an active GLB never attaches procedural even if slow or failing', async () => {
  let releaseSwap
  let mode = 'fast-show'
  const { r, car } = fixture({
    bytes: async url => {
      if (mode === 'fast-show' && url.endsWith('drf01-show-r3.glb')) return showBytes
      if (mode === 'slow-leve') return new Promise(resolve => { releaseSwap = resolve })
      throw new Error('network error')
    },
    parse: parseNoImg,
    fallbackDelayMs: 20,
  })

  await car.load('http://local/')
  assert.equal(car.variant, 'show')
  assert.equal(car.fallback.parent, null)

  mode = 'slow-leve'
  const swapping = car.setQuality('low', 'light')
  await delay(50)
  assert.equal(car.fallback.parent, null, 'procedural stays detached during slow variant swap')
  assert.ok(car.root.getObjectByName('drf01-glb-show'), 'active GLB stays mounted during swap')
  releaseSwap(leveBytes)
  await swapping
  assert.equal(car.variant, 'leve')
  assert.equal(car.fallback.parent, null)

  mode = 'fail'
  await car.setQuality('balanced', 'max')
  assert.equal(car.fallback.parent, null, 'procedural stays detached if variant swap fails')
  assert.ok(car.root.getObjectByName('drf01-glb-leve'), 'previous active GLB stays mounted on failed swap')
  car.dispose(); r.dispose()
})
