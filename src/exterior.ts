import * as THREE from 'three'
import { generator } from './canvas'
import { walls, wallVisible } from './layout'
import { city } from './surfaces'
import type { lightAt } from './lighting'

type Instance = [x: number, y: number, z: number, w: number, h: number, d: number, color: string]

function batch(geometry: THREE.BufferGeometry, material: THREE.Material, objects: Instance[]) {
  const mesh = new THREE.InstancedMesh(geometry, material, objects.length)
  const matrix = new THREE.Matrix4()
  const tint = new THREE.Color()
  objects.forEach(([x, y, z, w, h, d, color], i) => {
    mesh.setMatrixAt(i, matrix.makeScale(w, h, d).setPosition(x, y, z))
    mesh.setColorAt(i, tint.set(color))
  })
  return mesh
}

// Render a neighbourhood with the same projection as the room. Only the
// glass samples this buffer, so the model's silhouette stays on charcoal.
export function createExterior() {
  const scene = new THREE.Scene()
  const horizon = new THREE.Texture(city)
  horizon.colorSpace = THREE.SRGBColorSpace
  horizon.wrapS = THREE.MirroredRepeatWrapping
  horizon.needsUpdate = true
  scene.background = horizon
  const haze = new THREE.Fog(0xd0ecfe, 30, 72)
  scene.fog = haze
  const sun = new THREE.DirectionalLight(0xfff1d3, 2.05)
  const sky = new THREE.HemisphereLight(0xe4f5ff, 0x98acd8, 2.3)
  scene.add(sun, sky)

  const rand = generator()
  const concrete = ['#f8e4c9', '#e5ecf7', '#fff6e1', '#e5d7c7', '#bdcfe6']
  const windows = ['#5693bb', '#8cb4d0', '#447798', '#cae8ef', '#92c1df']
  const leaves = ['#69ae46', '#97c54c', '#398358', '#268567', '#4fa44c']
  const choose = (palette: string[]) => palette[Math.floor(rand() * palette.length)]
  const box = new THREE.BoxGeometry(),
    crown = new THREE.IcosahedronGeometry(1, 1)
  const material = new THREE.MeshLambertMaterial()
  const litWindows = new THREE.MeshLambertMaterial()
  const streets = walls.map((wall) => {
    const blocks: Instance[] = [],
      trees: Instance[] = [],
      lights: Instance[] = []
    for (let x = -34; x < 35; x += 7 + rand() * 3) {
      const z = -14 - rand() * 10,
        roof = -5.15 + rand() * 5.75,
        w = 5 + rand() * 3
      blocks.push([x, roof - 7, z, w, 14, 5, choose(concrete)])
      blocks.push([x, roof, z, w + 0.3, 0.24, 5.26, '#faf7ed'])
      blocks.push([x + 0.66, roof + 0.5, z, 1.98, 0.9, 1.5, '#cedbe3'])
      if (rand() > 0.55) blocks.push([x - 1.54, roof + 1.25, z, 0.09, 2.65, 0.09, '#526680'])
      for (let row = 0; row < 5; row++) {
        const y = roof - 1.15 - 2.18 * row
        for (let col = -2; col <= 2; col++) {
          const panes = (row * 2 + col + Math.floor(x)) % 3 === 0 ? lights : blocks
          panes.push([x + (col * w) / 5.5, y, z + 2.51, w * 0.135, 1.16, 0.06, choose(windows)])
        }
        blocks.push([x, y - 0.75, z + 2.61, w, 0.15, 0.45, '#f5f2e9'])
      }
    }
    for (let x = -25; x <= 25; x += 2.2 + rand() * 2.8) {
      const z = -4 - rand() * 6,
        y = -3 + rand() * 3.65
      blocks.push([x, y - 4, z, 0.43, 8, 0.43, '#5c5648'])
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4,
          r = 0.89 + rand() * 0.68
        trees.push([
          x + Math.cos(a) * 1.44,
          y + rand() * 2.12 - 1.08,
          z + Math.sin(a) * 1.44,
          r,
          r * 1.15,
          r,
          choose(leaves),
        ])
      }
    }
    const street = new THREE.Group()
    street.position.set(wall.x, 0, wall.z)
    street.rotation.y = wall.yaw
    street.add(
      batch(box, material, blocks),
      batch(crown, material, trees),
      batch(box, litWindows, lights),
    )
    scene.add(street)
    return { wall, street }
  })

  const target = new THREE.WebGLRenderTarget(1, 1)
  const texel = new THREE.Vector2()
  const daylight = new THREE.Vector2()
  const glass = new THREE.ShaderMaterial({
    uniforms: {
      outside: { value: target.texture },
      texel: { value: texel },
      daylight: { value: daylight },
    },
    vertexShader: `
      varying vec4 clip;
      varying vec2 pane;
      void main(){
        pane = uv;
        clip = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        gl_Position = clip;
      }`,
    fragmentShader: `
      uniform sampler2D outside;
      uniform vec2 texel, daylight;
      varying vec4 clip;
      varying vec2 pane;
      void main(){
        vec2 p = .5 + .5 * clip.xy/clip.w;
        vec2 r = texel * 1.15;
        vec3 color = texture2D(outside,p).rgb * 4.;
        color += 2. * (texture2D(outside,p + vec2(r.x,0.)).rgb + texture2D(outside,p - vec2(r.x,0.)).rgb
                     + texture2D(outside,p + vec2(0.,r.y)).rgb + texture2D(outside,p - vec2(0.,r.y)).rgb);
        color += texture2D(outside,p+r).rgb + texture2D(outside,p-r).rgb
               + texture2D(outside,p+vec2(r.x,-r.y)).rgb + texture2D(outside,p-vec2(r.x,-r.y)).rgb;
        float gleam = smoothstep(.92,1.,sin(pane.x*14.-pane.y*4. + p.x*2.));
        vec2 edge = min(pane,1.-pane);
        float frame = smoothstep(0.,.065,min(edge.x*1.6,edge.y));
        color /= 16.;
        color *= mix(vec3(1.),vec3(1.24,.65,.40),daylight.y);
        color += daylight.y*vec3(.28,.061,.023) * (.4+.6*pane.y);
        vec3 reflection = mix(vec3(.06,.1,.23),vec3(.76,.92,1.),daylight.x);
        color = mix(color,reflection,.085+.09*gleam) * (.81+.19*frame);
        gl_FragColor = vec4(color,1.);
        #include <colorspace_fragment>
      }`,
  })
  const previous = new THREE.Matrix4()
  let aspect = 0
  function render(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    distance: number,
  ) {
    if (aspect === camera.aspect && previous.equals(camera.matrixWorld)) return
    previous.copy(camera.matrixWorld)
    aspect = camera.aspect
    const height = Math.min(384, Math.round(768 / aspect))
    target.setSize(Math.max(1, Math.round(height * aspect)), Math.max(1, height))
    texel.set(1 / target.width, 1 / target.height)
    const forward = camera.getWorldDirection(new THREE.Vector3())
    const yaw = Math.atan2(forward.x, -forward.z)
    horizon.repeat.set(aspect * 0.35, 0.53)
    horizon.offset.set(0.5 - horizon.repeat.x / 2 + (yaw * 2) / Math.PI, 0.13)
    haze.near = distance + 9
    haze.far = distance + 56
    // Exclude the street behind the eye-facing cutaway, including at corners.
    for (const { wall, street } of streets) street.visible = wallVisible(wall, camera.position)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
  }
  function dispose() {
    scene.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) obj.dispose()
    })
    box.dispose()
    crown.dispose()
    material.dispose()
    litWindows.dispose()
    horizon.dispose()
    target.dispose()
  }
  function setLight({ day, sun: direct, warmth, dx, dz }: ReturnType<typeof lightAt>) {
    daylight.set(day, warmth)
    sun.position.set(-dx, 1, -dz)
    sun.intensity = 2.2 * direct
    sky.intensity = 0.17 + 2.13 * day
    haze.color.setRGB(0.016 + 0.61 * day, 0.032 + 0.81 * day, 0.095 + 0.9 * day)
    scene.backgroundIntensity = 0.048 + 0.952 * day
    litWindows.emissive.setRGB(0.98, 0.56, 0.17).multiplyScalar(1 - day)
    aspect = 0
  }
  return { glass, render, setLight, dispose }
}
