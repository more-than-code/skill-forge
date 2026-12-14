import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'inventory', 'skills', 'phone-usability', 'scripts', 'phone-measure.mjs');
const { measure, patterns, summarize, FAIL_KINDS } = await import(SCRIPT);

// The measuring runs in a real browser. Without Playwright and Chromium these tests are skipped, not passed.
let chromium = null;
try { ({ chromium } = createRequire(path.join(process.cwd(), 'noop.js'))('playwright')); } catch { /* not installed */ }
let browser = null;
if (chromium) { try { browser = await chromium.launch(); } catch { browser = null; } }
const skip = browser ? false : 'Playwright with Chromium is not installed here';
test.after(async () => { if (browser) await browser.close(); });

const HEAD = '<meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font:16px/1.5 sans-serif}</style>';
async function findings(html, { head = HEAD, options = {} } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.setContent(`<!doctype html><html><head>${head}</head><body>${html}</body></html>`);
  const out = await measure(page, options);
  await context.close();
  return out;
}
const kinds = (list, level) => list.filter((f) => !level || f.level === level).map((f) => f.kind);

test('a clean phone page has no failures', { skip }, async () => {
  const out = await findings(`
    <a href="/x" style="display:inline-block;min-height:44px;min-width:44px;padding:12px">Home</a>
    <p>Read <a href="/docs">the docs</a> before you start, they are short.</p>
    <label style="display:flex;align-items:center;min-height:44px"><input type="checkbox"> Remember me</label>
    <input style="font-size:16px;height:44px;width:200px" aria-label="Name">
    <button style="height:44px;min-width:44px">Save</button>
    <a href="#top" style="position:absolute;width:1px;height:1px;overflow:hidden">Skip to content</a>`);
  assert.deepEqual(kinds(out, 'fail'), []);
});

test('reports the page scrolling sideways and names what causes it', { skip }, async () => {
  const out = await findings('<div class="row" style="display:flex"><span class="org" style="white-space:nowrap;flex:none;width:600px">a very long organisation name</span></div>');
  const f = out.find((x) => x.kind === 'page-scrolls-sideways');
  assert.ok(f, 'page-scrolls-sideways');
  assert.match(f.detail, /600 px wide on a 390 px screen/);
  assert.match(f.detail, /span/);
});

test('a table that scrolls inside its box fails; code and allowed figures may scroll', { skip }, async () => {
  const wide = '<div style="width:900px;height:20px">x</div>';
  const out = await findings(`
    <div class="table-wrap" style="overflow-x:auto">${wide}</div>
    <pre style="overflow-x:auto">${wide}</pre>
    <div role="tablist" style="overflow-x:auto;display:flex"><div style="flex:none;width:900px;height:20px">x</div></div>
    <figure class="diagram" style="overflow-x:auto;margin:0">${wide}</figure>`, { options: { allowScroll: ['figure.diagram'] } });
  const inside = out.filter((f) => f.kind === 'scrolls-sideways-inside');
  assert.equal(inside.length, 1);
  assert.equal(inside[0].pattern, 'div.table-wrap');
  assert.deepEqual(out.filter((f) => f.kind === 'tabs-scroll-sideways').map((f) => f.target.split(' ')[0]), ['div']);
});

test('a row of links or buttons that scrolls sideways is a tab row and fails; other content in a scroller is the other failure', { skip }, async () => {
  const tabs = Array.from({ length: 8 }, (_, i) => `<a href="/t${i}" style="flex:none;padding:12px 16px;min-height:44px">Section ${i}</a>`).join('');
  const out = await findings(`
    <nav class="tabs" style="display:flex;overflow-x:auto">${tabs}</nav>
    <div class="wrap" style="overflow-x:auto"><ul style="display:flex;margin:0;padding:0;list-style:none">${Array.from({ length: 8 }, (_, i) => `<li><button style="flex:none;width:120px;height:44px">Tab ${i}</button></li>`).join('')}</ul></div>
    <nav class="mixed" style="display:flex;overflow-x:auto">${tabs}<table><tr><td style="white-space:nowrap">a wide table cell beside the links</td></tr></table></nav>`);
  const inside = out.filter((f) => f.kind === 'scrolls-sideways-inside');
  assert.deepEqual(inside.map((f) => f.pattern), ['nav.mixed']);
  const rows = out.filter((f) => f.kind === 'tabs-scroll-sideways');
  assert.deepEqual(rows.map((f) => f.pattern), ['nav.tabs', 'div.wrap']);
  assert.match(rows[0].detail, /8 tabs .* More tab/);
  assert.ok(!kinds(out, 'fail').includes('page-scrolls-sideways'));
});

test('a bottom tab bar of five passes; six fail; a sheet of places does not count', { skip }, async () => {
  const bar = (n, cls) => `<nav class="${cls}" style="position:fixed;left:0;right:0;bottom:0;display:grid;grid-auto-flow:column;grid-auto-columns:1fr">${Array.from({ length: n }, (_, i) => `<a href="/p${i}" style="min-height:56px;display:flex;align-items:center;justify-content:center">P${i}</a>`).join('')}</nav>`;
  const five = await findings(bar(5, 'bar'));
  assert.deepEqual(kinds(five, 'fail'), []);
  const six = await findings(bar(6, 'bar'));
  const f = six.filter((x) => x.kind === 'bottom-bar-too-many');
  assert.equal(f.length, 1);
  assert.match(f[0].detail, /6 tabs .* four and a More tab/);
  const sheet = await findings(`<div role="dialog" style="position:fixed;left:0;right:0;bottom:0">${bar(7, 'list').replace('position:fixed;', '')}</div>`);
  assert.ok(!kinds(sheet, 'fail').includes('bottom-bar-too-many'));
  // A fixed full-width wrapper that holds only the fixed bar is the same bar: one finding, not two (DD 2oa6).
  const nested = await findings(`<div style="position:fixed;left:0;right:0;bottom:0;height:56px">${bar(6, 'inner')}</div>`);
  assert.equal(nested.filter((x) => x.kind === 'bottom-bar-too-many').length, 1);
});

test('a tab row that does not scroll inside itself still makes the page scroll sideways', { skip }, async () => {
  const tabs = Array.from({ length: 8 }, (_, i) => `<a href="/t${i}" style="flex:none;padding:12px 16px">Section ${i}</a>`).join('');
  const out = await findings(`<nav class="tabs" style="display:flex">${tabs}</nav>`);
  assert.ok(kinds(out, 'fail').includes('page-scrolls-sideways'));
});

test('small targets: stand-alone links, buttons and fields fail; links in a sentence do not', { skip }, async () => {
  const out = await findings(`
    <ul><li><a class="name" href="/a">row title link</a> <span>0.1.0</span></li></ul>
    <p>Some words around <a href="/b">an inline link</a> in a sentence.</p>
    <button style="height:28px">Revoke</button>
    <input style="height:32px;font-size:16px" name="token" value="s3cret-value">
    <label><input type="checkbox"> tiny label</label>
    <button style="height:28px" disabled>Off</button>
    <a class="chip" href="/t" style="display:inline-block;height:28px">tag</a>`, { options: { ignore: ['.chip'] } });
  const small = out.filter((f) => f.kind === 'small-target').map((f) => f.target);
  assert.equal(small.length, 4, small.join(' | '));
  assert.ok(small.some((t) => t.includes('row title link')));
  assert.ok(small.some((t) => t.includes('Revoke')));
  assert.ok(small.some((t) => t.startsWith('input')));
  assert.ok(!JSON.stringify(out).includes('s3cret-value'), 'a field value never reaches the report');
  assert.ok(small.some((t) => t.startsWith('label')), 'a checkbox is measured by its label');
  assert.ok(!small.some((t) => t.includes('inline link')));
});

test('form text under 16 px fails', { skip }, async () => {
  const out = await findings('<select style="font-size:14px;height:44px;min-width:60px"><option>a</option></select><input style="font-size:16px;height:44px">');
  assert.equal(out.filter((f) => f.kind === 'field-text-under-16px').length, 1);
});

test('an open overlay that leaves the screen fails; one inside it does not', { skip }, async () => {
  const menu = await findings('<div role="menu" id="off" style="position:absolute;left:300px;top:10px;width:240px;height:100px">menu</div>');
  assert.ok(menu.some((f) => f.kind === 'overlay-leaves-viewport' && f.target.includes('#off')));
  const out = await findings(`
    <div role="dialog" id="sheet" style="position:fixed;left:0;right:0;bottom:0;height:300px">sheet</div>
    <div role="dialog" id="below" style="position:fixed;left:0;right:0;top:700px;height:400px">too tall</div>`);
  const off = out.filter((f) => f.kind === 'overlay-leaves-viewport').map((f) => f.target);
  assert.deepEqual(off.length, 1, off.join(' | '));
  assert.ok(off[0].includes('#below'));
});

test('a missing or zoom-blocking viewport tag fails', { skip }, async () => {
  assert.ok(kinds(await findings('<p>x</p>', { head: '' })).includes('zoom-blocked'));
  assert.ok(kinds(await findings('<p>x</p>', { head: '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">' })).includes('zoom-blocked'));
  assert.ok(!kinds(await findings('<p>x</p>')).includes('zoom-blocked'));
});

test('checks never fail the run: cut text, tooltip-only text, clipped content, small text, long pages', { skip }, async () => {
  const out = await findings(`
    <div style="width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">a long name that is cut with an ellipsis</div>
    <span title="Only in a tooltip" style="display:inline-block;width:20px;height:20px">i</span>
    <div class="card" style="overflow:hidden;width:200px"><button style="white-space:nowrap;height:44px">Delete a project with a very long name indeed</button></div>
    <p style="font-size:10px">tiny words</p>
    <svg viewBox="0 0 800 100" style="width:390px"><text x="0" y="50" font-size="16">scaled label</text></svg>
    <div style="height:9000px"></div>`);
  for (const kind of ['text-cut', 'title-only', 'clipped', 'small-text', 'long-page']) assert.ok(kinds(out, 'check').includes(kind), kind);
  assert.equal(out.filter((f) => f.kind === 'small-text').length, 2, 'the paragraph and the scaled drawing text');
  assert.deepEqual(kinds(out, 'fail'), []);
  for (const f of out) assert.equal(FAIL_KINDS.includes(f.kind), f.level === 'fail');
});

test('findings group into one pattern per component, named without utility classes', { skip }, async () => {
  const row = (t) => `<tr><td data-slot="table-cell"><a class="font-medium underline-offset-4 hover:underline" href="/${t}">${t}</a></td></tr>`;
  const out = await findings(`<table>${row('one')}${row('two')}${row('three')}</table><button data-slot="button" class="h-8 px-3" style="height:32px">Save</button>`);
  const groups = patterns(out).filter((g) => g.kind === 'small-target');
  assert.deepEqual(groups.map((g) => [g.pattern, g.count]), [['td[table-cell] a', 3], ['button[button]', 1]]);
  assert.equal(summarize(out).fail, 4);
});

test('the command line refuses bad input with exit code 2', async () => {
  for (const args of [[], ['--min'], ['--bogus', 'http://localhost/'], ['--scheme', 'sepia', 'http://localhost/']]) {
    await assert.rejects(run(process.execPath, [SCRIPT, ...args]), (e) => e.code === 2 && /phone-measure:/.test(e.stderr));
  }
});
