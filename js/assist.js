/* Aiming assistance. Returns lines and marks in table coordinates.
 *   standard   - aim line, ghost ball, object ball and cue ball directions
 *   extended   - long lines that follow the cushions
 *   trajectory - the shot played out with the real physics */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});

  const WHITE = 'rgba(255,255,255,0.78)';
  const FAINT = 'rgba(255,255,255,0.42)';
  const OBJECT = '#ffd166';
  const TANGENT = 'rgba(150,215,255,0.9)';
  const BAD = '#ff6b6b';

  /* A straight line that bounces off cushions, as a list of points. */
  function bounce(world, x, y, angle, ignore, bounces, length) {
    const points = [[x, y]];
    let end = null;
    for (let i = 0; i <= bounces && length > 0; i++) {
      const hit = world.cast(x, y, angle, ignore);
      const run = Math.min(hit.dist, length);
      x += Math.cos(angle) * run;
      y += Math.sin(angle) * run;
      length -= run;
      points.push([x, y]);
      end = run < hit.dist ? { type: 'none' } : hit;
      if (end.type !== 'cushion' || i === bounces) break;
      const dx = Math.cos(angle), dy = Math.sin(angle);
      const k = 1.85 * (dx * hit.nx + dy * hit.ny);
      angle = Math.atan2(dy - k * hit.ny, dx - k * hit.nx);
      // Step off the cushion so it is not found again.
      x += hit.nx * 0.0005;
      y += hit.ny * 0.0005;
    }
    return { points, end };
  }

  function geometric(world, aim, extended, legal) {
    const lines = [];
    const marks = [];
    const R = world.table.R;
    const cue = world.cue;
    const dx = Math.cos(aim.angle), dy = Math.sin(aim.angle);
    const start = [cue.x + dx * (R + 0.006), cue.y + dy * (R + 0.006)];

    const path = bounce(world, cue.x, cue.y, aim.angle, [0], extended ? 3 : 0, extended ? 5 : 8);
    lines.push({ points: [start, ...path.points.slice(1)], color: WHITE, width: 1.6, dash: [8, 6] });
    const hit = path.end;
    const [hx, hy] = path.points[path.points.length - 1];
    const bad = hit.type === 'ball' && legal && !legal.includes(hit.ball.n);
    marks.push({ x: hx, y: hy, color: bad ? BAD : WHITE, cross: bad });

    if (hit.type === 'ball' && !bad) {
      const b = hit.ball;
      const [px, py] = path.points[path.points.length - 2];
      const inLength = Math.hypot(hx - px, hy - py) || 1;
      const ix = path.points.length > 2 || inLength > 0.001 ? (hx - px) / inLength : dx;
      const iy = path.points.length > 2 || inLength > 0.001 ? (hy - py) / inLength : dy;
      const d = Math.hypot(b.x - hx, b.y - hy) || 1;
      const nx = (b.x - hx) / d, ny = (b.y - hy) / d;
      const cos = Math.max(0, ix * nx + iy * ny);
      const from = [b.x + nx * R, b.y + ny * R];
      if (extended) {
        const object = bounce(world, b.x, b.y, Math.atan2(ny, nx), [0, b.n], 2, 0.5 + 3 * cos);
        lines.push({ points: [from, ...object.points.slice(1)], color: OBJECT, width: 2 });
      } else {
        const l = R + 0.07 + 0.28 * cos;
        lines.push({ points: [from, [b.x + nx * l, b.y + ny * l]], color: OBJECT, width: 2 });
      }
      const tx = ix - cos * nx, ty = iy - cos * ny;
      const sin = Math.hypot(tx, ty);
      if (sin > 0.04) {
        const a = [hx + (tx / sin) * R, hy + (ty / sin) * R];
        if (extended) {
          const after = bounce(world, hx, hy, Math.atan2(ty, tx), [0, b.n], 1, 1.6 * sin);
          lines.push({ points: [a, ...after.points.slice(1)], color: TANGENT, width: 1.6 });
        } else {
          const l = R + 0.19 * sin;
          lines.push({ points: [a, [hx + (tx / sin) * l, hy + (ty / sin) * l]], color: TANGENT, width: 1.6 });
        }
      }
    } else if (hit.type === 'cushion' && !extended) {
      const k = 1.85 * (dx * hit.nx + dy * hit.ny);
      let rx = dx - k * hit.nx, ry = dy - k * hit.ny;
      const l = Math.hypot(rx, ry) || 1;
      rx /= l; ry /= l;
      lines.push({ points: [[hx + rx * R, hy + ry * R], [hx + rx * 0.2, hy + ry * 0.2]], color: FAINT, width: 1.6, dash: [5, 5] });
    }
    return { lines, marks };
  }

  /* Run the actual shot on a copy of the table and trace what moves. */
  function simulated(world, aim) {
    const w = world.clone();
    const tracks = new Map(w.balls.filter((b) => b.active).map((b) => [b.n, [[b.x, b.y]]]));
    const sunk = [];
    let first = null;
    w.strike(aim.angle, CS.powerToSpeed(w.table, aim.power), aim.side, aim.vert);
    let since = 0;
    for (let t = 0; t <= CS.MAX_ROLL_TIME && w.isMoving(); ) {
      const dt = w.step();
      t += dt;
      since += dt;
      const sample = since >= 1 / 30 || w.events.length;
      for (const ev of w.events) {
        if (ev.type === 'ball' && first === null && (ev.a === 0 || ev.b === 0)) first = ev.a || ev.b;
        if (ev.type === 'pocket') {
          sunk.push(ev);
          tracks.get(ev.n).push([ev.x, ev.y]);
        }
      }
      w.events.length = 0;
      if (!sample) continue;
      since = 0;
      for (const b of w.balls) {
        if (!b.active) continue;
        const track = tracks.get(b.n);
        const last = track[track.length - 1];
        if (Math.hypot(b.x - last[0], b.y - last[1]) > 0.004) track.push([b.x, b.y]);
      }
    }
    const lines = [];
    const marks = [];
    for (const b of w.balls) {
      const track = tracks.get(b.n);
      if (!track) continue;
      if (b.active) {
        const last = track[track.length - 1];
        if (Math.hypot(b.x - last[0], b.y - last[1]) > 0.001) track.push([b.x, b.y]);
      }
      if (track.length < 2) continue;
      const color = b.n === 0 ? WHITE : b.n === first ? OBJECT : 'rgba(255,255,255,0.24)';
      lines.push({ points: track, color, width: b.n === 0 || b.n === first ? 2 : 1.2, dash: b.n === 0 ? [8, 5] : null });
      if (b.active && (b.n === 0 || b.n === first)) marks.push({ x: b.x, y: b.y, color });
    }
    for (const ev of sunk) marks.push({ x: ev.x, y: ev.y, color: ev.n === 0 ? BAD : OBJECT, cross: ev.n === 0 });
    return { lines, marks };
  }

  let cacheKey = '';
  let cacheValue = null;

  function guide(world, aim, mode, legal) {
    if (mode === 'off' || !world.cue.active) return null;
    if (mode !== 'trajectory') return geometric(world, aim, mode === 'extended', legal);
    const balls = world.balls.reduce((s, b) => s + (b.active ? b.x * (b.n + 1) + b.y * (b.n + 7) : 0), 0);
    const key = [world.table.id, balls.toFixed(5), aim.angle.toFixed(5), aim.power.toFixed(5), aim.side.toFixed(5), aim.vert.toFixed(5)].join();
    if (key !== cacheKey) {
      cacheKey = key;
      cacheValue = simulated(world, aim);
    }
    return cacheValue;
  }

  CS.assist = { guide, MODES: ['off', 'standard', 'extended', 'trajectory'] };
})(typeof window !== 'undefined' ? window : globalThis);
