/* The analysis panel: the computer's plan or a recommendation, in words and
 * numbers. Every figure shown comes from the search or from its predicted paths. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  const $ = (id) => document.getElementById(id);
  const VIEW_LABELS = { normal: 'Normal', visual: 'AI', tutorial: 'Tutorial' };
  let serial = 0;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  class InsightPanel {
    constructor(game) {
      this.game = game;
      this.key = '';
      // Small screens start with the details folded away, so the table shows.
      this.open = !root.matchMedia('(max-width: 899px) and (min-height: 521px)').matches;
      const press = (id, fn) => $(id).addEventListener('click', (e) => {
        CS.audio.unlock();
        fn();
        if (e.detail) e.currentTarget.blur();
      });
      press('btn-advise', () => game.findBestShot());
      press('btn-view', () => game.cycleViewMode());
      press('btn-confirm', () => game.confirmShot());
      press('btn-apply', () => game.applyAdvice());
      press('btn-shoot', () => game.shoot());
      press('insight-close', () => game.clearAdvice());
      press('insight-toggle', () => { this.open = !this.open; this.render(); });
    }

    render() {
      const g = this.game;
      const live = g.phase !== 'idle' && g.phase !== 'over';
      const mode = g.viewMode;
      const plan = mode !== 'normal' ? g.aiPlan : null;
      const advice = g.advice;
      const waiting = g.phase === 'ai' && g.ai.stage === 'confirm';

      $('view-name').textContent = VIEW_LABELS[mode];
      $('btn-advise').disabled = !g.canAdvise() || (!!advice && advice.status === 'searching');

      const panel = $('insight');
      panel.hidden = !(live && (mode !== 'normal' || advice || waiting));
      panel.classList.toggle('collapsed', !this.open);
      $('insight-toggle').textContent = this.open ? 'Hide' : 'Details';
      $('insight-toggle').setAttribute('aria-expanded', String(this.open));

      $('btn-confirm').hidden = !waiting;
      const ready = !!advice && advice.status === 'ready' && g.canAdvise();
      const configured = g.adviceConfigured();
      // Applied, then altered by the player: kept for re-applying, but not shown as set up.
      const changed = !plan && ready && !!advice.applied && !configured;
      $('btn-apply').hidden = !ready;
      $('btn-shoot').hidden = !(ready && configured);
      $('insight-close').hidden = !advice;
      if (panel.hidden) { this.key = ''; return; }

      const shown = plan || (advice && advice.status === 'ready' ? advice.plan : null);
      if (shown && !shown.id) shown.id = ++serial;
      $('insight-title').textContent = plan ? "Computer's shot" : changed ? 'Shot changed' : advice ? 'Recommended shot' : 'Shot analysis';

      const key = [mode, shown && shown.id, advice && advice.status, g.settings.showCandidates, g.upright, g.phase === 'ai', changed].join('|');
      if (key === this.key) return;
      const scroll = $('insight-body').scrollTop;
      const same = this.key.split('|')[1] === key.split('|')[1];
      this.key = key;
      const body = shown ? this.details(shown, !!plan) : this.placeholder(advice, mode);
      if (changed) body.unshift(el('p', 'note warn', 'You have changed the shot, so this recommendation is no longer set up. Apply restores it.'));
      $('insight-body').replaceChildren(...body);
      $('insight-body').scrollTop = same ? scroll : 0;
    }

    placeholder(advice, mode) {
      if (advice && advice.status === 'searching') {
        return [el('p', 'busy', `Searching with the ${CS.ai.LEVELS[advice.level].label} AI…`)];
      }
      if (advice && advice.status === 'stale') {
        return [el('p', '', 'The table has changed, so the recommendation was discarded. Press Find Best Shot to search again.')];
      }
      const text = mode === 'tutorial'
        ? "The computer pauses before each shot so you can study its plan. On your turn, try Find Best Shot."
        : "The computer's plan appears here on its turn. On your turn, try Find Best Shot.";
      return [el('p', '', text)];
    }

    /* ---------- Words ---------- */

    ball(n) {
      const g = this.game;
      if (n === undefined || n === null) return 'ball';
      if (g.snooker) return g.rules.NAMES[n].toLowerCase();
      return n === 8 ? '8-ball' : `${n} ball`;
    }

    pocket(id) {
      return `${CS.pocketName(id, this.game.upright)} pocket`;
    }

    title(c, predicted) {
      const kind = CS.analysis.KINDS[c.kind];
      if (c.kind === 'break') return kind;
      if (c.kind === 'safety') {
        const n = predicted && predicted.contact ? predicted.contact.n : c.first;
        return `${kind} off the ${this.ball(n)}`;
      }
      return `${kind}: ${this.ball(c.target)} to the ${this.pocket(c.pocket)}`;
    }

    whereabouts(predicted, n) {
      const drop = predicted.pocketed.find((d) => d.n === n);
      if (drop) return `Drops in the ${this.pocket(drop.pocket)}`;
      const at = predicted.rest[n];
      if (!at) return 'Does not move';
      let best = null;
      for (const p of this.game.world.table.pockets) {
        const d = Math.hypot(at[0] - p.x, at[1] - p.y);
        if (!best || d < best.d) best = { d, id: p.id };
      }
      return `Stops ${Math.round(best.d * 100)} cm from the ${this.pocket(best.id)}`;
    }

    stroke(shot) {
      const table = this.game.world.table;
      const degrees = (((shot.angle * 180) / Math.PI) % 360 + 360) % 360;
      return { angle: `${degrees.toFixed(2)}°`, power: `${Math.round(CS.speedToPower(table, shot.speed) * 100)}% (${shot.speed.toFixed(2)} m/s)` };
    }

    spin({ side, vert }) {
      const pct = (v) => Math.round((Math.abs(v) / CS.MAX_TIP_OFFSET) * 100);
      const parts = [];
      if (vert) parts.push(`${vert > 0 ? 'follow' : 'draw'} ${pct(vert)}%`);
      if (side) parts.push(`${side > 0 ? 'right' : 'left'} side ${pct(side)}%`);
      const text = parts.join(', ') || 'centre ball';
      return text.charAt(0).toUpperCase() + text.slice(1);
    }

    /* ---------- The full picture ---------- */

    details(plan, fromAI) {
      const { analysis, predicted, shot, intended } = plan;
      const chosen = analysis.selected;
      const score = CS.analysis.scoreOf(chosen);
      const stroke = this.stroke(shot);
      const object = CS.insight.subject(chosen, predicted);
      const rows = [
        ['Category', CS.analysis.KINDS[chosen.kind]],
        [score ? score.label : 'Evaluation score', score ? String(Math.round(score.value))
          : analysis.why === 'unrecorded' ? 'Not recorded' : 'Not scored at this level'],
        ['Aim angle', stroke.angle],
        ['Power', stroke.power],
        ['Spin', this.spin(shot)]
      ];
      if (shot.declaration.pocket !== undefined && this.game.declarationNeeded() === 'pocket') {
        rows.push(['Call', this.pocket(shot.declaration.pocket)]);
      }
      if (shot.declaration.ball !== undefined) rows.push(['Nomination', this.ball(shot.declaration.ball)]);
      if (shot.cuePos) rows.push(['Cue ball placement', 'The ringed spot']);
      if (object) rows.push([`Predicted ${this.ball(object)}`, this.whereabouts(predicted, object)]);
      const inOff = predicted.pocketed.find((d) => d.n === 0);
      rows.push(['Predicted cue ball', inOff ? `Goes in off, ${this.pocket(inOff.pocket)}` : this.whereabouts(predicted, 0)]);
      const hits = (n) => {
        const all = predicted.cushions.filter((c) => c.n === n);
        const jaws = all.filter((c) => c.jaw).length;
        return jaws ? `${all.length} (${jaws} off pocket jaws)` : String(all.length);
      };
      rows.push(['Cushion contacts', `${object ? `${this.ball(object)} ${hits(object)}, ` : ''}cue ball ${hits(0)}`]);

      const list = el('dl');
      for (const [name, value] of rows) list.append(el('dt', '', name), el('dd', '', value));

      const why = el('ul', 'why');
      for (const reason of plan.reasons) why.append(el('li', '', reason));

      const nodes = [el('p', 'headline', this.title(chosen, predicted)), list, el('h3', '', 'Why this shot'), why];
      // The plan was a pot, but this stroke is not going to make it.
      const misses = chosen.pocket !== undefined && chosen.kind !== 'safety' && chosen.keeps &&
        !predicted.pocketed.some((d) => d.n === chosen.target && d.pocket === chosen.pocket);
      if (misses) nodes.splice(1, 0, el('p', 'warn', `As struck, the ${this.ball(chosen.target)} will not drop in that pocket.`));
      if (fromAI && intended) {
        const meant = this.stroke(chosen);
        nodes.push(el('p', 'note', `It aimed at ${meant.angle}, ${meant.power}. Its stroke carries an execution error for its level, ` +
          'and the solid lines show the shot as it will really run. The dotted gold line is what it meant to do.'));
      }
      if (predicted.outcome.foul) nodes.push(el('p', 'note warn', `Predicted for this stroke: foul. ${predicted.outcome.foul}.`));
      if (analysis.why !== 'unrecorded') nodes.push(...this.candidates(plan));
      nodes.push(el('p', 'note legend', 'White: cue ball. Gold: object ball. Blue and orange: after a cushion. ◆ cushion contact. Red dot: ball contact.'));
      return nodes;
    }

    candidates(plan) {
      const g = this.game;
      const { analysis, alternatives } = plan;
      const label = el('label', 'check');
      const box = el('input');
      box.type = 'checkbox';
      box.id = 'show-candidates';
      box.checked = g.settings.showCandidates;
      box.addEventListener('change', () => g.setShowCandidates(box.checked));
      label.append(box, document.createTextNode(' Show other shots considered'));
      const count = analysis.candidates.length;
      const out = [label];
      if (!g.settings.showCandidates) return out;
      out.push(el('p', 'note', `${count} shot${count === 1 ? '' : 's'} judged by the rules. ` +
        `Below: the chosen one and the best try of ${alternatives.length} other idea${alternatives.length === 1 ? '' : 's'}.`));
      const list = el('ol', 'candidates');
      for (const c of [analysis.selected, ...alternatives]) {
        const item = el('li', c === analysis.selected ? 'chosen' : '');
        item.dataset.kind = c.kind;
        const swatch = el('i');
        swatch.style.background = c === analysis.selected ? '#ffd166' : CS.insight.kindColor(c.kind);
        const score = CS.analysis.scoreOf(c);
        let verdict = score ? String(Math.round(score.value)) : 'no score';
        if (c !== analysis.selected) {
          if (c.foul) verdict = 'foul';
          else if (!c.keeps && c.kind !== 'safety' && c.kind !== 'break') verdict = 'no pot';
        }
        const name = `${c === analysis.selected ? 'Chosen. ' : ''}${this.title(c, c.predicted)}${c.cushions ? ` (${c.cushions} cushion${c.cushions > 1 ? 's' : ''})` : ''}`;
        const value = el('b', '', verdict);
        if (score && verdict !== 'foul' && verdict !== 'no pot') value.title = score.label;
        item.append(swatch, el('span', '', name), value);
        list.append(item);
      }
      out.push(list);
      return out;
    }
  }

  CS.InsightPanel = InsightPanel;
})(typeof window !== 'undefined' ? window : globalThis);
