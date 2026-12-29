// Table geometry, pocket behaviour and ball physics. Run: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { CS, layout, run, seeded } = require('./helpers.js');

const { tables, pocketName, INCH } = CS;
const pool = tables.pool;
const snooker = tables.snooker;
const KINDS = ['pool', 'snooker'];

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pocketed = (events, n) => events.find((e) => e.type === 'pocket' && e.n === n);

/* Send ball `n` from (x, y) towards a point at `speed`, with the cue ball out of the way. */
function roll(kind, x, y, tx, ty, speed) {
  const w = layout(kind, [1, x, y]);
  const b = w.ball(1);
  const d = Math.hypot(tx - x, ty - y);
  b.vx = ((tx - x) / d) * speed;
  b.vy = ((ty - y) / d) * speed;
  const { events } = run(w);
  return { world: w, events, drop: pocketed(events, 1) };
}

/* ---------- Pocket identity ---------- */

test('all six pockets have fixed ids in the same places on both tables', () => {
  for (const kind of KINDS) {
    const t = tables[kind];
    assert.deepEqual(t.pockets.map((p) => p.id), [0, 1, 2, 3, 4, 5]);
    const grid = t.pockets.map((p) => [Math.round(p.x / (t.W / 2)) + 0, Math.round(p.y / t.H) + 0]);
    assert.deepEqual(grid, [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]]);
  }
});

test('pocket names follow the screen on a flat and on an upright table', () => {
  // Flat: screen = (x, y). Upright: screen = (y, -x). Name must match the screen quadrant.
  for (const upright of [false, true]) {
    for (const p of pool.pockets) {
      const sx = upright ? p.y - pool.H / 2 : p.x - pool.W / 2;
      const sy = upright ? -(p.x - pool.W / 2) : p.y - pool.H / 2;
      const name = pocketName(p.id, upright);
      assert.ok(name.startsWith(Math.abs(sy) < 0.1 ? 'middle' : sy < 0 ? 'top' : 'bottom'), `${p.id} ${name}`);
      assert.ok(name.endsWith(Math.abs(sx) < 0.1 ? 'middle' : sx < 0 ? 'left' : 'right'), `${p.id} ${name}`);
    }
  }
});

/* ---------- WPA geometry ---------- */

test('pool pockets match the WPA mouth, facing angle and shelf specification', () => {
  assert.ok(Math.abs(pool.W - 100 * INCH) < 1e-9 && Math.abs(pool.H - 50 * INCH) < 1e-9);
  assert.ok(Math.abs(2 * pool.R - 2.25 * INCH) < 1e-9);

  // Mouth = gap between the cushion tips, measured on the built geometry.
  const [top1, top2, , , left] = pool.cushions;
  const tip = (c, end) => c.points[end ? c.noseEnd : c.noseStart];
  const corner = dist(tip(top1, false), tip(left, false)) / INCH;
  const side = dist(tip(top1, true), tip(top2, false)) / INCH;
  assert.ok(corner >= 4.5 && corner <= 4.625, `corner ${corner}`);
  assert.ok(side >= 5 && side <= 5.125, `side ${side}`);
  assert.ok(side > corner);

  // Facing angle between the nose line and the jaw: 142 degrees corner, 104 side.
  const angle = (a, b, c) => {
    const u = [a[0] - b[0], a[1] - b[1]], v = [c[0] - b[0], c[1] - b[1]];
    return (Math.acos((u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v))) * 180) / Math.PI;
  };
  const p = top1.points;
  assert.ok(Math.abs(angle(p[top1.noseEnd], p[top1.noseStart], p[top1.noseStart - 1]) - 142) <= 1);
  assert.ok(Math.abs(angle(p[top1.noseStart], p[top1.noseEnd], p[top1.noseEnd + 1]) - 104) <= 1);

  // Shelf: how far the slate edge lies beyond the mouth line.
  for (const pocket of pool.pockets) {
    let depth;
    if (pocket.middle) depth = Math.abs(pocket.y - (pocket.y < 0 ? 0 : pool.H)) - pocket.r;
    else {
      const cx = pocket.x < 0 ? 0 : pool.W, cy = pocket.y < 0 ? 0 : pool.H;
      const centreOut = Math.hypot(pocket.x - cx, pocket.y - cy);
      depth = pocket.mouth / 2 + centreOut - pocket.r;
    }
    const inches = depth / INCH;
    if (pocket.middle) assert.ok(inches >= 0 && inches <= 0.375, `side shelf ${inches}`);
    else assert.ok(inches >= 1 && inches <= 2.25, `corner shelf ${inches}`);
  }
});

test('snooker table has championship proportions and tighter pockets', () => {
  assert.equal(snooker.W, 3.569);
  assert.equal(snooker.H, 1.778);
  assert.equal(snooker.R, 0.02625);
  assert.ok(snooker.corner.mouth / (2 * snooker.R) < pool.corner.mouth / (2 * pool.R), 'relative to the ball');
});

/* ---------- Pockets accept what they should ---------- */

for (const kind of KINDS) {
  const t = tables[kind];
  for (const pocket of t.pockets) {
    test(`${kind}: balls aimed into pocket ${pocket.id} (${pocketName(pocket.id)}) drop there`, () => {
      const start = [t.W / 2 + (pocket.aim.x - t.W / 2) * 0.45, t.H / 2 + (pocket.aim.y - t.H / 2) * 0.45];
      if (pocket.middle) start[0] = pocket.aim.x + 0.12;
      for (const speed of [0.9, 2, 4.5]) {
        const { drop } = roll(kind, start[0], start[1], pocket.aim.x, pocket.aim.y, speed);
        assert.ok(drop, `missed at ${speed} m/s`);
        assert.equal(drop.pocket, pocket.id);
      }
    });
  }

  test(`${kind}: a ball running along a rail passes the side pocket and drops in the corner`, () => {
    for (const speed of [1, 1.8, 3]) {
      const { events, drop } = roll(kind, t.W - 0.9, t.R + 0.0001, t.W, t.R + 0.0001, speed);
      assert.equal(events.find((e) => e.type === 'pocket')?.pocket, 2, `speed ${speed}: ${drop?.pocket}`);
    }
  });

  test(`${kind}: a ball crossing in front of a pocket mouth stays on the table`, () => {
    // Parallel to the mouth of the top-right corner, a ball's width outside it.
    const d = t.pockets[2].mouth / 2 + 2 * t.R;
    const c = [t.W - d / Math.SQRT2, d / Math.SQRT2];
    for (const speed of [0.6, 1.5]) {
      const { events } = roll(kind, c[0] - 0.05, c[1] - 0.05, c[0], c[1], speed);
      const first = events[0];
      assert.ok(!first || first.type !== 'pocket', 'did not drop on the way past');
    }
    // And a ball passing a side pocket one diameter from the rail.
    const { events } = roll(kind, t.W / 2 - 0.4, 2 * t.R, t.W / 2 + 0.4, 2 * t.R, 1.2);
    assert.notEqual(events[0]?.pocket, 1);
  });
}

/* ---------- Jaws ---------- */

/* Roll at a pocket with the line of travel offset sideways by `offset` at the mouth. */
function intoCorner(offset, speed) {
  const target = pool.pockets[2].aim;
  const n = [Math.SQRT1_2, Math.SQRT1_2]; // across the pocket axis
  const tx = target.x + n[0] * offset, ty = target.y + n[1] * offset;
  return roll('pool', tx - 0.5, ty + 0.5, tx, ty, speed);
}

test('jaws deflect and reject balls that are not hit cleanly', () => {
  const clearance = pool.corner.mouth / 2 - pool.R; // centre line room each side
  assert.equal(intoCorner(0, 3).drop?.pocket, 2);
  assert.equal(intoCorner(clearance * 0.5, 3).drop?.pocket, 2);
  const rattled = intoCorner(clearance + pool.R * 0.7, 3);
  assert.ok(rattled.events.some((e) => e.type === 'cushion' && e.jaw), 'clipped a jaw');
  const first = rattled.events.find((e) => e.type === 'pocket');
  assert.ok(!first || rattled.events.indexOf(first) > 0, 'deflected before anything else');
  assert.notEqual(first?.pocket, 2, 'and did not stay in this pocket');
});

test('the side pocket rejects balls arriving almost parallel to the rail', () => {
  const p = pool.pockets[1];
  for (const speed of [1.5, 3]) {
    const { events } = roll('pool', p.aim.x - 0.6, 0.6 * Math.tan((14 * Math.PI) / 180), p.aim.x, 0, speed);
    assert.notEqual(events.find((e) => e.type === 'pocket')?.pocket, 1, `speed ${speed}`);
  }
});

test('professional pockets have a far narrower target than arcade pockets', () => {
  // Widest sideways miss at the mouth that still drops, in ball radii.
  let widest = 0;
  for (let k = 0; k <= 30; k++) {
    const offset = (k / 10) * pool.R;
    const out = intoCorner(offset, 2.5);
    if (out.events[0]?.type === 'pocket' || (out.drop?.pocket === 2 && out.events.length <= 3)) widest = k / 10;
  }
  const clearance = (pool.corner.mouth / 2 - pool.R) / pool.R;
  assert.ok(widest >= clearance * 0.8, `too tight: ${widest}`);
  assert.ok(widest <= clearance + 0.45, `too generous: ${widest} vs clearance ${clearance}`);
});

/* ---------- Multi-cushion ---------- */

function findBank(kind, minCushions) {
  const t = tables[kind];
  for (let speed = 3; speed <= 8; speed += 0.5) {
    for (let deg = 0.1; deg < 360; deg += 0.2) {
      const w = layout(kind, [0, t.W * 0.3, t.H * 0.5], [8, t.W * 0.3 + 0.1, t.H * 0.5]);
      const a = (deg * Math.PI) / 180;
      w.cue.x = w.ball(8).x - 0.09 * Math.cos(a);
      w.cue.y = w.ball(8).y - 0.09 * Math.sin(a);
      const start = w.clone();
      w.strike(a, speed);
      const { events } = run(w);
      const drop = pocketed(events, 8);
      const cushions = events.filter((e) => e.type === 'cushion' && e.n === 8).length;
      if (drop && cushions >= minCushions && w.cue.active) {
        return { start, angle: a, speed, pocket: drop.pocket, cushions };
      }
    }
  }
  return null;
}

test('a four-cushion bank shot goes into the correct pocket and wins when called', () => {
  const shot = findBank('pool', 4);
  assert.ok(shot, 'no four-cushion shot found');
  const rules = CS.rules.pool;
  const play = (called) => {
    const state = rules.createState();
    Object.assign(state, { breakShot: false, ballInHand: false, kitchen: false, groups: ['solids', 'stripes'] });
    const world = shot.start.clone();
    const rec = rules.createShot(state, world, { pocket: called });
    world.strike(shot.angle, shot.speed);
    run(world).events.forEach((e) => rules.record(rec, e));
    assert.equal(rec.pocketed[0].pocket, shot.pocket, 'same pocket on replay');
    return rules.evaluate(state, world, rec);
  };
  assert.equal(play(shot.pocket).winner, 0);
  const wrong = play((shot.pocket + 3) % 6);
  assert.equal(wrong.winner, 1);
  assert.deepEqual(wrong.wrongPocket, { called: (shot.pocket + 3) % 6, entered: shot.pocket });
});

/* ---------- Ball physics ---------- */

test('a struck ball skids, rolls and comes to rest after a realistic time', () => {
  const w = layout('pool', [0, 0.4, 0.635]);
  w.strike(0, 1.5);
  const { time } = run(w);
  assert.ok(time > 5 && time < 25, `${time}s`);
  assert.ok(!w.isMoving());
});

test('head-on collision: follow runs on, stun stops, draw comes back', () => {
  const after = (vert) => {
    const w = layout('pool', [0, 0.6, 0.635], [1, 1.0, 0.635]);
    w.strike(0, 2.5, 0, vert);
    while (!w.events.some((e) => e.type === 'ball')) w.step();
    for (let t = 0; t < 0.3; ) t += w.step();
    return w.cue.vx;
  };
  const centre = after(0);
  assert.ok(after(0.4) > centre + 0.2, 'follow');
  assert.ok(after(-0.45) < -0.2, 'draw');
});

test('collisions conserve momentum and never create energy', () => {
  const w = layout('pool', [0, 0.6, 0.6], [1, 0.9, 0.635]);
  w.strike(0, 3, 0.3, 0.2);
  let before;
  while (!w.events.length) {
    before = w.balls.map((b) => [b.vx, b.vy]);
    w.step();
  }
  const sum = (list, k) => list.reduce((s, v) => s + v[k], 0);
  const after = w.balls.map((b) => [b.vx, b.vy]);
  assert.ok(Math.abs(sum(after, 0) - sum(before, 0)) < 0.06);
  assert.ok(Math.abs(sum(after, 1) - sum(before, 1)) < 0.06);
  const energy = (list) => list.reduce((s, v) => s + v[0] ** 2 + v[1] ** 2, 0);
  assert.ok(energy(after) <= energy(before));
});

test('friction between balls throws the object ball off the line of centres', () => {
  const w = layout('pool', [0, 0.6, 0.635], [1, 1.0, 0.635 + pool.R]);
  w.strike(0, 0.8);
  while (!w.events.length) w.step();
  const b = w.ball(1);
  const got = Math.atan2(b.vy, b.vx);
  const lineOfCentres = Math.asin(0.5);
  const throwDeg = ((lineOfCentres - got) * 180) / Math.PI;
  assert.ok(throwDeg > 0.5 && throwDeg < 6, `${throwDeg} degrees of throw`);
  assert.ok(Math.abs(b.wz) > 0.5, 'and picks up spin');
});

test('side spin widens or closes the angle off a cushion', () => {
  const rebound = (side) => {
    const w = layout('pool', [0, 1.27, 0.6]);
    w.strike(-Math.PI / 2 + 0.5, 1.5, side, 0);
    w.cue.x = 0.7;
    while (!w.events.some((e) => e.type === 'cushion')) w.step();
    return w.cue.vx / w.cue.vy;
  };
  const running = rebound(0.45), none = rebound(0), check = rebound(-0.45);
  assert.ok(running > none + 0.1 && none > check + 0.05, `${running} ${none} ${check}`);
});

test('no tunnelling: a full speed ball strikes a ball in its path', () => {
  for (const kind of KINDS) {
    const t = tables[kind];
    const w = layout(kind, [0, 0.2, 0.3], [1, t.W - 0.4, 0.3]);
    w.strike(0, t.physics.maxSpeed);
    const { events } = run(w);
    const first = events.find((e) => e.type === 'ball' || e.type === 'cushion');
    assert.equal(first.type, 'ball');
  }
});

test('identical shots give identical results', () => {
  const play = () => {
    const w = CS.rules.pool.createWorld(seeded(3));
    w.strike(0.01, 9, 0.1, 0.1);
    run(w);
    return w.balls.map((b) => [b.n, b.x, b.y, b.active]);
  };
  assert.deepEqual(play(), play());
});

test('hard random shots never leave balls overlapping or outside the table', () => {
  const rnd = seeded(11);
  for (const kind of KINDS) {
    const t = tables[kind];
    for (let game = 0; game < 8; game++) {
      const w = CS.rules[kind].createWorld(rnd);
      for (let shot = 0; shot < 6 && w.cue.active; shot++) {
        w.strike(rnd() * Math.PI * 2, 2 + rnd() * (t.physics.maxSpeed - 2), rnd() * 0.8 - 0.4, rnd() * 0.8 - 0.4);
        const { time } = run(w, 90);
        assert.ok(time < 60, `took ${time}s`);
        const live = w.balls.filter((b) => b.active);
        for (const b of live) {
          assert.ok(b.x > -t.R && b.x < t.W + t.R && b.y > -t.R && b.y < t.H + t.R, `${b.n} at ${b.x},${b.y}`);
          for (const o of live) {
            if (o !== b) assert.ok(Math.hypot(o.x - b.x, o.y - b.y) > 2 * t.R - 0.0005, 'overlap');
          }
        }
      }
    }
  }
});
