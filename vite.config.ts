import { defineConfig } from 'vite';

// Byggeoppsett:
// - three.js får en egen fil. Den endres sjelden, så nettleseren kan beholde den i hurtigbufferen
//   når en ny versjon av spillet publiseres.
// - Simuleringen og spill-grensesnittet (src/session.ts) lastes dynamisk og havner i en egen fil.
// - Advarselsgrensen er satt like over three.js, så vi merker det hvis en fil vokser uventet.
export default defineConfig({
  base: './',
  server: { port: 5173 },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 560,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
        },
      },
    },
  },
});
