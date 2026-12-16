## glb-loader

The glb-loader is a NiiVue plugin that converts [glTF (Graphics Library Transmission Format) binary files (.glb)](https://en.wikipedia.org/wiki/GlTF) files into mz3 meshes. While glTF enables compact, fast-transferring files, it remains uncommon in neuroimaging. Additionally, supporting glTF introduces dependencies. Specifically, here we use the [glTF Transform](https://gltf-transform.dev/) library installed as a [npm package](https://www.npmjs.com/package/@gltf-transform/core).  By offering glTF support as an optional plugin, NiiVue stays lightweight while providing compatibility when needed.

![Example glTF mesh of Isopropylamine doi.org/10.60705/3dpx/8721.2](isopropylamine.jpg)

## Usage

NiiVue 1.0 loaders must return mz3 bytes:

```js
import { glb2mz3 } from '@niivue/glb-loader'
nv.useLoader(glb2mz3, 'glb', 'mz3')
```

`glb2mz3(buffer, colorTable?)` returns mz3 bytes; `glb2mesh(buffer, colorTable?)` returns `{positions, indices, colors, scalars, colormapLabel}`, which `makeMz3(mesh)` serializes. glTF axes and metres are converted to NiiVue's RAS millimetres.

A GLB made of several named meshes becomes a labelled atlas with a legend, unless a mesh's vertex colours vary (per-vertex colours are then kept). Region colours come from the optional `colorTable` (mesh name -> `[r,g,b]`; keys may omit an `_L`/`_R` suffix), else the mesh's (uniform) vertex colour, else generated hues.

In browsers, the Draco decoder (`dist/draco_decoder.1.5.7.js`) is loaded via `new URL(..., import.meta.url)`, which bundlers such as Vite resolve and copy. Vite's dev-server prebundling moves the loader away from the decoder, so exclude it:

```js
// vite.config.ts
export default { optimizeDeps: { exclude: ['@niivue/glb-loader'], include: ['@niivue/glb-loader > draco3dgltf'] } }
```

## Local Development

To illustrate this library, `glb2mz3` is a [bun](https://bun.sh) converter that can be run from the command line:

```bash
git clone git@github.com:niivue/glb-loader.git
cd glb-loader
bun install
bun src/glb2mz3.ts tests/testData/mesh.glb
```

## Local Browser Development

You can also embed this loader into a hot-reloadable NiiVue web page to evaluate integration:

```bash
git clone git@github.com:niivue/glb-loader.git
cd glb-loader
bun install
bun run dev
```

## Contributing

If you plan to contribute to this repository, please ensure your changes are tested and follow the project’s formatting rules:

```bash
bun run lint
bun run typecheck
bun run test  # bun test --isolate
```

## Sample datasets

- [NIH 3D](https://3d.nih.gov/) provides thousands of GLB meshes. Note the sample meshes included in this repository are from here.
- [morphosource](https://www.morphosource.org/concern/media/000751555?locale=en) provides annotated GLB meshes.

## Sample data and licences

- Water, Molecular ribbon, Benzene: [NIH 3D](https://3d.nih.gov/) (benzene: PubChem 241; one copy meshopt-compressed with `gltfpack -cc`, one with vertices welded then Draco-compressed, which shades smoothly because NiiVue derives normals from shared vertices).
- Anaconda skull: hotlinked from [MorphoSource](https://n2t.net/ark:/87602/m4/704012) (Florida Museum of Natural History, UF:Herp:84822, ark:/87602/m4/704012); not redistributed here, subject to the MorphoSource download terms.
- Allen brain atlas: [HRA Brain Female v1.4](https://doi.org/10.48539/HBM674.NTLM.353) (CC BY 4.0), Draco-compressed copy in [niivue-demo-images](https://niivue.github.io/niivue-demo-images/Allen/3d-allen-f-brain.glb); colours from the Allen Human Reference Atlas (`src/allenColors.ts`).

## Draco compression

This library also supports glTF .glb files optimized with [Draco mesh compression](https://google.github.io/draco/) or [meshopt](https://github.com/zeux/meshoptimizer) (`EXT_meshopt_compression`, e.g. `gltfpack -cc`; see the Benzene demo). Decoders load only when a file needs them. Note that the vertex reording may disrupt mesh overlays (e.g. statistical maps, gray matter thickness, curvature) and [decimation properties](https://brainder.org/2016/05/31/downsampling-decimating-a-brain-surface/). While this dramatically reduces file size, be warned that these compressed not compatible with all glTF viewers. For these reasons, most glTF files (including sample data from NIH 3D) are not compressed this way. You can compress glTF meshes to use Draco from the [command line](https://gltf-transform.dev/):

```bash
npm install --global @gltf-transform/cli
gltf-transform optimize public/water-bas-color-print_NIH3D.glb water.glb --compress draco --texture-compress webp
```
