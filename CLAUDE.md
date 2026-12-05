# glb-loader

NiiVue plugin: GLB (glTF binary, incl. Draco and quantized meshes) -> mz3 mesh. Uses glTF Transform.

## Commands

- `npm run dev` (vite demo), `npm test` (vitest), `npm run build`, `npm run cli` (converts `tests/testData/mesh.glb`), `npm run pretty`.
- No Prettier config exists; `npm run pretty` reformats untouched files, so don't run it in feature PRs.

## Architecture (`src/lib/loader.js`)

- `glb2mesh(buffer, colorTable?)` -> `{positions, indices, colors, scalars, colormapLabel}`.
- `makeMz3(mesh)` -> mz3 bytes. Label JSON is space-padded to keep later arrays 4-byte aligned.
- `glb2mz3(buffer, colorTable?)` -> mz3 bytes. NiiVue 1.0 (`^1.0.0-rc.264`) `nv.useLoader` requires bytes, not a mesh object; pass `.buffer` (NiiVue copies a Uint8Array). CLI (`src/glb2mz3.js`) uses it too.
- One region per node that instances a mesh (instanced meshes repeat; empty meshes dropped); node world matrix applied (skins/morphs ignored: bind pose). Axes per glTF spec (metres, +Y up, +Z front, -X right) -> RAS mm: `(R, A, S) = 1000 * (-x, z, y)`, a rotation (winding kept; flipped only for negative-determinant node matrices). Normalized (quantized) POSITION is dequantized via the same per-primitive affine map.
- Only TRIANGLES mode; other modes throw. Primitives without POSITION are skipped; unindexed primitives get sequential indices. Index counts not divisible by 3 (invalid glTF) are not guarded.
- Atlas: >1 mesh instance and every mesh named -> one label per mesh (shared across its primitives); per-vertex colours not built. Colour priority: `colorTable` (own keys; may omit `_L`/`_R`), region's first vertex colour, golden-angle hue. Labels start at 1 (NiiVue: 0 = unlabelled). Atlas detection uses mesh names, not node names (the ribbon has named nodes but unnamed meshes and must keep its vertex colours).
- COLOR_0 float/uint8/uint16 normalized are scaled once per accessor.
- Browser Draco decoder ships beside the loader (`src/lib/draco_decoder.1.5.7.js`, in package `files`), loaded via `new URL(..., import.meta.url)`; the IO is cached, a failed load is not. Vite dev consumers need `optimizeDeps` exclude/include (README).
- Regions: default scene (else first) traversed; only a file with no scenes falls back to its meshes at the origin (a camera-only scene throws). Signed normalized positions use their own clamping vertex loop (minimum -> -1); the float loop is untouched (benchmark: float 3M unchanged, int16 900k 23.4 -> 17.6 ms). Atlas region colour comes from the region's own first COLOR_0 element (`getElement` decodes normalized).

## Demo (`index.html`, `src/setupNiivue.js`)

- Menu: Water, Molecular ribbon, Anaconda skull (MorphoSource hotlink, fetched into a `File` because the URL has no .glb extension), Allen brain atlas (HRA Draco copy at niivue-demo-images/Allen/3d-allen-f-brain.glb, colours `src/allenColors.js`, generated from Allen structure graph 16).
- Menu is disabled during a load (no stale-download race); credit updates only after success; failures alert, restore the shown entry if its mesh survived (prefetch failure), else hide the credit.
- `nv.isLegendToggleEnabled`: click swatch hides/shows a region, double-click shows only it, click name moves crosshair to its centre. X-ray slider -> `nv.meshXRay` (default 0).

## Data licences

- Anaconda skull: MorphoSource/Florida Museum agreement: no re-hosting without written permission, sharing only with collaborators; credit needs catalogue number and persistent ID: UF:Herp:84822, ark:/87602/m4/704012 (resolves via n2t.net to media 000704012; no DOI).
- HRA Brain Female v1.4: CC BY 4.0. HRA body frame follows the glTF spec (liver at -x, spleen at +x), but the brain's `_L` meshes sit at -x, i.e. on the subject's right: HRA's brain L/R names conflict with its own body frame (hemispheres are mirror copies, so geometry can't tell). Unreported upstream.

## Open items

0. Allen demo: HRA L/R inconsistency is invisible to viewers (external review suggested a note beside the credit; owner to decide, or report to HRA).
1. NiiVue core: independent `crosshairXRay` so the crosshair stays visible inside opaque meshes when `meshXRay=0` (gl/NVViewGL.ts ~1141-1226, view/NVCrosshair.ts `hiddenArmAlpha`, wgpu equivalents; niivue/mono repo).
2. NiiVue possible bug: 3D crosshair not drawn for scenes ~0.15 units across (hidden by the metres->mm scale).
3. Legend shows raw mesh names; readable names are in node `extras.label` (HRA).
4. Bundled Draco decoder is 2.8 MB; Google's hosted 1.5.7 build is 720 kB (different bytes, untested).
5. `npm audit`: 11 pre-existing dev-dependency advisories (vite/vitest/rollup); `npm audit fix` resolves within range.

## Audit (2026-12-05)

Fixed: axis mirror, node transforms, triangle-mode check, per-mesh labels, atlas detection independent of colours, uint16/near-black colour scaling, quantized positions, CLI overwrite and exit code, Draco decoder delivery/retry, demo load race and errors, colorTable prototype keys, unused `@gltf-transform/functions` (pulled in `sharp`, broke Node 26 installs). Round 3: camera-only scene fallback, signed-quantized loop without a copy, credit after failed loads. Round 2: scene selection + scene-less mesh libraries, signed-normalized minimum, uncoloured atlas regions turning white, empty meshes as phantom regions, ARK in skull credit, Vite dev `optimizeDeps` note, simplifications. Local triage notes: `audit_response.md` (gitignored).
