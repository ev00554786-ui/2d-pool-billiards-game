/* Canvas renderer. The table is painted once per resize into an offscreen layer;
 * balls, cue and guides are drawn over it every frame. */
(function (root) {
  'use strict';
  const Pool = (root.Pool = root.Pool || {});
  const C = Pool.config;
  const { W, H, R, MARGIN: M, CUSHION_W } = C;
  const TW = W + 2 * M;
  const TH = H + 2 * M;
  const { POCKETS, CUSHIONS } = Pool.table;

  /* Small deterministic generator so the wood grain does not change on resize. */
  const seeded = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.layer = document.createElement('canvas');
      this.sprites = new Map();
      this.shadow = this.makeShadow();
      this.portrait = false;
      this.scale = 1;
      this.ox = 0;
      this.oy = 0;
      this.dpr = 1;
    }

    resize(cssW, cssH) {
      if (cssW < 10 || cssH < 10) return;
      this.dpr = Math.min(root.devicePixelRatio || 1, 2);
      const w = Math.round(cssW * this.dpr);
      const h = Math.round(cssH * this.dpr);
      this.canvas.width = this.layer.width = w;
      this.canvas.height = this.layer.height = h;
      // Stand the table upright when that gives a bigger picture.
      const flat = Math.min(w / TW, h / TH);
      const upright = Math.min(w / TH, h / TW);
      this.portrait = upright > flat * 1.08;
      this.scale = this.portrait ? upright : flat;
      const dw = (this.portrait ? TH : TW) * this.scale;
      const dh = (this.portrait ? TW : TH) * this.scale;
      this.ox = (w - dw) / 2;
      this.oy = (h - dh) / 2;
      this.drawTable(this.layer.getContext('2d'));
    }

    /* Map canvas drawing to world units. */
    worldTransform(g) {
      const s = this.scale;
      if (this.portrait) g.setTransform(0, -s, s, 0, this.ox + M * s, this.oy + (W + M) * s);
      else g.setTransform(s, 0, 0, s, this.ox + M * s, this.oy + M * s);
    }

    toScreen(x, y) {
      const s = this.scale;
      return this.portrait
        ? [this.ox + (y + M) * s, this.oy + (W + M - x) * s]
        : [this.ox + (x + M) * s, this.oy + (y + M) * s];
    }

    /* Client (CSS pixel) coordinates -> world coordinates. */
    toWorld(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const sx = ((clientX - rect.left) * this.dpr - this.ox) / this.scale;
      const sy = ((clientY - rect.top) * this.dpr - this.oy) / this.scale;
      return this.portrait ? { x: W + M - sy, y: sx - M } : { x: sx - M, y: sy - M };
    }

    /* ---------- Static table ---------- */

    drawTable(g) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, g.canvas.width, g.canvas.height);
      this.worldTransform(g);
      this.drawWood(g);
      this.drawCloth(g);
      this.drawPockets(g);
      this.drawCushions(g);
      this.drawMarkings(g);
    }

    drawWood(g) {
      const rnd = seeded(91);
      const outer = () => {
        g.beginPath();
        roundRect(g, -M, -M, TW, TH, 44);
      };
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.65)';
      g.shadowBlur = 30 * this.scale;
      g.shadowOffsetY = 12 * this.scale;
      outer();
      g.fillStyle = '#4a2411';
      g.fill();
      g.restore();

      g.save();
      outer();
      g.clip();
      const wood = g.createLinearGradient(-M, -M, W + M, H + M);
      wood.addColorStop(0, '#7c421d');
      wood.addColorStop(0.3, '#5d2d12');
      wood.addColorStop(0.55, '#76391a');
      wood.addColorStop(0.8, '#55290f');
      wood.addColorStop(1, '#6b3417');
      g.fillStyle = wood;
      g.fillRect(-M, -M, TW, TH);
      g.lineCap = 'round';
      for (let i = 0; i < 260; i++) {
        const x = -M + rnd() * TW, y = -M + rnd() * TH;
        const vertical = x < -CUSHION_W || x > W + CUSHION_W;
        const len = 40 + rnd() * 190, wave = (rnd() - 0.5) * 9;
        g.strokeStyle = rnd() > 0.5 ? 'rgba(30,10,2,0.28)' : 'rgba(255,190,120,0.09)';
        g.lineWidth = 0.6 + rnd() * 2;
        g.beginPath();
        g.moveTo(x, y);
        if (vertical) g.quadraticCurveTo(x + wave, y + len / 2, x, y + len);
        else g.quadraticCurveTo(x + len / 2, y + wave, x + len, y);
        g.stroke();
      }
      // Lacquer sheen.
      const sheen = g.createLinearGradient(0, -M, 0, H + M);
      sheen.addColorStop(0, 'rgba(255,230,200,0.20)');
      sheen.addColorStop(0.08, 'rgba(255,230,200,0.03)');
      sheen.addColorStop(0.92, 'rgba(0,0,0,0)');
      sheen.addColorStop(1, 'rgba(0,0,0,0.35)');
      g.fillStyle = sheen;
      g.fillRect(-M, -M, TW, TH);
      g.restore();

      outer();
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(20,8,2,0.9)';
      g.stroke();
      g.beginPath();
      roundRect(g, -CUSHION_W - 5, -CUSHION_W - 5, W + 2 * CUSHION_W + 10, H + 2 * CUSHION_W + 10, 16);
      g.lineWidth = 2.5;
      g.strokeStyle = 'rgba(214,170,98,0.55)';
      g.stroke();

      // Sights ("diamonds") on the rails.
      const at = (CUSHION_W + M) / 2 + 2;
      const diamond = (x, y) => {
        g.beginPath();
        g.moveTo(x, y - 6);
        g.lineTo(x + 4.5, y);
        g.lineTo(x, y + 6);
        g.lineTo(x - 4.5, y);
        g.closePath();
        g.fillStyle = '#efe3c4';
        g.fill();
      };
      for (let k = 1; k < 8; k++) {
        if (k === 4) continue;
        diamond((W * k) / 8, -at);
        diamond((W * k) / 8, H + at);
      }
      for (let k = 1; k < 4; k++) {
        diamond(-at, (H * k) / 4);
        diamond(W + at, (H * k) / 4);
      }
    }

    drawCloth(g) {
      const e = CUSHION_W;
      g.fillStyle = '#0b5a37';
      g.fillRect(-e, -e, W + 2 * e, H + 2 * e);
      // Overhead lamp.
      const lamp = g.createRadialGradient(W / 2, H / 2, 60, W / 2, H / 2, W * 0.62);
      lamp.addColorStop(0, 'rgba(90,200,130,0.20)');
      lamp.addColorStop(0.6, 'rgba(20,90,55,0)');
      lamp.addColorStop(1, 'rgba(0,10,5,0.42)');
      g.fillStyle = lamp;
      g.fillRect(-e, -e, W + 2 * e, H + 2 * e);
      // Fibres.
      const rnd = seeded(17);
      for (let i = 0; i < 9000; i++) {
        g.fillStyle = i % 2 ? 'rgba(0,0,0,0.11)' : 'rgba(190,255,210,0.055)';
        g.fillRect(rnd() * W, rnd() * H, 1.6, 1.6);
      }
    }

    drawPockets(g) {
      POCKETS.forEach((p) => {
        // Leather collar.
        g.beginPath();
        g.arc(p.x, p.y, p.hole + 6, 0, Math.PI * 2);
        g.fillStyle = '#1d100a';
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = 'rgba(214,170,98,0.6)';
        g.stroke();
        const hole = g.createRadialGradient(p.x, p.y + 3, 3, p.x, p.y, p.hole);
        hole.addColorStop(0, '#000');
        hole.addColorStop(0.75, '#050505');
        hole.addColorStop(1, '#1a1a1a');
        g.beginPath();
        g.arc(p.x, p.y, p.hole, 0, Math.PI * 2);
        g.fillStyle = hole;
        g.fill();
      });
    }

    drawCushions(g) {
      for (const poly of CUSHIONS) {
        const [a, b, c, d] = poly;
        const path = () => {
          g.beginPath();
          g.moveTo(a[0], a[1]);
          g.lineTo(b[0], b[1]);
          g.lineTo(c[0], c[1]);
          g.lineTo(d[0], d[1]);
          g.closePath();
        };
        // Shadow the rubber casts on the cloth.
        g.save();
        g.shadowColor = 'rgba(0,0,0,0.6)';
        g.shadowBlur = 9 * this.scale;
        path();
        g.fillStyle = '#0d6a40';
        g.fill();
        g.restore();

        const mx = (b[0] + c[0]) / 2, my = (b[1] + c[1]) / 2;
        const ex = (a[0] + d[0]) / 2, ey = (a[1] + d[1]) / 2;
        const horizontal = Math.abs(c[1] - b[1]) < 1;
        const grad = horizontal
          ? g.createLinearGradient(mx, my, mx, ey)
          : g.createLinearGradient(mx, my, ex, my);
        grad.addColorStop(0, '#1b9a5e');
        grad.addColorStop(0.22, '#0f7a48');
        grad.addColorStop(1, '#064428');
        path();
        g.fillStyle = grad;
        g.fill();
        g.beginPath();
        g.moveTo(b[0], b[1]);
        g.lineTo(c[0], c[1]);
        g.lineWidth = 1.4;
        g.strokeStyle = 'rgba(190,255,215,0.45)';
        g.stroke();
      }
    }

    drawMarkings(g) {
      g.strokeStyle = 'rgba(225,245,230,0.16)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(C.HEAD_X, 2);
      g.lineTo(C.HEAD_X, H - 2);
      g.stroke();
      g.fillStyle = 'rgba(225,245,230,0.4)';
      for (const x of [C.HEAD_X, C.FOOT_X]) {
        g.beginPath();
        g.arc(x, H / 2, 3, 0, Math.PI * 2);
        g.fill();
      }
    }

    /* ---------- Per frame ---------- */

    draw(view) {
      const g = this.ctx;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, this.canvas.width, this.canvas.height);
      g.drawImage(this.layer, 0, 0);
      const { world } = view;
      if (!world) return;

      this.worldTransform(g);
      if (view.kitchen) this.drawKitchen(g);
      if (view.pocketCall) this.drawPocketCall(g, view.pocketCall, view.time);

      this.drawDrops(g, view.drops);
      const visible = world.balls.filter((b) => b.active);
      for (const b of visible) this.drawShadow(g, b, view.intro);
      for (const b of visible) this.drawBall(g, b, view.intro);

      this.worldTransform(g);
      if (view.targets) this.drawTargets(g, world, view.targets, view.time);
      if (view.aim && world.cue.active) {
        this.drawGuide(g, world, view.aim);
        this.drawCue(g, world.cue, view.aim);
      }
      if (view.hand) this.drawHand(g, view.hand, view.time);
    }

    drawKitchen(g) {
      // Keep the tint off the two pocket openings.
      g.save();
      g.beginPath();
      g.rect(-M, -M, TW, TH);
      for (const p of [POCKETS[0], POCKETS[3]]) {
        g.moveTo(p.x + p.hole + 6, p.y);
        g.arc(p.x, p.y, p.hole + 6, 0, Math.PI * 2);
      }
      g.clip('evenodd');
      g.fillStyle = 'rgba(255,255,255,0.07)';
      g.fillRect(0, 0, C.HEAD_X, H);
      g.restore();
      g.setLineDash([9, 8]);
      g.strokeStyle = 'rgba(255,255,255,0.45)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(C.HEAD_X, 0);
      g.lineTo(C.HEAD_X, H);
      g.stroke();
      g.setLineDash([]);
    }

    drawPocketCall(g, { chosen, choosing }, time) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 5);
      POCKETS.forEach((p, i) => {
        if (i !== chosen && !choosing) return;
        g.beginPath();
        g.arc(p.x, p.y, p.hole + 9 + (i === chosen ? 0 : pulse * 4), 0, Math.PI * 2);
        g.lineWidth = i === chosen ? 6 : 3;
        g.strokeStyle = i === chosen ? '#ffd166' : `rgba(255,209,102,${0.35 + pulse * 0.4})`;
        g.stroke();
        if (i !== chosen) return;
        // Flag the called pocket with a marker the player cannot miss.
        const [sx, sy] = this.toScreen(Math.max(46, Math.min(W - 46, p.x)), Math.max(46, Math.min(H - 46, p.y)));
        g.save();
        g.setTransform(1, 0, 0, 1, 0, 0);
        const size = 13 * this.scale;
        g.font = `bold ${size}px system-ui, sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        const w = g.measureText('CALLED').width + size;
        g.fillStyle = '#ffd166';
        g.fillRect(sx - w / 2, sy - size * 0.8, w, size * 1.6);
        g.fillStyle = '#1a1400';
        g.fillText('CALLED', sx, sy);
        g.restore();
      });
    }

    drawTargets(g, world, targets, time) {
      g.lineWidth = 2;
      g.strokeStyle = `rgba(255,224,140,${0.35 + 0.25 * Math.sin(time * 3.5)})`;
      for (const n of targets) {
        const b = world.ball(n);
        if (!b || !b.active) continue;
        g.beginPath();
        g.arc(b.x, b.y, R + 3.5, 0, Math.PI * 2);
        g.stroke();
      }
    }

    sprite(n) {
      if (!this.sprites.has(n)) this.sprites.set(n, new Pool.BallSprite(n));
      return this.sprites.get(n);
    }

    makeShadow() {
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

    introScale(b, intro) {
      if (intro >= 1) return 1;
      const t = Math.max(0, Math.min(1, intro * 1.8 - b.n * 0.05));
      return t * (2 - t);
    }

    drawShadow(g, b, intro) {
      const k = this.introScale(b, intro);
      if (k <= 0) return;
      const [x, y] = this.toScreen(b.x, b.y);
      const r = R * this.scale;
      g.setTransform(1, 0, 0, 1, 0, 0);
      const d = r * 2.7;
      g.globalAlpha = k;
      g.drawImage(this.shadow, x + r * 0.34 - d / 2, y + r * 0.45 - d / 2, d, d);
      g.globalAlpha = 1;
    }

    drawBall(g, b, intro, shrink = 1) {
      const k = this.introScale(b, intro) * shrink;
      if (k <= 0) return;
      const size = Math.max(6, Math.round(2 * R * this.scale));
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
        const p = POCKETS[d.pocket];
        const ease = 1 - (1 - t) * (1 - t);
        const ghost = {
          n: d.ball.n, orient: d.ball.orient, dirty: false,
          x: d.x + (p.x - d.x) * ease, y: d.y + (p.y - d.y) * ease
        };
        this.drawBall(g, ghost, 1, 1 - 0.38 * t);
        const [x, y] = this.toScreen(ghost.x, ghost.y);
        g.beginPath();
        g.arc(x, y, R * this.scale * (1 - 0.38 * t) + 0.5, 0, Math.PI * 2);
        g.fillStyle = `rgba(0,0,0,${t * 0.92})`;
        g.fill();
      }
      this.worldTransform(g);
    }

    drawGuide(g, world, aim) {
      const cue = world.cue;
      const dx = Math.cos(aim.angle), dy = Math.sin(aim.angle);
      const hit = world.castCue(aim.angle);
      const line = (x1, y1, x2, y2, color, width = 2, dash = null) => {
        g.setLineDash(dash || []);
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        g.moveTo(x1, y1);
        g.lineTo(x2, y2);
        g.stroke();
        g.setLineDash([]);
      };
      g.lineCap = 'round';
      if (hit.dist > R) {
        line(cue.x + dx * (R + 3), cue.y + dy * (R + 3), hit.x, hit.y, 'rgba(255,255,255,0.75)', 2, [10, 7]);
      }
      const bad = hit.type === 'ball' && aim.legal && !aim.legal.includes(hit.ball.n);
      g.beginPath();
      g.arc(hit.x, hit.y, R, 0, Math.PI * 2);
      g.lineWidth = 1.8;
      g.strokeStyle = bad ? '#ff6b6b' : 'rgba(255,255,255,0.85)';
      g.stroke();

      if (bad) {
        line(hit.x - 6, hit.y - 6, hit.x + 6, hit.y + 6, '#ff6b6b', 2.5);
        line(hit.x + 6, hit.y - 6, hit.x - 6, hit.y + 6, '#ff6b6b', 2.5);
      } else if (hit.type === 'ball') {
        const b = hit.ball;
        const len = Math.hypot(b.x - hit.x, b.y - hit.y) || 1;
        const nx = (b.x - hit.x) / len, ny = (b.y - hit.y) / len;
        const cos = Math.max(0, dx * nx + dy * ny);
        const object = 28 + 110 * cos;
        line(b.x + nx * R, b.y + ny * R, b.x + nx * (R + object), b.y + ny * (R + object), '#ffd166', 2.5);
        const tx = dx - cos * nx, ty = dy - cos * ny;
        const sin = Math.hypot(tx, ty);
        if (sin > 0.04) {
          const l = R + 75 * sin;
          line(hit.x + (tx / sin) * R, hit.y + (ty / sin) * R, hit.x + (tx / sin) * l, hit.y + (ty / sin) * l,
            'rgba(160,220,255,0.85)');
        }
      } else if (hit.type === 'cushion') {
        const dot = dx * hit.nx + dy * hit.ny;
        let rx = dx - 1.82 * dot * hit.nx, ry = dy - 1.82 * dot * hit.ny;
        const l = Math.hypot(rx, ry) || 1;
        rx /= l; ry /= l;
        line(hit.x + rx * R, hit.y + ry * R, hit.x + rx * 80, hit.y + ry * 80, 'rgba(255,255,255,0.4)', 2, [6, 6]);
      }
    }

    drawCue(g, cue, aim) {
      const dx = Math.cos(aim.angle), dy = Math.sin(aim.angle);
      const tip = R + 4 + aim.pull;
      // Offset the stick to show where the tip will strike.
      const sx = -dy * (aim.side || 0) * R * 0.85;
      const sy = dx * (aim.side || 0) * R * 0.85;
      const length = 430;
      const draw = (offX, offY, shadow) => {
        g.save();
        g.translate(cue.x + sx + offX, cue.y + sy + offY);
        g.rotate(aim.angle + Math.PI);
        const part = (from, to, w1, w2, fill) => {
          g.beginPath();
          g.moveTo(tip + from, -w1);
          g.lineTo(tip + to, -w2);
          g.lineTo(tip + to, w2);
          g.lineTo(tip + from, w1);
          g.closePath();
          g.fillStyle = shadow ? 'rgba(0,0,0,0.22)' : fill;
          g.fill();
        };
        const wood = (a, b) => {
          const gr = g.createLinearGradient(0, -7, 0, 7);
          gr.addColorStop(0, a);
          gr.addColorStop(0.35, b);
          gr.addColorStop(1, a);
          return gr;
        };
        part(0, 4, 3, 3.1, '#3b78c2');
        part(4, 14, 3.1, 3.3, wood('#c9c3b4', '#ffffff'));
        part(14, 250, 3.3, 5.4, wood('#a97a3f', '#f1d49a'));
        part(250, 262, 5.4, 5.5, '#d6aa62');
        part(262, 330, 5.5, 6.1, wood('#2a120a', '#6e3219'));
        part(330, 396, 6.1, 6.7, wood('#0d0d0f', '#3a3a41'));
        part(396, length, 6.7, 7.1, wood('#2a120a', '#6e3219'));
        g.restore();
      };
      draw(9, 13, true);
      draw(0, 0, false);
    }

    /* Cue ball in hand. */
    drawHand(g, hand, time) {
      g.beginPath();
      g.arc(hand.x, hand.y, R + 7 + Math.sin(time * 5) * 1.5, 0, Math.PI * 2);
      g.setLineDash([6, 5]);
      g.lineWidth = 2;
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

  function roundRect(g, x, y, w, h, r) {
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  Pool.Renderer = Renderer;
})(typeof window !== 'undefined' ? window : globalThis);
