import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIMITS, checkShowcaseData, validateShowcases } from '../lib/showcase.js';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
const temps = [];
test.after(() => temps.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
const tempDir = (prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

const valid = () => ({
  value: 'Saves a team time.',
  howItWorks: { title: 'Two parts', stages: [{ name: 'In', lines: ['seeds'] }, { name: 'Out', lines: ['roles'], accent: true }] },
  workflow: ['Do one', 'Do two'],
  inAction: [
    { caption: 'A run', source: 'our site, 2026-11-28', image: { file: 'shot.png', alt: 'A screenshot' } },
    { caption: 'Output', source: 'script', excerpt: 'line one\nline two' },
    { caption: 'Colours', source: 'script', swatches: [{ name: 'brand', hex: '#E96800' }] }
  ]
});

function fixture(skills) {
  const root = tempDir('skf-showcase-');
  for (const [name, files] of Object.entries(skills)) {
    fs.mkdirSync(path.join(root, 'showcase', name), { recursive: true });
    for (const [file, body] of Object.entries(files)) fs.writeFileSync(path.join(root, 'showcase', name, file), body);
  }
  return root;
}

test('a complete showcase passes and returns its images', () => {
  const errors = [];
  assert.deepEqual(checkShowcaseData(valid(), 'showcase/x', errors), ['shot.png']);
  assert.deepEqual(errors, []);
});

test('unknown keys, missing sections and bad values are errors', () => {
  const data = valid();
  data.extra = 1;
  delete data.workflow;
  data.inAction[0].image.file = '../secret.png';
  data.inAction[2].swatches[0].hex = 'red';
  data.howItWorks.stages[0].name = 'bad\u0007name';
  const errors = [];
  checkShowcaseData(data, 'showcase/x', errors);
  for (const pattern of [/unknown key "extra"/, /workflow must be a list/, /image.file must be/, /hex must be #RRGGBB/, /stages\[0\].name must be/]) {
    assert.ok(errors.some((e) => pattern.test(e)), `expected ${pattern} in ${errors.join('; ')}`);
  }
});

test('an item needs exactly one of image, excerpt or swatches', () => {
  const data = valid();
  data.inAction[1].swatches = [{ name: 'a', hex: '#000000' }];
  const errors = [];
  checkShowcaseData(data, 'showcase/x', errors);
  assert.ok(errors.some((e) => /exactly one of/.test(e)));
});

test('folders must match a skill, images must exist, and stray files are errors', () => {
  const root = fixture({
    'known-skill': { 'showcase.json': JSON.stringify(valid()), 'stray.txt': 'x' },
    'unknown-skill': { 'showcase.json': JSON.stringify(valid()) }
  });
  const errors = validateShowcases(root, new Set(['known-skill']));
  assert.ok(errors.some((e) => /unknown-skill does not match/.test(e)));
  assert.ok(errors.some((e) => /known-skill\/shot.png is referenced but is not a file/.test(e)));
  assert.ok(errors.some((e) => /known-skill\/stray.txt is not referenced/.test(e)));
});

test('a folder with its images passes, and no showcase folder is fine', () => {
  const root = fixture({ 'known-skill': { 'showcase.json': JSON.stringify(valid()), 'shot.png': PNG } });
  assert.deepEqual(validateShowcases(root, new Set(['known-skill'])), []);
  assert.deepEqual(validateShowcases(tempDir('skf-none-'), new Set()), []);
});

test('invalid JSON and oversized images are errors', () => {
  const root = fixture({ 'known-skill': { 'showcase.json': '{', 'shot.png': 'x' } });
  assert.ok(validateShowcases(root, new Set(['known-skill'])).some((e) => /not valid JSON/.test(e)));
  const big = fixture({ 'known-skill': { 'showcase.json': JSON.stringify(valid()), 'shot.png': Buffer.alloc(513 * 1024) } });
  assert.ok(validateShowcases(big, new Set(['known-skill'])).some((e) => /larger than 512 KB/.test(e)));
});

test('links, stray entries, a missing showcase.json and fake images are errors', () => {
  const root = fixture({ 'known-skill': { 'showcase.json': JSON.stringify(valid()), 'shot.png': 'not a png' }, 'empty-skill': {} });
  fs.writeFileSync(path.join(root, 'showcase', 'notes.txt'), 'x');
  const outside = path.join(tempDir('skf-outside-'), 'secret.png');
  fs.writeFileSync(outside, PNG);
  const linked = fixture({ 'linked-skill': { 'showcase.json': JSON.stringify(valid()) } });
  fs.symlinkSync(outside, path.join(linked, 'showcase', 'linked-skill', 'shot.png'));
  const errors = validateShowcases(root, new Set(['known-skill', 'empty-skill']));
  assert.ok(errors.some((e) => /notes.txt is not a folder/.test(e)));
  assert.ok(errors.some((e) => /empty-skill has no showcase.json/.test(e)));
  assert.ok(errors.some((e) => /shot.png is not a png image/.test(e)));
  assert.ok(validateShowcases(linked, new Set(['linked-skill'])).some((e) => /shot.png is referenced but is not a file/.test(e)));
});

test('lengths that would overflow the Site layout and bidi controls are errors', () => {
  const data = valid();
  data.howItWorks.stages[0].name = 'x'.repeat(LIMITS.stageName + 1);
  data.howItWorks.stages[0].lines = ['y'.repeat(LIMITS.stageLine + 1)];
  data.inAction[2].swatches[0].name = 'z'.repeat(LIMITS.swatchName + 1);
  data.inAction[0].caption = 'reads \u202Ebackwards';
  data.workflow[0] = '收集 the seeds';
  data.howItWorks.stages[1].accent = 'yes';
  const many = valid();
  many.howItWorks.stages = Array.from({ length: 5 }, (_, i) => ({ name: `S${i}`, lines: ['x'], accent: true }));
  const manyErrors = [];
  checkShowcaseData(many, 'showcase/y', manyErrors);
  assert.ok(manyErrors.some((e) => /stages must be a list of 2 to 4/.test(e)));
  many.howItWorks.stages = many.howItWorks.stages.slice(0, 2);
  checkShowcaseData(many, 'showcase/y', manyErrors);
  assert.ok(manyErrors.some((e) => /more than one accent/.test(e)));
  const errors = [];
  checkShowcaseData(data, 'showcase/x', errors);
  for (const pattern of [/stages\[0\].name is longer/, /lines\[0\] is longer/, /swatches\[0\].name is longer/, /inAction\[0\].caption must be/, /workflow\[0\] must be in English/, /accent must be true or false/]) {
    assert.ok(errors.some((e) => pattern.test(e)), `expected ${pattern} in ${errors.join('; ')}`);
  }
});

test('a linked showcase.json or folder, an oversized showcase.json and count caps are errors', () => {
  const real = fixture({ 'real-skill': { 'showcase.json': JSON.stringify(valid()), 'shot.png': PNG } });
  const linked = fixture({ 'linked-skill': {} });
  fs.symlinkSync(path.join(real, 'showcase', 'real-skill', 'showcase.json'), path.join(linked, 'showcase', 'linked-skill', 'showcase.json'));
  fs.symlinkSync(path.join(real, 'showcase', 'real-skill'), path.join(linked, 'showcase', 'real-skill'));
  const errors = validateShowcases(linked, new Set(['linked-skill', 'real-skill']));
  assert.ok(errors.some((e) => /linked-skill has no showcase.json \(a regular file, not a link\)/.test(e)));
  assert.ok(errors.some((e) => /showcase\/real-skill is not a folder/.test(e)));

  const huge = fixture({ 'known-skill': { 'showcase.json': JSON.stringify(valid()).padEnd(65 * 1024, ' '), 'shot.png': PNG } });
  assert.ok(validateShowcases(huge, new Set(['known-skill'])).some((e) => /showcase.json is larger than 64 KB/.test(e)));

  const many = valid();
  many.workflow = Array(7).fill('step');
  many.inAction = Array(7).fill(many.inAction[1]);
  const capErrors = [];
  checkShowcaseData(many, 'showcase/x', capErrors);
  for (const pattern of [/workflow must be a list of 2 to 6/, /inAction must be a list of 1 to 6/]) {
    assert.ok(capErrors.some((e) => pattern.test(e)), `expected ${pattern} in ${capErrors.join('; ')}`);
  }
  const swatchErrors = [];
  const fewer = valid();
  fewer.inAction[2].swatches = Array(17).fill({ name: 'a', hex: '#000000' });
  checkShowcaseData(fewer, 'showcase/x', swatchErrors);
  assert.ok(swatchErrors.some((e) => /swatches must be a list of 1 to 16/.test(e)));
});

test('jpg and webp images are checked by their bytes', () => {
  const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]);
  const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)]);
  const withImage = (file, body) => {
    const data = valid();
    data.inAction[0].image.file = file;
    return fixture({ 'known-skill': { 'showcase.json': JSON.stringify(data), [file]: body } });
  };
  assert.deepEqual(validateShowcases(withImage('shot.jpg', JPG), new Set(['known-skill'])), []);
  assert.deepEqual(validateShowcases(withImage('shot.webp', WEBP), new Set(['known-skill'])), []);
  assert.ok(validateShowcases(withImage('shot.jpg', PNG), new Set(['known-skill'])).some((e) => /shot.jpg is not a jpg image/.test(e)));
  assert.ok(validateShowcases(withImage('shot.webp', JPG), new Set(['known-skill'])).some((e) => /shot.webp is not a webp image/.test(e)));
});

test('the committed showcases are valid', () => {
  const registry = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'registry.json'), 'utf8'));
  const names = new Set(registry.skills.filter((s) => s.type === 'skill' && s.installable !== false).map((s) => s.name));
  assert.deepEqual(validateShowcases(REPO_ROOT, names), []);
});

const explainer = () => ({
  value: 'Saves a team time.',
  model: { title: 'Layers', layers: [{ name: 'Top', holds: 'what it is', owner: 'Owner' }, { name: 'Next', holds: 'rules', owner: 'Threads', ownerNote: 'by PR', accent: true }] },
  operation: {
    title: 'Reads, steps, outputs',
    reads: [{ name: 'Report', lines: ['doctor'] }],
    steps: [{ name: 'Diagnose', where: 'in the session' }, { name: 'Fix', lines: ['by PR'], where: 'in the session' }],
    outputs: [{ name: 'PRs', lines: ['one per repo'] }],
    caption: 'A note'
  },
  fit: { title: 'Neighbours', parts: [{ name: 'known-skill', lines: ['finds skills'], skill: true }, { name: 'A tool', lines: ['runs it'] }] },
  useCases: [{ ask: 'Set it up', get: 'Text to paste' }, { ask: 'Why missing?', get: 'Findings' }],
  workflow: ['Do one', 'Do two']
});

test('explainer sections pass without howItWorks or inAction', () => {
  const errors = [];
  assert.deepEqual(checkShowcaseData(explainer(), 'showcase/x', errors, new Set(['known-skill'])), []);
  assert.deepEqual(errors, []);
});

test('a showcase needs howItWorks or operation', () => {
  const data = explainer();
  delete data.operation;
  const errors = [];
  checkShowcaseData(data, 'showcase/x', errors);
  assert.ok(errors.some((e) => /needs howItWorks or operation/.test(e)));
});

test('explainer limits, unknown keys and fit skill names are checked', () => {
  const data = explainer();
  data.model.layers[0].name = 'x'.repeat(37);
  data.model.layers[0].accent = true;
  data.operation.steps = [{ name: 'One' }];
  data.operation.reads[0].colour = 'red';
  data.fit.parts[0].name = 'not-a-skill';
  data.useCases = [{ ask: 'Only one', get: 'x' }];
  const errors = [];
  checkShowcaseData(data, 'showcase/x', errors, new Set(['known-skill']));
  for (const pattern of [/layers\[0\].name is longer/, /more than one accent layer/, /operation.steps must be a list of 2/, /reads\[0\] has unknown key "colour"/, /marked as a skill but is not/, /useCases must be a list of 2/]) {
    assert.ok(errors.some((e) => pattern.test(e)), `expected ${pattern} in ${errors.join('; ')}`);
  }
});

test('column heads, step places and gates, connector steps and fit relations pass', () => {
  const data = explainer();
  data.model.heads = { name: 'On the machine, and where it goes', owner: 'How it moves' };
  data.operation.steps[0].where = 'on the machine';
  data.operation.steps[1].gate = "Owner's yes to the plan";
  data.operation.reads[0].step = 1;
  data.operation.outputs[0].step = 2;
  data.fit.parts[0].relation = 'hands-to';
  const errors = [];
  checkShowcaseData(data, 'showcase/x', errors, new Set(['known-skill']));
  assert.deepEqual(errors, []);
});

test('bad heads, places, gates, connector steps and fit relations are errors', () => {
  const data = explainer();
  data.model.heads = { name: 'x'.repeat(37), owner: 'Who', extra: 'no' };
  data.operation.steps[0].where = 'x'.repeat(17);
  data.operation.steps[1].gate = 'x'.repeat(31);
  data.operation.reads[0].step = 3;
  data.operation.outputs[0].step = 0;
  data.fit.parts[1].relation = 'loves';
  const errors = [];
  checkShowcaseData(data, 'showcase/x', errors, new Set(['known-skill']));
  for (const pattern of [/heads.name is longer/, /heads has unknown key "extra"/, /steps\[0\].where is longer/, /steps\[1\].gate is longer/, /reads\[0\].step must be a step number from 1 to 2/, /outputs\[0\].step must be a step number/, /parts\[1\].relation must be one of/]) {
    assert.ok(errors.some((e) => pattern.test(e)), `expected ${pattern} in ${errors.join('; ')}`);
  }
});

test('reads and outputs may name example tools on one line, and bad ones are errors', () => {
  const data = explainer();
  data.operation.reads[0].tools = ['GitHub', 'GitLab'];
  let errors = [];
  checkShowcaseData(data, 'showcase/x', errors, new Set(['known-skill']));
  assert.deepEqual(errors, []);
  data.operation.reads[0].tools = [];
  data.operation.outputs[0].tools = ['Defect Drainer', 'GitHub Issues', 'Jira'];
  data.adapters = { title: 'gone', roles: [] };
  errors = [];
  checkShowcaseData(data, 'showcase/x', errors, new Set(['known-skill']));
  for (const pattern of [/reads\[0\].tools must be a list of 1 to 3/, /outputs\[0\].tools must fit one line/, /unknown key "adapters"/]) {
    assert.ok(errors.some((e) => pattern.test(e)), `expected ${pattern} in ${errors.join('; ')}`);
  }
});

test('every operation step must say where it runs', () => {
  const data = explainer();
  delete data.operation.steps[1].where;
  const errors = [];
  checkShowcaseData(data, 'showcase/x', errors, new Set(['known-skill']));
  assert.ok(errors.some((e) => /steps\[1\].where is required/.test(e)), errors.join('; '));
});

test('icons: known names only, one icon per place, and at most five kinds', () => {
  const data = explainer();
  data.operation.steps[0].icon = 'machine';
  data.operation.steps[1].icon = 'machine';
  data.operation.reads[0].icon = 'repo';
  let errors = [];
  checkShowcaseData(data, 'showcase/x', errors, new Set(['known-skill']));
  assert.deepEqual(errors, []);
  data.operation.steps[1].icon = 'cloud';
  data.operation.outputs[0].icon = 'rocket';
  data.operation.reads = ['tracker', 'files', 'lock', 'person'].map((icon) => ({ name: icon, lines: ['x'], icon }));
  errors = [];
  checkShowcaseData(data, 'showcase/x', errors, new Set(['known-skill']));
  for (const pattern of [/steps\[1\].icon differs from another step that runs "in the session"/, /outputs\[0\].icon must be one of/, /uses 6 kinds of icon/]) {
    assert.ok(errors.some((e) => pattern.test(e)), `expected ${pattern} in ${errors.join('; ')}`);
  }
});

test('icons: one icon never stands for two places, and every gate counts as a person icon', () => {
  const data = explainer();
  data.operation.steps[0].icon = 'machine';
  data.operation.steps[1].where = 'machine or cloud';
  data.operation.steps[1].icon = 'machine';
  let errors = [];
  checkShowcaseData(data, 'showcase/x', errors, new Set(['known-skill']));
  assert.ok(errors.some((e) => /icon "machine" already stands for "in the session"/.test(e)), errors.join('; '));
  const gated = explainer();
  gated.operation.steps[0].gate = "Owner's yes";
  gated.operation.steps[0].icon = 'machine';
  gated.operation.steps[1].icon = 'machine';
  gated.operation.reads = ['cloud', 'repo', 'tracker', 'files'].map((icon) => ({ name: icon, lines: ['x'], icon }));
  errors = [];
  checkShowcaseData(gated, 'showcase/x', errors, new Set(['known-skill']));
  assert.ok(errors.some((e) => /uses 6 kinds of icon/.test(e)), errors.join('; '));
});

test('highlights take two or three short title and line pairs', () => {
  const check = (highlights) => {
    const errors = [];
    checkShowcaseData({ ...valid(), highlights }, 'showcase/x', errors);
    return errors;
  };
  assert.deepEqual(check([{ title: 'One', line: 'a' }, { title: 'Two', line: 'b' }, { title: 'Three', line: 'c' }]), []);
  assert.ok(check([{ title: 'Only one', line: 'a' }]).some((e) => /highlights must be a list of 2 to 3/.test(e)));
  assert.ok(check([{ title: 'x'.repeat(41), line: 'a' }, { title: 'Two', line: 'b' }]).some((e) => /highlights\[0\].title is longer/.test(e)));
  assert.ok(check([{ title: 'One', line: 'y'.repeat(101) }, { title: 'Two', line: 'b' }]).some((e) => /highlights\[0\].line is longer/.test(e)));
  assert.ok(check([{ title: 'One', line: 'a', more: 1 }, { title: 'Two', line: 'b' }]).some((e) => /unknown key "more"/.test(e)));
});
