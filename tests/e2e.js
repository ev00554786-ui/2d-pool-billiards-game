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
  // Ready means the main menu can be used: it fades in, and is hidden until then.
  await page.waitForFunction(() => {
    if (!window.CueSports || !CueSports.app) return false;
    const menu = getComputedStyle(document.getElementById('menu'));
    return menu.visibility === 'visible' && menu.opacity === '1';
  });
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
    const offers = async (p) => {
      for (const label of ['American 8-Ball', 'Snooker', 'Play Against AI', 'Local Multiplayer', 'Customization', 'Settings']) {
        assert.ok(await p.getByRole('button', { name: new RegExp(`^${label}`) }).first().isVisible(), label);
      }
    };
    await offers(page);
    await snap(page, 'menu');
    // Start-up is not a race: the same holds on every fresh visit.
    for (let visit = 0; visit < 10; visit++) {
      const fresh = await open(browser);
      await offers(fresh);
      await fresh.context().close();
    }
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
    const beforeShot = await phone.evaluate(() => CueSports.app.renderer.canvas.height);
    await touch('touchStart', { x, y: box.y + 4 });
    for (let i = 1; i <= 6; i++) await touch('touchMove', { x, y: box.y + 4 + (box.height * 0.9 * i) / 6 });
    await touch('touchEnd');
    assert.match(await phase(phone), /stroke|roll/);
    const during = await phone.evaluate(() => CueSports.app.renderer.canvas.height);
    assert.equal(during, beforeShot, 'same table size before and during a shot');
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

  /* ---------- Regressions ---------- */

  const local = async (discipline = 'pool', options) => {
    const p = await open(browser, options);
    await start(p, { discipline });
    // The menu fades out; raw mouse input before then would land on it.
    await p.locator('#menu').waitFor({ state: 'hidden' });
    return p;
  };
  /* Where to hold the power bar to charge to about `power`. */
  const powerBar = async (p) => {
    const box = await p.locator('#power .track').boundingBox();
    const x = box.x + box.width / 2;
    return { x, top: box.y + 4, at: (power) => box.y + 4 + box.height * 0.9 * power };
  };
  const state = (p) => game(p, (g) => ({ phase: g.phase, power: g.power, shots: g.shots, paused: g.paused }));
  const idle = { phase: 'aim', power: 0, shots: 0, paused: false };

  await step('Escape and right-click cancel a charge for good, however it was started', async () => {
    const p = await local();
    const bar = await powerBar(p);
    const still = async (what) => {
      await p.waitForTimeout(150);
      assert.deepEqual(await state(p), idle, what);
    };
    const pull = async (to) => {
      await p.mouse.move(bar.x, bar.top);
      await p.mouse.down();
      if (to) await p.mouse.move(bar.x, bar.at(to), { steps: 5 });
    };
    // Power bar, part way down.
    await pull(0.6);
    assert.ok((await state(p)).power > 0.5);
    await p.keyboard.press('Escape');
    assert.equal((await state(p)).power, 0);
    await p.mouse.move(bar.x, bar.at(0.63));
    await p.mouse.up();
    await still('Escape on the power bar');
    // Pressed and not yet moved.
    await pull();
    await p.keyboard.press('Escape');
    await p.mouse.move(bar.x, bar.at(0.5));
    await p.mouse.up();
    await still('Escape before moving');
    // Right button while pulling the bar.
    await pull(0.5);
    await p.mouse.down({ button: 'right' }); // no movement in between
    await p.mouse.up({ button: 'right' });
    await p.mouse.move(bar.x, bar.at(0.7));
    await p.mouse.up();
    await still('right-click on the power bar');
    // A cancelled pointer.
    await pull(0.5);
    await p.dispatchEvent('#power', 'pointercancel');
    await p.mouse.move(bar.x, bar.at(0.7));
    await p.mouse.up();
    await still('pointercancel');
    // Dragging back on the table.
    const from = await at(p, 1.0, 0.63);
    const back = await at(p, 0.7, 0.63);
    await p.mouse.move(from.x, from.y);
    await p.mouse.down();
    await p.mouse.move(back.x, back.y, { steps: 5 });
    assert.ok((await state(p)).power > 0.2);
    await p.keyboard.press('Escape');
    await p.mouse.move(back.x - 30, back.y);
    await p.mouse.up();
    await still('Escape while dragging on the table');
    // Charged by keyboard.
    await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Escape');
    await p.keyboard.press(' ');
    await still('Escape after keyboard power');
    // With nothing charging, Escape is the pause key again.
    await p.keyboard.press('Escape');
    assert.equal((await state(p)).paused, true);
    await p.keyboard.press('Escape');
    // And a new gesture works.
    await pull(0.5);
    await p.mouse.up();
    assert.match(await phase(p), /stroke|roll/);
    await settle(p);
    await p.context().close();

    const phone = await local('pool', { ...devices['iPhone 13'] });
    const cdp = await phone.context().newCDPSession(phone);
    const touch = (type, y) => cdp.send('Input.dispatchTouchEvent',
      { type, touchPoints: y === undefined ? [] : [{ x: meter.x, y }] });
    const meter = await powerBar(phone);
    await touch('touchStart', meter.top);
    await touch('touchMove', meter.at(0.5));
    await touch('touchCancel');
    await phone.waitForTimeout(200);
    assert.deepEqual(await state(phone), idle, 'touch cancel');
    // Holding still on the bar (a long press) is still a pull.
    await touch('touchStart', meter.top);
    await touch('touchMove', meter.at(0.5));
    await phone.dispatchEvent('#power', 'contextmenu');
    assert.ok((await state(phone)).power > 0.4, 'a long press keeps the charge');
    await touch('touchEnd');
    assert.match(await phase(phone), /stroke|roll/);
    await phone.context().close();
  });

  await step('a preview at 2% power shows the 2% stroke', async () => {
    const p = await local();
    const before = await game(p, (g) => {
      g.settings.aimAssist = 'trajectory';
      g.world.place(0, { x: 0.6, y: g.world.table.H / 2 });
      g.aimAngle = 0;
      return g.world.cue.x;
    });
    await p.keyboard.press('Shift+ArrowDown');
    await p.keyboard.press('Shift+ArrowDown');
    const shown = await game(p, (g) => g.view().guide.lines.map((l) => l.points.at(-1)));
    assert.equal(shown.length, 1, 'only the cue ball is shown moving');
    await p.keyboard.press(' ');
    await settle(p);
    const cue = await game(p, (g) => [g.world.cue.x, g.world.cue.y]);
    assert.ok(cue[0] - before < 0.1, `rolled ${cue[0] - before} m`);
    assert.ok(Math.hypot(cue[0] - shown[0][0], cue[1] - shown[0][1]) < 0.0015);
    await p.context().close();
  });

  await step('a changed shot is never shown as the recommended one', async () => {
    const p = await local();
    await layout(p, { 0: [1.27, 0.7], 8: [1.27, 0.25], 9: [2.0, 0.85] }, { turn: 0, groups: ['solids', 'stripes'] });
    await p.click('#btn-advise');
    await p.waitForFunction(() => CueSports.app.game.advice && CueSports.app.game.advice.status === 'ready', null, { timeout: 60000 });
    const shootShown = () => p.locator('#btn-shoot').isVisible();
    const setUp = () => game(p, (g) => ({ setup: g.shotSetup(), overlay: !!g.insightLayer() }));
    await p.click('#btn-apply');
    const applied = await setUp();
    assert.ok(applied.overlay && await shootShown());
    const pocket = await game(p, (g) => g.calledPocket);

    const changes = [
      ['the called pocket', () => p.click(`#pocket-pick [data-pocket="${(pocket + 1) % 6}"]`)],
      ['power by key', () => p.keyboard.press('ArrowDown')],
      ['aim by key', () => p.keyboard.press('ArrowLeft')],
      ['spin', async () => {
        const box = await p.locator('#spin').boundingBox();
        await p.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.2);
      }]
    ];
    for (const [what, change] of changes) {
      await change();
      await p.locator('#btn-shoot').waitFor({ state: 'hidden' });
      assert.equal((await setUp()).overlay, false, `${what}: old trajectory still drawn`);
      assert.match(await text(p, '#insight-title'), /Shot changed/, what);
      assert.doesNotMatch(await text(p, '#turn-hint'), /Recommendation set up/, what);
      await p.click('#btn-apply');
      assert.deepEqual(await setUp(), applied, `${what}: re-applied`);
      assert.ok(await shootShown(), what);
    }
    // Pausing to look at something does not undo it.
    await p.click('#btn-pause');
    await p.click('#pause-resume');
    assert.deepEqual(await setUp(), applied);
    assert.equal(await game(p, (g) => g.shots), 1);
    await snap(p, 'advice-reapplied');
    await p.click('#btn-shoot');
    await settle(p);
    assert.match(await text(p, '#result-reason'), /pocketed legally/);
    await p.context().close();
  });

  await step('the table keeps one size through every hint, title and shot', async () => {
    const touchScreen = (width, height) => ({ viewport: { width, height }, hasTouch: true, isMobile: true });
    const views = [['iPhone 13', { ...devices['iPhone 13'] }], ['360x640', touchScreen(360, 640)], ['390x844', touchScreen(390, 844)],
      ['844x390', touchScreen(844, 390)], ['820x1180', touchScreen(820, 1180)], ['1280x760', { viewport: { width: 1280, height: 760 } }],
      ['1920x1080', { viewport: { width: 1920, height: 1080 } }]];
    for (const [name, options] of views) {
      for (const discipline of ['pool', 'snooker']) {
        const p = await open(browser, options);
        await start(p, { discipline });
        // With the analysis panel shut (normal) and open (tutorial); only opening it may resize.
        // Usual names, then the longest a player can give.
        const names = { usual: ['', ''], longest: ['W'.repeat(18), 'M'.repeat(18)] };
        for (const [mode, who] of [['normal', 'usual'], ['normal', 'longest'], ['tutorial', 'longest']]) {
        const seen = await p.evaluate(async ([mode, players]) => {
          const { game, hud, renderer } = CueSports.app;
          const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          const sizes = new Set();
          game.paused = true; // the states below are only for show
          game.settings.aiView = mode;
          game.config.names = players;
          hud.refresh();
          await frames();
          const note = async () => {
            await frames();
            sizes.add(`${renderer.portrait} ${renderer.canvas.width}x${renderer.canvas.height}`);
          };
          await note();
          // Every wording the panel can show, produced by the panel's own code.
          const real = { needsCall: game.needsCall, needsNomination: game.needsNomination, adviceConfigured: game.adviceConfigured };
          const before = { breakShot: game.state.breakShot, ballInHand: game.state.ballInHand };
          const wordings = new Set();
          const states = [['aim'], ['place'], ['roll'], ['decision'], ['ai', 'think']];
          if (mode === 'tutorial') states.push(['ai', 'confirm']);
          for (const [phase, stage] of states) {
            for (let bits = 0; bits < 128; bits++) {
              game.phase = phase;
              game.ai = stage ? { stage } : null;
              game.state.turn = bits & 1;
              game.state.breakShot = !!(bits & 2);
              game.state.ballInHand = !!(bits & 4);
              game.aimHeld = !!(bits & (8 | 64));
              game.adviceConfigured = () => !!(bits & 8);
              game.needsCall = () => !game.snooker && !!(bits & 16);
              game.needsNomination = () => game.snooker && !!(bits & 16);
              game.calledPocket = bits & 32 ? 4 : null;
              game.nomination = bits & 32 ? 2 : null;
              const [title, hint] = hud.status();
              document.getElementById('turn-title').textContent = title;
              document.getElementById('turn-hint').textContent = hint;
              // Layout only needs measuring when the words are new.
              if (!wordings.has(`${title}|${hint}`)) {
                wordings.add(`${title}|${hint}`);
                await note();
              }
            }
          }
          Object.assign(game, real, { phase: 'aim', ai: null, paused: false, aimHeld: false, calledPocket: null, nomination: null });
          Object.assign(game.state, before, { turn: 0 });
          hud.refresh();
          await note();
          return [...sizes];
        }, [mode, names[who]]);
        assert.equal(seen.length, 1, `${name} ${discipline} ${mode}, ${who} names: ${seen}`);
        }
        await game(p, (g) => { g.settings.aiView = 'normal'; CueSports.app.hud.refresh(); });
        await p.waitForTimeout(100);
        // And through a real stroke.
        const size = () => p.evaluate(() => `${CueSports.app.renderer.canvas.width}x${CueSports.app.renderer.canvas.height}`);
        const atRest = await size();
        await game(p, (g) => g.shoot(0.5));
        await p.waitForTimeout(250);
        assert.equal(await size(), atRest, `${name} ${discipline}: resized during the shot`);
        await settle(p);
        await p.waitForTimeout(100);
        assert.equal(await size(), atRest, `${name} ${discipline}: resized after the shot`);
        const outside = await p.evaluate(() => [...document.querySelectorAll('#player0, #player1, #turn, #table, #power, #bar button')]
          .filter((node) => node.offsetParent && getComputedStyle(node).visibility === 'visible')
          .filter((node) => {
            const r = node.getBoundingClientRect();
            return r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1;
          }).map((node) => node.id));
        assert.deepEqual(outside, [], `${name} ${discipline}: off screen`);
        assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await p.context().close();
      }
    }
  });

  await step('changing the viewing mode mid-turn keeps the screen and the computer in step', async () => {
    const p = await open(browser);
    await computerTurn(p, 'beginner');
    const confirmShown = () => p.locator('#btn-confirm').isVisible();
    await p.waitForFunction(() => CueSports.app.game.ai && CueSports.app.game.ai.stage === 'aim', null, { timeout: 30000 });
    await view(p, 'tutorial');
    await p.locator('#btn-confirm').waitFor();
    await p.waitForTimeout(2500);
    assert.equal(await game(p, (g) => g.ai.stage), 'confirm', 'no stroke without confirmation');
    assert.equal(await game(p, (g) => g.shots), 1);
    assert.match(await text(p, '#insight'), /were not recorded/);
    assert.equal(await game(p, (g) => !!g.insightLayer()), true);
    await p.click('#btn-view'); // tutorial -> normal
    assert.equal(await confirmShown(), false);
    await p.waitForFunction(() => CueSports.app.game.shots === 2, null, { timeout: 15000 });
    await settle(p);
    await p.context().close();
  });

  await step('reloading during a foul decision brings the decision back', async () => {
    const p = await local('snooker');
    await game(p, (g) => { g.aimAngle = Math.PI; g.shoot(0.1); });
    await settle(p);
    assert.equal(await phase(p), 'decision');
    const saved = await game(p, (g) => JSON.stringify(g.serialize()));
    await p.context().close();

    const context = await browser.newContext();
    const next = await context.newPage();
    next.on('pageerror', (e) => errors.push(e.stack || String(e)));
    await next.addInitScript((data) => { window.claude = { hot: { data: JSON.parse(data) } }; }, saved);
    await next.goto(url);
    await next.locator('#pause-resume').click();
    assert.equal(await phase(next), 'decision');
    assert.equal(await next.locator('#decision-options button').count(), 3);
    assert.deepEqual(await game(next, (g) => g.state.scores), [0, 4]);
    await next.click('[data-option="replace"]');
    // The missed stroke was the break-off, so the cue ball is in hand again.
    assert.deepEqual(await game(next, (g) => [g.phase, g.state.turn, g.state.ballInHand, ...g.state.scores]), ['place', 0, true, 0, 4]);
    await context.close();
  });

  /* ---------- Rank and the adaptive computer ---------- */

  await step('the rank and the adaptive computer follow the results, and survive a reload', async () => {
    const p = await open(browser);
    assert.match(await text(p, '#menu-rank-line'), /8-Ball: Bronze 1000 · Snooker: Bronze 1000/);
    await p.click('#menu-pool');
    await p.click('[data-opponent="ai"]');
    assert.equal(await p.locator('#level-adaptive').getAttribute('aria-pressed'), 'true');
    await p.click('[data-level="champion"]');
    assert.equal(await p.locator('#level-adaptive').getAttribute('aria-pressed'), 'false');
    await p.click('#level-adaptive');
    await snap(p, 'setup-adaptive');
    await p.click('[data-raceto="3"]');
    await p.click('#setup-start');
    assert.equal(await text(p, '#player1 .name'), 'AI Adaptive');

    // The adaptive computer really takes a turn.
    await game(p, (g) => { g.state.turn = 1; g.startTurn(); });
    await p.waitForFunction(() => CueSports.app.game.shots > 0, null, { timeout: 90000 });
    await settle(p, ['aim', 'place', 'decision', 'over', 'ai']);
    // Its stroke may have left a choice to make; a restart this early is free.
    await game(p, (g) => g.restartFrame());

    const strength = () => game(p, (g) => g.aiSkill);
    const before = await strength();
    await game(p, (g) => g.finishFrame(0, 'The 8-ball was pocketed legally'));
    assert.match(await text(p, '#result-rank'), /Your rank: \w+ · \d+ \(\+\d+\)[\s\S]*a little stronger/);
    await snap(p, 'rank-result');
    await p.click('#again');
    assert.ok(await strength() > before, 'the next frame is stronger');

    // A restart that would cost the frame takes two presses.
    await game(p, (g) => { g.shots = 4; CueSports.app.hud.refresh(); });
    await p.click('#btn-restart');
    assert.equal(await game(p, (g) => g.shots), 4, 'one press only warns');
    assert.match(await text(p, '#toast'), /counts as a loss/);
    await p.click('#btn-restart');
    assert.equal(await game(p, (g) => g.shots), 0);

    await p.reload();
    await p.locator('#menu-rank').click();
    const pool = p.locator('[data-rank-game="pool"]');
    assert.match(await pool.textContent(), /Won 1 · Lost 1/);
    assert.match(await p.locator('[data-rank-game="snooker"]').textContent(), /Bronze · 1000[\s\S]*No ranked frames yet/);
    await snap(p, 'rank');
    await p.click('#rank-reset');
    assert.match(await pool.textContent(), /Won 1 · Lost 1/, 'one press erases nothing');
    await p.click('#rank-reset');
    assert.match(await pool.textContent(), /Bronze · 1000[\s\S]*Won 0 · Lost 0/);
    await p.context().close();

    // On a phone the new screens fit across.
    const phone = await open(browser, { ...devices['iPhone 13'] });
    for (const [open_, back] of [['#menu-rank', '#rank-back'], ['#menu-pool', '#setup-back']]) {
      await phone.click(open_);
      assert.equal(await phone.evaluate(() => {
        const menu = document.getElementById('menu');
        return menu.scrollWidth > menu.clientWidth;
      }), false, `${open_}: scrolls sideways`);
      await snap(phone, `phone-${open_.slice(1)}`);
      await phone.click(back);
    }
    await phone.context().close();
  });

  await browser.close();
  assert.deepEqual(errors, [], 'no errors in the console');
  console.log(`\n${passed} browser checks passed, no console errors`);
})().catch((e) => {
  console.error(e);
  console.error('console errors:', errors);
  process.exit(1);
});
