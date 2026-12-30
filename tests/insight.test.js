/* The shot visualizer: its data must be the search's own, its paths the real
 * physics, and recording it must not change how the computer plays. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { CS, layout, seeded } = require('./helpers.js');
for (const file of ['ai/geometry', 'ai/search', 'ai/pool', 'ai/snooker', 'analysis', 'game', 'insight']) require(`../js/${file}.js`);

performance.now = () => 0; // the search's time budget must not vary between runs

const pool = () => {
  const world = layout('pool', [0, 0.7, 0.8], [3, 1.6, 0.5], [6, 0.5, 0.3], [11, 1.9, 0.9], [8, 1.2, 0.2]);
  const state = CS.rules.pool.createState({ breaker: 0 });
  Object.assign(state, { breakShot: false, ballInHand: false, kitchen: false });
  return { world, state };
};

function think(world, state, level, options = {}) {
  const gen = CS.ai.plan(world, state, level, { random: seeded(7), ...options });
  let step;
  while (!(step = gen.next()).done);
  return step.value;
}

const positions = (world) => world.balls.map((b) => [b.n, b.active, b.x, b.y]);
const key = (s) => [s.angle, s.speed, s.side || 0, s.vert || 0].join();

test('recording does not change the computer\'s move, and is off unless asked for', () => {
  for (const level of ['beginner', 'intermediate', 'advanced']) {
    const { world, state } = pool();
    const before = positions(world);
    const plain = think(world, state, level);
    const { analysis, ...recorded } = think(world, state, level, { record: true });
    assert.equal(plain.analysis, undefined);
    assert.ok(analysis.candidates.length, level);
    assert.deepEqual(recorded, plain, level);
    assert.deepEqual(positions(world), before, 'the table is not touched');
  }
});

test('every candidate shown was struck and judged by the search', () => {
  const { world, state } = pool();
  const strike = CS.World.prototype.strike;
  const struck = new Set();
  CS.World.prototype.strike = function (angle, speed, side, vert) {
    struck.add([angle, speed, side || 0, vert || 0].join());
    return strike.call(this, angle, speed, side, vert);
  };
  let move;
  try {
    move = think(world, state, 'advanced', { record: true });
  } finally {
    CS.World.prototype.strike = strike;
  }
  const { analysis } = move;
  assert.ok(analysis.candidates.includes(analysis.selected));
  for (const c of analysis.candidates) assert.ok(struck.has(key(c)), `${c.kind} candidate was never evaluated`);
  for (const c of CS.analysis.alternatives(analysis)) assert.ok(analysis.candidates.includes(c));
});

test('the scores are the ones the search computed', () => {
  const { world, state } = pool();
  const { analysis } = think(world, state, 'intermediate', { record: true });
  const chosen = analysis.selected;
  const sigma = (CS.ai.LEVELS.intermediate.aim * Math.PI) / 180;
  const value = CS.ai.games.pool.value(CS.ai.simulate(world, state, chosen), state.turn, sigma);
  assert.equal(chosen.value, value);
  assert.equal(chosen.score, value * (0.25 + 0.75 * chosen.ease));
  assert.equal(CS.analysis.scoreOf(chosen).value, chosen.score);
  const best = Math.max(...analysis.candidates.filter((c) => c.kind !== 'safety' && c.keeps).map((c) => c.score));
  assert.equal(chosen.score, best);
});

test('the predicted paths are exactly what the executed stroke does', () => {
  for (const level of ['beginner', 'advanced']) {
    const { world, state } = pool();
    const move = think(world, state, level, { record: true });
    const predicted = CS.analysis.predict(world, state, move);
    const real = world.clone();
    const rules = CS.rules.pool;
    const shot = rules.createShot(state, real, move.declaration);
    // The same trip through the power scale as a stroke on screen.
    real.strike(move.angle, CS.powerToSpeed(real.table, Math.min(1, CS.speedToPower(real.table, move.speed))), move.side, move.vert);
    const sunk = [];
    real.run((ev) => { rules.record(shot, ev); if (ev.type === 'pocket') sunk.push(`${ev.n}:${ev.pocket}`); }, 30);
    assert.deepEqual(predicted.pocketed.map((d) => `${d.n}:${d.pocket}`), sunk);
    for (const [n, at] of Object.entries(predicted.rest)) assert.deepEqual(at, [real.ball(+n).x, real.ball(+n).y]);
  }
});

test('reasons follow the branch taken and claim no probabilities', () => {
  const texts = [];
  for (const level of ['beginner', 'intermediate', 'advanced', 'professional']) {
    const { world, state } = pool();
    const { analysis } = think(world, state, level, { record: true });
    const reasons = CS.analysis.explain(analysis);
    assert.ok(reasons.length, level);
    texts.push(...reasons);
  }
  // Nothing can be potted: the only ball of the group is behind a wall of others.
  const world = layout('pool', [0, 0.1, 0.635], [1, 2.3, 0.635], [9, 0.3, 0.635], [10, 0.29, 0.69], [11, 0.29, 0.58],
    [12, 0.2, 0.74], [13, 0.2, 0.53], [8, 2.3, 0.2]);
  const state = CS.rules.pool.createState({ breaker: 0 });
  Object.assign(state, { breakShot: false, ballInHand: false, kitchen: false, groups: ['solids', 'stripes'] });
  const { analysis } = think(world, state, 'beginner', { record: true });
  assert.ok(['no-pot', 'stuck', 'safety-better'].includes(analysis.why), analysis.why);
  texts.push(...CS.analysis.explain(analysis));
  for (const text of texts) assert.doesNotMatch(text, /%|probab|likel|chance|odds/i);
});

test('the chosen shot is drawn more strongly than the alternatives', () => {
  const { world, state } = pool();
  const move = think(world, state, 'advanced', { record: true });
  const plan = CS.insight.makePlan(world, state, move.analysis, move);
  const without = CS.insight.planLayer(plan, world.table, false);
  const with_ = CS.insight.planLayer(plan, world.table, true);
  const extra = with_.lines.slice(0, with_.lines.length - without.lines.length);
  assert.ok(extra.length, 'alternatives add lines');
  const alpha = (color) => Number((color.match(/rgba\(.*,([\d.]+)\)/) || [0, 1])[1]);
  const faint = Math.max(...extra.map((l) => alpha(l.color)));
  const strong = without.lines.filter((l) => l.width >= 2.4);
  assert.ok(strong.length);
  for (const line of strong) {
    assert.ok(alpha(line.color) > 2 * faint, line.color);
    assert.ok(extra.every((e) => e.width < line.width));
  }
});

test('the opening break and a snooker shot can be analysed too', () => {
  for (const kind of ['pool', 'snooker']) {
    const rules = CS.rules[kind];
    const world = rules.createWorld(seeded(3));
    const state = rules.createState({ breaker: 0 });
    const move = think(world, state, 'advanced', { record: true });
    const { analysis } = move;
    assert.ok(analysis.candidates.includes(analysis.selected), kind);
    assert.ok(CS.analysis.explain(analysis).length, kind);
    assert.ok(analysis.selected.cuePos, kind);
    assert.ok(CS.analysis.predict(world, state, analysis.selected).contact, kind);
  }
});
