import { describe, expect, it } from 'vitest';
import { HAZE, hazeColour, hazeToward, lowSun, SKY_FRAG, shadeShare } from './skyLook';

const lum = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const up = (deg: number) => Math.sin((deg * Math.PI) / 180);

describe('lowSun', () => {
  it('is 1 at the horizon and 0 from about 25 degrees up', () => {
    expect(lowSun(up(0.5))).toBe(1);
    expect(lowSun(up(35))).toBe(0);
    expect(lowSun(up(10))).toBeGreaterThan(0.5);
    expect(lowSun(up(10))).toBeLessThan(1);
  });
});

describe('hazeColour', () => {
  it('is the sky map\'s own haze under the default sun', () => {
    const c = hazeColour(1, up(35));
    c.forEach((v, i) => expect(v).toBeCloseTo(HAZE[i], 6));
  });
  it('dims as the sun\'s strength falls, and never goes dark', () => {
    const day = lum(hazeColour(1, up(35))), low = lum(hazeColour(0.5, up(6))), down = lum(hazeColour(0, up(0.5)));
    expect(low).toBeLessThan(day);
    expect(down).toBeLessThan(low);
    expect(down).toBeGreaterThan(0.25);
  });
  it('is warm while a low sun is still up, and blue-grey once it is down', () => {
    const golden = hazeColour(0.5, up(6)), down = hazeColour(0, up(0.5));
    expect(golden[0] / golden[2]).toBeGreaterThan(HAZE[0] / HAZE[2]);
    expect(down[2] / down[0]).toBeGreaterThan(HAZE[2] / HAZE[0]);
  });
});

describe('hazeToward', () => {
  it('is the plain haze by day, whichever way the camera looks', () => {
    expect(hazeToward(1, up(35), 1)).toEqual(hazeColour(1, up(35)));
    expect(hazeToward(1, up(35), 0)).toEqual(hazeColour(1, up(35)));
  });
  it('is warmer facing a low sun than facing away from it', () => {
    const to = hazeToward(0.5, up(6), 1), away = hazeToward(0.5, up(6), 0);
    expect(to[0] / to[2]).toBeGreaterThan(away[0] / away[2]);
    expect(away).toEqual(hazeColour(0.5, up(6)));
  });
  it('takes any number for the side without breaking', () => {
    for (const t of [-0.2, 1.3]) hazeToward(0.5, up(6), t).forEach((v) => expect(Number.isFinite(v) && v >= 0).toBe(true));
  });
});

describe('the dome\'s shader', () => {
  it('holds the side toward the sun to 0..1 before raising it to a power', () => {
    // (a hair under 0 has no power: it left black specks down the screen opposite the sun)
    expect(SKY_FRAG).toContain('float toward = clamp(');
    expect(SKY_FRAG).toContain('gl_FragColor = vec4(max(c, 0.0), 1.0);');
  });
});

describe('shadeShare', () => {
  it('is full by day and none once the sun is down', () => {
    expect(shadeShare(1)).toBe(1);
    expect(shadeShare(0.35)).toBe(1);
    expect(shadeShare(0)).toBe(0);
  });
  it('thins out steadily through the sun\'s last degrees', () => {
    let last = 0;
    for (const l of [0.05, 0.1, 0.2, 0.3]) {
      const v = shadeShare(l);
      expect(v).toBeGreaterThan(last);
      expect(v).toBeLessThan(1);
      last = v;
    }
  });
  it('takes any number without leaving 0..1', () => {
    for (const l of [-1, 4]) expect(shadeShare(l)).toBeGreaterThanOrEqual(0), expect(shadeShare(l)).toBeLessThanOrEqual(1);
  });
});
