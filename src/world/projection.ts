// Sinusoidal projeksjon sentrert på 15°Ø – gir et kjent "Norgeskart"-utseende.
/** Kilometer per verdensenhet. Spillets avstander (linjelengder, rekkevidde) måles i slike enheter. */
export const UNIT_KM = 7;
const KM_PER_DEG = 111.2;
const LON0 = 15;
export const X_MIN = -740;
export const X_MAX = 660;
export const LAT_MIN = 57.0;
export const LAT_MAX = 71.4;
/** Kartets utstrekning i verdensenheter */
export const WORLD_W = (X_MAX - X_MIN) / UNIT_KM;
export const WORLD_H = ((LAT_MAX - LAT_MIN) * KM_PER_DEG) / UNIT_KM;

/** lon/lat -> verdenskoordinater (x østover, z sørover) */
export function llToWorld(lon: number, lat: number): [number, number] {
  const x = (lon - LON0) * Math.cos((lat * Math.PI) / 180) * KM_PER_DEG;
  const y = lat * KM_PER_DEG;
  return [(x - X_MIN) / UNIT_KM, (LAT_MAX * KM_PER_DEG - y) / UNIT_KM];
}

export function worldToLL(x: number, z: number): [number, number] {
  const y = LAT_MAX * KM_PER_DEG - z * UNIT_KM;
  const lat = y / KM_PER_DEG;
  const xk = x * UNIT_KM + X_MIN;
  const lon = LON0 + xk / (KM_PER_DEG * Math.cos((lat * Math.PI) / 180));
  return [lon, lat];
}
