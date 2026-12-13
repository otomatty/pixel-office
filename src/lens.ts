import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { halfDepth, halfWidth, upperLevel } from './layout'
import { type createLighting, windowTransmission } from './lighting'

const depth = `
  uniform sampler2D sceneDepth, sceneColor;
  uniform vec2 planes;
  varying vec2 tc;
  float distanceAt(vec2 uv) {
    float d = texture2D(sceneDepth, uv).r;
    return planes.x * planes.y / mix(planes.y, planes.x, d);
  }
`

// Integrate only the sunlit part of the view ray, ending at the first visible
// surface. The ray has a view-space Z of -1 so the parameter is camera depth.
const lightPass = `
  ${depth}
  ${windowTransmission}
  varying vec3 ray;
  uniform mat4 eyeTransform;
  uniform vec2 slope, texel;
  uniform vec3 daylight;

  float shafts(float z) {
    if (daylight.y <= 0. || z >= planes.y) return 0.;
    vec3 origin = eyeTransform[3].xyz;
    const float top = ${upperLevel + 3.72};
    vec3 lo = vec3(-${halfWidth}.,0.,-${halfDepth}.);
    vec3 hi = vec3(${halfWidth}.,top,min(${halfDepth}.,lo.z+top*slope.y));
    vec3 inv = 1. / (ray+vec3(1e-6));
    vec3 a = (lo-origin)*inv, b = (hi-origin)*inv;
    vec3 entry = min(a,b), exitAt = max(a,b);
    float start = max(max(entry.x,entry.y),max(0.,entry.z));
    float end = min(min(exitAt.x,exitAt.y),min(z,exitAt.z));
    if (end <= start) return 0.;
    float stride = (end-start)/20.;
    float sum = 0.;
    for (int i=0;i<20;i++) {
      vec3 p = origin + ray * (start+(float(i)+.5)*stride);
      sum += windowLight(p,slope) * exp(-.13*(p.z-lo.z));
    }
    return daylight.y * (1.-exp(-.083*sum*stride*length(ray)));
  }

  vec3 highlight(vec2 uv) {
    vec3 color = texture2D(sceneColor,uv).rgb;
    float brightness = dot(color,vec3(.3,.6,.1));
    return color * smoothstep(.48,.86,brightness);
  }
  void main() {
    vec2 offset = texel * .85;
    vec3 bright = highlight(tc+offset) + highlight(tc-offset)
                + highlight(tc+vec2(offset.x,-offset.y)) + highlight(tc+vec2(-offset.x,offset.y));
    gl_FragColor = vec4(bright*.25,shafts(distanceAt(tc)));
  }
`

const blur = `
  uniform sampler2D source;
  uniform vec2 axis;
  varying vec2 tc;
  void main() {
    vec3 sum = texture2D(source,tc).rgb * .2;
    for(int i=1;i<=4;i++) {
      vec2 offset = float(i)*axis;
      sum += (texture2D(source,tc+offset).rgb + texture2D(source,tc-offset).rgb)
             * (.2-.04*float(i));
    }
    gl_FragColor = vec4(sum,1.);
  }
`

const composite = `
  ${depth}
  uniform sampler2D lightMap, bloom;
  uniform float focus;
  uniform vec3 daylight;
  uniform vec2 texel;

  vec3 lensBlur(vec3 color,float z) {
    // Keep the entire sprite and its immediate surroundings sharp, even
    // when the camera tilts down or eases between different floor levels.
    float defocus = max(0.,abs(z-focus)-1.65);
    float radius = min(.006, .019*defocus/z) * clamp(31./focus,.5,1.);
    if (radius < .45*texel.y) return color;
    vec2 scale = texel * (radius/texel.y);
    vec2 dir = vec2(1.,0.);
    float weight = 1.;
    for(int i=0;i<12;i++) {
      // Golden-angle disk. Reject taps across depth edges, particularly
      // those on the focused side of a character's silhouette.
      vec2 uv = tc + dir * scale * sqrt((float(i)+.5)/12.);
      float delta = abs(distanceAt(uv)-z);
      float w = 1.-smoothstep(.7,2.8,delta);
      color += texture2D(sceneColor,uv).rgb * w;
      weight += w;
      dir = mat2(-.73737,.67549,-.67549,-.73737) * dir;
    }
    return color / weight;
  }

  void main() {
    float z = distanceAt(tc);
    vec3 color = texture2D(sceneColor,tc).rgb;
    if (z < planes.y) {
      color = lensBlur(color,z);
      vec3 glow = texture2D(bloom,tc).rgb * mix(.62,.34,daylight.x);
      vec3 sun = mix(vec3(1.,.88,.60),vec3(1.,.49,.15),daylight.z);
      glow += sun * texture2D(lightMap,tc).a;
      color += (1.-color)*glow;
    }
    gl_FragColor = vec4(color,1.);
    #include <colorspace_fragment>
  }
`

function pass(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms,
    vertexShader: `
      varying vec2 tc;
      varying vec3 ray;
      uniform mat4 eyeTransform, unproject;
      void main(){
        tc=uv;
        gl_Position=vec4(position.xy,0.,1.);
        ray = mat3(eyeTransform) * (unproject * vec4(position.xy,1.,1.)).xyz;
      }`,
    fragmentShader,
  })
}

export function createLens({ hero, slope, daylight }: ReturnType<typeof createLighting>) {
  const frame = new THREE.WebGLRenderTarget(1, 1, {
    depthTexture: new THREE.DepthTexture(1, 1),
    colorSpace: THREE.SRGBColorSpace,
  })
  const light = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false })
  const horizontal = light.clone(),
    bloom = light.clone()
  const size = new THREE.Vector2()
  const center = new THREE.Vector3()
  const inputs = {
    sceneColor: { value: frame.texture },
    sceneDepth: { value: frame.depthTexture },
    planes: { value: new THREE.Vector2() },
    texel: { value: new THREE.Vector2() },
    daylight: { value: daylight },
  }
  const lighting = pass(lightPass, {
    ...inputs,
    slope: { value: slope },
    eyeTransform: { value: new THREE.Matrix4() },
    unproject: { value: new THREE.Matrix4() },
  })
  const blurX = pass(blur, {
    source: { value: light.texture },
    axis: { value: new THREE.Vector2() },
  })
  const blurY = pass(blur, {
    source: { value: horizontal.texture },
    axis: { value: new THREE.Vector2() },
  })
  const finish = pass(composite, {
    ...inputs,
    focus: { value: 0 },
    lightMap: { value: light.texture },
    bloom: { value: bloom.texture },
  })
  const quad = new FullScreenQuad(lighting)

  function render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    softwareAuto = false,
  ) {
    const { x: w, y: h } = renderer.getDrawingBufferSize(size)
    frame.setSize(w, h)
    // Avoid multisample buffers on software renderers and very large displays.
    const samples = !softwareAuto && w * h <= 2560 * 1440 ? 2 : 0
    if (frame.samples !== samples) {
      frame.dispose()
      frame.samples = samples
    }
    for (const target of [light, horizontal, bloom])
      target.setSize(Math.ceil(w / 3), Math.ceil(h / 3))
    renderer.setRenderTarget(frame)
    renderer.render(scene, camera)

    inputs.planes.value.set(camera.near, camera.far)
    inputs.texel.value.set(1 / w, 1 / h)
    lighting.uniforms.eyeTransform.value = camera.matrixWorld
    lighting.uniforms.unproject.value = camera.projectionMatrixInverse
    finish.uniforms.focus.value = -center.copy(hero).applyMatrix4(camera.matrixWorldInverse).z
    blurX.uniforms.axis.value.set((0.005 * h) / w, 0)
    blurY.uniforms.axis.value.set(0, 0.005)
    function apply(shader: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
      renderer.setRenderTarget(target)
      quad.material = shader
      quad.render(renderer)
    }
    apply(lighting, light)
    apply(blurX, horizontal)
    apply(blurY, bloom)
    apply(finish, null)
  }
  function dispose() {
    for (const item of [frame, light, horizontal, bloom, lighting, blurX, blurY, finish, quad])
      item.dispose()
  }
  return { render, dispose }
}
