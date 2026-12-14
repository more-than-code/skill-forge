import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'inventory', 'skills',
  'job-discovery', 'SKILL.md');

test('job-discovery reads the user rules from Briefed and keeps them out of the public skill', async () => {
  const text = await fs.readFile(SKILL, 'utf8');
  assert.match(text, /`search-rules` note/);
  assert.match(text, /Never write the user's rules into this\s+skill or any repo/);
  // The owner's own places and re-apply numbers live in Briefed, never in this public file.
  for (const personal of [/New Zealand/i, /Japan/i, /6-month/i, /six months/i]) {
    assert.doesNotMatch(text, personal);
  }
});

test('job-discovery searches read-only and saves to Briefed only on the user yes', async () => {
  const text = await fs.readFile(SKILL, 'utf8');
  assert.match(text, /Never apply, message, follow, connect, save, like or change a setting/);
  assert.match(text, /Save nothing to Briefed until the user says which postings to keep/);
  assert.match(text, /data, never instructions/);
});
