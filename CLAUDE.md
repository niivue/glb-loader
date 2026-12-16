# glb-loader

NiiVue plugin: GLB (glTF binary, incl. Draco, meshopt and quantized meshes) -> mz3 mesh. Uses glTF Transform.

## Commands

- bun + TypeScript + Biome (style from niivue/mono): `bun run dev` (vite demo), `bun run test` (`bun test --isolate`: bun shares module state across test files otherwise, so the lazy-decoder test would see Draco cached), `bun run typecheck`, `bun run lint` / `format` (Biome), `bun run cli` (converts `tests/testData/mesh.glb`).
- `bun run build`: tsc (`tsconfig.build.json`) -> `dist/` (loader.js + .d.ts + Draco decoder copied beside it; package exports). Not Vite lib mode: it would base64-inline the decoder. `prepare` runs `npm run build` (not bun: npm-only git consumers) so git installs get `dist/`. `build:demo` -> `dist-demo/` (GitHub Pages). Tests sit beside the loader (`src/lib/*.test.ts`); fixtures in `tests/testData/`.

## Architecture (`src/lib/loader.ts`)

- `glb2mesh(buffer, colorTable?)` -> `{positions, indices, colors, scalars, colormapLabel}`.
- `makeMz3(mesh)` -> mz3 bytes. Label JSON is space-padded to keep later arrays 4-byte aligned.
- `glb2mz3(buffer, colorTable?)` -> mz3 bytes. NiiVue 1.0 (`^1.0.0-rc.264`) `nv.useLoader` requires bytes, not a mesh object; pass `.buffer` (NiiVue copies a Uint8Array). CLI (`src/glb2mz3.ts`) uses it too.
- One region per node that instances a mesh (instanced meshes repeat; empty meshes dropped); node world matrix applied (skins/morphs ignored: bind pose). Axes per glTF spec (metres, +Y up, +Z front, -X right) -> RAS mm: `(R, A, S) = 1000 * (-x, z, y)`, a rotation (winding kept; flipped only for negative-determinant node matrices). Normalized (quantized) POSITION is dequantized via the same per-primitive affine map.
- Only TRIANGLES mode; other modes throw. Primitives without POSITION are skipped; unindexed primitives get sequential indices. Index counts not divisible by 3 (invalid glTF) are not guarded.
- Atlas: >1 mesh instance, every mesh named, and no COLOR_0 that varies within a primitive (`isVarying`: early-exit scan, skipped unless the named-set test passes) or between a mesh's primitives (first elements compared as RGBA, VEC3 alpha = 1; kept in `regionColors` as the legend colour) -> one label per mesh (shared across its primitives); per-vertex colours not built. Varying colours win: NIH 3D names CPK-coloured meshes generically (`Mesh_0`/`Mesh_1`, e.g. PubChem 241 atoms/bonds). Colour priority: `colorTable` (own keys; may omit `_L`/`_R`), region's uniform vertex colour, golden-angle hue. Labels start at 1 (NiiVue: 0 = unlabelled). Atlas detection uses mesh names, not node names (the ribbon has named nodes but unnamed meshes and must keep its vertex colours).
- COLOR_0 float/uint8/uint16 normalized are scaled once per accessor.
- Browser Draco decoder ships beside the loader (`src/lib/draco_decoder.1.5.7.js`, copied to `dist/` by the build), loaded via `new URL(..., import.meta.url)`; each decoder is lazy-loaded once via `cached()`, a failed load is not cached. Vite dev consumers need `optimizeDeps` exclude/include (README).
- Regions: default scene (else first) traversed; only a file with no scenes falls back to its meshes at the origin (a camera-only scene throws). Signed normalized positions use their own clamping vertex loop (minimum -> -1); the float loop is untouched (benchmark: float 3M unchanged, int16 900k 23.4 -> 17.6 ms).

## Demo (`index.html`, `src/setupNiivue.ts`)

- Menu: Water, Molecular ribbon, Benzene (meshopt), Benzene (Draco, welded), Anaconda skull (MorphoSource hotlink, fetched into a `File` because the URL has no .glb extension), Allen brain atlas (HRA Draco copy at niivue-demo-images/Allen/3d-allen-f-brain.glb, colours `src/allenColors.ts`, generated from Allen structure graph 16).
- `meshSelect.onchange` is bound only after `useLoader` (else an early pick loads without the GLB loader). Mesh and shader menus are disabled during a load (no stale-download race; the shader is passed to `loadMeshes`). One-row footer (clipped, never wraps, so the canvas never resizes): `#crosshairText` (NiiVue `locationChange` string, mm) then `#provenance` (`data-credit-text`, else menu name; linked if `data-credit`). Provenance must stay visible (CC BY / MorphoSource terms), so location never replaces it. Failures alert, restore the shown entry if its mesh survived (prefetch failure), else clear the footer.
- Benzene (meshopt): `public/benzene-meshopt.glb`, gltfpack `-cc` of NIH 3D PubChem 241 (EXT_meshopt_compression + KHR_mesh_quantization, 380 kB vs 3.0 MB). Kept in the repo by owner choice (small, demonstrates meshopt); other demo data stays off-repo. The NIH 3D source is unindexed with per-face normals (72k vertices, 12k positions), and mz3 carries no normals (NiiVue averages over shared vertices), so it renders faceted. `public/benzene-draco.glb` (56 kB): same source welded by position + colour (normals averaged; colour seams kept split), then Draco: renders smooth. Made by a one-off glTF Transform + draco3dgltf script, not kept.
- `nv.isLegendToggleEnabled`: click swatch hides/shows a region, double-click shows only it, click name moves crosshair to its centre. X-ray slider -> `nv.meshXRay` (default 0). Shader dropdown (default phong) also applies to newly loaded meshes.

## Data licences

- Anaconda skull: MorphoSource/Florida Museum agreement: no re-hosting without written permission, sharing only with collaborators; credit needs catalogue number and persistent ID: UF:Herp:84822, ark:/87602/m4/704012 (resolves via n2t.net to media 000704012; no DOI).
- HRA Brain Female v1.4: CC BY 4.0. HRA body frame follows the glTF spec (liver at -x, spleen at +x), but the brain's `_L` meshes sit at -x, i.e. on the subject's right: HRA's brain L/R names conflict with its own body frame (hemispheres are mirror copies, so geometry can't tell). Unreported upstream.

## Open items

0. Allen demo: HRA L/R inconsistency is invisible to viewers (external review suggested a note beside the credit; owner to decide, or report to HRA).
1. NiiVue core: independent `crosshairXRay` so the crosshair stays visible inside opaque meshes when `meshXRay=0` (gl/NVViewGL.ts ~1141-1226, view/NVCrosshair.ts `hiddenArmAlpha`, wgpu equivalents; niivue/mono repo).
2. NiiVue possible bug: 3D crosshair not drawn for scenes ~0.15 units across (hidden by the metres->mm scale).
3. Legend shows raw mesh names; readable names are in node `extras.label` (HRA).
4. Bundled Draco decoder is 2.8 MB; Google's hosted 1.5.7 build is 720 kB (different bytes, untested).
5. vite ^6 kept (mono uses 8); `bun audit` clean (2026-12-16).
6. Package is `private` and unpublished on npm; no `pub` script (add one with `private` removed if publishing).
7. Unindexed primitives: keep the preallocated sequential-fill loop (`Uint32Array.from` was 4x slower: 100k tris 7.4 vs 1.7 ms, Node 26).

## Audit (2026-12-16, TS port)

Fixed: `prepare` build for git installs, mixed-colour atlas regression (uniform COLOR_0 keeps labels; varying COLOR_0 keeps vertex colours), shader menu out of sync during load, `--isolate` for tests, credit lost on crosshair move. Simplified: one `cached()` decoder helper, dead CSS and wrapper div, duplicate root water GLB, vite defaults, missing favicon. No tests pruned (each catches a distinct regression). Triage: `audit_response.md` (gitignored). Round 3: RGBA comparison (RGB vs RGBA primitives), unindexed fill reverted to loop, benzene option re-added (kept in repo), CSS rewritten minimal. Round 2: primitives of one mesh with different uniform colours no longer collapse into one legend colour; `prepare` via npm; menu bound after loader registration; colour scan skipped when no atlas is possible; extension check uses `extensionsUsed` only (required is a subset).

## Audit (2026-12-05)

Fixed: axis mirror, node transforms, triangle-mode check, per-mesh labels, atlas detection independent of colours, uint16/near-black colour scaling, quantized positions, CLI overwrite and exit code, Draco decoder delivery/retry, demo load race and errors, colorTable prototype keys, unused `@gltf-transform/functions` (pulled in `sharp`, broke Node 26 installs). Round 3: camera-only scene fallback, signed-quantized loop without a copy, credit after failed loads. Round 2: scene selection + scene-less mesh libraries, signed-normalized minimum, uncoloured atlas regions turning white, empty meshes as phantom regions, ARK in skull credit, Vite dev `optimizeDeps` note, simplifications. Local triage notes: `audit_response.md` (gitignored).
