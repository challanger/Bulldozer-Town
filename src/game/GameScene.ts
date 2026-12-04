import Phaser from 'phaser';
import { LOCAL } from '../logic/tileset';
import { DEFAULT_BULLDOZER } from '../logic/bulldozer';
import { combineInputs, keyboardVector, pointerVector } from '../logic/input';
import type { Npc } from '../logic/npc';
import { DEFAULT_SIM_CONFIG, Simulation } from '../logic/simulation';
import type { Bounds } from '../logic/buildings';
import type { SimEvent } from '../logic/simulation';
import { parseTiledMap } from '../logic/tiled';
import type { TileKind, Vec2 } from '../logic/types';
import { SoundFx } from './audio';
import { controls } from './controls';

const DEBRIS_COLORS: Partial<Record<TileKind, number[]>> = {
  building: [0x8f3523, 0xb5472f, 0xe9dfc6, 0x6e6a60, 0x4c6a8c],
  wall: [0x9d9a94, 0x84817b, 0xc2bfb8],
  tree: [0x2b6a2a, 0x3a8a34, 0x6cc055, 0x8a5a2b],
  road: [0x4b4e57, 0x53565f, 0xc4c0b4],
};

interface NpcView {
  sprite: Phaser.GameObjects.Sprite;
  bang: Phaser.GameObjects.Image;
}

/**
 * Renders the Simulation: a Tiled tilemap (ground + structures layers), the
 * bulldozer, people and cars, particles, and sound. All game rules live in
 * src/logic so they can be unit tested without Phaser.
 */
export class GameScene extends Phaser.Scene {
  /** Text for the HUD, read by UIScene. */
  hud = { stars: 0, towns: [] as string[] };
  /** Messages waiting to be shown by UIScene ("Millhaven unlocked!"). */
  toasts: string[] = [];
  /** Set when the game ends (UIScene shows the game over / success screen). */
  outcome: null | { kind: 'won' | 'lost'; reason?: 'police'; broken: number; brokenTotal: number; time: number; damaged: number } = null;
  private restarting = false;

  private sim!: Simulation;
  private sfx = new SoundFx();
  private groundLayer!: Phaser.Tilemaps.TilemapLayer;
  private structureLayer!: Phaser.Tilemaps.TilemapLayer;
  private dozer!: Phaser.GameObjects.Sprite;
  private npcViews = new Map<number, NpcView>();
  private policeViews = new Map<number, Phaser.GameObjects.Sprite>();
  private lightGfx!: Phaser.GameObjects.Graphics;
  private lightPosts: Array<{ cx: number; cy: number; group: number; horizontal: boolean }> = [];
  private dust!: Phaser.GameObjects.Particles.ParticleEmitter;
  private debris = new Map<TileKind, Phaser.GameObjects.Particles.ParticleEmitter>();
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private keys!: Record<'W' | 'A' | 'S' | 'D' | 'SPACE' | 'M', Phaser.Input.Keyboard.Key>;
  private dustTimer = 0;
  private lastGateToast = -Infinity;
  private activeTown = 0;
  /** Repair crews at work, by building id. */
  private crews = new Map<number, Phaser.GameObjects.GameObject[]>();

  constructor() {
    super('Game');
  }

  create(): void {
    // Starting over skips the intro; the very first start waits for a tap.
    this.registry.set('started', this.restarting);
    this.restarting = false;
    this.outcome = null;
    this.toasts = [];
    this.npcViews = new Map();
    this.policeViews = new Map();
    this.crews = new Map();
    this.debris = new Map();
    this.dustTimer = 0;
    this.lastGateToast = -Infinity;
    this.activeTown = 0;

    // --- the map: parse the Tiled JSON for game rules, and let Phaser draw it ---
    const raw = this.cache.tilemap.get('town').data;
    // A new random seed every play: a different set of buildings is derelict each time.
    this.sim = new Simulation(parseTiledMap(raw), { ...DEFAULT_SIM_CONFIG, seed: Math.floor(Math.random() * 2 ** 31) });
    this.setupLights();
    const world = this.sim.world;

    const map = this.make.tilemap({ key: 'town' });
    const tileset = map.addTilesetImage('tileset', 'tileset');
    if (!tileset) throw new Error('Tileset "tileset" not found in town.json');
    this.groundLayer = map.createLayer('ground', tileset, 0, 0)!;
    this.structureLayer = map.createLayer('structures', tileset, 0, 0)!;
    this.groundLayer.setDepth(0);
    this.structureLayer.setDepth(1);

    // Towns that start unlocked have no barricades.
    this.applyTileChanges(this.sim.startupChanges);

    // --- actors ---
    this.dozer = this.add.sprite(this.sim.bulldozer.x, this.sim.bulldozer.y, 'bulldozer', 0).setDepth(10);
    for (const npc of this.sim.npcs) this.addNpcView(npc);

    // --- particles ---
    this.dust = this.add.particles(0, 0, 'px', {
      lifespan: { min: 250, max: 500 },
      speed: { min: 10, max: 40 },
      scale: { start: 1.4, end: 0.2 },
      alpha: { start: 0.7, end: 0 },
      tint: [0x8d5d36, 0x9e6c40, 0xb8aea3],
      emitting: false,
    });
    this.dust.setDepth(11);
    for (const [kind, colors] of Object.entries(DEBRIS_COLORS) as Array<[TileKind, number[]]>) {
      const emitter = this.add.particles(0, 0, 'px', {
        lifespan: { min: 350, max: 800 },
        speed: { min: 50, max: 170 },
        angle: { min: 0, max: 360 },
        scale: { start: 1.8, end: 0.4 },
        alpha: { start: 1, end: 0 },
        tint: colors,
        emitting: false,
      });
      emitter.setDepth(12);
      this.debris.set(kind, emitter);
    }

    // --- camera ---
    const cam = this.cameras.main;
    cam.setBounds(0, 0, world.width * world.tileSize, world.height * world.tileSize);
    cam.startFollow(this.dozer, true, 0.12, 0.12);
    cam.roundPixels = true;
    this.applyZoom();
    const onResize = () => this.applyZoom();
    this.scale.on('resize', onResize);
    this.events.once('shutdown', () => this.scale.off('resize', onResize));

    // --- input ---
    const kb = this.input.keyboard!;
    this.cursors = kb.createCursorKeys();
    this.keys = kb.addKeys('W,A,S,D,SPACE,M') as typeof this.keys;
  }

  /** Everything is drawn 175% larger than the original size (the chosen asset scale). */
  static readonly ASSET_SCALE = 1.75;

  /** Half-step zoom for the window size (keeps pixels crisp), times the asset scale. */
  private applyZoom(): void {
    const { width, height } = this.scale;
    const base = Math.max(1, Math.round((Math.min(width, height) / 340) * 2) / 2);
    this.cameras.main.setZoom(base * GameScene.ASSET_SCALE);
  }

  /** The arrow to the next town (null when there is none to show). */
  get guide(): { name: string; x: number; y: number } | null {
    return this.sim?.guide ?? null;
  }

  /** Bulldozer position, for the arrow's distance readout. */
  get dozerPosition(): { x: number; y: number } {
    return { x: this.sim.bulldozer.x, y: this.sim.bulldozer.y };
  }

  /** Starts a fresh game (called from the end screen's Restart button). */
  restart(): void {
    this.restarting = true;
    this.outcome = null;
    this.sfx.setEngine(0, 0);
    this.scene.restart();
  }

  /** Called by UIScene on the first tap/click/key (browsers need a gesture to start audio). */
  unlockAudio(): void {
    this.sfx.unlock();
  }

  get muted(): boolean {
    return this.sfx.isMuted;
  }

  toggleMute(): boolean {
    this.sfx.unlock();
    const muted = this.sfx.toggleMute();
    if (!muted) this.sfx.click();
    return muted;
  }

  update(_time: number, delta: number): void {
    const dt = Math.min(delta / 1000, 0.05);
    const started = this.registry.get('started') === true;
    const cam = this.cameras.main;

    // ---- gather input: joystick > keyboard > mouse ----
    const keyboard = keyboardVector({
      up: this.cursors.up.isDown || this.keys.W.isDown,
      down: this.cursors.down.isDown || this.keys.S.isDown,
      left: this.cursors.left.isDown || this.keys.A.isDown,
      right: this.cursors.right.isDown || this.keys.D.isDown,
    });
    let pointer: Vec2 | null = null;
    const p = this.input.activePointer;
    if (p.isDown && !p.wasTouch && !controls.uiPressed) {
      const wp = cam.getWorldPoint(p.x, p.y);
      pointer = pointerVector({ x: this.sim.bulldozer.x, y: this.sim.bulldozer.y }, { x: wp.x, y: wp.y });
    }
    const drive = combineInputs(controls.joystick, keyboard, pointer);

    if (Phaser.Input.Keyboard.JustDown(this.keys.M) || controls.muteQueued) {
      controls.muteQueued = false;
      this.toggleMute();
    }
    const wantsHorn = Phaser.Input.Keyboard.JustDown(this.keys.SPACE) || controls.hornQueued;
    controls.hornQueued = false;

    // ---- run the game rules ----
    const events: SimEvent[] = [];
    if (started) {
      events.push(...this.sim.update(dt, drive));
      if (wantsHorn) events.push(...this.sim.honk());
    }
    for (const e of events) this.handleEvent(e);

    // ---- sync visuals ----
    this.syncBulldozer(dt);
    this.syncNpcs();
    this.syncPolice();
    this.drawLights();
    if (!this.outcome) this.updateSounds(dt);
    this.updateHud();
  }

  private handleEvent(e: SimEvent): void {
    switch (e.type) {
      case 'tiles':
        this.applyTileChanges(e.changes);
        break;
      case 'demolish': {
        this.debris.get(e.kind)?.explode(e.kind === 'building' ? 22 : 12, e.x, e.y);
        this.sfx.demolish(e.kind);
        if (e.kind === 'building') this.cameras.main.shake(140, 0.0025);
        else if (e.kind === 'wall') this.cameras.main.shake(80, 0.0012);
        break;
      }
      case 'buildingDestroyed':
        this.sfx.coin(); // a derelict building is gone: a cheerful ding
        break;
      case 'buildingDamaged':
        this.sfx.penalty(); // oops: a healthy building was hit
        break;
      case 'crewArrive':
        this.startCrew(e.id, e.x, e.y, e.duration, e.bounds);
        break;
      case 'buildingRebuilt':
        this.finishCrew(e.id, e.x, e.y);
        break;
      case 'townCleared':
        this.toasts.push(`${e.name} cleared!`);
        break;
      case 'townUnlocked':
        this.toasts.push(`${e.name} is now open - follow the arrow to the bridge!`);
        this.sfx.fanfare();
        this.cameras.main.shake(250, 0.003);
        break;
      case 'enterTown':
        this.toasts.push(`Entering ${e.name}`);
        break;
      case 'gateBlocked':
        // Don't spam while pushing against the barricade.
        if (this.sim.time - this.lastGateToast > 3) {
          this.lastGateToast = this.sim.time;
          this.toasts.push(`${e.name} is locked - flatten every broken building in ${e.needs}`);
          this.sfx.locked();
        }
        break;
      case 'starEarned':
        this.sfx.star();
        this.popText(e.x, e.y - 14, '\u2605', '#ffd23a', '#5a3a00');
        break;
      case 'starLost':
        this.toasts.push(e.stars === 0 ? 'You are no longer wanted' : 'A star wore off');
        break;
      case 'policeLeave':
        this.toasts.push('The police gave up the chase');
        break;
      case 'crewHit':
        this.finishCrew(e.id, e.x, e.y, true);
        break;
      case 'npcHit':
        this.cameras.main.shake(90, 0.0015);
        if (e.kind === 'car') this.sfx.demolish('wall'); else this.sfx.yelp();
        break;
      case 'policeArrive':
        this.sfx.siren();
        this.toasts.push('3 STARS! Police are coming from every direction!');
        break;
      case 'gameOver':
        this.sfx.gameOver();
        this.endGame('lost', e.reason);
        break;
      case 'victory':
        this.sfx.fanfare();
        this.endGame('won');
        break;
      case 'bump':
        this.sfx.bump(e.speed);
        break;
      case 'honk':
        this.sfx.honk();
        break;
      case 'npcFlee':
        if (e.kind === 'car') this.sfx.carHorn();
        else this.sfx.yelp();
        break;
    }
  }

  private endGame(kind: 'won' | 'lost', reason?: 'police'): void {
    this.sfx.setEngine(0, 0);
    this.outcome = {
      kind,
      reason,
      broken: this.sim.brokenTotal - this.sim.brokenRemaining,
      brokenTotal: this.sim.brokenTotal,
      time: this.sim.time,
      damaged: this.sim.buildingsDamaged,
    };
  }

  private applyTileChanges(changes: ReadonlyArray<{ cx: number; cy: number; layer: string; gid: number }>): void {
    for (const c of changes) {
      const layer = c.layer === 'ground' ? this.groundLayer : this.structureLayer;
      if (c.gid === 0) layer.removeTileAt(c.cx, c.cy);
      else layer.putTileAt(c.gid, c.cx, c.cy);
    }
  }

  /**
   * A repair crew walks in and works around the building site for `duration` seconds: pylons mark
   * the site, a progress bar floats in the middle, and the workers wander between spots on the site
   * hammering (see finishCrew for when they leave).
   */
  private startCrew(id: number, x: number, y: number, duration: number, b: Bounds): void {
    const objects: Phaser.GameObjects.GameObject[] = [];
    const pad = 10;
    const site = { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad };

    // Pylons (traffic cones) around the building site: corners, then every ~2 tiles along the edges.
    const cones: Array<[number, number]> = [];
    const along = (from: number, to: number) => {
      const n = Math.max(1, Math.round((to - from) / 56));
      return Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);
    };
    for (const cx of along(site.x0, site.x1)) cones.push([cx, site.y0], [cx, site.y1]);
    for (const cy of along(site.y0, site.y1).slice(1, -1)) cones.push([site.x0, cy], [site.x1, cy]);
    for (const [cx, cy] of cones) {
      const cone = this.add.container(cx, cy).setDepth(8 + cy / 10000);
      cone.add([
        this.add.rectangle(0, 0, 10, 3, 0x2a2a2a).setOrigin(0.5, 1),
        this.add.rectangle(0, -3, 7, 3, 0xff7a1a).setOrigin(0.5, 1),
        this.add.rectangle(0, -6, 5, 2, 0xf4f1e8).setOrigin(0.5, 1),
        this.add.rectangle(0, -8, 4, 3, 0xff7a1a).setOrigin(0.5, 1),
        this.add.rectangle(0, -11, 2, 2, 0xff7a1a).setOrigin(0.5, 1),
      ]);
      objects.push(cone);
    }

    // Progress bar in the middle of the site, right where the crew is working.
    const bx = (b.x0 + b.x1) / 2;
    const by = (b.y0 + b.y1) / 2;
    const back = this.add.rectangle(bx, by, 52, 8, 0x000000, 0.7).setStrokeStyle(1, 0xffffff, 0.8).setDepth(14);
    const fill = this.add.rectangle(bx - 25, by, 50, 5, 0xffd23a).setOrigin(0, 0.5).setDepth(15).setScale(0, 1);
    this.tweens.add({ targets: fill, scaleX: 1, duration: duration * 1000, ease: 'Linear' });
    objects.push(back, fill);

    // Workers: boots, orange vest, face, hard hat. They walk in, then keep wandering about the site.
    const hats = [0xffd23a, 0xff9a2a, 0xffd23a, 0xf2f2f2];
    const wander = (w: Phaser.GameObjects.Container, inner: Phaser.GameObjects.Container, entrance = false): void => {
      if (!this.crews.has(id)) return;
      const tx = Phaser.Math.Between(site.x0 + 8, site.x1 - 8);
      const ty = Phaser.Math.Between(site.y0 + 12, site.y1 - 2);
      const dist = Phaser.Math.Distance.Between(w.x, w.y, tx, ty);
      this.tweens.add({
        targets: w,
        x: tx,
        y: ty,
        // the first walk always takes 1.5s, so the crew is on site well before the work is done
        duration: entrance ? 1500 : Math.max(200, (dist / 38) * 1000),
        ease: 'Linear',
        onUpdate: () => w.setDepth(9 + w.y / 10000),
        onComplete: () => {
          // hammer for a moment, then pick the next spot
          this.tweens.add({
            targets: inner,
            y: -3,
            duration: 140,
            yoyo: true,
            repeat: Phaser.Math.Between(3, 7),
            onComplete: () => wander(w, inner),
          });
        },
      });
      // little walking bounce
      const walkSecs = entrance ? 1.5 : dist / 38;
      this.tweens.add({ targets: inner, y: -1.5, duration: 120, yoyo: true, repeat: Math.max(0, Math.floor(walkSecs / 0.24)) });
    };
    hats.forEach((hat, i) => {
      // start just outside the site, on either side, so they are clearly seen walking in
      const start = { x: (b.x0 + b.x1) / 2 + (i % 2 ? 1 : -1) * ((b.x1 - b.x0) / 2 + 90 + i * 14), y: b.y1 + 70 + (i % 3) * 12 };
      const w = this.add.container(start.x, start.y).setDepth(9);
      const inner = this.add.container(0, 0, [
        this.add.rectangle(-2, 0, 3, 4, 0x3a2f2a).setOrigin(0.5, 1),
        this.add.rectangle(2, 0, 3, 4, 0x3a2f2a).setOrigin(0.5, 1),
        this.add.rectangle(0, -4, 8, 7, 0xf08a1c).setOrigin(0.5, 1),
        this.add.rectangle(0, -7, 8, 1, 0xf4f1e8).setOrigin(0.5, 1),
        this.add.rectangle(0, -11, 6, 5, 0xe0b48a).setOrigin(0.5, 1),
        this.add.rectangle(0, -15, 8, 3, hat).setOrigin(0.5, 1),
      ]);
      w.add(inner);
      objects.push(w, inner);
      this.crews.set(id, objects);
      wander(w, inner, true);
    });
    this.crews.set(id, objects);
    void x;
    void y;
    this.sfx.hammer();
    this.time.addEvent({
      delay: 700,
      repeat: Math.max(0, Math.floor(duration / 0.7) - 2),
      callback: () => this.crews.has(id) && this.sfx.hammer(),
    });
  }

  private finishCrew(id: number, x: number, y: number, scattered = false): void {
    for (const o of this.crews.get(id) ?? []) {
      this.tweens.killTweensOf(o);
      o.destroy();
    }
    this.crews.delete(id);
    this.debris.get('building')?.explode(14, x, y);
    if (scattered) {
      this.sfx.penalty();
      this.cameras.main.shake(120, 0.002);
      this.popText(x, y - 6, 'Crew scattered!', '#ff5a4a', '#3a0a05');
      return;
    }
    this.sfx.built();
    this.popText(x, y - 6, 'Rebuilt!', '#ffffff', '#1c2b3a');
  }

  /** Floating "+10" that drifts up and fades, in world space. */
  private popText(x: number, y: number, text: string, color = '#ffd84a', stroke = '#3a2a00'): void {
    const label = this.add
      .text(Math.round(x), Math.round(y), text, {
        fontFamily: 'monospace',
        fontSize: '14px',
        fontStyle: 'bold',
        color,
        stroke,
        strokeThickness: 3,
      })
      .setOrigin(0.5)
      .setDepth(20);
    this.tweens.add({
      targets: label,
      y: label.y - 28,
      alpha: 0,
      duration: 1100,
      ease: 'Cubic.easeOut',
      onComplete: () => label.destroy(),
    });
  }

  private syncBulldozer(dt: number): void {
    const b = this.sim.bulldozer;
    this.dozer.setPosition(Math.round(b.x), Math.round(b.y));
    this.dozer.setRotation(b.heading);
    if (b.speed > 6) {
      this.dozer.anims.play('dozer-run', true);
      this.dozer.anims.timeScale = Math.max(0.3, b.speed / DEFAULT_BULLDOZER.maxSpeed);
    } else {
      this.dozer.anims.stop();
      this.dozer.setFrame(0);
    }

    // Dust kicked up behind the tracks, and debris dust while pushing.
    this.dustTimer -= dt;
    if (b.speed > 20 && this.dustTimer <= 0) {
      this.dustTimer = this.sim.pushing ? 0.03 : 0.09;
      const bx = b.x - Math.cos(b.heading) * 14;
      const by = b.y - Math.sin(b.heading) * 14;
      this.dust.emitParticleAt(bx, by, this.sim.pushing ? 2 : 1);
    }
    if (this.sim.pushing && this.dustTimer <= 0.03) {
      const fx = b.x + Math.cos(b.heading) * 18;
      const fy = b.y + Math.sin(b.heading) * 18;
      this.debris.get(this.sim.pushing)?.emitParticleAt(fx, fy, 1);
    }
  }

  private addNpcView(npc: Npc): void {
    const sprite =
      npc.kind === 'person'
        ? this.add.sprite(npc.x, npc.y, 'people', npc.variant * 2).setDepth(5)
        : npc.police
          ? this.add.sprite(npc.x, npc.y, 'police', 2).setDepth(4)
          : this.add.sprite(npc.x, npc.y, 'cars', npc.variant).setDepth(4);
    sprite.setRotation(npc.heading);
    const bang = this.add.image(npc.x, npc.y - 12, 'exclaim').setDepth(13).setVisible(false);
    this.npcViews.set(npc.id, { sprite, bang });
  }

  private syncNpcs(): void {
    if (this.npcViews.size !== this.sim.npcs.length) {
      const alive = new Set(this.sim.npcs.map((n) => n.id));
      for (const [id, v] of this.npcViews) {
        if (alive.has(id)) continue;
        v.sprite.destroy();
        v.bang.destroy();
        this.npcViews.delete(id);
      }
    }
    for (const npc of this.sim.npcs) {
      const view = this.npcViews.get(npc.id);
      if (!view) continue;
      const { sprite, bang } = view;
      sprite.setPosition(Math.round(npc.x), Math.round(npc.y));
      // Turn smoothly (cars snap 90 degrees at junctions in the simulation).
      sprite.rotation = Phaser.Math.Angle.RotateTo(sprite.rotation, npc.heading, npc.kind === 'car' ? 0.25 : 0.4);
      if (npc.kind === 'person') {
        const walking = npc.speed > 1;
        const step = walking ? Math.floor((this.sim.time * (npc.fleeing ? 11 : 4.5)) % 2) : 0;
        sprite.setFrame(npc.variant * 2 + step);
      }
      bang.setVisible(npc.fleeing);
      if (npc.fleeing) bang.setPosition(Math.round(npc.x), Math.round(npc.y - 13 + Math.sin(this.sim.time * 20) * 1.5));
    }
  }

  /** Finds every traffic-light post and the junction it stands at. */
  private setupLights(): void {
    const w = this.sim.world;
    this.lightGfx?.destroy();
    this.lightGfx = this.add.graphics().setDepth(5);
    this.lightPosts = [];
    const post = LOCAL.TRAFFIC_LIGHT + 1;
    for (let cy = 0; cy < w.height; cy++) {
      for (let cx = 0; cx < w.width; cx++) {
        if (w.structureAt(cx, cy) !== post) continue;
        for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          if (!this.sim.signals.isIntersection(cx + dx, cy + dy)) continue;
          // The post stands on the far side of the junction from the traffic it serves: the corners
          // at the south-east and north-west are for east-west traffic, the others north-south.
          this.lightPosts.push({ cx, cy, group: this.sim.signals.group[w.index(cx + dx, cy + dy)], horizontal: dx * dy > 0 });
          break;
          break;
        }
      }
    }
  }

  /**
   * Draws the signals. Each post serves one direction of traffic: a tall head (lamps in a column)
   * for north-south, a wide head (lamps in a row) for east-west.
   */
  private drawLights(): void {
    const g = this.lightGfx;
    g.clear();
    const w = this.sim.world;
    const ts = w.tileSize;
    const signals = this.sim.signals;
    const colours = { red: 0xff3b30, yellow: 0xffd60a, green: 0x34c759 } as const;
    const dim = { red: 0x5a2323, yellow: 0x5a5023, green: 0x235a2e } as const;
    const order = ['red', 'yellow', 'green'] as const;

    for (const p of this.lightPosts) {
      if (w.structureAt(p.cx, p.cy) !== LOCAL.TRAFFIC_LIGHT + 1) continue;
      const state = signals.state(p.group, p.horizontal);
      const ox = p.cx * ts;
      const oy = p.cy * ts;
      if (p.horizontal) {
        g.fillStyle(0x1f2227, 1);
        g.fillRect(ox + 4, oy + 6, 24, 11);
        g.fillStyle(0x3a3f47, 1);
        g.fillRect(ox + 4, oy + 6, 24, 1);
        order.forEach((c, k) => {
          g.fillStyle(c === state ? colours[c] : dim[c], 1);
          g.fillRect(ox + 6 + k * 8, oy + 8, 6, 7);
        });
      } else {
        g.fillStyle(0x1f2227, 1);
        g.fillRect(ox + 10, oy + 1, 12, 17);
        g.fillStyle(0x3a3f47, 1);
        g.fillRect(ox + 10, oy + 1, 12, 1);
        order.forEach((c, k) => {
          g.fillStyle(c === state ? colours[c] : dim[c], 1);
          g.fillRect(ox + 12, oy + 3 + k * 5, 8, 4);
        });
      }
    }
  }

  private syncPolice(): void {
    const flash = Math.floor(this.sim.time / 0.2) % 2;
    for (const car of this.sim.police) {
      let s = this.policeViews.get(car.id);
      if (!s) {
        s = this.add.sprite(car.x, car.y, 'police', 0).setDepth(6);
        s.setRotation(car.heading);
        this.policeViews.set(car.id, s);
      }
      s.setPosition(Math.round(car.x), Math.round(car.y));
      s.rotation = Phaser.Math.Angle.RotateTo(s.rotation, car.heading, 0.25);
      s.setFrame(flash);
    }
  }

  private updateSounds(_dt: number): void {
    const b = this.sim.bulldozer;
    const speed = Math.min(1, b.speed / DEFAULT_BULLDOZER.maxSpeed);
    const load = this.sim.pushing ? 1 - this.sim.slow : 0;
    this.sfx.setEngine(speed, load);
    if (this.sim.pushing && b.speed > 5) this.sfx.grind(this.sim.pushing);
  }

  private updateHud(): void {
    // Only the town the bulldozer is in (or was last in, while driving between towns) is shown.
    if (this.sim.currentTown >= 0) this.activeTown = this.sim.currentTown;
    const town = this.sim.towns.towns[this.activeTown];
    this.hud.stars = this.sim.stars;
    this.hud.towns = town
      ? [town.def.name, town.cleared ? 'Cleared!' : `Broken left: ${town.total - town.destroyed}/${town.total}`]
      : [];
  }
}
