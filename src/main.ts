import './light.css'
import { setupNiivue } from './setupNiivue'

const canvas = document.querySelector<HTMLCanvasElement>('#nvCanvas')
if (canvas) setupNiivue(canvas)
