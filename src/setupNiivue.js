import NiiVue, { SLICE_TYPE } from '@niivue/niivue'
import { glb2mz3 } from './lib/loader'
import { allenColors } from './allenColors'

export async function setupNiivue(element) {
  colorPick.oninput = () => {
    const hex = colorPick.value
    const r = parseInt(hex.slice(1, 3), 16) / 255
    const g = parseInt(hex.slice(3, 5), 16) / 255
    const b = parseInt(hex.slice(5, 7), 16) / 255
    nv.backgroundColor = [r, g, b, 1]
  }
  // x-ray: faintly show meshes and crosshair hidden behind nearer surfaces
  xraySlider.oninput = () => {
    nv.meshXRay = Number(xraySlider.value)
  }
  // option value = GLB url; data-credit = source page shown as attribution
  // the menu is disabled while loading, so a slow earlier download cannot replace a newer selection
  let shownIndex = 0 // menu entry currently displayed
  async function loadSelected() {
    const option = meshSelect.selectedOptions[0]
    meshSelect.disabled = true
    try {
      let url = option.value
      // MorphoSource download URLs lack a .glb extension, which NiiVue uses to pick the loader
      if (!url.endsWith('.glb')) {
        const response = await fetch(url)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        url = new File([await response.arrayBuffer()], `${option.text}.glb`)
      }
      await nv.loadMeshes([{ url }])
      // credit only the mesh actually shown
      credit.href = option.dataset.credit ?? ''
      credit.textContent = option.dataset.creditText ?? ''
      credit.hidden = !option.dataset.credit
      shownIndex = meshSelect.selectedIndex
    } catch (error) {
      alert(`Unable to load ${option.text}: ${error.message}`)
      // a failed download keeps the previous mesh; a failed conversion leaves the viewer empty
      if (nv.meshes.length) meshSelect.selectedIndex = shownIndex
      else credit.hidden = true
    } finally {
      meshSelect.disabled = false
    }
  }
  meshSelect.onchange = loadSelected
  aboutBtn.onclick = async function () {
    alert(`NiiVue glb-loader`)
  }
  const nv = new NiiVue({ backgroundColor: [1, 1, 1, 1], is3DCrosshairVisible: true, sliceType: SLICE_TYPE.RENDER })
  // legend: click a swatch to hide/show a region, double-click to show only it; click a name to move the crosshair
  nv.isLegendToggleEnabled = true
  await nv.attachToCanvas(element)
  for (const shaderType of nv.meshShaders) {
    const btn = document.createElement('button')
    btn.textContent = shaderType
    btn.onclick = () => nv.setMesh(0, { shaderType })
    shaderBtns.append(btn)
  }
  // supply loader function, fromExt, and toExt (without dots); allenColors only matches Allen brain mesh names
  nv.useLoader(async (buffer) => (await glb2mz3(buffer, allenColors)).buffer, 'glb', 'mz3') // ArrayBuffer: NiiVue copies a Uint8Array
  await loadSelected()
}
