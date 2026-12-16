#!/usr/bin/env bun

import { readFile, writeFile } from 'node:fs/promises'
import { glb2mz3 } from './lib/loader'

const input = process.argv[2]
if (!input) {
  console.error('Usage: bun glb2mz3.ts <input.glb>')
  process.exit(1)
}
// case-insensitive, and appends .mz3 to any other name, so the input is never overwritten
const output = input.replace(/(\.glb)?$/i, '.mz3')
const startTime = performance.now()
await writeFile(output, await glb2mz3(await readFile(input)))
console.log(
  `Converted to ${output} in ${Math.round(performance.now() - startTime)}ms`,
)
