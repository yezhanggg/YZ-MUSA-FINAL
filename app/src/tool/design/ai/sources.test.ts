// Offline furnish: picking and building a rules-lane template from whatever shape that module has.
import { describe, expect, it } from 'vitest';
import { blankDoc, type DesignDoc, type Footprint } from '../model';
import { templateFromModule, templateWords } from './sources';

const tagged = (fp: Footprint, tag: string): DesignDoc => ({ ...blankDoc(fp), name: tag });

describe('templateFromModule', () => {
  const doc = blankDoc({ w: 7.3, d: 6.1 });

  it('reads the brief', () => {
    expect(templateWords('1-bed for a grandparent, accessible')[0]).toBe('access');
    expect(templateWords('2 bedroom for a small family')[0]).toBe('2bed');
    expect(templateWords('Studio for a young couple')).toEqual(['studio']);
    expect(templateWords('home office + guest')).toContain('1bed');
  });

  it('a list with build(footprint, doc), returning a doc', () => {
    const mod = {
      TEMPLATES: [
        { id: 'studio', name: 'Studio', build: (fp: Footprint) => tagged(fp, 'studio') },
        { id: 'accessible-1bed', name: 'Accessible one-bed', build: (fp: Footprint) => tagged(fp, 'acc') },
      ],
    };
    const out = templateFromModule(mod, doc, 'for a grandparent in a wheelchair');
    expect(out?.name).toBe('Accessible one-bed');
    expect(out?.doc.name).toBe('acc');
    expect(out?.doc.footprint.w).toBe(7.3);
  });

  it('applyTemplate(id, doc) returning { doc }, and a template that throws falls through to the next', () => {
    const mod = {
      templates: () => [
        { id: 'one-bed', name: 'One bedroom' },
        { id: 'studio', name: 'Studio' },
      ],
      applyTemplate: (id: string, d: DesignDoc) => {
        if (id === 'one-bed') throw new Error('does not fit');
        return { doc: tagged(d.footprint, id) };
      },
    };
    const out = templateFromModule(mod, doc, 'something');
    expect(out?.doc.name).toBe('studio');
  });

  it("the rules lane's shape: TEMPLATES info list + applyTemplate(doc, id, opts) that returns null when it does not fit", () => {
    const seen: unknown[] = [];
    const mod = {
      TEMPLATES: [
        { id: 'studio', name: 'Studio', blurb: '' },
        { id: 'one-bed', name: '1 bedroom', blurb: '' },
        { id: 'accessible-one-bed', name: 'Accessible 1 bedroom', blurb: '', accessible: true },
      ],
      applyTemplate: (d: DesignDoc, id: string, opts: unknown) => {
        if (typeof d !== 'object') throw new Error('wrong order');
        seen.push(opts);
        return id === 'accessible-one-bed' ? null : tagged(d.footprint, id); // accessible does not fit
      },
    };
    const out = templateFromModule(mod, doc, 'accessible 1-bed for a grandparent', { catalog: ['x'] });
    expect(out?.doc.name).toBe('one-bed'); // next best that fits
    expect(seen[0]).toEqual({ catalog: ['x'] });
  });

  it('nothing usable: null', () => {
    expect(templateFromModule({}, doc, 'x')).toBeNull();
    expect(templateFromModule({ TEMPLATES: [{ id: 'a', build: () => ({ nope: true }) }] }, doc, 'x')).toBeNull();
  });
});
