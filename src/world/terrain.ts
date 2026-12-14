import { NORWAY_POLY, ISLANDS, FOREIGN_POLY, BALTIC_POLY, FJORDS, LAKES, MOUNTAINS, LL } from '../data/geo';
import { worldToLL, llToWorld } from './projection';
import { HEX_COLS, HEX_ROWS, hexDirs, hexCenter, worldToHex, hexesNear, hexSteps, inGrid } from './hex';
import { fbm, clamp, smoothstep } from './noise';

export const T_SEA = 0, T_LAND = 1, T_FOREIGN = 2, T_LAKE = 3;

export const RIVERS: LL[][] = [
  [[11.95, 61.95], [11.5, 61.2], [11.2, 60.6], [11.6, 60.2], [11.2, 59.7], [11.0, 59.25]], // Glomma
  [[9.3, 61.1], [9.9, 60.4], [10.25, 60.17], [10.05, 59.95], [10.2, 59.75]], // Begna (via Hønefoss)/Drammenselva
  [[8.4, 60.4], [9.4, 59.7], [10.0, 59.1]], // Numedalslågen
  [[8.6, 59.88], [9.2, 59.5], [9.6, 59.2]], // Skiensvassdraget
  [[7.4, 59.4], [7.8, 58.6], [8.0, 58.2]], // Otra
  [[8.4, 61.95], [9.6, 61.6], [10.45, 61.15]], // Gudbrandsdalslågen
  [[13.2, 64.9], [12.3, 64.6], [11.55, 64.5]], // Namsen
  [[9.0, 62.6], [9.6, 63.0], [10.3, 63.35]], // Orkla/Gaula
  [[13.35, 65.2], [13.45, 65.5], [13.2, 65.83]], // Vefsna
  [[14.6, 66.0], [14.1, 66.3]], // Ranaelva
  [[16.0, 67.15], [15.4, 67.25]], // Sulitjelma/Saltdal
  [[23.5, 69.3], [23.3, 69.95]], // Altaelva
  [[25.7, 69.4], [27.2, 70.0], [28.2, 70.3]], // Tana
  [[29.1, 69.15], [30.0, 69.6]], // Pasvik
  [[8.5, 62.3], [8.6, 62.65]], // Aura
  [[7.3, 61.6], [7.7, 61.3]], // Årdal
  [[6.6, 59.8], [6.4, 59.68]], // Sauda
  [[6.8, 60.1], [6.6, 60.07]], // Tyssedal
  [[6.9, 59.0], [7.4, 59.4]], // Lysebotn/Sira
];

/**
 * Historiske fossefall nær Kristiania som var blant de første som ble bygd ut.
 * Sørger for at det alltid finnes gode elvekraftsteder innen rekkevidde av 22 kV-nettet i kapittel 1.
 * [lon, lat, potensial 0–1, navn]
 */
export const HYDRO_SITES: [number, number, number, string][] = [
  [11.08, 59.62, 0.72, 'Glomma (Kykkelsrud)'],
  [10.26, 60.17, 0.66, 'Begna (Hønefoss)'],
];

/** Ilandføringsanlegg for gass. Gasskraftverk må ligge ved kysten innen GAS_RADIUS_KM fra ett av dem. [lon, lat, navn] */
export const GAS_TERMINALS: [number, number, string][] = [
  [5.52, 59.27, 'Kårstø'],
  [4.84, 60.55, 'Kollsnes'],
  [5.03, 60.81, 'Mongstad'],
  [6.93, 62.84, 'Nyhamna'],
  [8.66, 63.4, 'Tjeldbergodden'],
  [23.6, 70.69, 'Melkøya'],
];
export const GAS_RADIUS_KM = 60;

export interface Terrain {
  W: number; H: number;
  type: Uint8Array;
  level: Int8Array;
  river: Uint8Array;
  /** Bitmaske per rute: elva krysser kanten mot nabo d (se hexDirs) */
  riverLinks: Uint8Array;
  forest: Uint8Array;
  dSea: Uint16Array; // land: avstand til åpent hav
  dLand: Uint16Array; // sjø: avstand til land
  /** Magasinkraft: fall, høyde og nærhet til elv */
  hydro: Float32Array;
  /** Elvekraft: bare elveruter (0 ellers) */
  riverHydro: Float32Array;
  wind: Float32Array;
  solar: Float32Array;
  /** Gasskraft: kystnære tomter nær en gassterminal (1/0) */
  gasSite: Uint8Array;
  lat: Float32Array;
  lon: Float32Array;
}

function pointInPoly(x: number, y: number, poly: LL[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Bredde-først-søk over heksagonnaboer. Resultatet regnes om til omtrentlig avstand i verdensenheter (7 km)
 * fra midtpunktet til kanten av nærmeste startrute: n steg -> 2n - 1. Da beholder formlene som bruker
 * avstandene samme målestokk som før.
 */
function bfs(W: number, H: number, seeds: (idx: number) => boolean, passable: (idx: number) => boolean): Uint16Array {
  const d = new Uint16Array(W * H).fill(65535);
  const q = new Int32Array(W * H);
  let qh = 0, qt = 0;
  for (let k = 0; k < W * H; k++) if (seeds(k)) { d[k] = 0; q[qt++] = k; }
  while (qh < qt) {
    const k = q[qh++];
    const i = k % W, j = (k / W) | 0;
    const nd = d[k] + 1;
    for (const [di, dj] of hexDirs(j)) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const n = nj * W + ni;
      if (d[n] > nd && passable(n)) { d[n] = nd; q[qt++] = n; }
    }
  }
  for (let k = 0; k < W * H; k++) if (d[k] > 0 && d[k] < 65535) d[k] = Math.min(65534, d[k] * 2 - 1);
  return d;
}

/** Kaller cb for hver heksagon med midtpunkt innenfor avstanden w fra polylinja (brukes til myke felt som daler) */
function stampPolyline(pts: LL[], w: number, cb: (i: number, j: number, dist: number) => void) {
  for (let s = 0; s < pts.length - 1; s++) {
    const [ax, ay] = llToWorld(pts[s][0], pts[s][1]);
    const [bx, by] = llToWorld(pts[s + 1][0], pts[s + 1][1]);
    const len = Math.hypot(bx - ax, by - ay);
    const steps = Math.ceil(len * 3) + 1;
    for (let t = 0; t <= steps; t++) {
      const px = ax + ((bx - ax) * t) / steps, py = ay + ((by - ay) * t) / steps;
      hexesNear(px, py, w, cb);
    }
  }
}

/**
 * Følger polylinja som én sammenhengende kjede av nabo-heksagoner: én rute per steg, uten doble ruter
 * i svingene og uten sløyfer. Brukes til elver, innsjøer og fjorder.
 */
export function traceChain(pts: LL[]): [number, number][] {
  const chain: [number, number][] = [];
  const push = (h: [number, number]) => {
    const last = chain[chain.length - 1];
    if (last && last[0] === h[0] && last[1] === h[1]) return;
    // Hoppet over en rute (linja gikk gjennom et hjørne): sett inn en felles nabo
    if (last && hexSteps(last[0], last[1], h[0], h[1]) === 2) {
      const mid = hexDirs(last[1]).map(([di, dj]) => [last[0] + di, last[1] + dj] as [number, number])
        .find((n) => hexSteps(n[0], n[1], h[0], h[1]) === 1);
      if (mid) chain.push(mid);
    }
    chain.push(h);
  };
  for (let s = 0; s < pts.length - 1; s++) {
    const [ax, ay] = llToWorld(pts[s][0], pts[s][1]);
    const [bx, by] = llToWorld(pts[s + 1][0], pts[s + 1][1]);
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay) * 8) + 1;
    for (let t = 0; t <= steps; t++) push(worldToHex(ax + ((bx - ax) * t) / steps, ay + ((by - ay) * t) / steps));
  }
  // Fjern sløyfer og "trekanter" (A-B-C der A og C er naboer) så kjeden blir én rute bred
  let changed = true;
  while (changed) {
    changed = false;
    const seen = new Map<number, number>();
    for (let n = 0; n < chain.length; n++) {
      const key = chain[n][1] * 100000 + chain[n][0];
      const prev = seen.get(key);
      if (prev !== undefined) { chain.splice(prev + 1, n - prev); changed = true; break; }
      seen.set(key, n);
      if (n >= 2 && hexSteps(chain[n - 2][0], chain[n - 2][1], chain[n][0], chain[n][1]) === 1) {
        chain.splice(n - 1, 1); changed = true; break;
      }
    }
  }
  return chain.filter(([i, j]) => inGrid(i, j));
}

/** Retningen (0–5) fra rute a til nabo b, eller -1 om de ikke er naboer */
export function dirTo(ai: number, aj: number, bi: number, bj: number): number {
  return hexDirs(aj).findIndex(([di, dj]) => ai + di === bi && aj + dj === bj);
}

export function generateTerrain(): Terrain {
  const W = HEX_COLS, H = HEX_ROWS, N = W * H;
  const type = new Uint8Array(N);
  const lat = new Float32Array(N), lon = new Float32Array(N);

  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      const [lo, la] = worldToLL(...hexCenter(i, j));
      lat[k] = la; lon[k] = lo;
      if (pointInPoly(lo, la, NORWAY_POLY) || ISLANDS.some((p) => pointInPoly(lo, la, p))) type[k] = T_LAND;
      else if (pointInPoly(lo, la, FOREIGN_POLY) && !pointInPoly(lo, la, BALTIC_POLY)) type[k] = T_FOREIGN;
      else type[k] = T_SEA;
    }

  const inB = (i: number, j: number) => i >= 0 && j >= 0 && i < W && j < H;
  // Avstand til åpent hav før fjordene graves ut (gir bratte fjordsider)
  const dSea = bfs(W, H, (k) => type[k] === T_SEA, (k) => type[k] !== T_SEA);
  const dBorder = bfs(W, H, (k) => type[k] === T_FOREIGN, (k) => type[k] === T_LAND);
  const dNorway = bfs(W, H, (k) => type[k] === T_LAND, (k) => type[k] === T_FOREIGN);

  // Fjorder: én sammenhengende kanal av sjøruter. Bare de virkelig brede (Vestfjorden) blir bredere enn én rute.
  for (const f of FJORDS) {
    const carve = (i: number, j: number) => { if (type[j * W + i] === T_LAND) type[j * W + i] = T_SEA; };
    for (const [i, j] of traceChain(f.pts)) carve(i, j);
    if (f.w >= 1.2) stampPolyline(f.pts, f.w - 0.2, carve);
  }
  // Innsjøer: bare de store (Mjøsa, Femunden) er brede nok til å fylle ruter på 14 km
  for (const l of LAKES) {
    if (l.w < 0.5) continue;
    for (const [i, j] of traceChain(l.pts)) if (type[j * W + i] === T_LAND) type[j * W + i] = T_LAKE;
  }

  const river = new Uint8Array(N);
  /** Elveforbindelser: bit d er satt når elva renner over kanten mot nabo d (for å tegne elvebåndet) */
  const riverLinks = new Uint8Array(N);
  const riverNear = new Float32Array(N);
  const valley = new Float32Array(N);
  for (const r of RIVERS) {
    const chain = traceChain(r);
    const isLand = (h: [number, number]) => type[h[1] * W + h[0]] === T_LAND;
    for (const h of chain) if (isLand(h)) river[h[1] * W + h[0]] = 1;
    for (let n = 0; n < chain.length - 1; n++) {
      const a = chain[n], b = chain[n + 1];
      const d = dirTo(a[0], a[1], b[0], b[1]);
      if (d < 0) continue;
      // Båndet går fra elverute til elverute, og helt ut i sjøen/innsjøen ved utløpet
      if (isLand(a) && type[b[1] * W + b[0]] !== T_FOREIGN) riverLinks[a[1] * W + a[0]] |= 1 << d;
      if (isLand(b) && type[a[1] * W + a[0]] !== T_FOREIGN) riverLinks[b[1] * W + b[0]] |= 1 << ((d + 3) % 6);
    }
    stampPolyline(r, 2.5, (i, j, d) => { if (inB(i, j)) { const k = j * W + i; riverNear[k] = Math.max(riverNear[k], 1 - d / 2.5); } });
    stampPolyline(r, 5, (i, j, d) => { if (inB(i, j)) { const k = j * W + i; valley[k] = Math.max(valley[k], 1 - d / 5); } });
  }
  // Daler innover fra fjordbunnene
  for (const f of FJORDS) {
    const end = f.pts[f.pts.length - 1], prev = f.pts[f.pts.length - 2];
    const ext: LL = [end[0] + (end[0] - prev[0]) * 1.2, end[1] + (end[1] - prev[1]) * 1.2];
    stampPolyline([end, ext], 4, (i, j, d) => { if (inB(i, j)) { const k = j * W + i; valley[k] = Math.max(valley[k], (1 - d / 4) * 0.8); } });
  }

  const dLand = bfs(W, H, (k) => type[k] === T_LAND || type[k] === T_FOREIGN, (k) => type[k] === T_SEA || type[k] === T_LAKE);

  // Høyder
  const level = new Int8Array(N);
  const hRaw = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const la = lat[k], lo = lon[k];
    const t = type[k];
    if (t === T_SEA) {
      const dl = dLand[k];
      level[k] = dl <= 2 ? -1 : dl <= 7 ? -2 : -3;
      continue;
    }
    const cosl = Math.cos((la * Math.PI) / 180);
    let m = 0;
    for (const [mx, my, amp, r] of MOUNTAINS) {
      const dx = (lo - mx) * cosl, dy = la - my;
      m += amp * Math.exp(-(dx * dx + dy * dy) / (r * r));
    }
    const n1 = fbm(lo * 1.3, la * 2.6, 4, 7);
    const n2 = fbm(lo * 4.0, la * 8.0, 3, 11);
    let h: number;
    if (t === T_FOREIGN) {
      const toward = Math.exp(-dNorway[k] / 7);
      h = 1 + 2.2 * n1 + 0.8 * n2 + m * 0.7 + 3.2 * toward * (la > 61.5 ? 1 : 0.4);
      h *= smoothstep(-0.5, 4, dSea[k]) * 0.6 + 0.4;
    } else {
      const ridged = 1 - Math.abs(2 * fbm(lo * 2.2, la * 4.4, 3, 31) - 1);
      h = 0.8 + 2.4 * n1 + 1.6 * n2 + m * (0.55 + 0.7 * ridged);
      const westness = clamp((9.6 - lo) / 3, 0, 1) * (la > 58.6 && la < 63.4 ? 1 : 0);
      h += 2.2 * westness * smoothstep(1, 6, dSea[k]);
      h *= 0.88;
      if (la > 64) h += 3.4 * Math.exp(-dBorder[k] / 5);
      // Lavland rundt Oslo, Trondheim og på Jæren
      const lowland = (x: number, y: number, r: number) => {
        const dx = (lo - x) * cosl, dy = la - y;
        return Math.exp(-(dx * dx + dy * dy) / (r * r));
      };
      h *= 1 - 0.55 * lowland(10.9, 59.9, 1.0) - 0.4 * lowland(10.8, 63.6, 0.7) - 0.6 * lowland(5.65, 58.75, 0.35) - 0.3 * lowland(10.2, 59.2, 0.6);
      h *= smoothstep(-0.5, 5, dSea[k]) * 0.7 + 0.3;
      h *= 1 - 0.55 * valley[k] * smoothstep(1, 4, h);
      if (river[k]) h *= 0.75;
    }
    hRaw[k] = h;
    level[k] = clamp(Math.round(h), 1, 14);
    if (t === T_LAKE) level[k] = clamp(Math.round(h * 0.55), 1, 8);
  }

  // Ressurspotensial
  const hydro = new Float32Array(N), riverHydro = new Float32Array(N), wind = new Float32Array(N), solar = new Float32Array(N);
  const gasSite = new Uint8Array(N);
  const forest = new Uint8Array(N);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      const la = lat[k], lo = lon[k], t = type[k];
      if (t === T_LAND || t === T_FOREIGN) {
        let maxDiff = 0, maxUp = 0, nearWater = 0, nearSea = 0;
        // Fall i terrenget: ruter innenfor ca. 24 km (nærmeste ring og de seks neste)
        const [cx, cz] = hexCenter(i, j);
        hexesNear(cx, cz, 3.5, (ni, nj) => {
          const n = nj * W + ni;
          if (type[n] === T_LAND || type[n] === T_FOREIGN) {
            maxDiff = Math.max(maxDiff, level[k] - level[n]);
            maxUp = Math.max(maxUp, level[n] - level[k]);
          }
        });
        // Vann og kyst: bare direkte naboer
        for (const [di, dj] of hexDirs(j)) {
          if (!inB(i + di, j + dj)) continue;
          const n = (j + dj) * W + i + di;
          if (type[n] !== T_LAND && type[n] !== T_FOREIGN) { nearWater = 1; if (type[n] === T_SEA) nearSea = 1; }
        }
        const rain = la < 64 ? 0.55 + 0.45 * clamp((10.5 - lo) / 4.5, 0, 1) : 0.75;
        // Magasin: fall og høyde i terrenget (fjellet), og litt for vann fra elvene i nærheten
        let hp = (0.1 * maxDiff + 0.04 * level[k]) * rain + 0.45 * riverNear[k] + 0.06 * nearWater;
        if (t === T_FOREIGN) hp *= 0.6;
        hydro[k] = clamp(hp, 0, 1);
        // Elvekraft: bare på synlige elveruter. Dype daler (bratte sider) og høyde gir mer fall.
        if (t === T_LAND && river[k]) {
          let rp = 0.44 + (0.06 * maxUp + 0.02 * level[k]) * rain;
          const cosl = Math.cos((la * Math.PI) / 180);
          for (const [sx, sy, peak] of HYDRO_SITES) {
            const dxk = (lo - sx) * cosl * 111, dyk = (la - sy) * 111;
            // Bredere enn rutestørrelsen (14 km), så elveruta nærmest fossen får nesten hele potensialet
            rp = Math.max(rp, peak * Math.exp(-(dxk * dxk + dyk * dyk) / (16 * 16)));
          }
          riverHydro[k] = clamp(rp, 0, 1);
        }
        const north = la > 63 ? 0.12 : 0;
        // Skagerrak-kysten og Oslofjorden ligger i le og har svakere vind enn Vestlandet og nordover
        const sheltered = la < 61 ? 0.22 * smoothstep(7.6, 9.8, lo) : 0;
        wind[k] = clamp(0.18 + 0.55 * Math.exp(-(dSea[k] - 1) / 2.5) + 0.025 * level[k] + north - sheltered + 0.1 * (n2(lo, la) - 0.5), 0, 1);
        // Gasskraft: ved kysten og nær en gassterminal
        if (t === T_LAND && nearSea) {
          const cosl = Math.cos((la * Math.PI) / 180);
          for (const [gx, gy] of GAS_TERMINALS) {
            const dxk = (lo - gx) * cosl * 111, dyk = (la - gy) * 111;
            if (dxk * dxk + dyk * dyk <= GAS_RADIUS_KM * GAS_RADIUS_KM) { gasSite[k] = 1; break; }
          }
        }
        solar[k] = clamp(1.05 - (la - 58) * 0.06 - level[k] * 0.02, 0.05, 1);
        const fn = fbm(lo * 6, la * 12, 2, 5);
        forest[k] = t === T_LAND && level[k] >= 2 && level[k] <= 7 && la < 69.3 && fn > 0.42 && !river[k] ? 1 : 0;
      } else if (t === T_SEA) {
        const dl = dLand[k];
        wind[k] = dl >= 2 && dl <= 32 ? clamp(0.5 + 0.35 * clamp(dl / 12, 0, 1) + (la > 62 ? 0.05 : 0), 0, 1) : 0;
      }
    }

  return { W, H, type, level, river, riverLinks, forest, dSea, dLand, hydro, riverHydro, wind, solar, gasSite, lat, lon };
}

function n2(lo: number, la: number) {
  return fbm(lo * 3, la * 6, 2, 23);
}
