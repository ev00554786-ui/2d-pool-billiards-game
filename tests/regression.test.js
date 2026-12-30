/* Regressions, driven through the real Game with a stand-in for the screen. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { CS, seeded } = require('./helpers.js');
for (const file of ['audio', 'storage', 'render/balls', 'ai/geometry', 'ai/search', 'ai/pool', 'ai/snooker',
  'analysis', 'assist', 'game', 'insight']) require(`../js/${file}.js`);

/* ---------- Driving a game ---------- */

function newGame(config = {}) {
  const game = new CS.Game(CS.storage.clean(null));
  game.toasts = [];
  game.ui = {
    refresh() {}, setPower() {}, setSpin() {}, history() {}, hideOverlays() {}, showDecision() {}, showResult() {},
    toast: (text) => game.toasts.push(text)
  };
  game.startMatch({ ...game.configFrom(game.settings), opponent: 'local', ...config });
  game.paused = false;
  return game;
}

/* Run frames until `done`, failing instead of looping for ever. */
function until(game, done, what = 'the game to move on', frames = 60000) {
  for (let i = 0; i < frames; i++) {
    if (done(game)) return;
    game.update(1 / 60);
  }
  assert.fail(`timed out waiting for ${what}`);
}
const play = (game, seconds) => { for (let i = 0; i < seconds * 60; i++) game.update(1 / 60); };
const settle = (game) => until(game, (g) => ['aim', 'place', 'decision', 'over'].includes(g.phase), 'the balls to stop');

/* Put `positions` ({n: [x, y]}) on the table, mid-frame, and start the turn. */
function arrange(game, positions, state = {}) {
  for (const b of game.world.balls) {
    const at = positions[b.n];
    b.active = !!at;
    if (at) [b.x, b.y] = at;
  }
  Object.assign(game.state, { breakShot: false, ballInHand: false, kitchen: false }, state);
  game.shots = 1;
  game.startTurn();
}

const copy = (value) => JSON.parse(JSON.stringify(value));

/* ---------- Recommendations must not outlive the shot they set up ---------- */

const eightBall = () => {
  const game = newGame();
  arrange(game, { 0: [1.27, 0.7], 8: [1.27, 0.25], 9: [2.0, 0.85] }, { groups: ['solids', 'stripes'], turn: 0 });
  return game;
};
const colourOn = () => {
  const game = newGame({ discipline: 'snooker' });
  arrange(game, { 0: [1.0, 0.9], 1: [2.6, 0.5], 16: [0.74, 1.2], 17: [0.74, 0.6], 19: [1.78, 0.89], 21: [3.2, 0.89] },
    { on: 'colour', turn: 0 });
  return game;
};
const freeBall = () => {
  const game = newGame({ discipline: 'snooker' });
  arrange(game, { 0: [1.0, 0.9], 1: [2.6, 0.9], 16: [0.74, 1.2], 19: [1.78, 0.89], 21: [1.15, 0.9] },
    { on: 'red', freeBall: true, turn: 0 });
  return game;
};

function advise(game) {
  assert.ok(game.findBestShot());
  until(game, (g) => g.advice.status === 'ready', 'the search');
  return game.advice;
}

function assertDetached(game, what) {
  assert.equal(game.adviceConfigured(), false, `${what}: still shown as set up`);
  assert.equal(game.insightLayer(), null, `${what}: the old trajectory is still drawn`);
  assert.ok(game.view().guide, `${what}: aiming assistance did not come back`);
  assert.equal(game.advice.status, 'ready', `${what}: it can no longer be re-applied`);
}

for (const [name, build] of [['8-ball', eightBall], ['a nominated colour', colourOn], ['a free ball', freeBall]]) {
  test(`an applied recommendation detaches on any manual change (${name})`, () => {
    const game = build();
    const advice = advise(game);
    assert.equal(game.adviceConfigured(), false, 'not set up until applied');
    assert.ok(game.insightLayer(), 'but drawn as a suggestion');
    assert.ok(game.applyAdvice());
    const setup = game.shotSetup();
    assert.equal(game.shots, 1, 'applying never fires');
    assert.equal(game.phase, 'aim');

    const changes = {
      power: () => game.setPower(game.power > 0.5 ? game.power - 0.2 : game.power + 0.2),
      'side spin': () => game.setSpin(game.spin.side > 0 ? -0.3 : 0.3, game.spin.vert),
      'top/back spin': () => game.setSpin(game.spin.side, game.spin.vert > 0 ? -0.3 : 0.3),
      'aim by key or wheel': () => game.nudgeAim(0.02),
      'aim by pointer': () => game.aimAt(game.world.cue.x + 0.3, game.world.cue.y + 0.2)
    };
    if (game.needsCall()) changes['called pocket'] = () => game.callPocket((game.calledPocket + 1) % 6);
    if (game.needsNomination()) {
      changes.nomination = () => game.nominate(game.nominees().find((n) => n !== game.nomination));
    }
    for (const [what, change] of Object.entries(changes)) {
      change();
      assertDetached(game, what);
      assert.ok(game.applyAdvice(), what);
      assert.equal(game.shotSetup(), setup, `${what}: re-applying restores everything together`);
      assert.ok(game.adviceConfigured() && game.insightLayer(), what);
    }
    // Asking again about the same table reuses the answer.
    assert.ok(game.findBestShot());
    assert.equal(game.advice, advice);
  });
}

test('the reported stale pocket: calling another pocket releases the recommended line', () => {
  const game = eightBall();
  advise(game);
  game.applyAdvice();
  const recommended = game.calledPocket;
  game.callPocket((recommended + 1) % 6);
  assertDetached(game, 'called pocket');
  assert.equal(game.aimHeld, false, 'free aiming again');
  game.callPocket(recommended);
  assert.equal(game.adviceConfigured(), false, 'calling it back does not silently re-attach');
});

test('after re-aiming, the nomination follows the aim again', () => {
  const game = colourOn();
  advise(game);
  game.applyAdvice();
  const recommended = game.nomination;
  const other = game.nominees().find((n) => n !== recommended &&
    (game.aimAngle = Math.atan2(game.world.ball(n).y - game.world.cue.y, game.world.ball(n).x - game.world.cue.x),
    game.world.castCue(game.aimAngle).ball === game.world.ball(n)));
  assert.ok(other, 'another colour is in sight');
  game.aimAt(game.world.ball(other).x, game.world.ball(other).y);
  assert.equal(game.nomination, other);
  // A colour the player picks by hand still stays picked.
  game.nominate(recommended);
  game.aimAt(game.world.ball(other).x, game.world.ball(other).y);
  assert.equal(game.nomination, recommended);
});

test('a custom power can still be taken along the applied line', () => {
  const game = eightBall();
  advise(game);
  game.applyAdvice();
  const angle = game.aimAngle;
  game.setPower(0.35);
  assert.equal(game.aimHeld, true);
  assert.equal(game.adviceConfigured(), false);
  assert.ok(game.shoot());
  assert.equal(game.aimAngle, angle);
  assert.equal(game.stroke.power, 0.35);
  settle(game);
  assert.equal(game.advice, null, 'a new table position discards it');
});

test('moving the cue ball or the table discards the recommendation', () => {
  for (const change of [
    (g) => { g.startPlacing(false); g.moveHand(0.5, 0.5); },
    (g) => { g.world.ball(9).x -= 0.1; },
    (g) => { g.state.turn = 1; }
  ]) {
    const game = eightBall();
    game.state.ballInHand = true;
    advise(game);
    game.applyAdvice();
    change(game);
    game.update(1 / 60);
    assert.equal(game.advice.status, 'stale');
    assert.equal(game.adviceConfigured(), false);
    assert.equal(game.insightLayer(), null);
    assert.equal(game.applyAdvice(), false);
  }
});

/* ---------- The preview shows the power that will be played ---------- */

const CUE_LINE = 'rgba(255,255,255,0.78)';

/* Shoot, noting where every ball stopped before the rules respot anything. */
function outcome(game, power) {
  const resolve = game.resolve;
  let result = null;
  game.resolve = function () {
    result = {
      balls: this.world.balls.map((b) => ({ n: b.n, x: b.x, y: b.y, active: b.active })),
      shot: this.shot
    };
    this.resolve = resolve;
    return resolve.call(this);
  };
  assert.ok(game.shoot(power), `power ${power} is accepted`);
  settle(game);
  return result;
}

function assertPreviewMatches(game, power) {
  game.setPower(power);
  const guide = game.view().guide;
  const before = game.world.balls.filter((b) => b.active).map((b) => ({ n: b.n, x: b.x, y: b.y }));
  const { balls, shot } = outcome(game, game.power);
  // The preview drops a last step shorter than a millimetre.
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.0015;
  const label = `power ${power}`;
  const moved = before.filter((from) => {
    const to = balls.find((b) => b.n === from.n);
    return !to.active || Math.hypot(to.x - from.x, to.y - from.y) > 0.0015;
  });
  // And nothing is drawn moving that stays put.
  for (const line of guide.lines) {
    const from = before.find((b) => near(line.points[0], [b.x, b.y]));
    const to = from && balls.find((b) => b.n === from.n);
    assert.ok(to && (!to.active || to.x !== from.x || to.y !== from.y), `${label}: a path for a ball that moves`);
  }
  for (const from of moved) {
    const line = guide.lines.find((l) => near(l.points[0], [from.x, from.y]));
    assert.ok(line, `${label}: ball ${from.n} has a path`);
    const to = balls.find((b) => b.n === from.n);
    const drop = shot.pocketed.find((p) => p.n === from.n);
    if (drop) {
      const pocket = game.world.table.pockets[drop.pocket];
      const end = line.points.at(-1);
      assert.ok(Math.hypot(end[0] - pocket.x, end[1] - pocket.y) < 0.12, `${label}: ball ${from.n} drops`);
    } else assert.ok(near(line.points.at(-1), [to.x, to.y]), `${label}: ball ${from.n} rests where shown`);
  }
  const sunk = guide.marks.filter((m) => m.cross || !game.world.balls.some((b) => near([b.x, b.y], [m.x, m.y])));
  if (shot.pocketed.length) assert.ok(sunk.length, `${label}: pockets marked`);
  if (shot.firstHit !== null) {
    const object = guide.lines.find((l) => l.color === '#ffd166');
    const hit = before.find((b) => b.n === shot.firstHit);
    if (object) assert.ok(near(object.points[0], [hit.x, hit.y]), `${label}: first contact`);
  }
}

/* The same table every time, so a failure can be repeated. */
function previewGame(discipline, random = () => 0.5) {
  const game = newGame({ discipline });
  game.world = CS.rules[discipline].createWorld(random);
  game.settings.aimAssist = 'trajectory';
  game.saveCheckpoint();
  game.aimAtBestGuess();
  return game;
}

test('one minimum power: below it the default preview, from it the real stroke', () => {
  assert.equal(CS.MIN_SHOT_POWER, 0.015);
  const game = previewGame('pool');
  const preview = (p) => { game.setPower(p); return JSON.stringify(game.view().guide); };
  const usual = preview(0.45);
  for (const p of [0, 0.01, 0.0149]) {
    assert.equal(preview(p), usual, `power ${p} shows the default preview`);
    assert.equal(game.shoot(), false, `power ${p} is not a shot`);
    assert.equal(game.phase, 'aim');
  }
  for (const p of [0.015, 0.02, 0.021]) assert.notEqual(preview(p), usual, `power ${p} shows itself`);
});

for (const discipline of ['pool', 'snooker']) {
  test(`the trajectory preview matches the ${discipline} stroke at every power`, () => {
    for (const power of [0.015, 0.02, 0.021, 0.1, 0.45, 0.6, 1]) {
      const game = previewGame(discipline);
      assertPreviewMatches(game, power);
    }
  });
}

test('a long roll is previewed to the end, spin included', () => {
  // [angle in 48ths of a turn, side, top/back, power]: each rolls for over eleven seconds.
  for (const [turn, side, vert, power] of [[45, 0.4, 0.2, 0.8], [0, 0, -0.45, 0.8], [0, 0, 0, 0.8], [45, 0.4, 0.2, 1]]) {
    const game = previewGame('snooker');
    game.aimAngle = (turn * 2 * Math.PI) / 48;
    game.setSpin(side, vert);
    const rolled = game.world.clone();
    rolled.strike(game.aimAngle, CS.powerToSpeed(rolled.table, power), game.spin.side, game.spin.vert);
    assert.ok(rolled.run(null, 60) > 11, 'still a long roll');
    assertPreviewMatches(game, power);
  }
});

/* ---------- Changing the viewing mode during the computer's turn ---------- */

function computerTurn(mode = 'normal') {
  const game = newGame({ opponent: 'ai', level: 'beginner' });
  game.settings.aiView = mode;
  arrange(game, { 0: [0.7, 0.8], 3: [1.6, 0.5], 6: [0.5, 0.3], 11: [1.9, 0.9], 8: [1.2, 0.2] }, { turn: 1 });
  return game;
}
const stage = (game) => (game.phase === 'ai' ? game.ai.stage : game.phase);
const reach = (game, name) => until(game, (g) => stage(g) === name, `the ${name} stage`);

/* Record every stroke the cue makes. */
function strokes(game) {
  const list = [];
  const strike = game.world.strike.bind(game.world);
  game.world.strike = (angle, speed, side, vert) => {
    list.push({ angle, speed, side, vert });
    return strike(angle, speed, side, vert);
  };
  return list;
}

const assertPlays = (game, move, list) => {
  until(game, () => list.length > 0, 'the stroke');
  const [stroke] = list;
  assert.equal(stroke.angle, move.angle);
  assert.ok(Math.abs(stroke.speed - move.speed) < 1e-9);
  assert.deepEqual([stroke.side, stroke.vert], [move.side, move.vert]);
  assert.equal(list.length, 1, 'exactly one stroke');
};

/* A search that must not run again once the move is chosen. */
function withoutSearching(fn) {
  const plan = CS.ai.plan;
  CS.ai.plan = () => assert.fail('the move was searched for again');
  try { fn(); } finally { CS.ai.plan = plan; }
}

for (const [from, start] of [['lining up', 'normal'], ['waiting for confirm', 'tutorial'], ['pulling back', 'normal']]) {
  test(`switching to tutorial while ${from} waits for Confirm Shot`, () => {
    const game = computerTurn(start);
    reach(game, from === 'lining up' ? 'aim' : from === 'pulling back' ? 'pull' : 'confirm');
    const move = game.ai.move;
    const list = strokes(game);
    withoutSearching(() => {
      game.setViewMode('tutorial');
      play(game, 5);
      assert.equal(stage(game), 'confirm');
      assert.equal(list.length, 0);
      assert.equal(game.power, 0);
      assert.equal(game.aimAngle, move.angle);
      assert.ok(game.aiPlan && game.insightLayer(), 'the plan is drawn, even if chosen in normal mode');
      assert.ok(game.confirmShot());
      assertPlays(game, move, list);
    });
  });
}

test('leaving tutorial releases the wait; normal and visual never need confirming', () => {
  for (const mode of ['normal', 'visual']) {
    const game = computerTurn('tutorial');
    reach(game, 'confirm');
    const move = game.ai.move;
    const list = strokes(game);
    withoutSearching(() => {
      game.paused = true; // the settings menu is where the mode is changed
      game.setViewMode(mode);
      game.paused = false;
      assert.equal(stage(game), 'aim');
      assert.equal(game.confirmShot(), false);
      assertPlays(game, move, list);
    });
  }
});

test('switching back and forth neither freezes nor doubles the stroke', () => {
  const game = computerTurn('visual');
  reach(game, 'aim');
  const move = game.ai.move;
  const list = strokes(game);
  withoutSearching(() => {
    for (let i = 0; i < 40; i++) { game.cycleViewMode(); play(game, 0.05); }
    game.setViewMode('tutorial');
    assert.equal(stage(game), 'confirm');
    assert.ok(game.confirmShot());
    // Once confirmed it is committed: coming back to tutorial does not ask again.
    game.setViewMode('normal');
    game.setViewMode('tutorial');
    assert.equal(stage(game), 'aim');
    assertPlays(game, move, list);
  });
});

test('tutorial chosen while the computer is thinking applies to that shot', () => {
  const game = computerTurn('normal');
  assert.equal(stage(game), 'think');
  game.setViewMode('tutorial');
  reach(game, 'confirm');
  assert.ok(game.aiPlan.analysis.candidates.length > 1, 'the search was recorded');
});

test('tutorial chosen during the stroke says it starts with the next shot', () => {
  const game = computerTurn('normal');
  reach(game, 'stroke');
  game.setViewMode('tutorial');
  assert.match(game.toasts.at(-1), /next shot/);
  settle(game);
  if (game.phase === 'over') return;
  arrange(game, { 0: [0.7, 0.8], 3: [1.6, 0.5], 8: [1.2, 0.2], 11: [1.9, 0.9] }, { turn: 1 });
  reach(game, 'confirm');
});

/* ---------- Saving and restoring while a foul is being decided ---------- */

const snapshot = (g) => copy({
  phase: g.phase, state: g.state, score: g.score, frame: g.frame, breaker: g.breaker, shots: g.shots,
  history: g.history, decision: g.decision, balls: g.world.balls.map((b) => [b.n, b.x, b.y, b.active])
});

/* A new page: a new game, given what the old one saved. */
function reload(game) {
  const saved = copy(game.serialize());
  const next = newGame();
  assert.ok(next.restore(saved));
  next.paused = false;
  return next;
}

/* The same choice before and after a reload must leave the same game. */
function assertDecisions(make, expected) {
  const options = make().decision.options.map((o) => o.id);
  assert.deepEqual(options, expected);
  for (const option of options) {
    const game = make();
    const restored = reload(game);
    assert.deepEqual(snapshot(restored), snapshot(game), 'restored as saved');
    assert.deepEqual(snapshot(reload(restored)), snapshot(game), 'and again');
    const scores = game.state.scores && game.state.scores.slice();
    const random = Math.random;
    try {
      for (const g of [game, restored]) {
        Math.random = seeded(11); // a new rack is shuffled
        g.decide(option);
      }
    } finally {
      Math.random = random;
    }
    assert.deepEqual(snapshot(restored), snapshot(game), option);
    assert.equal(restored.decision, null);
    const once = snapshot(restored);
    restored.decide(option);
    assert.deepEqual(snapshot(restored), once, 'a decision resolves once');
    assert.deepEqual(restored.state.scores, scores, 'no second penalty');
    assert.deepEqual(snapshot(reload(restored)), snapshot(restored), 'saving afterwards holds no decision');
  }
}

function snookerFoul(positions, aim, power, state = {}) {
  const game = newGame({ discipline: 'snooker' });
  if (positions) arrange(game, positions, { turn: 0, ...state });
  game.aimAngle = aim;
  assert.ok(game.shoot(power));
  settle(game);
  assert.equal(game.phase, 'decision');
  return game;
}

test('snooker: a foul and a miss survives a reload (play, again, replace)', () => {
  const make = () => snookerFoul(null, Math.PI, 0.1);
  assert.deepEqual(make().state.scores, [0, 4]);
  assertDecisions(make, ['play', 'again', 'replace']);
});

test('snooker: a free ball survives a reload', () => {
  const make = () => snookerFoul({ 0: [1.0, 0.9], 1: [2.5, 0.9], 21: [1.15, 0.9] }, Math.PI, 0.03);
  assert.equal(make().state.freeBall, true);
  assertDecisions(make, ['play', 'again']);
});

test('snooker: a cue ball scratch and a penalty survive a reload', () => {
  const corner = () => snookerFoul({ 0: [0.2, 0.2], 1: [2.5, 0.9], 21: [3.2, 0.9] }, Math.atan2(-0.2, -0.2), 0.3);
  assert.equal(corner().state.ballInHand, true);
  assertDecisions(corner, ['play', 'again']);
  const black = () => snookerFoul({ 0: [1.0, 0.9], 1: [2.5, 0.3], 21: [1.3, 0.9] }, 0, 0.2);
  assert.deepEqual(black().state.scores, [0, 7]);
  assertDecisions(black, ['play', 'again', 'replace']);
});

test('8-ball: an illegal break survives a reload (accept, re-rack, break again)', () => {
  const make = () => {
    const game = newGame();
    assert.ok(game.shoot(0.25));
    settle(game);
    assert.equal(game.phase, 'decision');
    return game;
  };
  const random = Math.random;
  try {
    // Every call must deal the same rack.
    assertDecisions(() => { Math.random = seeded(3); return make(); }, ['accept', 'rerack', 'rebreak']);
  } finally {
    Math.random = random;
  }
});

test('a save without a decision (as older versions wrote) still restores', () => {
  const game = snookerFoul(null, Math.PI, 0.1);
  const saved = copy(game.serialize());
  delete saved.game.decision;
  const restored = newGame();
  assert.ok(restored.restore(saved));
  assert.equal(restored.phase, 'aim');
  assert.equal(restored.decision, null);
});

test('a save made while the balls are rolling returns to the start of that stroke', () => {
  const game = newGame();
  const before = copy(game.serialize());
  game.shoot(0.6);
  play(game, 0.5);
  assert.equal(game.phase, 'roll');
  assert.deepEqual(copy(game.serialize()), before);
});

/* ---------- The computer's clock stops while it is suspended ---------- */

/* Think on a clock that moves a little on each reading, and `pause` ms at every
 * suspension: what a frame, or the pause menu, does between slices of work. */
function thinkOnClock({ discipline, level, state: extra = {}, pause = 0, onCanPlace }) {
  const rules = CS.rules[discipline];
  const world = discipline === 'pool'
    ? new CS.World(CS.tables.pool, [[0, 0.7, 0.8], [3, 1.6, 0.5], [6, 0.5, 0.3], [11, 1.9, 0.9], [8, 1.2, 0.2]]
      .map(([n, x, y]) => CS.createBall(n, x, y)))
    : rules.createWorld(() => 0.5);
  const state = rules.createState({ breaker: 0 });
  Object.assign(state, { breakShot: false, ballInHand: true, kitchen: false }, extra);
  const now = performance.now;
  const canPlace = CS.World.prototype.canPlace;
  let time = 0;
  try {
    performance.now = () => (time += 0.01);
    if (onCanPlace) {
      CS.World.prototype.canPlace = function (...args) { time += onCanPlace; return canPlace.apply(this, args); };
    }
    const gen = CS.ai.plan(world, state, level, { random: seeded(7), record: true });
    let step;
    while (!(step = gen.next()).done) time += pause;
    const { analysis, ...move } = step.value;
    const { predicted, ...selected } = analysis.selected;
    return { move, selected, count: analysis.candidates.length };
  } finally {
    performance.now = now;
    CS.World.prototype.canPlace = canPlace;
  }
}

test('a suspended search makes the same decision with the same effort', () => {
  for (const level of ['intermediate', 'advanced', 'champion']) {
    for (const setup of [
      { discipline: 'pool' },
      { discipline: 'pool', state: { kitchen: true } },
      { discipline: 'snooker' }
    ]) {
      const steady = thinkOnClock({ ...setup, level });
      const paused = thinkOnClock({ ...setup, level, pause: 12000 });
      assert.deepEqual(paused, steady, `${level} ${JSON.stringify(setup)}`);
      assert.ok(steady.count > 1);
    }
  }
});

test('time spent placing the cue ball still counts against the budget', () => {
  const free = thinkOnClock({ discipline: 'pool', level: 'champion' });
  const slow = thinkOnClock({ discipline: 'pool', level: 'champion', onCanPlace: 1000 });
  assert.ok(slow.count < free.count, `${slow.count} of ${free.count} candidates`);
});
