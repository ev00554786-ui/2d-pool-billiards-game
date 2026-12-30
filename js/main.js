/* Wires the modules together and runs the frame loop. */
(function () {
  'use strict';
  const CS = window.CueSports;

  const canvas = document.getElementById('table');
  const wrap = document.getElementById('table-wrap');
  const panel = document.getElementById('insight');

  const settings = CS.storage.load();
  const game = new CS.Game(settings);
  const renderer = new CS.Renderer(canvas);
  const hud = new CS.HUD(game);
  game.ui = hud;
  game.ladder = CS.ranking.createStore();
  renderer.setSkins(CS.skins.resolve(settings));
  renderer.setTable(game.world.table);

  const menus = new CS.Menus(game, hud, {
    onSkins: () => {
      renderer.setSkins(CS.skins.resolve(settings));
      hud.invalidate();
      hud.refresh();
    }
  });
  hud.menus = menus;

  CS.bindInput(game, renderer, {
    canvas,
    meter: document.getElementById('power'),
    spin: document.getElementById('spin'),
    togglePause: () => menus.toggle(),
    findBestShot: () => game.findBestShot(),
    toggleHistory: () => hud.toggleHistory()
  });

  const draw = () => {
    renderer.setTable(game.world.table);
    renderer.draw(game.view());
  };
  const resize = () => {
    let roomW = wrap.clientWidth, roomH = wrap.clientHeight;
    if (!panel.hidden) {
      const below = panel.offsetTop >= wrap.offsetTop + wrap.offsetHeight - 2;
      if (below) roomH += panel.offsetHeight;
      else roomW += panel.offsetWidth;
    }
    renderer.resize(wrap.clientWidth, wrap.clientHeight, roomW, roomH);
    wrap.classList.toggle('portrait', renderer.portrait);
    const turned = game.upright !== renderer.portrait;
    game.upright = renderer.portrait;
    if (turned) hud.invalidate();
    hud.refresh();
    draw();
  };
  new ResizeObserver(resize).observe(wrap);
  hud.applySound();
  resize();
  menus.main();

  let last = performance.now();
  let lastPhase = '';
  let lastStage = '';
  function frame(now) {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    game.update(dt);
    const stage = game.ai ? game.ai.stage : '';
    // Also when the shot stops, or starts again, being the one the HUD shows as set up.
    if (game.phase !== lastPhase || stage !== lastStage || game.adviceConfigured() !== hud.shownSetUp) {
      lastPhase = game.phase;
      lastStage = stage;
      hud.refresh();
    }
    draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Keep the match across live page updates when the host supports it.
  const start = (data) => {
    if (data && game.restore(data)) menus.pause();
    hud.refresh();
  };
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => game.serialize());
  if (hot && hot.ready) hot.ready(start);
  else start((hot && hot.data) || null);

  CS.app = { game, renderer, hud, menus };
})();
