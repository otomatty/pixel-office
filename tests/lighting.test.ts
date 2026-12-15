import { expect, test } from 'bun:test'
import * as THREE from 'three'
import { createLighting, lightAt } from '../src/lighting'

test('朝と夕方は影が逆方向に伸び、正午は短くなる', () => {
  const morning = lightAt(7 * 60)
  const noon = lightAt(12 * 60)
  const evening = lightAt(17 * 60)
  expect(morning.dx).toBeLessThan(0)
  expect(noon.dx).toBe(0)
  expect(evening.dx).toBeGreaterThan(0)
  for (const low of [morning, evening]) {
    expect(low.dz).toBeGreaterThan(noon.dz)
    expect(low.warmth).toBeGreaterThan(noon.warmth)
  }
  expect(noon.sun).toBe(1)
  expect(evening.warmth).toBeGreaterThan(morning.warmth)
})

test('日没前に影の長さを保って日差しが弱まり、深夜は照明が安定する', () => {
  const early = lightAt(17 * 60)
  const late = lightAt(18 * 60)
  expect(late.sun).toBeLessThan(early.sun)
  expect(late.sun).toBeGreaterThan(0)
  expect(late.dz).toBeGreaterThan(early.dz)
  const night = lightAt(21 * 60)
  expect(night).toMatchObject({ sun: 0, day: 0, warmth: 0, dx: 0 })
  expect(lightAt(23 * 60 + 59)).toEqual(lightAt(0))
  expect(lightAt(5 * 60 + 45).day).toBeGreaterThan(night.day)
})

test('1日を通して投影方向と光量は連続し、ゼロ除算が起きない', () => {
  let previous = lightAt(0)
  for (let minute = 1; minute < 1440; minute++) {
    const light = lightAt(minute)
    for (const level of [light.day, light.sun, light.warmth]) {
      expect(level >= 0 && level <= 1).toBe(true)
    }
    expect(Math.abs(light.day - previous.day)).toBeLessThan(0.02)
    expect(Math.abs(light.sun - previous.sun)).toBeLessThan(0.02)
    expect(light.dz).toBeGreaterThan(0)
    expect(Math.abs(light.dx - previous.dx)).toBeLessThan(0.1)
    expect(Math.abs(light.dz - previous.dz)).toBeLessThan(0.1)
    previous = light
  }
})

test('カメラの回転では影を描き直さず、歩行・段差・退出で人物の影だけを更新する', () => {
  const light = createLighting(new THREE.Scene(), new THREE.Mesh(), new THREE.Mesh())
  const camera = new THREE.PerspectiveCamera()
  const sprite = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 1.7), new THREE.MeshBasicMaterial())
  const actor = light.attachActor(sprite)
  const rendered: THREE.Scene[] = []
  const renderer = {
    setRenderTarget() {},
    render(scene: THREE.Scene) {
      rendered.push(scene)
    },
  } as unknown as THREE.WebGLRenderer
  const feet = new THREE.Vector3()
  const idle = new THREE.Texture()
  const step = new THREE.Texture()
  const draw = (pose: THREE.Texture, center?: number, scale?: number) => {
    rendered.length = 0
    actor.update(feet, pose, center, scale)
    light.renderShadow(renderer, camera)
    return rendered.length
  }
  light.setLight(lightAt(7 * 60))
  expect(draw(idle)).toBe(2)
  const actors = rendered[1]
  const caster = actors.children[0] as THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  expect(caster.rotation.y).toBeLessThan(0)
  camera.rotation.y = sprite.rotation.y = Math.PI / 2
  sprite.scale.y = 1.55
  expect(draw(idle)).toBe(0)
  expect(caster.scale.y).toBe(1)
  expect(draw(step)).toBe(1)
  expect(rendered[0]).toBe(actors)
  expect(caster.material.uniforms.pose.value).toBe(step)
  feet.y = 0.54
  expect(draw(step)).toBe(1)
  expect(caster.position.y).toBeCloseTo(1.38)
  light.setLight(lightAt(17 * 60))
  expect(draw(step)).toBe(2)
  expect(caster.rotation.y).toBeGreaterThan(0)
  const seated = new THREE.Texture()
  expect(draw(seated, 1.05, 0.92)).toBe(1)
  expect(caster.position.y).toBeCloseTo(1.59)
  expect(caster.scale.y).toBe(0.92)
  expect(caster.geometry).not.toBe(sprite.geometry)
  expect(draw(seated, 1.05, 0.92)).toBe(0)
  expect(draw(idle)).toBe(1)
  expect(caster.scale.y).toBe(1)
  rendered.length = 0
  actor.dispose()
  light.renderShadow(renderer, camera)
  expect(rendered.length).toBe(1)
  expect(rendered[0]).toBe(actors)
  expect(actors.children).toHaveLength(0)
  light.dispose()
})

test('家具は床と同じ不透明な描画で影を受け、壁や人物と日照を共有する', () => {
  const scene = new THREE.Scene()
  const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  const floor = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  const desk = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  scene.add(wall, floor, desk)
  const light = createLighting(scene, floor, desk)
  const sprite = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial())
  const actor = light.attachActor(sprite)
  function compile(material: THREE.Material) {
    const shader = { ...THREE.ShaderLib.basic, uniforms: {} } as Parameters<
      typeof material.onBeforeCompile
    >[0]
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)
    return shader
  }
  const materials = [desk, floor, wall, sprite].map((mesh) => mesh.material)
  expect(desk.material.customProgramCacheKey()).toBe(floor.material.customProgramCacheKey())
  expect(new Set(materials.map((m) => m.customProgramCacheKey())).size).toBe(3)
  const [furniture, ground, architecture, character] = materials.map(compile)
  expect(furniture.fragmentShader).toBe(ground.fragmentShader)
  expect(furniture.fragmentShader).toContain('#include <clipping_planes_fragment>')
  expect(furniture.uniforms).not.toHaveProperty('hero')
  expect(furniture.uniforms).not.toHaveProperty('seatHeight')
  expect(ground.fragmentShader).toContain('texture2D(actorShadow')
  expect(architecture.fragmentShader).not.toContain('texture2D(actorShadow')
  expect(character.vertexShader).toContain('rimOffset =')
  expect(character.fragmentShader).toContain('texture2D(map,vMapUv + rimOffset)')
  light.setLight(lightAt(720))
  for (const shader of [furniture, ground, architecture, character]) {
    expect(shader.uniforms.daylight.value).toBe(light.daylight)
    expect(shader.uniforms.slope.value).toBe(light.slope)
  }
  actor.dispose()
  light.dispose()
})
