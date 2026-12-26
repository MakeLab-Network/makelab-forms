// Bakes the MakeLab registration forms as static pages. Node 20+, no dependencies.
//
// Source of truth = the Apps Script web app (MakeLab-GAS / WixRegistrationForm_Scripts,
// StaticBake.js). This script only PULLS: `?bake=list` names the activity codes, and
// `?bake=1&activity=CODE` returns that activity's form page, rendered by the same template the
// embedded form uses. No token is involved in either direction.
//
// Output: f/CODE.html (one page per activity) and index.json (what the Wix snippet reads to decide
// whether a static page exists for the activity on screen).
//
// SAFETY, in the order the checks run:
//   1. If the list cannot be read, or looks wrong (too short), NOTHING is touched and the run fails.
//      A broken backend must never wipe a working site.
//   2. A page is written only if it passes validate(); a page that fails keeps its previous file.
//   3. If more than a third of the pages fail, nothing is written at all and the run fails.
//   4. A page whose content did not change is not rewritten (the bake timestamp alone is not a
//      change), so the history shows real changes only.
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://script.google.com/macros/s/AKfycbzWooioKsEVMKlFzc_0QI9VwDCEWuNXivXCblEmo8sAQWyChyN9UFYxQ6FSRhMXU0gKjA/exec';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const OUT = path.join(ROOT, 'f');
const MIN_CODES = 5;

async function get(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(90000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) { last = e; await new Promise(r => setTimeout(r, 3000 * (i + 1))); }
  }
  throw last;
}

function validate(code, html) {
  if (!html.startsWith('<!DOCTYPE html>')) return 'does not start with a doctype';
  if (html.length < 20000) return 'too short (' + html.length + ')';
  if (!/<\/html>\s*$/.test(html)) return 'does not end with </html>';
  if (html.includes('<?')) return 'an unevaluated template tag is left in the page';
  if (!html.includes('<meta name="ml-static" content="' + code + '|')) return 'marker for ' + code + ' is missing';
  for (const k of ['staticBoot_', 'staticRefreshDates_', 'id="reg-form"', 'id="date-group"', 'var POC_DATES = ['])
    if (!html.includes(k)) return 'missing ' + k;
  return '';
}

// The bake time is stamped in two places; a page that differs ONLY there has not changed.
const core = h => h.replace(/<meta name="ml-static" content="[^"]*">/, '').replace(/var BAKED_AT_ = \d+;/, '');
const bakedAt = h => Number((/<meta name="ml-static" content="[^|"]*\|(\d+)">/.exec(h) || [])[1] || 0);

const sw = JSON.parse(fs.readFileSync(path.join(ROOT, 'switch.json'), 'utf8'));
const list = JSON.parse(await get(API + '?bake=list'));
if (!list || list.ok !== true || !Array.isArray(list.codes)) throw new Error('list not ok: ' + JSON.stringify(list).slice(0, 300));
let codes = list.codes.filter(c => /^[A-Za-z0-9_-]{3,20}$/.test(c));
try {
  const extra = fs.readFileSync(path.join(ROOT, 'extra-codes.txt'), 'utf8').split(/\r?\n/).map(s => s.trim()).filter(s => /^[A-Za-z0-9_-]{3,20}$/.test(s));
  codes = [...new Set([...codes, ...extra])];
} catch {}
if (codes.length < MIN_CODES) throw new Error('only ' + codes.length + ' codes in the list - refusing to bake');

const pages = {}, failed = {};
for (const code of codes) {
  try {
    const html = await get(API + '?bake=1&activity=' + encodeURIComponent(code));
    if (html.startsWith('{')) { failed[code] = 'backend: ' + html.slice(0, 120); continue; }
    const why = validate(code, html);
    if (why) { failed[code] = why; continue; }
    pages[code] = html;
  } catch (e) { failed[code] = String(e && e.message || e); }
}
const nOk = Object.keys(pages).length, nBad = Object.keys(failed).length;
console.log('baked ok:', nOk, 'failed:', nBad, JSON.stringify(failed));
if (nBad * 3 > codes.length) throw new Error('too many pages failed (' + nBad + ' of ' + codes.length + ') - nothing written');

fs.mkdirSync(OUT, { recursive: true });
const index = {};
let changed = 0, kept = 0, removed = 0;
for (const code of codes) {
  const file = path.join(OUT, code + '.html');
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const neu = pages[code];
  if (neu && (!old || core(old) !== core(neu))) { fs.writeFileSync(file, neu); changed++; index[code] = bakedAt(neu); }
  else if (old) { kept++; index[code] = bakedAt(old); }   // unchanged, or this bake failed: the previous page stays
}
// A code that left the list has no upcoming session: its page is removed, and the Wix page goes
// back to the embedded form for it.
for (const f of fs.readdirSync(OUT)) {
  const code = f.replace(/\.html$/, '');
  if (f.endsWith('.html') && !codes.includes(code)) { fs.unlinkSync(path.join(OUT, f)); removed++; }
}
const out = { v: 1, on: sw.on === true, pct: Math.max(0, Math.min(100, Number(sw.pct) || 0)), t: Date.now(), n: Object.keys(index).length,
  // btn (26/12/2026): the first-screen registration button of the Wix snippet (v3.16+). The number is its
  // distance from the bottom of a phone screen in px; 0 or absent = the button is OFF for visitors.
  btn: Math.max(0, Math.min(400, Math.round(Number(sw.btn) || 0))), codes: index };
fs.writeFileSync(path.join(ROOT, 'index.json'), JSON.stringify(out) + '\n');
console.log('changed:', changed, 'unchanged:', kept, 'removed:', removed, 'in index:', out.n, 'on:', out.on, 'pct:', out.pct, 'btn:', out.btn);
// For the workflow's last step, which reports the published bake to the form backend (the
// health signal: ProcessHealth row wixreg:static_bake). Not committed, not published.
fs.writeFileSync(path.join(ROOT, '_bake.json'), JSON.stringify({ n: out.n, changed, failed: nBad, removed }) + '\n');
