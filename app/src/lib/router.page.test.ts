import { describe, expect, it } from 'vitest';
import { pageOf, researchOf, slideOf } from './router';

describe('pageOf', () => {
  it('shows Home with no hash or #/', () => {
    for (const h of ['', '#', '#/']) expect(pageOf(h)).toBe('home');
  });
  it('shows the slides', () => {
    expect(pageOf('#/slides')).toBe('slides');
    expect(pageOf('#/slides/3')).toBe('slides');
    expect(slideOf('#/slides/3')).toBe(2);
    expect(slideOf('#/slides')).toBe(0);
  });
  it('keeps every tool link on the tool', () => {
    for (const h of ['#/tool', '#/?view=test', '#/?view=test&lot=1&tract=2', '#/?research=6950', '#/research/6950', '#/?bed=1&size=600&st=1']) expect(pageOf(h)).toBe('tool');
    expect(researchOf('#/?research=6950')).toBe('6950');
  });
});
