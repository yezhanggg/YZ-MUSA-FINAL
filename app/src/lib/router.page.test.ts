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
    for (const h of ['#/tool', '#/?view=test', '#/?view=test&lot=1&tract=2', '#/?bed=1&size=600&st=1', '#/?research=5500']) expect(pageOf(h)).toBe('tool');
  });
  it('opens Method at #/method and from older Research links', () => {
    for (const h of ['#/method', '#/?research=6950', '#/research/6950']) expect(pageOf(h)).toBe('method');
    expect(researchOf('#/?research=6950')).toBe('6950');
  });
  it('opens the Design Studio at #/design, with or without a shared design', () => {
    for (const h of ['#/design', '#/design?doc=z.abc', '#design']) expect(pageOf(h)).toBe('design');
    expect(pageOf('#/?view=test&design=1')).toBe('tool');
  });
});
