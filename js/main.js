/* Wires the modules together and runs the frame loop. */
(function () {
  'use strict';
  const Pool = window.Pool;

  const canvas = document.getElementById('table');
  const wrap = document.getElementById('table-wrap');

  const game = new Pool.Game();
  const renderer = new Pool.Renderer(canvas);
  const ui = new Pool.UI(game);
  game.ui = ui;
  ui.load();

  Pool.bindInput(game, renderer, {
    canvas,
    meter: document.getElementById('power'),
    spin: document.getElementById('spin'),
    toggleMenu: () => ui.toggleMenu()
  });

  const resize = () => {
    renderer.resize(wrap.clientWidth, wrap.clientHeight);
    wrap.classList.toggle('portrait', renderer.portrait);
    game.upright = renderer.portrait;
    if (game.ui) ui.refresh();
    for (const b of game.world.balls) b.dirty = true;
    renderer.draw(game.view());
  };
  new ResizeObserver(resize).observe(wrap);
  resize();

  let last = performance.now();
  let lastPhase = '';
  let lastStage = '';
  function frame(now) {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    game.update(dt);
    const stage = game.ai ? game.ai.stage : '';
    if (game.phase !== lastPhase || stage !== lastStage) {
      lastPhase = game.phase;
      lastStage = stage;
      ui.refresh();
    }
    renderer.draw(game.view());
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Keep the game across live page updates when the host supports it.
  const start = (data) => {
    if (data && data.settings) {
      Object.assign(game.settings, data.settings);
      game.score = data.score || [0, 0];
      game.nextBreaker = data.nextBreaker || 0;
      ui.syncSettings();
      if (game.restore(data)) ui.showMenu();
      else ui.refresh();
    } else {
      ui.refresh();
    }
  };
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => game.serialize());
  if (hot && hot.ready) hot.ready(start);
  else start((hot && hot.data) || null);

  Pool.app = { game, renderer, ui };
})();
