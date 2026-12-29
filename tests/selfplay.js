// Computer-vs-computer matches: node tests/selfplay.js [games] [levelA] [levelB]
const Pool = require('./load.js');
const { rules, ai, createRack, powerToSpeed } = Pool;
const { H, HEAD_X } = Pool.config;

const games = Number(process.argv[2] || 4);
const levels = [process.argv[3] || 'medium', process.argv[4] || 'medium'];
const wins = [0, 0];
let unfinished = 0;

for (let g = 0; g < games; g++) {
  const world = createRack();
  const state = rules.createState(g % 2);
  let shots = 0, fouls = 0, potted = 0, thinkMax = 0;
  let reason = '';

  while (state.winner === null && shots < 200) {
    const started = Date.now();
    const gen = ai.plan(world, state, levels[state.turn]);
    let step;
    while (!(step = gen.next()).done);
    thinkMax = Math.max(thinkMax, Date.now() - started);
    const move = step.value;

    if (move.cuePos) Object.assign(world.cue, move.cuePos, { active: true });
    const rec = rules.createShot(state, world, move.calledPocket);
    world.strike(move.angle, powerToSpeed(move.power), move.side, move.vert);
    let t = 0;
    while (world.isMoving() && t < 30) {
      t += world.step();
      for (const ev of world.events.splice(0)) rules.record(rec, ev);
    }
    const res = rules.evaluate(state, rec);
    shots++;
    if (res.foul) fouls++;
    potted += rec.pocketed.filter((p) => p.n).length;
    reason = res.winReason || '';
    if (res.spotEight) world.spot(8);
    if (!world.cue.active) {
      Object.assign(world.cue, { active: true, x: HEAD_X, y: H / 2 });
      let x = HEAD_X;
      while (!world.canPlace(x, H / 2, false)) x -= 3;
      world.cue.x = x;
    }
  }

  if (state.winner === null) unfinished++;
  else wins[state.winner]++;
  console.log(
    `game ${g + 1}: winner=${state.winner} shots=${shots} potted=${potted} fouls=${fouls} ` +
    `slowest think=${thinkMax}ms ${reason}`
  );
}
console.log(`wins ${levels[0]}=${wins[0]} ${levels[1]}=${wins[1]} unfinished=${unfinished}`);
process.exit(unfinished ? 1 : 0);
