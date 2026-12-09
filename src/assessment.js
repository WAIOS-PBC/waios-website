// Private wellbeing assessment at /assessment
//
// Each client gets a personal access code. With it they take the assessment,
// and can come back any time with the same code to see their results.
// Nothing about a client lives in this (public) repository:
//   - CLIENTS (KV): one entry per client under "assess:<hash of code>"
//     { name, email?, active, created, attempts: [{ date, answers, result }] }
//   - CLIENT_COOKIE_SECRET: signs the "signed in" cookie (same secret as client pages)
// Add a client with: node tools/assessment/add-participant.mjs "Name" "ACCESS-CODE"

import { AREAS, SCALE, score } from './assessment-questions.js';

const COOKIE = 'wa_assess';
const COOKIE_DAYS = 30;
const enc = new TextEncoder();

export async function handleAssessment(request, env, notify) {
  const url = new URL(request.url);
  const sub = url.pathname.replace(/^\/assessment\/?/, '').replace(/\/$/, '');
  if (!env.CLIENTS || !env.CLIENT_COOKIE_SECRET) return notFound();

  if (sub === 'unlock' && request.method === 'POST') {
    const form = await request.formData().catch(() => null);
    const code = normalizeCode(String((form && form.get('code')) || ''));
    await new Promise(r => setTimeout(r, 400)); // slow down guessing
    if (code.length >= 10) {
      const id = await sha256Hex(code);
      const rec = await env.CLIENTS.get('assess:' + id, 'json');
      if (rec && rec.active !== false) {
        return redirect('/assessment', await makeCookie(env, id));
      }
    }
    return html(gatePage(true), 401);
  }

  if (sub === 'signout') return redirect('/assessment', `${COOKIE}=; Path=/assessment; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);

  const id = await signedInAs(request, env);
  const rec = id ? await env.CLIENTS.get('assess:' + id, 'json') : null;
  if (!rec || rec.active === false) {
    if (sub) return redirect('/assessment');
    return html(gatePage(false), 200);
  }
  rec.attempts = rec.attempts || [];

  if (sub === 'submit' && request.method === 'POST') {
    const form = await request.formData().catch(() => null);
    const answers = {};
    for (const a of AREAS) for (const [n] of a.questions) {
      const v = form && form.get('q' + n);
      if (v !== null && v !== '') answers[n] = Number(v);
    }
    const result = score(answers);
    if (!result) return html(takePage(rec, 'Answer every statement before you see your results.'), 400);
    const date = new Date().toISOString();
    rec.attempts.push({ date, answers, result });
    await env.CLIENTS.put('assess:' + id, JSON.stringify(rec));
    if (notify) {
      const body = [
        `${rec.name || 'A client'} completed the wellbeing assessment.`, '',
        `Overall: ${fmt(result.overall)}%`,
        ...result.areas.map(a => `${a.name}: ${fmt(a.percent)}% (${a.points} of ${a.max})`), '',
        `Completed: ${date}`, `Attempt: ${rec.attempts.length}`
      ].join('\n');
      await notify(`Wellbeing assessment: ${rec.name || 'client'}`, body).catch(() => {});
    }
    return redirect('/assessment/results');
  }

  if (sub === 'take') return html(takePage(rec, ''), 200);
  if (sub === 'results' || sub === '') {
    if (!rec.attempts.length) return sub ? redirect('/assessment') : html(welcomePage(rec), 200);
    const which = Number(url.searchParams.get('attempt'));
    const idx = Number.isInteger(which) && which >= 1 && which <= rec.attempts.length ? which - 1 : rec.attempts.length - 1;
    return html(resultsPage(rec, idx), 200);
  }
  return notFound();
}

// ---------- access ----------
function normalizeCode(c) { return c.toUpperCase().replace(/[\s-]+/g, ''); }
async function sha256Hex(s) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function hmac(env, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.CLIENT_COOKIE_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
  let s = ''; for (const b of sig) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function makeCookie(env, id) {
  const exp = Math.floor(Date.now() / 1000) + COOKIE_DAYS * 86400;
  const val = `${id}.${exp}.${await hmac(env, `assess.${id}.${exp}`)}`;
  return `${COOKIE}=${val}; Path=/assessment; Max-Age=${COOKIE_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`;
}
async function signedInAs(request, env) {
  const m = (request.headers.get('Cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return null;
  const [id, exp, sig] = m[1].split('.');
  if (!id || !exp || !sig || !/^[0-9a-f]{64}$/.test(id) || Number(exp) < Date.now() / 1000) return null;
  return timingSafeEqual(sig, await hmac(env, `assess.${id}.${exp}`)) ? id : null;
}

// ---------- responses ----------
function redirect(to, cookie) {
  const h = { Location: to, 'Cache-Control': 'no-store' };
  if (cookie) h['Set-Cookie'] = cookie;
  return new Response(null, { status: 303, headers: h });
}
function html(body, status) {
  return new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY' } });
}
function notFound() { return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } }); }
function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function fmt(n) { return String(Math.round(n * 100) / 100); }
function firstName(rec) { return String(rec.name || '').trim().split(/\s+/)[0] || ''; }
function niceDate(iso) { return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York' }); }

// ---------- pages ----------
const CSS = `
*{box-sizing:border-box}body{margin:0;background:#FAF8F4;color:#2E3A45;font-family:Inter,'Helvetica Neue',Helvetica,Arial,sans-serif;line-height:1.55;-webkit-font-smoothing:antialiased}
a{color:#15283F}h1,h2,h3{color:#15283F;line-height:1.2;margin:0}p{margin:0 0 10px}
.wrap{max-width:860px;margin:0 auto;padding:0 24px}
.top{border-bottom:1px solid #E6E2DA;background:#FAF8F4;position:sticky;top:0;z-index:5}.top .wrap{display:flex;align-items:center;justify-content:space-between;min-height:64px;gap:16px}
.mark{font-family:Montserrat,Inter,sans-serif;font-weight:700;color:#15283F;text-decoration:none;font-size:1.15rem;letter-spacing:.01em}.top a.out{font-size:.88rem;color:#5C7285}
.eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:.74rem;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:#5C7285}
.dot{width:10px;height:10px;border-radius:50%;background:linear-gradient(#F7C948 50%,#EF6F6C 50%)}
.hero{padding:48px 0 24px}.hero h1{font-size:clamp(1.8rem,3.4vw,2.5rem);margin:8px 0 10px;letter-spacing:-.02em}.lede{font-size:1.08rem;max-width:62ch}
.horizon{height:6px;width:140px;margin:20px 0 0;background:linear-gradient(#F7C948 50%,#EF6F6C 50%);border-radius:3px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;background:#EF6F6C;color:#15283F;border-radius:10px;padding:12px 20px;text-decoration:none;border:0;font:inherit;font-weight:600;cursor:pointer}
.btn.sec{background:#fff;border:1.5px solid #15283F}.btn:hover{filter:brightness(.97)}
.btn:focus-visible,input:focus-visible,.opt input:focus-visible+span{outline:3px solid #F7C948;outline-offset:2px}
.panel{background:#fff;border:1px solid #E6E2DA;border-radius:16px;padding:24px 26px;margin:0 0 24px}
.gate{min-height:calc(100vh - 65px);display:flex;align-items:center;justify-content:center;padding:40px 20px}
.card{background:#fff;border:1px solid #E6E2DA;border-radius:20px;padding:34px 32px;max-width:440px;width:100%;text-align:center;display:grid;gap:14px;justify-items:center}
.card h1{font-size:1.6rem}.card label{font-size:.85rem;font-weight:600;color:#15283F;justify-self:start}
.card input{width:100%;font:inherit;font-size:1.1rem;letter-spacing:.08em;text-align:center;padding:12px 14px;border:1.5px solid #A3B3C2;border-radius:10px;text-transform:uppercase}
.card .btn{width:100%}
.err{color:#9B2C2C;background:#FDECEC;border-radius:8px;padding:10px 14px;font-size:.92rem}
.fine{font-size:.84rem;color:#5C7285}
.area{margin:0 0 28px}.area-h{display:flex;justify-content:space-between;align-items:baseline;gap:12px;border-bottom:1px solid #E6E2DA;padding:0 0 10px;margin:0 0 6px}.area-h h2{font-size:1.35rem}.area-h span{font-size:.85rem;color:#5C7285}
fieldset.q{border:0;border-bottom:1px solid #EFEBE4;margin:0;padding:16px 0}
fieldset.q legend{padding:0;font-weight:500;color:#15283F;margin-bottom:10px;float:left;width:100%}
fieldset.q legend .n{color:#5C7285;font-weight:600;font-size:.82rem;margin-right:8px}
.opts{clear:both;display:grid;grid-template-columns:repeat(5,1fr);gap:6px}
.opt{position:relative}.opt input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer}
.opt span{display:flex;align-items:center;justify-content:center;text-align:center;min-height:44px;padding:6px 6px;border:1.5px solid #D5DCE3;border-radius:10px;font-size:.84rem;background:#fff;line-height:1.2}
.opt input:checked+span{background:#15283F;border-color:#15283F;color:#fff;font-weight:600}
fieldset.q.missing .opts .opt span{border-color:#EF6F6C}
.bar-wrap{position:sticky;bottom:0;background:#FAF8F4;border-top:1px solid #E6E2DA;padding:14px 0;margin-top:12px}
.bar-wrap .wrap{display:flex;align-items:center;gap:16px;justify-content:space-between;flex-wrap:wrap}
.prog{flex:1;min-width:160px}.prog-t{font-size:.85rem;color:#5C7285;margin-bottom:6px}
.track{height:8px;border-radius:4px;background:#E6E2DA;overflow:hidden}.fill{height:100%;background:#15283F;border-radius:4px;width:0}
.top2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:20px;align-items:stretch}.top2 .panel{margin-bottom:20px}
.ringbox{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:10px}
.ring{width:190px;height:190px}.ring .v{font-family:Montserrat,Inter,sans-serif;font-weight:700;font-size:34px;fill:#15283F}.ring .l{font-size:12px;fill:#5C7285}
.ph{font-size:1.25rem;margin-bottom:4px}
.fig{position:relative;min-height:330px}.fig>svg{position:absolute;inset:0;width:100%;height:100%}#wheel{min-height:390px}
.up{color:#2F7D5B}.down{color:#B4423F}
.legend{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.legend button{font:inherit;font-size:.85rem;display:inline-flex;align-items:center;gap:8px;padding:6px 12px;border:1px solid #E6E2DA;border-radius:20px;background:#fff;color:#2E3A45;cursor:pointer;min-height:36px}.legend button.offl{opacity:.45}.legend i{width:14px;height:4px;border-radius:2px;display:inline-block}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:.95rem}th,td{padding:10px 8px;border-bottom:1px solid #E6E2DA;text-align:right;white-space:nowrap}th:first-child,td:first-child{text-align:left}th{font-size:.8rem;color:#5C7285;font-weight:600}
.scores{display:grid;gap:16px}
.row{display:grid;grid-template-columns:150px 1fr 70px;gap:14px;align-items:center}
.row .nm{font-weight:600;color:#15283F}.row .pc{text-align:right;font-weight:700;color:#15283F;font-variant-numeric:tabular-nums}
.row .track{height:12px;border-radius:6px}.row .fill{background:linear-gradient(90deg,#F7C948,#EF6F6C)}
.row .pts{grid-column:2/4;font-size:.8rem;color:#5C7285;margin-top:-10px}
.hist{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}.hist a{font-size:.85rem;padding:6px 12px;border:1px solid #D5DCE3;border-radius:20px;text-decoration:none;background:#fff}.hist a.on{background:#15283F;color:#fff;border-color:#15283F}
footer{border-top:1px solid #E6E2DA;padding:22px 0 40px;font-size:.85rem;color:#5C7285;margin-top:24px}
@media (max-width:720px){.top2{grid-template-columns:minmax(0,1fr)}#wheel{min-height:320px}th,td{padding:9px 5px;font-size:.88rem}}
@media (max-width:640px){.opts{grid-template-columns:1fr}.opt span{justify-content:flex-start;padding:8px 14px}.row{grid-template-columns:1fr 60px}.row .track{grid-column:1/3;grid-row:2}.row .pts{grid-column:1/3;margin-top:-8px}}
@media print{.top,.bar-wrap,.no-print{display:none}body{background:#fff}}
`;

function shell(title, body, signedIn) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="robots" content="noindex,nofollow"><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Montserrat:wght@700&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>
<header class="top"><div class="wrap"><a class="mark" href="/">waios</a>${signedIn ? '<a class="out" href="/assessment/signout">Sign out</a>' : ''}</div></header>
${body}
<footer><div class="wrap">WAIOS, P.B.C. Your answers are private and visible only with your access code.</div></footer></body></html>`;
}

function gatePage(error) {
  return shell('Wellbeing assessment', `<main class="gate"><form class="card" method="post" action="/assessment/unlock">
    <span class="eyebrow"><span class="dot"></span>Wellbeing assessment</span>
    <h1>Welcome</h1>
    <p>Enter your personal access code to take your assessment or see your results.</p>
    ${error ? '<p class="err" role="alert">That code did not work. Check it and try again.</p>' : ''}
    <label for="code">Access code</label>
    <input id="code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" required ${error ? 'aria-invalid="true"' : ''} autofocus>
    <button class="btn" type="submit">Continue</button>
    <p class="fine">Need your code? Ask the person who invited you.</p>
  </form></main>`, false);
}

function welcomePage(rec) {
  const total = AREAS.reduce((s, a) => s + a.questions.length, 0);
  const name = firstName(rec);
  return shell('Wellbeing assessment', `
  <section class="hero"><div class="wrap">
    <span class="eyebrow"><span class="dot"></span>Wellbeing assessment</span>
    <h1>${name ? `Welcome, ${esc(name)}` : 'Welcome'}</h1>
    <p class="lede">This assessment looks at six areas of your wellbeing: ${AREAS.map(a => esc(a.name)).join(', ')}. It has ${total} statements and takes about 15 minutes.</p>
    <div class="horizon" aria-hidden="true"></div>
  </div></section>
  <main class="wrap">
    <div class="panel">
      <p>For each statement, choose how much you agree, from Strongly agree to Strongly disagree. Answer for how things are today, not how you would like them to be. There are no right or wrong answers.</p>
      <p>When you finish, you will see a score for each area and an overall score. Your results are saved, so you can come back with your code to see them anytime.</p>
      <p style="margin-top:16px"><a class="btn" href="/assessment/take">Start the assessment</a></p>
    </div>
  </main>`, true);
}

function takePage(rec, error) {
  const total = AREAS.reduce((s, a) => s + a.questions.length, 0);
  const areas = AREAS.map(a => `<section class="area" aria-labelledby="h-${a.id}">
    <div class="area-h"><h2 id="h-${a.id}">${esc(a.name)}</h2><span>${a.questions.length} statements</span></div>
    ${a.questions.map(([n, t]) => `<fieldset class="q" id="f${n}"><legend><span class="n">Q${n}</span>${esc(t)}</legend>
      <div class="opts">${SCALE.map(s => `<label class="opt"><input type="radio" name="q${n}" value="${s.value}" required><span>${esc(s.label)}</span></label>`).join('')}</div>
    </fieldset>`).join('')}
  </section>`).join('');
  return shell('Wellbeing assessment', `
  <section class="hero"><div class="wrap">
    <span class="eyebrow"><span class="dot"></span>Wellbeing assessment</span>
    <h1>How much do you agree?</h1>
    <p class="lede">Answer for how things are today. Your answers are saved on this device as you go, so you can finish later.</p>
  </div></section>
  <form id="assess" method="post" action="/assessment/submit" novalidate>
    <main class="wrap">${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}${areas}</main>
    <div class="bar-wrap"><div class="wrap">
      <div class="prog"><div class="prog-t" id="pt" aria-live="polite">0 of ${total} answered</div><div class="track"><div class="fill" id="pf"></div></div></div>
      <button class="btn" type="submit">See my results</button>
    </div><div class="wrap"><p class="err" id="miss" role="alert" style="display:none;margin:10px 0 0"></p></div></div>
  </form>
  <script>
  (function(){
    var f=document.getElementById('assess'),total=${total},key='wa_assess_draft';
    var d={};try{d=JSON.parse(localStorage.getItem(key)||'{}')}catch(e){}
    Object.keys(d).forEach(function(k){var el=f.querySelector('input[name="'+k+'"][value="'+d[k]+'"]');if(el)el.checked=true});
    function upd(){var n=f.querySelectorAll('input[type=radio]:checked').length;document.getElementById('pt').textContent=n+' of '+total+' answered';document.getElementById('pf').style.width=(n/total*100)+'%'}
    f.addEventListener('change',function(e){if(e.target.name){d[e.target.name]=e.target.value;try{localStorage.setItem(key,JSON.stringify(d))}catch(x){}var fs=e.target.closest('fieldset');if(fs)fs.classList.remove('missing');}upd()});
    f.addEventListener('submit',function(e){var miss=[].slice.call(f.querySelectorAll('fieldset.q')).filter(function(fs){return !fs.querySelector('input:checked')});
      if(miss.length){e.preventDefault();miss.forEach(function(fs){fs.classList.add('missing')});var m=document.getElementById('miss');m.style.display='block';m.textContent=miss.length+(miss.length===1?' statement still needs':' statements still need')+' an answer. The first one is highlighted.';miss[0].scrollIntoView({behavior:'smooth',block:'center'});var i=miss[0].querySelector('input');if(i)i.focus({preventScroll:true});return}
      try{localStorage.removeItem(key)}catch(x){}});
    upd();
  })();
  </script>`, true);
}

const COLORS = { life: '#3C7DD9', work: '#EF6F6C', relationships: '#E0A800', money: '#3E8E7E', body: '#8E6CB0', community: '#5C7285' };

function resultsPage(rec, idx) {
  const all = rec.attempts;
  const at = all[idx], r = at.result, prev = idx > 0 ? all[idx - 1].result : null;
  const name = firstName(rec);
  const hi = r.areas.reduce((a, b) => b.percent > a.percent ? b : a), lo = r.areas.reduce((a, b) => b.percent < a.percent ? b : a);
  const delta = (now, was) => { const d = Math.round((now - was) * 100) / 100; return d === 0 ? '<span class="fine">no change</span>' : `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${fmt(d)} pts</span>`; };
  const C = 2 * Math.PI * 78, off = C * (1 - r.overall / 100);
  const rows = r.areas.map((a, i) => `<div class="row"><span class="nm">${esc(a.name)}</span><div class="track" role="img" aria-label="${esc(a.name)} ${fmt(a.percent)} percent"><div class="fill" style="width:${a.percent}%"></div></div><span class="pc">${fmt(a.percent)}%</span><span class="pts">${a.points} of ${a.max} points${prev ? ' · ' + delta(a.percent, prev.areas[i].percent) : ''}</span></div>`).join('');
  const hist = all.length > 1 ? `<div class="no-print" style="margin:0 0 16px"><div class="fine" style="margin-bottom:6px">Your assessments</div><div class="hist">${all.map((x, i) => `<a href="/assessment/results?attempt=${i + 1}"${i === idx ? ' class="on" aria-current="page"' : ''}>${esc(shortDate(x.date))}</a>`).join('')}</div></div>` : '';
  const first = all[0].result, last = all[all.length - 1].result;
  const table = [{ name: 'Overall', f: x => x.overall }].concat(r.areas.map((a, i) => ({ name: a.name, f: x => x.areas[i].percent })))
    .map(row => { const a = row.f(first), b = row.f(last); return `<tr><td>${esc(row.name)}</td><td>${fmt(a)}%</td><td>${fmt(b)}%</td><td>${delta(b, a)}</td></tr>`; }).join('');
  const progress = all.length > 1 ? `<div class="panel"><h2 class="ph">Your progress over time</h2><p class="fine">Scores from each assessment. Tap an area to show or hide it.</p>
    <div class="fig" id="trend"><svg aria-label="Line chart of your scores over time"></svg></div>
    <div class="legend no-print" id="leg"><button type="button" data-k="overall" aria-pressed="true"><i style="background:#15283F;height:5px"></i>Overall</button>${r.areas.map(a => `<button type="button" data-k="${a.id}" aria-pressed="true"><i style="background:${COLORS[a.id]}"></i>${esc(a.name)}</button>`).join('')}</div>
    <div class="scroll" style="margin-top:18px"><table><thead><tr><th>Area</th><th>${esc(shortDate(all[0].date))}</th><th>${esc(shortDate(all[all.length - 1].date))}</th><th>Change</th></tr></thead><tbody>${table}</tbody></table></div></div>` : '';
  const data = {
    colors: COLORS,
    current: r.areas.map(a => ({ id: a.id, name: a.name, percent: a.percent })),
    previous: prev ? prev.areas.map(a => a.percent) : null,
    series: all.map(x => ({ date: shortDate(x.date), overall: x.result.overall, areas: x.result.areas.map(a => a.percent) }))
  };
  return shell('Your wellbeing results', `
  <section class="hero"><div class="wrap">
    <span class="eyebrow"><span class="dot"></span>Wellbeing assessment results</span>
    <h1>${name ? `${esc(name)}, here are your results` : 'Your results'}</h1>
    <p class="lede">Completed ${esc(niceDate(at.date))}. Each score shows the share of possible points you earned in that area.</p>
    <div class="horizon" aria-hidden="true"></div>
  </div></section>
  <main class="wrap">
    ${hist}
    <div class="top2">
      <div class="panel ringbox">
        <svg class="ring" viewBox="0 0 190 190" role="img" aria-label="Overall score ${fmt(r.overall)} percent">
          <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F7C948"/><stop offset="1" stop-color="#EF6F6C"/></linearGradient></defs>
          <circle cx="95" cy="95" r="78" fill="none" stroke="#ECE8E1" stroke-width="14"/>
          <circle cx="95" cy="95" r="78" fill="none" stroke="url(#g)" stroke-width="14" stroke-linecap="round" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}" transform="rotate(-90 95 95)"/>
          <text x="95" y="100" text-anchor="middle" class="v">${fmt(r.overall)}%</text><text x="95" y="122" text-anchor="middle" class="l">Overall</text>
        </svg>
        <h2 class="ph">Overall wellbeing score</h2>
        <p style="margin:0">${r.points} of ${r.max} possible points${prev ? `, ${delta(r.overall, prev.overall)} since ${esc(shortDate(all[idx - 1].date))}` : ''}.</p>
        <p class="fine" style="margin:0">Strongest: ${esc(hi.name)}. Most room to grow: ${esc(lo.name)}.</p>
      </div>
      <div class="panel"><h2 class="ph">Your wellbeing wheel</h2><p class="fine">Each slice fills toward the edge as the score rises.${prev ? ' The dashed line shows the previous assessment.' : ''}</p><div class="fig" id="wheel"><svg role="img" aria-label="Wheel of your six area scores"></svg></div></div>
    </div>
    <div class="panel"><h2 class="ph" style="margin-bottom:18px">Your six areas</h2><div class="scores">${rows}</div></div>
    ${progress}
    <p class="no-print" style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn sec" type="button" onclick="window.print()">Print or save as PDF</button><a class="btn sec" href="/assessment/take">Take it again</a></p>
  </main>
  <script type="application/json" id="wa-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
  <script>${CHART_JS}</script>`, true);
}

function shortDate(iso) { return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'America/New_York' }); }

// Draws the wheel and the progress chart at their real size, in the browser.
const CHART_JS = `{
const D=JSON.parse(document.getElementById('wa-data').textContent);
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function obs(el,fn){if(!el)return;if(window.ResizeObserver){new ResizeObserver(fn).observe(el)}fn()}
function wedge(cx,cy,r0,r1,a0,a1){const p=(r,a)=>[cx+r*Math.cos(a),cy+r*Math.sin(a)];const[x1,y1]=p(r1,a0),[x2,y2]=p(r1,a1),[x3,y3]=p(r0,a1),[x4,y4]=p(r0,a0);return 'M'+x1+' '+y1+'A'+r1+' '+r1+' 0 0 1 '+x2+' '+y2+'L'+x3+' '+y3+'A'+r0+' '+r0+' 0 0 0 '+x4+' '+y4+'Z'}
const wb=document.getElementById('wheel');
obs(wb,()=>{const s=wb.querySelector('svg'),W=wb.clientWidth,H=wb.clientHeight,cx=W/2,cy=H/2,narrow=W<380,R=Math.min(W*(narrow?.3:.33),H*.4),r0=R*.2,gap=.025;let h='';
D.current.forEach((a,i)=>{const a0=-Math.PI/2+i*Math.PI/3+gap,a1=a0+Math.PI/3-2*gap,mid=(a0+a1)/2,rr=r0+(R-r0)*a.percent/100;
h+='<path d="'+wedge(cx,cy,r0,R,a0,a1)+'" fill="#ECE8E1"/><path d="'+wedge(cx,cy,r0,rr,a0,a1)+'" fill="'+D.colors[a.id]+'" opacity=".9"><title>'+esc(a.name)+' '+a.percent+'%</title></path>';
if(D.previous){const pr=r0+(R-r0)*D.previous[i]/100;h+='<path d="M'+(cx+pr*Math.cos(a0))+' '+(cy+pr*Math.sin(a0))+'A'+pr+' '+pr+' 0 0 1 '+(cx+pr*Math.cos(a1))+' '+(cy+pr*Math.sin(a1))+'" fill="none" stroke="#15283F" stroke-width="2" stroke-dasharray="4 3"/>'}
const lx=cx+(R+16)*Math.cos(mid),ly=cy+(R+16)*Math.sin(mid),anc=Math.abs(Math.cos(mid))<.2?'middle':Math.cos(mid)>0?'start':'end',nm=narrow&&a.id==='life'?'Life Eval.':a.name;
h+='<text x="'+lx+'" y="'+(ly-2)+'" text-anchor="'+anc+'" font-size="13" font-weight="600" fill="#15283F">'+esc(nm)+'</text><text x="'+lx+'" y="'+(ly+14)+'" text-anchor="'+anc+'" font-size="13" fill="#5C7285">'+a.percent+'%</text>'});
h+='<circle cx="'+cx+'" cy="'+cy+'" r="'+(r0-3)+'" fill="#fff"/><circle cx="'+cx+'" cy="'+cy+'" r="6" fill="url(#g)"/>';s.innerHTML=h});
const tb=document.getElementById('trend');
if(tb){const hidden=new Set();
const series=[{k:'overall',name:'Overall',col:'#15283F',w:3.5,v:D.series.map(x=>x.overall)}].concat(D.current.map((a,i)=>({k:a.id,name:a.name,col:D.colors[a.id],w:2,v:D.series.map(x=>x.areas[i])})));
const draw=()=>{const s=tb.querySelector('svg'),W=tb.clientWidth,H=tb.clientHeight,n=D.series.length,narrow=W<520,L=narrow?42:46,Rp=narrow?16:28,T=16,B=36,iw=W-L-Rp,ih=H-T-B;
const vis=series.filter(x=>!hidden.has(x.k)),vals=vis.flatMap(x=>x.v);let lo=0,hi=100;if(vals.length){lo=Math.max(0,Math.floor((Math.min(...vals)-5)/10)*10);hi=Math.min(100,Math.ceil((Math.max(...vals)+5)/10)*10)}
const X=i=>L+(n===1?iw/2:iw*i/(n-1)),Y=v=>T+ih*(1-(v-lo)/((hi-lo)||1));let h='';
for(let t=lo;t<=hi;t+=10)h+='<line x1="'+L+'" x2="'+(W-Rp)+'" y1="'+Y(t)+'" y2="'+Y(t)+'" stroke="#E6E2DA"/><text x="'+(L-8)+'" y="'+(Y(t)+4)+'" text-anchor="end" font-size="12" fill="#5C7285">'+t+'%</text>';
D.series.forEach((a,i)=>{h+='<text x="'+X(i)+'" y="'+(H-12)+'" text-anchor="'+(i===0?'start':i===n-1?'end':'middle')+'" font-size="12" fill="#5C7285">'+esc(narrow?a.date.replace(/ \\d+,/,''):a.date)+'</text>'});
vis.forEach(sr=>{h+='<polyline points="'+sr.v.map((v,i)=>X(i)+','+Y(v)).join(' ')+'" fill="none" stroke="'+sr.col+'" stroke-width="'+sr.w+'" stroke-linejoin="round" stroke-linecap="round"/>';
sr.v.forEach((v,i)=>{h+='<circle cx="'+X(i)+'" cy="'+Y(v)+'" r="'+(sr.k==='overall'?5:3.5)+'" fill="'+sr.col+'"><title>'+esc(sr.name)+' '+esc(D.series[i].date)+': '+v+'%</title></circle>'})});
s.innerHTML=h};
obs(tb,draw);
document.querySelectorAll('#leg button').forEach(b=>b.onclick=()=>{const k=b.dataset.k;hidden.has(k)?hidden.delete(k):hidden.add(k);b.classList.toggle('offl',hidden.has(k));b.setAttribute('aria-pressed',String(!hidden.has(k)));draw()})}
}`;
