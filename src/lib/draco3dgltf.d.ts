declare module 'draco3dgltf' {
  const draco3d: { createDecoderModule(): Promise<unknown> }
  export default draco3d
}

// defined by draco_decoder.1.5.7.js (classic script)
declare var DracoDecoderModule: () => Promise<unknown>
