/* Canvas renderer. The table is painted into an offscreen layer when the size,
 * table or skin changes; balls, cue and guides are drawn over it every frame. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});

  class Renderer {
    constructor(canvas, { rotate = true } = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.layer = document.createElement('canvas');
      this.rotate = rotate;          // may stand the table upright
      this.sprites = new Map();
      this.shadow = makeShadow();
      this.table = null;
      this.skins = null;
      this.portrait = false;
      this.scale = 1;
      this.ox = 0;
      this.oy = 0;
      this.dpr = 1;
      this.width = 0;
      this.height = 0;
    }

    setSkins(skins) {
      this.skins = skins;
      this.sprites.clear();
      this.dirtyLayer = true;
    }

    setTable(table) {
      if (this.table === table) return;
      this.table = table;
      this.sprites.clear();
      this.layout();
    }

    /* room: the space there would be without side panels, which decides which way
     * up the table goes, so that opening one never turns the table round. */
    resize(cssW, cssH, roomW = cssW, roomH = cssH) {
      if (cssW < 10 || cssH < 10) return;
      this.width = cssW;
      this.height = cssH;
      this.room = [roomW, roomH];
      this.layout();
    }

    layout() {
      if (!this.table || !this.width) return;
      this.dpr = Math.min(root.devicePixelRatio || 1, 2);
      const w = Math.round(this.width * this.dpr);
      const h = Math.round(this.height * this.dpr);
      this.canvas.width = this.layer.width = w;
      this.canvas.height = this.layer.height = h;
      const { W, H, margin: M } = this.table;
      const TW = W + 2 * M, TH = H + 2 * M;
      // Stand the table upright when that gives a bigger picture.
      const flat = Math.min(w / TW, h / TH);
      const upright = Math.min(w / TH, h / TW);
      const [rw, rh] = this.room || [this.width, this.height];
      this.portrait = this.rotate && Math.min(rw / TH, rh / TW) > Math.min(rw / TW, rh / TH) * 1.08;
      this.scale = this.portrait ? upright : flat;
      this.ox = (w - (this.portrait ? TH : TW) * this.scale) / 2;
      this.oy = (h - (this.portrait ? TW : TH) * this.scale) / 2;
      this.dirtyLayer = true;
    }

    /* Map canvas drawing to table coordinates. */
    worldTransform(g) {
      const s = this.scale;
      const { W, margin: M } = this.table;
      if (this.portrait) g.setTransform(0, -s, s, 0, this.ox + M * s, this.oy + (W + M) * s);
      else g.setTransform(s, 0, 0, s, this.ox + M * s, this.oy + M * s);
    }

    toScreen(x, y) {
      const s = this.scale;
      const { W, margin: M } = this.table;
      return this.portrait
        ? [this.ox + (y + M) * s, this.oy + (W + M - x) * s]
        : [this.ox + (x + M) * s, this.oy + (y + M) * s];
    }

    /* Client (CSS pixel) coordinates -> table coordinates. */
    toWorld(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const { W, margin: M } = this.table;
      const sx = ((clientX - rect.left) * this.dpr - this.ox) / this.scale;
      const sy = ((clientY - rect.top) * this.dpr - this.oy) / this.scale;
      return this.portrait ? { x: W + M - sy, y: sx - M } : { x: sx - M, y: sy - M };
    }

    /* A length given in CSS pixels, in table units. */
    px(n) {
      return (n * this.dpr) / this.scale;
    }

    draw(view) {
      const { world } = view;
      if (!world || !this.skins) return;
      this.setTable(world.table);
      if (!this.width) return;
      const g = this.ctx;
      if (this.dirtyLayer) {
        const lg = this.layer.getContext('2d');
        lg.setTransform(1, 0, 0, 1, 0, 0);
        lg.clearRect(0, 0, this.layer.width, this.layer.height);
        this.worldTransform(lg);
        CS.draw.table(lg, world.table, this.skins.table, this.scale);
        this.dirtyLayer = false;
        for (const b of world.balls) b.dirty = true;
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, this.canvas.width, this.canvas.height);
      g.drawImage(this.layer, 0, 0);

      this.worldTransform(g);
      if (view.zone) this.drawZone(g, view.zone);
      if (view.pocketCall) this.drawPocketCall(g, view.pocketCall, view.time || 0);

      this.drawDrops(g, view.drops);
      const visible = world.balls.filter((b) => b.active);
      for (const b of visible) this.drawShadow(g, b, view.intro ?? 1);
      for (const b of visible) this.drawBall(g, b, view.intro ?? 1);

      this.worldTransform(g);
      if (view.targets) this.drawRings(g, world, view.targets, view.time || 0);
      if (view.nominated) this.drawNominated(g, world, view.nominated);
      if (view.guide) this.drawGuide(g, view.guide);
      if (view.overlay) this.drawGuide(g, view.overlay);
      if (view.aim && world.cue.active) this.drawCue(g, world.cue, view.aim);
      if (view.hand) this.drawHand(g, view.hand, view.time || 0);
    }

    /* Where the cue ball may be placed. */
    drawZone(g, zone) {
      const t = this.table;
      g.fillStyle = 'rgba(255,255,255,0.09)';
      g.beginPath();
      if (zone === 'd') {
        g.arc(t.headX, t.H / 2, t.dRadius, Math.PI / 2, (Math.PI * 3) / 2);
        g.closePath();
      } else {
        g.rect(0, 0, t.headX, t.H);
      }
      g.fill();
      g.setLineDash([this.px(9), this.px(8)]);
      g.strokeStyle = 'rgba(255,255,255,0.5)';
      g.lineWidth = this.px(1.5);
      g.stroke();
      g.setLineDash([]);
    }

    drawPocketCall(g, { chosen, choosing }, time) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 5);
      const t = this.table;
      for (const p of t.pockets) {
        const picked = p.id === chosen;
        if (!picked && !choosing) continue;
        g.beginPath();
        g.arc(p.x, p.y, p.r + 0.02 + (picked ? 0 : pulse * 0.01), 0, Math.PI * 2);
        g.lineWidth = picked ? this.px(4) : this.px(2);
        g.strokeStyle = picked ? '#ffd166' : `rgba(255,209,102,${0.4 + pulse * 0.4})`;
        g.stroke();

        // A numbered tag (the keys 1-6), or a flag on the called pocket. It sits
        // on the rail beside the pocket, where it can never hide a ball.
        const rail = t.margin * 0.55;
        const along = 0.19;
        const tag = this.portrait && !p.middle
          ? [p.x < 0 ? -rail : t.W + rail, p.y < 0 ? along : t.H - along]
          : [p.middle ? p.x + along : p.x < 0 ? along : t.W - along, p.y < 0 ? -rail : t.H + rail];
        const [sx, sy] = this.toScreen(tag[0], tag[1]);
        g.save();
        g.setTransform(1, 0, 0, 1, 0, 0);
        const size = 12 * this.dpr;
        g.font = `bold ${size}px system-ui, sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        const label = picked ? 'CALLED' : String(p.id + 1);
        const w = Math.max(size * 1.6, g.measureText(label).width + size);
        g.fillStyle = picked ? '#ffd166' : 'rgba(20,20,20,0.82)';
        g.beginPath();
        CS.draw.roundRect(g, sx - w / 2, sy - size * 0.8, w, size * 1.6, size * 0.5);
        g.fill();
        g.fillStyle = picked ? '#1a1400' : '#ffd166';
        g.fillText(label, sx, sy + 1);
        g.restore();
      }
    }

    drawRings(g, world, targets, time) {
      g.lineWidth = this.px(1.5);
      g.strokeStyle = `rgba(255,224,140,${0.35 + 0.25 * Math.sin(time * 3.5)})`;
      for (const n of targets) {
        const b = world.ball(n);
        if (!b || !b.active) continue;
        g.beginPath();
        g.arc(b.x, b.y, world.table.R + this.px(3), 0, Math.PI * 2);
        g.stroke();
      }
    }

    drawNominated(g, world, n) {
      const b = world.ball(n);
      if (!b || !b.active) return;
      g.setLineDash([this.px(4), this.px(3)]);
      g.lineWidth = this.px(2.5);
      g.strokeStyle = '#ffd166';
      g.beginPath();
      g.arc(b.x, b.y, world.table.R + this.px(6), 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }

    drawGuide(g, guide) {
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const line of guide.lines) {
        g.setLineDash(line.dash ? line.dash.map((d) => this.px(d)) : []);
        g.strokeStyle = line.color;
        g.lineWidth = this.px(line.width);
        g.beginPath();
        line.points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.stroke();
      }
      g.setLineDash([]);
      const R = this.table.R;
      for (const mark of guide.marks) {
        g.strokeStyle = mark.color;
        g.lineWidth = this.px(1.6);
        if (mark.type) {
          this.drawMark(g, mark);
          continue;
        }
        g.beginPath();
        g.arc(mark.x, mark.y, R, 0, Math.PI * 2);
        g.stroke();
        if (mark.cross) {
          const k = R * 0.55;
          g.beginPath();
          g.moveTo(mark.x - k, mark.y - k);
          g.lineTo(mark.x + k, mark.y + k);
          g.moveTo(mark.x + k, mark.y - k);
          g.lineTo(mark.x - k, mark.y + k);
          g.stroke();
        }
      }
    }

    /* Visualizer marks: cushion contact, ball contact, target, resting spot. */
    drawMark(g, mark) {
      const R = this.table.R;
      const { x, y } = mark;
      g.fillStyle = mark.color;
      g.beginPath();
      if (mark.type === 'diamond') {
        const k = this.px(5.5);
        g.moveTo(x - k, y);
        g.lineTo(x, y - k);
        g.lineTo(x + k, y);
        g.lineTo(x, y + k);
        g.closePath();
        g.fill();
      } else if (mark.type === 'dot') {
        g.arc(x, y, this.px(4), 0, Math.PI * 2);
        g.fill();
      } else if (mark.type === 'target') {
        g.setLineDash([this.px(5), this.px(3)]);
        g.lineWidth = this.px(2.5);
        g.arc(x, y, mark.r + this.px(5), 0, Math.PI * 2);
        g.stroke();
        g.setLineDash([]);
      } else {
        // Where a ball comes to rest: a tinted ball with a cross hair.
        g.arc(x, y, R, 0, Math.PI * 2);
        g.globalAlpha = 0.35;
        g.fill();
        g.globalAlpha = 1;
        g.stroke();
        const k = R + this.px(5);
        g.beginPath();
        g.moveTo(x - k, y);
        g.lineTo(x + k, y);
        g.moveTo(x, y - k);
        g.lineTo(x, y + k);
        g.stroke();
      }
    }

    sprite(n) {
      let s = this.sprites.get(n);
      if (!s) {
        s = new CS.BallSprite(n, this.skins.ball, this.table.id === 'snooker', this.skins.table.cloth);
        this.sprites.set(n, s);
      }
      return s;
    }

    introScale(b, intro) {
      if (intro >= 1) return 1;
      const t = Math.max(0, Math.min(1, intro * 2 - (b.n % 16) * 0.06));
      return t * (2 - t);
    }

    drawShadow(g, b, intro) {
      const k = this.introScale(b, intro);
      if (k <= 0) return;
      const [x, y] = this.toScreen(b.x, b.y);
      const r = this.table.R * this.scale;
      g.setTransform(1, 0, 0, 1, 0, 0);
      const d = r * 2.7;
      g.globalAlpha = k;
      g.drawImage(this.shadow, x + r * 0.34 - d / 2, y + r * 0.45 - d / 2, d, d);
      g.globalAlpha = 1;
    }

    drawBall(g, b, intro, shrink = 1) {
      const k = this.introScale(b, intro) * shrink;
      if (k <= 0) return;
      const size = Math.max(6, Math.round(2 * this.table.R * this.scale));
      const img = this.sprite(b.n).render(size, b.orient, this.portrait, b.dirty);
      b.dirty = false;
      const [x, y] = this.toScreen(b.x, b.y);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(img, x - (size * k) / 2, y - (size * k) / 2, size * k, size * k);
    }

    /* Balls sinking into pockets. */
    drawDrops(g, drops) {
      if (!drops) return;
      for (const d of drops) {
        const t = Math.min(1, d.t / d.duration);
        const p = this.table.pockets[d.pocket];
        const ease = 1 - (1 - t) * (1 - t);
        const falling = {
          n: d.ball.n, orient: d.ball.orient, dirty: false,
          x: d.x + (p.x - d.x) * ease, y: d.y + (p.y - d.y) * ease
        };
        this.drawBall(g, falling, 1, 1 - 0.38 * t);
        const [x, y] = this.toScreen(falling.x, falling.y);
        g.beginPath();
        g.arc(x, y, this.table.R * this.scale * (1 - 0.38 * t) + 0.5, 0, Math.PI * 2);
        g.fillStyle = `rgba(0,0,0,${t * 0.92})`;
        g.fill();
      }
      this.worldTransform(g);
    }

    drawCue(g, cue, aim) {
      const dx = Math.cos(aim.angle), dy = Math.sin(aim.angle);
      const R = this.table.R;
      const tip = R + 0.008 + aim.pull;
      // Offset the stick to show where the tip will strike.
      const sx = -dy * (aim.side || 0) * R * 1.2;
      const sy = dx * (aim.side || 0) * R * 1.2;
      for (const [offX, offY, shadow] of [[0.022, 0.032, true], [0, 0, false]]) {
        g.save();
        g.translate(cue.x + sx + offX, cue.y + sy + offY);
        g.rotate(aim.angle + Math.PI);
        CS.draw.cue(g, this.skins.cue, tip, shadow);
        g.restore();
      }
    }

    /* Cue ball in hand. */
    drawHand(g, hand, time) {
      const R = this.table.R;
      g.beginPath();
      g.arc(hand.x, hand.y, R + this.px(6 + Math.sin(time * 5) * 1.2), 0, Math.PI * 2);
      g.setLineDash([this.px(6), this.px(5)]);
      g.lineWidth = this.px(1.8);
      g.strokeStyle = hand.valid ? 'rgba(255,255,255,0.85)' : '#ff6b6b';
      g.stroke();
      g.setLineDash([]);
      if (!hand.valid) {
        g.beginPath();
        g.arc(hand.x, hand.y, R, 0, Math.PI * 2);
        g.fillStyle = 'rgba(220,60,60,0.5)';
        g.fill();
      }
    }
  }

  function makeShadow() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 6, 32, 32, 32);
    grad.addColorStop(0, 'rgba(0,0,0,0.62)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.4)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return c;
  }

  CS.Renderer = Renderer;
})(typeof window !== 'undefined' ? window : globalThis);
