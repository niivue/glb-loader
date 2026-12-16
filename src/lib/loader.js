import { WebIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'

// Browser: Draco's emscripten build is loaded as a classic script shipped next to this module
function loadDracoDecoder() {
  if (typeof globalThis.DracoDecoderModule === 'function') return Promise.resolve(globalThis.DracoDecoderModule())
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = new URL('./draco_decoder.1.5.7.js', import.meta.url).href
    script.onload = () => resolve(DracoDecoderModule())
    script.onerror = () => reject(new Error(`Unable to load Draco decoder ${script.src}`))
    document.head.appendChild(script)
  })
}

const io = new WebIO().registerExtensions(ALL_EXTENSIONS)
let dracoPromise
let meshoptPromise

// Cached per decoder; a failed load clears its slot so a later call can retry
function ensureDraco() {
  dracoPromise ??= (
    typeof document === 'undefined'
      ? import('draco3dgltf').then((m) => m.default.createDecoderModule())
      : loadDracoDecoder()
  ).then(
    (dec) => io.registerDependencies({ 'draco3d.decoder': dec }),
    (e) => {
      dracoPromise = undefined
      throw e
    }
  )
  return dracoPromise
}

function ensureMeshopt() {
  meshoptPromise ??= import('meshoptimizer')
    .then(async ({ MeshoptDecoder }) => {
      await MeshoptDecoder.ready
      io.registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
    })
    .catch((e) => {
      meshoptPromise = undefined
      throw e
    })
  return meshoptPromise
}

const TRIANGLES = 4
// normalized integer POSITION (KHR_mesh_quantization): divide by the component type's maximum
const NORMALIZED_MAX = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

// colorTable (optional): { meshName: [r, g, b] } (0..255) overrides region colors; a name may omit an _L/_R suffix
export async function glb2mesh(arrayBuffer, colorTable = {}) {
  // WebIO reads the GLB header via Uint32Array, which requires 4-byte alignment
  const bytes =
    arrayBuffer instanceof Uint8Array
      ? arrayBuffer.byteOffset % 4 === 0
        ? arrayBuffer
        : new Uint8Array(arrayBuffer)
      : new Uint8Array(arrayBuffer)
  const jsonDoc = await io.binaryToJSON(bytes)
  const exts = new Set([...(jsonDoc.json.extensionsUsed ?? []), ...(jsonDoc.json.extensionsRequired ?? [])])
  if (exts.has('KHR_draco_mesh_compression')) await ensureDraco()
  if (exts.has('EXT_meshopt_compression')) await ensureMeshopt()
  const doc = await io.readJSON(jsonDoc)
  // one region per node instancing a mesh in the default (else first) scene, placed by its world transform;
  // a scene-less mesh library keeps its meshes at the origin
  const root = doc.getRoot()
  const region = (mesh, matrix) => ({
    name: mesh.getName(),
    matrix,
    prims: mesh.listPrimitives().filter((p) => p.getAttribute('POSITION')) // glTF allows none: skip
  })
  const found = []
  ;(root.getDefaultScene() ?? root.listScenes()[0])?.traverse((node) => {
    const mesh = node.getMesh()
    if (mesh) found.push(region(mesh, node.getWorldMatrix()))
  })
  if (root.listScenes().length === 0) for (const mesh of root.listMeshes()) found.push(region(mesh, IDENTITY))
  // a mesh with no geometry (e.g. a camera placeholder) would be a phantom legend entry
  const regions = found.filter((r) => r.prims.length)
  if (regions.length === 0) throw new Error('No meshes found in GLB file.')
  let nVert = 0
  let nIdx = 0
  let hasColors = false
  for (const { prims } of regions) {
    for (const p of prims) {
      if (p.getMode() !== TRIANGLES) throw new Error(`Unsupported primitive mode ${p.getMode()}: only triangles`)
      const nv = p.getAttribute('POSITION').getCount()
      nVert += nv
      nIdx += p.getIndices()?.getCount() ?? nv
      hasColors ||= !!p.getAttribute('COLOR_0')
    }
  }
  // several named meshes form an atlas: one label per mesh, so per-vertex colors are replaced by labels
  const isAtlas = regions.length > 1 && regions.every((r) => r.name)
  const positions = new Float32Array(nVert * 3)
  const indices = new Uint32Array(nIdx)
  const colors = hasColors && !isAtlas ? new Uint8ClampedArray(nVert * 4).fill(255) : null // assignment rounds and clamps
  const scalars = isAtlas ? new Float32Array(nVert) : null
  const annotation = { R: [], G: [], B: [], I: [], labels: [] }
  // own keys only: a mesh named e.g. 'constructor' must not match Object.prototype
  const tableColor = (key) => (Object.hasOwn(colorTable, key) ? colorTable[key] : undefined)
  let v0 = 0
  let i0 = 0
  for (let r = 0; r < regions.length; r++) {
    const { name, matrix: m, prims } = regions[r]
    const regionV0 = v0
    // a mirroring transform (negative determinant) flips triangle winding
    const isMirrored = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]) < 0
    for (const p of prims) {
      const accessor = p.getAttribute('POSITION')
      const pos = accessor.getArray()
      const type = accessor.getComponentType()
      const max = accessor.getNormalized() ? NORMALIZED_MAX[type] : 0
      const q = max ? 1 / max : 1
      // glTF: meters, +Y up, +Z front, -X right; NiiVue RAS mm: (R, A, S) = 1000 * (-x, z, y) of world m * (q * local)
      const row = (axis, sign) => [0, 1, 2, 3].map((c) => sign * 1000 * m[c * 4 + axis] * (c < 3 ? q : 1))
      const [rr, ra, rs] = [row(0, -1), row(2, 1), row(1, 1)]
      if (max && (type === 5120 || type === 5122)) {
        // signed normalized values clamp at -1, so the minimum integer (e.g. -128) maps to -1 as -max does
        for (let i = 0, o = v0 * 3; i < pos.length; i += 3, o += 3) {
          const x = Math.max(pos[i], -max)
          const y = Math.max(pos[i + 1], -max)
          const z = Math.max(pos[i + 2], -max)
          positions[o] = rr[0] * x + rr[1] * y + rr[2] * z + rr[3]
          positions[o + 1] = ra[0] * x + ra[1] * y + ra[2] * z + ra[3]
          positions[o + 2] = rs[0] * x + rs[1] * y + rs[2] * z + rs[3]
        }
      } else {
        for (let i = 0, o = v0 * 3; i < pos.length; i += 3, o += 3) {
          const x = pos[i]
          const y = pos[i + 1]
          const z = pos[i + 2]
          positions[o] = rr[0] * x + rr[1] * y + rr[2] * z + rr[3]
          positions[o + 1] = ra[0] * x + ra[1] * y + ra[2] * z + ra[3]
          positions[o + 2] = rs[0] * x + rs[1] * y + rs[2] * z + rs[3]
        }
      }
      const nv = pos.length / 3
      let idx = p.getIndices()?.getArray()
      if (!idx) {
        idx = new Uint32Array(nv) // unindexed: sequential triangles
        for (let i = 0; i < nv; i++) idx[i] = i
      }
      const [b, c] = isMirrored ? [2, 1] : [1, 2]
      for (let i = 0; i < idx.length; i += 3) {
        indices[i0 + i] = idx[i] + v0
        indices[i0 + i + 1] = idx[i + b] + v0
        indices[i0 + i + 2] = idx[i + c] + v0
      }
      i0 += idx.length
      const color = p.getAttribute('COLOR_0')
      if (color && colors) {
        const src = color.getArray()
        const nc = color.getElementSize() // VEC3 or VEC4
        if (src instanceof Uint8Array && nc === 4) {
          colors.set(src, v0 * 4)
        } else {
          // float 0..1 or normalized uint8/uint16
          const scale = 255 / (NORMALIZED_MAX[color.getComponentType()] ?? 1)
          for (let v = 0; v < nv; v++) {
            for (let k = 0; k < nc; k++) colors[(v0 + v) * 4 + k] = src[v * nc + k] * scale
          }
        }
      }
      v0 += nv
    }
    if (isAtlas) {
      const label = r + 1 // NiiVue treats label 0 as unlabelled
      // the region's own first vertex color (getElement decodes normalized values to 0..1)
      const vertexColor = prims
        .map((p) => p.getAttribute('COLOR_0'))
        .find(Boolean)
        ?.getElement(0, [])
        .map((c) => Math.round(c * 255))
      const rgb = tableColor(name) ?? tableColor(name.replace(/_[LR]$/, '')) ?? vertexColor ?? goldenHueRGB(r)
      annotation.R.push(rgb[0])
      annotation.G.push(rgb[1])
      annotation.B.push(rgb[2])
      annotation.I.push(label)
      annotation.labels.push(name)
      scalars.fill(label, regionV0, v0)
    }
  }
  return {
    positions,
    indices,
    colors,
    scalars,
    colormapLabel: isAtlas ? annotation : null
  }
}

// distinct, evenly spread colors for unlabelled regions (golden-angle hue steps)
function goldenHueRGB(i) {
  const h = (i * 0.618033988749895) % 1
  const f = (n) => {
    const k = (n + h * 6) % 6
    return Math.round(255 * (1 - 0.6 * Math.max(0, Math.min(k, 4 - k, 1))))
  }
  return [f(5), f(3), f(1)]
}

// Serialize a mesh to mz3 bytes: https://github.com/neurolabusc/surf-ice/tree/master/mz3
export function makeMz3({ positions, indices, colors, scalars, colormapLabel }) {
  const json = colormapLabel ? new TextEncoder().encode(JSON.stringify(colormapLabel)) : new Uint8Array()
  const lookup = new Uint8Array((json.length + 3) & ~3).fill(32) // space-padded so following arrays stay 4-byte aligned
  lookup.set(json)
  // ATTR bits: 1 face, 2 vert, 4 RGBA, 8 scalar, 64 lookup
  const attr = 3 | (colors ? 4 : 0) | (scalars ? 8 : 0) | (lookup.length ? 64 : 0)
  const nbytes = 16 + lookup.length + indices.length * 4 + positions.length * 4 + (colors?.length ?? 0) + (scalars?.length ?? 0) * 4
  const buffer = new ArrayBuffer(nbytes)
  const view = new DataView(buffer)
  view.setUint16(0, 0x5a4d, true) // 'MZ'
  view.setUint16(2, attr, true)
  view.setUint32(4, indices.length / 3, true)
  view.setUint32(8, positions.length / 3, true)
  view.setUint32(12, lookup.length, true)
  let offset = 16
  const put = (Type, data) => {
    new Type(buffer, offset, data.length).set(data)
    offset += data.length * Type.BYTES_PER_ELEMENT
  }
  put(Uint8Array, lookup)
  put(Uint32Array, indices)
  put(Float32Array, positions)
  if (colors) put(Uint8Array, colors)
  if (scalars) put(Float32Array, scalars)
  return new Uint8Array(buffer)
}

// NiiVue useLoader converter: GLB bytes -> mz3 bytes
export async function glb2mz3(arrayBuffer, colorTable) {
  return makeMz3(await glb2mesh(arrayBuffer, colorTable))
}
