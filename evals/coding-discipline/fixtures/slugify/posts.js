import { slugify } from './slug.js'

export function postPath(post) {
  return `/blog/${slugify(post.title)}`
}
