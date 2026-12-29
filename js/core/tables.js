/* Table specifications and geometry. Everything that needs to know where a
 * cushion or pocket is (physics, rules, AI, renderer) reads it from here, so the
 * drawn table and the collision table can never disagree.
 *
 * Units are metres. x runs from the head (baulk) end to the foot, y runs down the
 * screen, z points into the slate.
 *
 * Pocket ids are fixed:   0 --- 1 --- 2      (y = 0)
 *                         |           |
 *                         3 --- 4 --- 5      (y = H)
 */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});

  const INCH = 0.0254;
  const DEG = Math.PI / 180;

  /* Pocket names follow what is on screen: an upright table is the flat one
   * turned a quarter turn anticlockwise. */
  const FLAT_NAMES = ['top left', 'top middle', 'top right', 'bottom left', 'bottom middle', 'bottom right'];
  const UPRIGHT_NAMES = ['bottom left', 'middle left', 'top left', 'bottom right', 'middle right', 'top right'];
  CS.pocketName = (id, upright) => (upright ? UPRIGHT_NAMES : FLAT_NAMES)[id];

  /* A jaw leaves the straight cushion nose at its tip, curves through `radius`
   * until it has turned `turn` radians into the pocket, then runs straight to the
   * back of the cushion. radius 0 gives the pointed facing of a pool table. */
  function jawPoints(tip, along, out, jaw, depth) {
    const at = (a, extra = 0) => {
      const u = jaw.radius * Math.sin(a) + extra * Math.cos(a);
      const v = jaw.radius * (1 - Math.cos(a)) + extra * Math.sin(a);
      return [tip[0] + along[0] * u + out[0] * v, tip[1] + along[1] * u + out[1] * v];
    };
    const points = [];
    const steps = jaw.radius ? 7 : 0;
    for (let i = 1; i <= steps; i++) points.push(at((jaw.turn * i) / steps));
    const reached = jaw.radius * (1 - Math.cos(jaw.turn));
    const tail = Math.max(0, depth - reached) / Math.sin(jaw.turn);
    if (tail > 1e-4) points.push(at(jaw.turn, tail));
    return points;
  }

  function buildTable(spec) {
    const { W, H } = spec;
    const corner = spec.corner;
    const side = spec.side;

    // Distance from the table corner / middle to each cushion tip, chosen so that
    // the narrowest gap between the two jaws equals the specified mouth.
    const spread = (jaw) => jaw.radius * (Math.sin(jaw.turn) - (1 - Math.cos(jaw.turn)));
    const cornerTip = corner.mouth / Math.SQRT2 + spread(corner);
    const sideTip = side.mouth / 2 + side.radius;

    const C = [cornerTip, corner];
    const rails = [
      // [from, to, outward normal, jaw at `from`, jaw at `to`]
      { a: [C[0], 0], b: [W / 2 - sideTip, 0], out: [0, -1], ja: corner, jb: side },
      { a: [W / 2 + sideTip, 0], b: [W - cornerTip, 0], out: [0, -1], ja: side, jb: corner },
      { a: [cornerTip, H], b: [W / 2 - sideTip, H], out: [0, 1], ja: corner, jb: side },
      { a: [W / 2 + sideTip, H], b: [W - cornerTip, H], out: [0, 1], ja: side, jb: corner },
      { a: [0, cornerTip], b: [0, H - cornerTip], out: [-1, 0], ja: corner, jb: corner },
      { a: [W, cornerTip], b: [W, H - cornerTip], out: [1, 0], ja: corner, jb: corner }
    ];

    const cushions = [];
    const segments = [];
    for (const rail of rails) {
      const length = Math.hypot(rail.b[0] - rail.a[0], rail.b[1] - rail.a[1]);
      const d = [(rail.b[0] - rail.a[0]) / length, (rail.b[1] - rail.a[1]) / length];
      const start = jawPoints(rail.a, [-d[0], -d[1]], rail.out, rail.ja, spec.cushionWidth);
      const end = jawPoints(rail.b, d, rail.out, rail.jb, spec.cushionWidth);
      const poly = [...start.slice().reverse(), rail.a, rail.b, ...end];
      cushions.push({ points: poly, noseStart: start.length, noseEnd: start.length + 1, out: rail.out });
      for (let i = 0; i < poly.length - 1; i++) {
        const [ax, ay] = poly[i];
        const [bx, by] = poly[i + 1];
        const len = Math.hypot(bx - ax, by - ay);
        segments.push({
          ax, ay, bx, by, len,
          ux: (bx - ax) / len, uy: (by - ay) / len,
          jaw: i !== start.length
        });
      }
    }

    /* Pockets. `r` is the radius of the slate cut: a ball drops when its centre
     * passes over that edge. `shelf` is how far the edge lies beyond the mouth. */
    const pockets = [];
    const cornerEdge = corner.mouth / 2 - corner.shelf;      // edge's distance inside the corner
    const cornerCentre = (corner.drop - cornerEdge) / Math.SQRT2;
    const sideCentre = side.shelf + side.drop;
    const spots = [[0, 0], [W / 2, 0], [W, 0], [0, H], [W / 2, H], [W, H]];
    spots.forEach(([px, py], id) => {
      const middle = id === 1 || id === 4;
      const sx = middle ? 0 : px === 0 ? -1 : 1;
      const sy = py === 0 ? -1 : 1;
      const p = middle ? side : corner;
      const x = middle ? px : px + sx * cornerCentre;
      const y = middle ? py + sy * sideCentre : py + sy * cornerCentre;
      // Where to send an object ball: the middle of the mouth, pushed slightly in.
      const inset = middle ? 0.004 : corner.mouth / 2 / Math.SQRT2 - 0.006;
      pockets.push({
        id, x, y,
        r: p.drop,
        middle,
        mouth: p.mouth,
        shelf: p.shelf,
        aim: middle ? { x: px, y: py + sy * inset } : { x: px - sx * inset, y: py - sy * inset },
        axis: middle ? [0, sy] : [sx / Math.SQRT2, sy / Math.SQRT2]
      });
    });

    return { ...spec, cushions, segments, pockets, cornerTip, sideTip };
  }

  /* WPA 9 ft table: 100 x 50 in bed, 2 1/4 in balls, pocket mouths, facing angles
   * and shelf depths inside the WPA ranges. */
  const pool = buildTable({
    id: 'pool',
    name: 'American 8-Ball',
    W: 100 * INCH,
    H: 50 * INCH,
    R: 1.125 * INCH,
    cushionWidth: 2 * INCH,
    margin: 7 * INCH,
    corner: { mouth: 4.5625 * INCH, radius: 0, turn: 38 * DEG, shelf: 1.25 * INCH, drop: 0.075 },
    side: { mouth: 5.0625 * INCH, radius: 0, turn: 76 * DEG, shelf: 0.25 * INCH, drop: 0.070 },
    headX: 25 * INCH,
    footX: 75 * INCH,
    physics: {
      muSlide: 0.2,
      muRoll: 0.011,
      spinDecel: 10,
      ballRestitution: 0.95,
      cushionRestitution: 0.9,
      cushionFriction: 0.12,
      jawRestitution: 0.7,
      noseSin: 0.27,        // nose at 63.5 % of ball height
      squirt: 0.03,
      minSpeed: 0.12,
      maxSpeed: 10
    }
  });

  /* Full size snooker table with 52.5 mm balls, rounded jaws and a napped cloth. */
  const snooker = buildTable({
    id: 'snooker',
    name: 'Snooker',
    W: 3.569,
    H: 1.778,
    R: 0.02625,
    cushionWidth: 0.05,
    margin: 0.19,
    corner: { mouth: 0.086, radius: 0.07, turn: 45 * DEG, shelf: 0.015, drop: 0.07 },
    side: { mouth: 0.105, radius: 0.045, turn: 90 * DEG, shelf: 0.008, drop: 0.06 },
    headX: 0.737,           // baulk line
    footX: 3.569 * 0.75,
    dRadius: 0.292,
    physics: {
      muSlide: 0.22,
      muRoll: 0.0105,
      spinDecel: 9,
      ballRestitution: 0.96,
      cushionRestitution: 0.82,
      cushionFriction: 0.18,
      jawRestitution: 0.62,
      noseSin: 0.3,
      squirt: 0.022,
      minSpeed: 0.1,
      maxSpeed: 8.5
    }
  });

  CS.tables = { pool, snooker };
  CS.INCH = INCH;
})(typeof window !== 'undefined' ? window : globalThis);
