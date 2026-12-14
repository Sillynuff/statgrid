// Liv på brettet: sauer og kyr som beiter, reinflokker i nord, folk som går i byene og måker over kysten.
// Alt er små lavpoly-figurer tegnet som instanser, én tegneoperasjon per art.
import * as THREE from 'three';
import { Terrain, T_LAND, T_SEA } from '../world/terrain';
import { hexCenter } from '../world/hex';
import { mulberry32, clamp } from '../world/noise';
import { paint, at, merge, propMat } from './decor';
import { surfaceY, SEA_Y } from './terrainMesh';

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

const box = (w: number, h: number, d: number, c: string, x: number, y: number, z: number) => paint(new THREE.BoxGeometry(w, h, d), c, at(x, y + h / 2, z));

// ---------------------------------------------------------------- figurer (ser mot +z, står på y = 0)
// Hvite deler farges av instansfargen; mørke deler beholder fargen sin.
const GEO = {
  sheep: () => merge([
    paint(new THREE.IcosahedronGeometry(0.05, 0), '#ffffff', at(0, 0.06, 0, 1, 0.85, 1.3)),
    box(0.032, 0.032, 0.04, '#2b2622', 0, 0.06, 0.065),
    ...[[-0.022, -0.035], [0.022, -0.035], [-0.022, 0.035], [0.022, 0.035]].map(([x, z]) => box(0.012, 0.03, 0.012, '#2b2622', x, 0, z)),
  ]),
  cow: () => merge([
    box(0.06, 0.05, 0.12, '#ffffff', 0, 0.035, 0),
    box(0.04, 0.04, 0.045, '#ffffff', 0, 0.055, 0.075),
    box(0.012, 0.012, 0.02, '#e8d6c2', -0.022, 0.09, 0.085), box(0.012, 0.012, 0.02, '#e8d6c2', 0.022, 0.09, 0.085),
    ...[[-0.022, -0.045], [0.022, -0.045], [-0.022, 0.045], [0.022, 0.045]].map(([x, z]) => box(0.014, 0.035, 0.014, '#3a2e26', x, 0, z)),
  ]),
  reindeer: () => merge([
    box(0.045, 0.042, 0.1, '#ffffff', 0, 0.04, 0),
    box(0.022, 0.05, 0.022, '#ffffff', 0, 0.07, 0.05),
    box(0.026, 0.024, 0.04, '#ffffff', 0, 0.11, 0.065),
    box(0.006, 0.05, 0.006, '#d9c7a6', -0.014, 0.13, 0.055), box(0.006, 0.05, 0.006, '#d9c7a6', 0.014, 0.13, 0.055),
    box(0.03, 0.006, 0.006, '#d9c7a6', 0, 0.165, 0.05),
    ...[[-0.016, -0.04], [0.016, -0.04], [-0.016, 0.04], [0.016, 0.04]].map(([x, z]) => box(0.01, 0.04, 0.01, '#4a3d33', x, 0, z)),
  ]),
  person: () => merge([
    paint(new THREE.CylinderGeometry(0.011, 0.016, 0.045, 6), '#ffffff', at(0, 0.0225 + 0.012, 0)),
    box(0.009, 0.014, 0.009, '#3b3b44', -0.006, 0, 0), box(0.009, 0.014, 0.009, '#3b3b44', 0.006, 0, 0),
    paint(new THREE.IcosahedronGeometry(0.012, 0), '#f0c8a0', at(0, 0.07, 0)),
  ]),
  gull: () => {
    // To vinger i en V; skaleres i høyden for vingeslag
    const g = new THREE.BufferGeometry();
    // prettier-ignore
    const p = [
      0, 0, 0.02,  -0.08, 0.04, -0.01,  0, 0, -0.03,
      0, 0, 0.02,  0, 0, -0.03,  0.08, 0.04, -0.01,
      0, 0, 0.02,  0, 0, -0.03,  -0.08, 0.04, -0.01,
      0, 0, 0.02,  0.08, 0.04, -0.01,  0, 0, -0.03,
    ];
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.computeVertexNormals();
    return merge([paint(g, '#ffffff', new THREE.Matrix4())]);
  },
};

interface Grazer { x: number; z: number; y: number; r: number; sp: number; ph: number; k: number; s: number }
interface Walker { ax: number; az: number; bx: number; bz: number; y: number; sp: number; ph: number; city: number }
interface Bird { x: number; z: number; y: number; r: number; sp: number; ph: number }
interface Herd { x: number; z: number; y: number; k: number; ph: number; members: [number, number][] }

/** En art: instanser + hvordan de beveger seg */
class Species {
  mesh: THREE.InstancedMesh;
  constructor(geo: THREE.BufferGeometry, n: number, parent: THREE.Object3D, shadow = true) {
    this.mesh = new THREE.InstancedMesh(geo, propMat, Math.max(1, n));
    this.mesh.count = n;
    this.mesh.castShadow = shadow;
    this.mesh.frustumCulled = false;
    parent.add(this.mesh);
  }
  dispose(parent: THREE.Object3D) { parent.remove(this.mesh); this.mesh.dispose(); }
}

/**
 * Tid som går ujevnt: dyret rusler, stopper litt og går videre.
 * Den deriverte er alltid positiv, så dyret snur aldri brått.
 */
const amble = (t: number, ph: number) => t + Math.sin(t * 0.7 + ph) * 1.2;

export class Life {
  group = new THREE.Group();
  /** Ruter der det ikke skal være dyr (bygg, utenfor brettet) */
  blocked: (k: number) => boolean = () => false;
  /** 0 = sommer, 1 = vinter (beitedyrene står inne om vinteren) */
  winter = 0;
  private sheep: Grazer[] = [];
  private cows: Grazer[] = [];
  private herds: Herd[] = [];
  private people: Walker[] = [];
  private birds: Bird[] = [];
  private cityActive: number[] = [];
  private sp: Record<'sheep' | 'cow' | 'reindeer' | 'person' | 'gull', Species | null> = { sheep: null, cow: null, reindeer: null, person: null, gull: null };

  constructor(private t: Terrain) {
    const rnd = mulberry32(31);
    for (let j = 0; j < t.H; j++)
      for (let i = 0; i < t.W; i++) {
        const k = j * t.W + i;
        const ty = t.type[k], L = t.level[k], la = t.lat[k];
        const [cx, cz] = hexCenter(i, j);
        if (ty === T_LAND) {
          const y = surfaceY(t, i, j);
          // Sauer på beite i lavlandet og på heia sør for Finnmark
          if (L >= 2 && L <= 8 && la < 69 && !t.river[k] && rnd() < 0.09) {
            const fx = cx + (rnd() - 0.5) * 0.6, fz = cz + (rnd() - 0.5) * 0.6;
            const n = 3 + Math.floor(rnd() * 4);
            for (let s = 0; s < n; s++)
              this.sheep.push({ x: fx + (rnd() - 0.5) * 0.25, z: fz + (rnd() - 0.5) * 0.25, y, r: 0.08 + rnd() * 0.12, sp: 0.05 + rnd() * 0.05, ph: rnd() * 6.28, k, s: 1.2 + rnd() * 0.3 });
          }
          // Reinflokker på vidda i nord
          if (la > 65.5 && L >= 4 && L <= 11 && rnd() < 0.045) {
            const members: [number, number][] = [];
            const n = 5 + Math.floor(rnd() * 5);
            for (let s = 0; s < n; s++) members.push([(rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.3]);
            this.herds.push({ x: cx, z: cz, y, k, ph: rnd() * 6.28, members });
          }
        } else if (ty === T_SEA && t.dLand[k] >= 1 && t.dLand[k] <= 3 && rnd() < 0.02) {
          // Måker som sirkler over kysten
          const n = 2 + Math.floor(rnd() * 4);
          for (let s = 0; s < n; s++)
            this.birds.push({ x: cx, z: cz, y: SEA_Y + 1.1 + rnd() * 0.9, r: 0.4 + rnd() * 0.8, sp: (0.25 + rnd() * 0.25) * (rnd() < 0.5 ? 1 : -1), ph: rnd() * 6.28 });
        }
      }
    const g = this.group;
    this.sp.sheep = new Species(GEO.sheep(), this.sheep.length, g);
    this.sp.reindeer = new Species(GEO.reindeer(), this.herds.reduce((s, h) => s + h.members.length, 0), g);
    this.sp.gull = new Species(GEO.gull(), this.birds.length, g, false);
    const c = new THREE.Color();
    this.sheep.forEach((s, i) => this.sp.sheep!.mesh.setColorAt(i, c.set(rnd() < 0.08 ? '#4a4440' : '#f2efe6')));
    let r = 0;
    for (const h of this.herds) for (let m = 0; m < h.members.length; m++) this.sp.reindeer!.mesh.setColorAt(r++, c.setHSL(0.08, 0.15, 0.35 + rnd() * 0.25));
    this.birds.forEach((_, i) => this.sp.gull!.mesh.setColorAt(i, c.set('#f7f7f4')));
  }

  /** Kyr på åkerlappene rundt byene (bygges på nytt for hvert spill) */
  setFarms(fieldTiles: Set<number>) {
    const t = this.t;
    this.sp.cow?.dispose(this.group);
    this.cows = [];
    const rnd = mulberry32(57);
    for (const k of fieldTiles) {
      if (rnd() > 0.3) continue;
      const i = k % t.W, j = Math.floor(k / t.W);
      const [cx, cz] = hexCenter(i, j);
      const y = surfaceY(t, i, j) + 0.035;
      const n = 2 + Math.floor(rnd() * 2);
      for (let s = 0; s < n; s++)
        this.cows.push({ x: cx + (rnd() - 0.5) * 0.5, z: cz + (rnd() - 0.5) * 0.5, y, r: 0.05 + rnd() * 0.08, sp: 0.03 + rnd() * 0.03, ph: rnd() * 6.28, k, s: 0.9 + rnd() * 0.2 });
    }
    this.sp.cow = new Species(GEO.cow(), this.cows.length, this.group);
    const c = new THREE.Color();
    const cols = ['#f4f1ea', '#7a4b2f', '#3b2f2a', '#c58b52'];
    this.cows.forEach((_, i) => this.sp.cow!.mesh.setColorAt(i, c.set(cols[Math.floor(rnd() * cols.length)])));
  }

  /** Folk i byene: hver by får et antall gående som vokser med byen */
  setCities(cities: { x: number; z: number; y: number; max: number }[]) {
    this.sp.person?.dispose(this.group);
    this.people = [];
    this.cityActive = cities.map(() => 0);
    const rnd = mulberry32(73);
    cities.forEach((c, ci) => {
      for (let p = 0; p < c.max; p++) {
        const a = rnd() * Math.PI * 2, r = 0.2 + rnd() * 0.5;
        const b = a + (rnd() - 0.5) * 2.2, r2 = 0.15 + rnd() * 0.55;
        this.people.push({ ax: c.x + Math.cos(a) * r, az: c.z + Math.sin(a) * r, bx: c.x + Math.cos(b) * r2, bz: c.z + Math.sin(b) * r2, y: c.y, sp: 0.18 + rnd() * 0.15, ph: rnd() * 6.28, city: ci });
      }
    });
    this.sp.person = new Species(GEO.person(), this.people.length, this.group, false);
    const c = new THREE.Color();
    const cols = ['#2f6fd0', '#d03a32', '#2f9a48', '#f0c23a', '#e8742a', '#8a4ad0', '#f4f0e6'];
    this.people.forEach((_, i) => this.sp.person!.mesh.setColorAt(i, c.set(cols[Math.floor(rnd() * cols.length)])));
  }

  /** Hvor mange av byens gående som er ute (følger hvor stor byen er blitt) */
  setCityActive(city: number, n: number) {
    if (city < this.cityActive.length) this.cityActive[city] = n;
  }

  update(time: number, camDist: number) {
    // Figurene er for små til å synes langt unna
    this.group.visible = camDist < 120;
    if (!this.group.visible) return;
    const grazeOn = this.winter < 0.55;
    this.updateGrazers(this.sp.sheep, this.sheep, time, grazeOn);
    this.updateGrazers(this.sp.cow, this.cows, time, grazeOn);
    this.updateHerds(time);
    this.updatePeople(time);
    this.updateBirds(time);
  }

  private updateGrazers(sp: Species | null, list: Grazer[], time: number, on: boolean) {
    if (!sp) return;
    const m = sp.mesh;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (!on || this.blocked(a.k)) { m.setMatrixAt(i, ZERO); continue; }
      const te = amble(time * a.sp * 6, a.ph) * 0.4;
      const x = a.x + Math.sin(te + a.ph) * a.r, z = a.z + Math.sin(te * 1.37 + a.ph * 2) * a.r;
      const dx = Math.cos(te + a.ph), dz = 1.37 * Math.cos(te * 1.37 + a.ph * 2);
      // Hodet ned når dyret står og beiter
      const graze = clamp(1 - Math.abs(1 + 0.84 * Math.cos(time * a.sp * 6 * 0.7 + a.ph)) * 0.8, 0, 1);
      tmpQ.setFromEuler(tmpE.set(graze * 0.25, Math.atan2(dx, dz), 0, 'YXZ'));
      tmpM.compose(tmpV.set(x, a.y, z), tmpQ, tmpS.setScalar(a.s));
      m.setMatrixAt(i, tmpM);
    }
    m.instanceMatrix.needsUpdate = true;
  }

  private updateHerds(time: number) {
    const sp = this.sp.reindeer;
    if (!sp) return;
    let idx = 0;
    for (const h of this.herds) {
      const hidden = this.blocked(h.k);
      // Flokken trekker sakte rundt på ruta
      const te = amble(time * 0.12, h.ph);
      const hx = h.x + Math.sin(te + h.ph) * 0.4, hz = h.z + Math.sin(te * 0.8 + h.ph * 1.7) * 0.4;
      const yaw = Math.atan2(Math.cos(te + h.ph), 0.8 * Math.cos(te * 0.8 + h.ph * 1.7));
      for (const [ox, oz] of h.members) {
        if (hidden) { sp.mesh.setMatrixAt(idx++, ZERO); continue; }
        const wob = Math.sin(time * 0.9 + ox * 40) * 0.02;
        tmpQ.setFromAxisAngle(tmpV.set(0, 1, 0), yaw + wob * 3);
        tmpM.compose(tmpV.set(hx + ox + wob, h.y, hz + oz), tmpQ, tmpS.setScalar(1));
        sp.mesh.setMatrixAt(idx++, tmpM);
      }
    }
    sp.mesh.instanceMatrix.needsUpdate = true;
  }

  private updatePeople(time: number) {
    const sp = this.sp.person;
    if (!sp) return;
    const seen = new Array(this.cityActive.length).fill(0);
    for (let i = 0; i < this.people.length; i++) {
      const p = this.people[i];
      if (seen[p.city]++ >= this.cityActive[p.city]) { sp.mesh.setMatrixAt(i, ZERO); continue; }
      // Går fram og tilbake mellom to steder i byen
      const ph = time * p.sp + p.ph;
      const u = 0.5 - 0.5 * Math.cos(ph);
      const dir = Math.sin(ph) >= 0 ? 1 : -1;
      const x = p.ax + (p.bx - p.ax) * u, z = p.az + (p.bz - p.az) * u;
      const step = Math.abs(Math.sin(time * 9 + p.ph)) * 0.006;
      tmpQ.setFromAxisAngle(tmpV.set(0, 1, 0), Math.atan2((p.bx - p.ax) * dir, (p.bz - p.az) * dir));
      tmpM.compose(tmpV.set(x, p.y + step, z), tmpQ, tmpS.setScalar(1.25));
      sp.mesh.setMatrixAt(i, tmpM);
    }
    sp.mesh.instanceMatrix.needsUpdate = true;
  }

  private updateBirds(time: number) {
    const sp = this.sp.gull;
    if (!sp) return;
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      const a = b.ph + time * b.sp;
      const x = b.x + Math.cos(a) * b.r, z = b.z + Math.sin(a) * b.r;
      const yaw = Math.atan2(-Math.sin(a) * Math.sign(b.sp), Math.cos(a) * Math.sign(b.sp));
      // Vingeslag innimellom glideflukt
      const flap = Math.sin(time * 0.6 + b.ph) > 0.2 ? 0.25 + 0.75 * Math.abs(Math.sin(time * 9 + b.ph)) : 0.45;
      tmpQ.setFromEuler(tmpE.set(0, yaw, -Math.sign(b.sp) * 0.25, 'YXZ'));
      tmpM.compose(tmpV.set(x, b.y + Math.sin(time * 0.8 + b.ph) * 0.1, z), tmpQ, tmpS.set(1.2, flap * 1.2, 1.2));
      sp.mesh.setMatrixAt(i, tmpM);
    }
    sp.mesh.instanceMatrix.needsUpdate = true;
  }
}
