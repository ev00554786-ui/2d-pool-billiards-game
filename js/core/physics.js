/* Billiard physics, shared by the game, the aim assistance and the computer
 * opponent. No DOM access and no randomness, so a simulated shot is exactly the
 * shot that happens on screen.
 *
 * Each ball has a velocity (vx, vy) and a spin (wx, wy, wz). Cloth friction acts
 * on the slip between them (skid, then roll). Collisions are solved at their
 * exact time of impact, in order, so nothing tunnels at high speed. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  const G = 9.81;
  const STOP = 0.006;              // m/s below which a rolling ball is at rest
  const MAX_EVENTS_PER_STEP = 96;

  function createBall(n, x, y) {
    return { n, x, y, vx: 0, vy: 0, wx: 0, wy: 0, wz: 0, active: true, orient: null, dirty: true };
  }

  const isBallMoving = (b) =>
    b.active && (b.vx !== 0 || b.vy !== 0 || Math.abs(b.wx) > 0.02 || Math.abs(b.wy) > 0.02);

  /* Rotate a 3x3 row-major orientation matrix by the spin over dt (visual only). */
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

  class World {
    constructor(table, balls = []) {
      this.table = table;
      this.balls = balls;
      this.events = [];
      this.time = 0;
    }

    ball(n) {
      return this.balls.find((b) => b.n === n);
    }

    get cue() {
      return this.ball(0);
    }

    /* Copy for look-ahead. Orientation is cosmetic and is dropped. */
    clone() {
      const copy = new World(this.table, this.balls.map((b) => {
        const c = createBall(b.n, b.x, b.y);
        c.vx = b.vx; c.vy = b.vy; c.wx = b.wx; c.wy = b.wy; c.wz = b.wz;
        c.active = b.active;
        return c;
      }));
      return copy;
    }

    isMoving() {
      for (const b of this.balls) if (isBallMoving(b)) return true;
      return false;
    }

    stopAll() {
      for (const b of this.balls) b.vx = b.vy = b.wx = b.wy = b.wz = 0;
    }

    /* Strike the cue ball. side: + is right english; vert: + follow, - draw.
     * Both are the tip offset from centre in ball radii. */
    strike(angle, speed, side = 0, vert = 0) {
      const b = this.cue;
      const R = this.table.R;
      const actual = angle - side * this.table.physics.squirt; // english deflects the cue ball
      const ax = Math.cos(actual), ay = Math.sin(actual);
      const k = (5 * speed) / (2 * R);
      b.vx = ax * speed;
      b.vy = ay * speed;
      b.wx = k * vert * ay;
      b.wy = -k * vert * ax;
      b.wz = -k * side;
    }

    /* Advance by one step and return its length in seconds. */
    step() {
      let vmax = 0;
      for (const b of this.balls) {
        if (b.active) vmax = Math.max(vmax, Math.abs(b.vx) + Math.abs(b.vy));
      }
      const dt = vmax > 0.6 ? 1 / 240 : 1 / 120;

      for (const b of this.balls) {
        if (!b.active) continue;
        if (b.orient && rotate(b.orient, b.wx, b.wy, b.wz, dt)) b.dirty = true;
        this.applyCloth(b, dt);
      }
      this.advance(dt);
      this.time += dt;
      return dt;
    }

    applyCloth(b, dt) {
      const P = this.table.physics;
      const R = this.table.R;
      if (b.wz !== 0) {
        const dec = P.spinDecel * dt;
        b.wz = Math.abs(b.wz) <= dec ? 0 : b.wz - Math.sign(b.wz) * dec;
      }
      if (!isBallMoving(b)) return;

      // Velocity of the ball's contact point over the cloth.
      const ux = b.vx + b.wy * R;
      const uy = b.vy - b.wx * R;
      const slip = Math.hypot(ux, uy);
      const a = P.muSlide * G * dt;

      if (slip > 3.5 * a) {
        const nx = ux / slip, ny = uy / slip;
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
      const next = speed - P.muRoll * G * dt;
      if (next <= STOP) {
        b.vx = b.vy = b.wx = b.wy = 0;
        return;
      }
      b.vx *= next / speed;
      b.vy *= next / speed;
      b.wx = b.vy / R;
      b.wy = -b.vx / R;
    }

    /* Move every ball for dt, resolving collisions in the order they happen. */
    advance(dt) {
      let remaining = dt;
      for (let i = 0; i < MAX_EVENTS_PER_STEP && remaining > 1e-9; i++) {
        const hit = this.nextImpact(remaining);
        const t = hit ? hit.t : remaining;
        this.move(t);
        remaining -= t;
        if (!hit) break;
        if (!hit.a.active || (hit.b && !hit.b.active)) continue;
        if (hit.b) this.collideBalls(hit.a, hit.b);
        else this.collideCushion(hit.a, hit.nx, hit.ny, hit.jaw);
      }
      if (remaining > 1e-9) this.move(remaining);
      this.separate();
    }

    move(t) {
      const { W, H, R, pockets } = this.table;
      const reach = 0.11;
      for (const b of this.balls) {
        if (!b.active || (b.vx === 0 && b.vy === 0)) continue;
        const x0 = b.x, y0 = b.y;
        b.x += b.vx * t;
        b.y += b.vy * t;
        if (b.x > reach && b.x < W - reach && b.y > reach && b.y < H - reach) continue;

        // Did the centre cross a slate edge anywhere along this movement?
        const dx = b.x - x0, dy = b.y - y0;
        const len2 = dx * dx + dy * dy;
        let into = null;
        for (const p of pockets) {
          let s = len2 > 0 ? ((p.x - x0) * dx + (p.y - y0) * dy) / len2 : 0;
          s = s < 0 ? 0 : s > 1 ? 1 : s;
          if ((x0 + dx * s - p.x) ** 2 + (y0 + dy * s - p.y) ** 2 < p.r * p.r) { into = p; break; }
        }
        // Safety net: nothing may ever leave the table.
        if (!into && (b.x < -R || b.x > W + R || b.y < -R || b.y > H + R)) into = this.nearestPocket(b.x, b.y);
        if (into) this.sink(b, into);
      }
    }

    sink(b, pocket) {
      this.events.push({
        type: 'pocket', n: b.n, pocket: pocket.id,
        x: b.x, y: b.y, speed: Math.hypot(b.vx, b.vy)
      });
      b.active = false;
      b.vx = b.vy = b.wx = b.wy = b.wz = 0;
    }

    nearestPocket(x, y) {
      let best = null, bd = Infinity;
      for (const p of this.table.pockets) {
        const d = (x - p.x) ** 2 + (y - p.y) ** 2;
        if (d < bd) { bd = d; best = p; }
      }
      return best;
    }

    /* Earliest collision within `limit` seconds, or null. */
    nextImpact(limit) {
      const { W, H, R, segments } = this.table;
      const balls = this.balls;
      const D = 2 * R, D2 = D * D;
      let best = null;
      let tBest = limit;

      for (let i = 0; i < balls.length; i++) {
        const a = balls[i];
        if (!a.active) continue;
        const aMoving = a.vx !== 0 || a.vy !== 0;
        for (let j = i + 1; j < balls.length; j++) {
          const b = balls[j];
          if (!b.active) continue;
          if (!aMoving && b.vx === 0 && b.vy === 0) continue;
          const px = b.x - a.x, py = b.y - a.y;
          const vx = b.vx - a.vx, vy = b.vy - a.vy;
          const approach = px * vx + py * vy;
          if (approach >= -1e-9) continue;
          const c = px * px + py * py - D2;
          let t = 0;
          if (c > 0) {
            const q = vx * vx + vy * vy;
            const disc = approach * approach - q * c;
            if (disc < 0) continue;
            t = (-approach - Math.sqrt(disc)) / q;
          }
          if (t <= tBest) { tBest = t; best = { t, a, b }; }
        }
      }

      for (const b of balls) {
        if (!b.active || (b.vx === 0 && b.vy === 0)) continue;
        const rx = R + Math.abs(b.vx) * limit + 0.005;
        const ry = R + Math.abs(b.vy) * limit + 0.005;
        if (b.x > rx && b.x < W - rx && b.y > ry && b.y < H - ry) continue;
        for (const s of segments) {
          // Flat part of the segment.
          let nx = -s.uy, ny = s.ux;
          let dist = (b.x - s.ax) * nx + (b.y - s.ay) * ny;
          if (dist < 0) { dist = -dist; nx = -nx; ny = -ny; }
          const vn = b.vx * nx + b.vy * ny;
          if (vn < -1e-9) {
            const t = dist > R ? (dist - R) / -vn : 0;
            if (t <= tBest) {
              const u = (b.x + b.vx * t - s.ax) * s.ux + (b.y + b.vy * t - s.ay) * s.uy;
              if (u >= 0 && u <= s.len) { tBest = t; best = { t, a: b, b: null, nx, ny, jaw: s.jaw }; }
            }
          }
          // Its two end points.
          for (let e = 0; e < 2; e++) {
            const px = b.x - (e ? s.bx : s.ax), py = b.y - (e ? s.by : s.ay);
            const approach = px * b.vx + py * b.vy;
            if (approach >= -1e-9) continue;
            const c = px * px + py * py - R * R;
            let t = 0;
            if (c > 0) {
              const q = b.vx * b.vx + b.vy * b.vy;
              const disc = approach * approach - q * c;
              if (disc < 0) continue;
              t = (-approach - Math.sqrt(disc)) / q;
            }
            if (t <= tBest) {
              const hx = px + b.vx * t, hy = py + b.vy * t;
              const d = Math.hypot(hx, hy) || 1;
              tBest = t;
              best = { t, a: b, b: null, nx: hx / d, ny: hy / d, jaw: true }; // tips are jaw
            }
          }
        }
      }
      return best;
    }

    collideBalls(a, b) {
      const P = this.table.physics;
      const R = this.table.R;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1e-9;
      const nx = dx / d, ny = dy / d;
      const vn = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
      if (vn <= 0) return;

      // Slip between the two surfaces at the contact point, spin included.
      let ux = a.vx - b.vx - R * (a.wz + b.wz) * ny - vn * nx;
      let uy = a.vy - b.vy + R * (a.wz + b.wz) * nx - vn * ny;
      let uz = R * ((a.wx + b.wx) * ny - (a.wy + b.wy) * nx);
      const slip = Math.sqrt(ux * ux + uy * uy + uz * uz);

      const jn = ((1 + P.ballRestitution) * vn) / 2;
      a.vx -= jn * nx; a.vy -= jn * ny;
      b.vx += jn * nx; b.vy += jn * ny;

      if (slip > 1e-6) {
        // Friction between balls: throws the object ball and transfers spin.
        const mu = 0.00995 + 0.108 * Math.exp(-1.088 * slip);
        const jt = Math.min(mu * jn, slip / 7);
        ux /= slip; uy /= slip; uz /= slip;
        a.vx -= jt * ux; a.vy -= jt * uy;
        b.vx += jt * ux; b.vy += jt * uy;
        const k = (5 * jt) / (2 * R);
        const wx = -k * (ny * uz);
        const wy = -k * (-nx * uz);
        const wz = -k * (nx * uy - ny * ux);
        a.wx += wx; a.wy += wy; a.wz += wz;
        b.wx += wx; b.wy += wy; b.wz += wz;
      }
      this.events.push({
        type: 'ball', a: a.n, b: b.n, speed: vn,
        ax: a.x, ay: a.y, bx: b.x, by: b.y
      });
    }

    /* (nx, ny) points from the cushion into the ball. The nose strikes above the
     * ball's centre, which couples side spin and roll into the rebound. */
    collideCushion(b, nx, ny, jaw) {
      const P = this.table.physics;
      const R = this.table.R;
      const vn = b.vx * nx + b.vy * ny;
      if (vn >= 0) return;
      const speed = -vn;
      const base = jaw ? P.jawRestitution : P.cushionRestitution;
      const e = Math.max(0.55, base - 0.022 * speed); // hard hits lose more
      const s = P.noseSin, c = Math.sqrt(1 - s * s);

      const Nx = c * nx, Ny = c * ny, Nz = s;
      const rx = -R * Nx, ry = -R * Ny, rz = -R * Nz;
      let ux = b.vx + b.wy * rz - b.wz * ry;
      let uy = b.vy + b.wz * rx - b.wx * rz;
      let uz = b.wx * ry - b.wy * rx;
      const un = ux * Nx + uy * Ny + uz * Nz;
      ux -= un * Nx; uy -= un * Ny; uz -= un * Nz;
      const slip = Math.sqrt(ux * ux + uy * uy + uz * uz);

      const horizontal = (1 + e) * speed;
      b.vx += horizontal * nx;
      b.vy += horizontal * ny;

      if (slip > 1e-6) {
        const jt = Math.min(P.cushionFriction * (horizontal / c), (2 / 7) * slip);
        const jx = (-jt * ux) / slip, jy = (-jt * uy) / slip, jz = (-jt * uz) / slip;
        b.vx += jx;
        b.vy += jy;
        const k = 5 / (2 * R * R);
        b.wx += k * (ry * jz - rz * jy);
        b.wy += k * (rz * jx - rx * jz);
        b.wz += k * (rx * jy - ry * jx);
      }
      this.events.push({ type: 'cushion', n: b.n, speed, jaw, x: b.x, y: b.y });
    }

    /* Remove any leftover overlap from simultaneous contacts. */
    separate() {
      const { R } = this.table;
      const balls = this.balls;
      const D = 2 * R;
      for (let i = 0; i < balls.length; i++) {
        const a = balls[i];
        if (!a.active) continue;
        for (let j = i + 1; j < balls.length; j++) {
          const b = balls[j];
          if (!b.active) continue;
          const dx = b.x - a.x, dy = b.y - a.y;
          if (dx > D || dx < -D || dy > D || dy < -D) continue;
          const d = Math.hypot(dx, dy);
          if (d >= D - 1e-7 || d === 0) continue;
          const push = (D - d) / 2 + 1e-7;
          a.x -= (dx / d) * push; a.y -= (dy / d) * push;
          b.x += (dx / d) * push; b.y += (dy / d) * push;
        }
      }
    }

    /* Run the shot to rest, handing each event to `onEvent`. */
    run(onEvent, limit = 40) {
      let t = 0;
      while (t < limit && this.isMoving()) {
        t += this.step();
        if (this.events.length) {
          if (onEvent) for (const ev of this.events) onEvent(ev, t);
          this.events.length = 0;
        }
      }
      return t;
    }

    /* First thing the cue ball would touch travelling straight along `angle`. */
    castCue(angle) {
      return this.cast(this.cue.x, this.cue.y, angle, [0]);
    }

    /* The same for any ball position; balls listed in `ignore` are not obstacles. */
    cast(x, y, angle, ignore) {
      const { R, segments, pockets } = this.table;
      const c = { x, y };
      const dx = Math.cos(angle), dy = Math.sin(angle);
      let best = { type: 'none', dist: 6 };

      const circle = (px, py, rad) => {
        const ox = px - c.x, oy = py - c.y;
        const along = ox * dx + oy * dy;
        const off2 = ox * ox + oy * oy - along * along;
        if (along <= 0 || off2 >= rad * rad) return Infinity;
        return Math.max(0, along - Math.sqrt(rad * rad - off2));
      };

      for (const b of this.balls) {
        if (!b.active || ignore.includes(b.n)) continue;
        const t = circle(b.x, b.y, 2 * R);
        if (t < best.dist) best = { type: 'ball', dist: t, ball: b };
      }
      for (const s of segments) {
        let nx = -s.uy, ny = s.ux;
        if ((c.x - s.ax) * nx + (c.y - s.ay) * ny < 0) { nx = -nx; ny = -ny; }
        const approach = dx * nx + dy * ny;
        if (approach < -1e-9) {
          const t = ((s.ax + nx * R - c.x) * nx + (s.ay + ny * R - c.y) * ny) / approach;
          if (t >= 0 && t < best.dist) {
            const u = (c.x + dx * t - s.ax) * s.ux + (c.y + dy * t - s.ay) * s.uy;
            if (u >= 0 && u <= s.len) best = { type: 'cushion', dist: t, nx, ny };
          }
        }
        for (const [ex, ey] of [[s.ax, s.ay], [s.bx, s.by]]) {
          const t = circle(ex, ey, R);
          if (t < best.dist) {
            best = { type: 'cushion', dist: t, nx: (c.x + dx * t - ex) / R, ny: (c.y + dy * t - ey) / R };
          }
        }
      }
      for (const p of pockets) {
        const t = circle(p.x, p.y, p.r);
        if (t < best.dist) best = { type: 'pocket', dist: t, pocket: p.id };
      }
      best.x = c.x + dx * best.dist;
      best.y = c.y + dy * best.dist;
      return best;
    }

    /* May a ball be placed here? zone: 'any', 'kitchen' or 'd'. */
    canPlace(x, y, zone = 'any', ignore = 0) {
      const t = this.table;
      const R = t.R;
      if (x < R || x > t.W - R || y < R || y > t.H - R) return false;
      if (zone === 'kitchen' && x > t.headX) return false;
      if (zone === 'd' && (x > t.headX + 1e-9 || Math.hypot(x - t.headX, y - t.H / 2) > t.dRadius + 1e-9)) return false;
      for (const p of t.pockets) {
        if ((x - p.x) ** 2 + (y - p.y) ** 2 < (p.r + 0.004) ** 2) return false;
      }
      return this.balls.every(
        (b) => !b.active || b.n === ignore || (b.x - x) ** 2 + (b.y - y) ** 2 >= (2 * R + 0.0002) ** 2
      );
    }

    /* Nearest legal position to (x, y), searching outwards. */
    findPlace(x, y, zone = 'any', ignore = 0) {
      const R = this.table.R;
      if (this.canPlace(x, y, zone, ignore)) return { x, y };
      for (let ring = 1; ring < 200; ring++) {
        const d = ring * R * 0.25;
        for (let k = 0; k < 24; k++) {
          const a = Math.PI + (k / 24) * Math.PI * 2;
          const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
          if (this.canPlace(px, py, zone, ignore)) return { x: px, y: py };
        }
      }
      return { x, y };
    }

    place(n, pos) {
      const b = this.ball(n);
      b.vx = b.vy = b.wx = b.wy = b.wz = 0;
      b.x = pos.x;
      b.y = pos.y;
      b.active = true;
      b.dirty = true;
    }
  }

  const powerToSpeed = (table, p) => {
    const { minSpeed, maxSpeed } = table.physics;
    return minSpeed + (maxSpeed - minSpeed) * Math.pow(Math.max(0, Math.min(1, p)), 1.8);
  };
  const speedToPower = (table, v) => {
    const { minSpeed, maxSpeed } = table.physics;
    return Math.pow(Math.max(0, Math.min(1, (v - minSpeed) / (maxSpeed - minSpeed))), 1 / 1.8);
  };

  // A stroke still rolling after MAX_ROLL_TIME seconds is stopped where it is.
  Object.assign(CS, { World, createBall, isBallMoving, powerToSpeed, speedToPower, MAX_TIP_OFFSET: 0.5, MAX_ROLL_TIME: 60 });
})(typeof window !== 'undefined' ? window : globalThis);
