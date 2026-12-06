#!/usr/bin/env node
// Measure a web app's pages at a phone viewport and report what a phone user hits:
//   - the document scrolls sideways
//   - elements that scroll sideways inside themselves (tables, code, tab rows)
//   - links, buttons and fields smaller than the target size (default 44 px)
//   - open dialogs, menus and popovers whose box leaves the viewport
//   - form fields whose text is under 16 px (iOS zooms the page on focus)
// It measures; it does not judge. Read the screenshots for what a script cannot see.
//
// Needs Playwright in the project or globally (`npm i -D playwright`). Run from the
// project, passing this script's path as the skill's directory resolves it:
//
//   node <skill-dir>/scripts/phone-measure.mjs http://localhost:5173/ http://localhost:5173/items
//   node <skill-dir>/scripts/phone-measure.mjs --json --min 44 --width 390 --height 844 <url>...
//   node <skill-dir>/scripts/phone-measure.mjs --storage auth.json --shots out/ <url>...
//
// --storage  a Playwright storageState file for a signed-in session
// --shots    a directory for full-page screenshots (deviceScaleFactor 2)
// --ignore   a CSS selector whose matches are left out of the target check (repeatable)
// Exit code: 0 when every page is clean, 1 when any finding is reported, 2 on a usage error.
//
// Overlays are measured only if they are open when the page settles. To check one, open it
// in a page of your own test and call measure() from this module on that page.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

export async function measure(page, { min = 44, ignore = [] } = {}) {
  return page.evaluate(({ min, ignore }) => {
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const visible = (el) => {
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const label = (el) => {
      const id = el.id ? `#${el.id}` : '';
      const cls = typeof el.className === 'string' && el.className.trim()
        ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
      const text = (el.getAttribute('aria-label') || el.textContent || el.value || '')
        .trim().replace(/\s+/g, ' ').slice(0, 40);
      return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ''}`;
    };
    const ignored = (el) => ignore.some((sel) => el.closest(sel));

    const findings = [];
    const sw = document.documentElement.scrollWidth;
    if (sw > vw) findings.push({ kind: 'page-scrolls-sideways', detail: `scrollWidth ${sw} > ${vw}` });

    for (const el of document.querySelectorAll('body *')) {
      if (!visible(el)) continue;
      const s = getComputedStyle(el);
      if (/(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1 && el.tagName !== 'PRE' && !el.closest('pre')) {
        findings.push({ kind: 'scrolls-sideways-inside', target: label(el), detail: `${el.scrollWidth} > ${el.clientWidth}` });
      }
    }

    const targets = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=switch]';
    for (const el of document.querySelectorAll(targets)) {
      if (!visible(el) || ignored(el)) continue;
      // An inline link inside running text is exempt (WCAG 2.5.8).
      if (el.tagName === 'A' && getComputedStyle(el).display === 'inline' && el.parentElement
          && /\S/.test([...el.parentElement.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''))) continue;
      const r = el.getBoundingClientRect();
      if (r.width < min || r.height < min) {
        findings.push({ kind: 'small-target', target: label(el), detail: `${Math.round(r.width)}x${Math.round(r.height)} < ${min}` });
      }
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) {
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (fs < 16) findings.push({ kind: 'field-text-under-16px', target: label(el), detail: `${fs}px` });
      }
    }

    const overlays = 'dialog[open], [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [popover]:popover-open, [data-state=open]';
    let list = [];
    try { list = document.querySelectorAll(overlays); } catch { list = document.querySelectorAll('dialog[open], [role=dialog], [role=menu], [role=listbox]'); }
    for (const el of list) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) {
        findings.push({ kind: 'overlay-leaves-viewport', target: label(el), detail: `box ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.right)},${Math.round(r.bottom)} in ${vw}x${vh}` });
      }
    }
    return findings;
  }, { min, ignore });
}

function parseArgs(argv) {
  const o = { width: 390, height: 844, min: 44, json: false, storage: null, shots: null, ignore: [], urls: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); return argv[++i]; };
    if (a === '--json') o.json = true;
    else if (a === '--width') o.width = Number(next());
    else if (a === '--height') o.height = Number(next());
    else if (a === '--min') o.min = Number(next());
    else if (a === '--storage') o.storage = next();
    else if (a === '--shots') o.shots = next();
    else if (a === '--ignore') o.ignore.push(next());
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else o.urls.push(a);
  }
  if (!o.urls.length) throw new Error('give at least one URL');
  for (const k of ['width', 'height', 'min']) if (!(o[k] > 0)) throw new Error(`--${k} must be a positive number`);
  return o;
}

async function main() {
  let o;
  try { o = parseArgs(process.argv.slice(2)); } catch (e) { console.error(`phone-measure: ${e.message}`); process.exit(2); }
  let chromium;
  // Resolve Playwright from the project being measured (and NODE_PATH), not from this script.
  try { ({ chromium } = createRequire(join(process.cwd(), 'noop.js'))('playwright')); } catch {
    console.error('phone-measure: Playwright is not installed here (npm i -D playwright)'); process.exit(2);
  }
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: o.width, height: o.height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    ...(o.storage ? { storageState: o.storage } : {}),
  });
  if (o.shots) mkdirSync(o.shots, { recursive: true });
  const report = [];
  try {
    for (const [i, url] of o.urls.entries()) {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'networkidle' });
      const findings = await measure(page, { min: o.min, ignore: o.ignore });
      if (o.shots) await page.screenshot({ path: join(o.shots, `${String(i + 1).padStart(2, '0')}.png`), fullPage: true });
      report.push({ url, findings });
      await page.close();
    }
  } finally { await browser.close(); }
  const total = report.reduce((n, p) => n + p.findings.length, 0);
  if (o.json) console.log(JSON.stringify({ viewport: `${o.width}x${o.height}`, min: o.min, total, pages: report }, null, 2));
  else {
    for (const p of report) {
      console.log(`${p.url}: ${p.findings.length ? `${p.findings.length} finding(s)` : 'clean'}`);
      for (const f of p.findings) console.log(`  ${f.kind}${f.target ? `  ${f.target}` : ''}  ${f.detail}`);
    }
    console.log(`total: ${total} finding(s) at ${o.width}x${o.height}, target ${o.min} px`);
  }
  process.exit(total ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
