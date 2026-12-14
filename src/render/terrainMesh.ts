import * as THREE from 'three';
import { Terrain, T_SEA, T_LAND, T_FOREIGN, T_LAKE } from '../world/terrain';
import { clamp, lerp, valueNoise } from '../world/noise';
import { hexDirs, hexCenter, HEX_CORNERS, worldToHex } from '../world/hex';
import { WORLD_W, WORLD_H } from '../world/projection';

/** Høyde per nivå. Lavere enn rutebredden tilsier, så fjellene blir terrasser og ikke søyler. */
export const VH = 0.3;
export const SEA_Y = -0.08;
/** Avfasingen på rutekanten: toppflaten går ut til BEVEL_IN av radien, og kanten faller BEVEL_H */
export const BEVEL_IN = 0.86;
export const BEVEL_H = 0.07;

export function tileTop(t: Terrain, k: number): number {
  const ty = t.type[k];
  if (ty === T_SEA) return t.level[k] * 0.25;
  return t.level[k] * VH;
}
/** Overflatehøyde der man kan plassere ting (vannflate for sjø) */
export function surfaceY(t: Terrain, i: number, j: number): number {
  if (i < 0 || j < 0 || i >= t.W || j >= t.H) return SEA_Y;
  const k = j * t.W + i;
  return t.type[k] === T_SEA ? SEA_Y : tileTop(t, k);
}

/** Overflatehøyde i et verdenspunkt (x, z) */
export function surfaceAt(t: Terrain, x: number, z: number): number {
  const [i, j] = worldToHex(x, z);
  return surfaceY(t, i, j);
}

export type Overlay = 'none' | 'river' | 'hydro' | 'wind' | 'offshore' | 'solar' | 'coast';

type RGB = [number, number, number];
const hex = (h: string): RGB => {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
};
const C = {
  // Brettspillpalett: mettede, varme farger med tydelige soner
  grass: hex('#8fc457'), grassN: hex('#a9bd6a'), forest: hex('#5c9b46'), heath: hex('#b0a46a'),
  rock: hex('#9b8f86'), snow: hex('#f5f8fc'), beach: hex('#ead79c'), lake: hex('#5cc0e6'),
  seaShallow: hex('#4fc3bb'), seaDeep: hex('#245a8a'), foreignDark: hex('#b1aa9b'), foreignLight: hex('#dcd6c7'),
};
const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

function heat(q: number): RGB {
  // rød -> gul -> grønn -> cyan
  const stops: [number, RGB][] = [[0, hex('#7b2a2a')], [0.3, hex('#c9573a')], [0.5, hex('#f0c040')], [0.7, hex('#7fd65a')], [1, hex('#2fe0c8')]];
  for (let s = 1; s < stops.length; s++) {
    if (q <= stops[s][0]) {
      const t = (q - stops[s - 1][0]) / (stops[s][0] - stops[s - 1][0]);
      return mix(stops[s - 1][1], stops[s][1], t);
    }
  }
  return stops[stops.length - 1][1];
}

const C_RIVER_SUMMER = new THREE.Color('#3f9bd6');
const C_RIVER_WINTER = new THREE.Color('#cfe4f0');
/** Bredden på elvebåndet (verdensenheter; ruta er 2 bred) */
const RIVER_W = 0.34;

/**
 * Elvebånd: fra midten av hver elverute ut til kanten mot hver nabo elva renner til.
 * Er naboen lavere (land eller vann), tegnes en foss ned langs kanten.
 */
function buildRiverGeometry(t: Terrain): THREE.BufferGeometry {
  const W = t.W, H = t.H;
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], n: number[]) => {
    const base = pos.length / 3;
    for (const v of [a, b, c, d]) { pos.push(v[0], v[1], v[2]); nor.push(n[0], n[1], n[2]); }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const lift = 0.02;
  for (let j = 0; j < H; j++) {
    const dirs = hexDirs(j);
    for (let i = 0; i < W; i++) {
      const k = j * W + i, links = t.riverLinks[k];
      if (!links) continue;
      const y = tileTop(t, k) + lift;
      const [cx, cz] = hexCenter(i, j);
      // Ledd i midten (sekskant), så båndene møtes pent
      const base = pos.length / 3;
      pos.push(cx, y, cz); nor.push(0, 1, 0);
      for (let c = 0; c < 6; c++) {
        pos.push(cx + HEX_CORNERS[c][0] * RIVER_W * 0.5, y, cz + HEX_CORNERS[c][1] * RIVER_W * 0.5); nor.push(0, 1, 0);
      }
      for (let c = 0; c < 6; c++) idx.push(base, base + 1 + ((c + 1) % 6), base + 1 + c);
      for (let d = 0; d < 6; d++) {
        if (!(links & (1 << d))) continue;
        const a = HEX_CORNERS[d], b = HEX_CORNERS[(d + 1) % 6];
        const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2; // kantmidtpunkt (avstand 1 fra midten)
        const ux = mx, uz = mz; // enhetsvektor ut mot naboen
        const px = -uz * RIVER_W * 0.5, pz = ux * RIVER_W * 0.5;
        // Flatt over toppen, så ned langs avfasingen til kanten
        const ix = cx + mx * BEVEL_IN, iz = cz + mz * BEVEL_IN;
        const ex = cx + mx, ez = cz + mz, ey = y - BEVEL_H;
        quad([cx - px, y, cz - pz], [cx + px, y, cz + pz], [ix + px, y, iz + pz], [ix - px, y, iz - pz], [0, 1, 0]);
        quad([ix - px, y, iz - pz], [ix + px, y, iz + pz], [ex + px, ey, ez + pz], [ex - px, ey, ez - pz], [ux * 0.5, 0.86, uz * 0.5]);
        // Foss ned mot lavere nabo
        const ni = i + dirs[d][0], nj = j + dirs[d][1];
        if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
        const nk = nj * W + ni;
        const ny = t.type[nk] === T_SEA ? SEA_Y + lift : tileTop(t, nk) - BEVEL_H + lift;
        if (ny < ey - 0.01) quad([ex - px, ey, ez - pz], [ex + px, ey, ez + pz], [ex + px, ny, ez + pz], [ex - px, ny, ez - pz], [ux, 0, uz]);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/**
 * Skum langs kysten: en stripe innerst i hver sjørute langs kanten mot land.
 * Hvit ytterst mot land, svart (usynlig med additiv blanding) innover, så den tones ut.
 */
function buildFoamGeometry(t: Terrain): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const y = SEA_Y + 0.006, IN = 0.8;
  for (let j = 0; j < t.H; j++) {
    const dirs = hexDirs(j);
    for (let i = 0; i < t.W; i++) {
      if (t.type[j * t.W + i] !== T_SEA) continue;
      const [cx, cz] = hexCenter(i, j);
      for (let d = 0; d < 6; d++) {
        const ni = i + dirs[d][0], nj = j + dirs[d][1];
        if (ni < 0 || nj < 0 || ni >= t.W || nj >= t.H) continue;
        const nt = t.type[nj * t.W + ni];
        if (nt === T_SEA || nt === T_LAKE) continue;
        const a = HEX_CORNERS[d], b = HEX_CORNERS[(d + 1) % 6];
        const base = pos.length / 3;
        pos.push(cx + a[0], y, cz + a[1], cx + b[0], y, cz + b[1], cx + b[0] * IN, y, cz + b[1] * IN, cx + a[0] * IN, y, cz + a[1] * IN);
        col.push(1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0);
        idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

export class TerrainMesh {
  mesh: THREE.Mesh;
  water: THREE.Mesh;
  /** Elvene som smale bånd oppå landrutene, med fosser der elva går ned et nivå */
  rivers: THREE.Mesh;
  /** Skum langs kysten (pulserer svakt) */
  foam: THREE.Mesh;
  /** Tid for bølgemønsteret i vannet */
  waterTime = { value: 0 };
  private riverMat: THREE.MeshLambertMaterial;
  private t: Terrain;
  private vTile: Uint32Array;
  private vShade: Float32Array;
  private colors: Float32Array;
  private tileSummer: Float32Array;
  private tileWinter: Float32Array;
  private jitter: Float32Array;
  /** Snødekte ruter om sommeren og om vinteren */
  snowSummer: Uint8Array;
  snowWinter: Uint8Array;
  /** Gjeldende blanding mellom sommer (0) og vinter (1) */
  blend = 0;
  overlay: Overlay = 'none';
  overlayQuality: ((i: number, j: number) => number) | null = null;
  /** Fargetone for enkeltruter (f.eks. tettsted på byrutene), blandes inn før snøen */
  private tints = new Map<number, RGB>();
  /** Ruter utenfor spillbrettet (opplæringen): tegnes som nedtonet pergament */
  private offBoard: Set<number> | null = null;

  constructor(t: Terrain) {
    this.t = t;
    const W = t.W, H = t.H;
    // Skriv rett inn i forhåndsallokerte typede lister (raskere enn vanlige lister ved oppstart).
    // Hver rute har høyst 1 + 6 + 6·4 + 6·4 hjørner og 6·3 + 6·6 + 6·6 indekser.
    const maxV = W * H * 55, maxI = W * H * 90;
    const pos = new Float32Array(maxV * 3), nor = new Float32Array(maxV * 3), tileIdx = new Uint32Array(maxV), shade = new Float32Array(maxV);
    const idxBuf = new Uint32Array(maxI);
    let nv = 0, ni = 0;
    const idx = { push: (...v: number[]) => { for (const x of v) idxBuf[ni++] = x; } };
    const top = (i: number, j: number) => (i < 0 || j < 0 || i >= W || j >= H ? -1.2 : tileTop(t, j * W + i));
    this.jitter = new Float32Array(W * H);
    for (let k = 0; k < W * H; k++) this.jitter[k] = valueNoise((k % W) * 0.9, Math.floor(k / W) * 0.9, 3) * 0.5 + Math.random() * 0.5;

    const vert = (x: number, y: number, z: number, n: number[], k: number, sh: number) => {
      const o = nv * 3;
      pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
      nor[o] = n[0]; nor[o + 1] = n[1]; nor[o + 2] = n[2];
      tileIdx[nv] = k;
      shade[nv] = sh;
      return nv++;
    };
    const UP = [0, 1, 0];
    // Lys på sidene etter hvilken vei de vender (sola står i sørvest, sett fra kameraet i sør)
    const sideLightFor = (nx: number, nz: number) => 0.8 + 0.1 * nz - 0.06 * nx;

    for (let j = 0; j < H; j++) {
      const dirs = hexDirs(j);
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        const y = top(i, j);
        const [cx, cz] = hexCenter(i, j);
        const nTop = dirs.map(([di, dj]) => top(i + di, j + dj));
        // Brikke med avfaset kant: flat topp (innerste sekskant) og en skrå kant ned mot ytterkanten.
        // Mellom to like høye ruter blir det et lite spor, som mellom utskårne brikker på et brett.
        const occ = (d: number) => (nTop[d] > y + 0.01 ? 1 : 0);
        const c0 = vert(cx, y, cz, UP, k, 1.03);
        const inner: number[] = [];
        for (let c = 0; c < 6; c++) {
          const sh = 0.97 - (occ((c + 5) % 6) + occ(c)) * 0.07;
          inner.push(vert(cx + HEX_CORNERS[c][0] * BEVEL_IN, y, cz + HEX_CORNERS[c][1] * BEVEL_IN, UP, k, sh));
        }
        for (let c = 0; c < 6; c++) idx.push(c0, inner[(c + 1) % 6], inner[c]);
        const yr = y - BEVEL_H; // ytterkanten
        for (let d = 0; d < 6; d++) {
          const a = HEX_CORNERS[d], b = HEX_CORNERS[(d + 1) % 6];
          const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, ml = Math.hypot(mx, mz);
          const ux = mx / ml, uz = mz / ml;
          // Skråkanten
          const run = 1 - BEVEL_IN;
          const bl = Math.hypot(BEVEL_H, run);
          const bn = [(ux * BEVEL_H) / bl, run / bl, (uz * BEVEL_H) / bl];
          const so = occ(d) ? 0.72 : 0.9;
          const b0 = vert(cx + a[0] * BEVEL_IN, y, cz + a[1] * BEVEL_IN, bn, k, 0.98);
          const b1 = vert(cx + a[0], yr, cz + a[1], bn, k, so);
          const b2 = vert(cx + b[0], yr, cz + b[1], bn, k, so);
          const b3 = vert(cx + b[0] * BEVEL_IN, y, cz + b[1] * BEVEL_IN, bn, k, 0.98);
          idx.push(b0, b2, b1, b0, b3, b2);
          // Side ned mot lavere nabo (fra vår ytterkant til naboens ytterkant)
          const ny = nTop[d] - BEVEL_H;
          if (ny >= yr - 0.001) continue;
          const n = [ux, 0, uz];
          const sl = sideLightFor(ux, uz);
          const bs = sl * 0.6;
          const v0 = vert(cx + a[0], yr, cz + a[1], n, k, sl);
          const v1 = vert(cx + a[0], ny, cz + a[1], n, k, bs);
          const v2 = vert(cx + b[0], ny, cz + b[1], n, k, bs);
          const v3 = vert(cx + b[0], yr, cz + b[1], n, k, sl);
          idx.push(v0, v2, v1, v0, v3, v2);
        }
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos.slice(0, nv * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor.slice(0, nv * 3), 3));
    this.colors = new Float32Array(nv * 3);
    g.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    g.setIndex(new THREE.BufferAttribute(idxBuf.slice(0, ni), 1));
    g.computeBoundingSphere();
    this.vTile = tileIdx.slice(0, nv);
    this.vShade = shade.slice(0, nv);
    this.tileSummer = new Float32Array(W * H * 3);
    this.tileWinter = new Float32Array(W * H * 3);
    this.snowSummer = new Uint8Array(W * H);
    this.snowWinter = new Uint8Array(W * H);

    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = true;

    const wg = new THREE.PlaneGeometry(WORLD_W + 400, WORLD_H + 400, 1, 1);
    wg.rotateX(-Math.PI / 2);
    wg.translate(WORLD_W / 2, SEA_Y, WORLD_H / 2);
    const wm = new THREE.MeshPhongMaterial({ color: 0x2f79a8, transparent: true, opacity: 0.6, shininess: 90, specular: 0x88aacc, depthWrite: false });
    // Bølger: to sinusbølger på tvers gir glimt av bølgetopper som driver sakte
    wm.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.waterTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nuniform float uTime;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          float w1 = sin(vWPos.x * 1.7 + vWPos.z * 0.6 + uTime * 0.9);
          float w2 = sin(-vWPos.x * 0.8 + vWPos.z * 1.9 - uTime * 0.7);
          float w3 = sin(vWPos.x * 0.35 - vWPos.z * 0.45 + uTime * 0.25);
          float crest = smoothstep(1.5, 1.95, w1 + w2 + 0.3 * w3);
          diffuseColor.rgb = diffuseColor.rgb * (0.96 + 0.04 * w3) + crest * 0.12;`);
    };
    this.water = new THREE.Mesh(wg, wm);
    this.water.receiveShadow = true;
    this.water.renderOrder = 1;

    this.riverMat = new THREE.MeshLambertMaterial({ color: C_RIVER_SUMMER.clone(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.rivers = new THREE.Mesh(buildRiverGeometry(t), this.riverMat);
    this.rivers.receiveShadow = true;
    this.foam = new THREE.Mesh(buildFoamGeometry(t), new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.foam.renderOrder = 2;
  }

  /** Snøgrense (nivå) for en årstid (0 = sommer, 1 = vinter) og breddegrad */
  snowLevel(winter: number, lat: number, lon: number): number {
    const summer = 11.5 - (lat - 58) * 0.42;
    const westCoast = lon < 7.5 && lat < 63 ? 1.8 : 0;
    const win = 1.6 + westCoast - (lat - 58) * 0.12;
    return lerp(summer, win, winter);
  }

  /** Beregn fargene for begge årstidene på nytt (ved oppstart og når kartlaget byttes). */
  recolor() {
    this.paint(0, this.tileSummer, this.snowSummer);
    this.paint(1, this.tileWinter, this.snowWinter);
    const wm = this.water.material as THREE.MeshPhongMaterial;
    wm.opacity = this.overlay === 'offshore' ? 0.25 : 0.6;
    this.applyBlend(this.blend);
  }

  /** Bland sommer- og vinterfargene (0 = sommer, 1 = vinter) inn i vertex-fargene. */
  applyBlend(b: number) {
    this.blend = b;
    // Elvene islegges litt om vinteren
    this.riverMat.color.copy(C_RIVER_SUMMER).lerp(C_RIVER_WINTER, b * 0.7);
    const nv = this.vTile.length;
    const col = this.colors, su = this.tileSummer, wi = this.tileWinter;
    for (let v = 0; v < nv; v++) {
      const k = this.vTile[v] * 3, s = this.vShade[v];
      col[v * 3] = (su[k] + (wi[k] - su[k]) * b) * s;
      col[v * 3 + 1] = (su[k + 1] + (wi[k + 1] - su[k + 1]) * b) * s;
      col[v * 3 + 2] = (su[k + 2] + (wi[k + 2] - su[k + 2]) * b) * s;
    }
    (this.mesh.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  private paint(winter: number, out: Float32Array, snowOut: Uint8Array) {
    const t = this.t;
    const W = t.W, N = t.W * t.H;
    const ov = this.overlay;
    for (let k = 0; k < N; k++) {
      const ty = t.type[k], L = t.level[k], la = t.lat[k], lo = t.lon[k];
      const jit = this.jitter[k];
      let c: RGB;
      let snow = false;
      if (ty === T_SEA) {
        c = mix(C.seaShallow, C.seaDeep, clamp((-L - 1) / 2 + (t.dLand[k] > 3 ? 0.3 : 0), 0, 1));
        if (ov === 'offshore') {
          const q = this.overlayQuality ? this.overlayQuality(k % W, Math.floor(k / W)) : 0;
          c = q > 0 ? mix(c, heat(q), 0.85) : mix(c, [0.15, 0.2, 0.3], 0.5);
        }
      } else if (ty === T_LAKE) {
        c = C.lake;
        const sl = this.snowLevel(winter, la, lo);
        if (L + 0.8 >= sl + 1.5) { c = mix(c, C.snow, 0.75); }
      } else {
        const north = clamp((la - 66) / 3, 0, 1);
        const low = mix(C.grass, C.grassN, north);
        if (L <= 1 && t.dSea[k] <= 1) c = mix(low, C.beach, 0.25 + jit * 0.35); // sandstrand langs kysten
        else if (L <= 3) c = mix(low, C.forest, clamp((L - 1) / 2, 0, 1) * 0.6);
        else if (L <= 6) c = mix(C.forest, C.heath, clamp((L - 4) / 3, 0, 1));
        else if (L <= 9) c = mix(C.heath, C.rock, clamp((L - 6) / 3, 0, 1));
        else c = C.rock;
        const tint = this.tints.get(k);
        if (tint) c = mix(c, tint, 0.7);
        const sl = this.snowLevel(winter, la, lo);
        if (L + (jit - 0.5) * 1.4 >= sl) { c = mix(c, C.snow, 0.92); snow = true; }
        if (ty === T_FOREIGN) {
          // Utlandet: ren, dempet blågrå. Bare lysheten varierer svakt med høyde/snø, ingen andre fargetoner.
          c = mix(C.foreignDark, C.foreignLight, clamp(L / 10, 0, 1) * 0.6 + (snow ? 0.25 : 0));
        }
        if (ov !== 'none' && ov !== 'offshore') {
          const q = ty === T_LAND && this.overlayQuality ? this.overlayQuality(k % W, Math.floor(k / W)) : 0;
          const grey: RGB = [(c[0] + c[1] + c[2]) / 3 * 0.8, (c[0] + c[1] + c[2]) / 3 * 0.8, (c[0] + c[1] + c[2]) / 3 * 0.85];
          c = ty === T_LAND ? (q > 0 ? mix(grey, heat(q), 0.82) : mix(grey, [0.25, 0.22, 0.22], 0.35)) : mix(grey, [0.3, 0.3, 0.32], 0.4);
        }
      }
      if (this.offBoard?.has(k)) {
        if (ty === T_SEA || ty === T_LAKE) c = mix(C.foreignLight, [0.55, 0.66, 0.72], 0.45);
        else c = mix(C.foreignDark, C.foreignLight, 0.35 + clamp(L / 12, 0, 1) * 0.45);
        snow = false;
      }
      snowOut[k] = snow ? 1 : 0;
      // Hver brikke får sin egen lille variasjon i lyshet, som håndmalte fliser
      const v = 0.9 + jit * 0.17;
      out[k * 3] = c[0] * v;
      out[k * 3 + 1] = c[1] * v;
      out[k * 3 + 2] = c[2] * v;
    }
  }

  /** Marker ruter som ligger utenfor spillbrettet (null = hele kartet er i spill) */
  setOffBoard(tiles: Set<number> | null) {
    this.offBoard = tiles;
    this.recolor();
  }

  /** Sett fargetone på enkeltruter (erstatter tidligere toner) */
  setTints(tints: Map<number, string>) {
    this.tints = new Map([...tints].map(([k, c]) => [k, hex(c)]));
    this.recolor();
  }

  setOverlay(ov: Overlay, q: ((i: number, j: number) => number) | null) {
    this.overlay = ov;
    this.overlayQuality = q;
    this.recolor();
  }
}
