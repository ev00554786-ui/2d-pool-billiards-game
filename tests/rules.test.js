// 8-ball and snooker rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const { CS, layout, run, seeded } = require('./helpers.js');

const pool = CS.rules.pool;
const snooker = CS.rules.snooker;

/* ================= American 8-ball ================= */

const poolShot = (state, world, { first = null, pocketed = [], rail = true, called = null, railBalls = 0 } = {}) => {
  const s = pool.createShot(state, world, { pocket: called });
  s.firstHit = first;
  s.pocketed = pocketed.map((p) => (typeof p === 'number' ? { n: p, pocket: 0 } : p));
  s.railAfterContact = rail;
  for (let i = 1; i <= railBalls; i++) s.railBalls.add(i);
  return s;
};
const midGame = (groups = ['solids', 'stripes']) => {
  const state = pool.createState();
  Object.assign(state, { breakShot: false, ballInHand: false, kitchen: false, groups });
  return { state, world: pool.createWorld(seeded(5)) };
};
const judge = (g, opts) => pool.evaluate(g.state, g.world, poolShot(g.state, g.world, opts));
const cleared = () => {
  const g = midGame();
  for (let n = 1; n <= 7; n++) g.world.ball(n).active = false;
  return g;
};

test('pool rack: 8 in the middle, mixed back corners, nothing overlapping', () => {
  for (let i = 0; i < 30; i++) {
    const w = pool.createWorld(seeded(i + 1));
    assert.equal(w.balls.length, 16);
    const rack = w.balls.slice(1);
    assert.equal(rack[4].n, 8);
    assert.notEqual(pool.groupOf(rack[10].n), pool.groupOf(rack[14].n));
    for (const a of w.balls) for (const b of w.balls) {
      if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 2 * w.table.R - 1e-6);
    }
  }
});

test('a full power break spreads the rack and is usually legal', () => {
  let legal = 0;
  for (let i = 1; i <= 20; i++) {
    const world = pool.createWorld(seeded(i));
    const state = pool.createState();
    const shot = pool.createShot(state, world);
    world.strike(Math.atan2(world.balls[1].y - world.cue.y, world.balls[1].x - world.cue.x) + (i - 10) * 0.0006, 9.5);
    run(world).events.forEach((e) => pool.record(shot, e));
    if (!pool.evaluate(state, world, shot).illegalBreak) legal++;
  }
  assert.ok(legal >= 17, `${legal}/20`);
});

test('break: pocketing keeps the turn and leaves the table open', () => {
  const g = { state: pool.createState(), world: pool.createWorld() };
  const r = judge(g, { first: 1, pocketed: [3] });
  assert.ok(r.continued);
  assert.deepEqual(g.state.groups, [null, null]);
});

test('break: illegal break gives options; scratch gives ball in hand behind the line', () => {
  let g = { state: pool.createState(), world: pool.createWorld() };
  let r = judge(g, { first: 1, railBalls: 2 });
  assert.ok(r.illegalBreak);
  assert.deepEqual(r.options.map((o) => o.id), ['accept', 'rerack', 'rebreak']);
  assert.equal(g.state.turn, 1);
  assert.equal(pool.choose(g.state, g.world, 'rebreak'), 'rack');
  assert.equal(g.state.turn, 0);

  g = { state: pool.createState(), world: pool.createWorld() };
  g.world.ball(8).active = false;
  r = judge(g, { first: 1, pocketed: [0, 8] });
  assert.ok(r.foul && r.winner === null, 'the 8 on the break never loses');
  assert.ok(g.world.ball(8).active, 'and is spotted');
  assert.ok(g.state.ballInHand && g.state.kitchen);
});

test('groups are assigned by the first ball legally pocketed', () => {
  const g = midGame([null, null]);
  const r = judge(g, { first: 10, pocketed: [10] });
  assert.equal(r.assigned, 'stripes');
  assert.deepEqual(g.state.groups, ['stripes', 'solids']);
});

test('every standard foul hands over ball in hand', () => {
  const cases = [
    { first: null },                       // no contact
    { first: 9 },                          // opponent's ball first
    { first: 8 },                          // 8 first before clearing
    { first: 1, rail: false },             // nothing reached a rail
    { first: 1, pocketed: [0, 1] }         // scratch
  ];
  for (const c of cases) {
    const g = midGame();
    const r = judge(g, c);
    assert.ok(r.foul, JSON.stringify(c));
    assert.equal(g.state.turn, 1);
    assert.ok(g.state.ballInHand && !g.state.kitchen);
  }
});

test('from behind the line a ball also behind it may not be played', () => {
  const state = pool.createState();
  Object.assign(state, { breakShot: false, ballInHand: true, kitchen: true });
  const w = layout('pool', [0, 0.25, 0.6], [1, 0.45, 0.6]);
  const rec = pool.createShot(state, w);
  w.strike(0, 1.5);
  run(w).events.forEach((e) => pool.record(rec, e));
  assert.match(pool.evaluate(state, w, rec).foul, /behind the line/);
});

test('called pocket: only the called pocket wins; any other loses and is reported', () => {
  for (let called = 0; called < 6; called++) {
    for (let entered = 0; entered < 6; entered++) {
      const g = cleared();
      const r = judge(g, { first: 8, pocketed: [{ n: 8, pocket: entered }], called });
      assert.equal(r.winner, called === entered ? 0 : 1, `called ${called} entered ${entered}`);
      if (called !== entered) assert.deepEqual(r.wrongPocket, { called, entered });
    }
  }
});

test('8-ball early, on a scratch, or with the last group ball loses; a plain scratch does not', () => {
  assert.equal(judge(midGame(), { first: 1, pocketed: [8] }).winner, 1);
  assert.equal(judge(cleared(), { first: 8, pocketed: [8, 0], called: 0 }).winner, 1);
  const g = midGame();
  for (let n = 2; n <= 7; n++) g.world.ball(n).active = false;
  assert.equal(judge(g, { first: 1, pocketed: [1, 8] }).winner, 1);
  const r = judge(cleared(), { first: 8, pocketed: [0] });
  assert.equal(r.winner, null);
  assert.ok(r.foul);
});

test('an 8-ball win needs a valid called pocket, at the rule level', () => {
  const potted = (called, entered = 0, more = []) =>
    judge(cleared(), { first: 8, pocketed: [{ n: 8, pocket: entered }, ...more], called });
  // Correct and wrong calls; pocket 0 is a real call, not a missing one.
  for (let id = 0; id < 6; id++) assert.equal(potted(id, id).winner, 0, `called and entered ${id}`);
  assert.equal(potted(0, 3).winner, 1);
  assert.deepEqual(potted(0, 3).wrongPocket, { called: 0, entered: 3 });
  // Missing, null, undefined or not a pocket: never a win, and no pocket is reported as "called".
  for (const called of [null, undefined, -1, 6, 7, 1.5, '0', NaN, false]) {
    const r = potted(called);
    assert.equal(r.winner, 1, `called ${String(called)}`);
    assert.equal(r.wrongPocket, null);
    assert.match(r.reason, /without calling/);
  }
  const g = cleared();
  const shot = pool.createShot(g.state, g.world); // no declaration at all
  Object.assign(shot, { firstHit: 8, pocketed: [{ n: 8, pocket: 0 }] });
  assert.equal(pool.evaluate(g.state, g.world, shot).winner, 1);
  // A scratch with the 8 still loses, even with the right call.
  assert.match(potted(0, 0, [{ n: 0, pocket: 2 }]).reason, /Scratched/);
});

test('with called pockets off, the 8-ball needs no call', () => {
  const g = cleared();
  g.state.callPocket = false;
  for (const called of [null, undefined, 4]) {
    g.state.turn = 0;
    assert.equal(judge(g, { first: 8, pocketed: [{ n: 8, pocket: 0 }], called }).winner, 0);
  }
});

test('the 8-ball too early or on the break is judged as before, call or no call', () => {
  assert.match(judge(midGame(), { first: 1, pocketed: [8] }).reason, /too early/);
  const state = pool.createState({ breaker: 0 });
  const world = pool.createWorld(seeded(5));
  world.ball(8).active = false;
  const r = judge({ state, world }, { first: 1, pocketed: [8], railBalls: 4 });
  assert.equal(r.winner, null);
  assert.deepEqual(r.spotted, [8]);
  assert.equal(world.ball(8).active, true);
});

test('declaration is only needed for the 8-ball, and only when the option is on', () => {
  assert.equal(pool.declarationNeeded(midGame().state, midGame().world), null);
  const g = cleared();
  assert.equal(pool.declarationNeeded(g.state, g.world), 'pocket');
  g.state.callPocket = false;
  assert.equal(pool.declarationNeeded(g.state, g.world), null);
});

/* ================= Snooker ================= */

const frame = () => ({ state: snooker.createState(), world: snooker.createWorld(seeded(2)) });

/* Judge a stroke described by its first contact and potted balls. */
function stroke(g, { first = null, pot = [], nominate = null } = {}) {
  const shot = snooker.createShot(g.state, g.world, { ball: nominate });
  shot.firstHit = first;
  shot.pocketed = pot.map((n) => ({ n, pocket: 0 }));
  for (const n of pot) g.world.ball(n).active = false;
  return snooker.evaluate(g.state, g.world, shot);
}
const onSpot = (world, c) => {
  const b = world.ball(c);
  const s = snooker.spots()[c];
  return b.active && Math.hypot(b.x - s.x, b.y - s.y) < 1e-9;
};

test('snooker setup: 22 balls on their spots, colours in the right places', () => {
  const { world } = frame();
  const t = world.table;
  assert.equal(world.balls.length, 22);
  assert.equal(snooker.redsLeft(world), 15);
  for (const c of snooker.COLOURS) assert.ok(onSpot(world, c), snooker.NAMES[c]);
  const at = (n) => world.ball(n);
  assert.equal(at(18).x, 0.737, 'brown on the baulk line');
  assert.ok(at(16).y > at(18).y && at(17).y < at(18).y, 'yellow right, green left seen from baulk');
  assert.ok(Math.abs(t.W - at(21).x - 0.324) < 1e-9, 'black 324 mm from the top cushion');
  assert.ok(at(1).x > at(20).x && at(15).x < at(21).x - 2 * t.R, 'reds between pink and black');
  for (const a of world.balls) for (const b of world.balls) {
    if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 2 * t.R - 1e-6);
  }
});

test('ball values: red 1, yellow 2 ... black 7', () => {
  assert.deepEqual([1, 15, 16, 17, 18, 19, 20, 21].map(snooker.value), [1, 1, 2, 3, 4, 5, 6, 7]);
});

test('scoring alternates red and nominated colour, colours respot, reds stay down', () => {
  const g = frame();
  assert.equal(snooker.declarationNeeded(g.state), null);
  let r = stroke(g, { first: 1, pot: [1] });
  assert.equal(r.points, 1);
  assert.equal(g.state.on, 'colour');
  assert.equal(snooker.declarationNeeded(g.state), 'ball');
  r = stroke(g, { first: 21, pot: [21], nominate: 21 });
  assert.equal(r.points, 7);
  assert.deepEqual(r.respotted, [21]);
  assert.ok(onSpot(g.world, 21));
  assert.ok(!g.world.ball(1).active);
  assert.equal(g.state.on, 'red');
  r = stroke(g, { first: 2, pot: [2, 3] });
  assert.equal(r.points, 2, 'two reds on one stroke');
  assert.deepEqual(g.state.scores, [10, 0]);
  assert.equal(g.state.breakScore, 10);
  r = stroke(g, { first: 16, nominate: 16 });
  assert.equal(r.foul, null);
  assert.equal(g.state.turn, 1);
  assert.equal(g.state.on, 'red');
  assert.equal(g.state.highBreak[0], 10);
});

test('foul penalties are at least four and rise with the ball involved', () => {
  const cases = [
    [{ first: null }, 4],
    [{ first: 21 }, 7],                        // black hit first when on a red
    [{ first: 19 }, 5],                        // blue hit first
    [{ first: 1, pot: [20] }, 6],              // pink potted
    [{ first: 1, pot: [0] }, 4]                // in-off
  ];
  for (const [shot, penalty] of cases) {
    const g = frame();
    const r = stroke(g, shot);
    assert.equal(r.penalty, penalty, JSON.stringify(shot));
    assert.deepEqual(g.state.scores, [0, penalty]);
    assert.equal(g.state.turn, 1);
    for (const c of snooker.COLOURS) assert.ok(onSpot(g.world, c), 'colours back up');
  }
  const g = frame();
  stroke(g, { first: 1, pot: [1] });
  assert.equal(stroke(g, { first: 19, nominate: 21 }).penalty, 7, 'wrong colour: value of the nominated ball');
});

test('a red potted on a foul stays down; an in-off gives the cue ball in the D', () => {
  const g = frame();
  stroke(g, { first: 1, pot: [1, 0] });
  assert.ok(!g.world.ball(1).active);
  assert.ok(g.state.ballInHand);
  const c = g.world.cue;
  assert.ok(c.active && g.world.canPlace(c.x, c.y, 'd', 0));
});

test('respotting uses the highest free spot when a colour\'s own spot is taken', () => {
  const g = frame();
  const own = snooker.spots()[19];
  g.world.ball(1).x = own.x;
  g.world.ball(1).y = own.y;                  // a red sits on the blue spot
  g.world.ball(21).x = 3;
  g.world.ball(21).y = 0.3;                   // black spot is free
  g.world.ball(19).active = false;
  snooker.respot(g.world, 19);
  const s = snooker.spots()[21];
  assert.ok(Math.hypot(g.world.ball(19).x - s.x, g.world.ball(19).y - s.y) < 1e-9);
});

test('respotting with every spot occupied goes toward the top cushion', () => {
  const g = frame();
  const spots = snooker.spots();
  snooker.COLOURS.forEach((c, i) => Object.assign(g.world.ball(i + 1), spots[c]));
  snooker.COLOURS.forEach((c) => { g.world.ball(c).active = false; });
  snooker.respot(g.world, 19);
  const b = g.world.ball(19);
  assert.ok(b.x > spots[19].x && Math.abs(b.y - spots[19].y) < 1e-9, `${b.x},${b.y}`);
});

test('after the last red one free colour, then colours in ascending order stay down', () => {
  const g = frame();
  for (let n = 2; n <= 15; n++) g.world.ball(n).active = false;
  stroke(g, { first: 1, pot: [1] });
  assert.equal(g.state.on, 'colour');
  stroke(g, { first: 21, pot: [21], nominate: 21 });
  assert.equal(g.state.on, 'sequence');
  assert.ok(g.world.ball(21).active, 'the colour after the last red is respotted');
  for (const c of [16, 17, 18, 19, 20]) {
    assert.deepEqual(snooker.ballsOn(g.state, g.world), [c]);
    const r = stroke(g, { first: c, pot: [c] });
    assert.equal(r.points, snooker.value(c));
    assert.ok(!g.world.ball(c).active);
  }
  const r = stroke(g, { first: 21, pot: [21] });
  assert.equal(r.winner, 0, 'potting the black ends the frame');
  assert.deepEqual(g.state.scores, [1 + 7 + 2 + 3 + 4 + 5 + 6 + 7, 0]);
});

const blackOnly = (scores) => {
  const g = frame();
  for (const b of g.world.balls) if (b.n !== 0 && b.n !== 21) b.active = false;
  Object.assign(g.state, { on: 'sequence', scores, ballInHand: false });
  return g;
};

test('only the black left: a foul ends the frame; level scores respot the black', () => {
  let g = blackOnly([30, 40]);
  assert.equal(stroke(g, { first: null }).winner, 1);
  g = blackOnly([33, 40]);
  const r = stroke(g, { first: 21, pot: [21] });
  assert.ok(r.respottedBlack && r.winner === null);
  assert.ok(onSpot(g.world, 21) && g.state.ballInHand);
  assert.deepEqual(g.state.scores, [40, 40]);
});

test('free ball after a foul that leaves the opponent snookered', () => {
  const g = frame();
  for (const b of g.world.balls) b.active = [0, 1, 16].includes(b.n);
  Object.assign(g.world.cue, { x: 1, y: 0.5 });
  Object.assign(g.world.ball(16), { x: 1.2, y: 0.5 });   // yellow hides the red
  Object.assign(g.world.ball(1), { x: 1.5, y: 0.5 });
  const r = stroke(g, { first: null });
  assert.ok(r.freeBallAwarded && g.state.freeBall);
  assert.equal(snooker.declarationNeeded(g.state), 'ball');
  const free = stroke(g, { first: 16, pot: [16], nominate: 16 });
  assert.equal(free.foul, null);
  assert.equal(free.points, 1, 'a free ball for a red is worth one');
  assert.ok(g.world.ball(16).active, 'and is respotted');
  assert.equal(g.state.on, 'colour');
});

test('a miss can be replayed from the original position, or the offender put back in', () => {
  const g = frame();
  const before = { ...g.world.cue };
  const shot = snooker.createShot(g.state, g.world);
  g.world.cue.x += 0.5;
  const r = snooker.evaluate(g.state, g.world, shot);
  assert.ok(r.miss);
  assert.deepEqual(r.options.map((o) => o.id), ['play', 'again', 'replace']);
  snooker.choose(g.state, g.world, 'replace', r);
  assert.equal(g.world.cue.x, before.x);
  assert.equal(g.state.turn, 0);
  assert.equal(g.state.on, 'red');
  assert.deepEqual(g.state.scores, [0, 4], 'the penalty stands');
});

test('points remaining on the table', () => {
  const g = frame();
  assert.equal(snooker.pointsRemaining(g.state, g.world), 147);
  stroke(g, { first: 1, pot: [1] });
  assert.equal(snooker.pointsRemaining(g.state, g.world), 146);
});
