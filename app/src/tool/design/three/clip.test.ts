import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { clipGeometry, clipObjectBelow } from './clip';

const below = (y: number) => new THREE.Plane(new THREE.Vector3(0, -1, 0), y);

describe('clipGeometry', () => {
  it('cuts a box at a height and keeps the attributes', () => {
    const box = new THREE.BoxGeometry(1, 2, 1).translate(0, 1, 0); // y 0..2
    const g = clipGeometry(box, below(1.2))!;
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeCloseTo(1.2, 6);
    expect(g.boundingBox!.min.y).toBeCloseTo(0, 6);
    expect(g.getAttribute('uv')).toBeTruthy();
    expect(g.getAttribute('normal').count).toBe(g.getAttribute('position').count);
  });
  it('returns null when everything is above the cut and a copy when nothing is', () => {
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 3, 0);
    expect(clipGeometry(box, below(1))).toBeNull();
    const g = clipGeometry(box, below(10))!;
    expect(g.getAttribute('position').count).toBe(box.getAttribute('position').count);
  });
  it('interpolates normals and uvs on the cut edge', () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 2, 0], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
    const g = clipGeometry(geo, below(1))!;
    const pos = g.getAttribute('position'), uv = g.getAttribute('uv');
    let hit = false;
    for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getY(i) - 1) < 1e-6 && Math.abs(pos.getX(i)) < 1e-6) hit = Math.abs(uv.getY(i) - 0.5) < 1e-6;
    expect(hit).toBe(true);
  });
});

describe('clipObjectBelow', () => {
  it('cuts children in their own frames (a rotated leaf)', () => {
    const root = new THREE.Group();
    const leaf = new THREE.Group();
    leaf.rotation.y = 0.7;
    leaf.position.set(0.4, 0, 0);
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2, 0.04).translate(0.45, 1, 0));
    leaf.add(m);
    root.add(leaf);
    const made = clipObjectBelow(root, 1.2);
    expect(made).toHaveLength(1);
    m.geometry.computeBoundingBox();
    expect(m.geometry.boundingBox!.max.y).toBeCloseTo(1.2, 6);
  });
  it('hides a mesh that is all above the cut', () => {
    const root = new THREE.Group();
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1).translate(0, 2, 0));
    root.add(m);
    clipObjectBelow(root, 1);
    expect(m.visible).toBe(false);
  });
});
