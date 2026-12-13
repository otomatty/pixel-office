import * as THREE from 'three'
import { generator } from './canvas'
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

// Project a world point back to the glazing. Both the volume and the
// surfaces use these openings, including the dividers in each window.
export const windowTransmission = `
  float windowLight(vec3 p, vec2 slope) {
    float rise = (p.z + ${halfDepth}.) / slope.y;
    float y = p.y + rise - ${upperLevel};
    float x = abs(p.x - slope.x*rise);
    float wing = step(9.5,x);
    float offset = abs(x - mix(4.87,13.6,wing));
    float width = mix(2.82,1.88,wing);
    float edge = min(width-offset,min(y-.8,3.72-y));
    float frame = min(abs(mod(offset+.47,.94)-.47),abs(y-2.81));
    return smoothstep(-.07,.07,edge)*smoothstep(.022,.105,frame);
  }
`

const span = halfWidth * 2 + 12
const resolution = 1792

function shadowLayer() {
  const target = new THREE.WebGLRenderTarget(resolution, resolution, {
    format: THREE.RedFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  })
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0)
  return { scene, target, dirty: true }
}

function shadowMaterial(slope: THREE.Vector2, actor: boolean) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { slope: { value: slope }, pose: { value: null } },
    vertexShader: `
      uniform vec2 slope;
      varying float height;
      varying vec2 silhouetteUv;
      void main() {
        vec3 p = (modelMatrix * vec4(position, 1.)).xyz;
        height = p.y / 5.;
        silhouetteUv = uv;
        gl_Position = vec4((p.xz + slope * p.y) / ${span / 2}., -height, 1.);
      }`,
    fragmentShader: `
      varying float height;
      varying vec2 silhouetteUv;
      uniform sampler2D pose;
      void main() {
        ${actor ? 'if(texture2D(pose, silhouetteUv).a < .45) discard;' : ''}
        gl_FragColor = vec4(height,0.,0.,1.);
      }`,
  })
}

// The two alpha samples pick out opposite contours, including the gaps
// between walking limbs. Leave the painted facial features intact.
function lightSprite(
  material: THREE.MeshBasicMaterial,
  slope: THREE.Vector2,
  daylight: THREE.Vector3,
) {
  material.customProgramCacheKey = () => 'lit-sprite'
  material.onBeforeCompile = (shader) => {
    shader.uniforms.slope = { value: slope }
    shader.uniforms.daylight = { value: daylight }
    shader.vertexShader =
      'uniform vec2 slope; varying vec2 rimOffset;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
        #include <project_vertex>
        vec3 light = normalize(vec3(-slope.x,1.,-slope.y));
        rimOffset = vec2(dot(light,modelMatrix[0].xyz),light.y) * vec2(.022,.017);
      `,
      )
    shader.fragmentShader =
      'uniform vec3 daylight; varying vec2 rimOffset;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        float rim = 1. - texture2D(map,vMapUv + rimOffset).a;
        float shade = 1. - texture2D(map,vMapUv - rimOffset*1.6).a;
        outgoingLight *= 1. - shade * vec3(.32,.23,.14);
        vec3 tint = mix(vec3(1.,.84,.52),vec3(1.,.51,.16),daylight.z);
        outgoingLight += rim * tint * (.09 + .34 * daylight.y) * (.36 + .64*vMapUv.y);
        #include <opaque_fragment>
      `,
      )
  }
}

// Dust stays in world space. Moving through the room changes the parallax,
// while idle tabs never have to schedule an extra animation frame.
function litDust(slope: THREE.Vector2, daylight: THREE.Vector3) {
  const rand = generator()
  const points = []
  for (let i = 0; i < 650; i++) {
    points.push((rand() * 2 - 1) * halfWidth, upperLevel + rand() * 3.5, rand() * 9 - halfDepth)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { slope: { value: slope }, daylight: { value: daylight } },
    vertexShader: `
      ${windowTransmission}
      uniform vec2 slope;
      uniform vec3 daylight;
      varying float glint;
      void main() {
        vec4 view = modelViewMatrix * vec4(position,1.);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(85. / -view.z,1.,5.);
        glint = daylight.y * windowLight(position,slope) * (.25+.23*sin(43.*position.x));
      }`,
    fragmentShader: `
      varying float glint;
      void main() {
        float falloff = 1.-smoothstep(.06,.5,length(gl_PointCoord-.5));
        gl_FragColor = vec4(1.,.84,.46,falloff*glint);
      }`,
  })
  return new THREE.Points(geometry, material)
}

export function createLighting(scene: THREE.Scene, floor: THREE.Mesh, furniture: THREE.Mesh) {
  const hero = new THREE.Vector3()
  const seatHeight = { value: 0 }
  const slope = new THREE.Vector2()
  const daylight = new THREE.Vector3()
  const avatarTint = new THREE.Color()
  const dust = litDust(slope, daylight)
  scene.add(dust)
  // Project the silhouettes separately. Walking changes a few quads, not the
  // thousands of static surfaces in the furniture map.
  const objects = shadowLayer()
  const actors = shadowLayer()
  const stamp = shadowMaterial(slope, false)
  const caster = new THREE.Mesh(furniture.geometry, stamp)
  caster.frustumCulled = false
  objects.scene.add(caster)

  function attachActor(sprite: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>) {
    const material = shadowMaterial(slope, true)
    const silhouette = new THREE.Mesh(sprite.geometry.clone(), material)
    silhouette.frustumCulled = false
    actors.scene.add(silhouette)
    lightSprite(sprite.material, slope, daylight)

    // The caster always faces along the light axis. Its dimensions are
    // independent of the extra screen-space height used for steep cameras.
    function update(feet: THREE.Vector3, pose: THREE.Texture, center = 0.84, scale = 1) {
      const yaw = Math.atan2(slope.x, slope.y)
      const pos = silhouette.position
      const y = feet.y + center
      if (
        pos.x === feet.x &&
        pos.y === y &&
        pos.z === feet.z &&
        silhouette.scale.y === scale &&
        silhouette.rotation.y === yaw &&
        material.uniforms.pose.value === pose
      )
        return
      pos.set(feet.x, y, feet.z)
      silhouette.scale.setScalar(scale)
      silhouette.rotation.y = yaw
      material.uniforms.pose.value = pose
      actors.dirty = true
    }
    function dispose() {
      silhouette.removeFromParent()
      silhouette.geometry.dispose()
      material.dispose()
      actors.dirty = true
    }
    return { update, dispose }
  }

  function renderShadow(renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
    for (const layer of [objects, actors]) {
      if (!layer.dirty) continue
      renderer.setRenderTarget(layer.target)
      renderer.render(layer.scene, camera)
      renderer.setRenderTarget(null)
      layer.dirty = false
    }
  }

  function illuminate(material: THREE.Material, cutaway: boolean, receiver: boolean) {
    material.customProgramCacheKey = () =>
      cutaway ? 'furniture' : receiver ? 'floor' : 'architecture'
    material.onBeforeCompile = (shader) => {
      shader.uniforms.hero = { value: hero }
      shader.uniforms.seatHeight = seatHeight
      shader.uniforms.officeShadow = { value: objects.target.texture }
      shader.uniforms.actorShadow = { value: actors.target.texture }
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
        uniform float seatHeight;
        uniform vec2 slope;
        uniform sampler2D officeShadow, actorShadow;
        ${windowTransmission}
      ` + shader.fragmentShader
      if (cutaway)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <clipping_planes_fragment>',
          `
        vec3 axis = normalize(cameraPosition-hero);
        vec3 delta = worldPos-hero;
        float ahead = dot(delta,axis);
        // A seated player needs the cushion, arms and backrest in front of
        // their silhouette. Still cut away monitors obscuring the face.
        float separation = length(delta.xz);
        bool support = seatHeight > 0. && (separation < (seatHeight > .75 ? 1.18 : .59)
          || (delta.y < seatHeight - .42 && separation < 1.58));
        if (!support && worldPos.y > hero.y-.77 && ahead > .1 && dot(delta.xz,axis.xz) > .08) {
          // A narrow vertical aperture keeps the silhouette clear at 15°
          // without erasing the tops of desks just below the player's feet.
          vec3 across = normalize(cross(axis,vec3(0.,1.,0.)));
          vec2 local = vec2(dot(delta,across),dot(delta,cross(across,axis)));
          float radius = length(local / vec2(.66,.96));
          if (seatHeight > .75) {
            // On a bench or sofa the legs are visible all the way to the
            // boots. Cut through tall foreground furniture down to that level.
            local.y -= seatHeight - .5;
            radius = length(local / vec2(.58,.83));
          } else if (seatHeight > 0.) {
            local.y -= seatHeight - .32;
            radius = length(local / vec2(.52,.59));
          }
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
          vec2 tap = uvShadow + shift * 1.45 / ${resolution}.;
          float caster = max(texture2D(officeShadow,tap).r, texture2D(actorShadow,tap).r) * 5.;
          shade += .25 * smoothstep(.035,.105,caster-worldPos.y);
        }

        float beam = windowLight(worldPos,slope);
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
    dust.visible = sun > 0
    slope.set(dx, dz)
    avatarTint.setRGB(
      0.87 + 0.13 * day,
      0.83 + 0.17 * day - 0.1 * warmth,
      0.93 + 0.07 * day - 0.18 * warmth,
    )
    objects.dirty = actors.dirty = true
  }
  function dispose() {
    dust.removeFromParent()
    dust.geometry.dispose()
    dust.material.dispose()
    stamp.dispose()
    objects.target.dispose()
    actors.target.dispose()
  }
  return {
    hero,
    seatHeight,
    avatarTint,
    slope,
    daylight,
    attachActor,
    setLight,
    renderShadow,
    dispose,
  }
}
