/* Mouse, touch and keyboard controls.
 * Mouse: move to aim, press and drag back to set power, release to shoot.
 * Touch: drag on the table to aim, pull the power bar to shoot. */
(function (root) {
  'use strict';
  const Pool = (root.Pool = root.Pool || {});

  const DRAG_RANGE = 230; // table units of drag for full power
  const DEG = Math.PI / 180;

  function bindInput(game, renderer, elements) {
    const { canvas, meter, spin } = elements;
    let drag = null;     // mouse power drag on the table
    let touching = false;

    const unlock = () => Pool.audio.unlock();
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);

    const cancel = () => {
      drag = null;
      game.setPower(0);
    };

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
      } else if (game.canPickUp(p.x, p.y)) {
        game.startPlacing(true);
      } else if (game.phase === 'aim') {
        if (game.tryCallPocket(p.x, p.y)) return;
        game.aimAt(p.x, p.y);
        if (e.pointerType === 'mouse') drag = { start: p, angle: game.aimAngle };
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
          game.setPower(back / DRAG_RANGE);
        } else if (e.pointerType === 'mouse' || touching) {
          game.aimAt(p.x, p.y);
        }
      }
      canvas.style.cursor = game.phase === 'place' || game.canPickUp(p.x, p.y) ? 'grab'
        : game.phase === 'aim' ? 'crosshair' : 'default';
    });

    canvas.addEventListener('pointerup', (e) => {
      touching = false;
      if (game.paused || e.button !== 0) return;
      if (game.phase === 'place') {
        const h = game.hand;
        // A plain click on the cue ball picks it up; the next click drops it.
        if (h.dragging && Math.hypot(h.x - h.from.x, h.y - h.from.y) < 4) h.dragging = false;
        else game.dropHand();
      } else if (drag) {
        drag = null;
        game.shoot();
      }
    });

    canvas.addEventListener('pointercancel', () => { touching = false; cancel(); });
    canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); cancel(); });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      game.nudgeAim(Math.sign(e.deltaY) * (e.shiftKey ? 0.05 : 0.25) * DEG);
    }, { passive: false });

    /* ---------- Power bar ---------- */

    let pulling = null;
    meter.addEventListener('pointerdown', (e) => {
      if (game.paused || game.phase !== 'aim') return;
      e.preventDefault();
      meter.setPointerCapture(e.pointerId);
      pulling = { y: e.clientY, height: meter.querySelector('.track').clientHeight };
    });
    meter.addEventListener('pointermove', (e) => {
      if (pulling) game.setPower((e.clientY - pulling.y) / (pulling.height * 0.9));
    });
    meter.addEventListener('pointerup', () => {
      if (!pulling) return;
      pulling = null;
      game.shoot();
    });
    meter.addEventListener('pointercancel', () => { pulling = null; cancel(); });

    /* ---------- Spin ---------- */

    let spinning = false;
    const pickSpin = (e) => {
      if (!game.humanTurn) return;
      const r = spin.getBoundingClientRect();
      const side = ((e.clientX - r.left) / r.width) * 2 - 1;
      const vert = 1 - ((e.clientY - r.top) / r.height) * 2;
      // Snap to the centre so a plain shot is easy to select again.
      if (Math.hypot(side, vert) < 0.16) game.setSpin(0, 0);
      else game.setSpin(side * 0.7, vert * 0.7);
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
        if (drag || (game.phase === 'aim' && game.power > 0)) cancel();
        else elements.toggleMenu();
        return;
      }
      if (game.paused || e.target.closest('button, input')) return;
      const step = (e.shiftKey ? 0.1 : 1) * DEG;
      if (e.key === 'ArrowLeft') game.nudgeAim(-step);
      else if (e.key === 'ArrowRight') game.nudgeAim(step);
      else if (e.key === 'ArrowDown') game.setPower(game.power + 0.04);
      else if (e.key === 'ArrowUp') game.setPower(game.power - 0.04);
      else if (e.key === ' ' || e.key === 'Enter') {
        if (game.phase === 'place') game.dropHand();
        else game.shoot();
      } else return;
      e.preventDefault();
    });
  }

  Pool.bindInput = bindInput;
})(typeof window !== 'undefined' ? window : globalThis);
