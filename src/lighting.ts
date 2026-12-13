import * as THREE from 'three'
import { halfDepth, halfWidth, sconces, upperLevel } from './layout'

// Local civil time, with a fixed sunrise and sunset for the virtual office.
// dx/dz describe the ground displacement of a shadow per metre of height.
export function lightAt(minutes: number) {
  const hour = minutes / 60
  const noonDistance = Math.abs(hour - 12)
  const day = 1 - THREE.MathUtils.smoothstep(noonDistance, 4.9, 7.25)
  const sun = 1 - THREE.MathUtils.smoothstep(noonDistance, 4.65, 6.4)
  const warmth = THREE.MathUtils.smoothstep(noonDistance, 1.3, 5.45) * day * (hour < 12 ? 0.72 : 1)
  // Let low-angle shadows fade at dusk before switching to the short
  // overhead shadows from the indoor fixtures.
  const outdoor = 1 - THREE.MathUtils.smoothstep(noonDistance, 6.4, 7.25)
  const azimuth = THREE.MathUtils.clamp((hour - 12) / 6, -1, 1)
  return {
    day,
    sun,
    warmth,
    dx: outdoor ? 2.15 * azimuth * outdoor : 0,
    dz: 0.18 + (1.32 + 1.85 * azimuth ** 2) * outdoor,
  }
}

const span = halfWidth * 2 + 12
const resolution = 1792

export function createLighting(scene: THREE.Scene, floor: THREE.Mesh, furniture: THREE.Mesh) {
  const hero = new THREE.Vector3()
  const slope = new THREE.Vector2()
  const daylight = new THREE.Vector3()
  const avatarTint = new THREE.Color()
  // Render the highest caster along each light ray. Reuse the furniture
  // geometry and keep the result until the light changes, even while moving.
  const shadow = new THREE.WebGLRenderTarget(resolution, resolution, {
    format: THREE.RedFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  })
  const casters = new THREE.Scene()
  casters.background = new THREE.Color(0)
  const stamp = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { slope: { value: slope } },
    vertexShader: `
      uniform vec2 slope;
      varying float height;
      void main() {
        height = position.y / 5.;
        gl_Position = vec4((position.xz + slope * position.y) / ${span / 2}., -height, 1.);
      }`,
    fragmentShader: `
      varying float height;
      void main() { gl_FragColor = vec4(height,0.,0.,1.); }`,
  })
  const caster = new THREE.Mesh(furniture.geometry, stamp)
  caster.frustumCulled = false
  casters.add(caster)
  let dirty = true
  function renderShadow(renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
    if (!dirty) return
    renderer.setRenderTarget(shadow)
    renderer.render(casters, camera)
    renderer.setRenderTarget(null)
    dirty = false
  }

  function illuminate(material: THREE.Material, cutaway: boolean, receiver: boolean) {
    material.customProgramCacheKey = () =>
      cutaway ? 'furniture' : receiver ? 'floor' : 'architecture'
    material.onBeforeCompile = (shader) => {
      shader.uniforms.hero = { value: hero }
      shader.uniforms.officeShadow = { value: shadow.texture }
      shader.uniforms.slope = { value: slope }
      shader.uniforms.daylight = { value: daylight }
      shader.vertexShader =
        'varying vec3 worldPos;\n' +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          '#include <project_vertex>\nworldPos=(modelMatrix * vec4(transformed,1.)).xyz;',
        )
      shader.fragmentShader =
        `
        varying vec3 worldPos;
        uniform vec3 hero, daylight;
        uniform vec2 slope;
        uniform sampler2D officeShadow;
      ` + shader.fragmentShader
      if (cutaway)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <clipping_planes_fragment>',
          `
        vec3 axis = normalize(cameraPosition-hero);
        vec3 delta = worldPos-hero;
        float ahead = dot(delta,axis);
        if (worldPos.y > hero.y-.77 && ahead > .1 && dot(delta.xz,axis.xz) > .08) {
          // A narrow vertical aperture keeps the silhouette clear at 15°
          // without erasing the tops of desks just below the player's feet.
          vec3 across = normalize(cross(axis,vec3(0.,1.,0.)));
          vec2 local = vec2(dot(delta,across),dot(delta,cross(across,axis)));
          float radius = length(local / vec2(.66,.96));
          float threshold = smoothstep(1.,1.4,radius);
          float pattern = fract(.25 * (floor(gl_FragCoord.x) + 2.*floor(gl_FragCoord.y)));
          if (pattern >= threshold) discard;
        }
      `,
        )
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        float day = daylight.x, sun = daylight.y, warmth = daylight.z;
        vec3 ambient = mix(vec3(.30,.34,.53), vec3(.92,.91,.94), day);
        ambient *= mix(vec3(1.), vec3(1.06,.75,.59), warmth);

        // Leave warm pools of light over the desks and along the solid walls.
        vec2 desk = abs(worldPos.xz - vec2(0.,.55)) - vec2(4.4,4.75);
        vec2 lamp = abs(worldPos.xz) - vec2(${halfWidth}.,${sconces.side});
        float pool = exp(-dot(desk,desk)*.085) + exp(-dot(lamp,lamp)*.075);
        ambient += (1.-day) * (pool + .17) * vec3(.69,.42,.12);
        vec3 direct = vec3(0.);
        float shade = 0.;
        ${
          receiver
            ? `
        vec2 uvShadow = (worldPos.xz + slope*worldPos.y) / ${span}. + .5;
        for(int i = 0; i<4; i++) {
          vec2 shift = vec2(i%2,i/2)-.5;
          float caster = texture2D(officeShadow, uvShadow + shift * 1.45 / ${resolution}.).r * 5.;
          shade += .25 * smoothstep(.035,.105,caster-worldPos.y);
        }

        // Trace towards the rear wall. Its two pairs of windows, including
        // mullions and transoms, limit the direct sunlight on each surface.
        float rise = (worldPos.z + ${halfDepth}.) / slope.y;
        float y = worldPos.y + rise - ${upperLevel};
        float x = abs(worldPos.x - slope.x*rise);
        float wing = step(9.5,x);
        float offset = abs(x - mix(4.87,13.6,wing));
        float width = mix(2.82,1.88,wing);
        float edge = min(width-offset,min(y-.8,3.72-y));
        float frame = min(abs(mod(offset+.47,.94)-.47),abs(y-2.81));
        float beam = smoothstep(-.07,.07,edge)*smoothstep(.022,.105,frame);
        direct = sun * beam * mix(vec3(.53,.46,.30), vec3(.98,.42,.09),warmth);
        `
            : `
        float sideDistance = abs(abs(worldPos.z) - ${sconces.side});
        vec2 entranceDistance = abs(abs(worldPos.x) - vec2(${sconces.entrance.join(',')}));
        float offset = worldPos.z > ${halfDepth - 0.55} ? min(entranceDistance.x, entranceDistance.y) : sideDistance;
        if (abs(worldPos.x) > ${halfWidth - 0.55} || worldPos.z > ${halfDepth - 0.55}) {
          float d = length(vec2(offset, (worldPos.y - ${upperLevel + sconces.height}) * .8));
          ambient += (1.-day)*vec3(1.45,.83,.25)*exp(-d*1.95);
        }
        `
        }
        outgoingLight *= ambient * (1.-shade*mix(.14,.40,sun)) + direct*(1.-shade);
        #include <opaque_fragment>
      `,
      )
    }
  }
  // Called before avatars are attached. Glass has its own exterior shader.
  scene.traverse((part) => {
    if (part instanceof THREE.Mesh && part.material instanceof THREE.MeshBasicMaterial)
      illuminate(part.material, part === furniture, part === furniture || part === floor)
  })

  function setLight(light: ReturnType<typeof lightAt>) {
    const { day, sun, warmth, dx, dz } = light
    daylight.set(day, sun, warmth)
    slope.set(dx, dz)
    avatarTint.setRGB(
      0.87 + 0.13 * day,
      0.83 + 0.17 * day - 0.1 * warmth,
      0.93 + 0.07 * day - 0.18 * warmth,
    )
    dirty = true
  }
  function dispose() {
    stamp.dispose()
    shadow.dispose()
  }
  return { hero, avatarTint, setLight, renderShadow, dispose }
}
