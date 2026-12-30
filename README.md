# 2d-pool-billiards-game

A 2D cue sports simulator: **American 8-ball** and **snooker**, in plain HTML,
CSS and JavaScript. No build step, no libraries, no image or sound files.

## Run it

Open `index.html` in a browser. That is all.

To serve it instead (for example, to play on a phone on the same network):

```bash
python3 -m http.server 8000
```

## Playing

From the main menu choose **American 8-Ball**, **Snooker**, **Play Against AI**
or **Local Multiplayer**. They lead to one match setup screen: game, opponent,
AI level, race length, player names and (8-ball) whether the 8 must be called.

| Action | Mouse | Touch | Keyboard |
| --- | --- | --- | --- |
| Aim | move | drag on the table | ← → (Shift for finer), wheel, ‹ › buttons |
| Shoot | press, drag back, release | pull the power bar | ↑ ↓ power, Space |
| Cancel a charged shot | right-click | | Esc |
| Spin | click the cue ball widget (double-click to centre) | tap it | |
| Call a pocket (8-ball) | click the pocket or a numbered button | tap | 1–6, C to change |
| Nominate a colour (snooker) | aim at it or click its button | tap | |
| Aim assistance | Aim button | tap | A |
| Match history | History button | tap | H |
| Speed up balls and AI | Fast button | tap | hold F |
| Viewing mode | View button | tap | V |
| Find Best Shot | button | tap | B |
| Pause | ☰ Pause | tap | Esc |

**Aim assistance** has four settings: *Off*; *Standard* (aim line, ghost ball,
object ball and cue ball directions); *Extended* (long lines off the cushions);
and *Trajectory*, which plays the shot with the real physics and draws where the
balls will go, spin and cushions included.

**Customization** offers 7 table skins, 5 ball sets (the custom set has its own
numerals, number circle and colours) and 4 cues, with a live preview. Choices
are saved in the browser. Skins change appearance only.

## Rank

Frames against the computer move your rating, kept separately for 8-ball and
snooker: Rookie, Bronze (900), Silver (1100), Gold (1300), Platinum (1500),
Diamond (1700) and Master (1900). You start at 1000. It is an Elo rating, so a
stronger opponent is worth more.

**Adaptive** (the default opponent) has no fixed level. It plays a little
stronger after you win and eases off after you lose, so that over time you win
somewhat more often than not. It moves twice as far in your first four frames,
ranges from gentler than Beginner to World Champion, and never changes during a
frame.

- Restarting or leaving a frame after four strokes counts as a loss.
- A frame you win after using Find Best Shot earns nothing; losing it still counts.
- Two-player games are not ranked.
- The rank is saved in this browser only. There is no account or online
  leaderboard, and it is not protected against editing.

## Shot visualizer

**View** picks one of three modes (also in Settings; the choice is saved):

- **Normal:** the game as usual, with nothing about the computer's decision shown.
- **AI visualization:** before each computer shot, its predicted cue and object
  ball paths, cushion and ball contacts, target pocket and resting positions,
  with an analysis panel: category, score, angle, power, spin and the reason it
  was chosen. It pauses briefly, then shoots as usual.
- **Step-by-step tutorial:** the same, but the computer waits until you press
  **Confirm Shot**. Switching to it applies to the shot the computer is lining
  up; once the cue has struck, it starts with its next shot.

*Show other shots considered* adds, faintly, the best try of other ideas the
search really evaluated, coloured by type (green direct, purple bank, blue kick,
orange combination, pink cannon or kiss, grey safety).

**Find Best Shot** runs the same search for you, at World Champion strength.
**Apply Recommendation** sets the aim, power, spin, call or nomination (and the
cue ball position when you have ball in hand) but never shoots. Then press
Shoot or Space, or drag back and release to use your own power; a click on the
table returns to free aiming. If you then change the power, spin, aim, call or
nomination, the recommendation is no longer shown as set up, and Apply restores
it. It is discarded when the table changes.

Line key: white is the cue ball, gold the object ball, blue and orange the same
balls after a cushion, diamonds are cushion contacts and the red dot is the first
ball contact.

The numbers are the search's own. Scores rank shots at one position and are not
percentages; the search computes no success probability that is shown. A
computer stroke includes its level's execution error: solid lines show the
stroke as it will run, and a dotted line shows the intended object ball path when
that differs visibly.

## Tables and physics

Both tables are built from one geometry description (`js/core/tables.js`) that
the physics, rules, AI and renderer all read, so what you see is what the balls
hit. Pockets have fixed ids everywhere:

```
0 ─── 1 ─── 2
│           │
3 ─── 4 ─── 5
```

| | American pool | Snooker |
| --- | --- | --- |
| Playing area | 2540 × 1270 mm (100 × 50 in) | 3569 × 1778 mm |
| Balls | 57.15 mm | 52.5 mm |
| Corner pocket mouth | 4.5625 in (WPA 4.5–4.625) | 86 mm (approximation) |
| Middle pocket mouth | 5.0625 in (WPA 5–5.125) | 105 mm (approximation) |
| Jaws | straight facings, 142° / 104° | rounded |
| Baulk line, D, black spot | | 737 mm, 292 mm, 324 mm |

The physics models sliding, rolling and spin, ball-to-ball friction (throw and
spin transfer), squirt, spin-dependent cushion rebound, jaw deflection and
continuous collision detection, so fast balls never pass through each other.

## Rules

**8-ball:** open table until a ball is legally potted after the break; illegal
break gives the incoming player the choice to accept, re-rack or make the
breaker go again; scratch, wrong ball first and no rail after contact are fouls
(ball in hand); the 8 must go in the called pocket, by any route; the 8 early,
without a call, in another pocket or on a foul loses.

**Snooker:** red and nominated colour alternately, colours respotted while reds
remain, then yellow to black; fouls score 4–7 to the opponent; play-again and
miss (balls replaced) options; free ball; respotted black on level scores.

## The computer

Five levels: Beginner, Intermediate, Advanced, Professional, World Champion.
It proposes direct pots, banks (up to three cushions), kicks, combinations,
caroms and kiss shots, solves the aim with the same physics you play on, tries
speeds and spins, weighs the risk of missing, looks up to two shots ahead and
otherwise plays safe. It has no access to anything you do not: the same table,
rules and physics, with an execution error that shrinks as the level rises.

## Tests

```bash
node --test tests/*.test.js     # geometry, physics, rules, visualizer, regressions (Node 18+)
node tests/e2e.js [shots-dir]   # the real UI in Chromium (needs Playwright)
node tests/selfplay.js snooker 4 champion professional   # computer matches
```

## Known limitations

- Only the 8-ball is called; this is not call-every-shot.
- No jump, massé or swerve shots; the cue ball cannot leave the bed.
- Snooker: no touching-ball or push-shot rule, the miss rule is simplified, and
  a stalemate is not detected (use Restart or Concede).
- Snooker pocket shapes approximate the governing body's templates, and the WPA
  figures come from secondary sources quoting the specification.
- Two players share one screen; there is no online play.
- Closing or reloading the page drops an unfinished frame without a result.
- The rating numbers are this game's own; they are not comparable with any
  other rating.
- The visualizer shows the computer's shots, not its choice after a foul
  (play, play again, re-rack).
- Find Best Shot can take around ten seconds, and its search is time-limited, so
  a slower device examines fewer shots.
- Tested in Chromium only, including phone emulation.

## Layout of the code

```
js/core/     table geometry, physics
js/rules/    8-ball and snooker rules
js/ai/       shot geometry, search, per-game strategy
js/analysis.js, js/insight.js   shot visualizer: predictions, modes, advice
js/ranking.js   player rank and the adaptive computer
js/render/   skins, ball sprites, table and frame drawing
js/ui/       in-game HUD, menus, customization
js/          game flow, input, aim assistance, audio, settings
tests/
```
