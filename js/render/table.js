/* Paints a table and a cue. Every shape comes from the same geometry object the
 * physics collides with, so what is drawn is what the balls hit.
 * `g` must already be transformed to table coordinates (metres). */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});

  /* Small deterministic generator so textures do not change on redraw. */
  const seeded = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  function roundRect(g, x, y, w, h, r) {
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function rails(g, table, skin, scale) {
    const { W, H, margin: M, cushionWidth: e } = table;
    const outer = () => {
      g.beginPath();
      roundRect(g, -M, -M, W + 2 * M, H + 2 * M, M * 0.62);
    };
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.65)';
    g.shadowBlur = 0.075 * scale;
    g.shadowOffsetY = 0.03 * scale;
    outer();
    g.fillStyle = skin.rail[3];
    g.fill();
    g.restore();

    g.save();
    outer();
    g.clip();
    const base = g.createLinearGradient(-M, -M, W + M, H + M);
    skin.rail.forEach((c, i) => base.addColorStop(i / (skin.rail.length - 1), c));
    g.fillStyle = base;
    g.fillRect(-M, -M, W + 2 * M, H + 2 * M);

    const rnd = seeded(91);
    g.lineCap = 'round';
    if (skin.finish === 'wood' || skin.finish === 'burl') {
      for (let i = 0; i < 340; i++) {
        const x = -M + rnd() * (W + 2 * M), y = -M + rnd() * (H + 2 * M);
        const vertical = x < -e || x > W + e;
        const len = 0.1 + rnd() * 0.5, wave = (rnd() - 0.5) * 0.022;
        g.strokeStyle = rnd() > 0.5 ? 'rgba(30,10,2,0.28)' : 'rgba(255,190,120,0.09)';
        g.lineWidth = 0.0015 + rnd() * 0.005;
        g.beginPath();
        g.moveTo(x, y);
        if (vertical) g.quadraticCurveTo(x + wave, y + len / 2, x, y + len);
        else g.quadraticCurveTo(x + len / 2, y + wave, x + len, y);
        g.stroke();
      }
    }
    if (skin.finish === 'burl') {
      for (let i = 0; i < 150; i++) {
        const x = -M + rnd() * (W + 2 * M), y = -M + rnd() * (H + 2 * M);
        for (let k = 1; k <= 3; k++) {
          g.beginPath();
          g.ellipse(x, y, 0.006 * k, 0.004 * k, rnd() * 3, 0, Math.PI * 2);
          g.lineWidth = 0.0016;
          g.strokeStyle = 'rgba(50,22,4,0.3)';
          g.stroke();
        }
      }
    }
    if (skin.finish === 'metal') {
      for (let i = 0; i < 1500; i++) {
        const x = -M + rnd() * (W + 2 * M), y = -M + rnd() * (H + 2 * M);
        g.fillStyle = i % 2 ? 'rgba(255,255,255,0.11)' : 'rgba(0,0,0,0.09)';
        g.fillRect(x, y, 0.03 + rnd() * 0.12, 1 / scale);
      }
    }
    const sheen = g.createLinearGradient(0, -M, 0, H + M);
    sheen.addColorStop(0, 'rgba(255,240,220,0.22)');
    sheen.addColorStop(0.08, 'rgba(255,240,220,0.03)');
    sheen.addColorStop(0.92, 'rgba(0,0,0,0)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.32)');
    g.fillStyle = sheen;
    g.fillRect(-M, -M, W + 2 * M, H + 2 * M);
    g.restore();

    outer();
    g.lineWidth = 0.007;
    g.strokeStyle = 'rgba(0,0,0,0.75)';
    g.stroke();
    g.beginPath();
    const t = e + 0.012;
    roundRect(g, -t, -t, W + 2 * t, H + 2 * t, 0.04);
    g.lineWidth = 0.005;
    g.strokeStyle = skin.trim;
    g.globalAlpha = 0.65;
    g.stroke();
    g.globalAlpha = 1;

    if (table.id !== 'pool') return;
    // Sights ("diamonds") on the rails.
    const at = (t + M) / 2;
    const s = 0.012;
    const diamond = (x, y) => {
      g.beginPath();
      g.moveTo(x, y - s);
      g.lineTo(x + s * 0.75, y);
      g.lineTo(x, y + s);
      g.lineTo(x - s * 0.75, y);
      g.closePath();
      g.fillStyle = skin.sight;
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

  function cloth(g, table, skin) {
    const { W, H, cushionWidth: e } = table;
    const area = () => g.fillRect(-e, -e, W + 2 * e, H + 2 * e);
    g.fillStyle = skin.cloth;
    area();
    // Overhead lamp.
    const lamp = g.createRadialGradient(W / 2, H / 2, W * 0.06, W / 2, H / 2, W * 0.62);
    lamp.addColorStop(0, 'rgba(255,255,255,0.13)');
    lamp.addColorStop(0.6, 'rgba(255,255,255,0)');
    lamp.addColorStop(1, 'rgba(0,0,0,0.38)');
    g.fillStyle = lamp;
    area();
    const rnd = seeded(17);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = i % 2 ? 'rgba(0,0,0,0.11)' : 'rgba(255,255,255,0.05)';
      g.fillRect(rnd() * W, rnd() * H, 0.004, 0.004);
    }
  }

  function pockets(g, table, skin) {
    const { W, H, margin: M, cushionWidth: e } = table;
    for (const p of table.pockets) {
      // Leather collar on the rail only, so the cloth shelf runs up to the fall.
      g.save();
      g.beginPath();
      g.rect(-M, -M, W + 2 * M, H + 2 * M);
      g.rect(-e, -e, W + 2 * e, H + 2 * e);
      g.clip('evenodd');
      g.beginPath();
      g.arc(p.x, p.y, p.r + 0.018, 0, Math.PI * 2);
      g.fillStyle = skin.liner;
      g.fill();
      g.lineWidth = 0.005;
      g.strokeStyle = skin.trim;
      g.stroke();
      g.restore();
      // The fall: exactly the edge over which a ball drops.
      const hole = g.createRadialGradient(p.x, p.y, p.r * 0.1, p.x, p.y, p.r);
      hole.addColorStop(0, '#000000');
      hole.addColorStop(0.8, '#050505');
      hole.addColorStop(1, '#1d1d1d');
      g.beginPath();
      g.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      g.fillStyle = hole;
      g.fill();
    }
  }

  function cushions(g, table, skin, scale) {
    for (const c of table.cushions) {
      const pts = c.points;
      const path = () => {
        g.beginPath();
        pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.closePath();
      };
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.55)';
      g.shadowBlur = 0.022 * scale;
      path();
      g.fillStyle = skin.nose;
      g.fill();
      g.restore();

      const a = pts[c.noseStart];
      const e = table.cushionWidth;
      const grad = g.createLinearGradient(a[0], a[1], a[0] + c.out[0] * e, a[1] + c.out[1] * e);
      grad.addColorStop(0, skin.nose);
      grad.addColorStop(0.28, skin.cloth);
      grad.addColorStop(1, skin.back);
      path();
      g.fillStyle = grad;
      g.fill();
      // Nose and jaws: the lines the balls actually rebound from.
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.lineWidth = 1.2 / scale;
      g.strokeStyle = 'rgba(255,255,255,0.42)';
      g.stroke();
    }
  }

  function markings(g, table, scale) {
    const { W, H, headX, footX } = table;
    const dot = (x, y, r) => {
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    };
    g.lineWidth = Math.max(0.003, 1 / scale);
    g.beginPath();
    g.moveTo(headX, 0.004);
    g.lineTo(headX, H - 0.004);
    if (table.id === 'snooker') {
      g.strokeStyle = 'rgba(245,245,230,0.42)';
      g.stroke();
      g.beginPath();
      g.arc(headX, H / 2, table.dRadius, Math.PI / 2, (Math.PI * 3) / 2);
      g.stroke();
      g.fillStyle = 'rgba(245,245,230,0.6)';
      for (const p of Object.values(CS.rules.snooker.spots())) dot(p.x, p.y, 0.006);
    } else {
      g.strokeStyle = 'rgba(245,245,230,0.15)';
      g.stroke();
      g.fillStyle = 'rgba(245,245,230,0.4)';
      dot(headX, H / 2, 0.007);
      dot(footX, H / 2, 0.007);
    }
  }

  function drawTable(g, table, skin, scale) {
    rails(g, table, skin, scale);
    cloth(g, table, skin);
    pockets(g, table, skin);
    cushions(g, table, skin, scale);
    markings(g, table, scale);
  }

  /* A cue lying along -x from the origin, tip at distance `gap`. */
  function drawCue(g, skin, gap, shadow) {
    const part = (from, to, w1, w2, fill) => {
      g.beginPath();
      g.moveTo(gap + from, -w1);
      g.lineTo(gap + to, -w2);
      g.lineTo(gap + to, w2);
      g.lineTo(gap + from, w1);
      g.closePath();
      g.fillStyle = shadow ? 'rgba(0,0,0,0.22)' : fill;
      g.fill();
    };
    const round = ([edge, mid]) => {
      const gr = g.createLinearGradient(0, -0.015, 0, 0.015);
      gr.addColorStop(0, edge);
      gr.addColorStop(0.38, mid);
      gr.addColorStop(1, edge);
      return gr;
    };
    part(0, 0.009, 0.0066, 0.0068, skin.tip);
    part(0.009, 0.035, 0.0068, 0.0072, round(skin.ferrule));
    part(0.035, 0.74, 0.0072, 0.0115, round(skin.shaft));
    part(0.74, 0.765, 0.0115, 0.0117, skin.ring);
    part(0.765, 1.02, 0.0117, 0.0132, round(skin.forearm));
    part(1.02, 1.03, 0.0132, 0.0133, skin.ring);
    part(1.03, 1.27, 0.0133, 0.0146, round(skin.wrap));
    part(1.27, 1.28, 0.0146, 0.0147, skin.ring);
    part(1.28, 1.45, 0.0147, 0.0156, round(skin.butt));
    if (shadow) return;
    if (skin.points) {
      // Decorative points running into the forearm and butt.
      for (const [from, to, w] of [[0.765, 0.93, 0.009], [1.43, 1.3, 0.011]]) {
        for (const off of [-w * 0.55, w * 0.55]) {
          g.beginPath();
          g.moveTo(gap + from, off - 0.0028);
          g.lineTo(gap + to, off);
          g.lineTo(gap + from, off + 0.0028);
          g.closePath();
          g.fillStyle = skin.points;
          g.fill();
        }
      }
    }
    if (skin.weave) {
      g.strokeStyle = 'rgba(190,200,215,0.28)';
      g.lineWidth = 0.0016;
      for (let x = 0.045; x < 1.44; x += 0.012) {
        if (x > 1.02 && x < 1.28) continue;
        const w = 0.007 + (x / 1.45) * 0.008;
        g.beginPath();
        g.moveTo(gap + x, -w);
        g.lineTo(gap + x + 0.008, w);
        g.stroke();
      }
    }
  }

  CS.draw = { table: drawTable, cue: drawCue, roundRect };
})(typeof window !== 'undefined' ? window : globalThis);
