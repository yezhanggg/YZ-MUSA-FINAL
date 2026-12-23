import { describe, expect, it } from 'vitest';
import type { P2 } from './ground';
import { crownScore, crownsFor, guessTrees, hash2, MIN_CANOPY, photoGrid, type GuessLot, type PhotoAt } from './treeGuess';

const square = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const lot = (over: Partial<GuessLot> = {}): GuessLot => ({ id: 'a', polys: [[square(0, 0, 20, 30)]], buildings: [], keep: [], canopy: 80, ...over });

describe('crownsFor', () => {
  it('gives no tree to a sliver of canopy', () => {
    expect(crownsFor(MIN_CANOPY - 1)).toEqual({ n: 0, r: 0 });
  });
  it('gives a small canopy one small tree and a large one several full-grown ones', () => {
    const one = crownsFor(20);
    expect(one.n).toBe(1);
    expect(one.r).toBeGreaterThanOrEqual(2.5);
    expect(one.r).toBeLessThan(3);
    const many = crownsFor(300);
    expect(many.n).toBeGreaterThan(2);
    expect(many.r).toBeGreaterThan(3.5);
    expect(many.r).toBeLessThanOrEqual(6.5);
    // the crowns together hold about the lot's own share of the canopy
    expect(many.n * Math.PI * many.r ** 2).toBeCloseTo(300 * 0.85, 0);
  });
  it('never asks for more than eight trees on one lot', () => {
    expect(crownsFor(5000).n).toBe(8);
  });
});

describe('guessTrees', () => {
  it('places nothing on a lot without canopy', () => {
    expect(guessTrees([lot({ canopy: 3 })], null)).toEqual([]);
  });

  it('keeps every trunk on its lot, off the buildings and off the tree-free buildable ground', () => {
    const house = square(4, 4, 16, 14);
    const keep = [square(2, 16, 18, 26)];
    const trees = guessTrees([lot({ buildings: [house], keep: [keep], canopy: 120 })], null);
    expect(trees.length).toBeGreaterThan(0);
    for (const t of trees) {
      expect(t.x).toBeGreaterThanOrEqual(0);
      expect(t.x).toBeLessThanOrEqual(20);
      expect(t.y).toBeGreaterThanOrEqual(0);
      expect(t.y).toBeLessThanOrEqual(30);
      // a metre clear of the house
      expect(t.x > 4 - 1.2 && t.x < 16 + 1.2 && t.y > 4 - 1.2 && t.y < 14 + 1.2).toBe(false);
      expect(t.x > 2 && t.x < 18 && t.y > 16 && t.y < 26).toBe(false);
      expect(t.crownR).toBeGreaterThanOrEqual(2.5);
      expect(t.height).toBeGreaterThanOrEqual(8);
      expect(t.height).toBeLessThanOrEqual(18);
    }
  });

  it('keeps crowns apart, next door included', () => {
    const lots = [lot({ id: 'a', canopy: 250 }), lot({ id: 'b', polys: [[square(20, 0, 40, 30)]], canopy: 250 })];
    const trees = guessTrees(lots, null);
    expect(trees.length).toBeGreaterThan(3);
    for (let i = 0; i < trees.length; i++)
      for (let j = i + 1; j < trees.length; j++) {
        const d = Math.hypot(trees[i].x - trees[j].x, trees[i].y - trees[j].y);
        // (each crown is its lot's radius give or take 15 %, the spacing was set on the plain radius)
        expect(d).toBeGreaterThanOrEqual(0.75 * (trees[i].crownR + trees[j].crownR) * 0.8);
      }
  });

  it('gives the same trees whatever order the lots come in', () => {
    const a = lot({ id: 'a', canopy: 90 }), b = lot({ id: 'b', polys: [[square(20, 0, 40, 30)]], canopy: 90 });
    expect(guessTrees([a, b], null)).toEqual(guessTrees([b, a], null));
  });

  it('puts the tree where the photo is dark and broken up, not on the lawn or the paving', () => {
    // a light even lawn, a pale drive along the west side, and a patch of bare branches in the north-east corner
    const photo: PhotoAt = (x, y) => {
      if (x < 5) return [0.8, 0.8, 0.8];
      if (x > 12 && y > 22) {
        const v = hash2(Math.floor(x * 2), Math.floor(y * 2)) > 0.5 ? 0.12 : 0.34;
        return [v, v * 0.95, v * 0.9];
      }
      return [0.45, 0.5, 0.35];
    };
    const trees = guessTrees([lot({ canopy: 30 })], photo, 40);
    expect(trees).toHaveLength(1);
    expect(trees[0].x).toBeGreaterThan(11);
    expect(trees[0].y).toBeGreaterThan(21);
  });
});

describe('crownScore', () => {
  const grid = (photo: PhotoAt) => photoGrid(photo, 20);
  it('scores bare branches over lawn, lawn over paving', () => {
    const branches = crownScore(grid((x, y) => (hash2(Math.floor(x * 2), Math.floor(y * 2)) > 0.5 ? [0.1, 0.1, 0.1] : [0.32, 0.3, 0.28])), 0, 0);
    const lawn = crownScore(grid(() => [0.45, 0.5, 0.35]), 0, 0);
    const paving = crownScore(grid(() => [0.8, 0.8, 0.8]), 0, 0);
    expect(branches).toBeGreaterThan(lawn);
    expect(lawn).toBeGreaterThan(paving);
  });
  it('scores a dark green evergreen over a plain shadow', () => {
    const evergreen = crownScore(grid(() => [0.1, 0.2, 0.1]), 0, 0);
    const shadow = crownScore(grid(() => [0.12, 0.12, 0.13]), 0, 0);
    expect(evergreen).toBeGreaterThan(shadow);
  });
  it('has no opinion off the photo', () => {
    expect(crownScore(grid(() => null), 0, 0)).toBe(0.3);
  });
  it('does not take a pale roof beside a dark gap for a crown', () => {
    const roofs = crownScore(grid((x) => (Math.abs(x) < 0.5 ? [0.1, 0.1, 0.1] : [0.85, 0.85, 0.85])), 0, 0);
    const branches = crownScore(grid((x, y) => (hash2(Math.floor(x * 2), Math.floor(y * 2)) > 0.5 ? [0.1, 0.1, 0.1] : [0.32, 0.3, 0.28])), 0, 0);
    expect(roofs).toBeLessThan(branches * 0.5);
  });
});
