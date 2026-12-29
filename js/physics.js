/* Billiard physics. No DOM access: the game and the AI run exactly the same
 * deterministic stepping, so the AI's predictions match what happens on screen.
 *
 * Each ball carries linear velocity (vx, vy) and spin (wx, wy, wz). Cloth friction
 * acts on the slip between the two, which gives follow, draw and stun for free. */
(function (root) {
  'use strict';
  const Pool = (root.Pool = root.Pool || {});
  const C = Pool.config;
  const { W, H, R } = C;

  /* ---------- Table geometry ---------- */

  const POCKETS = [
    { x: -5, y: -5, r: 28, hole: 30 },
    { x: W / 2, y: -18, r: 26, hole: 27 },
    { x: W + 5, y: -5, r: 28, hole: 30 },
    { x: -5, y: H + 5, r: 28, hole: 30 },
    { x: W / 2, y: H + 18, r: 26, hole: 27 },
    { x: W + 5, y: H + 5, r: 28, hole: 30 }
  ];

  // Where a player (or the AI) should send an object ball for each pocket.
  const POCKET_TARGETS = [
    { x: 8, y: 8 }, { x: W / 2, y: -3 }, { x: W - 8, y: 8 },
    { x: 8, y: H - 8 }, { x: W / 2, y: H + 3 }, { x: W - 8, y: H - 8 }
  ];

  const CORNER_JAW = { along: 0.788, out: 0.616 }; // 142 degree pocket facing
  const SIDE_JAW = { along: 0.242, out: 0.970 };   // 104 degree pocket facing

  function buildCushions() {
    const c = C.CORNER_CUT;
    const s = C.SIDE_HALF;
    // [start, end, outward normal, start jaw, end jaw]
    const rails = [
      [[c, 0], [W / 2 - s, 0], [0, -1], CORNER_JAW, SIDE_JAW],
      [[W / 2 + s, 0], [W - c, 0], [0, -1], SIDE_JAW, CORNER_JAW],
      [[c, H], [W / 2 - s, H], [0, 1], CORNER_JAW, SIDE_JAW],
      [[W / 2 + s, H], [W - c, H], [0, 1], SIDE_JAW, CORNER_JAW],
      [[0, c], [0, H - c], [-1, 0], CORNER_JAW, CORNER_JAW],
      [[W, c], [W, H - c], [1, 0], CORNER_JAW, CORNER_JAW]
    ];
    return rails.map(([a, b, out, jawA, jawB]) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      const back = (p, sign, jaw) => {
        const l = C.CUSHION_W / jaw.out;
        return [
          p[0] + (d[0] * sign * jaw.along + out[0] * jaw.out) * l,
          p[1] + (d[1] * sign * jaw.along + out[1] * jaw.out) * l
        ];
      };
      // Polygon: jaw end, nose start, nose end, jaw end.
      return [back(a, -1, jawA), a, b, back(b, 1, jawB)];
    });
  }

  const CUSHIONS = buildCushions();
  const SEGMENTS = [];
  for (const poly of CUSHIONS) {
    for (let i = 0; i < 3; i++) {
      const [ax, ay] = poly[i];
      const [bx, by] = poly[i + 1];
      SEGMENTS.push({ ax, ay, dx: bx - ax, dy: by - ay, len2: (bx - ax) ** 2 + (by - ay) ** 2 });
    }
  }

  /* ---------- Balls ---------- */

  function createBall(n, x, y) {
    return { n, x, y, vx: 0, vy: 0, wx: 0, wy: 0, wz: 0, active: true, orient: null, dirty: true };
  }

  function isBallMoving(b) {
    return b.active && (b.vx !== 0 || b.vy !== 0 || Math.abs(b.wx) > 0.05 || Math.abs(b.wy) > 0.05);
  }

  /* Rotate a 3x3 row-major orientation matrix by the angular velocity over dt. */
  function rotate(m, wx, wy, wz, dt) {
    const w = Math.hypot(wx, wy, wz);
    const angle = w * dt;
    if (angle < 1e-6) return false;
    const x = wx / w, y = wy / w, z = wz / w;
    const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
    const r00 = t * x * x + c, r01 = t * x * y - s * z, r02 = t * x * z + s * y;
    const r10 = t * x * y + s * z, r11 = t * y * y + c, r12 = t * y * z - s * x;
    const r20 = t * x * z - s * y, r21 = t * y * z + s * x, r22 = t * z * z + c;
    for (let col = 0; col < 3; col++) {
      const a = m[col], b = m[3 + col], d = m[6 + col];
      m[col] = r00 * a + r01 * b + r02 * d;
      m[3 + col] = r10 * a + r11 * b + r12 * d;
      m[6 + col] = r20 * a + r21 * b + r22 * d;
    }
    // Re-orthonormalise so rounding error never distorts the ball.
    let l = Math.hypot(m[0], m[1], m[2]);
    m[0] /= l; m[1] /= l; m[2] /= l;
    const dot = m[0] * m[3] + m[1] * m[4] + m[2] * m[5];
    m[3] -= dot * m[0]; m[4] -= dot * m[1]; m[5] -= dot * m[2];
    l = Math.hypot(m[3], m[4], m[5]);
    m[3] /= l; m[4] /= l; m[5] /= l;
    m[6] = m[1] * m[5] - m[2] * m[4];
    m[7] = m[2] * m[3] - m[0] * m[5];
    m[8] = m[0] * m[4] - m[1] * m[3];
    return true;
  }

  /* ---------- World ---------- */

  class World {
    constructor(balls) {
      this.balls = balls || [];
      this.events = [];
    }

    ball(n) {
      return this.balls.find((b) => b.n === n);
    }

    get cue() {
      return this.ball(0);
    }

    /* Copy used for look-ahead; orientation is visual only and is dropped. */
    clone() {
      return new World(this.balls.map((b) => ({ ...b, orient: null })));
    }

    isMoving() {
      return this.balls.some(isBallMoving);
    }

    stopAll() {
      for (const b of this.balls) b.vx = b.vy = b.wx = b.wy = b.wz = 0;
    }

    /* Strike the cue ball. side: + is right english. vert: + is follow, - is draw. */
    strike(angle, speed, side = 0, vert = 0) {
      const b = this.cue;
      const ax = Math.cos(angle), ay = Math.sin(angle);
      const k = (5 * speed) / (2 * R);
      b.vx = ax * speed;
      b.vy = ay * speed;
      b.wx = k * vert * ay;
      b.wy = -k * vert * ax;
      b.wz = -k * side;
    }

    /* Advance by one adaptive substep and return its length in seconds. */
    step() {
      let vmax = 0;
      for (const b of this.balls) {
        if (b.active) vmax = Math.max(vmax, Math.abs(b.vx) + Math.abs(b.vy));
      }
      const dt = Math.min(1 / 240, (R * 0.25) / Math.max(vmax, 1));

      for (const b of this.balls) {
        if (!b.active) continue;
        if (b.orient && rotate(b.orient, b.wx, b.wy, b.wz, dt)) b.dirty = true;
        this.applyCloth(b, dt);
        b.x += b.vx * dt;
        b.y += b.vy * dt;
      }
      this.collideBalls(dt);
      this.collideCushions();
      this.checkPockets();
      return dt;
    }

    applyCloth(b, dt) {
      const g = C.GRAVITY;
      if (b.wz !== 0) {
        const dec = ((5 * C.MU_SPIN * g) / (2 * R)) * dt;
        b.wz = Math.abs(b.wz) <= dec ? 0 : b.wz - Math.sign(b.wz) * dec;
      }
      if (!isBallMoving(b)) return;

      // Velocity of the ball's contact point over the cloth.
      const ux = b.vx + b.wy * R;
      const uy = b.vy - b.wx * R;
      const slip = Math.hypot(ux, uy);

      if (slip > 3.5 * C.MU_SLIDE * g * dt) {
        const nx = ux / slip, ny = uy / slip;
        const a = C.MU_SLIDE * g * dt;
        const k = (5 * a) / (2 * R);
        b.vx -= a * nx;
        b.vy -= a * ny;
        b.wx += k * ny;
        b.wy -= k * nx;
        return;
      }

      // Rolling.
      b.vx -= (2 / 7) * ux;
      b.vy -= (2 / 7) * uy;
      const speed = Math.hypot(b.vx, b.vy);
      const next = speed - (C.MU_ROLL * g + C.AIR_DRAG * speed) * dt;
      if (next <= C.STOP_SPEED) {
        b.vx = b.vy = b.wx = b.wy = 0;
        return;
      }
      b.vx *= next / speed;
      b.vy *= next / speed;
      b.wx = b.vy / R;
      b.wy = -b.vx / R;
    }

    collideBalls(dt) {
      const balls = this.balls;
      const min = 2 * R;
      for (let i = 0; i < balls.length; i++) {
        const a = balls[i];
        if (!a.active) continue;
        for (let j = i + 1; j < balls.length; j++) {
          const b = balls[j];
          if (!b.active) continue;
          let dx = b.x - a.x;
          if (dx > min || dx < -min) continue;
          let dy = b.y - a.y;
          if (dy > min || dy < -min) continue;
          let d2 = dx * dx + dy * dy;
          if (d2 >= min * min) continue;

          // Rewind to the moment of contact so cut angles are accurate.
          const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
          const qa = rvx * rvx + rvy * rvy;
          let back = 0;
          if (qa > 1e-9) {
            const qb = -2 * (dx * rvx + dy * rvy);
            const qc = d2 - min * min;
            back = Math.min(dt, Math.max(0, (-qb + Math.sqrt(qb * qb - 4 * qa * qc)) / (2 * qa)));
            a.x -= a.vx * back; a.y -= a.vy * back;
            b.x -= b.vx * back; b.y -= b.vy * back;
            dx = b.x - a.x;
            dy = b.y - a.y;
            d2 = dx * dx + dy * dy;
          }

          const d = Math.sqrt(d2) || 1e-6;
          const nx = dx / d, ny = dy / d;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const imp = (-(1 + C.BALL_RESTITUTION) * vn) / 2;
            a.vx -= imp * nx; a.vy -= imp * ny;
            b.vx += imp * nx; b.vy += imp * ny;
            this.events.push({ type: 'ball', a: a.n, b: b.n, speed: -vn, ax: a.x, bx: b.x });
          }
          a.x += a.vx * back; a.y += a.vy * back;
          b.x += b.vx * back; b.y += b.vy * back;

          const gap = Math.hypot(b.x - a.x, b.y - a.y);
          if (gap < min) {
            const push = (min - gap) / 2 + 0.001;
            const px = (b.x - a.x) / (gap || 1), py = (b.y - a.y) / (gap || 1);
            a.x -= px * push; a.y -= py * push;
            b.x += px * push; b.y += py * push;
          }
        }
      }
    }

    collideCushions() {
      const reach = R + 1;
      for (const b of this.balls) {
        if (!b.active) continue;
        if (b.x > reach && b.x < W - reach && b.y > reach && b.y < H - reach) continue;
        for (const s of SEGMENTS) {
          let t = ((b.x - s.ax) * s.dx + (b.y - s.ay) * s.dy) / s.len2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const dx = b.x - (s.ax + s.dx * t);
          const dy = b.y - (s.ay + s.dy * t);
          const d2 = dx * dx + dy * dy;
          if (d2 >= R * R || d2 === 0) continue;
          const d = Math.sqrt(d2);
          const nx = dx / d, ny = dy / d;
          b.x += nx * (R - d);
          b.y += ny * (R - d);
          const vn = b.vx * nx + b.vy * ny;
          if (vn < 0) this.bounce(b, nx, ny, vn);
        }
      }
    }

    bounce(b, nx, ny, vn) {
      const e = C.CUSHION_RESTITUTION;
      const tx = -ny, ty = nx;
      let vt = b.vx * tx + b.vy * ty;
      const dvn = -(1 + e) * vn;
      const max = C.CUSHION_FRICTION * dvn;
      // Side spin grabs the cushion and changes the rebound angle.
      let dvt = (-2 / 7) * (vt - b.wz * R);
      dvt = Math.max(-max, Math.min(max, dvt));
      vt += dvt;
      b.wz -= (5 * dvt) / (2 * R);
      const out = -e * vn;
      b.vx = nx * out + tx * vt;
      b.vy = ny * out + ty * vt;
      // The cushion also kills most of the forward roll into it.
      let rx = -b.wy * R, ry = b.wx * R;
      const rn = rx * nx + ry * ny;
      if (rn < 0) {
        rx -= 1.5 * rn * nx;
        ry -= 1.5 * rn * ny;
        b.wx = ry / R;
        b.wy = -rx / R;
      }
      this.events.push({ type: 'cushion', n: b.n, speed: -vn });
    }

    checkPockets() {
      for (const b of this.balls) {
        if (!b.active) continue;
        if (b.x > 30 && b.x < W - 30 && b.y > 30 && b.y < H - 30) continue;
        let hit = -1;
        for (let i = 0; i < POCKETS.length; i++) {
          const p = POCKETS[i];
          if ((b.x - p.x) ** 2 + (b.y - p.y) ** 2 < p.r * p.r) { hit = i; break; }
        }
        // Safety net: nothing may ever leave the table.
        if (hit < 0 && (b.x < -R || b.x > W + R || b.y < -R || b.y > H + R)) hit = nearestPocket(b.x, b.y);
        if (hit < 0) continue;
        this.events.push({
          type: 'pocket', n: b.n, pocket: hit,
          x: b.x, y: b.y, speed: Math.hypot(b.vx, b.vy)
        });
        b.active = false;
        b.vx = b.vy = b.wx = b.wy = b.wz = 0;
      }
    }

    /* First thing the cue ball would touch along `angle` (used by the aim guide). */
    castCue(angle) {
      const c = this.cue;
      const dx = Math.cos(angle), dy = Math.sin(angle);
      let best = { type: 'none', dist: 2000 };

      const circle = (px, py, rad) => {
        const ox = px - c.x, oy = py - c.y;
        const along = ox * dx + oy * dy;
        const off2 = ox * ox + oy * oy - along * along;
        if (along <= 0 || off2 >= rad * rad) return Infinity;
        return Math.max(0, along - Math.sqrt(rad * rad - off2));
      };

      for (const b of this.balls) {
        if (!b.active || b.n === 0) continue;
        const t = circle(b.x, b.y, 2 * R);
        if (t < best.dist) best = { type: 'ball', dist: t, ball: b };
      }
      for (const s of SEGMENTS) {
        const len = Math.sqrt(s.len2);
        let nx = -s.dy / len, ny = s.dx / len;
        if ((c.x - s.ax) * nx + (c.y - s.ay) * ny < 0) { nx = -nx; ny = -ny; }
        const approach = dx * nx + dy * ny;
        if (approach < -1e-9) {
          const t = ((s.ax + nx * R - c.x) * nx + (s.ay + ny * R - c.y) * ny) / approach;
          if (t >= 0 && t < best.dist) {
            const u = ((c.x + dx * t - s.ax) * s.dx + (c.y + dy * t - s.ay) * s.dy) / s.len2;
            if (u >= 0 && u <= 1) best = { type: 'cushion', dist: t, nx, ny };
          }
        }
        for (const u of [0, 1]) {
          const ex = s.ax + s.dx * u, ey = s.ay + s.dy * u;
          const t = circle(ex, ey, R);
          if (t < best.dist) {
            best = {
              type: 'cushion', dist: t,
              nx: (c.x + dx * t - ex) / R, ny: (c.y + dy * t - ey) / R
            };
          }
        }
      }
      for (const p of POCKETS) {
        const t = circle(p.x, p.y, p.r);
        if (t < best.dist) best = { type: 'pocket', dist: t };
      }
      best.x = c.x + dx * best.dist;
      best.y = c.y + dy * best.dist;
      return best;
    }

    /* Can a ball be placed here? Used for ball in hand. */
    canPlace(x, y, kitchenOnly, ignore = 0) {
      if (x < R || x > W - R || y < R || y > H - R) return false;
      if (kitchenOnly && x > C.HEAD_X) return false;
      for (const p of POCKETS) {
        if ((x - p.x) ** 2 + (y - p.y) ** 2 < (p.r + 4) ** 2) return false;
      }
      return this.balls.every(
        (b) => !b.active || b.n === ignore || (b.x - x) ** 2 + (b.y - y) ** 2 >= (2 * R + 0.3) ** 2
      );
    }

    /* Put a ball back on the foot spot, or as close behind it as possible. */
    spot(n) {
      const b = this.ball(n);
      b.vx = b.vy = b.wx = b.wy = b.wz = 0;
      let x = C.FOOT_X;
      while (x < W - R && !this.canPlace(x, H / 2, false, n)) x += 1;
      if (!this.canPlace(x, H / 2, false, n)) {
        x = C.FOOT_X;
        while (x > R && !this.canPlace(x, H / 2, false, n)) x -= 1;
      }
      b.x = x;
      b.y = H / 2;
      b.active = true;
      b.dirty = true;
    }
  }

  function nearestPocket(x, y) {
    let best = 0, bd = Infinity;
    POCKETS.forEach((p, i) => {
      const d = (x - p.x) ** 2 + (y - p.y) ** 2;
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }

  /* Standard 8-ball rack: 8 in the middle, one solid and one stripe in the back corners. */
  function createRack(random = Math.random) {
    const shuffle = (list) => {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    };
    const solids = shuffle([1, 2, 3, 4, 5, 6, 7]);
    const stripes = shuffle([9, 10, 11, 12, 13, 14, 15]);
    const corners = shuffle([solids.pop(), stripes.pop()]);
    const rest = shuffle([...solids, ...stripes]);
    const slots = new Array(15);
    slots[4] = 8;
    slots[10] = corners[0];
    slots[14] = corners[1];
    for (let i = 0; i < 15; i++) if (slots[i] === undefined) slots[i] = rest.pop();

    const balls = [createBall(0, C.HEAD_X, H / 2)];
    const gap = 2 * R + 0.15;
    let k = 0;
    for (let row = 0; row < 5; row++) {
      for (let i = 0; i <= row; i++) {
        const x = C.FOOT_X + row * gap * 0.8661 + (random() - 0.5) * 0.12;
        const y = H / 2 + (i - row / 2) * gap + (random() - 0.5) * 0.12;
        balls.push(createBall(slots[k++], x, y));
      }
    }
    return new World(balls);
  }

  Pool.table = { POCKETS, POCKET_TARGETS, CUSHIONS };
  Pool.World = World;
  Pool.createRack = createRack;
  Pool.createBall = createBall;
  Pool.powerToSpeed = (p) =>
    C.MIN_SHOT_SPEED + (C.MAX_SHOT_SPEED - C.MIN_SHOT_SPEED) * Math.pow(Math.max(0, Math.min(1, p)), 1.6);
})(typeof window !== 'undefined' ? window : globalThis);
