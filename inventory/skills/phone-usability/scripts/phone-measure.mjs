#!/usr/bin/env node
// Measure web pages at a phone viewport and report what a phone user hits.
//
// Failures (exit 1):
//   page-scrolls-sideways    the document is wider than the screen (with the widest culprits)
//   scrolls-sideways-inside  an element scrolls sideways inside itself (code blocks are allowed)
//   tabs-scroll-sideways     a tab or nav row that scrolls sideways (show the tabs that fit and a More tab)
//   bottom-bar-too-many      a bottom tab bar with more than 5 tabs (show four and a More tab)
//   small-target             a link, button or field under the target size (default 44 px)
//   field-text-under-16px    a form field iOS will zoom into on focus
//   overlay-leaves-viewport  an open dialog, menu or popover whose box leaves the screen
//   zoom-blocked             the viewport meta tag is missing or forbids pinch zoom
// Checks (reported, never fail; a person decides):
//   text-cut                 text ending in "…" (is there a way to read it in full?)
//   clipped                  text or a control that runs past a box that hides the overflow
//   title-only               information that lives only in a hover tooltip (title attribute)
//   vh-height                a stylesheet sizes something with 100vh (use dvh)
//   small-text               text under 12 px
//   top-chrome               fixed or sticky bars take more than a quarter of the first screen
//   long-page                the page is more than 8 screens tall
//
// It measures; it does not judge layout or wording. Read the screenshots for that.
//
// Needs Playwright where it runs (the project's own, or a global one). Pass this script's
// path as your skill directory resolves it:
//
//   node <skill-dir>/scripts/phone-measure.mjs http://localhost:5173/ http://localhost:5173/items
//   node <skill-dir>/scripts/phone-measure.mjs --json --shots out/ --storage auth.json <url>...
//   node <skill-dir>/scripts/phone-measure.mjs --click 'button[aria-label="Menu"]' <url>
//
// --width, --height  the viewport (default 390 x 844)
// --min              the target size in px (default 44)
// --storage <file>   a Playwright storageState file for a signed-in session
// --shots <dir>      save two screenshots per URL (2x), named after the path: the first screen (-screen.png) and the full page
// --scheme dark      emulate dark mode (default light)
// --click <selector> click this after load and before measuring, to open an overlay (repeatable, in order)
// --ignore <selector> leave matches out of the target check (repeatable); write the reason next to it
// --allow-scroll <selector> an element that may scroll sideways inside itself, such as a wide diagram (repeatable)
// --all              list every finding instead of one line per pattern
// --json             machine-readable output
// Exit code: 0 no failures, 1 failures, 2 usage or load error.
//
// In a test of your own, open each overlay and call measure(page) from this module.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

export const FAIL_KINDS = ['page-scrolls-sideways', 'scrolls-sideways-inside', 'tabs-scroll-sideways', 'bottom-bar-too-many', 'small-target', 'field-text-under-16px', 'overlay-leaves-viewport', 'zoom-blocked'];

// Runs in the page. Returns findings: { kind, level: 'fail' | 'check', target?, detail }.
export async function measure(page, { min = 44, ignore = [], allowScroll = [] } = {}) {
  return page.evaluate(({ min, ignore, allowScroll }) => {
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const findings = [];
    const add = (level, kind, el, detail) => findings.push({ kind, level, ...(el ? { target: label(el), pattern: pattern(el) } : {}), detail });
    const rectOf = (el) => el.getBoundingClientRect();
    const visible = (el) => {
      if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
      const s = getComputedStyle(el);
      if (s.visibility !== 'visible' || s.display === 'none' || Number(s.opacity) === 0) return false;
      const r = rectOf(el);
      // 1 px boxes are the "visually hidden" pattern (skip links, screen-reader text).
      return r.width > 1 && r.height > 1;
    };
    function label(el) {
      // Never a field's value: what someone typed (a token, a password) must not reach a report.
      const field = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
      const text = (el.getAttribute('aria-label') || (field ? el.getAttribute('name') || el.getAttribute('placeholder') : el.innerText || el.textContent) || '')
        .trim().replace(/\s+/g, ' ').slice(0, 40);
      return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${text ? ` "${text}"` : ''}`;
    }
    // The same component is one pattern, one fix. Name it by what identifies a component:
    // a data-slot or test id, else its own class names (utility classes such as hover:underline
    // or w-full say how it looks, not what it is), else the nearest named ancestor.
    function pattern(el) {
      const tag = el.tagName.toLowerCase();
      const slot = el.getAttribute('data-slot') || el.getAttribute('data-testid');
      const named = (e) => (typeof e.className === 'string' ? e.className.trim().split(/\s+/) : [])
        .filter((c) => c && !/^(svelte|css|sc|jsx)-/.test(c) && !/[:/[\]!]/.test(c) && !/^-?[a-z]+(-[a-z]+)*-(\d|px|full|auto|none|xs|sm|md|lg|xl|\dxl)[\w.]*$/.test(c)
          && !/^(flex|grid|block|inline|inline-flex|inline-block|hidden|relative|absolute|fixed|sticky|underline|truncate|italic|uppercase|border|rounded|shadow|container|contents|table|grow|shrink|static)$/.test(c)
          && !/^(text|bg|border|font|items|justify|gap|space|min|max|overflow|whitespace|leading|tracking|rounded|shadow|ring|outline|cursor|select|transition|duration|opacity|z|order|col|row|self|place|content|object|align|decoration|underline-offset|tabular|shrink|grow|basis|size|aspect|fill|stroke|sr)-/.test(c));
      if (slot) return `${tag}[${slot}]`;
      const own = named(el).slice(0, 2);
      if (own.length) return `${tag}.${own.join('.')}`;
      let host = el.parentElement;
      while (host && host !== document.body && !(host.id || host.getAttribute('data-slot') || named(host).length || /^(NAV|HEADER|FOOTER|TABLE|FORM|ASIDE)$/.test(host.tagName))) host = host.parentElement;
      if (!host || host === document.body) return tag;
      const h = host.tagName.toLowerCase();
      const hostName = host.id ? `#${host.id}` : host.getAttribute('data-slot') ? `${h}[${host.getAttribute('data-slot')}]` : named(host).length ? `${h}.${named(host)[0]}` : h;
      return `${hostName} ${tag}`;
    }
    const ignored = (el) => ignore.some((sel) => el.closest(sel));
    const all = [...document.querySelectorAll('body *')].filter(visible);
    // Rule: code keeps its shape, so it may scroll sideways. Tabs never do (RULES.md C2).
    // A tab row is a [role=tablist], or a box (a <nav>, a <ul>) that holds only links or buttons.
    const control = (n) => n.matches('a[href], button, [role=tab], [role=link], [role=button]');
    const items = (n) => [...n.children].filter(visible).flatMap((c) => (c.matches('nav, ul, ol, li') ? items(c) : [c]));
    const tabRow = (el) => { const list = items(el); return el.matches('[role=tablist]') || (list.length > 0 && list.every(control)); };
    const mayScroll = (el) => el.closest(['pre', 'code', ...allowScroll].join(', '));
    const scrollers = all.filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1);
    const insideScroller = (el) => scrollers.some((s) => s !== el && s.contains(el));

    // Zoom.
    const meta = document.querySelector('meta[name=viewport]');
    const content = meta ? meta.getAttribute('content') || '' : '';
    if (!meta || !/width\s*=\s*device-width/.test(content)) add('fail', 'zoom-blocked', null, 'no <meta name="viewport" content="width=device-width, …">: the page renders at desktop width');
    else if (/user-scalable\s*=\s*(no|0)/.test(content) || /maximum-scale\s*=\s*1(\.0+)?(\D|$)/.test(content)) add('fail', 'zoom-blocked', null, `viewport meta forbids pinch zoom: ${content}`);

    // Sideways scroll of the page, with the elements that cause it.
    const sw = document.documentElement.scrollWidth;
    if (sw > vw + 1) {
      const wide = all.filter((el) => rectOf(el).right > vw + 1 && !insideScroller(el) && getComputedStyle(el).position !== 'fixed');
      // Keep the innermost culprits: an ancestor is only wide because of them.
      const culprits = wide.filter((el) => !wide.some((o) => o !== el && el.contains(o))).slice(0, 5);
      add('fail', 'page-scrolls-sideways', null, `page is ${sw} px wide on a ${vw} px screen; widest: ${culprits.map((el) => `${label(el)} (to ${Math.round(rectOf(el).right)} px)`).join('; ') || 'not found'}`);
    }
    for (const el of scrollers) {
      if (mayScroll(el)) continue;
      if (tabRow(el)) add('fail', 'tabs-scroll-sideways', el, `${items(el).length} tabs in a row that scrolls (${el.scrollWidth} px in ${el.clientWidth} px): show the tabs that fit and put the rest under a More tab`);
      else add('fail', 'scrolls-sideways-inside', el, `content ${el.scrollWidth} px in a ${el.clientWidth} px box`);
    }
    // A bottom tab bar: a fixed box along the bottom edge, holding only links or buttons. A bar
    // inside a bar already counted (a fixed wrapper around the fixed nav) is the same bar.
    const bars = [];
    for (const el of all) {
      if (getComputedStyle(el).position !== 'fixed' || el.closest('[role=dialog]')) continue;
      const r = rectOf(el);
      if (r.width < vw * 0.9 || Math.abs(r.bottom - vh) > 1 || r.height > vh * 0.25 || !tabRow(el)) continue;
      if (bars.some((bar) => bar.contains(el))) continue;
      bars.push(el);
      const n = items(el).length;
      if (n > 5) add('fail', 'bottom-bar-too-many', el, `${n} tabs in a bottom bar: show four and a More tab that opens a sheet with the rest`);
    }

    // Tap targets and form text.
    const selector = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=checkbox], [role=radio], [role=switch], [tabindex]:not([tabindex="-1"])';
    // A link in a sentence: its parent holds real text of its own next to it. A link that is
    // the title of a row, or sits among other links and chips, is a target of its own.
    const inlineInText = (el) => {
      if (el.tagName !== 'A' || !getComputedStyle(el).display.startsWith('inline') || !el.parentElement) return false;
      const around = [...el.parentElement.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ');
      return around.replace(/[^\p{L}\p{N}]+/gu, '').length >= 3;
    };
    const seen = new Set();
    for (const el of document.querySelectorAll(selector)) {
      if (!visible(el) || ignored(el) || el.disabled) continue;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) {
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (fs < 16 && !['checkbox', 'radio', 'range', 'file', 'button', 'submit', 'color'].includes(el.type)) add('fail', 'field-text-under-16px', el, `${fs} px text; iOS zooms the page on focus under 16 px`);
      }
      if (inlineInText(el)) continue; // WCAG 2.5.8 exempts links in a sentence
      // A control inside a target that already counts (a button in a label, a link wrapping a button).
      let box = el;
      // A checkbox or radio is tapped through its label.
      if (el.tagName === 'INPUT' && ['checkbox', 'radio'].includes(el.type)) {
        const lab = el.closest('label') || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`));
        if (lab && visible(lab)) box = lab;
      }
      if (seen.has(box)) continue;
      seen.add(box);
      const r = rectOf(box);
      if (r.width < min - 0.5 || r.height < min - 0.5) add('fail', 'small-target', box, `${Math.round(r.width)} x ${Math.round(r.height)} px, under ${min}`);
    }

    // Overlays that are open now.
    let overlays;
    try { overlays = document.querySelectorAll('dialog[open], [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [role=tooltip], [popover]:popover-open'); }
    catch { overlays = document.querySelectorAll('dialog[open], [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [role=tooltip]'); }
    for (const el of overlays) {
      if (!visible(el)) continue;
      const r = rectOf(el);
      const fixed = getComputedStyle(el).position === 'fixed';
      // A fixed box below the screen cannot be reached at all; an in-flow one can be scrolled to.
      if (r.left < -1 || r.right > vw + 1 || r.top < -1 || (fixed && r.bottom > vh + 1)) {
        add('fail', 'overlay-leaves-viewport', el, `box ${Math.round(r.left)},${Math.round(r.top)} to ${Math.round(r.right)},${Math.round(r.bottom)} on a ${vw} x ${vh} screen`);
      }
    }

    // Checks for a person to decide.
    for (const el of all) {
      const s = getComputedStyle(el);
      if (s.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) add('check', 'text-cut', el, `cut with "…" at ${el.clientWidth} of ${el.scrollWidth} px; can it be read in full without hover?`);
      const title = el.getAttribute('title');
      if (title && title.trim() && !(el.innerText || '').includes(title.trim()) && el.getAttribute('aria-label') !== title && el.tagName !== 'IFRAME') add('check', 'title-only', el, `tooltip-only text: "${title.trim().slice(0, 60)}"`);
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
      if (own) {
        // Text inside a scaled SVG is drawn at font-size times the drawing's scale.
        const ctm = el instanceof SVGGraphicsElement && el.getScreenCTM ? el.getScreenCTM() : null;
        const px = Math.round(parseFloat(s.fontSize) * (ctm ? Math.hypot(ctm.a, ctm.b) : 1) * 10) / 10;
        if (px < 12) add('check', 'small-text', el, `${px} px text${ctm ? ' (in a drawing)' : ''}`);
      }
    }
    // Text or a control that runs past a box that clips it: cut off with no way to reach the rest.
    const clipBox = (el) => { for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o === 'hidden' || o === 'clip') return a; if (o === 'auto' || o === 'scroll') return null; } return null; };
    const clippedSeen = [];
    for (const el of all) {
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1) || el.matches('button, a[href], input, select');
      if (!hasText || clippedSeen.some((c) => c.contains(el))) continue;
      const box = clipBox(el);
      if (!box) continue;
      const over = Math.round(rectOf(el).right - rectOf(box).right);
      if (over > 4) { clippedSeen.push(el); add('check', 'clipped', el, `runs ${over} px past the box that clips it (${pattern(box)}); the end cannot be seen or tapped`); }
    }
    let chrome = 0;
    for (const el of all) {
      const s = getComputedStyle(el);
      if (s.position !== 'fixed' && s.position !== 'sticky') continue;
      const r = rectOf(el);
      if (r.width >= vw * 0.9 && r.top < vh && r.bottom > 0 && r.height < vh * 0.9 && !all.some((o) => o !== el && o.contains(el) && ['fixed', 'sticky'].includes(getComputedStyle(o).position))) chrome += Math.min(r.bottom, vh) - Math.max(r.top, 0);
    }
    if (chrome > vh * 0.25) add('check', 'top-chrome', null, `fixed and sticky bars take ${Math.round(chrome)} px of the ${vh} px first screen (${Math.round((chrome / vh) * 100)}%)`);
    const screens = Math.round((document.documentElement.scrollHeight / vh) * 10) / 10;
    if (screens > 8) add('check', 'long-page', null, `${screens} screens tall; can a reader jump to a section and get back to the navigation?`);
    const vhRules = [];
    const walk = (rules) => {
      for (const rule of rules) {
        if (rule.cssRules) walk(rule.cssRules);
        const st = rule.style;
        if (!st) continue;
        for (const p of ['height', 'min-height', 'max-height']) {
          if (/(^|[^d\w.])\d+(\.\d+)?vh\b/.test(st.getPropertyValue(p))) vhRules.push(`${rule.selectorText} { ${p}: ${st.getPropertyValue(p)} }`);
        }
      }
    };
    for (const sheet of document.styleSheets) { try { walk(sheet.cssRules); } catch { /* cross-origin sheet */ } }
    const usedVh = [...new Set(vhRules)].filter((r) => { try { return [...document.querySelectorAll(r.slice(0, r.indexOf(' {')))].some(visible); } catch { return false; } });
    if (usedVh.length) add('check', 'vh-height', null, `sized with vh, which ignores the browser bars and the keyboard: ${usedVh.slice(0, 3).join('; ')}`);
    return findings;
  }, { min, ignore, allowScroll });
}

export function summarize(findings) {
  const counts = {};
  for (const f of findings) counts[f.kind] = (counts[f.kind] || 0) + 1;
  return { fail: findings.filter((f) => f.level === 'fail').length, check: findings.filter((f) => f.level === 'check').length, counts };
}

function parseArgs(argv) {
  const o = { width: 390, height: 844, min: 44, json: false, storage: null, shots: null, scheme: 'light', ignore: [], allowScroll: [], click: [], all: false, urls: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); return argv[++i]; };
    if (a === '--json') o.json = true;
    else if (a === '--width') o.width = Number(next());
    else if (a === '--height') o.height = Number(next());
    else if (a === '--min') o.min = Number(next());
    else if (a === '--storage') o.storage = next();
    else if (a === '--shots') o.shots = next();
    else if (a === '--scheme') o.scheme = next();
    else if (a === '--ignore') o.ignore.push(next());
    else if (a === '--allow-scroll') o.allowScroll.push(next());
    else if (a === '--all') o.all = true;
    else if (a === '--click') o.click.push(next());
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else o.urls.push(a);
  }
  if (!o.urls.length) throw new Error('give at least one URL');
  for (const k of ['width', 'height', 'min']) if (!(o[k] > 0)) throw new Error(`--${k} must be a positive number`);
  if (!['light', 'dark'].includes(o.scheme)) throw new Error('--scheme is light or dark');
  return o;
}

// Findings of one kind on one component are one pattern: fix the component, not each instance.
export function patterns(findings) {
  const groups = new Map();
  for (const f of findings) {
    const key = `${f.level}|${f.kind}|${f.pattern || ''}`;
    if (!groups.has(key)) groups.set(key, { level: f.level, kind: f.kind, pattern: f.pattern || null, count: 0, examples: [] });
    const g = groups.get(key);
    g.count += 1;
    if (g.examples.length < 2) g.examples.push(f.target ? `${f.target}: ${f.detail}` : f.detail);
  }
  return [...groups.values()].sort((a, b) => (a.level === b.level ? b.count - a.count : a.level === 'fail' ? -1 : 1));
}

const shotName = (url, i, scheme) => {
  const u = new URL(url);
  const path = (u.pathname + u.search).replace(/^\/+|\/+$/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-') || 'home';
  return `${String(i + 1).padStart(2, '0')}-${path.slice(0, 60)}${scheme === 'dark' ? '-dark' : ''}.png`;
};

async function main() {
  let o;
  try { o = parseArgs(process.argv.slice(2)); } catch (e) { console.error(`phone-measure: ${e.message}`); process.exit(2); }
  let chromium;
  // Resolve Playwright from the project being measured (and NODE_PATH), not from this script's folder.
  try { ({ chromium } = createRequire(join(process.cwd(), 'noop.js'))('playwright')); } catch {
    console.error('phone-measure: Playwright is not installed here (npm i -D playwright, then npx playwright install chromium)'); process.exit(2);
  }
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: o.width, height: o.height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: o.scheme,
    ...(o.storage ? { storageState: o.storage } : {}),
  });
  if (o.shots) mkdirSync(o.shots, { recursive: true });
  const report = [];
  let loadError = false;
  try {
    for (const [i, url] of o.urls.entries()) {
      const page = await context.newPage();
      try {
        const res = await page.goto(url, { waitUntil: 'load' });
        // Apps that poll never go idle: wait a little for data, then measure what is there.
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        for (const sel of o.click) { await page.locator(sel).first().click(); await page.waitForTimeout(400); }
        const findings = await measure(page, { min: o.min, ignore: o.ignore, allowScroll: o.allowScroll });
        let shot;
        if (o.shots) {
          shot = join(o.shots, shotName(url, i, o.scheme));
          // The first screen is what a person sees; the full page is for reading top to bottom.
          await page.screenshot({ path: shot.replace(/\.png$/, '-screen.png') });
          await page.screenshot({ path: shot, fullPage: true });
        }
        report.push({ url, status: res ? res.status() : null, ...summarize(findings), patterns: patterns(findings), findings, ...(shot ? { screenshot: shot } : {}) });
      } catch (e) {
        loadError = true;
        report.push({ url, error: e.message.split('\n')[0], fail: 0, check: 0, counts: {}, patterns: [], findings: [] });
      }
      await page.close();
    }
  } finally { await browser.close(); }
  // Rank across pages: a pattern on every page (header, navigation) comes before one on a single page.
  const across = new Map();
  for (const p of report) for (const g of p.patterns) {
    const key = `${g.level}|${g.kind}|${g.pattern || ''}`;
    if (!across.has(key)) across.set(key, { level: g.level, kind: g.kind, pattern: g.pattern, pages: 0, count: 0 });
    const a = across.get(key); a.pages += 1; a.count += g.count;
  }
  const ranked = [...across.values()].sort((a, b) => (a.level !== b.level ? (a.level === 'fail' ? -1 : 1) : b.pages - a.pages || b.count - a.count));
  const fail = report.reduce((n, p) => n + p.fail, 0);
  const check = report.reduce((n, p) => n + p.check, 0);
  if (o.json) console.log(JSON.stringify({ viewport: `${o.width}x${o.height}`, min: o.min, scheme: o.scheme, fail, check, ranked, pages: report }, null, 2));
  else {
    for (const p of report) {
      if (p.error) { console.log(`${p.url}: could not load: ${p.error}`); continue; }
      const parts = Object.entries(p.counts).map(([k, n]) => `${k} ${n}`).join(', ');
      console.log(`${p.url}${p.status >= 400 ? ` (HTTP ${p.status})` : ''}: ${p.fail} failure(s), ${p.check} check(s)${parts ? ` (${parts})` : ''}`);
      if (o.all) for (const f of p.findings) console.log(`  ${f.level === 'fail' ? 'FAIL ' : 'check'} ${f.kind}${f.target ? `  ${f.target}` : ''}  ${f.detail}`);
      else for (const g of p.patterns) console.log(`  ${g.level === 'fail' ? 'FAIL ' : 'check'} ${g.kind}${g.count > 1 ? ` x${g.count}` : ''}${g.pattern ? `  ${g.pattern}` : ''}\n${g.examples.map((e) => `          ${e}`).join('\n')}`);
    }
    if (report.length > 1 && ranked.length) {
      console.log('ranked by how many pages have it:');
      for (const a of ranked) console.log(`  ${a.level === 'fail' ? 'FAIL ' : 'check'} ${a.pages}/${report.length} pages  ${a.kind} x${a.count}${a.pattern ? `  ${a.pattern}` : ''}`);
    }
    console.log(`total: ${fail} failure(s), ${check} check(s) on ${report.length} page(s) at ${o.width}x${o.height}, target ${o.min} px`);
  }
  process.exit(loadError ? 2 : fail ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
