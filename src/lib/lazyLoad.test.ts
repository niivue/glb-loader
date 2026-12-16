import { describe, expect, it } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { glb2mesh } from './loader'

// Isolated file so loader.ts starts with uninitialized decoders
describe('Lazy decoder loading', () => {
  it('should skip loading Draco decoder for uncompressed GLBs', async () => {
    const fileBuffer = await readFile(
      join(import.meta.dir, '../../tests/testData', 'mesh.glb'),
    )
    globalThis.document = {
      createElement() {
        throw new Error('should not load Draco for uncompressed GLB')
      },
    } as unknown as Document
    try {
      const { positions } = await glb2mesh(fileBuffer)
      expect(positions.length).toEqual(114)
    } finally {
      Reflect.deleteProperty(globalThis, 'document')
    }
  })
})
