/**
 * Opplæringsbrettet: et lite utsnitt av Telemark og Buskerud med to byer,
 * elver nær byene og fjell med magasinmuligheter like ved.
 * Spilleren lærer det grunnleggende her før kampanjen.
 */
export const TUTORIAL_BOARD = {
  /** Midten av brettet (lon, lat) */
  lon: 9.38,
  lat: 59.47,
  /** Radius i verdensenheter (1 enhet = 7 km) */
  radius: 10,
  /** Byene på brettet, i den rekkefølgen spilleren møter dem */
  cities: ['kongsberg', 'skien'],
  startYear: 1906,
  startWoy: 18,
  money: 260,
  /** Bygging går raskere enn i kampanjen, så opplæringen ikke blir langdryg */
  buildSpeed: 0.25,
  /**
   * Byene i 1906 brukte svært lite strøm. På brettet skaleres forbruket opp, så spilleren
   * faktisk trenger flere kraftverk og et magasin for å klare vinteren.
   */
  demandMult: 8,
};
