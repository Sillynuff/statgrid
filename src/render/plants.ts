// Kraftverk og stasjoner i brettspillstil. Hver modell står på en sekskantet sokkel som fyller brikken,
// og flere har små animasjoner (skum ved dammen, vannstand i magasinet, blinkende varsellys).
import * as THREE from 'three';
import { paint, at, merge, propMat } from './decor';
import { prism } from './town';
import type { GNode } from '../sim/types';

/** Sokkelradius i modellenheter (brikken er ca. 0,74 innvendig når modellen skaleres med NODE_SCALE) */
const PAD_R = 0.68;

export interface PlantModel {
  group: THREE.Group;
  /** Delen som dreies etter elva (elvekraftverk) */
  spin?: THREE.Object3D;
  /** Kalles hver ramme: tid i sekunder, noden (null for forhåndsvisning) og om verket går */
  anim?: (t: number, n: GNode | null, running: boolean) => void;
  smoke?: THREE.Vector3[];
}

const cache = new Map<string, THREE.BufferGeometry>();
const cached = (k: string, fn: () => THREE.BufferGeometry) => {
  if (!cache.has(k)) cache.set(k, fn());
  return cache.get(k)!;
};

// ---------------------------------------------------------------- byggeklosser (grunnflate ved y = 0)
const box = (w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0, ry = 0) =>
  paint(new THREE.BoxGeometry(w, h, d), color, at(x, y + h / 2, z, 1, 1, 1, ry));
const cyl = (rt: number, rb: number, h: number, seg: number, color: string, x = 0, y = 0, z = 0) =>
  paint(new THREE.CylinderGeometry(rt, rb, h, seg), color, at(x, y + h / 2, z));
/** Sekskantet sokkel; hjørnene peker samme vei som brikkene */
const pad = (color: string, r = PAD_R, h = 0.035) => paint(new THREE.CylinderGeometry(r, r * 1.03, h, 6), color, at(0, h / 2, 0));
/** Rør eller stag mellom to punkter */
function tube(r: number, color: string, a: THREE.Vector3, b: THREE.Vector3, seg = 6) {
  const d = b.clone().sub(a);
  const m = new THREE.Matrix4().compose(
    a.clone().add(b).multiplyScalar(0.5),
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()),
    new THREE.Vector3(1, 1, 1),
  );
  return paint(new THREE.CylinderGeometry(r, r, d.length(), seg), color, m);
}
/** Gjerde langs kanten av sokkelen */
function fence(r: number, color: string): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (let c = 0; c < 6; c++) {
    const a0 = (c * Math.PI) / 3, a1 = ((c + 1) * Math.PI) / 3;
    const ax = Math.sin(a0) * r, az = Math.cos(a0) * r, bx = Math.sin(a1) * r, bz = Math.cos(a1) * r;
    const len = Math.hypot(bx - ax, bz - az), ry = Math.atan2(bx - ax, bz - az);
    out.push(paint(new THREE.BoxGeometry(0.008, 0.05, len), color, at((ax + bx) / 2, 0.06, (az + bz) / 2, 1, 1, 1, ry)));
    out.push(box(0.016, 0.08, 0.016, color, ax, 0.03, az));
  }
  return out;
}
const mesh = (g: THREE.BufferGeometry, mat: THREE.Material = propMat) => new THREE.Mesh(g, mat);

// ---------------------------------------------------------------- elvekraftverk
// Elva renner langs +z gjennom modellen; dammen står på tvers. Hele kroppen dreies etter elva på ruta.
function riverPlant(): PlantModel {
  const group = new THREE.Group();
  const spin = new THREE.Group();
  group.add(spin);
  spin.add(mesh(cached('p-river', () => merge([
    box(0.36, 0.11, 0.62, '#3f9bd6', 0, 0, -0.37), // inntaksbasseng (høyere vannstand)
    box(0.3, 0.035, 0.62, '#4aa8de', 0, 0, 0.36), // elva nedenfor
    box(0.13, 0.13, 1.2, '#bdb6a8', 0.245, 0, 0), box(0.13, 0.13, 1.2, '#bdb6a8', -0.245, 0, 0), // kaimurer
    box(0.64, 0.2, 0.1, '#d3cec4', 0, 0, -0.06), // dam
    box(0.05, 0.27, 0.13, '#aaa498', -0.17, 0, -0.06), box(0.05, 0.27, 0.13, '#aaa498', 0, 0, -0.06), box(0.05, 0.27, 0.13, '#aaa498', 0.17, 0, -0.06),
    box(0.1, 0.12, 0.11, '#5a6068', -0.085, 0.07, -0.06), box(0.1, 0.12, 0.11, '#5a6068', 0.085, 0.07, -0.06), // luker
    box(0.7, 0.025, 0.15, '#8d8579', 0, 0.21, -0.06), // gangbru
    // kraftstasjon i tegl med saltak og høye vinduer mot elva
    box(0.26, 0.2, 0.36, '#b8502f', 0.43, 0, 0.14), prism('#4b4b52', at(0.43, 0.2, 0.14, 0.3, 0.12, 0.4)),
    box(0.012, 0.1, 0.05, '#ffe7a0', 0.296, 0.05, 0.03), box(0.012, 0.1, 0.05, '#ffe7a0', 0.296, 0.05, 0.14), box(0.012, 0.1, 0.05, '#ffe7a0', 0.296, 0.05, 0.25),
    box(0.06, 0.06, 0.06, '#8a3a22', 0.43, 0.26, 0.26),
    // vokterbolig på motsatt bredd
    box(0.17, 0.12, 0.16, '#efe9dc', -0.43, 0, 0.24), prism('#a8432f', at(-0.43, 0.12, 0.24, 0.19, 0.09, 0.18)),
    box(0.04, 0.05, 0.01, '#ffe7a0', -0.43, 0.04, 0.322),
  ]))));
  // Vann som strømmer over luka og skum nedenfor dammen
  const spill = new THREE.Mesh(
    new THREE.BoxGeometry(0.3, 0.006, 0.17),
    new THREE.MeshBasicMaterial({ color: '#e4f5ff', transparent: true, opacity: 0.7, depthWrite: false }),
  );
  spill.position.set(0, 0.11, 0.06);
  spill.rotation.x = 0.85;
  spin.add(spill);
  const foamMat = new THREE.MeshLambertMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, flatShading: true });
  const foam: THREE.Mesh[] = [];
  for (let f = 0; f < 5; f++) {
    const m = new THREE.Mesh(cached('p-foam', () => new THREE.IcosahedronGeometry(0.04, 0)), foamMat);
    m.position.set(-0.11 + f * 0.055, 0.04, 0.16 + (f % 2) * 0.05);
    spin.add(m);
    foam.push(m);
  }
  return {
    group, spin,
    anim: (t, _n, running) => {
      spill.visible = running;
      (spill.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.25 * Math.sin(t * 9);
      foam.forEach((m, i) => {
        const s = running ? 0.7 + 0.45 * Math.abs(Math.sin(t * 3.1 + i * 1.7)) : 0.001;
        m.scale.set(s, s * 0.6, s);
        m.position.z = 0.16 + (i % 2) * 0.05 + ((t * 0.12 + i * 0.23) % 0.14);
      });
    },
  };
}

// ---------------------------------------------------------------- magasinkraftverk
// Demning i fjellet med et magasin bak; vannstanden følger fyllingsgraden.
function reservoirPlant(): PlantModel {
  const group = new THREE.Group();
  group.add(mesh(cached('p-res', () => {
    const parts: THREE.BufferGeometry[] = [
      pad('#8f857c', PAD_R, 0.05),
      // fjellgrunn rundt magasinet
      paint(new THREE.CylinderGeometry(0.62, 0.66, 0.1, 6), '#a1968c', at(0, 0.05 + 0.05, -0.17, 1, 1, 0.66)),
    ];
    // buet betongdam
    for (let s = -3; s <= 3; s++) {
      const a = s * 0.2;
      parts.push(box(0.15, 0.34, 0.09, '#d8d3c8', Math.sin(a) * 0.52, 0.04, 0.12 - (1 - Math.cos(a)) * 0.5, -a));
    }
    parts.push(
      box(0.98, 0.025, 0.11, '#bdb8ad', 0, 0.38, 0.11),
      // trykkrør ned til kraftstasjonen
      tube(0.028, '#56606b', new THREE.Vector3(-0.07, 0.3, 0.16), new THREE.Vector3(-0.07, 0.06, 0.42)),
      tube(0.028, '#56606b', new THREE.Vector3(0.07, 0.3, 0.16), new THREE.Vector3(0.07, 0.06, 0.42)),
      box(0.36, 0.14, 0.18, '#ece6d8', 0.02, 0.04, 0.47), box(0.39, 0.03, 0.21, '#5a5a60', 0.02, 0.18, 0.47),
      box(0.3, 0.035, 0.01, '#ffe7a0', 0.02, 0.1, 0.562),
      box(0.12, 0.025, 0.22, '#4aa8de', -0.3, 0.04, 0.46), // utløp
    );
    return merge(parts);
  })));
  // Magasinet: en blå blokk som stiger og synker med vannstanden
  const lakeGeo = cached('p-lake', () => {
    const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 6);
    g.translate(0, 0.5, 0);
    return g;
  });
  const lake = new THREE.Mesh(lakeGeo, new THREE.MeshPhongMaterial({ color: '#3d93cf', shininess: 80, specular: 0x88aacc, flatShading: true }));
  lake.position.set(0, 0.15, -0.2);
  lake.scale.set(1, 0.12, 0.6);
  group.add(lake);
  return {
    group,
    anim: (t, n) => {
      const f = n?.storageMax ? (n.storage ?? 0) / n.storageMax : 0.6;
      lake.scale.y = 0.02 + f * 0.2 + Math.sin(t * 1.2) * 0.003;
    },
  };
}

// ---------------------------------------------------------------- solkraft
function solarPlant(): PlantModel {
  const group = new THREE.Group();
  group.add(mesh(cached('p-solar', () => {
    const parts: THREE.BufferGeometry[] = [pad('#c2bcae')];
    const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.55, 0, 0));
    for (let z = -0.42; z <= 0.43; z += 0.17)
      for (let x = -0.5; x <= 0.51; x += 0.17) {
        // bare paneler som får plass innenfor sekskanten
        if (Math.abs(x) > 0.55 - Math.abs(z) * 0.55 || (Math.abs(x) < 0.1 && z > 0.3)) continue;
        parts.push(paint(new THREE.BoxGeometry(0.15, 0.012, 0.11), '#2c4f8c', new THREE.Matrix4().compose(new THREE.Vector3(x, 0.09, z), tilt, new THREE.Vector3(1, 1, 1))));
        parts.push(box(0.012, 0.07, 0.012, '#8b8f94', x, 0.03, z + 0.02));
      }
    parts.push(box(0.12, 0.1, 0.1, '#e6e2d8', 0, 0.035, 0.46), box(0.13, 0.02, 0.11, '#6b6f75', 0, 0.135, 0.46));
    return merge(parts);
  })));
  return { group };
}

// ---------------------------------------------------------------- gasskraft
function gasPlant(): PlantModel {
  const group = new THREE.Group();
  group.add(mesh(cached('p-gas', () => merge([
    pad('#bdbdb8'),
    box(0.5, 0.26, 0.3, '#c9ccd0', 0.06, 0.035, 0.14), prism('#7d8288', at(0.06, 0.295, 0.14, 0.54, 0.08, 0.32)),
    box(0.4, 0.035, 0.01, '#ffe7a0', 0.06, 0.15, 0.292),
    cyl(0.045, 0.06, 0.75, 8, '#efefef', -0.22, 0.035, -0.3), cyl(0.047, 0.047, 0.06, 8, '#cc3333', -0.22, 0.62, -0.3),
    cyl(0.045, 0.06, 0.75, 8, '#efefef', 0.02, 0.035, -0.34), cyl(0.047, 0.047, 0.06, 8, '#cc3333', 0.02, 0.62, -0.34),
    cyl(0.1, 0.1, 0.18, 10, '#dfe6ea', 0.36, 0.035, -0.22), cyl(0.08, 0.08, 0.15, 10, '#dfe6ea', -0.38, 0.035, 0.12),
    tube(0.02, '#8b8f94', new THREE.Vector3(0.3, 0.12, -0.15), new THREE.Vector3(0.18, 0.12, 0.0)),
    tube(0.02, '#8b8f94', new THREE.Vector3(-0.32, 0.1, 0.12), new THREE.Vector3(-0.19, 0.1, 0.12)),
  ]))));
  return { group, smoke: [new THREE.Vector3(-0.22, 0.8, -0.3), new THREE.Vector3(0.02, 0.8, -0.34)] };
}

// ---------------------------------------------------------------- transformatorstasjon
export function stationModelHex(): PlantModel {
  const group = new THREE.Group();
  group.add(mesh(cached('p-station', () => {
    const parts: THREE.BufferGeometry[] = [pad('#b7b4ab'), ...fence(0.64, '#c9c9c9')];
    for (const x of [-0.2, 0.2]) {
      parts.push(box(0.17, 0.14, 0.13, '#59606a', x, 0.035, -0.12)); // transformator
      parts.push(box(0.2, 0.1, 0.02, '#474d55', x, 0.05, -0.04), box(0.2, 0.1, 0.02, '#474d55', x, 0.05, -0.2)); // kjøleribber
      for (const dx of [-0.05, 0, 0.05]) parts.push(cyl(0.012, 0.016, 0.09, 6, '#f2f2ee', x + dx, 0.175, -0.12)); // gjennomføringer
    }
    // portal for linjene
    parts.push(
      box(0.035, 0.42, 0.035, '#9aa0a6', -0.34, 0.035, 0.18), box(0.035, 0.42, 0.035, '#9aa0a6', 0.34, 0.035, 0.18),
      box(0.72, 0.035, 0.035, '#9aa0a6', 0, 0.42, 0.18),
      cyl(0.01, 0.01, 0.07, 5, '#f2f2ee', -0.15, 0.36, 0.18), cyl(0.01, 0.01, 0.07, 5, '#f2f2ee', 0, 0.36, 0.18), cyl(0.01, 0.01, 0.07, 5, '#f2f2ee', 0.15, 0.36, 0.18),
      // kontrollhus
      box(0.22, 0.12, 0.14, '#e9e2d4', -0.05, 0.035, 0.45), prism('#8e3a2a', at(-0.05, 0.155, 0.45, 0.24, 0.08, 0.16)),
      box(0.05, 0.05, 0.01, '#ffe7a0', -0.1, 0.07, 0.522),
    );
    return merge(parts);
  })));
  const lamp = new THREE.Mesh(cached('p-lamp', () => new THREE.SphereGeometry(0.022, 6, 4)), new THREE.MeshBasicMaterial({ color: '#ff3b30' }));
  lamp.position.set(0.34, 0.48, 0.18);
  group.add(lamp);
  return {
    group,
    anim: (t, n) => { lamp.visible = (n?.progress ?? 1) >= 1 && Math.sin(t * 3 + (n?.id ?? 0)) > 0.4; },
  };
}

/** Nye modeller for kraftverkstypene som står på land. Vind og havvind bygges fortsatt i models.ts. */
export function hexPlantModel(type: string): PlantModel | null {
  switch (type) {
    case 'river': return riverPlant();
    case 'reservoir': return reservoirPlant();
    case 'solar': return solarPlant();
    case 'gas': return gasPlant();
  }
  return null;
}
