import type { Vec2 } from './types';

export interface KeyState {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

const ZERO: Vec2 = { x: 0, y: 0 };

/** Arrow/WASD keys to a direction vector (diagonals are normalised). */
export function keyboardVector(k: KeyState): Vec2 {
  const x = (k.right ? 1 : 0) - (k.left ? 1 : 0);
  const y = (k.down ? 1 : 0) - (k.up ? 1 : 0);
  if (x === 0 && y === 0) return { ...ZERO };
  const len = Math.hypot(x, y);
  return { x: x / len, y: y / len };
}

/**
 * Mouse steering: drive toward the pointer. Within `deadzone` px the bulldozer
 * stays put; the stick reaches full strength at `fullAt` px.
 */
export function pointerVector(from: Vec2, to: Vec2, deadzone = 14, fullAt = 80): Vec2 {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= deadzone) return { ...ZERO };
  const strength = Math.min(1, (dist - deadzone) / (fullAt - deadzone));
  return { x: (dx / dist) * strength, y: (dy / dist) * strength };
}

/** On-screen joystick: thumb offset from where the touch started, clamped to `radius`. */
export function joystickVector(origin: Vec2, current: Vec2, radius: number, deadzone = 0.15): Vec2 {
  const dx = current.x - origin.x;
  const dy = current.y - origin.y;
  const dist = Math.hypot(dx, dy);
  if (dist === 0) return { ...ZERO };
  const strength = Math.min(1, dist / radius);
  if (strength < deadzone) return { ...ZERO };
  return { x: (dx / dist) * strength, y: (dy / dist) * strength };
}

/** Joystick wins over keyboard, which wins over the mouse pointer. */
export function combineInputs(joystick: Vec2 | null, keyboard: Vec2, pointer: Vec2 | null): Vec2 {
  const nonZero = (v: Vec2 | null): v is Vec2 => v !== null && (v.x !== 0 || v.y !== 0);
  if (nonZero(joystick)) return joystick;
  if (nonZero(keyboard)) return keyboard;
  if (nonZero(pointer)) return pointer;
  return { ...ZERO };
}
