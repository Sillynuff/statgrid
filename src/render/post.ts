// Etterbehandling av bildet: svak glød på lyse punkter, fargegradering (metning, kontrast, varme høylys)
// og tilt-shift-uskarphet øverst og nederst som gir brettet et miniatyrpreg.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/** Fargegradering og tilt-shift i ett pass. Jobber på ferdige sRGB-verdier (etter OutputPass). */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uSaturation: { value: 1.15 },
    uVibrance: { value: 0.26 },
    uContrast: { value: 1.06 },
    uWarmth: { value: 1 },
    uTilt: { value: 0 },
    uFocusY: { value: 0.46 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uSaturation, uVibrance, uContrast, uWarmth, uTilt, uFocusY;
    varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      // Tilt-shift: skarpt bånd litt under midten, gradvis uskarpere mot toppen og bunnen
      float blur = smoothstep(0.16, 0.62, abs(vUv.y - uFocusY)) * uTilt;
      if (blur > 0.02) {
        vec2 px = blur * 3.2 / uResolution;
        vec3 acc = c;
        for (int i = 0; i < 8; i++) {
          float a = float(i) * 0.785398 + 0.39;
          vec2 o = vec2(cos(a), sin(a));
          acc += texture2D(tDiffuse, vUv + o * px).rgb;
          acc += texture2D(tDiffuse, vUv + o * px * 0.5).rgb;
        }
        c = acc / 17.0;
      }
      // Metning: de matteste fargene løftes mest (vibrance), så hud og snø ikke blir glorete
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
      c = mix(vec3(l), c, uSaturation + uVibrance * (1.0 - sat));
      // Kontrast rundt midttonene
      c = (c - 0.5) * uContrast + 0.5;
      // Varme høylys og litt kjøligere skygger
      c += uWarmth * (vec3(0.035, 0.015, -0.02) * smoothstep(0.45, 1.0, l) + vec3(-0.01, 0.0, 0.02) * (1.0 - smoothstep(0.0, 0.35, l)));
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

export class PostFX {
  enabled = true;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private grade: ShaderPass;

  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    // Egen kantutjevning (MSAA), siden renderens antialias ikke gjelder for etterbehandlingen
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    // Bare det som er klart lysere enn hvitt gløder: bylys, strømpulser og glitter i vannet
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.32, 0.55, 1.15);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.setSize(renderer.domElement.clientWidth, renderer.domElement.clientHeight);
  }

  setSize(w: number, h: number) {
    const pr = this.renderer.getPixelRatio();
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    (this.grade.uniforms.uResolution.value as THREE.Vector2).set(w * pr, h * pr);
  }

  /** tilt: 0–1, hvor sterk miniatyr-uskarpheten skal være (avhenger av kameravinkel og avstand) */
  render(tilt: number) {
    this.grade.uniforms.uTilt.value = tilt;
    this.composer.render();
  }
}
