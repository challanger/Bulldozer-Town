import Phaser from 'phaser';

/** Set by the single-file preview page (assets inlined as data URIs, since it cannot fetch files). */
interface EmbeddedAssets {
  images: Record<'tileset' | 'bulldozer' | 'people' | 'cars' | 'police' | 'exclaim', string>;
  town: object;
}
const embedded = (window as unknown as { __EMBEDDED_ASSETS__?: EmbeddedAssets }).__EMBEDDED_ASSETS__;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode embedded image'));
    img.src = src;
  });
}

/** Loads the Tiled map and pixel-art sheets, then starts the game and UI scenes. */
export class BootScene extends Phaser.Scene {
  constructor() {
    super('Boot');
  }

  preload(): void {
    const { width, height } = this.scale;
    const label = this.add
      .text(width / 2, height / 2, 'Loading...', { fontFamily: 'monospace', fontSize: '16px', color: '#ffffff' })
      .setOrigin(0.5);
    this.load.on('progress', (v: number) => label.setText(`Loading ${Math.round(v * 100)}%`));

    if (embedded) return;
    // The map is a plain Tiled JSON file: open public/assets/town.json in Tiled to edit it.
    this.load.image('tileset', 'assets/tileset.png');
    this.load.tilemapTiledJSON('town', 'assets/town.json');

    this.load.spritesheet('bulldozer', 'assets/bulldozer.png', { frameWidth: 32, frameHeight: 24 });
    this.load.spritesheet('people', 'assets/people.png', { frameWidth: 12, frameHeight: 12 });
    this.load.spritesheet('cars', 'assets/cars.png', { frameWidth: 28, frameHeight: 16 });
    this.load.spritesheet('police', 'assets/police.png', { frameWidth: 28, frameHeight: 16 });
    this.load.image('exclaim', 'assets/exclaim.png');
  }

  create(): void {
    if (embedded) {
      void this.createEmbedded(embedded).then(() => this.finish());
    } else {
      this.finish();
    }
  }

  private async createEmbedded(e: EmbeddedAssets): Promise<void> {
    const [tileset, bulldozer, people, cars, police, exclaim] = await Promise.all(
      (['tileset', 'bulldozer', 'people', 'cars', 'police', 'exclaim'] as const).map((k) => loadImage(e.images[k])),
    );
    this.cache.tilemap.add('town', { format: Phaser.Tilemaps.Formats.TILED_JSON, data: e.town });
    this.textures.addImage('tileset', tileset);
    this.textures.addImage('exclaim', exclaim);
    this.textures.addSpriteSheet('bulldozer', bulldozer, { frameWidth: 32, frameHeight: 24 });
    this.textures.addSpriteSheet('people', people, { frameWidth: 12, frameHeight: 12 });
    this.textures.addSpriteSheet('cars', cars, { frameWidth: 28, frameHeight: 16 });
    this.textures.addSpriteSheet('police', police, { frameWidth: 28, frameHeight: 16 });
  }

  private finish(): void {
    // 3x3 white square used for debris and dust particles.
    const g = this.make.graphics({ x: 0, y: 0 }, false);
    g.fillStyle(0xffffff, 1);
    g.fillRect(0, 0, 3, 3);
    g.generateTexture('px', 3, 3);
    g.destroy();

    this.anims.create({
      key: 'dozer-run',
      frames: this.anims.generateFrameNumbers('bulldozer', { start: 0, end: 1 }),
      frameRate: 14,
      repeat: -1,
    });

    this.scene.start('Game');
    this.scene.launch('UI');
  }
}
