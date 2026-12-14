// Sjekker størrelsen på produksjonsbygget mot et budsjett, så vi merker det hvis lastetiden vokser.
// Kjøres etter `vite build`: npm run size
//
// "Første lasting" er det nettleseren må hente før tittelskjermen vises (index.html peker på det).
// Resten (spillmotoren) hentes i bakgrunnen mens menyen vises.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const BUDGET_KB = { first: 200, session: 45 }; // komprimert (gzip)

const dist = join(import.meta.dirname, '..', 'dist');
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const initial = new Set([...html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]));
const files = readdirSync(join(dist, 'assets')).map((f) => {
  const buf = readFileSync(join(dist, 'assets', f));
  return { file: f, kb: buf.length / 1024, gz: gzipSync(buf).length / 1024, first: initial.has(`assets/${f}`) };
});

const first = files.filter((f) => f.first).reduce((s, f) => s + f.gz, 0);
const session = files.filter((f) => f.file.startsWith('session')).reduce((s, f) => s + f.gz, 0);
for (const f of files.sort((a, b) => b.gz - a.gz))
  console.log(`${f.first ? 'første ' : 'senere '} ${f.file.padEnd(32)} ${f.kb.toFixed(0).padStart(5)} kB  (${f.gz.toFixed(0)} kB gzip)`);
console.log(`\nFørste lasting: ${first.toFixed(0)} kB gzip (budsjett ${BUDGET_KB.first})`);
console.log(`Spillmotor:     ${session.toFixed(0)} kB gzip (budsjett ${BUDGET_KB.session})`);

const over = [first > BUDGET_KB.first && 'første lasting', session > BUDGET_KB.session && 'spillmotoren'].filter(Boolean);
if (over.length) {
  console.error(`\n✗ Over budsjett: ${over.join(', ')}. Vurder å laste mer dynamisk, eller øk budsjettet bevisst i scripts/check-size.ts.`);
  process.exit(1);
}
console.log('✓ Innenfor budsjettet');
