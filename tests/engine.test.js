// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const Pool = require('./load.js');
const { W, H, R } = Pool.config;
const { rules, World, createBall, createRack } = Pool;

const run = (world, limit = 40) => {
  const events = [];
  let t = 0;
  while (world.isMoving() && t < limit) {
    t += world.step();
    events.push(...world.events.splice(0));
  }
  return { events, time: t };
};
const table = (...balls) => new World(balls.map(([n, x, y]) => createBall(n, x, y)));

test('rack has 16 balls, 8 in the middle, mixed back corners, no overlap', () => {
  for (let i = 0; i < 50; i++) {
    const w = createRack();
    assert.equal(w.balls.length, 16);
    assert.equal(new Set(w.balls.map((b) => b.n)).size, 16);
    const rack = w.balls.slice(1);
    assert.equal(rack[4].n, 8);
    assert.notEqual(Pool.groupOf(rack[10].n), Pool.groupOf(rack[14].n));
    for (const a of w.balls) for (const b of w.balls) {
      if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 2 * R - 0.01);
    }
  }
});

test('a struck ball decelerates and stops', () => {
  const w = table([0, 100, 250]);
  w.strike(0, 600, 0, 0);
  const { time } = run(w);
  assert.ok(!w.isMoving());
  assert.ok(time > 1 && time < 15, `time ${time}`);
  assert.ok(w.cue.x > 500);
});

test('head-on collision: follow rolls on, draw comes back', () => {
  // Cue ball velocity a quarter of a second after it strikes the object ball.
  const after = (vert) => {
    const w = table([0, 300, 250], [1, 500, 250]);
    w.strike(0, 1200, 0, vert);
    while (!w.events.some((e) => e.type === 'ball')) w.step();
    for (let t = 0; t < 0.25; ) t += w.step();
    return w.cue.vx;
  };
  const centre = after(0);
  assert.ok(after(0.4) > centre + 100, 'follow keeps the cue ball going');
  assert.ok(after(-0.5) < -100, 'draw pulls the cue ball back');
});

test('cut shot sends the object ball along the line of centres', () => {
  const w = table([0, 300, 250], [1, 500, 262]);
  const angle = 0;
  w.strike(angle, 800);
  while (!w.events.some((e) => e.type === 'ball')) w.step();
  w.step();
  const b = w.ball(1);
  const got = Math.atan2(b.vy, b.vx);
  const want = Math.asin(12 / (2 * R));
  assert.ok(Math.abs(got - want) < 0.03, `${got} vs ${want}`);
});

test('cushions reflect, lose energy, and side spin changes the angle', () => {
  const rebound = (side) => {
    const w = table([0, 150, 250]);
    w.strike(-Math.PI / 4, 900, side, 0);
    while (!w.events.some((e) => e.type === 'cushion')) w.step();
    return { vx: w.cue.vx, vy: w.cue.vy };
  };
  const plain = rebound(0);
  assert.ok(plain.vy > 0 && plain.vx > 0);
  assert.ok(Math.hypot(plain.vx, plain.vy) < 900);
  assert.notEqual(Math.round(rebound(0.5).vx), Math.round(rebound(-0.5).vx));
});

test('straight shots drop into all six pockets', () => {
  Pool.table.POCKET_TARGETS.forEach((p, i) => {
    const start = { x: W / 2 + (p.x - W / 2) * 0.4, y: H / 2 + (p.y - H / 2) * 0.4 };
    const w = table([0, start.x, start.y]);
    w.strike(Math.atan2(p.y - start.y, p.x - start.x), 900);
    const { events } = run(w);
    const drop = events.find((e) => e.type === 'pocket');
    assert.ok(drop && drop.pocket === i, `pocket ${i}`);
  });
});

test('a ball running along a rail passes the side pocket and drops in the corner', () => {
  for (const speed of [700, 1500, 3000]) {
    const w = table([0, 100, R]);
    w.strike(0, speed);
    const { events } = run(w);
    assert.equal(events.find((e) => e.type === 'pocket')?.pocket, 2, `speed ${speed}`);
  }
});

test('no ball ever leaves the table or ends up overlapping (random shots)', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let game = 0; game < 25; game++) {
    const w = createRack(rnd);
    for (let shot = 0; shot < 8 && w.cue.active; shot++) {
      w.strike(rnd() * Math.PI * 2, 500 + rnd() * 3400, rnd() - 0.5, rnd() - 0.5);
      const { time } = run(w);
      assert.ok(time < 30, `shot took ${time}s`);
      const live = w.balls.filter((b) => b.active);
      for (const b of live) {
        assert.ok(b.x > -R && b.x < W + R && b.y > -R && b.y < H + R, `ball ${b.n} at ${b.x},${b.y}`);
        for (const o of live) {
          if (o !== b) assert.ok(Math.hypot(o.x - b.x, o.y - b.y) > 2 * R - 0.6, 'overlap');
        }
      }
    }
  }
});

/* ---------- Rules ---------- */

const shot = (state, world, { first = null, pocketed = [], rail = true, called = null, railBalls = 0 } = {}) => {
  const s = rules.createShot(state, world, called);
  s.firstHit = first;
  s.pocketed = pocketed.map((p) => (typeof p === 'number' ? { n: p, pocket: 0 } : p));
  s.railAfterContact = rail;
  for (let i = 1; i <= railBalls; i++) s.railBalls.add(i);
  return s;
};
const midGame = (groups = ['solids', 'stripes']) => {
  const state = rules.createState(0);
  Object.assign(state, { breakShot: false, ballInHand: false, kitchen: false, groups });
  return { state, world: createRack() };
};

test('break: pocketing keeps the turn and leaves the table open', () => {
  const state = rules.createState(0);
  const world = createRack();
  const r = rules.evaluate(state, shot(state, world, { first: 1, pocketed: [3] }));
  assert.ok(r.continued);
  assert.deepEqual(state.groups, [null, null]);
  assert.equal(state.turn, 0);
});

test('break: weak break is illegal, scratch gives kitchen ball in hand, 8 is spotted', () => {
  let state = rules.createState(0);
  const world = createRack();
  let r = rules.evaluate(state, shot(state, world, { first: 1, railBalls: 2 }));
  assert.ok(r.illegalBreak);
  assert.equal(state.turn, 1);

  state = rules.createState(0);
  r = rules.evaluate(state, shot(state, world, { first: 1, pocketed: [0, 8] }));
  assert.ok(r.foul && r.spotEight && r.winner === null);
  assert.ok(state.ballInHand && state.kitchen);
});

test('groups are assigned by the first ball legally pocketed', () => {
  const { state, world } = midGame([null, null]);
  const r = rules.evaluate(state, shot(state, world, { first: 10, pocketed: [10] }));
  assert.equal(r.assigned, 'stripes');
  assert.deepEqual(state.groups, ['stripes', 'solids']);
  assert.equal(state.turn, 0);
});

test('fouls hand over ball in hand', () => {
  const cases = [
    { first: null },
    { first: 9 },
    { first: 8 },
    { first: 1, rail: false },
    { first: 1, pocketed: [0, 1] }
  ];
  for (const c of cases) {
    const { state, world } = midGame();
    const r = rules.evaluate(state, shot(state, world, c));
    assert.ok(r.foul, JSON.stringify(c));
    assert.equal(state.turn, 1);
    assert.ok(state.ballInHand && !state.kitchen);
  }
});

test('pocketing only an opponent ball passes the turn without a foul', () => {
  const { state, world } = midGame();
  const r = rules.evaluate(state, shot(state, world, { first: 1, pocketed: [9] }));
  assert.equal(r.foul, null);
  assert.equal(state.turn, 1);
});

test('8-ball: early, wrong pocket, scratch lose; called pocket wins', () => {
  let g = midGame();
  let r = rules.evaluate(g.state, shot(g.state, g.world, { first: 1, pocketed: [8] }));
  assert.equal(r.winner, 1);

  const cleared = () => {
    const m = midGame();
    for (let n = 1; n <= 7; n++) m.world.ball(n).active = false;
    return m;
  };
  g = cleared();
  r = rules.evaluate(g.state, shot(g.state, g.world, { first: 8, pocketed: [{ n: 8, pocket: 2 }], called: 5 }));
  assert.equal(r.winner, 1);
  g = cleared();
  r = rules.evaluate(g.state, shot(g.state, g.world, { first: 8, pocketed: [8, 0], called: 0 }));
  assert.equal(r.winner, 1);
  g = cleared();
  r = rules.evaluate(g.state, shot(g.state, g.world, { first: 8, pocketed: [{ n: 8, pocket: 2 }], called: 2 }));
  assert.equal(r.winner, 0);
  // Scratching without pocketing the 8 is only a foul.
  g = cleared();
  r = rules.evaluate(g.state, shot(g.state, g.world, { first: 8, pocketed: [0] }));
  assert.equal(r.winner, null);
  assert.ok(r.foul);
});

/* ---------- Called pocket ---------- */

const onEight = () => {
  const state = rules.createState(0);
  Object.assign(state, { breakShot: false, ballInHand: false, kitchen: false, groups: ['solids', 'stripes'] });
  return state;
};
const play = (state, world, angle, speed, called) => {
  const rec = rules.createShot(state, world, called);
  world.strike(angle, speed);
  run(world).events.forEach((ev) => rules.record(rec, ev));
  return { rec, result: rules.evaluate(state, rec) };
};

test('pocket ids 0-5 run left to right along the top, then the bottom', () => {
  const where = Pool.table.POCKETS.map((p) => [Math.sign(Math.round((p.x - W / 2) / 100)), Math.sign(p.y - H / 2)]);
  assert.deepEqual(where, [[-1, -1], [0, -1], [1, -1], [-1, 1], [0, 1], [1, 1]]);
});

test('a four-cushion bank into the called pocket wins', () => {
  // Find a real shot where the 8 rebounds at least four times before dropping.
  let found = null;
  for (let speed = 2200; speed <= 3800 && !found; speed += 200) {
    for (let deg = 0; deg < 360 && !found; deg += 0.25) {
      const w = table([0, 300, 250], [8, 350, 250]);
      w.cue.x = 350 - 40 * Math.cos((deg * Math.PI) / 180);
      w.cue.y = 250 - 40 * Math.sin((deg * Math.PI) / 180);
      const start = w.clone();
      w.strike((deg * Math.PI) / 180, speed);
      const { events } = run(w);
      const drop = events.find((e) => e.type === 'pocket' && e.n === 8);
      const cushions = events.filter((e) => e.type === 'cushion' && e.n === 8).length;
      if (drop && cushions >= 4 && w.cue.active) found = { start, deg, speed, pocket: drop.pocket, cushions };
    }
  }
  assert.ok(found, 'no four-cushion shot found');
  const angle = (found.deg * Math.PI) / 180;
  const right = play(onEight(), found.start.clone(), angle, found.speed, found.pocket);
  assert.equal(right.result.winner, 0, right.result.winReason);
  const wrong = play(onEight(), found.start.clone(), angle, found.speed, (found.pocket + 1) % 6);
  assert.equal(wrong.result.winner, 1);
  assert.deepEqual(wrong.result.wrongPocket, { called: (found.pocket + 1) % 6, entered: found.pocket });
});

test('from behind the line, playing a ball that is also behind it is a foul', () => {
  const state = onEight();
  Object.assign(state, { groups: [null, null], ballInHand: true, kitchen: true });
  const w = table([0, 100, 250], [1, 180, 250]);
  assert.match(play(state, w, 0, 700, null).result.foul, /behind the line/);
});

test('sinking the last group ball and the 8 on one stroke loses', () => {
  const { state, world } = midGame();
  for (let n = 2; n <= 7; n++) world.ball(n).active = false;
  const r = rules.evaluate(state, shot(state, world, { first: 1, pocketed: [1, 8] }));
  assert.equal(r.winner, 1);
});
