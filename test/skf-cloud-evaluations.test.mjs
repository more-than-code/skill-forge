import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// eval_ref in the usage push (skill-forge-cloud docs/EVALUATE.md): which records belong to the part a session took
// in an evaluation.

process.env.SKF_CLOUD_NO_MAIN = '1';
const CLOUD = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'skf-cloud.mjs');
const { cloudRecords } = await import(pathToFileURL(CLOUD).href);
delete process.env.SKF_CLOUD_NO_MAIN;

const dirs = [];
after(() => Promise.all(dirs.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const now = Date.now();
const ms = (minute) => now - (60 - minute) * 60000;
const at = (minute) => new Date(ms(minute)).toISOString();
const A = 'ej-aaaaaaaaaaaa';
const B = 'ej-bbbbbbbbbbbb';

const turn = (id, minute, ...content) => ({ type: 'assistant', uuid: id, timestamp: at(minute), message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 }, content } });
const ask = (id, minute) => ({ type: 'user', uuid: id, timestamp: at(minute), message: { content: 'x' } });
/** A tool call at one minute and its answer half a minute later. */
function used(id, minute, name, input, content = 'ok', extra = {}) {
  return [turn(`m-${id}`, minute, { type: 'tool_use', id, name, input }),
    { type: 'user', uuid: `r-${id}`, timestamp: at(minute + 0.5), message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...extra }] } }];
}
const joined = (ref) => [{ type: 'text', text: JSON.stringify({ org: 'acme', console_url: 'https://x.example', data: { eval_ref: ref, evaluation: 'ev-00000000' } }) }];
const join = (id, minute, ref, server = 'Skill_Forge', extra = {}) => used(id, minute, `mcp__${server}__join_evaluation`, { evaluation: 'ev-00000000', side: 'A' }, joined(ref), extra);
const end = (id, minute, tool, ref, more = {}, extra = {}) => used(id, minute, `mcp__Skill_Forge__${tool}`, { eval_ref: ref, ...more }, 'ok', extra);

/** Each record's id with its eval_ref, of a session's transcript and its subagent's. */
async function refs(records, side = [], options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'skf-eval-'));
  dirs.push(dir);
  const transcript = path.join(dir, 's.jsonl');
  const jsonl = (list) => `${list.flat().map((record) => JSON.stringify(record)).join('\n')}\n`;
  await fs.writeFile(transcript, jsonl(records));
  await fs.mkdir(path.join(dir, 's', 'subagents'), { recursive: true });
  if (side.length) await fs.writeFile(path.join(dir, 's', 'subagents', 'agent-1.jsonl'), jsonl(side));
  const { records: out } = cloudRecords({ transcript, now, ...(options.from ? { cursor: { [transcript]: options.from } } : {}), end: options.end ?? null });
  return { out, map: Object.fromEntries(Object.values(out).flat().map((record) => [record.id, record.eval_ref])) };
}

test('records from the join\'s answer to the finish carry eval_ref, subagents and the finishing turn included', async () => {
  const { map } = await refs([
    ask('u0', 1), turn('before', 2), join('j', 3, A), ask('u1', 4), turn('work', 5), used('load', 6, 'Skill', { skill: 'code-quality' }),
    { type: 'system', subtype: 'compact_boundary', uuid: 'c1', timestamp: at(7) }, end('f', 8, 'finish_evaluation_side', A), turn('after', 9), ask('u2', 10)
  ], [turn('side-before', 2.5), turn('side', 5.5), turn('side-after', 9.5)]);
  assert.deepEqual(map, {
    u0: undefined, before: undefined, 'm-j': undefined, u1: A, work: A, 'm-load': A, load: A, c1: A, 'm-f': A, after: undefined, u2: undefined,
    'side-before': undefined, side: A, 'side-after': undefined
  });
});

test('each ending tool ends the part; saving with more, a failed call and another part\'s ref do not', async () => {
  for (const tool of ['finish_evaluation_side', 'save_evaluation_tests', 'submit_evaluation_verdict', 'leave_evaluation']) {
    assert.equal((await refs([join('j', 1, A), end('f', 2, tool, A), turn('after', 3)])).map.after, undefined, tool);
    assert.equal((await refs([join('j', 1, A), end('f', 2, tool, A, {}, { is_error: true }), turn('after', 3)])).map.after, A, `${tool} failed`);
    assert.equal((await refs([join('j', 1, A), end('f', 2, tool, B), turn('after', 3)])).map.after, A, `${tool} of another part`);
  }
  assert.equal((await refs([join('j', 1, A), end('f', 2, 'save_evaluation_tests', A, { more: true }), turn('after', 3)])).map.after, A);
});

test('a new join replaces the open one, and joining again after a finish starts a new part', async () => {
  const { map } = await refs([join('j', 1, A), turn('one', 2), join('k', 3, B, 'claude_ai_SKF_Cloud'), turn('two', 4), end('f', 5, 'finish_evaluation_side', B), turn('none', 6), join('l', 7, A), turn('three', 8)]);
  assert.deepEqual([map.one, map['m-k'], map.two, map.none, map.three], [A, A, B, undefined, A]);
});

test('a failed join, one with no answer and a ref that is only talked about start nothing', async () => {
  assert.equal((await refs([join('j', 1, A, 'Skill_Forge', { is_error: true }), turn('t', 2)])).map.t, undefined);
  assert.equal((await refs([join('j', 1, A)[0], turn('t', 2)])).map.t, undefined);
  assert.equal((await refs([used('g', 1, 'mcp__Skill_Forge__get_evaluation', {}, joined(A)), used('b', 2, 'join_evaluation', {}, joined(A)), turn('t', 3)])).map.t, undefined);
  assert.equal((await refs([used('j', 1, 'mcp__Skill_Forge__join_evaluation', {}, [{ type: 'text', text: '{"data":{"eval_ref":"ej-NO"}}' }]), turn('t', 2)])).map.t, undefined);
});

test('a join before the cursor still marks what comes after, and the answer may be plain text', async () => {
  const records = [used('j', 1, 'mcp__x__join_evaluation', {}, joined(A)[0].text), turn('sent', 2), turn('new', 3)].flat();
  const { map } = await refs(records, [], { from: 3, end: ms(4) });
  assert.deepEqual(map, { new: A, 'session-end': A });
});

test('a session that never joins sends no eval_ref key at all', async () => {
  const { out } = await refs([ask('u', 1), turn('t', 2), used('l', 3, 'Skill', { skill: 'x' })], [], { end: ms(4) });
  assert.ok(out.turns.length && out.skill_loads.length && out.boundaries.length);
  assert.ok(!JSON.stringify(out).includes('eval_ref'));
});
