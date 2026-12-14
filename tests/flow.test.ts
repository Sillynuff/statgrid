// Min-cost-flow-løseren som fordeler produksjonen: billigst først, begrenset av linjekapasitet.
import { describe, expect, it } from 'vitest';
import { MinCostFlow } from '../src/sim/flow';

describe('MinCostFlow', () => {
  it('bruker billigste kilde først og respekterer kapasitet', () => {
    // 0 = kilde, 1 = billig verk, 2 = dyrt verk, 3 = by, 4 = sluk
    const f = new MinCostFlow(5);
    const cheap = f.addEdge(0, 1, 5, 1);
    const dear = f.addEdge(0, 2, 10, 5);
    f.addEdge(1, 3, 100, 0);
    f.addEdge(2, 3, 100, 0);
    f.addEdge(3, 4, 8, -100); // forbruk på 8 med stor gevinst av å levere
    const r = f.solve(0, 4);
    expect(r.flow).toBeCloseTo(8);
    expect(f.flow[cheap]).toBeCloseTo(5);
    expect(f.flow[dear]).toBeCloseTo(3);
  });

  it('leverer ikke når det ikke lønner seg', () => {
    const f = new MinCostFlow(3);
    f.addEdge(0, 1, 10, 5);
    f.addEdge(1, 2, 10, 2);
    expect(f.solve(0, 2).flow).toBe(0);
  });
});
