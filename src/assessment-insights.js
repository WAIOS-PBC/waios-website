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

// WAIOS wellbeing levels, the same words used across WAIOS.
// Thriving 75 and up, Sustaining 50 to 74.99, Struggling below 50.
export function band(percent) {
  if (percent >= 75) return { key: 'thriving', label: 'Thriving' };
  if (percent >= 50) return { key: 'sustaining', label: 'Sustaining' };
  return { key: 'struggling', label: 'Struggling' };
}

export function buildInsights(attempt, previous, previousDate) {
  const r = attempt.result, ans = attempt.answers, prevAns = previous ? previous.answers : null;
  const sorted = [...r.areas].sort((a, b) => b.percent - a.percent);
  const hi = sorted[0], lo = sorted[sorted.length - 1], spread = r2(hi.percent - lo.percent);
  const total = AREAS.reduce((s, a) => s + a.questions.length, 0);
  let top = 0, low = 0;
  for (const a of AREAS) for (const [n] of a.questions) { const p = pts(n, ans[n]); if (p === 4) top++; if (p <= 1) low++; }

  let fav = 0;
  for (const a of AREAS) for (const [n] of a.questions) if (pts(n, ans[n]) >= 3) fav++;
  const ob = band(r.overall);
  const paras = [];
  let open = `Your overall score is ${f(r.overall)}%, which places you in the ${ob.label} range. ${fav} of your ${total} answers were favorable, and ${top} of them were the most favorable answer possible.`;
  if (ob.key === 'thriving') open += ' Most of your answers point to a life that is working well for you, and that is worth recognizing.';
  else if (ob.key === 'sustaining') open += ' Your answers lean favorable overall, which gives you a solid foundation to build on.';
  else open += ' Some parts of life may feel hard right now. That is important to know, and it shows clearly where support can make the biggest difference.';
  paras.push(open);

  const strong = sorted.filter(a => a.percent >= 75).map(a => a.name);
  const words = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'All six'];
  let pattern = strong.length > 1 ? `${words[strong.length]} of your six areas ${strong.length === 6 ? 'are' : 'are'} in the Thriving range, led by ${hi.name} at ${f(hi.percent)}%.` : `Your strongest area is ${hi.name}, at ${f(hi.percent)}%.`;
  pattern = pattern.replace('All six of your six areas are', 'All six of your areas are');
  if (spread < 10) pattern += ` Your six areas are well balanced, all within ${f(spread)} points of each other, so growth is likely to come from a few specific statements rather than one whole area.`;
  else pattern += ` ${lo.name}, at ${f(lo.percent)}%, has the most room to grow, which makes it a natural place to focus next.`;
  paras.push(pattern);

  if (previous) {
    const d = r2(r.overall - previous.result.overall);
    const ch = r.areas.map((a, i) => ({ name: a.name, d: r2(a.percent - previous.result.areas[i].percent) }));
    const up = ch.filter(c => c.d > 0).sort((a, b) => b.d - a.d), down = ch.filter(c => c.d < 0).sort((a, b) => a.d - b.d);
    let t = d > 0 ? `Since your assessment on ${previousDate}, your overall score has risen by ${f(d)} points.` : d < 0 ? `Since your assessment on ${previousDate}, your overall score has dipped by ${f(-d)} points.` : `Your overall score is the same as on ${previousDate}.`;
    if (up.length === ch.length) t += ` Every area improved, led by ${list(up.slice(0, 2).map(c => `${c.name} (+${f(c.d)})`))}. That is real progress.`;
    else {
      if (up.length) t += ` ${up.length === 1 ? 'The gain was' : 'The biggest gains were'} in ${list(up.slice(0, 2).map(c => `${c.name} (+${f(c.d)})`))}.`;
      if (down.length) t += ` ${list(down.map(c => `${c.name} (${f(c.d)})`))} dipped, which is worth exploring together.`;
    }
    paras.push(t);
  } else {
    paras.push('This is your first assessment, so it becomes your starting point. Taking it again in a few months will show how things are changing in each area.');
  }
  paras.push('Below, each area shows what is going well and where there is room to grow. A few specific statements under room to grow are a practical place to start.');

  const areas = AREAS.map((a, i) => {
    const s = r.areas[i];
    const items = a.questions.map(([n, text]) => ({ no: DISPLAY_NO.get(n), text, answer: LABEL[ans[n]], p: pts(n, ans[n]), was: prevAns ? pts(n, prevAns[n]) : null }));
    let strengths = items.filter(x => x.p === 4), strengthNote = '';
    if (strengths.length === 0) { strengths = items.filter(x => x.p === 3); strengthNote = 'These are your most favorable answers in this area.'; }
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
