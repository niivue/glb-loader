import { describe, it, expect } from 'vitest'
import { promises as fs } from 'fs'
import { join } from 'path'
import { Document, NodeIO } from '@gltf-transform/core'
import { glb2mesh, glb2mz3, makeMz3 } from '../src/lib/loader.js'

// one-triangle primitive with vertices (1,0,0), (0,1,0), (0,0,1) meters; quantized: normalized int16
function triangle(doc, color, quantized) {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer()
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer)
  const prim = doc
    .createPrimitive()
    .setAttribute(
      'POSITION',
      quantized
        ? accessor('VEC3', new Int16Array([32767, 0, 0, 0, 32767, 0, 0, 0, 32767])).setNormalized(true)
        : accessor('VEC3', new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]))
    )
    .setIndices(accessor('SCALAR', new Uint16Array([0, 1, 2])))
  if (color) prim.setAttribute('COLOR_0', accessor('VEC3', color).setNormalized(true))
  return prim
}

describe('GLB Conversion Tests', () => {
  it('should convert GLB to a MZ3 mesh and test properties', async () => {
    const fileBuffer = await fs.readFile(join(__dirname, 'testData', 'mesh.glb'))
    // NiiVue 1.0 useLoader requires mz3 bytes, not a mesh object
    const view = new DataView((await glb2mz3(fileBuffer)).buffer)
    expect(view.getUint16(0, true)).toEqual(0x5a4d)
    expect(view.getUint32(4, true)).toEqual(72)
    expect(view.getUint32(8, true)).toEqual(38)
    // unaligned Uint8Array view (byteOffset % 4 !== 0) must still load
    const padded = new Uint8Array(fileBuffer.byteLength + 1)
    padded.set(fileBuffer, 1)
    const unaligned = new DataView((await glb2mz3(padded.subarray(1))).buffer)
    expect(unaligned.getUint32(4, true)).toEqual(72)
  })
  it('should convert draco-compressed GLB to a MZ3 mesh and test properties', async () => {
    const fileBuffer = await fs.readFile(join(__dirname, 'testData', 'draco.glb'))
    const { positions, indices } = await glb2mesh(fileBuffer)
    expect(positions.length).toEqual(9378)
    expect(indices.length).toEqual(18360)
  })
  it('should place a translated, quantized node in RAS mm and scale uint16 colors', async () => {
    const doc = new Document()
    const prim = triangle(doc, new Uint16Array([65535, 32768, 0, 0, 0, 0, 0, 0, 0]), true)
    doc.createScene().addChild(doc.createNode().setTranslation([0, 2, 0]).setMesh(doc.createMesh().addPrimitive(prim)))
    const { positions, indices, colors } = await glb2mesh(await new NodeIO().writeBinary(doc))
    // glTF (x, y, z) m, +Y up, +Z front, -X right -> RAS 1000 * (-x, z, y)
    expect(Array.from(positions)).toEqual([-1000, 0, 2000, -0, 0, 3000, -0, 1000, 2000])
    expect(Array.from(indices)).toEqual([0, 1, 2])
    expect(Array.from(colors.subarray(0, 4))).toEqual([255, 128, 0, 255])
  })
  it('should label each named mesh once, across its primitives', async () => {
    const doc = new Document()
    const scene = doc.createScene()
    const regionA = doc.createMesh('A_L').addPrimitive(triangle(doc)).addPrimitive(triangle(doc))
    scene.addChild(doc.createNode().setMesh(regionA))
    const green = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0])
    scene.addChild(doc.createNode().setMesh(doc.createMesh('B').addPrimitive(triangle(doc, green))))
    scene.addChild(doc.createNode().setMesh(doc.createMesh('C').addPrimitive(triangle(doc))))
    scene.addChild(doc.createNode().setMesh(doc.createMesh('Camera'))) // no geometry: not a region
    const { scalars, colormapLabel } = await glb2mesh(await new NodeIO().writeBinary(doc), { A: [1, 2, 3] })
    expect(Array.from(scalars)).toEqual([1, 1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3])
    expect(colormapLabel.labels).toEqual(['A_L', 'B', 'C'])
    const rgb = (i) => [colormapLabel.R[i], colormapLabel.G[i], colormapLabel.B[i]]
    expect([rgb(0), rgb(1)]).toEqual([[1, 2, 3], [0, 255, 0]])
    // an uncolored region beside a colored one gets a generated hue, not white
    expect(rgb(2)).not.toEqual([255, 255, 255])
  })
  it('should convert a scene-less mesh library', async () => {
    const doc = new Document()
    doc.createMesh().addPrimitive(triangle(doc))
    const { positions } = await glb2mesh(await new NodeIO().writeBinary(doc))
    expect(positions.length).toEqual(9)
    // a scene without meshes (e.g. camera-only) must not fall back to meshes outside it
    doc.createScene()
    await expect(glb2mesh(await new NodeIO().writeBinary(doc))).rejects.toThrow('No meshes found')
  })
  it('should keep arrays aligned after an odd-length label table', () => {
    const colormapLabel = { labels: ['ab'] } // 17 bytes of JSON
    const mz3 = makeMz3({ positions: new Float32Array(9), indices: new Int32Array([0, 1, 2]), colormapLabel })
    const view = new DataView(mz3.buffer)
    const nskip = view.getUint32(12, true)
    expect(nskip % 4).toEqual(0)
    expect(JSON.parse(new TextDecoder().decode(mz3.subarray(16, 16 + nskip)))).toEqual(colormapLabel)
  })
})
