// Heksagonmatematikken alt annet bygger på: midtpunkter, naboer og avstander.
import { describe, expect, it } from 'vitest';
import { HEX_W, HEX_COLS, HEX_ROWS, hexCenter, hexDirs, hexDist, hexSteps, worldToHex, hexesNear, inGrid } from '../src/world/hex';

describe('heksagonrutenett', () => {
  it('finner tilbake til samme rute fra midtpunktet', () => {
    for (const [i, j] of [[0, 0], [5, 7], [42, 99], [HEX_COLS - 1, HEX_ROWS - 1]]) {
      expect(worldToHex(...hexCenter(i, j))).toEqual([i, j]);
    }
  });

  it('har seks naboer, alle én rutebredde unna', () => {
    for (const j of [10, 11]) {
      const dirs = hexDirs(j);
      expect(dirs).toHaveLength(6);
      for (const [di, dj] of dirs) {
        expect(hexDist(20, j, 20 + di, j + dj)).toBeCloseTo(HEX_W, 6);
        expect(hexSteps(20, j, 20 + di, j + dj)).toBe(1);
      }
    }
  });

  it('teller steg likt begge veier', () => {
    expect(hexSteps(3, 4, 17, 30)).toBe(hexSteps(17, 30, 3, 4));
    expect(hexSteps(8, 8, 8, 8)).toBe(0);
  });

  it('hexesNear gir bare ruter innenfor radius og inne i rutenettet', () => {
    const [x, z] = hexCenter(50, 60);
    let n = 0;
    hexesNear(x, z, 4.1, (i, j, d) => {
      n++;
      expect(inGrid(i, j)).toBe(true);
      expect(d).toBeLessThanOrEqual(4.1);
    });
    // Midten + én ring (6) + andre ring (12) ligger innenfor to rutebredder
    expect(n).toBe(19);
  });
});
