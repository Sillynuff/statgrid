// Arkitekturregler: simuleringen skal kunne kjøres uten nettleser (boten, testene og balanseskriptene
// er avhengige av det). Derfor kan sim/, world/ og data/ aldri importere tegning, grensesnitt eller three.js.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(__dirname, '..', 'src');
const imports = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/^\s*import\s+(type\s+)?[^'"]*from\s+['"]([^'"]+)['"]/gm)]
    .filter((m) => !m[1]) // type-importer forsvinner ved bygging og er greie
    .map((m) => m[2]);

describe('modulgrenser', () => {
  for (const dir of ['sim', 'world', 'data']) {
    for (const f of readdirSync(join(SRC, dir)).filter((x) => x.endsWith('.ts'))) {
      it(`${dir}/${f} er uavhengig av tegning og grensesnitt`, () => {
        const bad = imports(join(SRC, dir, f)).filter((p) => p === 'three' || /\/(render|ui)\//.test(p) || /\/main$/.test(p) || /\.\.\/(audio|perf)$/.test(p));
        expect(bad).toEqual([]);
      });
    }
  }

  it('tittelskjermen laster ikke simuleringen statisk (den hentes via session.ts)', () => {
    const heavy = ['./sim/game', './ui/hud', './ui/tools', './ui/labels', './ui/tutorial'];
    expect(imports(join(SRC, 'main.ts')).filter((p) => heavy.includes(p))).toEqual([]);
    for (const f of ['modals.ts', 'dom.ts']) expect(imports(join(SRC, 'ui', f)).filter((p) => p.includes('sim/game'))).toEqual([]);
  });
});
