// Private wellbeing assessment at /individual-assessment
//
// Each client gets a one-time invitation code. On first sign-in they create a
// login (email and password); after that the code no longer works and they
// sign in with email and password. Forgotten passwords get an emailed link.
// Nothing about a client lives in this (public) repository:
//   - CLIENTS (KV): one entry per client under "assess:<hash of code>"
//     { name, email?, pw?, active, created, attempts: [{ date, answers, result, sharedWithCoach }] }
//   - CLIENTS (KV): "login:<email>" points to that entry; "reset:<token>" lasts one hour
//   - MAILER (send_email): password reset and "your results are ready" emails
//   - CLIENT_COOKIE_SECRET: signs the "signed in" cookie (same secret as client pages)
// Add a client with: node tools/assessment/add-participant.mjs "Name" "ACCESS-CODE"

import { AREAS, SCALE, DISPLAY_NO, score } from './assessment-questions.js';
import { buildInsights, band } from './assessment-insights.js';

const COOKIE = 'wa_assess';
const MAIL_FROM = 'assessment@waios.com';
const MAIL_REPLY_TO = 'dposa@globalwellbeinggroup.com';
const COOKIE_DAYS = 30;
const enc = new TextEncoder();

export async function handleAssessment(request, env, notify) {
  const url = new URL(request.url);
  const sub = url.pathname.replace(/^\/individual-assessment\/?/, '').replace(/\/$/, '');
  if (!env.CLIENTS || !env.CLIENT_COOKIE_SECRET) return notFound();
  const post = request.method === 'POST';
  const slow = () => new Promise(r => setTimeout(r, 400)); // slows down guessing

  // First visit: the invitation code works once, until the client creates a password.
  if (sub === 'unlock' && post) {
    const form = await request.formData().catch(() => null);
    const code = normalizeCode(String((form && form.get('code')) || ''));
    await slow();
    if (code.length >= 10) {
      const id = await sha256Hex(code);
      const rec = await env.CLIENTS.get('assess:' + id, 'json');
      if (rec && rec.active !== false) {
        if (rec.pw) return html(gatePage({ codeUsed: true }), 401);
        return redirect('/individual-assessment/setup', await makeCookie(env, id));
      }
    }
    return html(gatePage({ codeError: true }), 401);
  }

  if (sub === 'login' && post) {
    const form = await request.formData().catch(() => null);
    const email = normEmail(form && form.get('email'));
    const password = String((form && form.get('password')) || '');
    await slow();
    const id = email ? await env.CLIENTS.get('login:' + email) : null;
    const rec = id ? await env.CLIENTS.get('assess:' + id, 'json') : null;
    if (rec && rec.active !== false && rec.pw && await checkPassword(password, rec.pw)) {
      return redirect('/individual-assessment', await makeCookie(env, id));
    }
    return html(gatePage({ loginError: true, email }), 401);
  }

  if (sub === 'forgot') {
    if (!post) return html(forgotPage(false), 200);
    const form = await request.formData().catch(() => null);
    const email = normEmail(form && form.get('email'));
    await slow();
    const id = email ? await env.CLIENTS.get('login:' + email) : null;
    if (id && env.MAILER) {
      const token = randomToken();
      await env.CLIENTS.put('reset:' + token, id, { expirationTtl: 3600 });
      const link = `${url.origin}/individual-assessment/reset?t=${token}`;
      await sendMail(env, email, 'Reset your wellbeing assessment password',
        `Hi,\n\nSomeone asked to reset the password for your wellbeing assessment. To choose a new password, open this link within the next hour:\n\n${link}\n\nIf you did not ask for this, you can ignore this email and your password will stay the same.`,
        mailHtml('Reset your password', 'Someone asked to reset the password for your wellbeing assessment. To choose a new password, use the button below within the next hour.', link, 'Choose a new password', 'If you did not ask for this, you can ignore this email and your password will stay the same.')).catch(() => {});
    }
    return html(forgotPage(true), 200);
  }

  if (sub === 'reset') {
    const form = post ? await request.formData().catch(() => null) : null;
    const token = String((post ? form && form.get('t') : url.searchParams.get('t')) || '').replace(/[^a-f0-9]/g, '');
    const id = token ? await env.CLIENTS.get('reset:' + token) : null;
    const rec = id ? await env.CLIENTS.get('assess:' + id, 'json') : null;
    if (!rec) return html(resetPage('', 'That link has expired or was already used. Ask for a new one below.', true), 400);
    if (!post) return html(resetPage(token, ''), 200);
    const err = passwordProblem(form.get('password'), form.get('confirm'));
    if (err) return html(resetPage(token, err), 400);
    rec.pw = await hashPassword(String(form.get('password')));
    await env.CLIENTS.put('assess:' + id, JSON.stringify(rec));
    await env.CLIENTS.delete('reset:' + token);
    return redirect('/individual-assessment', await makeCookie(env, id));
  }

  if (sub === 'signout') return redirect('/individual-assessment', `${COOKIE}=; Path=/individual-assessment; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);

  const id = await signedInAs(request, env);
  const rec = id ? await env.CLIENTS.get('assess:' + id, 'json') : null;
  if (!rec || rec.active === false) {
    if (sub) return redirect('/individual-assessment');
    return html(gatePage({}), 200);
  }
  rec.attempts = rec.attempts || [];

  // Signed in with the invitation code: create the login before anything else.
  if (!rec.pw) {
    if (sub === 'setup' && post) {
      const form = await request.formData().catch(() => null);
      const email = normEmail(form && form.get('email'));
      let err = !email ? 'Enter a valid email address.' : passwordProblem(form.get('password'), form.get('confirm'));
      if (!err) {
        const taken = await env.CLIENTS.get('login:' + email);
        if (taken && taken !== id) err = 'That email is already used for another account. Use a different email, or ask your coach for help.';
      }
      if (err) return html(setupPage(rec, err, email), 400);
      rec.email = email; rec.pw = await hashPassword(String(form.get('password'))); rec.setupAt = new Date().toISOString();
      await env.CLIENTS.put('login:' + email, id);
      await env.CLIENTS.put('assess:' + id, JSON.stringify(rec));
      return redirect('/individual-assessment');
    }
    return sub === 'setup' ? html(setupPage(rec, '', rec.email || ''), 200) : redirect('/individual-assessment/setup');
  }
  if (sub === 'setup') return redirect('/individual-assessment');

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
    const share = form.get('share') === 'yes';
    rec.attempts.push({ date, answers, result, sharedWithCoach: share, sharedAt: share ? date : null });
    await env.CLIENTS.put('assess:' + id, JSON.stringify(rec));
    if (notify) {
      const who = rec.name || 'A client';
      const body = share ? scoreEmail(who, result, date, rec.attempts.length, 'gave you permission to review their results.')
        : `${who} completed the wellbeing assessment and has not shared their results yet.\n\nCompleted: ${date}\nAttempt: ${rec.attempts.length}\n\nThey can share later from their results page.`;
      await notify(`Wellbeing assessment: ${rec.name || 'client'}${share ? '' : ' (not shared)'}`, body).catch(() => {});
    }
    if (rec.email && env.MAILER) {
      const link = `${url.origin}/individual-assessment/results`;
      const first = firstName(rec);
      await sendMail(env, rec.email, 'Your wellbeing assessment results are ready',
        `Hi${first ? ' ' + first : ''},\n\nThank you for completing your wellbeing assessment. Your results and insights are ready:\n\n${link}\n\nSign in with your email and password to see them. You can come back anytime to see how your results change over time.`,
        mailHtml(`Your results are ready${first ? ', ' + first : ''}`, 'Thank you for completing your wellbeing assessment. Your results and insights are ready whenever you are.', link, 'See my results', 'Sign in with your email and password to see them. You can come back anytime to see how your results change over time.')).catch(() => {});
    }
    return redirect('/individual-assessment/results');
  }

  if (sub === 'share' && request.method === 'POST') {
    const form = await request.formData().catch(() => null);
    const which = Number(form && form.get('attempt'));
    const idx = Number.isInteger(which) && which >= 1 && which <= rec.attempts.length ? which - 1 : rec.attempts.length - 1;
    const at = rec.attempts[idx];
    if (at && at.sharedWithCoach === false) {
      at.sharedWithCoach = true; at.sharedAt = new Date().toISOString();
      await env.CLIENTS.put('assess:' + id, JSON.stringify(rec));
      if (notify) await notify(`Wellbeing assessment: ${rec.name || 'client'} shared results`, scoreEmail(rec.name || 'A client', at.result, at.date, idx + 1, 'has now given you permission to review these results.')).catch(() => {});
    }
    return redirect('/individual-assessment/results' + (idx === rec.attempts.length - 1 ? '' : '?attempt=' + (idx + 1)));
  }

  if (sub === 'take') return html(takePage(rec, ''), 200);
  if (sub === 'insights') {
    if (!rec.attempts.length) return redirect('/individual-assessment');
    const which = Number(url.searchParams.get('attempt'));
    const idx = Number.isInteger(which) && which >= 1 && which <= rec.attempts.length ? which - 1 : rec.attempts.length - 1;
    return html(insightsPage(rec, idx), 200);
  }
  if (sub === 'results' || sub === '') {
    if (!rec.attempts.length) return sub ? redirect('/individual-assessment') : html(welcomePage(rec), 200);
    const which = Number(url.searchParams.get('attempt'));
    const idx = Number.isInteger(which) && which >= 1 && which <= rec.attempts.length ? which - 1 : rec.attempts.length - 1;
    return html(resultsPage(rec, idx), 200);
  }
  return notFound();
}

function scoreEmail(who, result, date, n, line) {
  return [`${who} completed the wellbeing assessment and ${line}`, '',
    `Overall: ${fmt(result.overall)}%`,
    ...result.areas.map(a => `${a.name}: ${fmt(a.percent)}% (${a.points} of ${a.max})`), '',
    `Completed: ${date}`, `Attempt: ${n}`].join('\n');
}
function coachName(rec) { return rec.coach || 'Danielle Posa'; }

// ---------- accounts and email ----------
function normEmail(v) { const e = String(v || '').trim().toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200 ? e : ''; }
function passwordProblem(p, c) {
  p = String(p || ''); c = String(c || '');
  if (p.length < 8) return 'Use at least 8 characters for your password.';
  if (p.length > 200) return 'That password is too long.';
  if (p !== c) return 'The two passwords did not match. Try again.';
  return '';
}
const b64 = u => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
async function pbkdf2(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iter = 100000;
  return { alg: 'pbkdf2-sha256', iter, salt: b64(salt), hash: b64(await pbkdf2(password, salt, iter)) };
}
async function checkPassword(password, pw) {
  if (!pw || !pw.salt || !pw.hash) return false;
  return timingSafeEqual(b64(await pbkdf2(String(password), unb64(pw.salt), pw.iter || 100000)), pw.hash);
}
function randomToken() { return [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function sendMail(env, to, subject, text, htmlBody) {
  if (!env.MAILER) return;
  await env.MAILER.send({ to, from: { email: MAIL_FROM, name: 'Wellbeing Assessment' }, replyTo: MAIL_REPLY_TO, subject, text, html: htmlBody });
}
function mailHtml(title, intro, link, button, outro) {
  return `<!doctype html><html><body style="margin:0;background:#FAF8F4;font-family:Helvetica,Arial,sans-serif;color:#2E3A45">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border:1px solid #E6E2DA;border-radius:14px">
<tr><td style="padding:30px 32px">
<div style="height:5px;width:90px;border-radius:3px;background:#F7C948;background:linear-gradient(90deg,#F7C948,#EF6F6C);margin-bottom:22px"></div>
<h1 style="font-size:22px;line-height:1.25;color:#15283F;margin:0 0 14px">${esc(title)}</h1>
<p style="font-size:16px;line-height:1.6;margin:0 0 22px">${esc(intro)}</p>
<a href="${esc(link)}" style="display:inline-block;background:#EF6F6C;color:#15283F;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:10px">${esc(button)}</a>
<p style="font-size:14px;line-height:1.6;color:#5C7285;margin:22px 0 0">${esc(outro)}</p>
</td></tr></table></td></tr></table></body></html>`;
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
  return `${COOKIE}=${val}; Path=/individual-assessment; Max-Age=${COOKIE_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`;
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
.card input{width:100%;font:inherit;font-size:16px;padding:12px 14px;border:1.5px solid #A3B3C2;border-radius:10px;background:#fff;color:#2E3A45}.card input.code{font-size:1.1rem;letter-spacing:.08em;text-align:center;text-transform:uppercase}
.stack{display:grid;gap:18px;max-width:440px;width:100%}.card.slim{padding:24px 28px;gap:10px}.card.slim h2{font-size:1.2rem}.card a.fine{color:#5C7285}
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
.steps-bar{position:sticky;top:65px;z-index:4;background:#FAF8F4;border-bottom:1px solid #E6E2DA;padding:12px 0;margin-bottom:22px}
.steps-bar .wrap{display:flex;align-items:center;gap:20px;justify-content:space-between}
.dots{display:flex;gap:8px;list-style:none;margin:0;padding:0}.dots li{width:12px;height:12px;border-radius:50%;background:#E6E2DA}.dots li.done{background:#15283F}.dots li.on{box-shadow:0 0 0 3px #F7C948}
.nav{display:flex;justify-content:space-between;gap:12px;margin:24px 0 8px}
.sharebox{display:flex;gap:14px;align-items:center;justify-content:space-between;flex-wrap:wrap;background:#fff;border:1px solid #E6E2DA;border-radius:12px;padding:14px 18px;margin:0 0 18px}
.consent{display:flex;gap:12px;align-items:flex-start;background:#fff;border:1.5px solid #D5DCE3;border-radius:12px;padding:16px 18px;margin:18px 0 10px;cursor:pointer;font-weight:500;color:#15283F}.consent input{width:22px;height:22px;margin:1px 0 0;flex:none;accent-color:#15283F}.step .miss{margin-top:10px}.area-h h2:focus{outline:none}
.prog{flex:1;min-width:160px}.prog-t{font-size:.85rem;color:#5C7285;margin-bottom:6px}
.track{height:8px;border-radius:4px;background:#E6E2DA;overflow:hidden}.fill{height:100%;background:#15283F;border-radius:4px;width:0}
.top2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:20px;align-items:stretch}.top2 .panel{margin-bottom:20px}
.ringbox{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:10px}
.ring{width:190px;height:190px}.ring .v{font-family:Montserrat,Inter,sans-serif;font-weight:700;font-size:34px;fill:#15283F}.ring .l{font-size:12px;fill:#5C7285}
.ph{font-size:1.25rem;margin-bottom:4px}
.fig{position:relative;min-height:330px}.fig>svg{position:absolute;inset:0;width:100%;height:100%}#wheel{min-height:390px}
.up{color:#2F7D5B}.down{color:#B4423F}
.tabs{display:flex;gap:4px;border-bottom:1px solid #E6E2DA;margin:0 0 20px}.tabs a{padding:12px 18px;text-decoration:none;color:#5C7285;font-weight:600;border-bottom:3px solid transparent;margin-bottom:-1px}.tabs a.on{color:#15283F;border-color:#EF6F6C}
.summary p{font-size:1.04rem;line-height:1.65;max-width:70ch}
.jump{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 20px}.jump a{font-size:.88rem;padding:8px 14px;border:1px solid #E6E2DA;border-radius:20px;background:#fff;text-decoration:none;color:#15283F;font-weight:600}.jump a span{color:#5C7285;font-weight:500;margin-left:4px}
.ia-h{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap}.ia-s{text-align:right;display:grid}.ia-s strong{font-family:Montserrat,Inter,sans-serif;font-size:1.6rem;color:#15283F}
.pill{display:inline-block;font-size:.78rem;font-weight:600;padding:4px 10px;border-radius:20px;margin-top:6px}.pill.sm{display:block;width:max-content;margin-top:4px;font-size:.7rem;padding:2px 8px}.pill.thriving{background:#15283F;color:#fff}.pill.sustaining{background:#F7C948;color:#15283F}.pill.struggling{background:#EF6F6C;color:#15283F}
.about{color:#5C7285;margin:12px 0 16px;max-width:70ch}
.cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
.col{border-radius:12px;padding:16px 18px}.col.good{background:#F1F8F4}.col.work{background:#FDF1F0}.col h4,.moved h4{margin:0 0 8px;color:#15283F;font-size:1rem}
.ql{list-style:none;margin:0;padding:0;display:grid;gap:10px}.ql li{display:grid;grid-template-columns:30px minmax(0,1fr);gap:2px 8px}
.qn{font-size:.78rem;font-weight:700;color:#5C7285;padding-top:3px}.qt{color:#15283F}.qa{grid-column:2;font-size:.82rem;color:#5C7285}
details{margin-top:10px}summary{cursor:pointer;font-size:.88rem;font-weight:600;color:#15283F;min-height:32px}details .ql{margin-top:10px}
.moved{margin-top:16px;border-top:1px solid #E6E2DA;padding-top:14px}
@media (max-width:640px){.cols{grid-template-columns:minmax(0,1fr)}.ia-s{text-align:left}}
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
@media print{.top,.steps-bar,.no-print,.tabs{display:none}body{background:#fff}}
`;

function shell(title, body, signedIn) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="robots" content="noindex,nofollow"><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Montserrat:wght@700&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>
<header class="top"><div class="wrap"><a class="mark" href="/">waios</a>${signedIn ? '<a class="out" href="/individual-assessment/signout">Sign out</a>' : ''}</div></header>
${body}
<footer><div class="wrap">WAIOS, P.B.C. Your answers are private to you and anyone you choose to share them with.</div></footer></body></html>`;
}

function gatePage(o) {
  return shell('Wellbeing assessment', `<main class="gate"><div class="stack">
  <form class="card" method="post" action="/individual-assessment/login">
    <span class="eyebrow"><span class="dot"></span>Wellbeing assessment</span>
    <h1>Welcome back</h1>
    <p>Sign in to take your assessment or see your results.</p>
    ${o.loginError ? '<p class="err" role="alert">That email and password did not match. Try again, or reset your password.</p>' : ''}
    ${o.codeUsed ? '<p class="err" role="alert">That invitation code has already been used. Sign in with your email and password.</p>' : ''}
    <label for="email">Email</label>
    <input id="email" name="email" type="email" autocomplete="email" value="${esc(o.email || '')}" required>
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required>
    <button class="btn" type="submit">Sign in</button>
    <a class="fine" href="/individual-assessment/forgot">Forgot your password?</a>
  </form>
  <form class="card slim" method="post" action="/individual-assessment/unlock">
    <h2>First time here?</h2>
    <p>Enter the invitation code you were sent. You will then create your own password.</p>
    ${o.codeError ? '<p class="err" role="alert">That code did not work. Check it and try again.</p>' : ''}
    <label for="code">Invitation code</label>
    <input id="code" name="code" class="code" autocomplete="off" autocapitalize="characters" spellcheck="false" required ${o.codeError ? 'aria-invalid="true" autofocus' : ''}>
    <button class="btn sec" type="submit">Continue</button>
  </form>
  </div></main>`, false);
}

function setupPage(rec, error, email) {
  const name = firstName(rec);
  return shell('Create your login', `<main class="gate"><form class="card" method="post" action="/individual-assessment/setup">
    <span class="eyebrow"><span class="dot"></span>Wellbeing assessment</span>
    <h1>${name ? `Welcome, ${esc(name)}` : 'Welcome'}</h1>
    <p>Create your login. From now on, you will sign in with your email and password, and your invitation code will no longer be needed.</p>
    ${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
    <label for="email">Email</label>
    <input id="email" name="email" type="email" autocomplete="email" value="${esc(email || '')}" required>
    <label for="password">Create a password</label>
    <input id="password" name="password" type="password" autocomplete="new-password" minlength="8" required>
    <label for="confirm">Type it again</label>
    <input id="confirm" name="confirm" type="password" autocomplete="new-password" minlength="8" required>
    <p class="fine" style="justify-self:start;text-align:left;margin:0">At least 8 characters.</p>
    <button class="btn" type="submit">Create my login</button>
  </form></main>`, true);
}

function forgotPage(sent) {
  return shell('Reset your password', `<main class="gate"><form class="card" method="post" action="/individual-assessment/forgot">
    <span class="eyebrow"><span class="dot"></span>Wellbeing assessment</span>
    <h1>Reset your password</h1>
    ${sent ? '<p role="status">If that email has an account, we just sent it a link to choose a new password. The link works for one hour. Check your spam folder if you do not see it.</p><a class="btn sec" href="/individual-assessment">Back to sign in</a>' : `
    <p>Enter the email you use to sign in, and we will send you a link to choose a new password.</p>
    <label for="email">Email</label>
    <input id="email" name="email" type="email" autocomplete="email" required autofocus>
    <button class="btn" type="submit">Send me a link</button>
    <a class="fine" href="/individual-assessment">Back to sign in</a>`}
  </form></main>`, false);
}

function resetPage(token, error, expired) {
  return shell('Choose a new password', `<main class="gate"><form class="card" method="post" action="/individual-assessment/reset">
    <span class="eyebrow"><span class="dot"></span>Wellbeing assessment</span>
    <h1>Choose a new password</h1>
    ${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
    ${expired ? '<a class="btn" href="/individual-assessment/forgot">Send a new link</a>' : `
    <input type="hidden" name="t" value="${esc(token)}">
    <label for="password">New password</label>
    <input id="password" name="password" type="password" autocomplete="new-password" minlength="8" required autofocus>
    <label for="confirm">Type it again</label>
    <input id="confirm" name="confirm" type="password" autocomplete="new-password" minlength="8" required>
    <p class="fine" style="justify-self:start;text-align:left;margin:0">At least 8 characters.</p>
    <button class="btn" type="submit">Save and sign in</button>`}
  </form></main>`, false);
}

function welcomePage(rec) {
  const name = firstName(rec);
  return shell('Wellbeing assessment', `
  <section class="hero"><div class="wrap">
    <span class="eyebrow"><span class="dot"></span>Wellbeing assessment</span>
    <h1>${name ? `Welcome, ${esc(name)}` : 'Welcome'}</h1>
    <p class="lede">This assessment looks at six areas of your wellbeing: ${AREAS.map(a => esc(a.name)).join(', ')}. Each area is its own short section, and the whole assessment takes about 15 minutes.</p>
    <div class="horizon" aria-hidden="true"></div>
  </div></section>
  <main class="wrap">
    <div class="panel">
      <p>For each statement, choose how much you agree, from Strongly agree to Strongly disagree. Answer for how things are today, not how you would like them to be. There are no right or wrong answers.</p>
      <p>When you finish, you will see a score for each area and an overall score. Your results are saved, so you can come back with your code to see them anytime.</p>
      <p style="margin-top:16px"><a class="btn" href="/individual-assessment/take">Start the assessment</a></p>
    </div>
  </main>`, true);
}

function takePage(rec, error) {
  const n = AREAS.length;
  const areas = AREAS.map((a, i) => `<section class="area step" data-step="${i}" aria-labelledby="h-${a.id}">
    <div class="area-h"><h2 id="h-${a.id}" tabindex="-1">${esc(a.name)}</h2><span>Section ${i + 1} of ${n}</span></div>
    ${a.questions.map(([q, t]) => `<fieldset class="q" id="f${q}"><legend><span class="n">${DISPLAY_NO.get(q)}</span>${esc(t)}</legend>
      <div class="opts">${[...SCALE].reverse().map(s => `<label class="opt"><input type="radio" name="q${q}" value="${s.value}" required><span>${esc(s.label)}</span></label>`).join('')}</div>
    </fieldset>`).join('')}
    <div class="nav">${i > 0 ? '<button class="btn sec" type="button" data-go="-1">Back</button>' : '<span></span>'}${i < n - 1 ? `<button class="btn" type="button" data-go="1">Next: ${esc(AREAS[i + 1].name)}</button>` : '<button class="btn" type="button" data-go="1">Review and submit</button>'}</div>
    <p class="err miss" role="alert" hidden></p>
  </section>`).join('') + `<section class="area step final" data-step="${n}" aria-labelledby="h-final">
    <div class="area-h"><h2 id="h-final" tabindex="-1">Submit your assessment</h2><span>Last step</span></div>
    <p style="margin-top:14px">You have answered every statement. Thank you for taking the time to reflect so honestly.</p>
    <label class="consent"><input type="checkbox" name="share" value="yes"><span>I give ${esc(coachName(rec))} permission to review my results and answers.</span></label>
    <p class="fine">If you leave this unchecked, your results are still saved and only you can see them. You can share them later from your results page.</p>
    <div class="nav"><button class="btn sec" type="button" data-go="-1">Back</button><button class="btn" type="submit">Submit my assessment</button></div>
    <p class="err miss" role="alert" hidden></p>
  </section>`;
  return shell('Wellbeing assessment', `
  <section class="hero"><div class="wrap">
    <span class="eyebrow"><span class="dot"></span>Wellbeing assessment</span>
    <h1>How much do you agree?</h1>
    <p class="lede">Answer for how things are today. Your answers are saved on this device as you go, so you can finish later.</p>
  </div></section>
  <form id="assess" method="post" action="/individual-assessment/submit" novalidate>
    <div class="steps-bar"><div class="wrap">
      <div class="prog"><div class="prog-t" id="pt" aria-live="polite">Getting started</div><div class="track"><div class="fill" id="pf"></div></div></div>
      <ol class="dots" aria-hidden="true">${AREAS.map((a, i) => `<li data-i="${i}" title="${esc(a.name)}"></li>`).join('')}</ol>
    </div></div>
    <main class="wrap">${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}${areas}</main>
  </form>
  <script>
  (function(){
    var f=document.getElementById('assess'),key='wa_assess_draft',steps=[].slice.call(f.querySelectorAll('.step')),all=f.querySelectorAll('fieldset.q').length,cur=0;
    var d={};try{d=JSON.parse(localStorage.getItem(key)||'{}')}catch(e){}
    Object.keys(d).forEach(function(k){if(k==='_step')return;var el=f.querySelector('input[name="'+k+'"][value="'+d[k]+'"]');if(el)el.checked=true});
    function upd(){var n=f.querySelectorAll('input[type=radio]:checked').length,p=Math.round(n/all*100);document.getElementById('pt').textContent=p===100?'All done':p===0?'Getting started':p+'% complete';document.getElementById('pf').style.width=p+'%';
      [].forEach.call(f.querySelectorAll('.dots li'),function(li,i){var done=!missing(steps[i]).length;li.className=(i===cur?'on ':'')+(done?'done':'')})}
    function missing(s){return [].slice.call(s.querySelectorAll('fieldset.q')).filter(function(fs){return !fs.querySelector('input:checked')})}
    function flag(s,miss){miss.forEach(function(fs){fs.classList.add('missing')});var m=s.querySelector('.miss');m.hidden=false;m.textContent=(miss.length===1?'One statement here still needs':'Some statements here still need')+' an answer. The first one is highlighted.';miss[0].scrollIntoView({behavior:'smooth',block:'center'});var i=miss[0].querySelector('input');if(i)i.focus({preventScroll:true})}
    function show(i){cur=i;steps.forEach(function(s,j){s.hidden=j!==i});d._step=i;try{localStorage.setItem(key,JSON.stringify(d))}catch(x){}upd();window.scrollTo(0,0);var h=steps[i].querySelector('h2');if(h)h.focus({preventScroll:true})}
    f.addEventListener('click',function(e){var b=e.target.closest('[data-go]');if(!b)return;var go=+b.dataset.go;if(go>0){var miss=missing(steps[cur]);if(miss.length){flag(steps[cur],miss);return}}show(cur+go)});
    f.addEventListener('change',function(e){if(e.target.name){d[e.target.name]=e.target.value;try{localStorage.setItem(key,JSON.stringify(d))}catch(x){}var fs=e.target.closest('fieldset');if(fs)fs.classList.remove('missing');var m=steps[cur].querySelector('.miss');if(m&&!missing(steps[cur]).length)m.hidden=true}upd()});
    f.addEventListener('submit',function(e){for(var i=0;i<steps.length;i++){var miss=missing(steps[i]);if(miss.length){e.preventDefault();if(i!==cur)show(i);flag(steps[i],miss);return}}try{localStorage.removeItem(key)}catch(x){}});
    var start=+d._step||0;if(start<0||start>=steps.length)start=0;show(start);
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
  const rows = r.areas.map((a, i) => `<div class="row"><span class="nm">${esc(a.name)}<span class="pill sm ${band(a.percent).key}">${band(a.percent).label}</span></span><div class="track" role="img" aria-label="${esc(a.name)} ${fmt(a.percent)} percent"><div class="fill" style="width:${a.percent}%"></div></div><span class="pc">${fmt(a.percent)}%</span><span class="pts">${a.points} of ${a.max} points${prev ? ' · ' + delta(a.percent, prev.areas[i].percent) : ''}</span></div>`).join('');
  const hist = all.length > 1 ? `<div class="no-print" style="margin:0 0 16px"><div class="fine" style="margin-bottom:6px">Your assessments</div><div class="hist">${all.map((x, i) => `<a href="/individual-assessment/results?attempt=${i + 1}"${i === idx ? ' class="on" aria-current="page"' : ''}>${esc(shortDate(x.date))}</a>`).join('')}</div></div>` : '';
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
    ${tabs('results', idx, all.length)}
    ${hist}
    ${at.sharedWithCoach === true ? `<p class="fine no-print" style="margin:-4px 0 16px">Shared with ${esc(coachName(rec))} on ${esc(niceDate(at.sharedAt || at.date))}.</p>` : at.sharedWithCoach === false ? `<form class="sharebox no-print" method="post" action="/individual-assessment/share"><input type="hidden" name="attempt" value="${idx + 1}"><span>These results are private to you. Would you like ${esc(coachName(rec))} to review them?</span><button class="btn sec" type="submit">Share with ${esc(coachName(rec).split(' ')[0])}</button></form>` : ''}
    <div class="top2">
      <div class="panel ringbox">
        <svg class="ring" viewBox="0 0 190 190" role="img" aria-label="Overall score ${fmt(r.overall)} percent">
          <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F7C948"/><stop offset="1" stop-color="#EF6F6C"/></linearGradient></defs>
          <circle cx="95" cy="95" r="78" fill="none" stroke="#ECE8E1" stroke-width="14"/>
          <circle cx="95" cy="95" r="78" fill="none" stroke="url(#g)" stroke-width="14" stroke-linecap="round" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}" transform="rotate(-90 95 95)"/>
          <text x="95" y="100" text-anchor="middle" class="v">${fmt(r.overall)}%</text><text x="95" y="122" text-anchor="middle" class="l">Overall</text>
        </svg>
        <span class="pill ${band(r.overall).key}">${band(r.overall).label}</span>
        <h2 class="ph">Overall wellbeing score</h2>
        <p style="margin:0">${r.points} of ${r.max} possible points${prev ? `, ${delta(r.overall, prev.overall)} since ${esc(shortDate(all[idx - 1].date))}` : ''}.</p>
        <p class="fine" style="margin:0">Strongest: ${esc(hi.name)}. Most room to grow: ${esc(lo.name)}.</p>
      </div>
      <div class="panel"><h2 class="ph">Your wellbeing wheel</h2><p class="fine">Each slice fills toward the edge as the score rises.${prev ? ' The dashed line shows the previous assessment.' : ''}</p><div class="fig" id="wheel"><svg role="img" aria-label="Wheel of your six area scores"></svg></div></div>
    </div>
    <div class="panel"><h2 class="ph" style="margin-bottom:18px">Your six areas</h2><div class="scores">${rows}</div></div>
    ${progress}
    <p class="no-print" style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn sec" type="button" onclick="window.print()">Print or save as PDF</button><a class="btn sec" href="/individual-assessment/take">Take it again</a></p>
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

function tabs(active, idx, total) {
  const q = idx === total - 1 ? '' : `?attempt=${idx + 1}`;
  return `<nav class="tabs no-print" aria-label="Your report"><a href="/individual-assessment/results${q}"${active === 'results' ? ' aria-current="page" class="on"' : ''}>Results</a><a href="/individual-assessment/insights${q}"${active === 'insights' ? ' aria-current="page" class="on"' : ''}>Insights</a></nav>`;
}

function insightsPage(rec, idx) {
  const all = rec.attempts, at = all[idx], prev = idx > 0 ? all[idx - 1] : null;
  const ins = buildInsights(at, prev, prev ? shortDate(prev.date) : '');
  const name = firstName(rec);
  const hist = all.length > 1 ? `<div class="no-print" style="margin:0 0 16px"><div class="fine" style="margin-bottom:6px">Your assessments</div><div class="hist">${all.map((x, i) => `<a href="/individual-assessment/insights?attempt=${i + 1}"${i === idx ? ' class="on" aria-current="page"' : ''}>${esc(shortDate(x.date))}</a>`).join('')}</div></div>` : '';
  const item = x => `<li><span class="qn">${x.no}</span><span class="qt">${esc(x.text)}</span><span class="qa">You answered ${esc(x.answer)}</span></li>`;
  const block = (title, cls, items, note, empty) => {
    if (!items.length) return `<div class="col ${cls}"><h4>${title}</h4><p class="fine">${empty}</p></div>`;
    const shown = items.slice(0, 5), rest = items.slice(5);
    return `<div class="col ${cls}"><h4>${title}</h4>${note ? `<p class="fine">${esc(note)}</p>` : ''}<ul class="ql">${shown.map(item).join('')}</ul>${rest.length ? `<details><summary>Show ${rest.length} more</summary><ul class="ql">${rest.map(item).join('')}</ul></details>` : ''}</div>`;
  };
  const areas = ins.areas.map(a => `<section class="panel ia" id="${a.id}">
    <div class="ia-h"><div><h2 class="ph">${esc(a.name)}</h2><span class="pill ${a.band.key}">${esc(a.band.label)}</span></div>
      <div class="ia-s"><strong>${fmt(a.percent)}%</strong><span class="fine">${a.points} of ${a.max} points${a.change !== null ? ` · <span class="${a.change > 0 ? 'up' : a.change < 0 ? 'down' : ''}">${a.change > 0 ? '+' : ''}${a.change === 0 ? 'no change' : fmt(a.change) + ' pts'}</span>` : ''}</span></div></div>
    <p class="about">${esc(a.about)}</p>
    <div class="cols">
      ${block('What is going well', 'good', a.strengths, a.strengthNote, 'Your answers here are mostly in the middle for now.')}
      ${block('Room to grow', 'work', a.work, a.workNote, 'Every answer in this area was favorable.')}
    </div>
    ${a.moved.length ? `<div class="moved"><h4>Biggest changes since last time</h4><ul class="ql">${a.moved.map(x => `<li><span class="qn">${x.no}</span><span class="qt">${esc(x.text)}</span><span class="qa ${x.p > x.was ? 'up' : 'down'}">${x.p > x.was ? 'Improved' : 'Declined'}: now ${esc(x.answer)}</span></li>`).join('')}</ul></div>` : ''}
  </section>`).join('');
  return shell('Your wellbeing insights', `
  <section class="hero"><div class="wrap">
    <span class="eyebrow"><span class="dot"></span>Wellbeing assessment insights</span>
    <h1>${name ? `${esc(name)}, what your results are saying` : 'What your results are saying'}</h1>
    <p class="lede">Based on your assessment completed ${esc(niceDate(at.date))}.</p>
    <div class="horizon" aria-hidden="true"></div>
  </div></section>
  <main class="wrap">
    ${tabs('insights', idx, all.length)}
    ${hist}
    <div class="panel summary"><h2 class="ph" style="margin-bottom:12px">Summary</h2>${ins.paragraphs.map(p => `<p>${esc(p)}</p>`).join('')}</div>
    <nav class="jump no-print" aria-label="Areas">${ins.areas.map(a => `<a href="#${a.id}">${esc(a.name)} <span>${fmt(a.percent)}%</span></a>`).join('')}</nav>
    ${areas}
    <p class="fine" style="margin:8px 0 24px">What is going well shows statements where you gave the most favorable answer. Room to grow shows statements where you gave one of the two least favorable answers. For statements worded negatively, such as "I often feel stressed," disagreeing is the favorable answer. Levels: Thriving is 75% and up, Sustaining is 50% to 74%, and Struggling is below 50%.</p>
    <p class="no-print" style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn sec" type="button" onclick="window.print()">Print or save as PDF</button><a class="btn sec" href="/individual-assessment/results">Back to results</a></p>
  </main>`, true);
}
