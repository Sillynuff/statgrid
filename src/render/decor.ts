// Pynt på rutene i brettspillstil: lavpoly trær, fjelltopper med snøhetter, steiner, busker og åkerlapper.
// Alt tegnes som instanser (én tegnekall per type), og kan skjules rundt bygg og nullstilles ved nytt spill.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Terrain, T_LAND, T_FOREIGN } from '../world/terrain';
import { hexCenter, hexSteps, inGrid } from '../world/hex';
import { mulberry32 } from '../world/noise';
import { surfaceY, TerrainMesh } from './terrainMesh';

/** Flate fasetter gir det "utskårne" lavpoly-preget */
export const propMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

/** Tid for vinden i trærne (oppdateres av verden hver ramme) */
export const windTime = { value: 0 };
/**
 * Trær og busker svaier svakt. Utslaget øker med høyden over bakken, og hver instans
 * får sin egen fase ut fra posisjonen, så skogen ikke beveger seg i takt.
 */
export const swayMat = propMat.clone();
swayMat.onBeforeCompile = (sh) => {
  sh.uniforms.uTime = windTime;
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nuniform float uTime;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
      #else
        vec3 ip = vec3(0.0);
      #endif
      float hgt = max(position.y - 0.08, 0.0);
      float ph = ip.x * 0.8 + ip.z * 0.6;
      float gust = 0.55 + 0.45 * sin(uTime * 0.35 + ip.x * 0.07 + ip.z * 0.05);
      transformed.x += sin(uTime * 1.7 + ph) * hgt * 0.13 * gust;
      transformed.z += cos(uTime * 1.3 + ph * 1.3) * hgt * 0.09 * gust;`);
};
swayMat.customProgramCacheKey = () => 'sway';

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();
const WHITE = new THREE.Color('#f3f7fa');
const UP = new THREE.Vector3(0, 1, 0);

export function paint(g: THREE.BufferGeometry, color: string, m: THREE.Matrix4): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  ng.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const n = ng.getAttribute('position').count;
  const cols = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) { cols[v * 3] = c.r; cols[v * 3 + 1] = c.g; cols[v * 3 + 2] = c.b; }
  ng.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  ng.applyMatrix4(m);
  return ng;
}
export const at = (x: number, y: number, z: number, sx = 1, sy = sx, sz = sx, ry = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, ry), new THREE.Vector3(sx, sy, sz));
export function merge(parts: THREE.BufferGeometry[]) {
  const g = mergeGeometries(parts, false)!;
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------- geometrier (grunnflate ved y = 0)
// Hvitt farges av instansfargen; mørke deler (stammer) beholder mørk tone.
const GEO = {
  pine: () => merge([
    paint(new THREE.CylinderGeometry(0.022, 0.032, 0.12, 5), '#6b4a30', at(0, 0.06, 0)),
    paint(new THREE.ConeGeometry(0.16, 0.26, 6), '#ffffff', at(0, 0.23, 0)),
    paint(new THREE.ConeGeometry(0.12, 0.22, 6), '#ffffff', at(0, 0.36, 0, 1, 1, 1, 0.5)),
    paint(new THREE.ConeGeometry(0.07, 0.17, 6), '#ffffff', at(0, 0.48, 0)),
  ]),
  leafy: () => merge([
    paint(new THREE.CylinderGeometry(0.025, 0.035, 0.16, 5), '#6b4a30', at(0, 0.08, 0)),
    paint(new THREE.IcosahedronGeometry(0.15, 0), '#ffffff', at(0, 0.27, 0)),
    paint(new THREE.IcosahedronGeometry(0.1, 0), '#ffffff', at(0.07, 0.34, 0.04)),
  ]),
  peak: () => merge([paint(new THREE.ConeGeometry(0.55, 1, 5), '#ffffff', at(0, 0.5, 0))]),
  // Snøhetta: samme form som toppen av fjellet, litt større så den ligger utenpå
  cap: () => merge([paint(new THREE.ConeGeometry(0.55 * 0.46 * 1.05, 0.46 * 1.02, 5), '#ffffff', at(0, 1 - 0.23, 0))]),
  rock: () => merge([
    paint(new THREE.DodecahedronGeometry(0.09, 0), '#ffffff', at(0, 0.04, 0, 1, 0.7, 1)),
    paint(new THREE.DodecahedronGeometry(0.055, 0), '#ffffff', at(0.09, 0.025, 0.04, 1, 0.75, 1)),
  ]),
  bush: () => merge([
    paint(new THREE.IcosahedronGeometry(0.075, 0), '#ffffff', at(0, 0.05, 0)),
    paint(new THREE.IcosahedronGeometry(0.055, 0), '#ffffff', at(0.07, 0.035, 0.03)),
  ]),
  field: () => merge([paint(new THREE.BoxGeometry(1, 0.035, 1), '#ffffff', at(0, 0.0175, 0))]),
};

/** Én type pynt, tegnet som instanser */
class Layer {
  mesh: THREE.InstancedMesh | null = null;
  private base: THREE.Matrix4[] = [];
  private tiles: number[] = [];
  private cols: THREE.Color[] = [];
  /** Hvor mye snø gjør instansen hvit (0–1), og om den alltid er snødekt */
  private snowW: number[] = [];
  private force: number[] = [];
  private hidden = new Set<number>();
  constructor(private geo: THREE.BufferGeometry, private shadow = true, private mat: THREE.Material = propMat) {}

  add(m: THREE.Matrix4, k: number, col: THREE.Color, snowW = 0.6, force = 0) {
    this.base.push(m.clone()); this.tiles.push(k); this.cols.push(col); this.snowW.push(snowW); this.force.push(force);
  }

  finish(parent: THREE.Object3D) {
    const n = this.base.length;
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, Math.max(1, n));
    this.mesh.count = n;
    this.mesh.castShadow = this.shadow;
    this.mesh.receiveShadow = true;
    for (let i = 0; i < n; i++) { this.mesh.setMatrixAt(i, this.base[i]); this.mesh.setColorAt(i, this.cols[i]); }
    parent.add(this.mesh);
  }

  dispose(parent: THREE.Object3D) {
    if (!this.mesh) return;
    parent.remove(this.mesh);
    this.mesh.dispose();
    this.mesh = null;
  }

  /** Gjør alle instanser synlige igjen (unntatt ruter som er skjult permanent) */
  reset() {
    if (!this.mesh) return;
    for (let i = 0; i < this.base.length; i++) {
      if (this.hidden.has(this.tiles[i])) tmpM.makeScale(0, 0, 0); else tmpM.copy(this.base[i]);
      this.mesh.setMatrixAt(i, tmpM);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Skjul instansene på disse rutene inntil videre (f.eks. der det ligger åkre) */
  setHiddenTiles(tiles: Set<number>) {
    this.hidden = tiles;
    this.reset();
  }

  clearAround(x: number, z: number, r: number) {
    if (!this.mesh) return;
    let changed = false;
    for (let i = 0; i < this.base.length; i++) {
      const e = this.base[i].elements;
      if (Math.hypot(e[12] - x, e[14] - z) < r) { tmpM.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, tmpM); changed = true; }
    }
    if (changed) this.mesh.instanceMatrix.needsUpdate = true;
  }

  recolor(su: Uint8Array, wi: Uint8Array, b: number) {
    if (!this.mesh) return;
    for (let i = 0; i < this.base.length; i++) {
      const k = this.tiles[i];
      const snow = Math.max(su[k] + (wi[k] - su[k]) * b, this.force[i]);
      tmpC.copy(this.cols[i]);
      if (snow > 0) tmpC.lerp(WHITE, this.snowW[i] * snow);
      this.mesh.setColorAt(i, tmpC);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

const FIELD_COLORS = ['#e6c65a', '#d8b145', '#a3d35e', '#bcd96c', '#a97c4c', '#cfa968', '#8fc456'];

export class Decor {
  group = new THREE.Group();
  private layers: Layer[];
  private fields: Layer | null = null;
  fieldTiles = new Set<number>();
  private offBoard = new Set<number>();
  isOffBoard(k: number) { return this.offBoard.has(k); }

  constructor(private t: Terrain, private tmesh: TerrainMesh) {
    const L = {
      pine: new Layer(GEO.pine(), true, swayMat), leafy: new Layer(GEO.leafy(), true, swayMat), peak: new Layer(GEO.peak()),
      cap: new Layer(GEO.cap(), false), rock: new Layer(GEO.rock()), bush: new Layer(GEO.bush(), true, swayMat),
    };
    this.layers = Object.values(L);
    const rnd = mulberry32(7);
    const pos = (cx: number, cz: number, rMax: number): [number, number] => {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * rMax;
      return [cx + Math.cos(a) * r, cz + Math.sin(a) * r];
    };
    const hsl = (h: number, s: number, l: number) => new THREE.Color().setHSL(h, s, l);
    for (let j = 0; j < t.H; j++)
      for (let i = 0; i < t.W; i++) {
        const k = j * t.W + i;
        if (t.type[k] === T_FOREIGN) {
          // Nabolandene: dempet, blek pynt, så de leses som utenfor brettet
          const lv = t.level[k], y = surfaceY(t, i, j);
          const [cx, cz] = hexCenter(i, j);
          if (lv >= 9) {
            const [x, z] = pos(cx, cz, 0.15);
            const r = 0.9 + rnd() * 0.2;
            const m = at(x, y - 0.02, z, r, 0.45 + (lv - 9) * 0.08 + rnd() * 0.15, r, rnd() * 6.28);
            const col = hsl(0.1, 0.06, 0.7 + rnd() * 0.06);
            L.peak.add(m, k, col, 0.15, 0);
            L.cap.add(m, k, col.clone(), 0.8, 0);
          } else if (lv >= 2 && rnd() < 0.5) {
            const n = 1 + Math.floor(rnd() * 3);
            for (let p = 0; p < n; p++) {
              const [x, z] = pos(cx, cz, 0.65);
              const s = 0.8 + rnd() * 0.4;
              L.pine.add(at(x, y, z, s, s, s, rnd() * 6.28), k, hsl(0.22, 0.1, 0.58 + rnd() * 0.08), 0.5);
            }
          }
          continue;
        }
        if (t.type[k] !== T_LAND) continue;
        const lv = t.level[k], la = t.lat[k], river = t.river[k] === 1;
        const y = surfaceY(t, i, j);
        const [cx, cz] = hexCenter(i, j);
        const north = la > 66 ? 0.85 : 1;
        const tree = (kind: 'pine' | 'leafy', x: number, z: number, s: number) => {
          const col = kind === 'pine'
            ? hsl(0.3 + rnd() * 0.06, 0.42 + rnd() * 0.1, (0.24 + rnd() * 0.08) * north)
            : hsl(0.2 + rnd() * 0.08, 0.5 + rnd() * 0.1, (0.36 + rnd() * 0.08) * north);
          L[kind].add(at(x, y, z, s, s * (0.9 + rnd() * 0.25), s, rnd() * 6.28), k, col, 0.6);
        };
        if (t.forest[k]) {
          // Tett skog. Løvskog i lavlandet i sør, gran ellers.
          const leafyShare = la < 61.5 && lv <= 3 ? 0.5 : la < 63.5 && lv <= 2 ? 0.25 : 0;
          const n = 6 + Math.floor(rnd() * 4);
          for (let p = 0; p < n; p++) {
            const [x, z] = pos(cx, cz, 0.72);
            tree(rnd() < leafyShare ? 'leafy' : 'pine', x, z, 0.85 + rnd() * 0.55);
          }
        } else if (lv >= 10 && !river) {
          // Fjell: én bred topp, og et par mindre på de aller høyeste. Snøhette når det er snø (alltid på de høyeste).
          const n = lv >= 13 ? 3 : lv >= 12 ? 2 : 1;
          const rock = hsl(0.07 + rnd() * 0.04, 0.1 + rnd() * 0.06, 0.38 + rnd() * 0.08);
          const always = lv >= 12 ? 1 : 0;
          for (let p = 0; p < n; p++) {
            const main = p === 0;
            const [x, z] = main ? pos(cx, cz, 0.12) : pos(cx, cz, 0.5);
            const h = main ? 0.6 + (lv - 10) * 0.12 + rnd() * 0.25 : 0.4 + rnd() * 0.2;
            const r = main ? 1.05 + rnd() * 0.25 : 0.55 + rnd() * 0.15;
            const ry = rnd() * 6.28;
            const m = at(x, y - 0.02, z, r, h, r, ry);
            const col = rock.clone().offsetHSL(0, 0, (rnd() - 0.5) * 0.06);
            L.peak.add(m, k, col, 0.15, 0);
            L.cap.add(m, k, col.clone(), 1, always);
          }
        } else if (lv >= 5 && !river) {
          // Hei og snaufjell: steiner og spredte bjørker/furu ved tregrensa
          const nr = rnd() < 0.7 ? 1 + Math.floor(rnd() * 3) : 0;
          for (let p = 0; p < nr; p++) {
            const [x, z] = pos(cx, cz, 0.7);
            const s = 0.8 + rnd() * 0.9;
            L.rock.add(at(x, y, z, s, s, s, rnd() * 6.28), k, hsl(0.08, 0.05 + rnd() * 0.05, 0.5 + rnd() * 0.12), 0.7);
          }
          // Høye heier: en lav, bred kolle (med snø når det er snø)
          if (lv >= 8 && rnd() < 0.7) {
            const [x, z] = pos(cx, cz, 0.25);
            const r = 0.85 + rnd() * 0.2;
            const m = at(x, y - 0.02, z, r, 0.32 + rnd() * 0.15, r, rnd() * 6.28);
            const col = hsl(0.08 + rnd() * 0.04, 0.1, 0.5 + rnd() * 0.08);
            L.peak.add(m, k, col, 0.15, 0);
            L.cap.add(m, k, col.clone(), 1, 0);
          }
          if (lv <= 7 && rnd() < 0.45) {
            const [x, z] = pos(cx, cz, 0.7);
            tree('pine', x, z, 0.7 + rnd() * 0.3);
          }
        } else if (!river) {
          // Lavland: busker og enkelttrær
          const nb = rnd() < 0.8 ? 1 + Math.floor(rnd() * 3) : 0;
          for (let p = 0; p < nb; p++) {
            const [x, z] = pos(cx, cz, 0.72);
            const s = 1.2 + rnd() * 0.8;
            L.bush.add(at(x, y, z, s, s, s, rnd() * 6.28), k, hsl(0.25 + rnd() * 0.06, 0.45, 0.34 + rnd() * 0.08), 0.55);
          }
          // Små klynger av trær her og der
          const nt = rnd() < 0.75 ? 2 + Math.floor(rnd() * 4) : 0;
          const [gx, gz] = pos(cx, cz, 0.45);
          for (let p = 0; p < nt; p++) {
            const [x, z] = pos(gx, gz, 0.32);
            tree(la < 63 && rnd() < 0.7 ? 'leafy' : 'pine', x, z, 0.85 + rnd() * 0.4);
          }
        }
      }
    for (const l of this.layers) l.finish(this.group);
  }

  /** Åkerlapper på lavlandet rundt byene (bygges på nytt for hvert spill) */
  setCities(cities: { i: number; j: number }[]) {
    const t = this.t;
    this.fields?.dispose(this.group);
    const layer = new Layer(GEO.field(), false);
    const rnd = mulberry32(99);
    const cityTiles = new Set(cities.map((c) => c.j * t.W + c.i));
    const tiles = new Set<number>();
    for (const c of cities)
      for (let dj = -2; dj <= 2; dj++)
        for (let di = -3; di <= 3; di++) {
          const i = c.i + di, j = c.j + dj;
          if (!inGrid(i, j) || hexSteps(c.i, c.j, i, j) > 2) continue;
          const k = j * t.W + i;
          if (tiles.has(k) || cityTiles.has(k) || t.type[k] !== T_LAND || t.river[k] || t.forest[k] || t.level[k] > 4) continue;
          if (rnd() > 0.6) continue;
          tiles.add(k);
          const y = surfaceY(t, i, j);
          const [cx, cz] = hexCenter(i, j);
          const ang = rnd() * Math.PI;
          const ca = Math.cos(ang), sa = Math.sin(ang);
          tmpQ.setFromAxisAngle(UP, -ang);
          for (const [ox, oz] of [[-0.32, -0.27], [0.32, -0.27], [-0.32, 0.27], [0.32, 0.27]]) {
            if (rnd() < 0.15) continue;
            const x = cx + ox * ca - oz * sa, z = cz + ox * sa + oz * ca;
            tmpM.compose(tmpV.set(x, y, z), tmpQ, tmpS.set(0.58, 1, 0.48));
            layer.add(tmpM, k, new THREE.Color(FIELD_COLORS[Math.floor(rnd() * FIELD_COLORS.length)]), 0.85);
          }
        }
    layer.finish(this.group);
    this.fields = layer;
    this.fieldTiles = tiles;
    this.applyHidden();
    this.recolor();
  }

  /** Ingen busker eller trær oppå åkrene, og ingen pynt utenfor spillbrettet */
  private applyHidden() {
    const hidden = new Set([...this.fieldTiles, ...this.offBoard]);
    for (const l of this.layers) l.setHiddenTiles(hidden);
    this.fields?.setHiddenTiles(this.offBoard);
  }

  setOffBoard(tiles: Set<number> | null) {
    this.offBoard = tiles ?? new Set();
    this.applyHidden();
  }

  reset() {
    for (const l of this.layers) l.reset();
    this.fields?.reset();
  }

  clearAround(x: number, z: number, r: number) {
    for (const l of this.layers) l.clearAround(x, z, r);
    this.fields?.clearAround(x, z, r);
  }

  recolor() {
    const su = this.tmesh.snowSummer, wi = this.tmesh.snowWinter, b = this.tmesh.blend;
    for (const l of this.layers) l.recolor(su, wi, b);
    this.fields?.recolor(su, wi, b);
  }

  setVisible(v: boolean) {
    this.group.visible = v;
  }
}
