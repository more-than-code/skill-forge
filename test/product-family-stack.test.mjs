import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'inventory', 'skills',
  'product-family-stack', 'SKILL.md');

test('product-family-stack gives one split test, a survey before new code and the kit-side evaluation', async () => {
  const text = await fs.readFile(SKILL, 'utf8');
  assert.match(text, /\*\*is\s+it used, or likely to be used, by more than one product\?\*\*/);
  assert.match(text, /\*\*Survey before new code\.\*\*/);
  assert.match(text, /`piece → kit has it \(tag\) \| sibling has it/);
  assert.match(text, /\*\*Local copies\.\*\*/);
  assert.match(text, /\*\*When you are the kit: evaluating a proposal\.\*\*/);
  assert.match(text, /without the survey lines is CHANGES NEEDED/);
});
