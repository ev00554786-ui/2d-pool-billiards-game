// Computer matches without a browser:
//   node tests/selfplay.js [pool|snooker] [frames] [levelA] [levelB]
const CS = require('./load.js');
const { seeded } = require('./helpers.js');

/* Play one rack or frame, exactly as the game would. */
function playFrame(kind, levels, seed, breaker = 0, maxShots = 400) {
  const rules = CS.rules[kind];
  const random = seeded(seed);
  let world = rules.createWorld(random);
  const state = rules.createState({ breaker });
  const stats = { shots: 0, fouls: 0, potted: 0, think: 0, slowest: 0, kinds: {}, reason: '' };

  while (state.winner === null && stats.shots < maxShots) {
    const started = Date.now();
    const gen = CS.ai.plan(world, state, levels[state.turn], { random });
    let step;
    while (!(step = gen.next()).done);
    const ms = Date.now() - started;
    stats.think += ms;
    stats.slowest = Math.max(stats.slowest, ms);
    const move = step.value;
    stats.kinds[move.kind] = (stats.kinds[move.kind] || 0) + 1;

    if (move.cuePos) world.place(0, move.cuePos);
    const shot = rules.createShot(state, world, move.declaration);
    world.strike(move.angle, move.speed, move.side, move.vert);
    world.run((ev) => rules.record(shot, ev), 60);
    const res = rules.evaluate(state, world, shot);
    stats.shots++;
    if (res.foul) stats.fouls++;
    stats.potted += shot.pocketed.filter((p) => p.n).length;
    stats.reason = res.reason || '';

    if (state.winner !== null) break;
    if (!world.cue.active) world.place(0, world.findPlace(world.table.headX - 0.05, world.table.H / 2, rules.placementZone(state), 0));
    if (res.options) {
      const option = CS.ai.chooseOption(world, state, levels[state.turn], res);
      if (rules.choose(state, world, option, res) === 'rack') {
        const next = state.turn;
        world = rules.createWorld(random);
        Object.assign(state, rules.createState({ breaker: next }));
      }
    }
  }
  return { state, stats };
}

module.exports = { playFrame };

if (require.main === module) {
  require('../js/ai/geometry.js');
  require('../js/ai/search.js');
  require('../js/ai/pool.js');
  require('../js/ai/snooker.js');
  const kind = process.argv[2] || 'pool';
  const frames = Number(process.argv[3] || 2);
  const levels = [process.argv[4] || 'advanced', process.argv[5] || 'advanced'];
  const wins = [0, 0];
  let unfinished = 0;
  for (let i = 0; i < frames; i++) {
    const { state, stats } = playFrame(kind, levels, 100 + i, i % 2);
    if (state.winner === null) unfinished++;
    else wins[state.winner]++;
    const score = state.scores ? ` score=${state.scores.join('-')} high=${state.highBreak.join('/')}` : '';
    console.log(
      `${kind} ${i + 1}: winner=${state.winner} shots=${stats.shots} potted=${stats.potted} fouls=${stats.fouls}${score} ` +
      `think avg=${Math.round(stats.think / stats.shots)}ms max=${stats.slowest}ms ${JSON.stringify(stats.kinds)} ${stats.reason}`
    );
  }
  console.log(`wins ${levels[0]}=${wins[0]} ${levels[1]}=${wins[1]} unfinished=${unfinished}`);
  process.exit(unfinished ? 1 : 0);
}
