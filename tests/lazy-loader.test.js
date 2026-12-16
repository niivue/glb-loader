import { describe, it, expect } from 'vitest'
import { promises as fs } from 'fs'
import { join } from 'path'
import { glb2mesh } from '../src/lib/loader.js'

// Isolated file so loader.js starts with uninitialized decoders
describe('Lazy decoder loading', () => {
  it('should skip loading Draco decoder for uncompressed GLBs', async () => {
    const fileBuffer = await fs.readFile(join(__dirname, 'testData', 'mesh.glb'))
    globalThis.document = {
      createElement() {
        throw new Error('should not load Draco for uncompressed GLB')
      }
    }
    try {
      const { positions } = await glb2mesh(fileBuffer)
      expect(positions.length).toEqual(114)
    } finally {
      delete globalThis.document
    }
  })
})
