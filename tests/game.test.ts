// Spillregler og balanse som bør holde seg når koden endres.
import { beforeAll, describe, expect, it } from 'vitest';
import { generateTerrain, Terrain, T_LAND, T_SEA } from '../src/world/terrain';
import { Game } from '../src/sim/game';
import { hexesNear } from '../src/world/hex';
import { llToWorld } from '../src/world/projection';
import { TUTORIAL_BOARD } from '../src/sim/tutorialMap';

let terrain: Terrain;
beforeAll(() => { terrain = generateTerrain(); });

const newGame = (mode: 'campaign' | 'free' | 'tutorial') => {
  const g = new Game(terrain, Game.createState(mode, terrain));
  g.prime();
  if (mode === 'campaign') g.beginChapter();
  return g;
};

describe('oppsett', () => {
  it('gir hver by og industrikunde sin egen rute, byene på land', () => {
    const g = newGame('campaign');
    const seen = new Set<number>();
    for (const n of g.state.nodes) {
      const k = n.j * terrain.W + n.i;
      expect(seen.has(k)).toBe(false);
      seen.add(k);
      if (n.kind === 'city') expect(terrain.type[k]).toBe(T_LAND);
    }
  });

  it('opplæringen har bare Kongsberg og Skien', () => {
    const g = newGame('tutorial');
    expect(g.state.nodes.map((n) => n.ref).sort()).toEqual(['kongsberg', 'skien']);
  });
});

describe('plassering', () => {
  it('nekter å bygge på sjøen og på opptatte ruter', () => {
    const g = newGame('campaign');
    let sea: [number, number] | null = null;
    for (let k = 0; k < terrain.W * terrain.H && !sea; k++) if (terrain.type[k] === T_SEA && k % terrain.W > 2) sea = [k % terrain.W, Math.floor(k / terrain.W)];
    expect(g.checkPlant('river', sea![0], sea![1]).ok).toBe(false);
    const oslo = g.nodeByRef('oslo')!;
    expect(g.checkPlant('river', oslo.i, oslo.j).reason).toBe('Ruta er opptatt');
  });

  it('nekter å bygge utenfor opplæringsbrettet', () => {
    const g = newGame('tutorial');
    const [bx, bz] = llToWorld(TUTORIAL_BOARD.lon, TUTORIAL_BOARD.lat);
    let outside: [number, number] | null = null;
    hexesNear(bx, bz, TUTORIAL_BOARD.radius + 4, (i, j, d) => { if (!outside && d > TUTORIAL_BOARD.radius + 1 && terrain.type[j * terrain.W + i] === T_LAND) outside = [i, j]; });
    expect(g.checkPlant('river', outside![0], outside![1]).reason).toBe('Utenfor brettet');
  });

  it('22 kV-linjer har begrenset rekkevidde', () => {
    const g = newGame('campaign');
    const oslo = g.nodeByRef('oslo')!, hamar = g.nodeByRef('hamar')!;
    const p = g.planLine({ node: oslo.id }, { node: hamar.id }, 'v22');
    expect(p.ok).toBe(false);
    expect(p.reason).toMatch(/For lang/);
  });
});

describe('simulering', () => {
  it('Kristiania får strøm med to elvekraftverk og 22 kV', () => {
    const g = newGame('campaign');
    const oslo = g.nodeByRef('oslo')!;
    for (let n = 0; n < 2; n++) {
      const s = g.suggestSites('river', oslo, 9.5, 1)[0];
      const p = g.placePlant('river', s.i, s.j)!;
      expect(g.buildLine({ node: p.id }, { node: oslo.id }, 'v22')).not.toBeNull();
    }
    for (let w = 0; w < 30; w++) g.tick();
    expect(oslo.everPowered).toBe(true);
  });

  it('opplæringen lærer det den skal: ett verk er for lite, og vinteren krever magasin', () => {
    const g = newGame('tutorial');
    const ko = g.nodeByRef('kongsberg')!, sk = g.nodeByRef('skien')!;
    const s1 = g.suggestSites('river', ko, 9.5, 1)[0];
    const p1 = g.placePlant('river', s1.i, s1.j)!;
    p1.progress = 1; // ferdig bygd (verk under bygging gir 0 MW)
    // Ett elvekraftverk dekker ikke begge byene i juni
    const june = 24;
    expect(g.plantAvail(p1, june)).toBeLessThan(g.consumerDemand(ko, june) + g.consumerDemand(sk, june));
    const s2 = g.suggestSites('river', sk, 9.5, 1)[0];
    const p2 = g.placePlant('river', s2.i, s2.j)!;
    p2.progress = 1;
    // To elvekraftverk holder om sommeren, men ikke om vinteren
    const july = 30, jan = 3;
    expect(g.plantAvail(p1, july) + g.plantAvail(p2, july)).toBeGreaterThan(g.consumerDemand(ko, july) + g.consumerDemand(sk, july));
    expect(g.riverWinterMW(p1.quality!) + g.riverWinterMW(p2.quality!)).toBeLessThan(g.consumerDemand(ko, jan) + g.consumerDemand(sk, jan));
    // Brettet har et magasinsted som 22 kV når fram til
    expect(g.suggestSites('reservoir', ko, 14, 1).length).toBe(1);
  });

  it('simuleringen er deterministisk', () => {
    const run = () => {
      const g = newGame('campaign');
      const oslo = g.nodeByRef('oslo')!;
      const s = g.suggestSites('river', oslo, 9.5, 1)[0];
      const p = g.placePlant('river', s.i, s.j)!;
      g.buildLine({ node: p.id }, { node: oslo.id }, 'v22');
      for (let w = 0; w < 60; w++) g.tick();
      return [g.state.money, oslo.served, g.state.omdomme];
    };
    expect(run()).toEqual(run());
  });
});

