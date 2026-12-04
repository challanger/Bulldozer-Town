import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { combineInputs, joystickVector, keyboardVector, pointerVector } from '../src/logic/input';

const none = { up: false, down: false, left: false, right: false };

describe('keyboardVector', () => {
  it('is zero with no keys, or with opposing keys', () => {
    assert.deepEqual(keyboardVector(none), { x: 0, y: 0 });
    assert.deepEqual(keyboardVector({ ...none, left: true, right: true }), { x: 0, y: 0 });
  });

  it('maps single keys to unit vectors (y grows downward)', () => {
    assert.deepEqual(keyboardVector({ ...none, right: true }), { x: 1, y: 0 });
    assert.deepEqual(keyboardVector({ ...none, up: true }), { x: 0, y: -1 });
    assert.deepEqual(keyboardVector({ ...none, down: true }), { x: 0, y: 1 });
    assert.deepEqual(keyboardVector({ ...none, left: true }), { x: -1, y: 0 });
  });

  it('normalises diagonals so they are not faster', () => {
    const v = keyboardVector({ ...none, up: true, right: true });
    assert.ok(Math.abs(Math.hypot(v.x, v.y) - 1) < 1e-9);
  });
});

describe('pointerVector (mouse steering)', () => {
  const from = { x: 100, y: 100 };

  it('does nothing inside the dead zone', () => {
    assert.deepEqual(pointerVector(from, { x: 105, y: 100 }), { x: 0, y: 0 });
  });

  it('points toward the cursor with strength growing with distance', () => {
    const near = pointerVector(from, { x: 130, y: 100 });
    const far = pointerVector(from, { x: 300, y: 100 });
    assert.ok(near.x > 0 && near.x < 1);
    assert.equal(near.y, 0);
    assert.equal(far.x, 1);
  });

  it('works in any direction', () => {
    const v = pointerVector(from, { x: 100, y: 0 });
    assert.ok(Math.abs(v.x) < 1e-9);
    assert.equal(v.y, -1);
  });
});

describe('joystickVector (touch)', () => {
  const origin = { x: 50, y: 50 };

  it('ignores tiny movements (dead zone)', () => {
    assert.deepEqual(joystickVector(origin, { x: 52, y: 50 }, 60), { x: 0, y: 0 });
  });

  it('scales with how far the thumb is dragged and clamps at the radius', () => {
    const half = joystickVector(origin, { x: 80, y: 50 }, 60);
    assert.ok(Math.abs(half.x - 0.5) < 1e-9);
    const full = joystickVector(origin, { x: 500, y: 50 }, 60);
    assert.equal(full.x, 1);
    assert.equal(full.y, 0);
  });
});

describe('combineInputs', () => {
  const a = { x: 1, y: 0 };
  const b = { x: 0, y: 1 };
  const c = { x: -1, y: 0 };
  it('prefers joystick, then keyboard, then pointer', () => {
    assert.deepEqual(combineInputs(a, b, c), a);
    assert.deepEqual(combineInputs(null, b, c), b);
    assert.deepEqual(combineInputs({ x: 0, y: 0 }, b, c), b);
    assert.deepEqual(combineInputs(null, { x: 0, y: 0 }, c), c);
    assert.deepEqual(combineInputs(null, { x: 0, y: 0 }, null), { x: 0, y: 0 });
  });
});
