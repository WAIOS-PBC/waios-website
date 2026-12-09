// Insights for one assessment: a short, objective written summary and, for each
// area, the statements that are clear strengths and the ones that need work.
// Everything here is worked out from the client's own answers; nothing is guessed.

import { AREAS, AREA_ABOUT, REVERSED, SCALE, DISPLAY_NO } from './assessment-questions.js';

const LABEL = Object.fromEntries(SCALE.map(s => [s.value, s.label]));
const pts = (n, raw) => REVERSED.has(n) ? 4 - raw : raw;
const r2 = x => Math.round(x * 100) / 100;
const f = n => String(r2(n));
const list = arr => arr.length < 2 ? arr.join('') : arr.slice(0, -1).join(', ') + (arr.length > 2 ? ',' : '') + ' and ' + arr[arr.length - 1];

// Where an average of 0 to 4 points sits on the answer scale.
function nearest(avg) {
  if (avg >= 3.5) return 'between Agree and Strongly agree';
  if (avg >= 2.75) return 'close to Agree';
  if (avg >= 2.25) return 'between Neutral and Agree';
  if (avg >= 1.75) return 'close to Neutral';
  return 'below Neutral';
}

export function band(percent) {
  if (percent >= 85) return { key: 'strong', label: 'A clear strength' };
  if (percent >= 70) return { key: 'solid', label: 'Solid, with specific gaps' };
  if (percent >= 55) return { key: 'mixed', label: 'Mixed' };
  return { key: 'focus', label: 'Needs the most attention' };
}

export function buildInsights(attempt, previous, previousDate) {
  const r = attempt.result, ans = attempt.answers, prevAns = previous ? previous.answers : null;
  const sorted = [...r.areas].sort((a, b) => b.percent - a.percent);
  const hi = sorted[0], lo = sorted[sorted.length - 1], spread = r2(hi.percent - lo.percent);
  const total = AREAS.reduce((s, a) => s + a.questions.length, 0);
  let top = 0, low = 0;
  for (const a of AREAS) for (const [n] of a.questions) { const p = pts(n, ans[n]); if (p === 4) top++; if (p <= 1) low++; }

  const paras = [];
  paras.push(`Your overall score is ${f(r.overall)}%. On average, your answers landed ${nearest(r.overall / 25)} on the statements that support wellbeing. You gave the most favorable answer on ${top} of the ${total} statements and one of the two least favorable answers on ${low}.`);

  let pattern;
  if (spread >= 20) pattern = `Your scores range from ${f(lo.percent)}% in ${lo.name} to ${f(hi.percent)}% in ${hi.name}, a spread of ${f(spread)} points. That is an uneven profile: some parts of your life are working very well, while others are holding the overall score down. ${lo.name} has the most room to grow.`;
  else if (spread >= 10) pattern = `Your scores range from ${f(lo.percent)}% in ${lo.name} to ${f(hi.percent)}% in ${hi.name}. The six areas are reasonably close, with ${hi.name} standing out as a strength and ${lo.name} as the area with the most room to grow.`;
  else pattern = `Your six areas sit within ${f(spread)} points of each other, from ${f(lo.percent)}% in ${lo.name} to ${f(hi.percent)}% in ${hi.name}. No single area is pulling the overall picture down, so progress is likely to come from specific statements within each area rather than from one area alone.`;
  paras.push(pattern);

  if (previous) {
    const d = r2(r.overall - previous.result.overall);
    const ch = r.areas.map((a, i) => ({ name: a.name, d: r2(a.percent - previous.result.areas[i].percent) }));
    const up = ch.filter(c => c.d > 0).sort((a, b) => b.d - a.d), down = ch.filter(c => c.d < 0).sort((a, b) => a.d - b.d);
    let t = `Compared with your assessment on ${previousDate}, your overall score ${d > 0 ? 'rose' : d < 0 ? 'fell' : 'did not change'}${d !== 0 ? ` by ${f(Math.abs(d))} points` : ''}.`;
    if (up.length === ch.length) t += ` Every area improved, led by ${list(up.slice(0, 2).map(c => `${c.name} (+${f(c.d)})`))}.`;
    else {
      if (up.length) t += ` ${up.length === 1 ? 'The gain was' : 'The largest gains were'} in ${list(up.slice(0, 2).map(c => `${c.name} (+${f(c.d)})`))}.`;
      if (down.length) t += ` ${list(down.map(c => `${c.name} (${f(c.d)})`))} ${down.length === 1 ? 'declined' : 'declined'}, which is worth a closer look.`;
    }
    paras.push(t);
  } else {
    paras.push('This is your first assessment, so it is your baseline. Taking it again after a few months will show which changes are taking hold and where.');
  }
  paras.push('The sections below show exactly where each score comes from. Statements listed as strengths are where your answers were most favorable. Statements listed as needing work are where they were least favorable, and they are the most direct starting points for change.');

  const areas = AREAS.map((a, i) => {
    const s = r.areas[i];
    const items = a.questions.map(([n, text]) => ({ no: DISPLAY_NO.get(n), text, answer: LABEL[ans[n]], p: pts(n, ans[n]), was: prevAns ? pts(n, prevAns[n]) : null }));
    let strengths = items.filter(x => x.p === 4), strengthNote = '';
    if (strengths.length === 0) { strengths = items.filter(x => x.p === 3); strengthNote = 'No statements here received the most favorable answer, so these are your most favorable ones.'; }
    let work = items.filter(x => x.p <= 1).sort((x, y) => x.p - y.p), workNote = '';
    if (work.length === 0) { work = items.filter(x => x.p === 2); workNote = work.length ? 'None of your answers here were unfavorable. These neutral answers are where there is still room to grow.' : ''; }
    const moved = prevAns ? items.filter(x => Math.abs(x.p - x.was) >= 2).sort((x, y) => (y.p - y.was) - (x.p - x.was)) : [];
    return {
      id: a.id, name: a.name, about: AREA_ABOUT[a.id], percent: s.percent, points: s.points, max: s.max, band: band(s.percent),
      change: previous ? r2(s.percent - previous.result.areas[i].percent) : null,
      strengths, strengthNote, work, workNote, moved
    };
  });
  return { paragraphs: paras, areas };
}
