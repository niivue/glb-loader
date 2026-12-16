import NiiVue, { SLICE_TYPE } from '@niivue/niivue'
import { allenColors } from './allenColors'
import { glb2mz3 } from './lib/loader'

// elements with these ids in index.html (implicit window globals)
declare const colorPick: HTMLInputElement
declare const xraySlider: HTMLInputElement
declare const meshSelect: HTMLSelectElement
declare const crosshairText: HTMLSpanElement
declare const provenance: HTMLSpanElement
declare const shaderSelect: HTMLSelectElement

export async function setupNiivue(element: HTMLCanvasElement) {
  colorPick.oninput = () => {
    const [r, g, b] = [1, 3, 5].map(
      (i) => parseInt(colorPick.value.slice(i, i + 2), 16) / 255,
    )
    nv.backgroundColor = [r, g, b, 1]
  }
  // x-ray: faintly show meshes and crosshair hidden behind nearer surfaces
  xraySlider.oninput = () => {
    nv.meshXRay = Number(xraySlider.value)
  }
  // provenance of the shown mesh: data-credit-text (else the menu name), linked to data-credit if given
  function showProvenance(option: HTMLOptionElement) {
    const { credit, creditText = option.text } = option.dataset
    if (!credit) {
      provenance.textContent = creditText
      return
    }
    const link = document.createElement('a')
    link.href = credit
    link.target = '_blank'
    link.textContent = creditText
    provenance.replaceChildren(link)
  }
  // option value = GLB url
  // the menu is disabled while loading, so a slow earlier download cannot replace a newer selection
  let shownIndex = 0 // menu entry currently displayed
  async function loadSelected() {
    const option = meshSelect.selectedOptions[0]
    // shaderSelect too: the shader is passed to loadMeshes, so a mid-load change would be lost
    meshSelect.disabled = shaderSelect.disabled = true
    try {
      let url: string | File = option.value
      // MorphoSource download URLs lack a .glb extension, which NiiVue uses to pick the loader
      if (!option.value.endsWith('.glb')) {
        const response = await fetch(option.value)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        url = new File([await response.arrayBuffer()], `${option.text}.glb`)
      }
      await nv.loadMeshes([{ url, shaderType: shaderSelect.value }])
      showProvenance(option)
      crosshairText.textContent = ''
      shownIndex = meshSelect.selectedIndex
    } catch (error) {
      alert(
        `Unable to load ${option.text}: ${error instanceof Error ? error.message : error}`,
      )
      // a failed download keeps the previous mesh; a failed conversion leaves the viewer empty
      if (nv.meshes.length) meshSelect.selectedIndex = shownIndex
      else provenance.textContent = crosshairText.textContent = ''
    } finally {
      meshSelect.disabled = shaderSelect.disabled = false
    }
  }
  const nv = new NiiVue({
    backgroundColor: [1, 1, 1, 1],
    is3DCrosshairVisible: true,
    sliceType: SLICE_TYPE.RENDER,
  })
  // legend: click a swatch to hide/show a region, double-click to show only it; click a name to move the crosshair
  nv.isLegendToggleEnabled = true
  nv.addEventListener('locationChange', (e) => {
    crosshairText.textContent = e.detail.string
  })
  await nv.attachToCanvas(element)
  for (const shader of nv.meshShaders) {
    const label = shader.charAt(0).toUpperCase() + shader.slice(1)
    shaderSelect.add(new Option(label, shader, false, shader === 'phong'))
  }
  shaderSelect.onchange = () => {
    if (nv.meshes.length) nv.setMesh(0, { shaderType: shaderSelect.value })
  }
  // supply loader function, fromExt, and toExt (without dots); allenColors only matches Allen brain mesh names
  nv.useLoader(
    async (buffer) => (await glb2mz3(buffer, allenColors)).buffer,
    'glb',
    'mz3',
  ) // ArrayBuffer: NiiVue copies a Uint8Array
  // only now: an earlier change would load before the GLB loader is registered
  meshSelect.onchange = loadSelected
  await loadSelected()
}
