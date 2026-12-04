import type { Vec2 } from '../logic/types';

/**
 * State shared between the UI scene (touch joystick, buttons) and the game
 * scene. The UI scene writes it, the game scene reads it every frame.
 */
export const controls = {
  /** Current joystick direction (magnitude 0..1), or null when not touched. */
  joystick: null as Vec2 | null,
  /** The horn button / key was pressed since the game scene last looked. */
  hornQueued: false,
  /** The mute button was pressed since the game scene last looked. */
  muteQueued: false,
  /** A UI button is under the pointer: the mouse should not steer. */
  uiPressed: false,
};
