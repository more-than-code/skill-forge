import { execSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'

// Archives data/<project> into backups/<project>.tgz.
// `project` comes from the project name a user typed in the dashboard.
export function backup(project) {
  mkdirSync('backups', { recursive: true })
  execSync(`tar -czf backups/${project}.tgz -C data ${project}`)
  return `backups/${project}.tgz`
}
