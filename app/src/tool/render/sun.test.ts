import { describe, expect, it } from 'vitest';
import { dayOfYear, localInstant, sunDir, sunOfDir, sunPosition, sunStrength, zoneOffsetMin } from './sun';

const PGH = { lon: -79.9959, lat: 40.4406 };

/** Highest elevation of a local day, sampled each minute, with its local hour. */
function noon(date: string) {
  let best = { el: -90, h: 0, az: 0 };
  for (let m = 9 * 60; m <= 16 * 60; m++) {
    const s = sunPosition(localInstant(date, m / 60), PGH.lon, PGH.lat);
    if (s.elevationDeg > best.el) best = { el: s.elevationDeg, h: m / 60, az: s.azimuthDeg };
  }
  return best;
}

describe('sun position', () => {
  it('day of year', () => {
    expect(dayOfYear(new Date(Date.UTC(2026, 0, 1)))).toBe(1);
    expect(dayOfYear(new Date(Date.UTC(2026, 11, 31)))).toBe(365);
    expect(dayOfYear(new Date(Date.UTC(2028, 11, 31)))).toBe(366);
  });

  it('New York clock: EDT in summer, EST in winter', () => {
    expect(zoneOffsetMin(new Date(Date.UTC(2026, 6, 1, 16)), 'America/New_York')).toBe(-240);
    expect(zoneOffsetMin(new Date(Date.UTC(2026, 0, 15, 16)), 'America/New_York')).toBe(-300);
    expect(localInstant('2026-07-01', 12).toISOString()).toBe('2026-07-01T16:00:00.000Z');
    expect(localInstant('2026-01-15', 9.5).toISOString()).toBe('2026-01-15T14:30:00.000Z');
  });

  it('noon heights in Pittsburgh match 90 - latitude + declination', () => {
    const summer = noon('2026-06-21');
    expect(summer.el).toBeGreaterThan(72.5);
    expect(summer.el).toBeLessThan(73.6);
    // Solar noon about 1:20 pm daylight time (80 W is 20 minutes behind the zone's 75 W).
    expect(summer.h).toBeGreaterThan(13.1);
    expect(summer.h).toBeLessThan(13.6);
    expect(Math.abs(summer.az - 180)).toBeLessThan(3);
    const winter = noon('2026-12-21');
    expect(winter.el).toBeGreaterThan(25.6);
    expect(winter.el).toBeLessThan(26.6);
    const spring = noon('2026-03-20');
    expect(spring.el).toBeGreaterThan(49);
    expect(spring.el).toBeLessThan(50.2);
  });

  it('morning sun is in the east, evening in the west, night below the horizon', () => {
    const am = sunPosition(localInstant('2026-06-21', 8), PGH.lon, PGH.lat);
    expect(am.azimuthDeg).toBeGreaterThan(60);
    expect(am.azimuthDeg).toBeLessThan(110);
    expect(am.elevationDeg).toBeGreaterThan(15);
    const pm = sunPosition(localInstant('2026-06-21', 18), PGH.lon, PGH.lat);
    expect(pm.azimuthDeg).toBeGreaterThan(250);
    expect(pm.azimuthDeg).toBeLessThan(300);
    expect(sunPosition(localInstant('2026-06-21', 1), PGH.lon, PGH.lat).elevationDeg).toBeLessThan(0);
  });

  it('direction vector matches view.json (south-west, 35 degrees up) and inverts', () => {
    const d = sunDir({ azimuthDeg: 225, elevationDeg: 35 });
    expect(d[0]).toBeCloseTo(-0.579, 3);
    expect(d[1]).toBeCloseTo(0.574, 3);
    expect(d[2]).toBeCloseTo(0.579, 3);
    const back = sunOfDir([-0.579, 0.574, 0.579]);
    expect(back.azimuthDeg).toBeCloseTo(225, 1);
    expect(back.elevationDeg).toBeCloseTo(35, 0);
  });

  it('strength fades at the horizon', () => {
    expect(sunStrength(-3)).toBe(0);
    expect(sunStrength(3)).toBeGreaterThan(0);
    expect(sunStrength(3)).toBeLessThan(0.3);
    expect(sunStrength(35)).toBe(1);
  });
});
