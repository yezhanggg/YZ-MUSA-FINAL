import { describe, expect, it } from 'vitest';
import { degOf, fmtFtIn, fmtIn, fmtSqft, parseDeg, parseLen } from './units';

const ft = (f: number, i = 0) => f * 0.3048 + i * 0.0254;

describe('fmtFtIn', () => {
  it('shows feet and inches', () => {
    expect(fmtFtIn(ft(12, 6))).toBe(`12' 6"`);
    expect(fmtFtIn(ft(12))).toBe(`12'`);
    expect(fmtFtIn(ft(0, 9))).toBe(`9"`);
    expect(fmtFtIn(ft(11, 11.8))).toBe(`12'`);
  });
  it('half inches when asked', () => expect(fmtFtIn(ft(3, 4.5), { half: true })).toBe(`3' 4.5"`));
  it('thin things in inches', () => expect(fmtIn(0.15)).toBe(`6"`));
  it('area in sq ft', () => expect(fmtSqft(ft(20) * ft(24))).toBe('480 sq ft'));
});

describe('parseLen', () => {
  it.each([
    [`12' 6"`, ft(12, 6)],
    [`12'6`, ft(12, 6)],
    [`12'6"`, ft(12, 6)],
    ['12 ft 6 in', ft(12, 6)],
    ['12ft', ft(12)],
    ['12-6', ft(12, 6)],
    ['12 6', ft(12, 6)],
    [`12.5'`, ft(12.5)],
    ['12.5', ft(12.5)],
    ['150"', ft(0, 150)],
    ['150 in', ft(0, 150)],
    ['3.8m', 3.8],
    ['380 cm', 3.8],
    ['3800mm', 3.8],
    ['12′ 6″', ft(12, 6)],
  ])('%s', (s, m) => {
    const v = parseLen(s);
    expect(v).not.toBeNull();
    expect(Math.abs((v as number) - m)).toBeLessThan(1e-9);
  });
  it('bare numbers can mean inches', () => expect(parseLen('6', 'in')).toBeCloseTo(0.1524, 9));
  it('rejects junk', () => {
    expect(parseLen('')).toBeNull();
    expect(parseLen('abc')).toBeNull();
    expect(parseLen('12 x 6')).toBeNull();
  });
});

describe('angles', () => {
  it('degOf wraps', () => {
    expect(degOf(-Math.PI / 2)).toBe(270);
    expect(degOf(2 * Math.PI)).toBe(0);
  });
  it('parseDeg', () => {
    expect(parseDeg('90°')).toBeCloseTo(Math.PI / 2);
    expect(parseDeg('x')).toBeNull();
  });
});
