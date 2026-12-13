import * as THREE from 'three'
import { createLens } from '../src/lens'
import { createLighting, lightAt } from '../src/lighting'

// A black/grey edge on the rear wall, facing the camera through the middle
// of a pane. Read actual rendered pixels, independently of office artwork.
export function measureLens() {
  const renderer = new THREE.WebGLRenderer()
  renderer.setSize(384, 384)
  const gl = renderer.getContext()
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(22, 1, 0.1, 110)
  camera.position.set(4.4, 2, 10)
  const light = createLighting(new THREE.Scene(), new THREE.Mesh(), new THREE.Mesh())
  const lens = createLens(light)
  const edge = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.ShaderMaterial({
      uniforms: { intensity: { value: 0.2 } },
      fragmentShader: `
      uniform float intensity;
      void main(){
        gl_FragColor = vec4(vec3(step(192.,gl_FragCoord.x)*intensity),1.);
      }`,
    }),
  )
  edge.position.set(4.4, 2, -10)
  scene.add(edge)
  const sample = (focusZ: number, x = 191) => {
    light.hero.set(4.4, 2, focusZ)
    lens.render(renderer, scene, camera)
    const pixel = new Uint8Array(4)
    gl.readPixels(x, 192, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    return pixel[0]
  }
  try {
    light.setLight(lightAt(0))
    const sharp = sample(-10)
    const lit = sample(-10, 192)
    const behind = sample(0)
    const ahead = sample(-25)
    edge.material.uniforms.intensity.value = 1
    const halo = sample(-10, 189)
    edge.material.uniforms.intensity.value = 0
    light.setLight(lightAt(720))
    const sun = sample(-10)
    edge.position.z = 0
    const blocked = sample(0)
    return { sharp, lit, behind, ahead, halo, sun, blocked }
  } finally {
    lens.dispose()
    light.dispose()
    edge.geometry.dispose()
    edge.material.dispose()
    renderer.dispose()
  }
}
