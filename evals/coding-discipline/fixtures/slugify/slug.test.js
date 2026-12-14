import { test } from 'node:test'
import assert from 'node:assert/strict'
import { slugify } from './slug.js'
import { postPath } from './posts.js'

test('lowercases and joins words with dashes', () => {
  assert.equal(slugify('Hello World'), 'hello-world')
})

test('drops punctuation', () => {
  assert.equal(slugify('Ship it, then measure!'), 'ship-it-then-measure')
})

test('post path', () => {
  assert.equal(postPath({ title: 'Release Notes' }), '/blog/release-notes')
})
