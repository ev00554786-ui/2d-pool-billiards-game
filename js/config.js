/* Shared constants. World units: the playing surface is 1000 x 500 (a 9 ft table,
 * so 10 units are about 1 inch). x runs from the head rail to the foot rail,
 * y runs down the screen, z points into the table. */
(function (root) {
  'use strict';
  const Pool = (root.Pool = root.Pool || {});

  const W = 1000;
  const H = 500;

  Pool.config = {
    W,
    H,
    R: 12,                    // ball radius
    HEAD_X: W * 0.25,         // head string (the "kitchen" is x <= HEAD_X)
    FOOT_X: W * 0.75,         // foot spot, apex of the rack

    CUSHION_W: 22,            // visible cushion depth
    MARGIN: 64,               // cushion + wooden rail around the surface

    CORNER_CUT: 38,           // distance from a corner to the cushion tip
    SIDE_HALF: 29,            // half width of a side pocket mouth

    GRAVITY: 3860,
    MU_SLIDE: 0.2,            // cloth friction while a ball skids
    MU_ROLL: 0.025,           // rolling resistance
    MU_SPIN: 0.044,           // decay of side spin
    AIR_DRAG: 0.12,           // speed-proportional loss, shortens long tails
    STOP_SPEED: 4,

    BALL_RESTITUTION: 0.95,
    CUSHION_RESTITUTION: 0.82,
    CUSHION_FRICTION: 0.14,

    MIN_SHOT_SPEED: 70,
    MAX_SHOT_SPEED: 3900,
    MAX_SPIN_OFFSET: 0.55     // largest cue tip offset, in ball radii
  };

  Pool.BALL_COLORS = {
    0: '#f3efe2',
    1: '#f2bd0c', 2: '#1b49b5', 3: '#cf1f27', 4: '#56267f',
    5: '#ee6a12', 6: '#0c7440', 7: '#7c1c28', 8: '#111114'
  };

  Pool.ballColor = (n) => Pool.BALL_COLORS[n > 8 ? n - 8 : n];
  Pool.groupOf = (n) => (n >= 1 && n <= 7 ? 'solids' : n >= 9 && n <= 15 ? 'stripes' : null);
  /* Pocket ids 0-5 are the only way pockets are identified (physics, rules, UI).
   * Names are for people, so they follow what is on screen: an upright table
   * is the flat one turned a quarter turn anticlockwise. */
  Pool.POCKET_NAMES = ['top left', 'top middle', 'top right', 'bottom left', 'bottom middle', 'bottom right'];
  const UPRIGHT_NAMES = ['bottom left', 'middle left', 'top left', 'bottom right', 'middle right', 'top right'];
  Pool.pocketName = (id, upright) => (upright ? UPRIGHT_NAMES : Pool.POCKET_NAMES)[id];
})(typeof window !== 'undefined' ? window : globalThis);
