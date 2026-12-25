import { describe, expect, it } from 'vitest';
import { MODE_KEY, modeOf } from './mode';

describe('modeOf', () => {
  it('is simple unless the full shell was asked for', () => {
    expect(modeOf(null)).toBe('simple');
    expect(modeOf(undefined)).toBe('simple');
    expect(modeOf('')).toBe('simple');
    expect(modeOf('simple')).toBe('simple');
    expect(modeOf('FULL')).toBe('simple');
    expect(modeOf('full')).toBe('full');
  });
  it('keeps its setting apart from the saved designs', () => {
    // ui/saved.ts reads every key that starts with "bh-design:" as a saved design
    expect(MODE_KEY.startsWith('bh-design:')).toBe(false);
    expect(MODE_KEY.startsWith('bh-design-ui:')).toBe(true);
  });
});
