// Modeller for byer og kyst i brettspillstil: hus med saltak, kirke, brygge og båter.
import * as THREE from 'three';
import { paint, at, merge } from './decor';

/** Saltak: prisme med mønet langs z. Grunnflate 1 × 1 ved y = 0, møne i høyde 1. */
export function prism(color: string, m: THREE.Matrix4): THREE.BufferGeometry {
  const L = -0.5, R = 0.5, B = -0.5, F = 0.5;
  // prettier-ignore
  const p = [
    // skråflater
    L, 0, F,  R, 0, F,  0, 1, F,
    L, 0, B,  0, 1, B,  R, 0, B,
    L, 0, B,  L, 0, F,  0, 1, F,   L, 0, B,  0, 1, F,  0, 1, B,
    R, 0, F,  R, 0, B,  0, 1, B,   R, 0, F,  0, 1, B,  0, 1, F,
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return paint(g, color, m);
}

/** Taket som legges oppå et hus (farges per hus med instansfargen) */
export function roofGeometry(): THREE.BufferGeometry {
  return merge([prism('#ffffff', at(0, 0, 0))]);
}

/** Husvegger uten tak */
export function houseBodyGeometry(): THREE.BufferGeometry {
  return merge([paint(new THREE.BoxGeometry(1, 1, 1), '#ffffff', at(0, 0.5, 0))]);
}

/** Hvit trekirke med tårn og spir. Ca. 0,4 lang. */
export function churchGeometry(): THREE.BufferGeometry {
  return merge([
    paint(new THREE.BoxGeometry(0.17, 0.13, 0.3), '#f4f1ea', at(0, 0.065, 0.02)),
    prism('#5a4035', at(0, 0.13, 0.02, 0.2, 0.1, 0.32)),
    paint(new THREE.BoxGeometry(0.09, 0.26, 0.09), '#f4f1ea', at(0, 0.13, -0.16)),
    paint(new THREE.ConeGeometry(0.075, 0.2, 4), '#5a4035', at(0, 0.36, -0.16, 1, 1, 1, Math.PI / 4)),
  ]);
}

/** Trebrygge som stikker ut fra land (langs +z), ca. 0,6 lang */
export function pierGeometry(): THREE.BufferGeometry {
  const parts = [paint(new THREE.BoxGeometry(0.16, 0.03, 0.62), '#9c7650', at(0, 0.07, 0.31))];
  for (const z of [0.12, 0.3, 0.48, 0.6]) {
    for (const x of [-0.065, 0.065]) parts.push(paint(new THREE.BoxGeometry(0.03, 0.16, 0.03), '#6e5238', at(x, -0.02, z)));
  }
  return merge(parts);
}

/** Liten seilbåt (baugen mot +z) */
export function boatGeometry(sail = '#f6f2e8', hull = '#b5482f'): THREE.BufferGeometry {
  return merge([
    paint(new THREE.BoxGeometry(0.11, 0.05, 0.3), hull, at(0, 0.02, 0)),
    paint(new THREE.ConeGeometry(0.055, 0.1, 4), hull, new THREE.Matrix4().compose(
      new THREE.Vector3(0, 0.02, 0.19), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, Math.PI / 4, 0)), new THREE.Vector3(1, 1, 0.5))),
    paint(new THREE.BoxGeometry(0.09, 0.015, 0.24), '#e4d3b0', at(0, 0.045, 0)),
    paint(new THREE.CylinderGeometry(0.006, 0.006, 0.26, 4), '#5b4330', at(0, 0.18, 0.02)),
    // Trekantseil: prismet dreies så trekanten står langs båten, og gjøres tynt
    prism(sail, new THREE.Matrix4().compose(new THREE.Vector3(0, 0.07, -0.01),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2), new THREE.Vector3(0.2, 0.22, 0.012))),
  ]);
}
