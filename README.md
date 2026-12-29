# 2d-pool-billiards-game

A browser game of American 8-ball in plain HTML5 Canvas and JavaScript. No build step, no libraries.

## Play

Open `index.html` in any current browser. (Or serve the folder: `python3 -m http.server`.)

| Action | Mouse | Touch | Keyboard |
|---|---|---|---|
| Aim | move the pointer (wheel to fine-tune) | drag on the table | ← → (Shift for finer) |
| Power and shoot | press, drag backwards, release | pull the power bar, let go | ↑ ↓ then Space |
| Cancel | right-click | | Esc |
| Move cue ball (ball in hand) | click to place, or drag it | drag | |
| Spin | click the small cue ball under the table | tap it | |

Modes: one player against the computer (easy, medium, hard) or two players on one screen.

## Rules implemented

- Break from behind the head string. A legal break pockets a ball or sends four object balls to a rail;
  otherwise the opponent plays the table or re-racks.
- An 8-ball pocketed on the break is spotted.
- The table stays open after the break; the first legally pocketed ball assigns solids or stripes.
- Fouls: scratch, no ball hit, wrong ball first, no rail after contact. The opponent gets ball in hand
  (behind the head string after a break foul).
- Pocket the 8 after clearing your group to win. Pocketing it early, in an uncalled pocket, or on a foul loses.

Simplifications compared with tournament rules: only the 8-ball has to be called (and that can be switched
off), there are no jump or massé shots, and balls do not transfer spin or "throw" to each other.

## Project layout

```
index.html          page and menus
css/style.css       layout and theme (responsive; table turns upright on tall screens)
js/config.js        table dimensions and physics constants
js/physics.js       motion, spin, collisions, cushions, pockets, rack
js/rules.js         8-ball rules
js/ai.js            computer opponent (ghost-ball candidates, simulated with the real physics)
js/audio.js         synthesised sound effects
js/balls.js         3D-shaded rolling ball sprites
js/renderer.js      table, cue and guide drawing
js/game.js          turn flow and state
js/input.js         mouse, touch and keyboard
js/ui.js            scoreboard, menus, messages
js/main.js          start-up and frame loop
tests/              engine tests, computer self-play, browser test
```

## Tests

```
node --test tests/engine.test.js     # physics and rules
node tests/selfplay.js 20 easy hard  # computer matches without a browser
node tests/e2e.js                    # real browser; needs Playwright
```
