import Phaser from 'phaser';
import { BootScene } from './game/BootScene';
import { GameScene } from './game/GameScene';
import { UIScene } from './game/UIScene';

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#1b2b1b',
  // Crisp, nearest-neighbour pixels.
  pixelArt: true,
  roundPixels: true,
  scale: {
    // The canvas always fills the window; the game scene picks a camera zoom to match.
    mode: Phaser.Scale.RESIZE,
    width: '100%',
    height: '100%',
  },
  input: {
    // mouse + two touches (joystick and horn button at the same time)
    activePointers: 3,
  },
  scene: [BootScene, GameScene, UIScene],
});
