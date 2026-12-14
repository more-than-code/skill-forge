import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'inventory', 'skills',
  'course-notes', 'SKILL.md');

test('course-notes picks a source per lecture, deck first', async () => {
  const text = await fs.readFile(SKILL, 'utf8');
  assert.match(text, /\| 1 \| The course's deck or slides/);
  assert.match(text, /\| 2 \| Transcript/);
  assert.match(text, /\| 3 \| Screenshots/);
  assert.match(text, /\| 4 \| None \| Listed under Still to watch/);
  assert.match(text, /Never cut\s+Still to watch to fit/);
});

test('course-notes keeps the notes in one Briefed folder per course, resumable from the map', async () => {
  const text = await fs.readFile(SKILL, 'utf8');
  assert.match(text, /One Briefed Library folder per course/);
  assert.match(text, /`0 Reading plan`/);
  assert.match(text, /## Course map/);
  assert.match(text, /carry on from its course map/);
});

test('course-notes stays read only and keeps nothing of the course', async () => {
  const text = await fs.readFile(SKILL, 'utf8');
  assert.match(text, /Never take, start or submit a quiz/);
  assert.match(text, /never let a video play through/);
  assert.match(text, /Decks and screenshots are read and dropped/);
  assert.match(text, /No bulk download/);
});

test('course-notes leaves a place for the trial log findings', async () => {
  const text = await fs.readFile(SKILL, 'utf8');
  assert.match(text, /## Trial findings/);
  assert.match(text, /\| pending \|/);
});

test('course-notes checks the platform terms first and takes the export path for Udemy', async () => {
  const text = await fs.readFile(SKILL, 'utf8');
  assert.match(text, /0\. \*\*Check the platform's terms and pick the path\.\*\*/);
  assert.match(text, /forbid it, or you cannot read them, work only from the\s+transcripts and decks the user exported themselves/);
  assert.match(text, /Udemy courses always take this path/);
  // Browser-only side effects sit under the browser path.
  assert.ok(text.indexOf('**Browser path**') < text.indexOf('"last\n     viewed"'));
});
