import {
  type Accessor,
  type Mesh,
  type mat4,
  type Primitive,
  WebIO,
} from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'

// Browser: Draco's emscripten build is loaded as a classic script shipped next to this module
function loadDracoDecoder(): Promise<unknown> {
  if (typeof globalThis.DracoDecoderModule === 'function')
    return globalThis.DracoDecoderModule()
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = new URL('./draco_decoder.1.5.7.js', import.meta.url).href
    script.onload = () => resolve(DracoDecoderModule())
    script.onerror = () =>
      reject(new Error(`Unable to load Draco decoder ${script.src}`))
    document.head.appendChild(script)
  })
}

const io = new WebIO().registerExtensions(ALL_EXTENSIONS)

// Cached per decoder; a failed load clears its slot so a later call can retry
function cached(load: () => Promise<void>): () => Promise<void> {
  let promise: Promise<void> | undefined
  return () => {
    promise ??= load().catch((e) => {
      promise = undefined
      throw e
    })
    return promise
  }
}

const ensureDraco = cached(async () => {
  const decoder =
    typeof document === 'undefined'
      ? (await import('draco3dgltf')).default.createDecoderModule()
      : loadDracoDecoder()
  io.registerDependencies({ 'draco3d.decoder': await decoder })
})

const ensureMeshopt = cached(async () => {
  const { MeshoptDecoder } = await import('meshoptimizer')
  await MeshoptDecoder.ready
  io.registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
})

/** Mesh name -> [r, g, b] (0..255); a name may omit an _L/_R suffix */
export type ColorTable = Record<string, readonly number[]>

export type ColormapLabel = {
  R: number[]
  G: number[]
  B: number[]
  I: number[]
  labels: string[]
}

export type GlbMesh = {
  positions: Float32Array
  indices: Uint32Array
  colors: Uint8ClampedArray | null
  scalars: Float32Array | null
  colormapLabel: ColormapLabel | null
}

type Region = {
  name: string
  matrix: mat4
  prims: { position: Accessor; prim: Primitive }[]
}

const TRIANGLES = 4
// normalized integer POSITION (KHR_mesh_quantization): divide by the component type's maximum
const NORMALIZED_MAX: Record<number, number> = {
  5120: 127,
  5121: 255,
  5122: 32767,
  5123: 65535,
}
const IDENTITY: mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

// colorTable (optional) overrides region colors
export async function glb2mesh(
  arrayBuffer: ArrayBuffer | Uint8Array,
  colorTable: ColorTable = {},
): Promise<GlbMesh> {
  // WebIO reads the GLB header via Uint32Array, which requires 4-byte alignment
  const bytes =
    arrayBuffer instanceof Uint8Array && arrayBuffer.byteOffset % 4 === 0
      ? arrayBuffer
      : new Uint8Array(arrayBuffer)
  const jsonDoc = await io.binaryToJSON(bytes)
  // glTF: extensionsRequired is a subset of extensionsUsed
  const used = jsonDoc.json.extensionsUsed ?? []
  if (used.includes('KHR_draco_mesh_compression')) await ensureDraco()
  if (used.includes('EXT_meshopt_compression')) await ensureMeshopt()
  const doc = await io.readJSON(jsonDoc)
  // one region per node instancing a mesh in the default (else first) scene, placed by its world transform;
  // a scene-less mesh library keeps its meshes at the origin
  const root = doc.getRoot()
  const region = (mesh: Mesh, matrix: mat4): Region => ({
    name: mesh.getName(),
    matrix,
    // glTF allows primitives without POSITION: skip
    prims: mesh.listPrimitives().flatMap((prim) => {
      const position = prim.getAttribute('POSITION')
      return position ? [{ position, prim }] : []
    }),
  })
  const found: Region[] = []
  ;(root.getDefaultScene() ?? root.listScenes()[0])?.traverse((node) => {
    const mesh = node.getMesh()
    if (mesh) found.push(region(mesh, node.getWorldMatrix()))
  })
  if (root.listScenes().length === 0)
    for (const mesh of root.listMeshes()) found.push(region(mesh, IDENTITY))
  // a mesh with no geometry (e.g. a camera placeholder) would be a phantom legend entry
  const regions = found.filter((r) => r.prims.length)
  if (regions.length === 0) throw new Error('No meshes found in GLB file.')
  let nVert = 0
  let nIdx = 0
  // several named meshes form an atlas (one label per mesh) unless their colors vary (per-vertex data,
  // e.g. NIH 3D names CPK-colored atoms/bonds meshes generically: Mesh_0, Mesh_1)
  const isNamedSet = regions.length > 1 && regions.every((r) => r.name)
  let hasColors = false
  let hasVaryingColors = false
  const regionColors: number[][] = [] // first RGBA (0..1) of each region, for its legend entry
  for (const [r, { prims }] of regions.entries()) {
    for (const { position, prim } of prims) {
      if (prim.getMode() !== TRIANGLES)
        throw new Error(
          `Unsupported primitive mode ${prim.getMode()}: only triangles`,
        )
      const nv = position.getCount()
      nVert += nv
      nIdx += prim.getIndices()?.getCount() ?? nv
      const color = prim.getAttribute('COLOR_0')
      hasColors ||= !!color
      if (color && isNamedSet && !hasVaryingColors) {
        // a mesh gets one legend color, so its primitives must agree too (as RGBA: a VEC3 leaves alpha 1)
        const first = color.getElement(0, [1, 1, 1, 1])
        regionColors[r] ??= first
        const ref = regionColors[r]
        hasVaryingColors =
          isVarying(color) || first.some((c, k) => c !== ref[k])
      }
    }
  }
  const isAtlas = isNamedSet && !hasVaryingColors
  const positions = new Float32Array(nVert * 3)
  const indices = new Uint32Array(nIdx)
  // assignment rounds and clamps
  const colors =
    hasColors && !isAtlas ? new Uint8ClampedArray(nVert * 4).fill(255) : null
  const scalars = isAtlas ? new Float32Array(nVert) : null
  const annotation: ColormapLabel = { R: [], G: [], B: [], I: [], labels: [] }
  // own keys only: a mesh named e.g. 'constructor' must not match Object.prototype
  const tableColor = (key: string) =>
    Object.hasOwn(colorTable, key) ? colorTable[key] : undefined
  let v0 = 0
  let i0 = 0
  for (let r = 0; r < regions.length; r++) {
    const { name, matrix: m, prims } = regions[r]
    const regionV0 = v0
    // a mirroring transform (negative determinant) flips triangle winding
    const isMirrored =
      m[0] * (m[5] * m[10] - m[6] * m[9]) -
        m[4] * (m[1] * m[10] - m[2] * m[9]) +
        m[8] * (m[1] * m[6] - m[2] * m[5]) <
      0
    for (const { position, prim } of prims) {
      const pos = position.getArray() ?? new Float32Array()
      const type = position.getComponentType()
      const max = position.getNormalized() ? NORMALIZED_MAX[type] : 0
      const q = max ? 1 / max : 1
      // glTF: meters, +Y up, +Z front, -X right; NiiVue RAS mm: (R, A, S) = 1000 * (-x, z, y) of world m * (q * local)
      const row = (axis: number, sign: number) =>
        [0, 1, 2, 3].map((c) => sign * 1000 * m[c * 4 + axis] * (c < 3 ? q : 1))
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
      let idx = prim.getIndices()?.getArray()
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
      const color = prim.getAttribute('COLOR_0')
      const srcArray = color?.getArray()
      if (colors && color && srcArray) {
        const nc = color.getElementSize() // VEC3 or VEC4
        if (srcArray instanceof Uint8Array && nc === 4) {
          colors.set(srcArray, v0 * 4)
        } else {
          // float 0..1 or normalized uint8/uint16
          const scale = 255 / (NORMALIZED_MAX[color.getComponentType()] ?? 1)
          for (let v = 0; v < nv; v++) {
            for (let k = 0; k < nc; k++)
              colors[(v0 + v) * 4 + k] = srcArray[v * nc + k] * scale
          }
        }
      }
      v0 += nv
    }
    if (scalars) {
      const label = r + 1 // NiiVue treats label 0 as unlabelled
      // the region's own (uniform) vertex color, if any
      const vertexColor = regionColors[r]?.map((c) => Math.round(c * 255))
      const rgb =
        tableColor(name) ??
        tableColor(name.replace(/_[LR]$/, '')) ??
        vertexColor ??
        goldenHueRGB(r)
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
    colormapLabel: isAtlas ? annotation : null,
  }
}

// any element differing from the previous vertex's: colors carry per-vertex data, not one region color
function isVarying(color: Accessor): boolean {
  const a = color.getArray() ?? []
  const n = color.getElementSize()
  for (let i = n; i < a.length; i++) if (a[i] !== a[i - n]) return true
  return false
}

// distinct, evenly spread colors for unlabelled regions (golden-angle hue steps)
function goldenHueRGB(i: number): number[] {
  const h = (i * 0.618033988749895) % 1
  const f = (n: number) => {
    const k = (n + h * 6) % 6
    return Math.round(255 * (1 - 0.6 * Math.max(0, Math.min(k, 4 - k, 1))))
  }
  return [f(5), f(3), f(1)]
}

export type Mz3Input = {
  positions: ArrayLike<number>
  indices: ArrayLike<number>
  colors?: ArrayLike<number> | null
  scalars?: ArrayLike<number> | null
  colormapLabel?: object | null
}

// Serialize a mesh to mz3 bytes: https://github.com/neurolabusc/surf-ice/tree/master/mz3
export function makeMz3({
  positions,
  indices,
  colors,
  scalars,
  colormapLabel,
}: Mz3Input): Uint8Array<ArrayBuffer> {
  const json = colormapLabel
    ? new TextEncoder().encode(JSON.stringify(colormapLabel))
    : new Uint8Array()
  // space-padded so following arrays stay 4-byte aligned
  const lookup = new Uint8Array((json.length + 3) & ~3).fill(32)
  lookup.set(json)
  // ATTR bits: 1 face, 2 vert, 4 RGBA, 8 scalar, 64 lookup
  const attr =
    3 | (colors ? 4 : 0) | (scalars ? 8 : 0) | (lookup.length ? 64 : 0)
  const nbytes =
    16 +
    lookup.length +
    indices.length * 4 +
    positions.length * 4 +
    (colors?.length ?? 0) +
    (scalars?.length ?? 0) * 4
  const buffer = new ArrayBuffer(nbytes)
  const view = new DataView(buffer)
  view.setUint16(0, 0x5a4d, true) // 'MZ'
  view.setUint16(2, attr, true)
  view.setUint32(4, indices.length / 3, true)
  view.setUint32(8, positions.length / 3, true)
  view.setUint32(12, lookup.length, true)
  let offset = 16
  const put = (
    Type:
      | Uint8ArrayConstructor
      | Uint32ArrayConstructor
      | Float32ArrayConstructor,
    data: ArrayLike<number>,
  ) => {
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
export async function glb2mz3(
  arrayBuffer: ArrayBuffer | Uint8Array,
  colorTable?: ColorTable,
): Promise<Uint8Array<ArrayBuffer>> {
  return makeMz3(await glb2mesh(arrayBuffer, colorTable))
}
