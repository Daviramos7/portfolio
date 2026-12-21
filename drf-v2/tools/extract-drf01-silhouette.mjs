// Extrai a vista traseira em câmera de perseguição baixa (olhando ao longo de -X -> +X, frente em +X)
// do GLB public/models/car/drf01-show-r3.glb usando three em Node, com rasterização por Z-buffer
// separada por peças/materiais (silhueta, pneus, carbono/difusor, carroceria, halo, asa traseira,
// faixas ciano #17a7b8 e branca #f1f1ee, luz de chuva traseira) e vetorização via boundary edge tracing
// + suavização + simplificação Ramer-Douglas-Peucker.
// Uso (a partir de drf-v2/): node tools/extract-drf01-silhouette.mjs
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(__dirname, '..')
const inputPath = resolve(rootDir, 'public/models/car/drf01-show-r3.glb')
const outputPath = resolve(rootDir, 'src/assets/drf01-rear.svg')

// GLTFLoader em Node precisa de stubs mínimos para decodificação de textura embutida (ignorada na projeção geométrica).
globalThis.self = globalThis
if (typeof globalThis.createImageBitmap !== 'function') {
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} })
}

const LAYER = {
  BG: 0,
  BODY: 1,
  CARBON: 2,
  TYRE: 3,
  WING: 4,
  HALO: 5,
  CYAN: 6,
  WHITE: 7,
  RAIN: 8,
}

function parseGlb(buffer) {
  const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
  return new Promise((resolveGlb, rejectGlb) => {
    new GLTFLoader().parse(ab, '', resolveGlb, rejectGlb)
  })
}

function classifyMesh(obj, matName) {
  if (matName === 'mat_livery_decals') return LAYER.BG
  if (matName === 'mat_rain_light') return LAYER.RAIN
  if (matName === 'mat_livery_stripe_primary') return LAYER.CYAN
  if (matName === 'mat_livery_stripe_secondary') return LAYER.WHITE
  if (obj.name.startsWith('wheel_') && obj.name.endsWith('_tyre')) return LAYER.TYRE
  if (obj.name.startsWith('aero_rear_')) return LAYER.WING
  if (obj.name === 'halo') return LAYER.HALO
  if (matName === 'mat_carbon' || matName === 'mat_susp_dark' || obj.name === 'floor') return LAYER.CARBON
  return LAYER.BODY
}

function rasterizeSceneZBuffer(scene, camera, width, height) {
  const zbuf = new Float32Array(width * height).fill(Infinity)
  const idbuf = new Uint8Array(width * height)
  const wingMask = new Uint8Array(width * height)
  const v0 = new THREE.Vector3()
  const v1 = new THREE.Vector3()
  const v2 = new THREE.Vector3()
  const p0 = new THREE.Vector3()
  const p1 = new THREE.Vector3()
  const p2 = new THREE.Vector3()

  scene.traverse(obj => {
    if (!obj.isMesh) return
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    const matName = mats[0]?.name ?? ''
    const cid = classifyMesh(obj, matName)
    if (cid === LAYER.BG) return

    // Pequeno viés negativo para faixas de pintura e luz traseira rentes à malha da carroceria.
    const zBias = (cid === LAYER.CYAN || cid === LAYER.WHITE) ? -0.0006 : cid === LAYER.RAIN ? -0.001 : 0
    const pos = obj.geometry.attributes.position
    const index = obj.geometry.index
    const mat = obj.matrixWorld
    const triCount = index ? index.count / 3 : pos.count / 3

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2
      v0.fromBufferAttribute(pos, i0).applyMatrix4(mat)
      v1.fromBufferAttribute(pos, i1).applyMatrix4(mat)
      v2.fromBufferAttribute(pos, i2).applyMatrix4(mat)

      p0.copy(v0).project(camera)
      p1.copy(v1).project(camera)
      p2.copy(v2).project(camera)

      const x0 = (p0.x * 0.5 + 0.5) * width
      const y0 = (-p0.y * 0.5 + 0.5) * height
      const x1 = (p1.x * 0.5 + 0.5) * width
      const y1 = (-p1.y * 0.5 + 0.5) * height
      const x2 = (p2.x * 0.5 + 0.5) * width
      const y2 = (-p2.y * 0.5 + 0.5) * height

      const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)))
      const maxX = Math.min(width - 1, Math.ceil(Math.max(x0, x1, x2)))
      const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)))
      const maxY = Math.min(height - 1, Math.ceil(Math.max(y0, y1, y2)))

      const denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
      if (Math.abs(denom) < 1e-8) continue
      const invDenom = 1 / denom

      for (let py = minY; py <= maxY; py++) {
        const cy = py + 0.5
        for (let px = minX; px <= maxX; px++) {
          const cx = px + 0.5
          const a = ((y1 - y2) * (cx - x2) + (x2 - x1) * (cy - y2)) * invDenom
          if (a < -1e-4) continue
          const b = ((y2 - y0) * (cx - x2) + (x0 - x2) * (cy - y2)) * invDenom
          if (b < -1e-4) continue
          const c = 1 - a - b
          if (c < -1e-4) continue
          const z = a * p0.z + b * p1.z + c * p2.z + zBias
          const k = py * width + px
          if (z < zbuf[k]) {
            zbuf[k] = z
            idbuf[k] = cid
            wingMask[k] = cid === LAYER.WING ? 1 : 0
          }
        }
      }
    }
  })

  return { idbuf, wingMask }
}

function cropMask(source, fullW, x0, y0, cropW, cropH, predicate) {
  const out = new Uint8Array(cropW * cropH)
  for (let y = 0; y < cropH; y++) {
    const sy = y0 + y
    for (let x = 0; x < cropW; x++) {
      const sx = x0 + x
      if (predicate(source[sy * fullW + sx])) out[y * cropW + x] = 1
    }
  }
  return out
}

// Fechamento morfológico leve (dilate + erode) para eliminar micro-frestas de 1 px entre triângulos adjacentes.
function morphClose(grid, w, h) {
  const dilated = new Uint8Array(w * h)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      if (grid[i] || grid[i - 1] || grid[i + 1] || grid[i - w] || grid[i + w]) {
        dilated[i] = 1
      }
    }
  }
  const eroded = new Uint8Array(w * h)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      if (dilated[i] && dilated[i - 1] && dilated[i + 1] && dilated[i - w] && dilated[i + w]) {
        eroded[i] = 1
      }
    }
  }
  return eroded
}

// Boundary edge tracing exato em grade binária: contornos externos saem em CW e furos em CCW (compatível com evenodd/nonzero).
function extractBoundaryLoops(grid, w, h) {
  const outEdges = new Map()
  const vKey = (x, y) => y * (w + 1) + x
  const addEdge = (x0, y0, x1, y1, dir) => {
    const k = vKey(x0, y0)
    let list = outEdges.get(k)
    if (!list) {
      list = []
      outEdges.set(k, list)
    }
    list.push({ x0, y0, x1, y1, dir, used: false })
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!grid[y * w + x]) continue
      if (y === 0 || !grid[(y - 1) * w + x]) addEdge(x, y, x + 1, y, 0)
      if (x === w - 1 || !grid[y * w + (x + 1)]) addEdge(x + 1, y, x + 1, y + 1, 1)
      if (y === h - 1 || !grid[(y + 1) * w + x]) addEdge(x + 1, y + 1, x, y + 1, 2)
      if (x === 0 || !grid[y * w + (x - 1)]) addEdge(x, y + 1, x, y, 3)
    }
  }

  const loops = []
  for (const list of outEdges.values()) {
    for (const startEdge of list) {
      if (startEdge.used) continue
      const pts = []
      let edge = startEdge
      let guard = 0
      while (edge && !edge.used && guard++ < 250000) {
        edge.used = true
        pts.push([edge.x0, edge.y0])
        const nextList = outEdges.get(vKey(edge.x1, edge.y1))
        if (!nextList) break
        const avail = nextList.filter(e => !e.used)
        if (avail.length === 0) break
        if (avail.length === 1) {
          edge = avail[0]
        } else {
          const rightDir = (edge.dir + 1) & 3
          edge = avail.find(e => e.dir === rightDir) ?? avail[0]
        }
      }
      if (pts.length >= 4) loops.push(pts)
    }
  }
  return loops
}

function removeCollinear(pts) {
  const n = pts.length
  const out = []
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n]
    const curr = pts[i]
    const next = pts[(i + 1) % n]
    const dx1 = curr[0] - prev[0]
    const dy1 = curr[1] - prev[1]
    const dx2 = next[0] - curr[0]
    const dy2 = next[1] - curr[1]
    if (dx1 * dy2 - dy1 * dx2 !== 0) out.push(curr)
  }
  return out
}

function smoothClosed(pts, passes = 2) {
  let cur = pts
  for (let p = 0; p < passes; p++) {
    const n = cur.length
    const next = new Array(n)
    for (let i = 0; i < n; i++) {
      const a = cur[(i - 1 + n) % n]
      const b = cur[i]
      const c = cur[(i + 1) % n]
      next[i] = [0.25 * a[0] + 0.5 * b[0] + 0.25 * c[0], 0.25 * a[1] + 0.5 * b[1] + 0.25 * c[1]]
    }
    cur = next
  }
  return cur
}

function polygonArea(pts) {
  let area = 0
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[(i + 1) % pts.length]
    area += x1 * y2 - x2 * y1
  }
  return Math.abs(area) * 0.5
}

function perpDistance(p, a, b) {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1])
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

function rdpOpen(pts, eps) {
  if (pts.length <= 2) return pts
  let maxDist = 0
  let idx = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDistance(pts[i], pts[0], pts[pts.length - 1])
    if (d > maxDist) {
      maxDist = d
      idx = i
    }
  }
  if (maxDist > eps) {
    const left = rdpOpen(pts.slice(0, idx + 1), eps)
    const right = rdpOpen(pts.slice(idx), eps)
    return left.slice(0, -1).concat(right)
  }
  return [pts[0], pts[pts.length - 1]]
}

function simplifyClosedLoop(pts, eps) {
  if (pts.length < 4) return pts
  let farIdx = 1
  let farDist = -1
  for (let i = 1; i < pts.length; i++) {
    const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2
    if (d > farDist) {
      farDist = d
      farIdx = i
    }
  }
  const halfA = rdpOpen(pts.slice(0, farIdx + 1), eps)
  const halfB = rdpOpen(pts.slice(farIdx).concat([pts[0]]), eps)
  return halfA.slice(0, -1).concat(halfB.slice(0, -1))
}

function loopsToPathD(loops, scaleToSvg, minAreaPx, epsPx, smoothPasses = 2) {
  const parts = []
  for (const loop of loops) {
    if (polygonArea(loop) < minAreaPx) continue
    const smoothed = smoothPasses > 0 ? smoothClosed(loop, smoothPasses) : loop
    const cleaned = removeCollinear(smoothed)
    const simplified = simplifyClosedLoop(cleaned, epsPx)
    if (simplified.length < 3) continue
    const coords = simplified.map(([x, y]) => [
      Number((x * scaleToSvg).toFixed(1)),
      Number((y * scaleToSvg).toFixed(1)),
    ])
    let d = `M${coords[0][0]} ${coords[0][1]}`
    for (let i = 1; i < coords.length; i++) {
      d += `L${coords[i][0]} ${coords[i][1]}`
    }
    d += 'Z'
    parts.push(d)
  }
  return parts.join('')
}

function maskBoundingBox(mask, w, h) {
  let minX = w
  let maxX = -1
  let minY = h
  let maxY = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  return { minX, maxX, minY, maxY }
}

async function main() {
  const glbBuffer = await readFile(inputPath)
  const sha256 = createHash('sha256').update(glbBuffer).digest('hex')
  const gltf = await parseGlb(glbBuffer)
  gltf.scene.updateMatrixWorld(true)

  // Câmera de perseguição baixa atrás do DRF-01 (frente em +X; olha ao longo de -X -> +X).
  // Elevação 1,18 m atrás da asa revela o conjunto completo: pneus traseiros, difusor, luz de chuva,
  // asa traseira com fenda do flap, cobertura do motor com pintura ciano/branca, e arco do halo/airbox.
  const rasterW = 900
  const rasterH = 600
  const cameraSpec = {
    position: [-4.65, 1.18, 0],
    lookAt: [0, 0.44, 0],
    fov: 31,
  }
  const camera = new THREE.PerspectiveCamera(cameraSpec.fov, rasterW / rasterH, 0.1, 50)
  camera.position.set(...cameraSpec.position)
  camera.lookAt(...cameraSpec.lookAt)
  camera.updateMatrixWorld(true)
  camera.updateProjectionMatrix()

  const { idbuf } = rasterizeSceneZBuffer(gltf.scene, camera, rasterW, rasterH)

  // Recorta exatamente a área ocupada pelo carro com margem pequena e simétrica.
  let minX = rasterW
  let maxX = 0
  let minY = rasterH
  let maxY = 0
  for (let y = 0; y < rasterH; y++) {
    for (let x = 0; x < rasterW; x++) {
      if (idbuf[y * rasterW + x] === LAYER.BG) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }

  // Garante recorte simétrico em torno do centro horizontal da câmera.
  const halfSpanX = Math.max(Math.ceil(rasterW / 2 - minX), Math.ceil(maxX - rasterW / 2))
  const padPx = 14
  const cropX0 = Math.max(0, Math.floor(rasterW / 2 - halfSpanX - padPx))
  const cropX1 = Math.min(rasterW - 1, Math.ceil(rasterW / 2 + halfSpanX + padPx))
  const cropY0 = Math.max(0, minY - padPx)
  const cropY1 = Math.min(rasterH - 1, maxY + padPx)
  const cropW = cropX1 - cropX0 + 1
  const cropH = cropY1 - cropY0 + 1

  const svgW = 360
  const scaleToSvg = svgW / cropW
  const svgH = Number((cropH * scaleToSvg).toFixed(1))

  const allMask = morphClose(cropMask(idbuf, rasterW, cropX0, cropY0, cropW, cropH, id => id !== LAYER.BG), cropW, cropH)
  const tyreMask = morphClose(cropMask(idbuf, rasterW, cropX0, cropY0, cropW, cropH, id => id === LAYER.TYRE), cropW, cropH)
  const carbonMask = morphClose(cropMask(idbuf, rasterW, cropX0, cropY0, cropW, cropH, id => id === LAYER.CARBON), cropW, cropH)
  const bodyMask = morphClose(cropMask(idbuf, rasterW, cropX0, cropY0, cropW, cropH, id => id === LAYER.BODY), cropW, cropH)
  const haloMask = morphClose(cropMask(idbuf, rasterW, cropX0, cropY0, cropW, cropH, id => id === LAYER.HALO), cropW, cropH)
  const wingMask = morphClose(cropMask(idbuf, rasterW, cropX0, cropY0, cropW, cropH, id => id === LAYER.WING), cropW, cropH)
  const cyanMask = cropMask(idbuf, rasterW, cropX0, cropY0, cropW, cropH, id => id === LAYER.CYAN)
  const whiteMask = cropMask(idbuf, rasterW, cropX0, cropY0, cropW, cropH, id => id === LAYER.WHITE)
  const rainMask = cropMask(idbuf, rasterW, cropX0, cropY0, cropW, cropH, id => id === LAYER.RAIN)

  const silhouettePath = loopsToPathD(extractBoundaryLoops(allMask, cropW, cropH), scaleToSvg, 24, 1.0, 2)
  const tyrePath = loopsToPathD(extractBoundaryLoops(tyreMask, cropW, cropH), scaleToSvg, 20, 1.0, 2)
  const carbonPath = loopsToPathD(extractBoundaryLoops(carbonMask, cropW, cropH), scaleToSvg, 16, 1.0, 2)
  const bodyPath = loopsToPathD(extractBoundaryLoops(bodyMask, cropW, cropH), scaleToSvg, 16, 1.0, 2)
  const haloPath = loopsToPathD(extractBoundaryLoops(haloMask, cropW, cropH), scaleToSvg, 10, 0.75, 2)
  const wingPath = loopsToPathD(extractBoundaryLoops(wingMask, cropW, cropH), scaleToSvg, 14, 0.85, 2)
  const cyanPath = loopsToPathD(extractBoundaryLoops(cyanMask, cropW, cropH), scaleToSvg, 6, 0.6, 1)
  const whitePath = loopsToPathD(extractBoundaryLoops(whiteMask, cropW, cropH), scaleToSvg, 5, 0.6, 1)

  const rainBox = maskBoundingBox(rainMask, cropW, cropH)
  const rainCx = Number((((rainBox.minX + rainBox.maxX + 1) * 0.5) * scaleToSvg).toFixed(1))
  const rainCy = Number((((rainBox.minY + rainBox.maxY + 1) * 0.5) * scaleToSvg).toFixed(1))
  const rainW = Math.max(3.6, Number(((rainBox.maxX - rainBox.minX + 1) * scaleToSvg).toFixed(1)))
  const rainH = Math.max(9.2, Number(((rainBox.maxY - rainBox.minY + 1) * scaleToSvg).toFixed(1)))

  const svg = [
    `<!-- Generated by tools/extract-drf01-silhouette.mjs (rear chase view) from public/models/car/drf01-show-r3.glb (sha256: ${sha256}) -->`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" fill="none" aria-hidden="true">`,
    `  <defs>`,
    `    <linearGradient id="drf01-rear-shell" x1="0" y1="0" x2="0" y2="1">`,
    `      <stop offset="0%" stop-color="#2c3543"/>`,
    `      <stop offset="50%" stop-color="#171c24"/>`,
    `      <stop offset="100%" stop-color="#0b0e13"/>`,
    `    </linearGradient>`,
    `    <linearGradient id="drf01-rear-tyre" x1="0" y1="0" x2="0" y2="1">`,
    `      <stop offset="0%" stop-color="#1b2029"/>`,
    `      <stop offset="35%" stop-color="#0f1218"/>`,
    `      <stop offset="100%" stop-color="#080a0e"/>`,
    `    </linearGradient>`,
    `    <linearGradient id="drf01-rear-wing" x1="0" y1="0" x2="0" y2="1">`,
    `      <stop offset="0%" stop-color="#364152"/>`,
    `      <stop offset="55%" stop-color="#1d2430"/>`,
    `      <stop offset="100%" stop-color="#12161e"/>`,
    `    </linearGradient>`,
    `    <radialGradient id="drf01-rear-rain-glow" cx="50%" cy="50%" r="50%">`,
    `      <stop offset="0%" stop-color="#ff4d63" stop-opacity="0.95"/>`,
    `      <stop offset="45%" stop-color="#ff2943" stop-opacity="0.45"/>`,
    `      <stop offset="100%" stop-color="#ff2943" stop-opacity="0"/>`,
    `    </radialGradient>`,
    `  </defs>`,
    `  <g class="drf01-rear-silhouette">`,
    `    <path d="${silhouettePath}" fill="#0d1016" fill-rule="evenodd" stroke="#53667c" stroke-width="1.35" stroke-linejoin="round"/>`,
    `  </g>`,
    `  <g class="drf01-rear-tyres">`,
    `    <path d="${tyrePath}" fill="url(#drf01-rear-tyre)" fill-rule="evenodd" stroke="#303949" stroke-width="0.95" stroke-linejoin="round"/>`,
    `  </g>`,
    `  <g class="drf01-rear-carbon">`,
    `    <path d="${carbonPath}" fill="#171c25" fill-rule="evenodd" stroke="#2d3645" stroke-width="0.7" stroke-linejoin="round"/>`,
    `  </g>`,
    `  <g class="drf01-rear-body">`,
    `    <path d="${bodyPath}" fill="url(#drf01-rear-shell)" fill-rule="evenodd" stroke="#455367" stroke-width="0.85" stroke-linejoin="round"/>`,
    `  </g>`,
    `  <g class="drf01-rear-halo">`,
    `    <path d="${haloPath}" fill="#3b4759" fill-rule="evenodd" stroke="#7a8da6" stroke-width="0.95" stroke-linejoin="round"/>`,
    `  </g>`,
    `  <g class="drf01-rear-livery">`,
    `    <path d="${cyanPath}" fill="#17a7b8" fill-rule="evenodd"/>`,
    `    <path d="${whitePath}" fill="#f1f1ee" fill-rule="evenodd" opacity="0.95"/>`,
    `  </g>`,
    `  <g class="drf01-rear-wing">`,
    `    <path d="${wingPath}" fill="url(#drf01-rear-wing)" fill-rule="evenodd" stroke="#62768f" stroke-width="1.05" stroke-linejoin="round"/>`,
    `  </g>`,
    `  <g class="drf01-rear-rain-light">`,
    `    <circle cx="${rainCx}" cy="${rainCy}" r="14" fill="url(#drf01-rear-rain-glow)"/>`,
    `    <rect x="${(rainCx - rainW * 0.5).toFixed(1)}" y="${(rainCy - rainH * 0.5).toFixed(1)}" width="${rainW.toFixed(1)}" height="${rainH.toFixed(1)}" rx="1.4" fill="#ff334b" stroke="#ff9aa6" stroke-width="0.6"/>`,
    `  </g>`,
    `</svg>`,
    '',
  ].join('\n')

  await mkdir(dirname(outputPath), { recursive: true })
  await writeFile(outputPath, svg, 'utf8')
  const svgSha256 = createHash('sha256').update(svg, 'utf8').digest('hex')

  console.log(JSON.stringify({
    input: 'public/models/car/drf01-show-r3.glb',
    glbBytes: glbBuffer.length,
    glbSha256: sha256,
    output: 'src/assets/drf01-rear.svg',
    svgBytes: Buffer.byteLength(svg, 'utf8'),
    svgSha256,
    viewBox: `0 0 ${svgW} ${svgH}`,
    camera: cameraSpec,
    cropPx: { width: cropW, height: cropH },
    rainLightSvg: { cx: rainCx, cy: rainCy, width: rainW, height: rainH },
    pathLengths: {
      silhouette: silhouettePath.length,
      tyre: tyrePath.length,
      carbon: carbonPath.length,
      body: bodyPath.length,
      halo: haloPath.length,
      wing: wingPath.length,
      cyan: cyanPath.length,
      white: whitePath.length,
    },
  }, null, 2))
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
