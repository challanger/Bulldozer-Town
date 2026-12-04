import Phaser from 'phaser';
import { joystickVector } from '../logic/input';
import type { GameScene } from './GameScene';
import { controls } from './controls';

const JOY_RADIUS = 56;

/**
 * Overlay scene (always unzoomed): HUD text, intro screen, mute/horn buttons,
 * and the on-screen joystick for touch devices.
 */
/** Each map square is 50 m across, so the arrow's distance reads in kilometres. */
const KM_PER_TILE = 0.05;

export class UIScene extends Phaser.Scene {
  private hudText!: Phaser.GameObjects.Text;
  private toastText!: Phaser.GameObjects.Text;
  private starText!: Phaser.GameObjects.Text;
  private toastBusy = false;
  private muteBtn!: Phaser.GameObjects.Container;
  private muteLabel!: Phaser.GameObjects.Text;
  private hornBtn?: Phaser.GameObjects.Container;
  private joyBase!: Phaser.GameObjects.Arc;
  private joyThumb!: Phaser.GameObjects.Arc;
  private intro!: Phaser.GameObjects.Container;
  private endPanel!: Phaser.GameObjects.Container;
  private endTitle!: Phaser.GameObjects.Text;
  private endBody!: Phaser.GameObjects.Text;
  private endBg!: Phaser.GameObjects.Rectangle;
  private endShown = false;
  private arrow!: Phaser.GameObjects.Container;
  private arrowLabel!: Phaser.GameObjects.Text;
  private joyId: number | null = null;
  private joyOrigin = { x: 0, y: 0 };
  private started = false;
  private lastHud = '';

  constructor() {
    super('UI');
  }

  private get gameScene(): GameScene {
    return this.scene.get('Game') as GameScene;
  }

  create(): void {
    const isTouch = this.sys.game.device.input.touch;
    this.input.addPointer(2);

    this.hudText = this.add
      .text(10, 8, '', {
        fontFamily: 'monospace',
        fontSize: '14px',
        color: '#ffffff',
        backgroundColor: '#000000aa',
        padding: { x: 6, y: 4 },
        lineSpacing: 2,
      })
      .setDepth(10);

    // The wanted level, top middle; only on screen while you have at least one star.
    this.starText = this.add
      .text(0, 0, '', { fontFamily: 'monospace', fontSize: '30px', color: '#ffd23a', stroke: '#5a3a00', strokeThickness: 5 })
      .setOrigin(0.5, 0)
      .setVisible(false);

    this.toastText = this.add
      .text(0, 0, '', {
        fontFamily: 'monospace',
        fontSize: '18px',
        fontStyle: 'bold',
        color: '#ffffff',
        backgroundColor: '#10200fdd',
        padding: { x: 12, y: 8 },
        align: 'center',
        wordWrap: { width: Math.min(520, this.scale.width - 40) },
      })
      .setOrigin(0.5, 0)
      .setDepth(25)
      .setAlpha(0);

    this.muteBtn = this.makeButton('SND', 0, 0, 22, () => {
      controls.muteQueued = true;
    });
    this.muteLabel = this.muteBtn.getAt(1) as Phaser.GameObjects.Text;
    if (isTouch) {
      this.hornBtn = this.makeButton('HORN', 0, 0, 36, () => {
        controls.hornQueued = true;
      });
    }

    this.joyBase = this.add.circle(0, 0, JOY_RADIUS, 0xffffff, 0.12).setStrokeStyle(2, 0xffffff, 0.4).setVisible(false).setDepth(20);
    this.joyThumb = this.add.circle(0, 0, 24, 0xffffff, 0.35).setStrokeStyle(2, 0xffffff, 0.7).setVisible(false).setDepth(21);

    // Arrow to the next town's bridge (shown from the moment a town opens until you enter it).
    const arrowShape = this.add.graphics();
    arrowShape.fillStyle(0xffd23a, 1).lineStyle(3, 0x3a2a00, 1);
    arrowShape.beginPath().moveTo(26, 0).lineTo(-10, -20).lineTo(-10, -8).lineTo(-26, -8).lineTo(-26, 8).lineTo(-10, 8).lineTo(-10, 20).closePath();
    arrowShape.fillPath().strokePath();
    this.arrow = this.add.container(0, 0, [arrowShape]).setDepth(18).setVisible(false);
    this.arrowLabel = this.add
      .text(0, 0, '', {
        fontFamily: 'monospace',
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#ffe27a',
        backgroundColor: '#10200fcc',
        padding: { x: 6, y: 3 },
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(18)
      .setVisible(false);

    this.buildIntro(isTouch);
    this.buildEndPanel();
    this.layout();
    this.scale.on('resize', () => this.layout());

    // Touch joystick: touch and drag anywhere on the screen (except on the buttons).
    this.input.on('pointerdown', (p: Phaser.Input.Pointer, over: unknown[]) => {
      if (!this.started) return;
      if (!p.wasTouch || this.joyId !== null || over.length > 0) return;
      this.joyId = p.id;
      this.joyOrigin = { x: p.x, y: p.y };
      this.joyBase.setPosition(p.x, p.y).setVisible(true);
      this.joyThumb.setPosition(p.x, p.y).setVisible(true);
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (p.id !== this.joyId) return;
      const v = joystickVector(this.joyOrigin, { x: p.x, y: p.y }, JOY_RADIUS);
      controls.joystick = v.x === 0 && v.y === 0 ? null : v;
      const dx = p.x - this.joyOrigin.x;
      const dy = p.y - this.joyOrigin.y;
      const d = Math.hypot(dx, dy) || 1;
      const k = Math.min(d, JOY_RADIUS) / d;
      this.joyThumb.setPosition(this.joyOrigin.x + dx * k, this.joyOrigin.y + dy * k);
    });
    const release = (p: Phaser.Input.Pointer) => {
      if (p.id !== this.joyId) return;
      this.joyId = null;
      controls.joystick = null;
      this.joyBase.setVisible(false);
      this.joyThumb.setVisible(false);
    };
    this.input.on('pointerup', release);
    this.input.on('pointerupoutside', release);

    // First tap / click / key dismisses the intro, starts the game and unlocks audio.
    const start = () => {
      if (this.started) return;
      this.started = true;
      this.registry.set('started', true);
      this.gameScene.unlockAudio();
      this.tweens.add({ targets: this.intro, alpha: 0, duration: 300, onComplete: () => this.intro.setVisible(false) });
    };
    this.input.once('pointerdown', start);
    this.input.keyboard?.once('keydown', start);
  }

  private makeButton(label: string, x: number, y: number, radius: number, onPress: () => void): Phaser.GameObjects.Container {
    const bg = this.add.circle(0, 0, radius, 0x000000, 0.45).setStrokeStyle(2, 0xffffff, 0.7);
    const text = this.add
      .text(0, 0, label, { fontFamily: 'monospace', fontSize: radius > 30 ? '16px' : '11px', color: '#ffffff', fontStyle: 'bold' })
      .setOrigin(0.5);
    const c = this.add.container(x, y, [bg, text]).setDepth(15);
    bg.setInteractive({ useHandCursor: true });
    bg.on('pointerdown', () => {
      controls.uiPressed = true;
      bg.setFillStyle(0xffffff, 0.35);
      onPress();
    });
    const up = () => {
      controls.uiPressed = false;
      bg.setFillStyle(0x000000, 0.45);
    };
    bg.on('pointerup', up);
    bg.on('pointerout', up);
    return c;
  }

  private buildIntro(isTouch: boolean): void {
    const lines = [
      'Welcome to our town!',
      '',
      'Please help us rebuild by clearing out our broken buildings.',
      'But be careful not to hit anything else.',
    ];
    lines.push('', 'Tap, click or press any key to start');

    const text = this.add
      .text(0, 0, lines.join('\n'), {
        fontFamily: 'monospace',
        fontSize: '15px',
        color: '#ffffff',
        align: 'center',
        lineSpacing: 4,
        wordWrap: { width: Math.min(560, this.scale.width - 40) },
      })
      .setOrigin(0.5);
    const panel = this.add
      .rectangle(0, 0, text.width + 40, text.height + 40, 0x10200f, 0.88)
      .setStrokeStyle(3, 0xf2b705);
    this.intro = this.add.container(this.scale.width / 2, this.scale.height / 2, [panel, text]).setDepth(30);
  }

  /** Game over / success screen with a Restart button (hidden until the game ends). */
  private buildEndPanel(): void {
    this.endBg = this.add.rectangle(0, 0, 440, 280, 0x10200f, 0.94).setStrokeStyle(4, 0xf2b705);
    this.endTitle = this.add
      .text(0, -100, '', { fontFamily: 'monospace', fontSize: '30px', fontStyle: 'bold', color: '#ffffff', align: 'center' })
      .setOrigin(0.5);
    this.endBody = this.add
      .text(0, -22, '', { fontFamily: 'monospace', fontSize: '16px', color: '#ffffff', align: 'center', lineSpacing: 6 })
      .setOrigin(0.5);
    const btnBg = this.add.rectangle(0, 88, 200, 46, 0xf2b705).setStrokeStyle(3, 0xffffff, 0.9);
    const btnText = this.add
      .text(0, 88, 'RESTART', { fontFamily: 'monospace', fontSize: '20px', fontStyle: 'bold', color: '#1b2b1b' })
      .setOrigin(0.5);
    btnBg.setInteractive({ useHandCursor: true });
    btnBg.on('pointerdown', () => {
      controls.uiPressed = true;
      btnBg.setFillStyle(0xffe27a);
    });
    btnBg.on('pointerup', () => {
      controls.uiPressed = false;
      this.restartGame();
    });
    btnBg.on('pointerout', () => {
      controls.uiPressed = false;
      btnBg.setFillStyle(0xf2b705);
    });
    this.endPanel = this.add.container(0, 0, [this.endBg, this.endTitle, this.endBody, btnBg, btnText]).setDepth(40).setVisible(false);
    // Keyboard shortcut once the screen is up.
    this.input.keyboard?.on('keydown-ENTER', () => this.endShown && this.restartGame());
    this.input.keyboard?.on('keydown-R', () => this.endShown && this.restartGame());
  }

  private restartGame(): void {
    if (!this.endShown) return;
    this.endShown = false;
    this.endPanel.setVisible(false);
    this.lastHud = '';
    this.gameScene.restart();
  }

  private showEnd(): void {
    const o = this.gameScene.outcome!;
    const mins = Math.floor(o.time / 60);
    const secs = Math.floor(o.time % 60).toString().padStart(2, '0');
    if (o.kind === 'won') {
      this.endTitle.setText('SUCCESS!').setColor('#7be06b');
      this.endBody.setText(
        [
          'Every broken building is demolished.',
          '',
          `Broken buildings flattened: ${o.broken}/${o.brokenTotal}`,
          `Healthy buildings damaged: ${o.damaged}`,
          `Time: ${mins}:${secs}`,
        ].join('\n'),
      );
    } else {
      this.endTitle.setText('BUSTED!').setColor('#ff5a4a');
      this.endBody.setText(
        [
          'The police caught you!',
          'Flattening healthy buildings earns stars.',
          '',
          `Broken buildings flattened: ${o.broken}/${o.brokenTotal}`,
          `Time: ${mins}:${secs}`,
        ].join('\n'),
      );
    }
    this.endShown = true;
    this.endPanel.setAlpha(0).setVisible(true);
    this.tweens.add({ targets: this.endPanel, alpha: 1, duration: 400 });
    // Release any held joystick.
    controls.joystick = null;
  }

  private layout(): void {
    const { width, height } = this.scale;
    this.muteBtn.setPosition(width - 34, 34);
    this.hornBtn?.setPosition(width - 60, height - 70);
    this.intro.setPosition(width / 2, height / 2);
    this.endPanel.setPosition(width / 2, height / 2);
    // Keep the info panel on the left half so it never covers the stars at the top middle.
    const room = Math.max(96, width / 2 - 44 - 10);
    this.hudText.setFontSize(width < 520 ? '12px' : '14px').setWordWrapWidth(room);
    this.starText.setPosition(width / 2, 8);
    this.toastText.setPosition(width / 2, 70).setWordWrapWidth(Math.min(520, width - 40));
  }

  update(): void {
    const g = this.gameScene;
    if (!g || !g.hud) return;
    const text = g.hud.towns.join('\n');
    const stars = g.hud.stars;
    this.starText.setVisible(stars > 0).setText('\u2605'.repeat(stars) + '\u2606'.repeat(3 - stars));
    if (text !== this.lastHud) {
      this.lastHud = text;
      this.hudText.setText(text);
    }
    this.muteLabel.setText(g.muted ? 'MUTE' : 'SND');
    if (g.outcome && !this.endShown) this.showEnd();
    this.updateArrow(g);

    // Show queued messages one at a time.
    if (!this.toastBusy && g.toasts.length > 0) {
      this.toastBusy = true;
      this.toastText.setText(g.toasts.shift()!).setAlpha(1);
      this.tweens.add({
        targets: this.toastText,
        alpha: 0,
        delay: 2000,
        duration: 400,
        onComplete: () => {
          this.toastBusy = false;
        },
      });
    }
  }

  /** Points at the bridge to the newly opened town: over the target if visible, else at the screen edge. */
  private updateArrow(g: GameScene): void {
    const guide = g.guide;
    if (!guide || g.outcome || !this.started) {
      this.arrow.setVisible(false);
      this.arrowLabel.setVisible(false);
      return;
    }
    const { width: W, height: H } = this.scale;
    const wv = g.cameras.main.worldView;
    const sx = ((guide.x - wv.x) / wv.width) * W;
    const sy = ((guide.y - wv.y) / wv.height) * H;
    const margin = 56;
    const bob = Math.sin(this.time.now / 180) * 5;
    const onScreen = sx > margin && sx < W - margin && sy > margin + 20 && sy < H - margin;
    let ax: number;
    let ay: number;
    let rot: number;
    let lx: number;
    let ly: number;
    if (onScreen) {
      rot = Math.PI / 2; // pointing down at the bridge
      ax = sx;
      ay = sy - 46 + bob;
      lx = sx;
      ly = ay - 32;
    } else {
      const dx = sx - W / 2;
      const dy = sy - H / 2;
      const t = Math.min((W / 2 - margin) / (Math.abs(dx) || 1), (H / 2 - margin) / (Math.abs(dy) || 1));
      rot = Math.atan2(dy, dx);
      ax = W / 2 + dx * t + Math.cos(rot) * bob;
      ay = H / 2 + dy * t + Math.sin(rot) * bob;
      lx = ax - Math.cos(rot) * 44;
      ly = ay - Math.sin(rot) * 44;
    }
    const me = g.dozerPosition;
    const km = (Math.hypot(guide.x - me.x, guide.y - me.y) / 32) * KM_PER_TILE;
    this.arrow.setPosition(ax, ay).setRotation(rot).setVisible(true);
    this.arrowLabel
      .setText(`${guide.name}\n${km < 10 ? km.toFixed(1) : Math.round(km)} km`)
      .setPosition(Math.min(W - 50, Math.max(50, lx)), Math.min(H - 24, Math.max(44, ly)))
      .setVisible(true);
  }
}
