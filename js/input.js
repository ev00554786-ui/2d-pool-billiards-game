/* Mouse, touch and keyboard controls.
 * Mouse: move to aim, press and drag back to set power, release to shoot.
 * Touch: drag on the table to aim, pull the power bar to shoot. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  const DEG = Math.PI / 180;

  function bindInput(game, renderer, elements) {
    const { canvas, meter, spin } = elements;
    let drag = null;     // mouse power drag on the table
    let pulling = null;  // power bar pull
    let touching = false;

    const unlock = () => CS.audio.unlock();
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);

    /* Drop every gesture that is charging a shot, so letting go cannot fire it. */
    const cancel = () => {
      drag = null;
      pulling = null;
      game.releaseAim();
      game.setPower(0);
    };
    const reach = () => renderer.px(18);

    /* ---------- Table ---------- */

    canvas.addEventListener('pointerdown', (e) => {
      if (game.paused) return;
      if (e.button === 2) { cancel(); return; }
      if (e.button !== 0) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      const p = renderer.toWorld(e.clientX, e.clientY);

      if (game.phase === 'place') {
        game.moveHand(p.x, p.y);
      } else if (game.canPickUp(p.x, p.y, reach())) {
        game.startPlacing(true);
      } else if (game.phase === 'aim') {
        if (game.tryCallPocket(p.x, p.y)) return;
        // After applying a recommendation, dragging back keeps its line.
        const held = game.aimHeld && e.pointerType === 'mouse';
        if (!held) game.aimAt(p.x, p.y);
        if (e.pointerType === 'mouse') drag = { start: p, angle: game.aimAngle, held };
        else touching = true;
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (game.paused) return;
      const p = renderer.toWorld(e.clientX, e.clientY);
      if (game.phase === 'place') {
        game.moveHand(p.x, p.y);
      } else if (game.phase === 'aim') {
        if (drag) {
          const back = -((p.x - drag.start.x) * Math.cos(drag.angle) + (p.y - drag.start.y) * Math.sin(drag.angle));
          game.setPower(back / (game.world.table.W * 0.23));
        } else if ((e.pointerType === 'mouse' && !game.aimHeld) || touching) {
          game.aimAt(p.x, p.y);
        }
      }
      canvas.style.cursor = game.phase === 'place' || game.canPickUp(p.x, p.y, reach()) ? 'grab'
        : game.phase === 'aim' ? 'crosshair' : 'default';
    });

    canvas.addEventListener('pointerup', (e) => {
      touching = false;
      if (game.paused || e.button !== 0) return;
      if (game.phase === 'place') {
        const h = game.hand;
        // A plain click on the cue ball picks it up; the next click drops it.
        if (h.dragging && Math.hypot(h.x - h.from.x, h.y - h.from.y) < 0.01) h.dragging = false;
        else game.dropHand();
      } else if (drag) {
        const p = renderer.toWorld(e.clientX, e.clientY);
        const click = Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < renderer.px(6);
        const { held } = drag;
        drag = null;
        if (held && click) {
          // A plain click on the table goes back to free aiming; it never shoots.
          game.setPower(0);
          game.aimAt(p.x, p.y);
          game.ui.refresh();
        } else game.shoot();
      }
    });

    canvas.addEventListener('pointercancel', () => { touching = false; cancel(); });
    canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); cancel(); });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      game.nudgeAim(Math.sign(e.deltaY) * (e.shiftKey ? 0.02 : 0.15) * DEG);
    }, { passive: false });

    /* ---------- Power bar ---------- */

    meter.addEventListener('pointerdown', (e) => {
      if (game.paused || game.phase !== 'aim') return;
      if (e.button === 2) { cancel(); return; } // as on the table
      if (e.button !== 0) return;
      e.preventDefault();
      meter.setPointerCapture(e.pointerId);
      pulling = { y: e.clientY, height: meter.querySelector('.track').clientHeight };
    });
    meter.addEventListener('pointermove', (e) => {
      if (!pulling) return;
      // A right button pressed during the pull arrives as a move.
      if (e.buttons & 2) cancel();
      else game.setPower((e.clientY - pulling.y) / (pulling.height * 0.9));
    });
    meter.addEventListener('pointerup', () => {
      if (!pulling) return;
      pulling = null;
      game.shoot();
    });
    meter.addEventListener('pointercancel', cancel);
    // No native menu. This also fires for a long press, which must not cancel a pull.
    meter.addEventListener('contextmenu', (e) => e.preventDefault());

    /* ---------- Spin ---------- */

    let spinning = false;
    const pickSpin = (e) => {
      if (!game.humanTurn) return;
      const r = spin.getBoundingClientRect();
      const side = ((e.clientX - r.left) / r.width) * 2 - 1;
      const vert = 1 - ((e.clientY - r.top) / r.height) * 2;
      // Snap to the centre so a plain shot is easy to select again.
      if (Math.hypot(side, vert) < 0.16) game.setSpin(0, 0);
      else game.setSpin(side * 0.6, vert * 0.6);
    };
    spin.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      spinning = true;
      spin.setPointerCapture(e.pointerId);
      pickSpin(e);
    });
    spin.addEventListener('pointermove', (e) => { if (spinning) pickSpin(e); });
    spin.addEventListener('pointerup', () => { spinning = false; });
    spin.addEventListener('dblclick', () => { if (game.humanTurn) game.setSpin(0, 0); });

    /* ---------- Keyboard ---------- */

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (drag || pulling || (game.phase === 'aim' && game.power > 0)) cancel();
        else elements.togglePause();
        return;
      }
      if (game.paused || e.target.closest('input, select, textarea')) return;
      const key = e.key.toLowerCase();
      // Space and Enter belong to a focused button.
      if ((key === ' ' || key === 'enter') && e.target.closest('button')) return;
      const step = (e.shiftKey ? 0.05 : 0.5) * DEG;
      if (key === 'arrowleft') game.nudgeAim(-step);
      else if (key === 'arrowright') game.nudgeAim(step);
      else if (key === 'arrowdown') game.setPower(game.power + (e.shiftKey ? 0.01 : 0.04));
      else if (key === 'arrowup') game.setPower(game.power - (e.shiftKey ? 0.01 : 0.04));
      else if (key === ' ' || key === 'enter') {
        if (game.phase === 'place') game.dropHand();
        else game.shoot();
      } else if (key >= '1' && key <= '6' && key.length === 1) game.callPocket(Number(key) - 1);
      else if (key === 'c') game.changePocket();
      else if (key === 'a') game.cycleAimAssist();
      else if (key === 'v') game.cycleViewMode();
      else if (key === 'b') elements.findBestShot();
      else if (key === 'h') elements.toggleHistory();
      else if (key === 'f') game.fast = true;
      else return;
      e.preventDefault();
    });
    window.addEventListener('keyup', (e) => { if (e.key.toLowerCase() === 'f') game.fast = false; });
    window.addEventListener('blur', () => { game.fast = false; });
  }

  CS.bindInput = bindInput;
})(typeof window !== 'undefined' ? window : globalThis);
