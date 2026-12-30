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
  page.on('pageerror', (e) => errors.push(e.stack || String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto(url);
  await page.waitForFunction(() => window.CueSports && CueSports.app);
  return page;
}

const snap = async (page, name) => {
  if (!shots) return;
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
};
const game = (page, fn, arg) => page.evaluate(`(${fn})(CueSports.app.game, ${JSON.stringify(arg ?? null)})`);
const phase = (page) => game(page, (g) => g.phase);
const settle = (page, phases = ['aim', 'place', 'decision', 'over']) =>
  page.waitForFunction((p) => p.includes(CueSports.app.game.phase), phases, { timeout: 90000 });
const text = (page, selector) => page.textContent(selector);

/* Table coordinates -> page coordinates. */
const at = (page, x, y) => page.evaluate(([x, y]) => {
  const r = CueSports.app.renderer;
  const rect = r.canvas.getBoundingClientRect();
  const [sx, sy] = r.toScreen(x, y);
  return { x: rect.left + sx / r.dpr, y: rect.top + sy / r.dpr };
}, [x, y]);
const click = async (page, x, y) => {
  const p = await at(page, x, y);
  await page.mouse.click(p.x, p.y);
};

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

/* Start a match through the menus. */
async function start(page, { discipline = 'pool', opponent = 'local', level, raceTo = 1 } = {}) {
  if (await page.locator('#result').evaluate((n) => n.classList.contains('show'))) await page.click('#to-menu');
  if (!(await page.locator('#menu').evaluate((n) => n.classList.contains('show')))) {
    const live = await game(page, (g) => g.started);
    await page.click('#btn-pause');
    if (live) await page.click('#pause-main');
  }
  await page.click(discipline === 'pool' ? '#menu-pool' : '#menu-snooker');
  await page.click(`[data-opponent="${opponent}"]`);
  if (level) await page.click(`[data-level="${level}"]`);
  await page.click(`[data-raceto="${raceTo}"]`);
  await page.click('#setup-start');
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
  g.shots = 1;
  g.drops = [];
  g.decision = null;
  g.ui.hideOverlays();
  g.startTurn();
}, { positions, extra });

/* Cue ball, object ball and aim for a straight pot into `pocket`, in page. */
const straightPot = (page, pocket) => game(page, (g, pocket) => {
  const t = g.world.table;
  const p = t.pockets[pocket];
  const dx = t.W / 2 + (p.middle ? 0.14 : 0) - p.aim.x, dy = t.H / 2 - p.aim.y;
  const d = Math.hypot(dx, dy);
  const ux = dx / d, uy = dy / d;
  return {
    object: [p.aim.x + ux * 0.25, p.aim.y + uy * 0.25],
    cue: [p.aim.x + ux * 0.55, p.aim.y + uy * 0.55],
    angle: Math.atan2(-uy, -ux)
  };
}, pocket);

async function step(name, fn) {
  const t = Date.now();
  await fn();
  passed++;
  console.log(`ok - ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`);
}

(async () => {
  const browser = await chromium.launch();
  const page = await open(browser, { viewport: { width: 1280, height: 760 } });

  await step('main menu offers both games, both opponents, customization and settings', async () => {
    for (const label of ['American 8-Ball', 'Snooker', 'Play Against AI', 'Local Multiplayer', 'Customization', 'Settings']) {
      assert.ok(await page.getByRole('button', { name: new RegExp(`^${label}`) }).first().isVisible(), label);
    }
    await snap(page, 'menu');
  });

  await step('match setup has five AI levels and player names', async () => {
    await page.click('#menu-ai');
    assert.equal(await page.locator('[data-level]').count(), 5);
    await snap(page, 'setup');
    await page.click('[data-opponent="local"]');
    assert.ok(await page.locator('#difficulty').isHidden());
    await page.fill('#name0', 'Ana');
    await page.fill('#name1', 'Ben');
    await page.click('#setup-start');
    assert.equal(await phase(page), 'aim');
    assert.equal(await text(page, '#player0 .name'), 'Ana');
    assert.equal(await text(page, '#player1 .name'), 'Ben');
  });

  await step('dragging back and releasing breaks the rack', async () => {
    await page.waitForTimeout(900);
    await dragShot(page, { x: 1.9, y: 0.635 }, 0.6);
    assert.match(await phase(page), /stroke|roll/);
    await settle(page);
    const moved = await game(page, (g) => g.world.balls.filter((b) => b.n && Math.abs(b.x - 1.905) > 0.25).length);
    assert.ok(moved > 3, `only ${moved} balls scattered`);
    await snap(page, 'after-break');
  });

  await step('a scratch is a foul and the opponent places the cue ball', async () => {
    await layout(page, { 0: [0.3, 0.3], 1: [1.5, 0.635], 9: [1.8, 0.8], 8: [2.0, 0.5] }, { turn: 0 });
    await dragShot(page, { x: 0.0, y: 0.0 }, 0.3);
    await settle(page);
    assert.equal(await phase(page), 'place');
    assert.equal(await game(page, (g) => g.state.turn), 1);
    assert.match(await text(page, '#toast'), /Foul!.*Scratch/);
    await click(page, 1.5, 0.635);
    assert.equal(await phase(page), 'place', 'an occupied spot is refused');
    await click(page, 1.0, 0.9);
    assert.equal(await phase(page), 'aim');
    const cue = await game(page, (g) => [g.world.cue.x, g.world.cue.y]);
    assert.ok(Math.abs(cue[0] - 1) < 0.01 && Math.abs(cue[1] - 0.9) < 0.01, String(cue));
  });

  await step('right-click cancels a charged shot', async () => {
    const a = await at(page, 1.5, 0.3);
    const b = await at(page, 1.1, 0.3);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y);
    assert.ok(await game(page, (g) => g.power) > 0.3);
    await page.mouse.down({ button: 'right' });
    await page.mouse.up({ button: 'right' });
    await page.mouse.up();
    assert.equal(await phase(page), 'aim');
    assert.equal(await game(page, (g) => g.power), 0);
  });

  await step('the power bar shoots, and pausing freezes the balls', async () => {
    const box = await page.locator('#power .track').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.8, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(() => CueSports.app.game.phase === 'roll');
    await page.waitForTimeout(150);
    await page.keyboard.press('Escape');
    const before = await game(page, (g) => g.world.cue.x);
    await page.waitForTimeout(300);
    assert.equal(await game(page, (g) => g.world.cue.x), before);
    await snap(page, 'pause');
    await page.click('#pause-resume');
    await settle(page);
  });

  await step('spin control sets and resets the strike point', async () => {
    await layout(page, { 0: [0.7, 0.6], 1: [1.5, 0.6], 9: [1.8, 0.3], 8: [2, 1] });
    const box = await page.locator('#spin').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 8);
    assert.ok(await game(page, (g) => g.spin.vert) < -0.3);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    assert.equal(await game(page, (g) => g.spin.vert), 0);
  });

  await step('the 8-ball needs a called pocket, and aiming never moves the call', async () => {
    const shot = await straightPot(page, 2);
    await layout(page, { 0: shot.cue, 8: shot.object, 9: [0.7, 0.9] }, { turn: 0, groups: ['solids', 'stripes'] });
    assert.equal(await text(page, '#player0 .group'), 'On the 8-ball');
    await page.keyboard.press('Space');
    await game(page, (g) => g.shoot(0.4));
    assert.equal(await phase(page), 'aim', 'shot is held until a pocket is called');
    assert.match(await text(page, '#toast'), /Call your pocket/);
    await click(page, 2.54, 0);
    assert.equal(await game(page, (g) => g.calledPocket), 2, 'click on the pocket');
    await snap(page, 'call-pocket');
    for (const [x, y] of [[2.47, 0.06], [1.27, 0.03], [0.06, 1.2]]) {
      await click(page, x, y);
      assert.equal(await game(page, (g) => g.calledPocket), 2, `press near ${x},${y}`);
    }
    await page.click('#pocket-pick [data-pocket="3"]');
    assert.equal(await game(page, (g) => g.calledPocket), 3, 'selector button');
    await page.keyboard.press('5');
    assert.equal(await game(page, (g) => g.calledPocket), 4, 'number key');
    await page.click('#btn-pocket');
    await click(page, 2.54, 0);
    assert.equal(await game(page, (g) => g.calledPocket), 2, 'change pocket button');
    assert.match(await text(page, '#turn-hint'), /top right/);
  });

  await step('the called pocket wins the frame', async () => {
    const shot = await straightPot(page, 2);
    await game(page, (g, a) => { g.aimAngle = a; g.shoot(0.45); }, shot.angle);
    await settle(page);
    assert.equal(await phase(page), 'over');
    assert.equal(await text(page, '#result-title'), 'Ana wins');
    assert.deepEqual(await game(page, (g) => g.score), [1, 0]);
    await snap(page, 'result');
    await page.click('#again');
    assert.equal(await game(page, (g) => g.world.balls.filter((b) => b.active).length), 16);
  });

  await step('the 8-ball in a pocket that was not called loses, naming both', async () => {
    const shot = await straightPot(page, 4);
    await layout(page, { 0: shot.cue, 8: shot.object, 9: [0.7, 0.3] }, { turn: 0, groups: ['solids', 'stripes'] });
    await game(page, (g, a) => { g.callPocket(0); g.aimAngle = a; g.shoot(0.45); }, shot.angle);
    await settle(page);
    assert.equal(await game(page, (g) => g.winner), 1);
    assert.match(await text(page, '#result-reason'), /bottom middle pocket, but the top left pocket was called/);
    await page.click('#to-menu');
  });

  await step('each of the six pockets is detected under its own name, on both tables', async () => {
    for (const discipline of ['pool', 'snooker']) {
      await start(page, { discipline });
      for (let pocket = 0; pocket < 6; pocket++) {
        const shot = await straightPot(page, pocket);
        await layout(page, discipline === 'pool'
          ? { 0: shot.cue, 1: shot.object, 9: [0.7, 0.45], 8: [1.9, 0.8] }
          : { 0: shot.cue, 1: shot.object, 2: [0.9, 0.5], 21: [3.2, 1.2] }, discipline === 'pool' ? { turn: 0 } : { turn: 0, on: 'red' });
        await game(page, (g, a) => { g.history.length = 0; g.aimAngle = a; g.shoot(0.4); }, shot.angle);
        await settle(page);
        const names = ['top left', 'top middle', 'top right', 'bottom left', 'bottom middle', 'bottom right'];
        const log = await game(page, (g) => g.history.map((h) => h.text).join(' | '));
        if (discipline === 'pool') assert.match(log, new RegExp(`potted 1 in the ${names[pocket]}`), log);
        else assert.match(log, /potted red/, `pocket ${pocket}: ${log}`);
      }
    }
  });

  await step('a four-cushion bank into the called pocket wins on screen', async () => {
    await start(page);
    const shot = await game(page, (g) => {
      const CS = CueSports;
      const t = CS.tables.pool;
      for (let speed = 3; speed <= 8; speed += 0.5) {
        for (let deg = 0.1; deg < 360; deg += 0.2) {
          const a = (deg * Math.PI) / 180;
          const eight = CS.createBall(8, t.W * 0.3 + 0.1, t.H * 0.5);
          const cue = CS.createBall(0, eight.x - 0.09 * Math.cos(a), eight.y - 0.09 * Math.sin(a));
          const w = new CS.World(t, [cue, eight]);
          const start = [cue.x, cue.y, eight.x, eight.y];
          w.strike(a, speed);
          let cushions = 0, pocket = null;
          w.run((ev) => {
            if (ev.type === 'cushion' && ev.n === 8) cushions++;
            if (ev.type === 'pocket' && ev.n === 8) pocket = ev.pocket;
          });
          if (pocket !== null && cushions >= 4 && cue.active) {
            return { start, angle: a, power: CS.speedToPower(t, speed), pocket, cushions };
          }
        }
      }
      return null;
    });
    assert.ok(shot, 'no bank shot found');
    const [cx, cy, ex, ey] = shot.start;
    await layout(page, { 0: [cx, cy], 8: [ex, ey] }, { turn: 0, groups: ['solids', 'stripes'] });
    await game(page, (g, s) => { g.callPocket(s.pocket); g.aimAngle = s.angle; g.shoot(s.power); }, shot);
    await settle(page);
    assert.equal(await game(page, (g) => g.winner), 0, `${shot.cushions} cushions: ${await text(page, '#result-reason')}`);
    await page.click('#to-menu');
  });

  await step('match history records shots and opens beside the table', async () => {
    await start(page);
    await game(page, (g) => { g.shoot(0.9); });
    await settle(page);
    await page.click('#btn-history');
    assert.ok(await page.locator('#history-list li').count() >= 2);
    await snap(page, 'history');
    await page.keyboard.press('h');
    assert.ok(!(await page.locator('#history').evaluate((n) => n.classList.contains('show'))));
  });

  await step('a soft break offers to accept, re-rack or make them break again', async () => {
    await start(page);
    await game(page, (g) => { g.shoot(0.25); });
    await settle(page);
    assert.equal(await phase(page), 'decision');
    assert.equal(await page.locator('#decision-options button').count(), 3);
    await snap(page, 'illegal-break');
    await page.click('[data-option="rebreak"]');
    assert.equal(await game(page, (g) => g.state.breakShot), true);
    assert.equal(await game(page, (g) => g.state.turn), 0);
  });

  await step('restart starts a fresh frame mid-shot', async () => {
    await game(page, (g) => { g.shoot(1); });
    await page.waitForTimeout(300);
    await page.click('#btn-restart');
    assert.equal(await phase(page), 'aim');
    assert.equal(await game(page, (g) => g.world.isMoving()), false);
  });

  await step('snooker: red then nominated colour, with scoring and respotting', async () => {
    await start(page, { discipline: 'snooker' });
    assert.equal(await game(page, (g) => g.world.balls.length), 22);
    assert.match(await text(page, '#turn-info'), /Reds: 15 .*Remaining: 147/);
    await snap(page, 'snooker');
    const shot = await straightPot(page, 2);
    await layout(page, { 0: shot.cue, 1: shot.object, 2: [1.2, 0.5], 21: [3.245, 0.889], 19: [1.78, 0.889] }, { turn: 0 });
    await game(page, (g, a) => { g.aimAngle = a; g.shoot(0.4); }, shot.angle);
    await settle(page);
    assert.equal(await text(page, '#player0 .points'), '1');
    assert.equal(await game(page, (g) => g.state.on), 'colour');

    // Now a colour: the shot is held until one is nominated.
    await game(page, (g) => { g.aimAngle = Math.PI / 2; g.suggestNomination(); g.shoot(0.4); });
    assert.equal(await phase(page), 'aim');
    assert.match(await text(page, '#toast'), /Nominate a colour/);
    const pot = await straightPot(page, 0);
    await game(page, (g, pot) => {
      const t = g.world.table;
      Object.assign(g.world.ball(19), { x: pot.object[0], y: pot.object[1] });
      Object.assign(g.world.cue, { x: pot.cue[0], y: pot.cue[1] });
      g.aimAt(g.world.ball(19).x, g.world.ball(19).y);
    }, pot);
    assert.equal(await game(page, (g) => g.nomination), 19, 'the ball on the aim line is suggested');
    await snap(page, 'snooker-nominate');
    await page.click('#nominate [data-ball="21"]');
    assert.equal(await game(page, (g) => g.nomination), 21);
    await page.click('#nominate [data-ball="19"]');
    await game(page, (g, a) => { g.aimAngle = a; g.shoot(0.4); }, pot.angle);
    await settle(page);
    assert.equal(await text(page, '#player0 .points'), '6');
    const blue = await game(page, (g) => ({ active: g.world.ball(19).active, x: g.world.ball(19).x, on: g.state.on }));
    assert.ok(blue.active && Math.abs(blue.x - 3.569 / 2) < 1e-6, 'blue back on its spot');
    assert.equal(blue.on, 'red');
  });

  await step('snooker: a foul scores for the opponent, who chooses what happens next', async () => {
    await layout(page, { 0: [1.0, 0.5], 1: [2.6, 1.2], 21: [1.6, 0.5] }, { turn: 0, on: 'red', freeBall: false });
    await game(page, (g) => { g.state.scores = [0, 0]; g.aimAt(1.6, 0.5); g.shoot(0.3); });
    await settle(page);
    assert.equal(await phase(page), 'decision');
    assert.match(await text(page, '#decision-text'), /black was hit first.*7 points/);
    assert.equal(await text(page, '#player1 .points'), '7');
    await snap(page, 'snooker-foul');
    await page.click('[data-option="replace"]');
    const after = await game(page, (g) => ({ turn: g.state.turn, x: g.world.cue.x }));
    assert.equal(after.turn, 0, 'the offender plays again');
    assert.ok(Math.abs(after.x - 1) < 1e-9, 'from the original position');
  });

  await step('snooker: the last black ends the frame; concede ends one early', async () => {
    const shot = await straightPot(page, 2);
    await layout(page, { 0: shot.cue, 21: shot.object }, { turn: 0, on: 'sequence', scores: [50, 40], freeBall: false });
    await game(page, (g, a) => { g.aimAngle = a; g.shoot(0.4); }, shot.angle);
    await settle(page);
    assert.equal(await phase(page), 'over');
    assert.match(await text(page, '#result-score'), /Points: 57 – 40/);
    await snap(page, 'snooker-result');
    await page.click('#again');
    await page.click('#btn-concede');
    assert.equal(await phase(page), 'over');
    assert.match(await text(page, '#result-reason'), /conceded/);
    await page.click('#to-menu');
  });

  await step('all skins can be selected, preview, persist and do not change the physics', async () => {
    await page.click('#menu-custom');
    const results = [];
    for (const [tab, count] of [['table', 7], ['ball', 5], ['cue', 4]]) {
      await page.click(`[data-tab="${tab}"]`);
      assert.equal(await page.locator('#skin-list .card').count(), count, tab);
      for (const id of await page.locator('#skin-list .card').evaluateAll((n) => n.map((c) => c.dataset.skin))) {
        await page.click(`[data-skin="${id}"]`);
        results.push(await game(page, () => {
          const CS = CueSports;
          const w = CS.rules.pool.createWorld(() => 0.3);
          w.strike(0.004, 9);
          w.run();
          return JSON.stringify(w.balls.map((b) => [b.x, b.y, b.active]));
        }));
      }
      await snap(page, `custom-${tab}`);
    }
    assert.equal(new Set(results).size, 1, 'same shot, same result with every skin');
    await page.click('[data-tab="table"]');
    await page.click('[data-skin="blue"]');
    await page.click('[data-tab="ball"]');
    await page.click('[data-skin="custom"]');
    await page.click('[data-custom="numerals:roman"]');
    await page.click('[data-custom="badge:gold"]');
    await page.click('[data-tab="cue"]');
    await page.click('[data-skin="carbon"]');
    await page.click('[data-preview="snooker"]');
    await snap(page, 'custom-snooker');
    await page.reload();
    await page.waitForFunction(() => window.CueSports && CueSports.app);
    const s = await game(page, (g) => [g.settings.skins, g.settings.custom.numerals, g.settings.custom.badge]);
    assert.deepEqual(s, [{ table: 'blue', ball: 'custom', cue: 'carbon' }, 'roman', 'gold']);
    await start(page);
    await page.waitForTimeout(1000);
    await snap(page, 'skinned-table');
  });

  await step('aim assistance modes; the trajectory preview matches the real shot', async () => {
    for (const label of ['Extended', 'Trajectory', 'Off', 'Standard']) {
      await page.click('#btn-aim');
      assert.equal(await text(page, '#btn-aim'), `Aim: ${label}`);
      if (label === 'Off') assert.equal(await game(page, (g) => g.view().guide), null);
      else assert.ok(await game(page, (g) => g.view().guide.lines.length) >= 1, label);
      if (label === 'Trajectory' || label === 'Extended') await snap(page, `aim-${label.toLowerCase()}`);
    }
    await layout(page, { 0: [0.6, 0.5], 1: [1.4, 0.62], 9: [2.1, 1.0], 8: [2.2, 0.3] }, { turn: 0 });
    const predicted = await game(page, (g) => {
      g.settings.aimAssist = 'trajectory';
      g.aimAt(1.4, 0.6);
      g.setSpin(0.2, 0.25);
      g.setPower(0.6);
      const path = g.view().guide.lines.find((l) => l.color === 'rgba(255,255,255,0.78)').points;
      g.shoot();
      return path[path.length - 1];
    });
    await settle(page);
    const actual = await game(page, (g) => [g.world.cue.x, g.world.cue.y]);
    assert.ok(Math.hypot(actual[0] - predicted[0], actual[1] - predicted[1]) < 0.01, `${predicted} vs ${actual}`);
    await game(page, (g) => { g.settings.aimAssist = 'standard'; });
  });

  await step('settings change sound and assistance', async () => {
    await page.click('#btn-pause');
    await page.click('#pause-settings');
    await page.uncheck('#set-targets');
    await page.selectOption('#set-aim', 'extended');
    await snap(page, 'settings');
    await page.click('#settings-done');
    await page.click('#pause-resume');
    assert.deepEqual(await game(page, (g) => [g.settings.showTargets, g.settings.aimAssist]), [false, 'extended']);
    await page.click('#btn-pause');
    await page.click('#pause-settings');
    await page.click('#set-reset');
    assert.equal(await game(page, (g) => g.settings.skins.table), 'classic');
    await page.click('#settings-done');
    await page.click('#pause-resume');
  });

  await step('cue, collision and pocket sounds are generated, and muted when off', async () => {
    const p = await open(browser, { viewport: { width: 1000, height: 700 } });
    await p.evaluate(() => {
      window.sounds = 0;
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (...a) { window.sounds++; return start.apply(this, a); };
    });
    await start(p);
    const count = () => p.evaluate(() => window.sounds);
    const shot = await straightPot(p, 2);
    await layout(p, { 0: shot.cue, 1: shot.object, 9: [0.7, 0.9], 8: [1.3, 1] });
    const before = await count();
    await game(p, (g, a) => { g.aimAngle = a; g.shoot(0.45); }, shot.angle);
    await settle(p);
    assert.ok(await count() - before >= 3, 'cue + click + pocket');
    await p.click('#btn-sound');
    const muted = await count();
    await game(p, (g) => { if (g.phase === 'place') g.dropHand(); g.shoot(0.6); });
    await settle(p);
    assert.equal(await count(), muted);
    await p.context().close();
  });

  await step('the computer takes its turn on screen in both games', async () => {
    for (const discipline of ['pool', 'snooker']) {
      await start(page, { discipline, opponent: 'ai', level: 'champion' });
      await game(page, (g) => g.newFrame(1));
      assert.equal(await phase(page), 'ai');
      assert.match(await text(page, '#turn-hint'), /Thinking/);
      await page.waitForFunction(() => CueSports.app.game.phase === 'roll', null, { timeout: 60000 });
      await page.waitForTimeout(500);
      await snap(page, `computer-${discipline}`);
      await settle(page, ['aim', 'place', 'decision', 'over', 'ai']);
    }
  });

  await step('computer matches play through to a winner at every level', async () => {
    const run = (discipline, level) => game(page, (g, { discipline, level }) => {
      g.config = { ...g.config, discipline, level, opponent: 'ai', raceTo: 1 };
      g.isAI = () => true;
      g.startMatch(g.config);
      g.fast = true;
      let updates = 0;
      while (g.phase !== 'over' && updates++ < 60000) g.update(0.05);
      delete g.isAI;
      g.fast = false;
      return { phase: g.phase, winner: g.winner, updates, score: g.state.scores, last: g.history.slice(-3).map((h) => h.text) };
    }, { discipline, level });
    for (const level of ['beginner', 'intermediate', 'advanced', 'professional', 'champion']) {
      const r = await run('pool', level);
      assert.equal(r.phase, 'over', `pool ${level}: ${JSON.stringify(r)}`);
    }
    for (const level of ['advanced', 'champion']) {
      const r = await run('snooker', level);
      assert.equal(r.phase, 'over', `snooker ${level}: ${JSON.stringify(r)}`);
    }
  });

  await step('a match in progress can be saved and restored', async () => {
    await start(page, { discipline: 'snooker', raceTo: 3 });
    await game(page, (g) => { g.shoot(0.5); });
    await settle(page);
    if (await phase(page) === 'decision') await page.locator('#decision-options button').first().click();
    const before = await game(page, (g) => JSON.stringify([g.serialize().game.balls.map((b) => [b.x, b.y]), g.state.scores]));
    const after = await game(page, (g) => {
      const data = JSON.parse(JSON.stringify(g.serialize()));
      g.startMatch({ ...g.config, discipline: 'pool' });
      g.restore(data);
      return JSON.stringify([g.serialize().game.balls.map((b) => [b.x, b.y]), g.state.scores]);
    });
    assert.equal(after, before);
  });

  await step('portrait phone: upright table, screen pocket names, touch controls', async () => {
    const phone = await open(browser, { ...devices['iPhone 13'] });
    await snap(phone, 'phone-menu');
    await phone.tap('#menu-pool');
    await phone.tap('[data-opponent="local"]');
    await phone.tap('#setup-start');
    await phone.waitForTimeout(1200);
    assert.equal(await phone.evaluate(() => CueSports.app.renderer.portrait), true);
    const cdp = await phone.context().newCDPSession(phone);
    const touch = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
    const target = await at(phone, 1.9, 0.66);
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
    const during = await phone.evaluate(() => CueSports.app.renderer.canvas.height);
    await settle(phone);
    await phone.waitForTimeout(100);
    assert.equal(await phone.evaluate(() => CueSports.app.renderer.canvas.height), during, 'same table size during and after a shot');
    await layout(phone, { 0: [1.2, 0.6], 8: [1.8, 0.6], 9: [0.7, 0.3] }, { turn: 0, groups: ['solids', 'stripes'] });
    // Pocket 2 is drawn at the top left of an upright table.
    const corner = await at(phone, 2.54, 0);
    const mid = await at(phone, 1.27, 0.635);
    assert.ok(corner.x < mid.x && corner.y < mid.y);
    // Controls appearing and disappearing must not resize or turn the table.
    const views = await phone.evaluate(async () => {
      const seen = new Set();
      for (let i = 0; i < 30; i++) {
        const r = CueSports.app.renderer;
        seen.add(`${r.portrait} ${r.canvas.width}x${r.canvas.height}`);
        await new Promise((done) => requestAnimationFrame(done));
      }
      return [...seen];
    });
    assert.equal(views.length, 1, `layout keeps changing: ${views}`);
    await phone.tap('#pocket-pick [data-pocket="2"]');
    assert.match(await text(phone, '#turn-hint'), /top left pocket/);
    await snap(phone, 'phone-call');
    const scrolls = await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(scrolls, false);
    await phone.context().close();
  });

  await step('layouts fit small, sideways, tablet and large screens', async () => {
    for (const [name, width, height] of [['small', 360, 640], ['sideways', 844, 390], ['tablet', 820, 1180], ['desktop', 1920, 1080]]) {
      for (const discipline of ['pool', 'snooker']) {
        const p = await open(browser, { viewport: { width, height } });
        await start(p, { discipline });
        await p.waitForTimeout(900);
        const fit = await p.evaluate(() => {
          const out = [...document.querySelectorAll('#hud, #bar, #power, #table')].filter((el) => {
            const r = el.getBoundingClientRect();
            return r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1;
          }).map((el) => el.id);
          const table = document.getElementById('table').getBoundingClientRect();
          return { out, height: table.height };
        });
        await snap(p, `layout-${name}-${discipline}`);
        assert.deepEqual(fit.out, [], `${name} overflows`);
        assert.ok(fit.height > 150, `${name}: table only ${fit.height}px high`);
        await p.context().close();
      }
    }
  });

  /* ---------- Shot visualizer ---------- */

  const spread = { 0: [0.7, 0.8], 3: [1.6, 0.5], 6: [0.5, 0.3], 11: [1.9, 0.9], 8: [1.2, 0.2] };
  const open8 = { groups: [null, null], ballInHand: false };
  const balls = (p) => game(p, (g) => JSON.stringify(g.world.balls.map((b) => [b.n, b.active, b.x, b.y])));
  const computerTurn = async (p, level = 'advanced') => {
    await start(p, { opponent: 'ai', level });
    await layout(p, spread, { ...open8, turn: 1 });
  };
  const view = async (p, mode) => {
    await game(p, (g, mode) => g.setViewMode(mode), mode);
  };

  await step('normal mode hides the visualizer and records nothing', async () => {
    assert.equal(await page.evaluate(() => CueSports.app.game.viewMode), 'normal');
    await computerTurn(page);
    assert.equal(await game(page, (g) => g.ai.record), false);
    await page.waitForFunction(() => CueSports.app.game.ai && CueSports.app.game.ai.move);
    assert.equal(await game(page, (g) => [g.ai.move.analysis, g.aiPlan, g.insightLayer()].filter(Boolean).length), 0);
    assert.ok(await page.locator('#insight').isHidden());
    await page.waitForFunction(() => CueSports.app.game.phase === 'roll', null, { timeout: 20000 });
    await settle(page);
  });

  await step('visualization mode shows the plan, then plays it by itself', async () => {
    await computerTurn(page);
    await view(page, 'visual'); // switched on while it is still thinking
    await page.waitForFunction(() => CueSports.app.game.aiPlan, null, { timeout: 30000 });
    assert.ok(await page.locator('#insight').isVisible());
    assert.ok(await page.locator('#btn-confirm').isHidden());
    const layer = await game(page, (g) => g.insightLayer());
    assert.ok(layer.lines.length >= 2 && layer.marks.some((m) => m.type === 'rest'));
    const panel = await text(page, '#insight');
    for (const label of ['Aim angle', 'Power', 'Spin', 'Predicted cue ball', 'Cushion contacts', 'Category', 'Why this shot']) {
      assert.ok(panel.includes(label), label);
    }
    await snap(page, 'ai-visual');
    await page.waitForFunction(() => CueSports.app.game.phase === 'roll', null, { timeout: 20000 });
    await settle(page);
  });

  await step('tutorial mode waits for Confirm Shot, then plays exactly the drawn shot', async () => {
    await view(page, 'tutorial');
    await computerTurn(page);
    await page.waitForFunction(() => CueSports.app.game.ai && CueSports.app.game.ai.stage === 'confirm', null, { timeout: 30000 });
    const before = await balls(page);
    const shots_ = await game(page, (g) => g.shots);
    await page.waitForTimeout(3500);
    assert.equal(await game(page, (g) => g.ai.stage), 'confirm');
    assert.equal(await balls(page), before, 'nothing moves while waiting');
    assert.equal(await game(page, (g) => g.shots), shots_);
    assert.ok(await page.locator('#btn-confirm').isVisible());

    await page.check('#show-candidates');
    const listed = await page.locator('.candidates li').count();
    const real = await game(page, (g) => ({
      alternatives: g.aiPlan.alternatives.length,
      genuine: g.aiPlan.alternatives.every((c) => g.aiPlan.analysis.candidates.includes(c))
    }));
    assert.equal(listed, real.alternatives + 1);
    assert.ok(real.genuine && real.alternatives > 0);
    assert.equal(await page.locator('.candidates li.chosen').count(), 1);
    const faded = await page.locator('.candidates li:not(.chosen)').first().evaluate((n) => Number(getComputedStyle(n).opacity));
    assert.ok(faded < 1);
    const panel = await text(page, '#insight');
    assert.doesNotMatch(panel, /probab|chance|likel/i);
    const score = await game(page, (g) => String(Math.round(CueSports.analysis.scoreOf(g.aiPlan.analysis.selected).value)));
    assert.equal(await page.locator('.candidates li.chosen b').textContent(), score);
    await snap(page, 'ai-tutorial');

    const predicted = await game(page, (g) => g.aiPlan.predicted.rest);
    await page.click('#btn-confirm');
    await page.waitForFunction(() => CueSports.app.game.phase === 'roll', null, { timeout: 10000 });
    // Note where the balls stop, before the rules respot anything.
    await game(page, (g) => {
      const resolve = g.resolve;
      g.resolve = function () {
        this.stopped = Object.fromEntries(this.world.balls.map((b) => [b.n, [b.x, b.y]]));
        this.resolve = resolve;
        return resolve.call(this);
      };
    });
    await page.waitForFunction(() => CueSports.app.game.stopped, null, { timeout: 60000 });
    const stopped = await game(page, (g) => { const s = g.stopped; delete g.stopped; return s; });
    for (const [n, at] of Object.entries(predicted)) {
      assert.ok(Math.hypot(stopped[n][0] - at[0], stopped[n][1] - at[1]) < 1e-6, `ball ${n} ended where predicted`);
    }
    // Next it is either the player's turn, or the computer is paused again.
    await page.waitForFunction(() => {
      const g = CueSports.app.game;
      return ['aim', 'place', 'decision', 'over'].includes(g.phase) || (g.ai && g.ai.stage === 'confirm');
    }, null, { timeout: 90000 });
  });

  await step('Find Best Shot runs the AI search; Apply sets it up without shooting', async () => {
    await view(page, 'normal');
    await start(page, { opponent: 'local' });
    await layout(page, spread, { ...open8, turn: 0 });
    await game(page, () => {
      const plan = CueSports.ai.plan;
      window.searches = [];
      CueSports.ai.plan = (world, state, level, options) => {
        searches.push([level, !!(options && options.record)]);
        return plan(world, state, level, options);
      };
      window.restorePlan = () => { CueSports.ai.plan = plan; };
    });
    const before = await balls(page);
    await page.click('#btn-advise');
    await page.waitForFunction(() => { const a = CueSports.app.game.advice; return a && a.status === 'ready'; }, null, { timeout: 60000 });
    assert.deepEqual(await page.evaluate(() => searches), [['champion', true]]);
    await page.evaluate(() => restorePlan());
    assert.ok(await page.locator('#btn-apply').isVisible());
    assert.ok(await page.locator('#btn-shoot').isHidden());
    assert.equal(await balls(page), before, 'searching moves nothing');

    await page.click('#btn-apply');
    const applied = await game(page, (g) => {
      const s = g.advice.plan.shot;
      return {
        angle: [g.aimAngle, s.angle], spin: [g.spin.side, s.side, g.spin.vert, s.vert],
        speed: [CueSports.powerToSpeed(g.world.table, g.power), s.speed],
        meter: document.getElementById('power-value').textContent,
        expected: `${Math.round(g.power * 100)}%`
      };
    });
    assert.equal(applied.angle[0], applied.angle[1]);
    assert.equal(applied.spin[0], applied.spin[1]);
    assert.equal(applied.spin[2], applied.spin[3]);
    assert.ok(Math.abs(applied.speed[0] - applied.speed[1]) < 1e-9);
    assert.equal(applied.meter, applied.expected);
    // Moving the mouse over the table does not disturb it, and nothing fires.
    const away = await at(page, 0.3, 1.0);
    await page.mouse.move(away.x, away.y);
    await page.waitForTimeout(2000);
    assert.equal(await game(page, (g) => g.aimAngle), applied.angle[1]);
    assert.equal(await phase(page), 'aim');
    assert.equal(await balls(page), before);
    await snap(page, 'advice-applied');
    // Asking again about the same table reuses the answer instead of searching.
    const cached = await game(page, (g) => { const a = g.advice; g.findBestShot(); return g.advice === a && a.status; });
    assert.equal(cached, 'ready');

    // A click goes back to free aiming and still does not shoot.
    await page.mouse.click(away.x, away.y);
    assert.equal(await phase(page), 'aim');
    assert.equal(await game(page, (g) => g.aimHeld || g.power), false || 0);
  });

  await step('the player takes the recommended shot; a changed table discards old advice', async () => {
    await page.click('#btn-apply');
    const predicted = await game(page, (g) => g.advice.plan.predicted.pocketed.map((d) => d.n));
    await page.click('#btn-shoot');
    assert.match(await phase(page), /stroke|roll/);
    await settle(page);
    assert.equal(await game(page, (g) => g.advice), null);
    const gone = await game(page, (g, ns) => ns.every((n) => n === 0 || !g.world.ball(n).active), predicted);
    assert.ok(gone, 'the predicted balls were potted');

    await layout(page, spread, { ...open8, turn: 0 });
    await page.click('#btn-advise');
    await page.waitForFunction(() => CueSports.app.game.advice.status === 'ready', null, { timeout: 60000 });
    await game(page, (g) => { g.world.ball(3).x -= 0.1; });
    await page.waitForFunction(() => CueSports.app.game.advice.status === 'stale');
    assert.ok(await page.locator('#btn-apply').isHidden());
    assert.match(await text(page, '#insight'), /discarded/);
    assert.equal(await game(page, (g) => g.applyAdvice()), false);
    await page.click('#insight-close');
    assert.ok(await page.locator('#insight').isHidden());
  });

  await step('advice works for snooker and on a phone, without the table flipping', async () => {
    const phone = await open(browser, { ...devices['iPhone 13'] });
    await phone.tap('#menu-snooker');
    await phone.tap('[data-opponent="local"]');
    await phone.tap('#setup-start');
    await phone.waitForTimeout(900);
    await phone.tap('#btn-advise');
    await phone.waitForFunction(() => CueSports.app.game.advice && CueSports.app.game.advice.status === 'ready', null, { timeout: 90000 });
    await phone.tap('#btn-apply');
    await snap(phone, 'phone-advice');
    await phone.tap('#insight-toggle');
    await snap(phone, 'phone-advice-open');
    const views = await phone.evaluate(async () => {
      const seen = new Set();
      for (let i = 0; i < 30; i++) {
        const r = CueSports.app.renderer;
        seen.add(`${r.portrait} ${r.canvas.width}x${r.canvas.height}`);
        await new Promise((done) => requestAnimationFrame(done));
      }
      return [...seen];
    });
    assert.equal(views.length, 1, `layout keeps changing: ${views}`);
    assert.equal(await phone.evaluate(() => CueSports.app.game.shots), 0);
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await phone.tap('#insight-toggle');
    await phone.tap('#btn-shoot');
    assert.match(await phase(phone), /stroke|roll/);
    await phone.context().close();

    for (const [name, width, height] of [['small', 360, 640], ['sideways', 844, 390], ['desktop', 1280, 760]]) {
      const p = await open(browser, { viewport: { width, height } });
      await view(p, 'tutorial');
      await start(p, { opponent: 'ai', level: 'beginner' });
      await layout(p, spread, { ...open8, turn: 1 });
      await p.waitForFunction(() => CueSports.app.game.ai && CueSports.app.game.ai.stage === 'confirm', null, { timeout: 30000 });
      await p.waitForTimeout(400);
      const fit = await p.evaluate(() => ({
        out: ['insight', 'btn-confirm', 'bar', 'table'].filter((id) => {
          const r = document.getElementById(id).getBoundingClientRect();
          return !r.width || r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1;
        }),
        height: document.getElementById('table').getBoundingClientRect().height
      }));
      await snap(p, `insight-${name}`);
      assert.deepEqual(fit.out, [], `${name} overflows`);
      assert.ok(fit.height > 140, `${name}: table only ${fit.height}px high`);
      await p.context().close();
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
