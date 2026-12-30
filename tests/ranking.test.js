/* Player rank and the adaptive opponent. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { CS, seeded } = require('./helpers.js');
for (const file of ['audio', 'storage', 'ranking', 'render/balls', 'ai/geometry', 'ai/search', 'ai/pool', 'ai/snooker',
  'analysis', 'assist', 'game', 'insight']) require(`../js/${file}.js`);
const R = CS.ranking;

/* localStorage, in memory. */
function memory() {
  const items = new Map();
  return { getItem: (k) => (items.has(k) ? items.get(k) : null), setItem: (k, v) => items.set(k, String(v)) };
}
const store = (storage = memory()) => R.createStore(() => storage);

function newGame(ladder, config = {}) {
  const game = new CS.Game(CS.storage.clean(null));
  game.toasts = [];
  game.ui = {
    refresh() {}, setPower() {}, setSpin() {}, history() {}, hideOverlays() {}, showDecision() {}, showResult() {},
    toast: (text) => game.toasts.push(text)
  };
  game.ladder = ladder;
  game.startMatch({ ...game.configFrom(game.settings), opponent: 'ai', level: 'adaptive', ...config });
  game.paused = false;
  return game;
}

/* ---------- Strength ---------- */

test('whole strengths are exactly the five fixed levels', () => {
  R.LEVEL_NAMES.forEach((name, i) => {
    const tuned = R.tune(i + 1), level = CS.ai.LEVELS[name];
    for (const key of Object.keys(level)) {
      if (typeof level[key] === 'number') assert.ok(Math.abs(tuned[key] - level[key]) < 1e-9, `${name} ${key}`);
      else assert.deepEqual(tuned[key], level[key], `${name} ${key}`);
    }
  });
});

test('every step up in strength aims and weighs the shot more truly', () => {
  let last = R.tune(0);
  assert.ok(last.aim > CS.ai.LEVELS.beginner.aim, 'there is something gentler than Beginner');
  for (let s = 0.25; s <= 5; s += 0.25) {
    const next = R.tune(s);
    assert.ok(next.aim < last.aim && next.power < last.power, `strength ${s}`);
    assert.ok(R.aiRating(s) > R.aiRating(s - 0.25), `rating at ${s}`);
    last = next;
  }
  assert.equal(R.tune(-3).aim, R.tune(0).aim);
  assert.equal(R.tune(9).aim, R.tune(5).aim);
});

test('the search plays at the strength it is given', () => {
  const world = CS.rules.pool.createWorld(seeded(1));
  const state = CS.rules.pool.createState({ breaker: 0 });
  Object.assign(state, { breakShot: false });
  const think = (tuning) => {
    const gen = CS.ai.plan(world, state, 'beginner', { random: seeded(5), tuning });
    let step;
    while (!(step = gen.next()).done);
    return step.value;
  };
  // Same ideas and same dice: only the size of the execution error differs.
  const gentle = think(R.tune(0)), beginner = think(R.tune(1));
  assert.deepEqual(beginner, think(undefined));
  assert.notEqual(gentle.angle, beginner.angle);
});

test('the staircase settles where the player wins a little more often than not', () => {
  // A stand-in player of a fixed strength: the stronger the computer, the fewer wins.
  for (const player of [1, 2.5, 4]) {
    const random = seeded(11);
    const entry = R.clean(null).pool;
    let wins = 0, total = 0, skill = 0;
    for (let i = 0; i < 4000; i++) {
      const won = random() < 1 / (1 + Math.exp((entry.skill - player) * 2.5));
      R.record(entry, { won, skill: entry.skill, adaptive: true });
      if (i >= 200) { wins += won; total++; skill += entry.skill; }
    }
    assert.ok(Math.abs(wins / total - 0.58) < 0.03, `player ${player} wins ${wins / total}`);
    assert.ok(Math.abs(skill / total - player) < 0.35, `player ${player} meets ${skill / total}`);
  }
});

/* ---------- Rating ---------- */

test('tiers start at their thresholds', () => {
  assert.deepEqual([100, 899, 900, 1099, 1100, 1300, 1500, 1700, 1900, 3000].map(R.tierFor),
    ['Rookie', 'Rookie', 'Bronze', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Master']);
  assert.equal(R.nextTier(1000).name, 'Silver');
  assert.equal(R.nextTier(1900), null);
});

test('beating a stronger opponent is worth more, and losses cost rating', () => {
  const gain = (skill) => R.record(R.clean(null).pool, { won: true, skill }).delta;
  assert.ok(gain(5) > gain(2) && gain(2) > gain(1) && gain(1) > 0);
  const lost = R.record(R.clean(null).pool, { won: false, skill: 1 });
  assert.ok(lost.delta < 0 && lost.rated);
});

test('a win with Find Best Shot earns nothing, a loss still counts', () => {
  const entry = R.clean(null).pool;
  const win = R.record(entry, { won: true, skill: 2, adaptive: true, assisted: true });
  assert.deepEqual([win.rated, entry.rating, entry.skill, entry.wins], [false, 1000, R.START_SKILL, 0]);
  const loss = R.record(entry, { won: false, skill: 2, adaptive: true, assisted: true });
  assert.ok(loss.rated && entry.rating < 1000 && entry.losses === 1);
});

test('a fixed level changes the rating but not the adaptive strength', () => {
  const entry = R.clean(null).pool;
  R.record(entry, { won: true, skill: 4, adaptive: false });
  assert.ok(entry.rating > 1000);
  assert.equal(entry.skill, R.START_SKILL);
});

test('the rank is kept per game, survives a new visit and tolerates bad data', () => {
  const storage = memory();
  store(storage).record('snooker', { won: true, skill: 2, adaptive: true });
  assert.ok(store(storage).get('snooker').rating > 1000);
  assert.equal(store(storage).get('pool').rating, 1000);

  storage.setItem(R.KEY, '{"version":1,"pool":{"rating":"lots","skill":99,"wins":-4,"recent":[null,{"won":1}]}}');
  const pool = store(storage).get('pool');
  assert.deepEqual([pool.rating, pool.skill, pool.wins, pool.recent], [1000, 5, 0, []]);
  storage.setItem(R.KEY, 'not json');
  assert.equal(store(storage).get('pool').rating, 1000);

  const blocked = R.createStore(() => { throw new Error('storage blocked'); });
  blocked.record('pool', { won: true, skill: 1, adaptive: true });
  assert.ok(blocked.get('pool').rating > 1000, 'kept for this visit');
});

/* ---------- In the game ---------- */

test('winning raises the rank and strengthens the next frame, losing eases it', () => {
  for (const [winner, direction] of [[0, 1], [1, -1]]) {
    const ladder = store();
    const game = newGame(ladder, { raceTo: 3 });
    const before = game.aiSkill;
    assert.equal(game.name(1), 'AI Adaptive');
    game.finishFrame(winner, 'test');
    assert.equal(Math.sign(game.rankChange.delta), direction);
    game.nextFrame();
    assert.equal(Math.sign(game.aiSkill - before), direction);
    assert.equal(game.rankChange, null);
  }
});

test('the computer keeps one strength for the whole frame', () => {
  const ladder = store();
  const game = newGame(ladder);
  const skill = game.aiSkill;
  ladder.record('pool', { won: true, skill: 3, adaptive: true }); // another tab finishes a frame
  assert.equal(game.aiSkill, skill);
});

test('two-player frames are not ranked', () => {
  const ladder = store();
  const game = newGame(ladder, { opponent: 'local' });
  game.shots = 10;
  assert.equal(game.forfeits, false);
  game.finishFrame(0, 'test');
  assert.equal(game.rankChange, null);
  assert.equal(ladder.get('pool').rating, 1000);
});

test('leaving a frame that is under way counts as a loss', () => {
  for (const leave of [(g) => g.restartFrame(), (g) => g.startMatch(g.config)]) {
    const ladder = store();
    const game = newGame(ladder);
    game.shots = 3;
    assert.equal(game.forfeits, false);
    leave(game);
    assert.equal(ladder.get('pool').losses, 0, 'an early restart is free');
    game.shots = 4;
    assert.equal(game.forfeits, true);
    leave(game);
    assert.equal(ladder.get('pool').losses, 1);
    assert.match(game.toasts.at(-1), /counted as a loss/);
    leave(game);
    assert.equal(ladder.get('pool').losses, 1, 'only once');
  }
});

test('a finished frame cannot be forfeited as well', () => {
  const ladder = store();
  const game = newGame(ladder);
  game.shots = 8;
  game.finishFrame(0, 'test');
  game.nextFrame();
  assert.deepEqual([ladder.get('pool').wins, ladder.get('pool').losses], [1, 0]);
});

test('asking for the best shot marks the frame as practice', () => {
  const ladder = store();
  const game = newGame(ladder);
  game.startTurn();
  game.state.turn = 0;
  game.phase = 'aim';
  assert.ok(game.findBestShot());
  game.finishFrame(0, 'test');
  assert.equal(game.rankChange.rated, false);
  assert.equal(ladder.get('pool').rating, 1000);
});

test('a reload keeps the frame its strength and its practice mark', () => {
  const ladder = store();
  const game = newGame(ladder);
  game.assisted = true;
  const saved = JSON.parse(JSON.stringify(game.serialize()));
  ladder.record('pool', { won: true, skill: 3, adaptive: true });
  const again = newGame(ladder, { opponent: 'local' });
  assert.ok(again.restore(saved));
  assert.equal(again.aiSkill, game.aiSkill);
  assert.equal(again.assisted, true);
});
