// Browser test through the real UI. Needs Playwright: node tests/e2e.js [screenshot-dir]
const { chromium, devices } = require('playwright');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const url = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const shots = process.argv[2];
const errors = [];
let passed = 0;

async function open(browser, options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.Pool && Pool.app);
  return page;
}

const snap = async (page, name) => {
  if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
};
const game = (page, fn, arg) => page.evaluate(`(${fn})(Pool.app.game, ${JSON.stringify(arg ?? null)})`);
const phase = (page) => game(page, (g) => g.phase);
const settle = (page, phases = ['aim', 'place', 'decision', 'over']) =>
  page.waitForFunction((p) => p.includes(Pool.app.game.phase), phases, { timeout: 60000 });

/* World coordinates -> page coordinates. */
const at = (page, x, y) => page.evaluate(([x, y]) => {
  const r = Pool.app.renderer;
  const rect = r.canvas.getBoundingClientRect();
  const [sx, sy] = r.toScreen(x, y);
  return { x: rect.left + sx / r.dpr, y: rect.top + sy / r.dpr };
}, [x, y]);

async function dragShot(page, toward, pull) {
  const cue = await game(page, (g) => ({ x: g.world.cue.x, y: g.world.cue.y }));
  const d = Math.hypot(toward.x - cue.x, toward.y - cue.y);
  const ux = (toward.x - cue.x) / d, uy = (toward.y - cue.y) / d;
  const from = await at(page, toward.x, toward.y);
  const to = await at(page, toward.x - ux * pull, toward.y - uy * pull);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

/* Keep only the listed balls, at the given positions. */
const layout = (page, positions, extra = {}) => game(page, (g, { positions, extra }) => {
  for (const b of g.world.balls) {
    const p = positions[b.n];
    b.active = !!p;
    b.dirty = true;
    if (p) [b.x, b.y] = p;
  }
  Object.assign(g.state, { breakShot: false, ballInHand: false, kitchen: false }, extra);
  g.startTurn();
}, { positions, extra });

async function step(name, fn) {
  await fn();
  passed++;
  console.log('ok -', name);
}

(async () => {
  const browser = await chromium.launch();
  const page = await open(browser, { viewport: { width: 1280, height: 760 } });

  await step('main menu offers Play, Game Mode and Restart', async () => {
    for (const label of ['Play', 'Game Mode', 'Restart']) {
      assert.ok(await page.getByRole('button', { name: label, exact: true }).first().isVisible(), label);
    }
  });

  await step('game mode switches to two players', async () => {
    await page.click('#menu-mode');
    await page.click('[data-mode="pvp"]');
    assert.ok(await page.locator('#difficulty').isHidden());
    await snap(page, 'mode');
    await page.click('#mode-back');
    await page.click('#menu-play');
    assert.equal(await phase(page), 'aim');
    assert.equal(await page.textContent('#player0 .name'), 'Player 1');
  });

  await step('dragging back and releasing breaks the rack', async () => {
    await page.waitForTimeout(900);
    await dragShot(page, { x: 750, y: 252 }, 240);
    assert.match(await phase(page), /stroke|roll/);
    await settle(page);
    const moved = await game(page, (g) => g.world.balls.filter((b) => b.n && Math.abs(b.x - 750) > 100).length);
    assert.ok(moved > 3, `only ${moved} balls scattered`);
  });

  await step('a scratch is a foul and the opponent places the cue ball', async () => {
    await layout(page, { 0: [120, 120], 1: [600, 250], 9: [700, 300], 8: [800, 200] }, { turn: 0 });
    await dragShot(page, { x: 20, y: 20 }, 120);
    await settle(page);
    assert.equal(await phase(page), 'place');
    assert.equal(await game(page, (g) => g.state.turn), 1);
    assert.match(await page.textContent('#toast'), /Foul!.*Scratch/);
    await snap(page, 'ball-in-hand');
    // An occupied spot is refused, a free one accepted.
    let p = await at(page, 600, 250);
    await page.mouse.click(p.x, p.y);
    assert.equal(await phase(page), 'place');
    p = await at(page, 400, 350);
    await page.mouse.click(p.x, p.y);
    assert.equal(await phase(page), 'aim');
    const cue = await game(page, (g) => [g.world.cue.x, g.world.cue.y]);
    assert.ok(Math.abs(cue[0] - 400) < 2 && Math.abs(cue[1] - 350) < 2, String(cue));
  });

  await step('the placed cue ball can be dragged again', async () => {
    const from = await at(page, 400, 350);
    const to = await at(page, 300, 150);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
    assert.equal(await phase(page), 'aim');
    assert.ok(Math.abs(await game(page, (g) => g.world.cue.x) - 300) < 2);
  });

  await step('right-click cancels a charged shot', async () => {
    const a = await at(page, 600, 150);
    const b = await at(page, 450, 150);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y);
    assert.ok(await game(page, (g) => g.power) > 0.5);
    await page.mouse.down({ button: 'right' });
    await page.mouse.up({ button: 'right' });
    await page.mouse.up();
    assert.equal(await phase(page), 'aim');
    assert.equal(await game(page, (g) => g.power), 0);
  });

  await step('the power bar shoots, and the menu pauses the balls', async () => {
    const box = await page.locator('#power .track').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.8, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(() => Pool.app.game.phase === 'roll');
    await page.waitForTimeout(150);
    await page.keyboard.press('Escape');
    const before = await game(page, (g) => g.world.cue.x);
    await page.waitForTimeout(300);
    assert.equal(await game(page, (g) => g.world.cue.x), before);
    assert.equal(await page.textContent('#menu-play'), 'Resume');
    await page.click('#menu-play');
    await settle(page);
  });

  await step('spin control sets and resets the strike point', async () => {
    await layout(page, { 0: [300, 250], 1: [600, 250], 9: [700, 100], 8: [800, 400] });
    const box = await page.locator('#spin').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 8);
    assert.ok(await game(page, (g) => g.spin.vert) < -0.3);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    assert.equal(await game(page, (g) => g.spin.vert), 0);
  });

  await step('the 8-ball needs a called pocket, then wins the rack', async () => {
    await layout(page, { 0: [800, 130], 8: [900, 80], 9: [400, 300] },
      { turn: 0, groups: ['solids', 'stripes'] });
    assert.equal(await page.textContent('#player0 .group'), 'On the 8-ball');
    await dragShot(page, { x: 888, y: 86 }, 90);
    assert.equal(await phase(page), 'aim', 'shot is held until a pocket is called');
    assert.match(await page.textContent('#toast'), /Call your pocket/);
    const pocket = await at(page, 998, 4);
    await page.mouse.click(pocket.x, pocket.y);
    assert.equal(await game(page, (g) => g.calledPocket), 2);
    await snap(page, 'call-pocket');
    // Ghost-ball aim for the top-right pocket.
    // Regression: aiming presses near other pockets must not move the call.
    for (const [x, y] of [[975, 25], [500, 12], [25, 475]]) {
      const near = await at(page, x, y);
      await page.mouse.click(near.x, near.y);
      assert.equal(await game(page, (g) => g.calledPocket), 2, `press near ${x},${y}`);
    }
    await page.click('#btn-pocket');
    const other = await at(page, 4, 496);
    await page.mouse.click(other.x, other.y);
    assert.equal(await game(page, (g) => g.calledPocket), 3, 'changing on request');
    await page.click('#btn-pocket');
    await page.mouse.click(pocket.x, pocket.y);
    assert.equal(await game(page, (g) => g.calledPocket), 2);
    const aim = await game(page, () => {
      const d = Math.hypot(992 - 900, 8 - 80);
      return { x: 900 - ((992 - 900) / d) * 24, y: 80 - ((8 - 80) / d) * 24 };
    });
    await dragShot(page, aim, 70);
    await settle(page);
    assert.equal(await phase(page), 'over');
    assert.equal(await page.textContent('#result-title'), 'Player 1 wins');
    assert.deepEqual(await game(page, (g) => g.score), [1, 0]);
    await page.waitForTimeout(400);
    await snap(page, 'result');
  });

  await step('play again racks all 16 balls and keeps the score', async () => {
    await page.click('#again');
    assert.equal(await game(page, (g) => g.world.balls.filter((b) => b.active).length), 16);
    assert.deepEqual(await game(page, (g) => g.score), [1, 0]);
  });

  await step('a soft break offers to play on or re-rack', async () => {
    await game(page, (g) => { g.aimAt(750, 250); g.shoot(0.3); });
    await settle(page);
    assert.equal(await phase(page), 'decision');
    await snap(page, 'illegal-break');
    await page.click('#rerack');
    assert.equal(await game(page, (g) => g.state.breakShot), true);
    assert.equal(await game(page, (g) => g.state.turn), 1);
  });

  await step('restart button starts a fresh rack mid-shot', async () => {
    await game(page, (g) => { g.aimAt(750, 250); g.shoot(1); });
    await page.waitForTimeout(400);
    await page.click('#btn-restart');
    assert.equal(await phase(page), 'aim');
    assert.equal(await game(page, (g) => g.world.isMoving()), false);
  });

  await step('the computer takes its turn on screen', async () => {
    await page.click('#btn-menu');
    await page.click('#menu-mode');
    await page.click('[data-mode="ai"]');
    await page.click('[data-level="hard"]');
    await page.click('#mode-back');
    assert.equal(await page.textContent('#menu-play'), 'Play', 'a mode change starts a new match');
    await page.click('#menu-play');
    await game(page, (g) => { g.newGame(1); });
    assert.equal(await phase(page), 'ai');
    await page.waitForFunction(() => Pool.app.game.phase === 'roll', null, { timeout: 30000 });
    await page.waitForTimeout(500);
    await snap(page, 'computer-break');
    await settle(page, ['aim', 'place', 'decision', 'over', 'ai']);
  });

  await step('cue, collision and pocket sounds are generated', async () => {
    const p = await open(browser, { viewport: { width: 1000, height: 700 } });
    await p.evaluate(() => {
      window.sounds = 0;
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (...a) { window.sounds++; return start.apply(this, a); };
    });
    await p.click('#menu-play');
    const count = () => p.evaluate(() => window.sounds);
    await layout(p, { 0: [800, 130], 1: [900, 80], 9: [400, 300], 8: [500, 400] });
    const before = await count();
    await game(p, (g) => { g.aimAt(890, 85.6); g.shoot(0.5); });
    await settle(p);
    assert.ok(await count() - before >= 4, 'cue + click + pocket');
    await p.click('#btn-sound');
    const muted = await count();
    await game(p, (g) => { g.setPower(0); if (g.phase === 'place') g.dropHand(); g.shoot(0.6); });
    await settle(p);
    assert.equal(await count(), muted, 'silent when muted');
    await p.context().close();
  });

  await step('full computer matches always reach a winner', async () => {
    for (const level of ['easy', 'medium', 'hard']) {
      const result = await game(page, (g, level) => {
        g.settings.difficulty = level;
        g.isAI = () => true;
        g.newGame(0);
        let frames = 0;
        while (g.phase !== 'over' && frames++ < 200000) g.update(0.05);
        delete g.isAI;
        return { phase: g.phase, winner: g.state.winner, minutes: (frames * 0.05) / 60 };
      }, level);
      assert.equal(result.phase, 'over', `${level}: ${JSON.stringify(result)}`);
    }
  });

  await step('the table stands upright on a portrait phone and works by touch', async () => {
    const phone = await open(browser, { ...devices['iPhone 13'] });
    await snap(phone, 'phone-menu');
    await phone.tap('#menu-play');
    await phone.waitForTimeout(1200);
    assert.equal(await phone.evaluate(() => Pool.app.renderer.portrait), true);
    const cdp = await phone.context().newCDPSession(phone);
    const touch = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
    const target = await at(phone, 750, 270);
    await touch('touchStart', target);
    await touch('touchEnd');
    assert.equal(await phase(phone), 'aim', 'tapping only aims');
    await snap(phone, 'phone-aim');
    const box = await phone.locator('#power .track').boundingBox();
    const x = box.x + box.width / 2;
    await touch('touchStart', { x, y: box.y + 4 });
    for (let i = 1; i <= 6; i++) await touch('touchMove', { x, y: box.y + 4 + (box.height * 0.9 * i) / 6 });
    await touch('touchEnd');
    assert.match(await phase(phone), /stroke|roll/);
    const scrolls = await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(scrolls, false);
  });

  await step('layouts fit small, sideways and large screens', async () => {
    for (const [name, width, height] of [['small', 360, 640], ['sideways', 844, 390], ['desktop', 1920, 1080]]) {
      const p = await open(browser, { viewport: { width, height } });
      await p.click('#menu-play');
      await p.waitForTimeout(900);
      const fit = await p.evaluate(() => [...document.querySelectorAll('#hud, #bar, #power, #table')].every((el) => {
        const r = el.getBoundingClientRect();
        return r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
      }));
      await snap(p, `layout-${name}`);
      assert.ok(fit, `${name} overflows`);
    }
  });

  await browser.close();
  assert.deepEqual(errors, [], 'no errors in the console');
  console.log(`\n${passed} browser checks passed, no console errors`);
})().catch((e) => {
  console.error(e);
  console.error('console errors:', errors);
  process.exit(1);
});
