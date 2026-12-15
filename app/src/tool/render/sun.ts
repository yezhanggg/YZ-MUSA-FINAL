// Where the sun stands for a place, a date and a local clock time, for the full-screen 3D view's sun slider.
// NOAA's "General Solar Position Calculations" (the fractional-year series, accurate to about 0.5 degrees between
// the polar circles, plenty for shadows on a lot):
//   g     = 2 pi / 365 x (day of year - 1 + (UTC hour - 12) / 24)
//   eqt   = 229.18 x (0.000075 + 0.001868 cos g - 0.032077 sin g - 0.014615 cos 2g - 0.040849 sin 2g)   minutes
//   decl  = 0.006918 - 0.399912 cos g + 0.070257 sin g - 0.006758 cos 2g + 0.000907 sin 2g
//           - 0.002697 cos 3g + 0.00148 sin 3g                                                        radians
//   true solar time (min) = UTC minutes + eqt + 4 x longitude;  hour angle H = tst / 4 - 180 degrees
//   elevation = asin(sin lat sin decl + cos lat cos decl cos H)
//   azimuth   = atan2(-sin H, tan decl cos lat - sin lat cos H), degrees clockwise from north
// The clock time is read in the place's time zone (America/New_York for Pennsylvania), daylight saving included.
// Pure.

export interface SunPos {
  /** Degrees clockwise from north. */
  azimuthDeg: number;
  /** Degrees above the horizon (negative: below). */
  elevationDeg: number;
}

const RAD = Math.PI / 180;

/** Day of the year, 1 for 1 January, from a UTC date. */
export function dayOfYear(d: Date): number {
  return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1;
}

/** The sun at an instant, seen from (lon, lat) in degrees. */
export function sunPosition(when: Date, lon: number, lat: number): SunPos {
  const hourUtc = when.getUTCHours() + when.getUTCMinutes() / 60 + when.getUTCSeconds() / 3600;
  const g = ((2 * Math.PI) / 365) * (dayOfYear(when) - 1 + (hourUtc - 12) / 24);
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const tst = hourUtc * 60 + eqt + 4 * lon;
  const H = (tst / 4 - 180) * RAD;
  const phi = lat * RAD;
  const sinEl = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(H);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const az = Math.atan2(-Math.sin(H), Math.tan(decl) * Math.cos(phi) - Math.sin(phi) * Math.cos(H));
  return { azimuthDeg: ((az / RAD) % 360 + 360) % 360, elevationDeg: el / RAD };
}

/** Minutes the zone is ahead of UTC at an instant (-240 for New York in summer). */
export function zoneOffsetMin(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'), n('second'));
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
}

/** The instant of a local wall-clock time: `date` "YYYY-MM-DD", `hour` 0 to 24 (fractions are minutes). */
export function localInstant(date: string, hour: number, timeZone = 'America/New_York'): Date {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, 0, 0) + hour * 3600000;
  // Two passes: the offset at the guess, then at the corrected instant (right across a daylight-saving change).
  let t = guess - zoneOffsetMin(new Date(guess), timeZone) * 60000;
  t = guess - zoneOffsetMin(new Date(t), timeZone) * 60000;
  return new Date(t);
}

/**
 * Unit vector from the ground toward the sun in three.js axes (+X east, +Y up, -Z north), as view.json's sun.dir.
 */
export function sunDir({ azimuthDeg, elevationDeg }: SunPos): [number, number, number] {
  const a = azimuthDeg * RAD, e = elevationDeg * RAD;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

/** The inverse of sunDir. */
export function sunOfDir([x, y, z]: readonly number[]): SunPos {
  const l = Math.hypot(x, y, z) || 1;
  return { azimuthDeg: ((Math.atan2(x, -z) / RAD) % 360 + 360) % 360, elevationDeg: Math.asin(Math.max(-1, Math.min(1, y / l))) / RAD };
}

/**
 * Sun strength for an elevation, relative to the full sun: the direct beam fades through the last few degrees above
 * the horizon (a long path through the air) and is gone below it.
 */
export function sunStrength(elevationDeg: number): number {
  if (elevationDeg <= 0) return 0;
  const t = Math.min(1, elevationDeg / 12);
  return t * t * (3 - 2 * t);
}
