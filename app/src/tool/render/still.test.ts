import { describe, expect, it } from 'vitest';
import { readStillIndex, readTreeIndex } from './still';

describe('still index', () => {
  it('reads lot ids and plain image file names only', () => {
    const ix = readStillIndex({ version: 1, stills: { a: 'a.webp', b: '../b.webp', c: 3, d: 'd.txt', e: 'e.png' } });
    expect([...ix.entries()]).toEqual([['a', 'a.webp'], ['e', 'e.png']]);
    expect(readStillIndex(null).size).toBe(0);
    expect(readStillIndex({ stills: ['a.webp'] }).size).toBe(0);
  });

  it('reads the tree lists beside the stills', () => {
    const raw = { version: 1, stills: { a: 'a.webp' }, trees: { a: 'a.trees.json', b: 'b.json', c: '../c.trees.json' } };
    expect([...readTreeIndex(raw).entries()]).toEqual([['a', 'a.trees.json']]);
    expect(readStillIndex(raw).size).toBe(1);
    expect(readTreeIndex({ stills: {} }).size).toBe(0);
  });
});
