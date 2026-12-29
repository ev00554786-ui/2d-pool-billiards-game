/* Shot geometry: where the cue ball must go for a given idea, and how likely a
 * player with a given accuracy is to pull it off. Proposals only; every shot is
 * checked with the real physics before the computer commits to it. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  CS.ai = CS.ai || {};

  const DEG = Math.PI / 180;
  const RAILS = ['left', 'right', 'top', 'bottom'];

  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const len = (v) => Math.hypot(v.x, v.y);
  const unit = (v) => { const l = len(v) || 1; return { x: v.x / l, y: v.y / l }; };
  const dot = (a, b) => a.x * b.x + a.y * b.y;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  /* Error function (Abramowitz-Stegun), for success probabilities. */
  function erf(x) {
    const t = 1 / (1 + 0.3275911 * Math.abs(x));
    const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return x >= 0 ? y : -y;
  }
  const chance = (tolerance, sigma) => erf(tolerance / (sigma * Math.SQRT2));

  /* Can a ball travel from a to b without touching anything not in `ignore`? */
  function pathClear(world, a, b, ignore) {
    const min = (2 * world.table.R - 0.0004) ** 2;
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy || 1;
    for (const o of world.balls) {
      if (!o.active || ignore.includes(o.n)) continue;
      let t = ((o.x - a.x) * dx + (o.y - a.y) * dy) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      if ((o.x - a.x - dx * t) ** 2 + (o.y - a.y - dy * t) ** 2 < min) return false;
    }
    return true;
  }

  const inBounds = (table, p) =>
    p.x >= table.R - 0.001 && p.x <= table.W - table.R + 0.001 && p.y >= table.R - 0.001 && p.y <= table.H - table.R + 0.001;

  /* Where a moving ball must be when it strikes `object` to send it at `to`. */
  function ghost(table, object, to) {
    const d = unit(sub(to, object));
    return { x: object.x - d.x * 2 * table.R, y: object.y - d.y * 2 * table.R };
  }

  /* ---------- Cushion reflections ---------- */

  const line = (table, rail) =>
    rail === 'left' ? table.R : rail === 'right' ? table.W - table.R : rail === 'top' ? table.R : table.H - table.R;

  function mirror(table, p, rail) {
    const v = line(table, rail);
    return rail === 'left' || rail === 'right' ? { x: 2 * v - p.x, y: p.y } : { x: p.x, y: 2 * v - p.y };
  }

  /* Is this a part of the rail a ball can actually bounce from (not a pocket)? */
  function onCushion(table, rail, p) {
    const c = table.cornerTip + table.R * 0.3;
    if (rail === 'left' || rail === 'right') return p.y > c && p.y < table.H - c;
    const s = table.sideTip + table.R * 0.3;
    return p.x > c && p.x < table.W - c && Math.abs(p.x - table.W / 2) > s;
  }

  /* Mirror-method path from `from` to `to` bouncing off `rails` in order, or null. */
  function unfold(table, from, to, rails) {
    const virtual = new Array(rails.length);
    let v = to;
    for (let i = rails.length - 1; i >= 0; i--) virtual[i] = v = mirror(table, v, rails[i]);
    const points = [from];
    let at = from;
    for (let i = 0; i < rails.length; i++) {
      const rail = rails[i];
      const target = virtual[i];
      const value = line(table, rail);
      const vertical = rail === 'left' || rail === 'right';
      const span = vertical ? target.x - at.x : target.y - at.y;
      if (Math.abs(span) < 1e-6) return null;
      const t = (value - (vertical ? at.x : at.y)) / span;
      if (t <= 0.001 || t >= 0.999) return null;
      at = { x: at.x + (target.x - at.x) * t, y: at.y + (target.y - at.y) * t };
      if (!onCushion(table, rail, at)) return null;
      points.push(at);
    }
    points.push(to);
    return points;
  }

  const sequenceCache = {};
  function railSequences(n) {
    if (sequenceCache[n]) return sequenceCache[n];
    let list = [[]];
    for (let i = 0; i < n; i++) {
      list = list.flatMap((seq) => RAILS.filter((r) => r !== seq[seq.length - 1]).map((r) => [...seq, r]));
    }
    return (sequenceCache[n] = list);
  }

  const pathLength = (points) => points.slice(1).reduce((s, p, i) => s + dist(points[i], p), 0);
  const pathIsClear = (world, points, ignore) =>
    points.slice(1).every((p, i) => pathClear(world, points[i], p, ignore));

  /* ---------- Pocket tolerance ---------- */

  /* Angle by which an object ball's direction may be off and still drop. */
  function pocketTolerance(table, pocket, direction, distance) {
    const square = pocket.middle ? Math.abs(direction.y) : dot(direction, { x: pocket.axis[0], y: pocket.axis[1] });
    if (square < (pocket.middle ? 0.45 : 0.3)) return 0;
    const half = (pocket.mouth / 2 - table.R) * (pocket.middle ? square * square : 0.55 + 0.45 * square) + table.R * 0.2;
    return Math.atan2(half, distance);
  }

  /* Cue-ball angular tolerance for sending an object ball within `objectTolerance`. */
  function transmit(table, objectTolerance, cut, run) {
    return (objectTolerance * 2 * table.R * Math.max(cut, 0.04)) / Math.max(run, 2 * table.R);
  }

  /* Cue speed likely to be needed: enough to reach the pocket with some pace. */
  function speedFor(table, cueRun, objectRun, cut, cushions = 0) {
    const decel = 9.81 * table.physics.muRoll;
    const arrive = 0.55;
    const object = Math.sqrt(arrive * arrive + 2 * decel * objectRun * 1.6) * (1 + 0.28 * cushions);
    return object / Math.max(cut, 0.22) + Math.sqrt(2 * decel * cueRun) * 0.7 + 0.25;
  }

  /* ---------- Shot ideas ---------- */

  function finish(world, c) {
    const table = world.table;
    const aim = sub(c.contact, world.cue);
    c.angle = Math.atan2(aim.y, aim.x);
    c.p = chance(Math.min(c.tolerance, 0.2), c.sigma);
    c.speed = Math.min(c.speed, table.physics.maxSpeed * 0.85);
    return c;
  }

  /* The last leg of the cue ball into `contact`, and the cut it produces. */
  function cueLeg(world, from, contact, direction, maxCut) {
    if (!inBounds(world.table, contact)) return null;
    const d = sub(contact, from);
    const run = len(d);
    if (run < 1e-4) return null;
    const cut = dot(d, direction) / run;
    return cut < Math.cos(maxCut * DEG) ? null : { run, cut };
  }

  function direct(world, n, pocket, o) {
    const table = world.table;
    const cue = world.cue;
    const ball = world.ball(n);
    const run = dist(ball, pocket.aim);
    const d = unit(sub(pocket.aim, ball));
    const tolerance = pocketTolerance(table, pocket, d, run);
    if (!tolerance) return null;
    const contact = ghost(table, ball, pocket.aim);
    const leg = cueLeg(world, cue, contact, d, o.maxCut);
    if (!leg || !pathClear(world, cue, contact, [0, n]) || !pathClear(world, ball, pocket.aim, [0, n])) return null;
    return finish(world, {
      kind: 'direct', target: n, first: n, pocket: pocket.id, contact, cushions: 0, sigma: o.sigma,
      tolerance: transmit(table, tolerance, leg.cut, leg.run),
      speed: speedFor(table, leg.run, run, leg.cut)
    });
  }

  /* Object ball off one or more cushions into the pocket. */
  function bank(world, n, pocket, rails, o) {
    const table = world.table;
    const ball = world.ball(n);
    const points = unfold(table, ball, pocket.aim, rails);
    if (!points) return null;
    const last = unit(sub(points[points.length - 1], points[points.length - 2]));
    const run = pathLength(points);
    const tolerance = pocketTolerance(table, pocket, last, run);
    if (!tolerance) return null;
    const contact = ghost(table, ball, points[1]);
    const leg = cueLeg(world, world.cue, contact, unit(sub(points[1], ball)), o.maxCut - 8);
    if (!leg || !pathClear(world, world.cue, contact, [0, n]) || !pathIsClear(world, points, [0, n])) return null;
    return finish(world, {
      kind: 'bank', target: n, first: n, pocket: pocket.id, contact, cushions: rails.length, sigma: o.sigma,
      tolerance: transmit(table, tolerance, leg.cut, leg.run) * Math.pow(0.55, rails.length),
      speed: speedFor(table, leg.run, run, leg.cut, rails.length)
    });
  }

  /* Cue ball off cushions first, then a pot. */
  function kick(world, n, pocket, rails, o) {
    const table = world.table;
    const ball = world.ball(n);
    const run = dist(ball, pocket.aim);
    const d = unit(sub(pocket.aim, ball));
    const tolerance = pocketTolerance(table, pocket, d, run);
    if (!tolerance) return null;
    const contact = ghost(table, ball, pocket.aim);
    if (!inBounds(table, contact)) return null;
    const points = unfold(table, world.cue, contact, rails);
    if (!points) return null;
    const leg = cueLeg(world, points[points.length - 2], contact, d, o.maxCut - 12);
    if (!leg || !pathIsClear(world, points.slice(0, -1), [0]) ||
      !pathClear(world, points[points.length - 2], contact, [0, n]) || !pathClear(world, ball, pocket.aim, [0, n])) return null;
    const total = pathLength(points);
    const c = finish(world, {
      kind: 'kick', target: n, first: n, pocket: pocket.id, contact, cushions: rails.length, sigma: o.sigma,
      tolerance: transmit(table, tolerance, leg.cut, total) * Math.pow(0.55, rails.length),
      speed: speedFor(table, total, run, leg.cut, rails.length * 0.6)
    });
    c.angle = Math.atan2(points[1].y - world.cue.y, points[1].x - world.cue.x);
    return c;
  }

  /* Ball `a` drives ball `b` into the pocket. */
  function combo(world, a, b, pocket, o) {
    const table = world.table;
    const A = world.ball(a), B = world.ball(b);
    const run = dist(B, pocket.aim);
    const db = unit(sub(pocket.aim, B));
    const tolerance = pocketTolerance(table, pocket, db, run);
    if (!tolerance) return null;
    const meet = ghost(table, B, pocket.aim);
    const between = dist(A, meet);
    const da = unit(sub(meet, A));
    const cut2 = dot(da, db);
    if (cut2 < 0.6 || between > 0.7) return null;
    const contact = ghost(table, A, meet);
    const leg = cueLeg(world, world.cue, contact, da, o.maxCut - 15);
    if (!leg || !pathClear(world, world.cue, contact, [0, a]) || !pathClear(world, A, meet, [0, a, b]) ||
      !pathClear(world, B, pocket.aim, [0, a, b])) return null;
    return finish(world, {
      kind: 'combination', target: b, first: a, pocket: pocket.id, contact, cushions: 0, sigma: o.sigma,
      tolerance: transmit(table, transmit(table, tolerance, cut2, between), leg.cut, leg.run),
      speed: speedFor(table, leg.run, run + between * 1.4, leg.cut * cut2)
    });
  }

  /* Points on the circle (centre, r) where a line from `from` is tangent. */
  function tangents(from, centre, r) {
    const d = dist(from, centre);
    if (d <= r * 1.02) return [];
    const base = Math.atan2(from.y - centre.y, from.x - centre.x);
    const spread = Math.acos(r / d);
    return [base + spread, base - spread].map((a) => ({ x: centre.x + r * Math.cos(a), y: centre.y + r * Math.sin(a) }));
  }

  /* Cue ball glances off `a` and goes on to pot `b`. */
  function carom(world, a, b, pocket, o) {
    const table = world.table;
    const A = world.ball(a), B = world.ball(b);
    const run = dist(B, pocket.aim);
    const db = unit(sub(pocket.aim, B));
    const tolerance = pocketTolerance(table, pocket, db, run);
    if (!tolerance) return null;
    const meet = ghost(table, B, pocket.aim);
    const out = [];
    for (const x of tangents(meet, A, 2 * table.R)) {
      const d = unit(sub(x, world.cue));
      const n = unit(sub(A, x));
      const full = dot(d, n);
      const onward = sub(meet, x);
      if (full < 0.3 || full > 0.93 || dot({ x: d.x - full * n.x, y: d.y - full * n.y }, onward) <= 0) continue;
      const cut = dot(unit(onward), db);
      if (cut < Math.cos((o.maxCut - 20) * DEG) || !inBounds(table, x)) continue;
      if (!pathClear(world, world.cue, x, [0, a]) || !pathClear(world, x, meet, [0, a, b]) ||
        !pathClear(world, B, pocket.aim, [0, a, b])) continue;
      const first = dist(world.cue, x), second = len(onward);
      out.push(finish(world, {
        kind: 'carom', target: b, first: a, pocket: pocket.id, contact: x, cushions: 0, sigma: o.sigma,
        tolerance: transmit(table, transmit(table, tolerance, cut, second), full, first) * 0.6,
        speed: speedFor(table, first + second, run, cut * Math.sqrt(1 - full * full))
      }));
    }
    return out;
  }

  /* Object ball `a` glances off `b` into the pocket. */
  function kiss(world, a, b, pocket, o) {
    const table = world.table;
    const A = world.ball(a), B = world.ball(b);
    const out = [];
    for (const x of tangents(pocket.aim, B, 2 * table.R)) {
      const d = unit(sub(x, A));
      const n = unit(sub(B, x));
      const full = dot(d, n);
      const away = sub(pocket.aim, x);
      if (full < 0.15 || full > 0.9 || dot({ x: d.x - full * n.x, y: d.y - full * n.y }, away) <= 0) continue;
      const run = len(away);
      const tolerance = pocketTolerance(table, pocket, unit(away), run);
      const between = dist(A, x);
      if (!tolerance || between > 0.5) continue;
      const contact = ghost(table, A, x);
      const leg = cueLeg(world, world.cue, contact, d, o.maxCut - 20);
      if (!leg || !pathClear(world, world.cue, contact, [0, a]) || !pathClear(world, A, x, [0, a, b]) ||
        !pathClear(world, x, pocket.aim, [0, a, b])) continue;
      out.push(finish(world, {
        kind: 'kiss', target: a, first: a, pocket: pocket.id, contact, cushions: 0, sigma: o.sigma,
        tolerance: transmit(table, transmit(table, tolerance, full, between), leg.cut, leg.run) * 0.7,
        speed: speedFor(table, leg.run, run + between, leg.cut * Math.sqrt(1 - full * full))
      }));
    }
    return out;
  }

  /* Every idea for potting one of `targets` while first hitting one of `firsts`.
   * kinds: {bank: maxCushions, kick: maxCushions, combination, carom, kiss} */
  function candidates(world, targets, firsts, kinds, options) {
    const o = { maxCut: 75, sigma: 0.3 * DEG, ...options };
    const list = [];
    const add = (c) => { if (Array.isArray(c)) list.push(...c); else if (c) list.push(c); };
    const pockets = world.table.pockets;

    for (const n of targets) {
      for (const p of pockets) {
        if (firsts.includes(n)) {
          add(direct(world, n, p, o));
          for (let k = 1; k <= (kinds.bank || 0); k++) {
            for (const rails of railSequences(k)) add(bank(world, n, p, rails, o));
          }
          for (let k = 1; k <= (kinds.kick || 0); k++) {
            for (const rails of railSequences(k)) add(kick(world, n, p, rails, o));
          }
        }
        for (const other of world.balls) {
          if (!other.active || other.n === 0 || other.n === n) continue;
          if (firsts.includes(other.n)) {
            if (kinds.combination) add(combo(world, other.n, n, p, o));
            if (kinds.carom) add(carom(world, other.n, n, p, o));
          }
          if (kinds.kiss && firsts.includes(n)) add(kiss(world, n, other.n, p, o));
        }
      }
    }
    return list.sort((a, b) => b.p - a.p);
  }

  /* Chance of the best straightforward pot available. Cheap position measure. */
  function bestChance(world, targets, sigma, maxCut = 75) {
    let best = 0;
    for (const n of targets) {
      for (const p of world.table.pockets) {
        const c = direct(world, n, p, { sigma, maxCut });
        if (c && c.p > best) best = c.p;
      }
    }
    return best;
  }

  /* Can the cue ball see at least one of these balls directly? */
  function canSee(world, balls) {
    const cue = world.cue;
    return balls.some((n) => {
      const b = world.ball(n);
      const d = dist(cue, b);
      const base = Math.atan2(b.y - cue.y, b.x - cue.x);
      const edge = Math.asin(Math.min(1, (2 * world.table.R) / d)) * 0.8;
      return [0, -edge, edge].some((e) => {
        const reach = d * Math.cos(e);
        return pathClear(world, cue, { x: cue.x + Math.cos(base + e) * reach, y: cue.y + Math.sin(base + e) * reach }, [0, n]);
      });
    });
  }

  CS.ai.geometry = { candidates, bestChance, canSee, pathClear, ghost, unfold, railSequences, chance };
})(typeof window !== 'undefined' ? window : globalThis);
