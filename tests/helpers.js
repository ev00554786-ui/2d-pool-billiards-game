const CS = require('./load.js');

const { World, createBall, tables } = CS;

/* table('pool', [n, x, y], ...) */
const layout = (kind, ...balls) => new World(tables[kind], balls.map(([n, x, y]) => createBall(n, x, y)));

const run = (world, limit = 60) => {
  const events = [];
  const time = world.run((ev) => events.push(ev), limit);
  return { events, time };
};

/* Deterministic random numbers for repeatable "random" tests. */
const seeded = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

module.exports = { CS, layout, run, seeded };
