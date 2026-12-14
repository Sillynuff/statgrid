// Heksagonalt rutenett ("pointy-top", odd-r offset): rad j forskyves en halv rute mot øst når j er oddetall.
// Verdenskoordinater (x østover, z sørover) er i enheter på UNIT_KM (7 km). Hver heksagon er HEX_W enheter bred.
import { WORLD_W, WORLD_H, llToWorld } from './projection';

/** Bredde fra flate til flate (verdensenheter) */
export const HEX_W = 2;
/** Radius til hjørnene */
export const HEX_R = HEX_W / Math.sqrt(3);
/** Avstand mellom radene */
export const HEX_ROW = HEX_R * 1.5;

export const HEX_COLS = Math.ceil(WORLD_W / HEX_W);
export const HEX_ROWS = Math.floor((WORLD_H - HEX_R) / HEX_ROW) + 1;

/** Nabo i retning d (0 = øst, så med klokka sett ovenfra: sørøst, sørvest, vest, nordvest, nordøst) */
const NB_EVEN: [number, number][] = [[1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1]];
const NB_ODD: [number, number][] = [[1, 0], [1, 1], [0, 1], [-1, 0], [0, -1], [1, -1]];
export function hexDirs(j: number): [number, number][] {
  return j & 1 ? NB_ODD : NB_EVEN;
}

export function hexX(i: number, j: number): number {
  return (i + 0.5 + (j & 1) * 0.5) * HEX_W;
}
export function hexZ(j: number): number {
  return HEX_R + j * HEX_ROW;
}
export function hexCenter(i: number, j: number): [number, number] {
  return [hexX(i, j), hexZ(j)];
}

/** Hjørne c (0–5) relativt til midtpunktet. Kanten mellom hjørne d og d+1 vender mot nabo d. */
export const HEX_CORNERS: [number, number][] = Array.from({ length: 6 }, (_, c) => {
  const a = ((60 * c - 30) * Math.PI) / 180;
  return [HEX_R * Math.cos(a), HEX_R * Math.sin(a)];
});

/** Verdenskoordinat -> heksagonen som inneholder punktet (kan ligge utenfor kartet) */
export function worldToHex(x: number, z: number): [number, number] {
  const px = x - HEX_W / 2, pz = z - HEX_R;
  const q = ((Math.sqrt(3) / 3) * px - pz / 3) / HEX_R;
  const r = ((2 / 3) * pz) / HEX_R;
  // kube-avrunding
  let rx = Math.round(q), rz = Math.round(r);
  const ry = Math.round(-q - r);
  const dx = Math.abs(rx - q), dy = Math.abs(ry - (-q - r)), dz = Math.abs(rz - r);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (!(dy > dz)) rz = -rx - ry;
  return [rx + (rz - (rz & 1)) / 2, rz];
}

/** Avstand mellom midtpunktene til to heksagoner, i verdensenheter (7 km) */
export function hexDist(i1: number, j1: number, i2: number, j2: number): number {
  return Math.hypot(hexX(i1, j1) - hexX(i2, j2), hexZ(j1) - hexZ(j2));
}

/** Antall steg mellom to heksagoner */
export function hexSteps(i1: number, j1: number, i2: number, j2: number): number {
  const toCube = (i: number, j: number) => { const q = i - (j - (j & 1)) / 2; return [q, j, -q - j]; };
  const a = toCube(i1, j1), b = toCube(i2, j2);
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

export function inGrid(i: number, j: number): boolean {
  return i >= 0 && j >= 0 && i < HEX_COLS && j < HEX_ROWS;
}

/** Alle heksagoner med midtpunkt innenfor r verdensenheter fra (x, z) */
export function hexesNear(x: number, z: number, r: number, cb: (i: number, j: number, dist: number) => void) {
  const j0 = Math.floor((z - r - HEX_R) / HEX_ROW), j1 = Math.ceil((z + r - HEX_R) / HEX_ROW);
  for (let j = Math.max(0, j0); j <= Math.min(HEX_ROWS - 1, j1); j++) {
    const i0 = Math.floor((x - r) / HEX_W) - 1, i1 = Math.ceil((x + r) / HEX_W) + 1;
    for (let i = Math.max(0, i0); i <= Math.min(HEX_COLS - 1, i1); i++) {
      const d = Math.hypot(hexX(i, j) - x, hexZ(j) - z);
      if (d <= r) cb(i, j, d);
    }
  }
}

export function llToHex(lon: number, lat: number): [number, number] {
  const [x, z] = llToWorld(lon, lat);
  return worldToHex(x, z);
}

/** Midtpunktet mellom to ruter (verdenskoordinater) */
export function midpoint(a: { i: number; j: number }, b: { i: number; j: number }): [number, number] {
  return [(hexX(a.i, a.j) + hexX(b.i, b.j)) / 2, (hexZ(a.j) + hexZ(b.j)) / 2];
}
