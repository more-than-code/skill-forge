#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import crypto from 'crypto';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import inquirer from 'inquirer';
import { SHOWCASE_DIR, SHOWCASE_NAME, validateShowcases } from '../lib/showcase.js';
import {
  RANGE_PATTERN,
  SEMVER_PATTERN,
  assertNoDuplicateRelPaths,
  assertPathWithinInventorySkills as assertPathWithinInventorySkillsAt,
  assertSafeRelativePath,
  assertSkillMdStdinAvailable,
  bumpSemver,
  canonicalizeSkillRelPath,
  isSkillMdRelPath,
  parseSemver,
  satisfiesRange
} from '../lib/skill-helpers.js';
import {
  CLAUDE_MD_CONTENT,
  INSTRUCTION_ROLES,
  SCAFFOLD_MARKER,
  renderAgentsMd
} from '../lib/instruction-templates.js';
import {
  applyBlock,
  blockBegin,
  escapeGitignore,
  excludeEntries,
  findBlock,
  hasBlockMarker,
  isOwnedExclude,
  mergeExcludes,
  ruleBlockBegin,
  ruleMarkers,
  ruleNamesInText
} from '../lib/managed-instructions.js';
import {
  HOSTS_SCHEMA,
  HostsFileError,
  loadHostsFile,
  probeAll,
  resolveHostsFile
} from '../lib/hosts.js';
import { composeRuleSections, parseRuleSections } from '../lib/rule-sections.js';
import {
  IMPORT_SHORT_NAMES, OFFICIAL_NAMESPACE, catalogConfig, fetchCatalogSkill, fetchOfficialSkill, fullNamesFor, officialCacheDir, officialKeys, officialKeysProblem, pickCatalogRow, readCatalog,
  readOfficialCatalog, shortOf
} from '../lib/catalog.js';
import {
  VERSION_INDEX_NAME, buildVersionIndex, changedWithoutBump, checkVersionIndex, compareVersions, historyState, lockReader, resolveOlderSkill, versionIndexPath
} from '../lib/version-index.js';

const execFileAsync = promisify(execFile);
/** Lock sources whose copies Skill Forge writes and may replace or prune: the registry and the SKF Cloud catalog. */
const isManagedSource = (source) => source === 'registry' || source === 'catalog';
const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// SKILL_FORGE_ROOT is an internal/test override so mutator tests can isolate
// registry + inventory without touching the developer checkout.
const REPO_ROOT = process.env.SKILL_FORGE_ROOT
  ? path.resolve(process.env.SKILL_FORGE_ROOT)
  : path.join(__dirname, '..');
const REGISTRY_PATH = path.join(REPO_ROOT, 'registry.json');
const REGISTRY_LOCK_PATH = path.join(REPO_ROOT, 'registry-lock.json');
const SCOPE_PRIORITY = ['custom'];
const ARTIFACT_TYPES = ['skills', 'agents', 'subagents', 'hooks'];
const TOOL_LABELS = {
  codex: 'Codex',
  'copilot-cli': 'Copilot CLI',
  'claude-code': 'Claude Code',
  grok: 'Grok'
};
const ARTIFACT_TYPE_ALIASES = {
  skill: 'skills',
  skills: 'skills',
  agent: 'agents',
  agents: 'agents',
  subagent: 'subagents',
  subagents: 'subagents',
  hook: 'hooks',
  hooks: 'hooks'
};
const SKILL_NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
// Present as the invoked bin name; default to the short alias for hints.
const CLI_NAME = ['skill-forge', 'skf'].includes(path.basename(process.argv[1] || ''))
  ? path.basename(process.argv[1])
  : 'skf';
const PROJECT_MANIFEST_NAME = 'skill-forge.json';
const PROJECT_LOCK_NAME = 'skill-forge.lock.json';
// The local overlay: extra registry skills for one checkout, never committed (see
// readOverlayManifest). Its own lock, and a per-work-tree block in info/exclude.
const PROJECT_OVERLAY_NAME = 'skill-forge.local.json';
const PROJECT_OVERLAY_LOCK_NAME = 'skill-forge.local.lock.json';
const OVERLAY_EXCLUDE_START = '# >>> skill-forge overlay';
const OVERLAY_EXCLUDE_END = '# <<< skill-forge overlay';
// Tools no longer choose where skills land: every profile materializes them once
// into the neutral directory. A *shim* is the one leftover accommodation — a
// symlink at the path a tool insists on reading. A tool with no shim needs no
// entry at all, and a shim disappears the day its tool reads the neutral path.
const PROJECT_NEUTRAL_SKILL_DIR = path.join('.agents', 'skills');
const SKILL_COMPAT_SHIMS = { 'claude-code': path.join('.claude', 'skills') };
const KNOWN_SHIMS = Object.keys(SKILL_COMPAT_SHIMS);
// "generated": "ignored" — the repo commits its manifest, lock and own skills; registry copies are
// installed locally by sync and kept out of git by one managed .gitignore block.
const GENERATED_MODES = ['committed', 'ignored'];
const GITIGNORE_BLOCK_START = '# >>> skill-forge generated >>>';
const GITIGNORE_BLOCK_END = '# <<< skill-forge generated <<<';

const program = new Command();

program
  .name(CLI_NAME)
  .description('CLI to manage skills from the skill-forge registry')
  .version('1.4.0');

function expandHome(targetPath) {
  if (!targetPath) return targetPath;
  if (targetPath === '~') return process.env.HOME;
  if (targetPath.startsWith('~/')) return path.join(process.env.HOME, targetPath.slice(2));
  return targetPath;
}

async function readRegistry() {
  return fs.readJson(REGISTRY_PATH);
}

async function writeRegistry(registry) {
  await fs.writeJson(REGISTRY_PATH, registry, { spaces: 2 });
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const REQUIRES_MAX = 60;
// Same rule as the Site catalog (skill-forge-site scripts/catalog-lib.mjs PATTERNS.REQUIRES): plain words, at most 60
// characters, so a value validate passes never fails the next catalog refresh.
const REQUIRES_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9 .&+'()-]{0,58}[A-Za-z0-9.)])?$/;
const REQUIRES_RULE = `1 to ${REQUIRES_MAX} characters of letters, digits, spaces and . & + ' ( ) -, starting with a letter or digit`;

function isValidRequires(value) {
  return typeof value === 'string' && REQUIRES_PATTERN.test(value);
}

// Skills to load with this one (docs/DESIGN.md, 2026-12-21): registry names, at most LOAD_WITH_MAX.
const LOAD_WITH_MAX = 5;

function splitTags(value) {
  return value.split(',').map((tag) => tag.trim()).filter(Boolean);
}

function toSkillSummary(skill) {
  return {
    name: skill.name,
    version: skill.version,
    scope: skill.scope,
    tags: skill.tags || [],
    requires: skill.requires,
    loadWith: skill.loadWith,
    installable: skill.installable,
    path: skill.path
  };
}

async function readSkillDescription(skill) {
  const body = await fs.readFile(path.join(REPO_ROOT, skill.path, 'SKILL.md'), 'utf8').catch(() => '');
  const frontmatter = parseFrontmatter(body) || {};
  return frontmatter.description || '';
}

function parseFileAssignment(raw) {
  const eq = raw.indexOf('=');
  if (eq <= 0 || eq === raw.length - 1) {
    throw new Error(`Invalid --file "${raw}"; expected <relative-path>=<local-source-path>.`);
  }
  const relPath = canonicalizeSkillRelPath(assertSafeRelativePath(raw.slice(0, eq), '--file path'));
  const localPath = raw.slice(eq + 1);
  return { relPath, localPath };
}

async function assertLocalSourceFile(relPath, localPath, destPath) {
  const stat = await fs.stat(localPath).catch(() => null);
  if (!stat) throw new Error(`--file "${relPath}=${localPath}": local source not found.`);
  if (!stat.isFile()) throw new Error(`--file "${relPath}=${localPath}": local source must be a regular file.`);
  // Copying a file onto itself throws from fs.copy mid-mutation, which reports partial: true
  // for what is really a bad argument. Caught here, nothing has been written yet.
  if (destPath && path.resolve(localPath) === path.resolve(destPath)) {
    throw new Error(`--file "${relPath}=${localPath}": local source is the skill's own "${relPath}"; drop the flag (it is already in place).`);
  }
}

async function pruneEmptyParents(dir, skillDir) {
  let current = dir;
  while (current !== skillDir) {
    const entries = await fs.readdir(current).catch(() => null);
    if (!entries || entries.length > 0) break;
    await fs.remove(current);
    current = path.dirname(current);
  }
}

function assertPathWithinInventorySkills(relPath) {
  return assertPathWithinInventorySkillsAt(relPath, REPO_ROOT);
}

function printSkillError(options, message, extra = {}) {
  if (options?.json) {
    console.log(JSON.stringify({ error: message, ...extra }, null, 2));
  } else {
    console.error(chalk.red(message));
  }
  process.exitCode = 1;
}

function skillKey(skill) {
  if (skill.scope === 'custom') return skill.name;
  return `${skill.scope}/${skill.name}`;
}

function artifactKey(artifact, type) {
  if (type === 'skills') return skillKey(artifact);
  return artifact.name;
}

function sortSkills(skills) {
  return [...skills].sort((a, b) => {
    const aPriority = SCOPE_PRIORITY.includes(a.scope) ? SCOPE_PRIORITY.indexOf(a.scope) : SCOPE_PRIORITY.length;
    const bPriority = SCOPE_PRIORITY.includes(b.scope) ? SCOPE_PRIORITY.indexOf(b.scope) : SCOPE_PRIORITY.length;
    const scopeDiff = aPriority - bPriority;
    return scopeDiff || a.name.localeCompare(b.name);
  });
}

function getSkillEntries(registry, { installableOnly = false } = {}) {
  return sortSkills(registry.skills.filter((skill) => {
    if (installableOnly && !skill.installable) return false;
    return true;
  }));
}

function resolveSkill(registry, requested) {
  const skills = registry.skills;
  const scoped = requested.includes('/');

  if (scoped) {
    const [scope, name, extra] = requested.split('/');
    // An official skill's full name, skill-forge/<name>, means the same as its short name.
    const match = !extra && (scope === 'custom' || scope === OFFICIAL_NAMESPACE)
      ? skills.find((skill) => skill.scope === 'custom' && skill.name === name)
      : skills.find((skill) => skillKey(skill) === requested);
    return { skill: match, ambiguous: false };
  }

  const matches = sortSkills(skills.filter((skill) => skill.name === requested));
  return {
    skill: matches[0],
    ambiguous: matches.length > 1,
    matches
  };
}

function parseFrontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) return null;

  const data = {};
  const lines = match[1].split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const simple = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!simple) continue;

    const [, key, rawValue] = simple;
    if (rawValue === '>') {
      const folded = [];
      for (let next = index + 1; next < lines.length; next += 1) {
        if (!/^\s+/.test(lines[next])) break;
        folded.push(lines[next].trim());
      }
      data[key] = folded.join(' ');
    } else {
      data[key] = rawValue.replace(/^['"]|['"]$/g, '');
    }
  }

  return data;
}

async function listFilesRecursive(rootDir) {
  const files = [];

  async function walk(currentDir) {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
  }

  await walk(rootDir);
  return files;
}

async function hashFile(filePath) {
  const bytes = await fs.readFile(filePath);
  return `sha256-${crypto.createHash('sha256').update(bytes).digest('base64')}`;
}

async function hashTree(absolutePath) {
  const stat = await fs.stat(absolutePath);
  const files = {};

  if (stat.isDirectory()) {
    for (const filePath of await listFilesRecursive(absolutePath)) {
      const relativeFile = path.relative(absolutePath, filePath);
      files[relativeFile] = await hashFile(filePath);
    }
  } else {
    files[path.basename(absolutePath)] = await hashFile(absolutePath);
  }

  const treeInput = Object.entries(files)
    .map(([file, hash]) => `${file}\0${hash}`)
    .join('\n');
  const integrity = `sha256-${crypto.createHash('sha256').update(treeInput).digest('base64')}`;
  return { files, integrity };
}

async function buildPackageEntry(artifact) {
  const { files, integrity } = await hashTree(path.join(REPO_ROOT, artifact.path));

  const entry = {
    name: artifact.name,
    version: artifact.version,
    type: artifact.type,
    scope: artifact.scope,
    installable: artifact.installable,
    runtimeTarget: artifact.runtimeTarget,
    integrity,
    files
  };
  if (artifact.sourceOnly === true) entry.sourceOnly = true;
  return entry;
}

async function hashBytes(bytes) {
  return `sha256-${crypto.createHash('sha256').update(bytes).digest('base64')}`;
}

async function buildLock(registry) {
  const packages = {
    '': {
      name: registry.name,
      version: registry.version
    }
  };

  for (const skill of sortSkills(registry.skills)) {
    packages[skill.path] = await buildPackageEntry(skill);
  }

  for (const artifact of [
    ...(registry.managedAgents || []),
    ...(registry.managedSubagents || []),
    ...(registry.managedHooks || [])
  ]) {
    const absolutePath = path.join(REPO_ROOT, artifact.path);
    const stat = await fs.stat(absolutePath);
    const packagePath = stat.isDirectory() ? artifact.path : path.dirname(artifact.path);
    packages[packagePath] = await buildPackageEntry(artifact);
  }

  // A variant has no directory of its own (it composes existing files), so it is locked by
  // what a consumer receives: the rendered blocks.
  for (const variant of registry.instructionVariants || []) {
    const rendered = await renderInstructionVariant(variant);
    const files = { 'AGENTS.md': await hashBytes(rendered.agents) };
    if (rendered.claude !== null) files['CLAUDE.md'] = await hashBytes(rendered.claude);
    const treeInput = Object.entries(files).map(([file, hash]) => `${file}\0${hash}`).join('\n');
    packages[`instructions:${variant.name}`] = {
      name: variant.name,
      version: variant.version,
      type: 'instructions',
      integrity: await hashBytes(treeInput),
      files
    };
  }

  // An opt-in rule is locked by the text a consumer receives, like a variant; a core rule by its
  // marked text in each variant that holds it.
  for (const rule of registryRules(registry)) {
    const files = {};
    if (rule.file) {
      files[path.basename(rule.file)] = await hashBytes(await renderOptInRule(rule));
    } else {
      for (const variantName of rule.in || []) {
        const variant = getInstructionVariant(registry, variantName);
        const section = variant ? (await variantRuleSections(variant)).find((entry) => entry.name === rule.name) : null;
        if (section) files[variantName] = await hashBytes(section.text);
      }
    }
    packages[`rule:${rule.name}`] = {
      name: rule.name,
      version: rule.version,
      type: 'rule',
      integrity: await hashBytes(Object.entries(files).map(([file, hash]) => `${file}\0${hash}`).join('\n')),
      files
    };
  }

  return {
    name: registry.name,
    version: registry.version,
    lockfileVersion: 1,
    requires: true,
    packages
  };
}

/**
 * Writes registry-lock.json and, in a git checkout of the registry, registry-versions.json (spec #145).
 * `strict` (the lock command) refuses to write either when the history cannot be read; the skill
 * mutators write the lock and warn, so validate reports the index.
 */
async function writeLock({ silent = false, strict = false, base = null } = {}) {
  const registry = await readRegistry();
  const history = historyState(REPO_ROOT, base);
  const unreadable = history.kind === 'shallow' || history.kind === 'nobase'
    ? `version index: cannot read the base branch's history (${history.kind === 'shallow' ? 'shallow clone' : 'no base branch'}); run \`${history.fix}\``
    : null;
  const lock = await buildLock(registry);
  const index = history.kind === 'ok' ? buildVersionIndex(REPO_ROOT, registry, history) : null;
  await fs.writeJson(REGISTRY_LOCK_PATH, lock, { spaces: 2 });
  if (index) await fs.writeJson(versionIndexPath(REPO_ROOT), index, { spaces: 2 });
  if (!silent) {
    console.log(chalk.green(`Wrote ${path.relative(process.cwd(), REGISTRY_LOCK_PATH)}`));
    if (index) console.log(chalk.green(`Wrote ${path.relative(process.cwd(), versionIndexPath(REPO_ROOT))} (base ${history.base})`));
  }
  if (unreadable && strict) throw new Error(`${unreadable}. ${path.basename(REGISTRY_LOCK_PATH)} was written; ${VERSION_INDEX_NAME} was not updated`);
  if (unreadable) console.error(chalk.yellow(`Warning: ${unreadable}; ${VERSION_INDEX_NAME} was not updated.`));
}

const SKILL_TEXT_EXTENSIONS = new Set(['.md', '.mjs', '.js', '.cjs', '.json', '.sh', '.txt', '.yaml', '.yml']);
const ABSOLUTE_HOME_PATH = /\/(?:Users|home)\/[A-Za-z0-9._-]+\//;
const VENDOR_TOOL_DIRS = 'agents|claude|codex|copilot|grok';

/**
 * A verification status is a fact about the authoring session, not about the
 * mechanism a skill teaches. It is true on one machine on one day, it goes stale
 * with the next probe, and nothing updates it - while a reader who matches the
 * stated case skips the check the surrounding rule exists to require. Dated
 * *evidence* for a mechanism is a different thing and stays welcome.
 */
/**
 * The authoring machine's account name has no meaning in a repo that vendors the
 * skill, and it is usually a fragment of a real path or filename that leaked into
 * an example. Best-effort by nature: it can only catch the author's own name, so a
 * different contributor's leak passes here and must be caught in review.
 * Skipped for generic build-account names, which would match ordinary prose.
 */
const GENERIC_ACCOUNT_NAMES = new Set(['root', 'admin', 'administrator', 'user', 'test', 'dev', 'build', 'builder', 'runner', 'ubuntu', 'debian', 'ci', 'node', 'app']);

function currentAccountNamePattern() {
  const name = (os.userInfo().username || '').trim();
  if (name.length < 3 || GENERIC_ACCOUNT_NAMES.has(name.toLowerCase())) return null;
  return new RegExp(`\\b${escapeRegExp(name)}\\b`, 'i');
}

const VERIFICATION_STATUS = /\b(?:untested|not yet tested|at the time of writing|as of (?:now|today)|currently (?:untested|unsupported|unverified))\b/i;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function listSkillTextFiles(dir) {
  const out = [];
  const walk = async (current) => {
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (SKILL_TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) out.push(full);
    }
  };
  await walk(dir);
  return out;
}

/**
 * Skills are vendored into whichever profile declares them, so a path naming a
 * particular home directory or a particular vendor location is wrong for every
 * consumer that does not happen to match it. Observed 2026-09-03: product-parity
 * documented its own harness as `~/.agents/skills/product-parity/scripts/...`;
 * moving the skill from the $HOME profile to a project profile broke all three
 * documented commands, silently, in the only repo that ran them.
 */
async function findHardcodedSkillPaths(skillName, skillDir) {
  const selfVendorPath = new RegExp(`\\.(?:${VENDOR_TOOL_DIRS})/skills/${escapeRegExp(skillName)}(?![A-Za-z0-9_-])`);
  const accountName = currentAccountNamePattern();
  const findings = [];
  for (const file of await listSkillTextFiles(skillDir)) {
    const rel = path.relative(REPO_ROOT, file);
    const lines = (await fs.readFile(file, 'utf8')).split('\n');
    lines.forEach((line, index) => {
      const at = `${rel}:${index + 1}`;
      if (ABSOLUTE_HOME_PATH.test(line)) {
        findings.push(`${at} hardcodes an absolute home path; use "~" or a placeholder`);
      }
      if (selfVendorPath.test(line)) {
        findings.push(`${at} hardcodes this skill's own vendor location; resolve it from where the skill was loaded`);
      }
      if (accountName && accountName.test(line)) {
        findings.push(`${at} contains this machine's account name; use a neutral placeholder`);
      }
      if (VERIFICATION_STATUS.test(line)) {
        findings.push(`${at} states a verification status that goes stale; give the mechanism and tell the reader to check, or drop it`);
      }
    });
  }
  return findings;
}

function reportValidationError(errors, message) {
  errors.push(message);
}

/**
 * `strictHistory` (the validate command): an unreadable history (shallow clone, no base) is an error. The skill mutators
 * pass false, so there it is a warning and the explicit validate, or CI, reports it.
 */
async function validateRegistry({ strictHistory = false } = {}) {
  const errors = [];
  const warnings = [];
  const registry = await readRegistry();

  if (!registry.name) reportValidationError(errors, 'registry.json missing name');
  if (!registry.version) reportValidationError(errors, 'registry.json missing version');
  if (!Array.isArray(registry.skills)) reportValidationError(errors, 'registry.json missing skills array');
  if (!Array.isArray(registry.managedAgents)) reportValidationError(errors, 'registry.json missing managedAgents array');
  if (registry.managedSubagents && !Array.isArray(registry.managedSubagents)) {
    reportValidationError(errors, 'registry.json managedSubagents must be an array');
  }

  const skillKeys = new Set();
  const names = new Map();

  for (const skill of registry.skills || []) {
    const key = skillKey(skill);
    if (skillKeys.has(key)) reportValidationError(errors, `duplicate skill key ${key}`);
    skillKeys.add(key);
    names.set(skill.name, [...(names.get(skill.name) || []), key]);
    // Projects declare these third-party skills by short name, and the registry wins every name it has.
    if (IMPORT_SHORT_NAMES.has(skill.name)) {
      reportValidationError(errors, `${key} takes the short name of a third-party skill in the SKF Cloud catalog, which keeps it for good; choose another name`);
    }

    if (!skill.name) reportValidationError(errors, `skill at ${skill.path} missing name`);
    if (!skill.version) reportValidationError(errors, `${key} missing version`);
    if (!skill.scope) reportValidationError(errors, `${key} missing scope`);
    if (!skill.path) reportValidationError(errors, `${key} missing path`);
    if (!Object.prototype.hasOwnProperty.call(skill, 'installable')) reportValidationError(errors, `${key} missing installable`);
    // No runtimeTarget requirement: skills propagate by `sync` into a profile's own
    // directories, never to a per-tool global path. Agents/subagents/hooks still need one.

    const skillFile = path.join(REPO_ROOT, skill.path || '', 'SKILL.md');
    if (!await fs.pathExists(skillFile)) {
      reportValidationError(errors, `${key} missing SKILL.md at ${skill.path}`);
      continue;
    }

    const frontmatter = parseFrontmatter(await fs.readFile(skillFile, 'utf8'));
    if (!frontmatter) {
      reportValidationError(errors, `${key} missing YAML frontmatter`);
      continue;
    }
    for (const field of ['name', 'description']) {
      if (!frontmatter[field]) reportValidationError(errors, `${key} frontmatter missing ${field}`);
    }
    if (frontmatter.name && frontmatter.name !== skill.name) {
      reportValidationError(errors, `${key} frontmatter name ${frontmatter.name} does not match registry name`);
    }
    if (frontmatter.version) {
      reportValidationError(errors, `${key} frontmatter must not include version; keep versions in registry.json`);
    }

    for (const finding of await findHardcodedSkillPaths(skill.name, path.join(REPO_ROOT, skill.path))) {
      reportValidationError(errors, `${key} ${finding}`);
    }

    // A product or connector the skill needs to work (docs/DESIGN.md, 2026-12-14); general skills leave it out.
    if (skill.requires !== undefined && !isValidRequires(skill.requires)) {
      reportValidationError(errors, `${key} requires must be ${REQUIRES_RULE}, such as "Briefed connector"`);
    }

    // Skills to load with this one (docs/DESIGN.md, 2026-12-21): other installable registry skills, or a name the
    // registry lacks, which SKF Cloud resolves from its catalog (a third-party skill, spec #190); no repeats.
    if (skill.loadWith !== undefined) {
      const list = skill.loadWith;
      if (!Array.isArray(list) || list.length === 0 || list.length > LOAD_WITH_MAX || !list.every((n) => typeof n === 'string')) {
        reportValidationError(errors, `${key} loadWith must be a list of 1 to ${LOAD_WITH_MAX} skill names`);
      } else {
        const skills = new Map((registry.skills || []).map((s) => [s.name, s]));
        for (const other of list) {
          const target = skills.get(other);
          if (other === skill.name) reportValidationError(errors, `${key} loadWith names the skill itself`);
          else if (!target && !SKILL_NAME_PATTERN.test(other)) reportValidationError(errors, `${key} loadWith names ${other}, which is not a skill name`);
          else if (!target) {
            // A third-party skill from the SKF Cloud catalog; a misspelt name would be dropped there, so say so.
            warnings.push(`${key} loadWith names ${other}, which is not in this registry: SKF Cloud loads it only while it is a live catalog skill`);
          }
          else if (target.installable === false || (target.tags || []).includes('retired')) {
            reportValidationError(errors, `${key} loadWith names ${other}, which is retired or not installable`);
          }
        }
        if (new Set(list).size !== list.length) reportValidationError(errors, `${key} loadWith lists a skill twice`);
      }
    }

    // Third-party skills (docs/DESIGN.md, 2026-11-30): provenance and licence travel with the copy.
    if (skill.upstream !== undefined) {
      const upstream = skill.upstream;
      if (!upstream || typeof upstream !== 'object' || Array.isArray(upstream)) {
        reportValidationError(errors, `${key} upstream must be an object`);
      } else {
        for (const field of ['source', 'license']) {
          if (typeof upstream[field] !== 'string' || !upstream[field].trim()) reportValidationError(errors, `${key} upstream missing ${field}`);
        }
        if (typeof upstream.source === 'string' && upstream.source.startsWith('github:') && !/^[0-9a-f]{40}$/.test(upstream.commit || '')) {
          reportValidationError(errors, `${key} upstream from github: needs a 40-character commit`);
        }
        const licenseFiles = ['LICENSE', 'LICENSE.txt', 'LICENSE.md'];
        const hasLicense = (await Promise.all(licenseFiles.map((f) => fs.pathExists(path.join(REPO_ROOT, skill.path, f))))).some(Boolean);
        if (!hasLicense) reportValidationError(errors, `${key} upstream skill needs its LICENSE file in ${skill.path}`);
      }
    }
  }

  for (const [name, keys] of names.entries()) {
    if (keys.length > 1) warnings.push(`${name} exists in multiple scopes: ${keys.join(', ')}`);
  }

  // Sources skill-forge-import may search and import from (docs/DESIGN.md, 2026-11-30).
  if (registry.trustedSources !== undefined) {
    if (!Array.isArray(registry.trustedSources)) {
      reportValidationError(errors, 'trustedSources must be an array');
    } else {
      const seen = new Set();
      registry.trustedSources.forEach((entry, i) => {
        const source = entry && typeof entry === 'object' ? entry.source : undefined;
        if (typeof source !== 'string' || !/^(github:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+|https:\/\/\S+)$/.test(source)) {
          reportValidationError(errors, `trustedSources[${i}] source must be github:<owner>/<repo> or an https:// URL`);
          return;
        }
        if (seen.has(source)) reportValidationError(errors, `trustedSources lists ${source} twice`);
        seen.add(source);
      });
    }
  }

  for (const artifact of [
    ...(registry.managedAgents || []),
    ...(registry.managedSubagents || []),
    ...(registry.managedHooks || [])
  ]) {
    for (const field of ['name', 'version', 'path']) {
      if (!artifact[field]) reportValidationError(errors, `managed artifact missing ${field}`);
    }
    if (!artifact.sourceOnly && !artifact.runtimeTarget) {
      reportValidationError(errors, `${artifact.name} missing runtimeTarget`);
    }
    if (artifact.path && !await fs.pathExists(path.join(REPO_ROOT, artifact.path))) {
      reportValidationError(errors, `${artifact.name} missing file at ${artifact.path}`);
    }
  }

  await validateInstructionVariants(registry, errors);
  await validateOptInRules(registry, errors);
  await validateRules(registry, errors);

  const showcaseSkills = new Set((registry.skills || []).filter((skill) => skill.type === 'skill' && skill.installable !== false).map((skill) => skill.name));
  for (const error of validateShowcases(REPO_ROOT, showcaseSkills)) reportValidationError(errors, error);

  const agentCore = getAgentCore(registry);
  if (agentCore) {
    const coreSource = await fs.readFile(path.join(REPO_ROOT, agentCore.path), 'utf8');
    for (const artifact of (registry.managedAgents || []).filter((entry) => !entry.sourceOnly)) {
      if (!artifact.path || !await fs.pathExists(path.join(REPO_ROOT, artifact.path))) continue;
      const composed = await composeAgentContent(registry, artifact);
      const unresolved = findUnresolvedPlaceholders(composed);
      if (unresolved.length > 0) {
        reportValidationError(errors, `${artifact.name} has unresolved placeholders: ${unresolved.map((name) => `{{${name}}}`).join(', ')}; add them to the artifact's vars in registry.json`);
      }
      const source = coreSource + await fs.readFile(path.join(REPO_ROOT, artifact.path), 'utf8');
      for (const varName of Object.keys(artifact.vars || {})) {
        if (!source.includes(`{{${varName}}}`)) warnings.push(`${artifact.name} defines unused var ${varName}`);
      }
    }
  }

  if (registry.profiles !== undefined) {
    if (typeof registry.profiles !== 'object' || Array.isArray(registry.profiles)) {
      reportValidationError(errors, 'registry.json profiles must be an object of profile name -> { skill: range }');
    } else {
      for (const [profileName, entries] of Object.entries(registry.profiles)) {
        if (typeof entries !== 'object' || Array.isArray(entries)) {
          reportValidationError(errors, `profile "${profileName}" must map skill names to ranges`);
          continue;
        }
        for (const [name, range] of Object.entries(entries)) {
          const { skill } = resolveSkill(registry, name);
          if (!skill || !skill.installable) {
            reportValidationError(errors, `profile "${profileName}" references unknown or non-installable skill "${name}"`);
          }
          if (typeof range !== 'string' || !RANGE_PATTERN.test(range)) {
            reportValidationError(errors, `profile "${profileName}" skill "${name}" has invalid range "${range}"`);
          }
        }
      }
    }
  }

  if (await fs.pathExists(REGISTRY_LOCK_PATH)) {
    // A file reported missing above makes the rebuild throw; report that instead of crashing.
    let expected = null;
    try {
      expected = JSON.stringify(await buildLock(registry), null, 2);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      reportValidationError(errors, `registry-lock.json cannot be rebuilt: ${error.message}`);
    }
    const actual = JSON.stringify(await fs.readJson(REGISTRY_LOCK_PATH), null, 2);
    if (expected !== null && expected !== actual) reportValidationError(errors, 'registry-lock.json is stale; run `skill-forge lock`');
  }

  await validateVersionIndex(registry, errors, warnings, strictHistory);

  return { errors, warnings };
}

/** The version index and the immutability of published versions (spec #145, section 3). */
async function validateVersionIndex(registry, errors, warnings, strictHistory) {
  const history = historyState(REPO_ROOT);
  // A copy outside git (a fixture, an unpacked tarball) has no history to index: nothing to check.
  if (history.kind === 'none') return;
  if (history.kind !== 'ok') {
    const message = `version index: not checked (${history.kind === 'shallow' ? 'shallow clone' : 'no base branch'}; ${history.fix})`;
    if (strictHistory) reportValidationError(errors, message);
    else warnings.push(message);
    return;
  }
  const readLock = lockReader(REPO_ROOT);
  let lock = null;
  try {
    lock = await buildLock(registry);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (lock) for (const message of changedWithoutBump(lock, history, readLock)) reportValidationError(errors, message);
  const file = versionIndexPath(REPO_ROOT);
  if (!await fs.pathExists(file)) {
    reportValidationError(errors, `${VERSION_INDEX_NAME} is missing; run \`skill-forge lock\``);
    return;
  }
  let index = null;
  try {
    index = await fs.readJson(file);
  } catch (error) {
    reportValidationError(errors, `${VERSION_INDEX_NAME} is not JSON: ${error.message}`);
    return;
  }
  for (const message of checkVersionIndex(REPO_ROOT, registry, index, history, readLock)) reportValidationError(errors, message);
}

async function diffArtifact(artifact, label) {
  if (!artifact.runtimeTarget) return { status: 'skip', label, reason: 'no runtime target' };

  const registry = await readRegistry();
  const sourcePath = path.join(REPO_ROOT, artifact.path);
  const targetPath = expandHome(artifact.runtimeTarget);
  if (!await fs.pathExists(targetPath)) return { status: 'missing', label, targetPath };

  if (artifact.type === 'agents') {
    const sourceContent = await composeAgentContent(registry, artifact);
    const targetContent = await fs.readFile(targetPath);
    const sourceIntegrity = await hashBytes(sourceContent);
    const targetIntegrity = await hashBytes(targetContent);
    return {
      status: sourceIntegrity === targetIntegrity ? 'clean' : 'diff',
      label,
      targetPath,
      sourceIntegrity,
      targetIntegrity
    };
  }

  const sourceEntry = await buildPackageEntry({ ...artifact, runtimeTarget: null });
  const targetEntry = await buildPackageEntry({
    ...artifact,
    path: path.relative(REPO_ROOT, targetPath),
    runtimeTarget: null
  });

  return {
    status: sourceEntry.integrity === targetEntry.integrity ? 'clean' : 'diff',
    label,
    targetPath,
    sourceIntegrity: sourceEntry.integrity,
    targetIntegrity: targetEntry.integrity
  };
}

function printDiffResult(result) {
  if (result.status === 'skip') {
    console.log(chalk.gray(`- ${result.label}: skipped (${result.reason})`));
  } else if (result.status === 'clean') {
    console.log(chalk.green(`- ${result.label}: clean`));
  } else if (result.status === 'missing') {
    console.log(chalk.yellow(`- ${result.label}: missing ${result.targetPath}`));
  } else {
    console.log(chalk.yellow(`- ${result.label}: differs`));
    console.log(chalk.gray(`  source ${result.sourceIntegrity}`));
    console.log(chalk.gray(`  target ${result.targetIntegrity}`));
  }
}

function getArtifactsByType(registry, type) {
  if (type === 'skills') return getSkillEntries(registry, { installableOnly: true });
  if (type === 'agents') return (registry.managedAgents || []).filter((artifact) => !artifact.sourceOnly);
  if (type === 'subagents') return registry.managedSubagents || [];
  if (type === 'hooks') return registry.managedHooks || [];
  return [];
}

function getToolChoices(registry) {
  const seen = new Set();
  const choices = [];

  if ((registry.skills || []).some((skill) => skill.installable)) {
    seen.add('codex');
    choices.push({
      name: TOOL_LABELS.codex,
      value: 'codex'
    });
  }

  for (const artifact of [
    ...(registry.managedAgents || []),
    ...(registry.managedSubagents || []),
    ...(registry.managedHooks || [])
  ].filter((entry) => entry.runtimeTarget)) {
    if (seen.has(artifact.scope)) continue;
    seen.add(artifact.scope);
    choices.push({
      name: TOOL_LABELS[artifact.scope] || artifact.scope,
      value: artifact.scope
    });
  }

  return choices;
}

function normalizeArtifactType(type) {
  return ARTIFACT_TYPE_ALIASES[type] || type;
}

function filterArtifactsForTarget(type, artifacts, target) {
  if (type === 'skills') {
    return artifacts;
  }
  return artifacts.filter((artifact) => artifact.scope === target);
}

function resolveArtifactFromList(type, artifacts, requested) {
  if (type === 'skills') {
    const resolved = resolveSkill({ skills: artifacts }, requested);
    return {
      artifact: resolved.skill,
      ambiguous: resolved.ambiguous,
      matches: resolved.matches
    };
  }

  const matches = artifacts.filter((artifact) => artifact.name === requested || artifactKey(artifact, type) === requested);
  return {
    artifact: matches[0],
    ambiguous: matches.length > 1,
    matches
  };
}

function getAvailableArtifactTypes(registry, target) {
  return ARTIFACT_TYPES.filter((type) => filterArtifactsForTarget(type, getArtifactsByType(registry, type), target).length > 0);
}

async function chooseTool(registry, providedTarget) {
  const choices = getToolChoices(registry);
  if (providedTarget) {
    const targets = choices.map((choice) => choice.value);
    if (!targets.includes(providedTarget)) {
      throw new Error(`Unsupported target "${providedTarget}". Use one of: ${targets.join(', ')}`);
    }
    return providedTarget;
  }

  requireInteractive('Select a target tool', 'pass --target <tool>');
  const answer = await inquirer.prompt([
    {
      type: 'list',
      name: 'target',
      message: 'Select target tool:',
      choices
    }
  ]);
  return answer.target;
}

/**
 * Fail fast instead of letting inquirer open a prompt on closed stdin, which
 * surfaces as an unrelated ERR_USE_AFTER_CLOSE stack.
 */
function requireInteractive(what, hint) {
  if (!process.stdin.isTTY) {
    throw new Error(`${what} needs a terminal; ${hint} for non-interactive use.`);
  }
}

async function chooseArtifactType(providedType, availableTypes = ARTIFACT_TYPES) {
  if (providedType) {
    const type = normalizeArtifactType(providedType);
    if (!ARTIFACT_TYPES.includes(type)) {
      throw new Error(`Unsupported artifact type "${providedType}". Use one of: skill, agent, subagent, hook.`);
    }
    if (!availableTypes.includes(type)) {
      throw new Error(`No ${type} artifacts are available for the selected target.`);
    }
    return type;
  }

  requireInteractive('Selecting a category', 'pass --type <skill|agent|subagent|hook>');
  const answer = await inquirer.prompt([
    {
      type: 'list',
      name: 'type',
      message: 'Select category to install:',
      choices: [
        { name: 'Skills', value: 'skills' },
        { name: 'Agents', value: 'agents' },
        { name: 'Subagents', value: 'subagents' },
        { name: 'Hooks', value: 'hooks' }
      ].filter((choice) => availableTypes.includes(choice.value))
    }
  ]);
  return answer.type;
}

async function chooseTargetPath(defaultPath, providedPath, { yes = false } = {}) {
  if (providedPath) return providedPath;
  // Skills have no default on purpose (see defaultTargetPath), so --yes cannot
  // conjure one for them.
  if (yes && defaultPath) return defaultPath;
  requireInteractive('Choosing a target path', 'pass --path <path>');
  const answer = await inquirer.prompt([
    {
      type: 'input',
      name: 'targetPath',
      message: 'Target path:',
      default: defaultPath,
      validate: (value) => value?.trim() ? true : 'Enter a target path.'
    }
  ]);
  return answer.targetPath;
}

async function chooseArtifacts(type, artifacts, requestedName, { yes = false } = {}) {
  if (requestedName) {
    const resolved = resolveArtifactFromList(type, artifacts, requestedName);
    if (!resolved.artifact) throw new Error(`${type} artifact "${requestedName}" not found.`);
    if (resolved.ambiguous) {
      console.log(chalk.yellow(`> Multiple artifacts named "${requestedName}" found; using ${artifactKey(resolved.artifact, type)}.`));
      console.log(chalk.gray(`> Use one of ${resolved.matches.map((artifact) => artifactKey(artifact, type)).join(' or ')} to be explicit.`));
    }
    return [resolved.artifact];
  }

  if (yes) return artifacts;
  requireInteractive(`Selecting ${type} to install`, 'name the artifact as an argument');
  const answer = await inquirer.prompt([
    {
      type: 'checkbox',
      name: 'selected',
      message: `Select ${type} to install:`,
      choices: artifacts.map((artifact) => ({
        name: `${artifactKey(artifact, type)} (v${artifact.version})`,
        value: artifactKey(artifact, type)
      })),
      validate: (selected) => selected.length < 1 ? 'You must choose at least one artifact.' : true
    }
  ]);

  return answer.selected.map((selected) => resolveArtifactFromList(type, artifacts, selected).artifact);
}

function defaultTargetPath(type, artifacts) {
  // Skills get no global default: writing outside a project profile must be a
  // deliberate, explicitly typed path.
  if (type === 'skills') return undefined;
  return artifacts[0]?.runtimeTarget;
}

function destinationForArtifact(type, artifact, targetPath) {
  const expanded = expandHome(targetPath);
  if (type === 'skills') return path.join(expanded, artifact.name);
  return expanded;
}

function getAgentCore(registry) {
  return (registry.managedAgents || []).find((artifact) => artifact.sourceOnly && artifact.name === 'agents-core');
}

const PLACEHOLDER_PATTERN = /\{\{([a-z0-9_]+)\}\}/g;

function substituteVars(content, vars = {}) {
  let result = content;
  for (const [key, value] of Object.entries(vars)) {
    result = result.replaceAll(`{{${key}}}`, value);
  }
  return result;
}

function findUnresolvedPlaceholders(content) {
  return [...new Set([...content.matchAll(PLACEHOLDER_PATTERN)].map((match) => match[1]))];
}

async function composeAgentContent(registry, artifact) {
  const core = getAgentCore(registry);
  if (!core) throw new Error('Missing source-only agents-core artifact.');

  const corePath = path.join(REPO_ROOT, core.path);
  const overlayPath = path.join(REPO_ROOT, artifact.path);
  const coreContent = await fs.readFile(corePath, 'utf8');
  const overlayContent = await fs.readFile(overlayPath, 'utf8');
  const composed = `${coreContent.trimEnd()}\n\n---\n\n${overlayContent.trimEnd()}\n`;
  return substituteVars(composed, artifact.vars);
}

// --- Instruction variants (project-delivered agent instructions) ---

function getInstructionVariant(registry, name) {
  return (registry.instructionVariants || []).find((variant) => variant.name === name) ?? null;
}

/**
 * The variant's source as the registry locks it: `agents` for AGENTS.md, `claude` (or null) for
 * CLAUDE.md, core-rule markers included (docs/RULES.md). What a consumer receives is this text
 * through composeVariant.
 */
async function renderInstructionVariant(variant) {
  const render = async (relPath) => substituteVars(await fs.readFile(path.join(REPO_ROOT, relPath), 'utf8'), variant.vars).trimEnd();
  return {
    agents: await render(variant.core),
    claude: variant.claude ? await render(variant.claude) : null
  };
}

/** The rendered variant without its marker lines and without the core rules `isOn` turns off; '' parts become null. */
function composeVariant(rendered, isOn) {
  const part = (text) => {
    if (text === null) return null;
    // Malformed markers throw here, before a cut could drop the rest of the text.
    parseRuleSections(text);
    const composed = composeRuleSections(text, isOn);
    return composed === '' ? null : composed;
  };
  return { agents: part(rendered.agents), claude: part(rendered.claude) };
}

/** The core rules marked in a variant, in order, from both of its files: [{ name, text, file }]. */
async function variantRuleSections(variant) {
  const rendered = await renderInstructionVariant(variant);
  const sections = parseRuleSections(rendered.agents, variant.core).map((entry) => ({ ...entry, file: variant.core }));
  if (rendered.claude !== null) sections.push(...parseRuleSections(rendered.claude, variant.claude).map((entry) => ({ ...entry, file: variant.claude })));
  return sections;
}

// --- Rules (docs/RULES.md) ---
//
// A core rule is a marked section of an instruction variant; an opt-in rule has its own file and
// its own block in AGENTS.md. A repo switches either with instructions.rules in its manifest.
// Until the repo's rules are chosen (instructions.rulesChosen), core rules are on and opt-in rules
// off, as the variant always gave them; once chosen, exactly the rules set to true are on.

const OPT_IN_RULE_MAX_LINES = 15;
const RULE_HELP_MAX = 200;

/** Every rule: registry.json `rules`, or for a registry from before it, `optInRules`. */
function registryRules(registry) {
  if (Array.isArray(registry.rules)) return registry.rules;
  return registry.optInRules || [];
}

function getRule(registry, name) {
  return registryRules(registry).find((rule) => rule.name === name) ?? null;
}

function getOptInRule(registry, name) {
  const rule = getRule(registry, name);
  return rule?.file ? rule : null;
}

function ruleNames(registry) {
  return registryRules(registry).map((rule) => rule.name).join(', ') || 'none';
}

/**
 * A rule's state from a repo setting (true, false or undefined): on, off, or new (no setting in a
 * repo whose rules are chosen, so off until the owner decides). Without a choice, a rule with no
 * setting is what the variant gives: a core rule on, an opt-in rule off.
 */
function ruleState(rule, setting, chosen) {
  if (setting === true) return 'on';
  if (setting === false) return 'off';
  if (chosen) return 'new';
  return rule.file ? 'off' : 'on';
}

/** `instructions.rulesChosen`: true once the owner has picked this repo's rules. */
function readRulesChosen(manifest) {
  const value = isPlainObject(manifest.instructions) ? manifest.instructions.rulesChosen : undefined;
  if (value !== undefined && typeof value !== 'boolean') throw new Error(`${PROJECT_MANIFEST_NAME} "instructions.rulesChosen" must be true or false.`);
  return value === true;
}

/** The rules that are on and need `name` (registry `needs`), given each rule's state. */
function rulesNeeding(registry, name, stateOf) {
  return registryRules(registry).filter((rule) => (rule.needs || []).includes(name) && stateOf(rule) === 'on').map((rule) => rule.name);
}

/** The block body a consumer receives. */
async function renderOptInRule(rule) {
  return (await fs.readFile(path.join(REPO_ROOT, rule.file), 'utf8')).replace(/\r\n/g, '\n').trimEnd();
}

const ADOPTION_CHECKS_MAX = 10;
const ADOPTION_CONDITIONS_MAX = 5;
const ADOPTION_GLOBS_MAX = 10;
const ADOPTION_PATTERN_MAX = 200;

/**
 * A rule's `adoption` checks (spec #198): each { name, applies, adopted, fix }, where a test is 1 to 5 conditions
 * { files: 1 to 10 repo-relative globs, contains?: a case-insensitive regular expression of at most 200 characters }.
 * skf-cloud drops a malformed check; validate refuses it.
 */
function validateRuleAdoption(adoption, label, errors) {
  if (!Array.isArray(adoption) || adoption.length === 0 || adoption.length > ADOPTION_CHECKS_MAX) {
    reportValidationError(errors, `${label} adoption must list 1 to ${ADOPTION_CHECKS_MAX} checks`);
    return;
  }
  const seen = new Set();
  for (const check of adoption) {
    const where = `${label} adoption check ${isPlainObject(check) && typeof check.name === 'string' ? check.name : '(unnamed)'}`;
    if (!isPlainObject(check) || typeof check.name !== 'string' || !SKILL_NAME_PATTERN.test(check.name)) {
      reportValidationError(errors, `${where} needs a name (lowercase letters, digits and hyphens)`);
      continue;
    }
    if (seen.has(check.name)) reportValidationError(errors, `${where} is declared twice`);
    seen.add(check.name);
    if (typeof check.fix !== 'string' || check.fix.trim() === '' || /[\r\n]/.test(check.fix) || check.fix.length > RULE_HELP_MAX) {
      reportValidationError(errors, `${where} needs a one-line fix of at most ${RULE_HELP_MAX} characters`);
    }
    for (const test of ['applies', 'adopted']) {
      const conditions = check[test];
      if (!Array.isArray(conditions) || conditions.length === 0 || conditions.length > ADOPTION_CONDITIONS_MAX) {
        reportValidationError(errors, `${where} ${test} must list 1 to ${ADOPTION_CONDITIONS_MAX} conditions`);
        continue;
      }
      for (const condition of conditions) {
        const keys = isPlainObject(condition) ? Object.keys(condition) : [];
        if (!isPlainObject(condition) || keys.some((key) => key !== 'files' && key !== 'contains')) {
          reportValidationError(errors, `${where} ${test}: a condition has only files and contains`);
          continue;
        }
        const files = condition.files;
        if (!Array.isArray(files) || files.length === 0 || files.length > ADOPTION_GLOBS_MAX
          || !files.every((glob) => typeof glob === 'string' && glob !== '' && !glob.startsWith('/') && !glob.split('/').some((part) => part === '' || part === '.' || part === '..') && !/[\\#%]/.test(glob))) {
          reportValidationError(errors, `${where} ${test}: files must be 1 to ${ADOPTION_GLOBS_MAX} globs relative to the repo root`);
        }
        if (condition.contains !== undefined) {
          if (typeof condition.contains !== 'string' || condition.contains === '' || condition.contains.length > ADOPTION_PATTERN_MAX) {
            reportValidationError(errors, `${where} ${test}: contains must be a pattern of 1 to ${ADOPTION_PATTERN_MAX} characters`);
          } else {
            try {
              new RegExp(condition.contains, 'i');
            } catch (error) {
              reportValidationError(errors, `${where} ${test}: contains is not a valid regular expression (${error.message})`);
            }
          }
        }
      }
    }
  }
}

/**
 * registry.json `rules`: each entry's fields, its text (an opt-in file, or the variants' marked
 * sections, which must match the entries both ways), `needs`, and `optInRules` in step with the
 * default-off entries.
 */
async function validateRules(registry, errors) {
  if (registry.rules === undefined) return;
  if (!Array.isArray(registry.rules)) {
    reportValidationError(errors, 'registry.json rules must be an array');
    return;
  }
  const seen = new Set();
  const names = new Set(registry.rules.map((rule) => rule?.name));
  const marked = new Map();
  for (const variant of registry.instructionVariants || []) {
    if (!variant?.core || !await fs.pathExists(path.join(REPO_ROOT, variant.core))) continue;
    if (variant.claude && !await fs.pathExists(path.join(REPO_ROOT, variant.claude))) continue;
    try {
      marked.set(variant.name, await variantRuleSections(variant));
    } catch (error) {
      reportValidationError(errors, `instructions variant ${variant.name}: ${error.message}`);
      marked.set(variant.name, []);
    }
  }
  for (const rule of registry.rules) {
    const label = `rule ${rule?.name ?? '(unnamed)'}`;
    if (!isPlainObject(rule) || !rule.name || !rule.version || !rule.description || !rule.fits || !rule.skip) {
      reportValidationError(errors, `${label} needs name, version, description, fits and skip`);
      continue;
    }
    if (!SKILL_NAME_PATTERN.test(rule.name)) reportValidationError(errors, `${label} has an invalid name (lowercase letters, digits and hyphens)`);
    // An organization's own rule installs as skill-forge-org-<short name>.md (bin/skf-cloud.mjs orgRuleDest).
    if (rule.name.startsWith('org-')) reportValidationError(errors, `${label} has a name starting with "org-", which is kept for an organization's own rules`);
    if (seen.has(rule.name)) reportValidationError(errors, `${label} is declared twice`);
    seen.add(rule.name);
    if (!SEMVER_PATTERN.test(rule.version)) reportValidationError(errors, `${label} has invalid version "${rule.version}"`);
    for (const field of ['description', 'fits', 'skip']) {
      if (typeof rule[field] !== 'string' || /[\r\n]/.test(rule[field])) reportValidationError(errors, `${label} needs a one-line ${field}`);
      else if (field !== 'description' && rule[field].length > RULE_HELP_MAX) reportValidationError(errors, `${label} ${field} is ${rule[field].length} characters; at most ${RULE_HELP_MAX}`);
    }
    if (rule.needs !== undefined && (!Array.isArray(rule.needs) || rule.needs.some((name) => typeof name !== 'string'))) {
      reportValidationError(errors, `${label} needs must be a list of rule names`);
    }
    for (const name of Array.isArray(rule.needs) ? rule.needs : []) {
      if (typeof name === 'string' && (!names.has(name) || name === rule.name)) reportValidationError(errors, `${label} needs "${name}", which is not another rule`);
    }
    if (rule.coordinator !== undefined && typeof rule.coordinator !== 'boolean') reportValidationError(errors, `${label} has a non-boolean coordinator`);
    if (rule.adoption !== undefined) validateRuleAdoption(rule.adoption, label, errors);
    if (Boolean(rule.file) === Boolean(rule.in)) {
      reportValidationError(errors, `${label} needs exactly one of file (an opt-in rule) and in (the variants that mark it)`);
      continue;
    }
    if (rule.in) {
      if (!Array.isArray(rule.in) || rule.in.length === 0) {
        reportValidationError(errors, `${label} in must list the variants that mark it`);
        continue;
      }
      for (const variantName of rule.in) {
        if (!marked.has(variantName)) reportValidationError(errors, `${label} names variant "${variantName}", which the registry does not have`);
        else if (!marked.get(variantName).some((section) => section.name === rule.name)) reportValidationError(errors, `${label} is not marked in variant ${variantName}`);
      }
    }
  }
  for (const [variantName, sections] of marked) {
    for (const section of sections) {
      const rule = registry.rules.find((entry) => entry?.name === section.name);
      if (!rule) reportValidationError(errors, `instructions variant ${variantName} marks rule ${section.name}, which registry.json rules does not have`);
      else if (!Array.isArray(rule.in) || !rule.in.includes(variantName)) reportValidationError(errors, `instructions variant ${variantName} marks rule ${section.name}, whose in does not name ${variantName}`);
    }
  }
  // optInRules stays for installers from before `rules`: it must list exactly the rules with a file.
  const shape = (rule) => JSON.stringify([rule?.name, rule?.version, rule?.description, rule?.file]);
  const expected = registry.rules.filter((rule) => rule?.file).map(shape).sort();
  const actual = (Array.isArray(registry.optInRules) ? registry.optInRules : []).map(shape).sort();
  if (JSON.stringify(expected) !== JSON.stringify(actual)) {
    reportValidationError(errors, 'registry.json optInRules must list exactly the rules that have a file (same name, version, description and file)');
  }
}

async function validateOptInRules(registry, errors) {
  if (registry.optInRules === undefined) return;
  if (!Array.isArray(registry.optInRules)) {
    reportValidationError(errors, 'registry.json optInRules must be an array');
    return;
  }
  const seen = new Set();
  for (const rule of registry.optInRules) {
    const label = `opt-in rule ${rule?.name ?? '(unnamed)'}`;
    if (!isPlainObject(rule) || !rule.name || !rule.version || !rule.description || !rule.file) {
      reportValidationError(errors, `${label} needs name, version, description and file`);
      continue;
    }
    if (!SKILL_NAME_PATTERN.test(rule.name)) reportValidationError(errors, `${label} has an invalid name (lowercase letters, digits and hyphens)`);
    if (seen.has(rule.name)) reportValidationError(errors, `${label} is declared twice`);
    seen.add(rule.name);
    if (!SEMVER_PATTERN.test(rule.version)) reportValidationError(errors, `${label} has invalid version "${rule.version}"`);
    if (typeof rule.description !== 'string' || /[\r\n]/.test(rule.description)) reportValidationError(errors, `${label} needs a one-line description`);
    const filePath = path.join(REPO_ROOT, rule.file);
    if (path.relative(path.join(REPO_ROOT, 'inventory'), filePath).startsWith('..') || !await fs.pathExists(filePath)) {
      reportValidationError(errors, `${label} missing file at ${rule.file}`);
      continue;
    }
    const lines = (await renderOptInRule(rule)).split('\n').length;
    if (lines > OPT_IN_RULE_MAX_LINES) {
      reportValidationError(errors, `${label} is ${lines} lines; an opt-in rule is at most ${OPT_IN_RULE_MAX_LINES} (anything longer is a skill)`);
    }
  }
}

async function validateInstructionVariants(registry, errors) {
  const seen = new Set();
  for (const variant of registry.instructionVariants || []) {
    const label = `instructions variant ${variant.name ?? '(unnamed)'}`;
    if (!variant.name || !variant.version || !variant.core) {
      reportValidationError(errors, `${label} needs name, version and core`);
      continue;
    }
    if (seen.has(variant.name)) reportValidationError(errors, `${label} is declared twice`);
    seen.add(variant.name);
    if (!SEMVER_PATTERN.test(variant.version)) reportValidationError(errors, `${label} has invalid version "${variant.version}"`);
    if (variant.requiresClaude !== undefined && typeof variant.requiresClaude !== 'boolean') {
      reportValidationError(errors, `${label} has a non-boolean requiresClaude`);
    }
    if (variant.requiresClaude === true && !variant.claude) reportValidationError(errors, `${label} sets requiresClaude but has no claude block`);
    if (variant.maxLines !== undefined && !(Number.isInteger(variant.maxLines) && variant.maxLines > 0)) {
      reportValidationError(errors, `${label} has an invalid maxLines (a positive integer)`);
    }
    const files = [variant.core, ...(variant.claude ? [variant.claude] : [])];
    const missing = [];
    for (const relPath of files) {
      if (!await fs.pathExists(path.join(REPO_ROOT, relPath))) missing.push(relPath);
    }
    if (missing.length > 0) {
      reportValidationError(errors, `${label} missing file at ${missing.join(', ')}`);
      continue;
    }
    const rendered = await renderInstructionVariant(variant);
    const unresolved = findUnresolvedPlaceholders(`${rendered.agents}\n${rendered.claude ?? ''}`);
    if (unresolved.length > 0) {
      reportValidationError(errors, `${label} has unresolved placeholders: ${unresolved.map((name) => `{{${name}}}`).join(', ')}; add them to its vars in registry.json`);
    }
    // The budget covers what a session loads: the AGENTS.md block plus the CLAUDE.md block, with every rule on.
    if (Number.isInteger(variant.maxLines)) {
      const loaded = composeVariant(rendered, () => true);
      const lines = (loaded.agents?.split('\n').length ?? 0) + (loaded.claude?.split('\n').length ?? 0);
      if (lines > variant.maxLines) reportValidationError(errors, `${label} renders ${lines} lines; its budget (maxLines) is ${variant.maxLines}`);
    }
  }
}

async function confirmOverwrite(destPath, yes) {
  if (!await fs.pathExists(destPath)) return true;
  if (yes) return true;

  const answer = await inquirer.prompt([
    {
      type: 'confirm',
      name: 'overwrite',
      message: `${destPath} already exists. Overwrite?`,
      default: false
    }
  ]);
  return answer.overwrite;
}

async function findFileCollisions(sourceDir, destDir) {
  const collisions = [];
  for (const sourceFile of await listFilesRecursive(sourceDir)) {
    const relativeFile = path.relative(sourceDir, sourceFile);
    const destFile = path.join(destDir, relativeFile);
    if (await fs.pathExists(destFile)) collisions.push(destFile);
  }
  return collisions;
}

async function confirmDirectoryMerge(sourcePath, destPath, yes) {
  if (!await fs.pathExists(destPath)) return true;

  const destStat = await fs.stat(destPath);
  if (!destStat.isDirectory()) {
    throw new Error(`${destPath} exists and is not a directory.`);
  }

  const collisions = await findFileCollisions(sourcePath, destPath);
  if (collisions.length === 0) return true;
  if (yes) return true;

  const answer = await inquirer.prompt([
    {
      type: 'confirm',
      name: 'overwrite',
      message: `${collisions.length} file(s) already exist under ${destPath}. Overwrite matching file(s)?`,
      default: false
    }
  ]);
  return answer.overwrite;
}

async function copyArtifact(type, artifact, targetPath, { registry, yes = false } = {}) {
  const sourcePath = path.join(REPO_ROOT, artifact.path);
  const destPath = destinationForArtifact(type, artifact, targetPath);
  const sourceStat = await fs.stat(sourcePath);

  const shouldCopy = sourceStat.isDirectory()
    ? await confirmDirectoryMerge(sourcePath, destPath, yes)
    : await confirmOverwrite(destPath, yes);

  if (!shouldCopy) {
    console.log(chalk.yellow(`  Skipped ${artifactKey(artifact, type)}`));
    return { copied: false, destPath };
  }

  await fs.ensureDir(path.dirname(destPath));
  if (type === 'agents') {
    await fs.writeFile(destPath, await composeAgentContent(registry, artifact));
  } else {
    await fs.copy(sourcePath, destPath, { overwrite: true });
  }
  console.log(chalk.green(`  ${artifactKey(artifact, type)} -> ${destPath}`));
  return { copied: true, destPath };
}

async function installArtifacts({
  artifactName,
  providedType,
  providedTarget,
  providedPath,
  yes = false
}) {
  const registry = await readRegistry();
  const target = await chooseTool(registry, providedTarget);
  const availableTypes = getAvailableArtifactTypes(registry, target);
  if (availableTypes.length === 0) throw new Error(`No artifacts are available for target "${target}".`);

  const type = await chooseArtifactType(providedType, availableTypes);
  if (type === 'skills') {
    console.log(chalk.yellow(`Note: skills are project-scoped; prefer "${CLI_NAME} project add" + "${CLI_NAME} sync". Continuing as a low-level copy to an explicit path.`));
  }
  const allArtifacts = getArtifactsByType(registry, type);
  const targetArtifacts = filterArtifactsForTarget(type, allArtifacts, target);
  if (targetArtifacts.length === 0) throw new Error(`No ${type} artifacts match target "${target}".`);

  const targetDefault = defaultTargetPath(type, targetArtifacts);
  const targetPath = await chooseTargetPath(targetDefault, providedPath, { yes });
  if (!targetPath) throw new Error(`No target path available for ${type}.`);

  const artifacts = await chooseArtifacts(type, targetArtifacts, artifactName, { yes });
  let copied = 0;

  for (const artifact of artifacts) {
    const result = await copyArtifact(type, artifact, targetPath, { registry, yes });
    if (result.copied) copied += 1;
  }

  return { type, copied, total: artifacts.length };
}

// --- Project skill profiles (skill-forge.json / skill-forge.lock.json) ---

function projectManifestPath(projectRoot) {
  return path.join(projectRoot, PROJECT_MANIFEST_NAME);
}

function projectLockPath(projectRoot) {
  return path.join(projectRoot, PROJECT_LOCK_NAME);
}

/**
 * schemaVersion 1 carried a `tools` map that decided where skills were copied.
 * Materialization is unified now, so only the shim question survives: of the old
 * tools, exactly those with a shim directory still mean anything. The rest were
 * already no-ops by the time this ran, so dropping them loses nothing.
 */
function migrateManifest(raw) {
  if (raw.schemaVersion !== 1) return raw;
  const shims = KNOWN_SHIMS.filter((shim) => raw.tools?.[shim]);
  const { tools, ...rest } = raw;
  return { ...rest, schemaVersion: 2, skills: { ...(raw.skills || {}), shims } };
}

function manifestNeedsMigration(raw) {
  return raw.schemaVersion === 1;
}

async function readProjectManifest(projectRoot) {
  const manifestPath = projectManifestPath(projectRoot);
  if (!await fs.pathExists(manifestPath)) {
    throw new Error(`No ${PROJECT_MANIFEST_NAME} in ${projectRoot}. Run "${CLI_NAME} project init" first.`);
  }
  const raw = await fs.readJson(manifestPath);
  if (![1, 2].includes(raw.schemaVersion)) {
    throw new Error(`Unsupported ${PROJECT_MANIFEST_NAME} schemaVersion ${raw.schemaVersion}; expected 1 or 2.`);
  }
  const manifest = migrateManifest(raw);
  if (manifest.extends !== undefined && !Array.isArray(manifest.extends)) {
    throw new Error(`${PROJECT_MANIFEST_NAME} "extends" must be an array of profile names.`);
  }
  for (const section of ['dependencies', 'local']) {
    const value = manifest.skills?.[section];
    if (value !== undefined && (typeof value !== 'object' || Array.isArray(value))) {
      throw new Error(`${PROJECT_MANIFEST_NAME} "skills.${section}" must be an object.`);
    }
  }
  if (manifest.generated !== undefined && !GENERATED_MODES.includes(manifest.generated)) {
    throw new Error(`${PROJECT_MANIFEST_NAME} "generated" must be one of ${GENERATED_MODES.join(', ')}; got ${JSON.stringify(manifest.generated)}.`);
  }
  const shims = manifest.skills?.shims;
  if (shims !== undefined && !Array.isArray(shims)) {
    throw new Error(`${PROJECT_MANIFEST_NAME} "skills.shims" must be an array of shim names.`);
  }
  for (const shim of shims || []) {
    if (!KNOWN_SHIMS.includes(shim)) {
      throw new Error(`${PROJECT_MANIFEST_NAME} "skills.shims" has unknown shim "${shim}". Known: ${KNOWN_SHIMS.join(', ') || 'none'}.`);
    }
  }
  return manifest;
}

async function writeProjectManifest(projectRoot, manifest) {
  await fs.writeJson(projectManifestPath(projectRoot), manifest, { spaces: 2 });
}

/**
 * `instructions.variant` and `instructions.version`, or null when no variant is declared.
 * A non-object `instructions` stays the instruction commands' problem (readInstructionsRole),
 * so it never breaks sync; a declared variant must be well-formed, because sync acts on it.
 */
function readManagedInstructions(manifest) {
  const config = manifest.instructions;
  if (!isPlainObject(config) || config.variant === undefined) return null;
  if (typeof config.variant !== 'string' || config.variant === '') {
    throw new Error(`${PROJECT_MANIFEST_NAME} "instructions.variant" must be a variant name.`);
  }
  if (typeof config.version !== 'string' || !RANGE_PATTERN.test(config.version)) {
    throw new Error(`${PROJECT_MANIFEST_NAME} "instructions.version" must be a range like "^0.1.0"; got ${JSON.stringify(config.version)}.`);
  }
  return { variant: config.variant, range: config.version };
}

/**
 * `instructions.rules`: rule name to true (on) or false (off, declining one a wider level
 * switches on). Returns the names that are on, sorted; an unknown name is refused, so sync
 * stops before writing anything.
 */
function readRuleSwitches(manifest) {
  const config = manifest.instructions;
  if (!isPlainObject(config) || config.rules === undefined) return {};
  if (!isPlainObject(config.rules)) throw new Error(`${PROJECT_MANIFEST_NAME} "instructions.rules" must be an object of rule name to true or false.`);
  for (const [name, value] of Object.entries(config.rules)) {
    if (typeof value !== 'boolean') throw new Error(`${PROJECT_MANIFEST_NAME} "instructions.rules.${name}" must be true or false.`);
  }
  return config.rules;
}

/** Every name in instructions.rules must be a registry rule; sync refuses any other before writing. */
function assertKnownRules(registry, switches) {
  for (const name of Object.keys(switches)) {
    if (!getRule(registry, name)) throw new Error(`Unknown rule "${name}" in ${PROJECT_MANIFEST_NAME}. Known: ${ruleNames(registry)}.`);
  }
}

/** The opt-in rules this manifest switches on, checked against the registry, with their blocks. */
async function resolveOptInRules(registry, manifest) {
  const switches = readRuleSwitches(manifest);
  assertKnownRules(registry, switches);
  const rules = [];
  for (const name of Object.keys(switches).sort()) {
    const rule = getOptInRule(registry, name);
    if (rule && switches[name]) rules.push({ name, version: rule.version, begin: ruleBlockBegin(name, rule.version), content: await renderOptInRule(rule) });
  }
  return rules;
}

/** The core rules this manifest sets, on or off, for the lock: { name: { version, state } }. */
function coreRuleSettings(registry, manifest) {
  const switches = readRuleSwitches(manifest);
  const settings = {};
  for (const name of Object.keys(switches).sort()) {
    const rule = getRule(registry, name);
    if (rule && !rule.file) settings[name] = { version: rule.version, state: switches[name] ? 'on' : 'off' };
  }
  return settings;
}

function variantNames(registry) {
  return (registry.instructionVariants || []).map((variant) => variant.name).join(', ') || 'none';
}

/** The declared variant, checked against the registry, with its rendered blocks; null when none is declared. */
async function resolveManagedInstructions(registry, manifest) {
  const declared = readManagedInstructions(manifest);
  if (!declared) return null;
  const variant = getInstructionVariant(registry, declared.variant);
  if (!variant) {
    throw new Error(`Unknown instructions variant "${declared.variant}". Known: ${variantNames(registry)}.`);
  }
  if (!satisfiesRange(variant.version, declared.range)) {
    throw new Error(`Instructions variant "${variant.name}"@${variant.version} does not satisfy range "${declared.range}" (${PROJECT_MANIFEST_NAME}). Update the range or the registry.`);
  }
  // Core rules this repo turns off are cut from the block (docs/RULES.md); the rest follow their default.
  const switches = readRuleSwitches(manifest);
  const chosen = readRulesChosen(manifest);
  const isOn = (name) => {
    const rule = getRule(registry, name);
    return rule ? ruleState(rule, switches[name], chosen) === 'on' : true;
  };
  const composed = composeVariant(await renderInstructionVariant(variant), isOn);
  return {
    variant: variant.name,
    version: variant.version,
    begin: blockBegin(variant.name, variant.version),
    agents: composed.agents,
    claude: composed.claude,
    requiresClaude: variant.requiresClaude === true
  };
}

// --- Local overlay (skill-forge.local.json) ---
//
// The tracked profile is shared by every checkout of a repo. A git worktree working one
// slice sometimes needs skills that profile does not declare, and declaring them there
// commits them into the repo and merges them on. The overlay adds registry skills for this
// work tree only: vendored with the rest, locked in its own untracked lock, and kept out of
// git by a block in the repo's info/exclude. That file is shared by every work tree of the
// repo, so each work tree owns one block, keyed by its top-level path.

function overlayManifestPath(projectRoot) {
  return path.join(projectRoot, PROJECT_OVERLAY_NAME);
}

function overlayLockPath(projectRoot) {
  return path.join(projectRoot, PROJECT_OVERLAY_LOCK_NAME);
}

async function readOverlayManifest(projectRoot) {
  const overlayPath = overlayManifestPath(projectRoot);
  if (!await fs.pathExists(overlayPath)) return null;
  const raw = await fs.readJson(overlayPath);
  if (raw.schemaVersion !== 1) {
    throw new Error(`Unsupported ${PROJECT_OVERLAY_NAME} schemaVersion ${raw.schemaVersion}; expected 1.`);
  }
  const extra = [
    ...Object.keys(raw).filter((key) => !['schemaVersion', 'skills'].includes(key)),
    ...Object.keys(raw.skills || {}).filter((key) => key !== 'dependencies').map((key) => `skills.${key}`)
  ];
  const deps = raw.skills?.dependencies;
  if (deps !== undefined && (typeof deps !== 'object' || Array.isArray(deps))) extra.push('a non-object skills.dependencies');
  if (extra.length > 0) {
    throw new Error(`${PROJECT_OVERLAY_NAME} may only declare skills.dependencies (registry skills for this checkout); found ${extra.join(', ')}. Profiles, local skills and shims belong in ${PROJECT_MANIFEST_NAME}.`);
  }
  return raw;
}

/**
 * A range the registry's current version misses: the highest published version that fits every range, from the version
 * index (spec #145), or the error sync has always given, now with the versions available.
 */
function olderSkillOrThrow(skill, ranges, miss) {
  const found = resolveOlderSkill(REPO_ROOT, skill, ranges.map(({ range }) => range), satisfiesRange);
  if (found.skill) return found.skill;
  throw new Error(`Skill "${skill.name}"@${skill.version} does not satisfy range "${miss.range}" (${miss.origin}), and no published version fits every range (${ranges.map(({ range }) => range).join(', ')}); versions available: ${found.available.join(', ')}. Update the range or the registry.`);
}

/** Where a resolved registry skill's files are: the inventory, or an older version materialised from history. */
function skillSourceDir(skill) {
  return skill.sourceDir ?? assertPathWithinInventorySkills(skill.path);
}

/** One declaration of a skill, grouped by its short name (the folder), so both spellings of a name are one skill. */
function addDeclared(byShort, declared, range, origin) {
  const short = shortOf(declared);
  byShort.set(short, [...(byShort.get(short) || []), { declared, range, origin }]);
}

/**
 * The one skill every declaration in a group (addDeclared) means: from the registry, else from `catalog`
 * (resolveCatalogSkills, which has already refused two different skills). A name neither has is an error: a full name
 * never falls back to another skill with the same short name.
 */
function resolveDeclared(registry, catalog, name, ranges) {
  const official = resolveSkill(registry, name).skill;
  const fromCatalog = catalog.get(name);
  const unknown = ranges.find(({ declared }) => !resolveSkill(registry, declared).skill?.installable && !fromCatalog?.names.has(declared));
  if (unknown) throw new Error(`Skill "${unknown.declared}" is not an installable registry skill. See "${CLI_NAME} list".`);
  const item = { name, ranges: ranges.map(({ range }) => range) };
  const namespaced = ranges.some(({ declared }) => declared.includes('/'));
  if (fromCatalog) {
    return { ...item, skill: fromCatalog.skill, full: fromCatalog.full, shortMeansThis: fromCatalog.shortMeansThis, namespaced };
  }
  const miss = ranges.find(({ range }) => !satisfiesRange(official.version, range));
  return { ...item, skill: miss ? olderSkillOrThrow(official, ranges, miss) : official, full: `${OFFICIAL_NAMESPACE}/${name}`, shortMeansThis: true, namespaced };
}

function resolveOverlay(registry, overlay, resolution, catalog = new Map()) {
  const tracked = new Set([...resolution.resolved.map(({ name }) => name), ...resolution.locals.map(({ name }) => name)]);
  const resolved = [];
  const deps = Object.entries(overlay?.skills?.dependencies || {}).sort((a, b) => a[0].localeCompare(b[0]));
  const rangesByShort = new Map();
  for (const [declared, range] of deps) {
    if (tracked.has(shortOf(declared))) {
      throw new Error(`"${declared}" is already declared in ${PROJECT_MANIFEST_NAME}; remove it from ${PROJECT_OVERLAY_NAME}.`);
    }
    addDeclared(rangesByShort, declared, range, PROJECT_OVERLAY_NAME);
  }
  for (const [name, ranges] of rangesByShort) resolved.push(resolveDeclared(registry, catalog, name, ranges));
  return resolved;
}

/** null outside a git work tree. One rev-parse call; the common dir is where info/exclude lives. */
async function gitWorkTreeInfo(projectRoot) {
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-C', projectRoot, 'rev-parse', '--is-inside-work-tree', '--git-common-dir', '--show-prefix', '--show-toplevel'],
      { env: gitEnvironment() }
    );
    const [inside, commonDir, prefix, toplevel] = stdout.split('\n');
    if (inside !== 'true') return null;
    return { excludePath: path.join(path.resolve(projectRoot, commonDir), 'info', 'exclude'), prefix, key: toplevel };
  } catch {
    return null;
  }
}

function overlaySkillPattern(git, name) {
  return `/${git.prefix}${PROJECT_NEUTRAL_SKILL_DIR.split(path.sep).join('/')}/${name}/`;
}

function overlayExcludeLines(git, names, { manifest, lock }) {
  return [
    ...(manifest ? [`/${git.prefix}${PROJECT_OVERLAY_NAME}`] : []),
    ...(lock ? [`/${git.prefix}${PROJECT_OVERLAY_LOCK_NAME}`] : []),
    ...[...names].sort().map((name) => overlaySkillPattern(git, name))
  ];
}

function overlayBlockMarkers(key) {
  return { start: `${OVERLAY_EXCLUDE_START} ${key} >>>`, end: `${OVERLAY_EXCLUDE_END} ${key} <<<` };
}

/** This work tree's block lines, or null when it has none. */
async function readOverlayExclude(git) {
  const { start, end } = overlayBlockMarkers(git.key);
  const lines = (await fs.readFile(git.excludePath, 'utf8').catch(() => '')).split('\n');
  const from = lines.indexOf(start);
  if (from < 0) return null;
  const to = lines.indexOf(end, from);
  return lines.slice(from + 1, to < 0 ? lines.length : to);
}

/** Replace this work tree's block (none when `lines` is empty). Never touches a file it has no block in. */
async function writeOverlayExclude(git, lines) {
  const { start, end } = overlayBlockMarkers(git.key);
  const text = await fs.readFile(git.excludePath, 'utf8').catch(() => '');
  const kept = [];
  let found = false;
  let inBlock = false;
  for (const line of text.split('\n')) {
    if (line === start) {
      found = true;
      inBlock = true;
    } else if (inBlock) {
      if (line === end) inBlock = false;
    } else {
      kept.push(line);
    }
  }
  if (!found && lines.length === 0) return;
  while (kept.length > 0 && kept[kept.length - 1] === '') kept.pop();
  if (lines.length > 0) kept.push(start, ...lines, end);
  await fs.ensureDir(path.dirname(git.excludePath));
  await fs.writeFile(git.excludePath, kept.length > 0 ? `${kept.join('\n')}\n` : '');
}

/**
 * A skill now declared by a tracked profile must not stay excluded in ANY work tree's block:
 * the exclude file is shared, and an excluded new folder is silently left out of `git add -A`.
 * Returns the names whose lines were removed.
 */
async function dropTrackedFromOverlayExcludes(git, trackedNames) {
  const text = await fs.readFile(git.excludePath, 'utf8').catch(() => null);
  if (text === null || !text.includes(OVERLAY_EXCLUDE_START)) return [];
  const patterns = new Map([...trackedNames].map((name) => [overlaySkillPattern(git, name), name]));
  const removed = new Set();
  let inBlock = false;
  const kept = text.split('\n').filter((line) => {
    if (line.startsWith(OVERLAY_EXCLUDE_START)) inBlock = true;
    else if (line.startsWith(OVERLAY_EXCLUDE_END)) inBlock = false;
    else if (inBlock && patterns.has(line)) {
      removed.add(patterns.get(line));
      return false;
    }
    return true;
  });
  if (removed.size > 0) await fs.writeFile(git.excludePath, kept.join('\n'));
  return [...removed].sort();
}

function assertGeneratedShim(manifest) {
  if (!hasClaudeShim(manifest)) {
    throw new Error(`"generated": "ignored" needs the claude-code shim (.claude/skills -> ../.agents/skills), so threads find the repo's own skills; add "claude-code" to skills.shims or remove "generated".`);
  }
}

function generatedMode(manifest) {
  return manifest.generated ?? 'committed';
}

const toPosix = (relPath) => relPath.split(path.sep).join('/');

/** The managed .gitignore block's lines for a repo with ignored copies: every copy out, each repo skill back in. */
function gitignoreBlockLines(locals) {
  const dir = toPosix(PROJECT_NEUTRAL_SKILL_DIR);
  return [`/${dir}/*`, ...locals.map(({ name }) => name).sort().map((name) => `!/${dir}/${escapeGitignore(name)}/`)];
}

/**
 * What .gitignore should hold: `lines` is the block, or null for no block. Returns the current
 * and next text and whether they differ. Refuses a symlinked .gitignore and malformed markers;
 * text outside the markers is never changed.
 */
async function planGitignore(projectRoot, lines) {
  const file = path.join(projectRoot, '.gitignore');
  const stat = await fs.lstat(file).catch(() => null);
  const unchanged = (text) => ({ file, current: text, next: text, changed: false, hadBlock: false });
  // A repo that wants no block is only ever cleaned of one sync wrote: a link, or a file without
  // the marker, is left exactly as it is (committed-mode repos and $HOME never change).
  if (!lines && (!stat || stat.isSymbolicLink())) return unchanged(null);
  if (stat?.isSymbolicLink()) throw new Error(`.gitignore is a symlink; Skill Forge does not write through links.`);
  const current = stat ? await fs.readFile(file, 'utf8') : null;
  if (!lines && !(current ?? '').includes(GITIGNORE_BLOCK_START)) return unchanged(current);
  const all = (current ?? '').split('\n');
  const starts = all.flatMap((line, index) => (line.trimEnd() === GITIGNORE_BLOCK_START ? [index] : []));
  const ends = all.flatMap((line, index) => (line.trimEnd() === GITIGNORE_BLOCK_END ? [index] : []));
  if (starts.length > 1 || ends.length > 1 || starts.length !== ends.length || (starts.length === 1 && ends[0] < starts[0])) {
    // A repo that never opted in is not blocked by stray marker text; it just gets no block handling.
    if (!lines) return unchanged(current);
    throw new Error(`.gitignore has a malformed "${GITIGNORE_BLOCK_START}" block; fix or remove its markers, then re-run "${CLI_NAME} sync".`);
  }
  // Lines keep their own "\r"; the block is written in the file's dominant line ending.
  const crlfCount = ((current ?? '').match(/\r\n/g) || []).length;
  const cr = crlfCount > all.length - 1 - crlfCount ? '\r' : '';
  const block = lines ? [GITIGNORE_BLOCK_START, ...lines, GITIGNORE_BLOCK_END].map((line) => `${line}${cr}`) : [];
  let nextText;
  if (starts.length === 1 && lines) {
    nextText = [...all.slice(0, starts[0]), ...block, ...all.slice(ends[0] + 1)].join('\n');
  } else if (starts.length === 1) {
    // Removing the block also drops the blank line sync put before it; a file that held only the block goes.
    const before = all.slice(0, starts[0] > 0 && isBlankLine(all[starts[0] - 1]) ? starts[0] - 1 : starts[0]);
    const rest = [...before, ...all.slice(ends[0] + 1)].join('\n');
    nextText = rest.trim() === '' ? null : rest;
  } else if (lines) {
    const kept = current === null ? [] : [...all];
    while (kept.length > 0 && isBlankLine(kept[kept.length - 1])) kept.pop();
    // Only a last line with no terminator at all gets the file's ending; an existing LF stays.
    if (cr && kept.length > 0 && !current.endsWith('\n')) kept[kept.length - 1] += cr;
    nextText = `${[...kept, ...(kept.length > 0 ? [cr] : []), ...block].join('\n')}\n`;
  } else {
    nextText = current;
  }
  return { file, current, next: nextText, changed: nextText !== current, hadBlock: starts.length === 1 };
}

/** An empty line, with or without the "\r" of a CRLF file. */
function isBlankLine(line) {
  return line === '' || line === '\r';
}

/** The paths git would ignore by the rules alone (tracked or not); empty when none. */
async function gitIgnoredPaths(projectRoot, relPaths) {
  if (relPaths.length === 0) return new Set();
  // NUL-separated on both sides, so odd names are matched exactly (git quotes them otherwise).
  try {
    const stdout = execFileSync('git', ['-C', projectRoot, 'check-ignore', '-z', '--stdin', '--no-index'], {
      env: gitEnvironment(), input: `${relPaths.join('\0')}\0`, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']
    });
    return new Set(stdout.split('\0').filter(Boolean));
  } catch (error) {
    if (error.status === 1) return new Set();
    throw new Error(`git check-ignore failed: ${error.code === 'ENOENT' ? 'git was not found' : `git exited with ${error.status}`}`);
  }
}

/** The given paths that have tracked files in git's index. */
async function gitTrackedPaths(projectRoot, relPaths) {
  const tracked = new Set();
  if (relPaths.length === 0) return tracked;
  let stdout;
  try {
    ({ stdout } = await execFileAsync('git', ['-C', projectRoot, 'ls-files', '-z', '--', ...relPaths], { env: gitEnvironment(), maxBuffer: 64 * 1024 * 1024 }));
  } catch (error) {
    throw new Error(`git ls-files failed: ${describeGitFailure(error)}`);
  }
  const files = stdout.split('\0').filter(Boolean);
  for (const relPath of relPaths) {
    if (files.some((file) => file === relPath || file.startsWith(`${relPath}/`))) tracked.add(relPath);
  }
  return tracked;
}

/**
 * Registry skills the $HOME profile already installs at a version every range of this repo
 * accepts: with ignored copies, the project needs no second copy (Claude Code prefers the
 * personal one anyway). `conflicts` are $HOME copies outside a range, which would win anyway.
 * SKF_NO_HOME=1 (sync --no-home) turns it off. A $HOME copy of another skill with the same short name provides
 * nothing and is a conflict too (`other`, its full name).
 */
async function homeProvidedSkills(projectRoot, resolution, noHome) {
  const provided = new Map();
  const conflicts = [];
  const home = os.homedir();
  if (noHome || path.resolve(projectRoot) === path.resolve(home)) return { provided, conflicts };
  const homeLock = await fs.readJson(projectLockPath(home)).catch(() => null);
  for (const { name, ranges, full, shortMeansThis } of resolution.resolved) {
    const entry = homeLock?.skills?.[name];
    if (!isManagedSource(entry?.source) || typeof entry.version !== 'string') continue;
    const homeCopy = path.join(home, PROJECT_NEUTRAL_SKILL_DIR, name);
    if (!await fs.pathExists(homeCopy)) continue;
    // Claude Code reads ~/.claude/skills: a $HOME profile without its shim provides nothing there.
    if (!await fs.pathExists(path.join(home, SKILL_COMPAT_SHIMS['claude-code'], name))) continue;
    // An edited or damaged $HOME copy is not a substitute: the project then installs its own.
    if ((await hashTree(homeCopy)).integrity !== entry.integrity) continue;
    const version = printableOnly(entry.version);
    // An entry with no namespace was declared by its short name.
    if (entry.namespace === undefined ? !shortMeansThis : `${entry.namespace}/${name}` !== full) {
      conflicts.push({ name, version, ranges, full, other: entry.namespace === undefined ? name : printableOnly(`${entry.namespace}/${name}`) });
      continue;
    }
    if (ranges.every((range) => satisfiesRange(entry.version, range))) provided.set(name, version);
    else conflicts.push({ name, version, ranges });
  }
  return { provided, conflicts };
}

/**
 * SKF Cloud's signed rows of the official skills, as { on, rows, error }: `on` is false when they are read from this
 * checkout only; `error` says why the list could not be read (rows is then empty).
 */
async function officialCatalogRows() {
  const problem = officialKeysProblem();
  if (problem) console.error(chalk.yellow(`  note: ${problem}.`));
  const keys = officialKeys();
  if (keys.length === 0) return { on: false, rows: [], error: null };
  try {
    return { on: true, rows: await readOfficialCatalog(catalogConfig(), keys), error: null };
  } catch (error) {
    console.error(chalk.yellow(`  note: ${error.message}; official skills stay as locked, or come from this checkout.`));
    return { on: true, rows: [], error: error.message };
  }
}

/** The versions the project's two locks record from SKF Cloud (in the overlay's, any), by short name, without third-party skills. */
async function lockedOfficialSkills(projectRoot) {
  const locked = new Map();
  for (const [file, source] of [[projectLockPath(projectRoot), 'catalog'], [overlayLockPath(projectRoot), 'overlay']]) {
    const lock = await fs.pathExists(file) ? await fs.readJson(file) : null;
    for (const [name, entry] of Object.entries(lock?.skills ?? {})) {
      if (entry?.source === source && [undefined, OFFICIAL_NAMESPACE].includes(entry.namespace) && !IMPORT_SHORT_NAMES.has(name)
        && SKILL_NAME_PATTERN.test(name) && /^\d+\.\d+\.\d+$/.test(entry.version ?? '')) locked.set(name, entry);
    }
  }
  return locked;
}

/** A folder that still holds the locked version, byte for byte: the project's copy, the CLI's cache or $HOME's copy; null when none does. */
async function lockedCopy(projectRoot, name, entry) {
  const dirs = [path.join(projectRoot, PROJECT_NEUTRAL_SKILL_DIR, name), officialCacheDir(catalogConfig(), name, entry.version), path.join(os.homedir(), PROJECT_NEUTRAL_SKILL_DIR, name)];
  for (const dir of dirs) {
    if (await fs.pathExists(dir) && (await hashTree(dir)).integrity === entry.integrity) return dir;
  }
  return null;
}

/**
 * Of the declared skills (`wanted`: short name to declarations), the official ones that do not come from this checkout,
 * added to `found`: SKF Cloud's version when it is newer than the checkout's or the checkout lacks the skill, fetched
 * into the cache. A version the project's lock took from SKF Cloud (`locked`) never goes back to an older one because
 * SKF Cloud cannot give it: its copy on disk stays, and without one this throws.
 */
async function resolveOfficialSkills(projectRoot, registry, wanted, { rows, error: listError }, isOfficial, lockedSkills, found) {
  for (const [short, declarations] of wanted) {
    if (!declarations.every(({ declared }) => isOfficial(declared))) continue;
    const ranges = declarations.map(({ range }) => range);
    const inRange = (version) => ranges.every((range) => satisfiesRange(version, range));
    const { skill } = resolveSkill(registry, short);
    const entry = lockedSkills.get(short);
    const locked = entry && inRange(entry.version) ? entry : null;
    const own = skill && inRange(skill.version) ? skill.version : null;
    const use = (version, commit, catalog, sourceDir) => found.set(short, { full: `${OFFICIAL_NAMESPACE}/${short}`, names: new Set(declarations.map(({ declared }) => declared)), shortMeansThis: true,
      skill: { name: short, version, ...(commit ? { commit } : {}), catalog, sourceDir } });
    const pick = pickCatalogRow(rows, short, ranges);
    let problem = pick?.problem ?? listError ?? 'SKF Cloud lists no signed version of it';
    let failed = false;
    const { row } = pick ?? {};
    const newer = row && (!skill || compareVersions(row.version, skill.version) > 0 || (locked && !own));
    if (newer && !(locked && compareVersions(row.version, locked.version) < 0)) {
      try {
        use(row.version, row.commit, row.source ?? OFFICIAL_NAMESPACE, await fetchOfficialSkill(catalogConfig(), row));
        continue;
      } catch (error) {
        problem = `${row.version} was not read from SKF Cloud (${error.message})`;
        failed = true;
      }
    } else if (row) problem = `SKF Cloud's newest signed version in range is ${row.version}`;
    if (locked && !pick?.retired && !(own && compareVersions(own, locked.version) >= 0)) {
      const dir = await lockedCopy(projectRoot, short, locked);
      if (!dir) throw new Error(`Skill "${declarations[0].declared}" is locked at ${locked.version}, and no copy here matches the lock: ${problem}. No skill was changed; run "${CLI_NAME} sync" again when SKF Cloud answers.`);
      console.error(chalk.yellow(`  note: ${short} stays at the locked ${locked.version}: ${problem}.`));
      use(locked.version, locked.commit, OFFICIAL_NAMESPACE, dir);
    } else if (!skill) {
      throw new Error(`Skill "${declarations[0].declared}" ${pick?.problem ? `${pick.problem}.` : `is not available: ${problem}.`}`);
    } else if (failed) {
      console.error(chalk.yellow(`  note: ${row.full} ${problem}; it comes from this checkout.`));
    }
  }
}

/**
 * Every name the profile and overlay declare, with its ranges, that the registry has no installable skill for, resolved
 * from the SKF Cloud catalog (spec #190) and fetched into the cache, keyed by short name: { skill, full, names (the
 * declared names that mean it), shortMeansThis }. Reads the catalog only when such a name exists; a name the catalog
 * lacks too is left for resolveDeclared's usual error. Official skills come from resolveOfficialSkills first. Two different skills with one short name are an error here: they
 * would share a folder.
 */
async function resolveCatalogSkills(projectRoot, registry, manifest, overlay = null) {
  const wanted = new Map();
  const add = (name, range, origin) => addDeclared(wanted, name, range, origin);
  for (const profileName of manifest.extends || []) {
    for (const [name, range] of Object.entries((registry.profiles || {})[profileName] || {})) add(name, range, `profile "${profileName}"`);
  }
  for (const [name, range] of Object.entries(manifest.skills?.dependencies || {})) add(name, range, PROJECT_MANIFEST_NAME);
  for (const [name, range] of Object.entries(overlay?.skills?.dependencies || {})) add(name, range, PROJECT_OVERLAY_NAME);
  const official = wanted.size > 0 ? await officialCatalogRows() : { on: false, rows: [], error: null };
  // With official skills read from this checkout only, the lock does not hold one above it.
  const locked = official.on ? await lockedOfficialSkills(projectRoot) : new Map();
  const isOfficial = (name) => Boolean(resolveSkill(registry, name).skill?.installable)
    || (!resolveSkill(registry, name).skill && (official.rows.some((row) => [row.name, row.full].includes(name))
      || (locked.has(shortOf(name)) && [shortOf(name), `${OFFICIAL_NAMESPACE}/${shortOf(name)}`].includes(name))));
  const missing = [...wanted.values()].flat().map(({ declared }) => declared).filter((name) => !isOfficial(name));
  const found = new Map();
  await resolveOfficialSkills(projectRoot, registry, wanted, official, isOfficial, locked, found);
  const config = catalogConfig();
  if (missing.length === 0 || !config) return found;
  let rows;
  try {
    rows = await readCatalog(config);
  } catch (error) {
    const names = [...new Set(missing)].map((name) => `"${name}"`).join(', ');
    throw new Error(`Skill ${names} is not an installable registry skill, and ${error.message}.`);
  }
  // What each declared name means: `id` is the name the catalog declares the skill by, so both spellings share it.
  const identify = (name) => {
    if (isOfficial(name)) return { id: `${OFFICIAL_NAMESPACE}/${shortOf(name)}`, full: `${OFFICIAL_NAMESPACE}/${shortOf(name)}` };
    const row = rows.find((entry) => (name.includes('/') ? entry.full : entry.name) === name);
    return row ? { id: row.name, full: row.full } : null;
  };
  for (const [short, declarations] of [...wanted.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (declarations.every(({ declared }) => isOfficial(declared))) continue;
    const known = [];
    for (const entry of declarations) {
      const meaning = identify(entry.declared);
      if (meaning) {
        known.push({ ...entry, ...meaning });
        continue;
      }
      const options = entry.declared.includes('/') ? [] : fullNamesFor(rows, entry.declared);
      if (options.length > 0) throw new Error(`Skill "${entry.declared}" is not an installable registry skill. The SKF Cloud catalog has ${options.join(' and ')}: declare it by its full name.`);
    }
    const [first] = known;
    const other = known.find(({ id }) => id !== first.id);
    if (other) {
      throw new Error(`"${first.full}" (${first.origin}) and "${other.full}" (${other.origin}) are different skills with the same short name, and both would be installed in ${toPosix(PROJECT_NEUTRAL_SKILL_DIR)}/${short}; remove one of them.`);
    }
    if (!first || isOfficial(first.declared)) continue;
    const pick = pickCatalogRow(rows, first.id, known.map(({ range }) => range));
    if (pick.problem) throw new Error(`Skill "${first.declared}" ${pick.problem}.`);
    const { row } = pick;
    found.set(short, {
      full: row.full,
      names: new Set(known.map(({ declared }) => declared)),
      shortMeansThis: row.name === short,
      skill: { name: short, version: row.version, commit: row.commit, catalog: row.source, sourceDir: await fetchCatalogSkill(config, row) }
    });
  }
  return found;
}

function resolveProjectProfile(registry, manifest, catalog = new Map()) {
  const rangesByName = new Map();
  const addRange = (name, range, origin) => addDeclared(rangesByName, name, range, origin);

  for (const profileName of manifest.extends || []) {
    const profile = (registry.profiles || {})[profileName];
    if (!profile) {
      const known = Object.keys(registry.profiles || {}).join(', ') || 'none';
      throw new Error(`Unknown profile "${profileName}" in extends; registry.json defines: ${known}.`);
    }
    for (const [name, range] of Object.entries(profile)) addRange(name, range, `profile "${profileName}"`);
  }
  for (const [name, range] of Object.entries(manifest.skills?.dependencies || {})) {
    addRange(name, range, PROJECT_MANIFEST_NAME);
  }

  const locals = [];
  for (const [name, relPath] of Object.entries(manifest.skills?.local || {})) {
    if (rangesByName.has(name)) {
      throw new Error(`"${name}" is declared as both a dependency and a local skill; pick one.`);
    }
    const safePath = assertSafeRelativePath(relPath, `skills.local["${name}"]`);
    // Claude Code finds a skill only directly under its skills folder, and nothing installs repo
    // skills in threads or DD jobs: with ignored copies they must sit where the clone is read.
    if (generatedMode(manifest) === 'ignored' && !SKILL_NAME_PATTERN.test(name)) {
      throw new Error(`skills.local has the name ${JSON.stringify(printableOnly(name))}; with "generated": "ignored" a repo skill's name must be lowercase words joined by hyphens (it becomes a .gitignore line).`);
    }
    const expectedPath = path.join(PROJECT_NEUTRAL_SKILL_DIR, name);
    if (generatedMode(manifest) === 'ignored' && path.normalize(safePath).replace(/[\\/]+$/, '') !== expectedPath) {
      throw new Error(`skills.local["${name}"] is ${JSON.stringify(printableOnly(String(relPath)))}; with "generated": "ignored" a repo skill must live at ${toPosix(expectedPath)} (move it there and update the path).`);
    }
    locals.push({ name, relPath: safePath });
  }

  const resolved = [];
  for (const [name, ranges] of [...rangesByName.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    resolved.push(resolveDeclared(registry, catalog, name, ranges));
  }
  return { resolved, locals };
}

/**
 * The tool-neutral dir serves the tools without native project-skill support
 * (instruction-protocol discovery); a Claude-Code-only profile skips it so
 * skills aren't committed twice for a single reader.
 */
function projectSkillLayout(manifest) {
  // No "nothing enabled" error any more: a profile needing no shim is the normal
  // end state, not a misconfiguration. Skills still land in the neutral directory.
  const shims = manifest.skills?.shims || [];
  const linkDirs = shims.map((shim) => SKILL_COMPAT_SHIMS[shim]).filter(Boolean);
  return { realDir: PROJECT_NEUTRAL_SKILL_DIR, linkDirs };
}

function projectSkillDirs(manifest) {
  const { realDir, linkDirs } = projectSkillLayout(manifest);
  return [realDir, ...linkDirs];
}

/** Link target is relative, so the pair survives being cloned or moved. */
function toolDirLinkTarget(projectRoot, linkDir, realDir) {
  return path.relative(path.dirname(path.join(projectRoot, linkDir)), path.join(projectRoot, realDir));
}

async function toolDirLinkStatus(projectRoot, linkDir, realDir) {
  const linkPath = path.join(projectRoot, linkDir);
  const expected = toolDirLinkTarget(projectRoot, linkDir, realDir);
  const stat = await fs.lstat(linkPath).catch(() => null);
  if (!stat) return { status: 'missing', linkPath, expected };
  if (!stat.isSymbolicLink()) return { status: 'real-dir', linkPath, expected };
  const actual = await fs.readlink(linkPath);
  return { status: actual === expected ? 'clean' : 'wrong-target', linkPath, expected, actual };
}

/**
 * Skills are stored once, in the tool-neutral directory; every tool-specific
 * directory is a symlink to it. One copy on disk and in git, and no directory a
 * narrowed tool set can prune out from under another tool's reader.
 */
async function ensureToolDirLink(projectRoot, linkDir, realDir, managedNames) {
  const info = await toolDirLinkStatus(projectRoot, linkDir, realDir);
  if (info.status === 'clean') return false;

  if (info.status === 'real-dir') {
    // Migration off the copy layout. Only Skill Forge's own copies may be
    // removed; anything hand-placed must not vanish into a symlink silently.
    const entries = await fs.readdir(info.linkPath).catch(() => []);
    const foreign = entries.filter((name) => !managedNames.has(name));
    if (foreign.length > 0) {
      throw new Error(`${linkDir} holds entries Skill Forge does not manage (${foreign.join(', ')}); move or remove them, then re-run "${CLI_NAME} sync".`);
    }
  }
  await fs.remove(info.linkPath);
  await fs.ensureDir(path.dirname(info.linkPath));
  try {
    await fs.symlink(info.expected, info.linkPath);
  } catch (error) {
    throw new Error(`Could not create the symlink ${linkDir} -> ${info.expected}: ${error.message}. Skills are stored once and every tool directory links to that copy; a filesystem or platform that cannot create symlinks is not supported.`);
  }
  return true;
}

function allCandidateSkillDirs() {
  return [PROJECT_NEUTRAL_SKILL_DIR, ...Object.values(SKILL_COMPAT_SHIMS)];
}

async function getRegistryCommit() {
  try {
    const { stdout } = await execFileAsync('git', ['-C', REPO_ROOT, 'rev-parse', 'HEAD']);
    return stdout.trim();
  } catch {
    return null;
  }
}

async function buildProjectLock(projectRoot, registry, resolution, source = 'registry', instructions = null) {
  if (!await fs.pathExists(REGISTRY_LOCK_PATH)) {
    throw new Error(`registry-lock.json is missing in the Skill Forge repo; run "${CLI_NAME} lock" there first.`);
  }
  const lockIntegrity = await hashBytes(await fs.readFile(REGISTRY_LOCK_PATH));

  const skills = {};
  for (const { name, skill, full, namespaced } of resolution.resolved) {
    const { integrity } = await hashTree(skillSourceDir(skill));
    const entrySource = skill.catalog && source === 'registry' ? 'catalog' : source;
    skills[name] = { version: skill.version, integrity, source: entrySource, ...(skill.commit ? { commit: skill.commit } : {}) };
    // Only for a skill declared by its full name, so a lock from before full names stays as it was.
    if (namespaced) skills[name].namespace = full.slice(0, full.indexOf('/'));
  }
  for (const { name, relPath } of resolution.locals) {
    const absPath = path.join(projectRoot, relPath);
    if (!await fs.pathExists(absPath)) {
      throw new Error(`skills.local["${name}"] path "${relPath}" does not exist.`);
    }
    const { integrity } = await hashTree(absPath);
    skills[name] = { path: relPath, integrity, source: 'local' };
  }

  const lock = {
    schemaVersion: 1,
    registry: {
      name: registry.name,
      version: registry.version,
      commit: await getRegistryCommit(),
      lockIntegrity
    },
    skills: Object.fromEntries(Object.entries(skills).sort(([a], [b]) => a.localeCompare(b)))
  };
  // Machine-independent on purpose: the exclude entries are absolute paths, so they are
  // recomputed per checkout and never written to this tracked file.
  if (instructions) lock.instructions = instructions;
  return lock;
}

/** The project-lock entry for the managed blocks this root receives, as written. */
async function managedLockEntry(managed, writesClaude) {
  const sha256 = {};
  if (managed.agents !== null) sha256.agents = await hashBytes(managed.agents);
  if (writesClaude && managed.claude !== null) sha256.claude = await hashBytes(managed.claude);
  return { variant: managed.variant, version: managed.version, sha256 };
}

/**
 * The lock's `instructions`: the variant's entry, plus `rules` for each opt-in rule that is on
 * (version and text hash) and each core rule the manifest sets (version and state); null when none.
 */
async function instructionsLockEntry(managed, rules, writesClaude, coreSettings = {}, chosen = false) {
  const entry = managed ? await managedLockEntry(managed, writesClaude) : {};
  if (chosen) entry.rulesChosen = true;
  if (rules.length > 0 || Object.keys(coreSettings).length > 0) {
    const recorded = { ...coreSettings };
    for (const rule of rules) recorded[rule.name] = { version: rule.version, sha256: await hashBytes(rule.content) };
    entry.rules = Object.fromEntries(Object.entries(recorded).sort(([a], [b]) => a.localeCompare(b)));
  }
  return Object.keys(entry).length > 0 ? entry : null;
}

const CLAUDE_LOCAL_SETTINGS = path.join('.claude', 'settings.local.json');

/** Directories above this root (nearest first) that hold a skill-forge.json; $HOME's profile never counts. */
async function skfAncestors(projectRoot) {
  const real = await fs.realpath(projectRoot);
  const home = await fs.realpath(os.homedir()).catch(() => null);
  const found = [];
  for (let dir = path.dirname(real); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (dir !== home && await fs.pathExists(path.join(dir, PROJECT_MANIFEST_NAME))) found.push(dir);
  }
  return found;
}

/** Text of a regular file, null when missing; refuses symlinks and anything else, so nothing is written through them. */
async function readManagedFile(filePath, label) {
  const stat = await fs.lstat(filePath).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stat) return null;
  if (stat.isSymbolicLink()) {
    throw new Error(`${label} is a symlink; skill-forge will not write through it. Replace it with a regular file${label === 'CLAUDE.md' ? ` containing "${AGENTS_IMPORT_LINE}"` : ''}.`);
  }
  if (!stat.isFile()) throw new Error(`${label} is not a regular file.`);
  return fs.readFile(filePath, 'utf8');
}

/** Like readManagedFile, but null for anything that is not a regular file: for roots that only might hold a block. */
const peekManagedFile = (filePath, label) => readManagedFile(filePath, label).catch(() => null);

/**
 * One instruction file: the --check issue, the warning sync prints, and what sync writes
 * (`write`: new text, null to delete, undefined to leave alone). `text` is the file as it is;
 * `base` is what the block is spliced into (a fresh import line for a CLAUDE.md about to be created).
 */
async function planInstructionFile({ label, text, base, block, storedSha, isLeftover }) {
  const existing = findBlock(text, label);
  const next = applyBlock(base, block, label);
  const plan = { issue: null, warning: null, removedBlock: !block && existing !== null, write: undefined };
  if (block && !existing) {
    plan.issue = `${label}: the skill-forge instructions block is missing; run "${CLI_NAME} sync".`;
  } else if (block && (existing.beginLine !== block.begin || existing.inner !== block.content)) {
    const edited = storedSha !== undefined && await hashBytes(existing.inner) !== storedSha;
    plan.issue = edited
      ? `${label}: the skill-forge instructions block was edited; sync replaces it, so move your text outside the markers first.`
      : `${label}: the skill-forge instructions block is stale; run "${CLI_NAME} sync".`;
    if (edited) plan.warning = `${label}: replaced an edited skill-forge instructions block.`;
  } else if (plan.removedBlock) {
    plan.issue = `${label}: the skill-forge instructions block is no longer declared; run "${CLI_NAME} sync" to remove it.`;
  }
  if (text !== null && next !== null && isLeftover(next.trim(), plan.removedBlock)) plan.write = null;
  else if (next !== text) plan.write = next;
  return plan;
}

/**
 * The opt-in rule blocks in AGENTS.md: each rule that is on is written or refreshed, and each
 * block found for a rule that is off (or only recorded in the lock) is removed. Issues compare
 * `text` (the file as it is); the blocks are spliced into `base` (the file after the variant pass).
 */
async function planRuleBlocks({ label, text, base, rules, storedRules }) {
  const plan = { issues: [], warnings: [], next: base, removedAny: false };
  for (const rule of rules) {
    const markers = ruleMarkers(rule.name);
    const existing = findBlock(text, label, markers);
    const what = `the skill-forge rule ${rule.name} block`;
    if (!existing) {
      plan.issues.push(`${label}: ${what} is missing; run "${CLI_NAME} sync".`);
    } else if (existing.beginLine !== rule.begin || existing.inner !== rule.content) {
      const storedSha = storedRules?.[rule.name]?.sha256;
      const edited = storedSha !== undefined && await hashBytes(existing.inner) !== storedSha;
      plan.issues.push(edited
        ? `${label}: ${what} was edited; sync replaces it, so move your text outside the markers first.`
        : `${label}: ${what} is stale; run "${CLI_NAME} sync".`);
      if (edited) plan.warnings.push(`${label}: replaced an edited skill-forge rule ${rule.name} block.`);
    }
    plan.next = applyBlock(plan.next, { begin: rule.begin, content: rule.content }, label, markers);
  }
  const on = new Set(rules.map((rule) => rule.name));
  for (const name of ruleNamesInText(text)) {
    if (on.has(name)) continue;
    const markers = ruleMarkers(name);
    if (!findBlock(text, label, markers)) continue;
    plan.issues.push(`${label}: the skill-forge rule ${name} block is no longer switched on; run "${CLI_NAME} sync" to remove it.`);
    plan.next = applyBlock(plan.next, null, label, markers);
    plan.removedAny = true;
  }
  return plan;
}

/**
 * What sync would write for managed instructions, and what --check reports. Every refusal
 * throws here, before sync writes anything. A root with no variant, none recorded in its lock
 * and no marker in its instruction files is inactive: nothing there is touched, so roots that
 * never opted in sync exactly as before.
 */
async function computeManagedState(projectRoot, { manifest, managed, rules = [], storedLock }) {
  const state = { active: false, files: [], warnings: [], settings: null, excludes: [], issues: [] };
  if (managed?.requiresClaude && !hasClaudeShim(manifest)) {
    throw new Error(`Instructions variant "${managed.variant}" is for Claude Code sessions and needs the ${CLAUDE_SHIM} shim; run "${CLI_NAME} project instructions use ${managed.variant}" to add it.`);
  }
  const agentsPath = path.join(projectRoot, 'AGENTS.md');
  const claudePath = path.join(projectRoot, 'CLAUDE.md');
  const stored = storedLock?.instructions?.sha256;
  const storedRules = storedLock?.instructions?.rules;
  if (!managed && !stored && rules.length === 0 && !storedRules) {
    // A block whose lock entry never got written (an interrupted "use") is still ours to remove.
    const peeked = [await peekManagedFile(agentsPath, 'AGENTS.md'), await peekManagedFile(claudePath, 'CLAUDE.md')];
    if (!peeked.some((text) => text !== null && (hasBlockMarker(text) || ruleNamesInText(text).length > 0))) return state;
  }
  state.active = true;
  const homeReal = await fs.realpath(os.homedir()).catch(() => null);
  const atHome = homeReal && await fs.realpath(projectRoot) === homeReal;
  if (managed && atHome) {
    throw new Error('Managed instructions never go in $HOME: a ~/AGENTS.md or ~/CLAUDE.md would load in every project under it. Remove "instructions.variant" from the $HOME profile.');
  }
  if (rules.length > 0 && atHome) {
    throw new Error('Opt-in rules never go in $HOME: a ~/AGENTS.md would load in every project under it. Remove "instructions.rules" from the $HOME profile.');
  }
  const blockFor = (content) => (content === null ? null : { begin: managed.begin, content });
  const record = (filePath, plan) => {
    if (plan.issue) state.issues.push(plan.issue);
    if (plan.warning) state.warnings.push(plan.warning);
    if (plan.write !== undefined) state.files.push({ path: filePath, next: plan.write });
  };

  // AGENTS.md is read by every tool, Claude Code through the CLAUDE.md import. Deleted only
  // when this pass removed its block and nothing else is left.
  const agentsText = managed || rules.length > 0 ? await readManagedFile(agentsPath, 'AGENTS.md') : await peekManagedFile(agentsPath, 'AGENTS.md');
  const agentsPlan = await planInstructionFile({
    label: 'AGENTS.md',
    text: agentsText,
    base: agentsText,
    block: blockFor(managed?.agents ?? null),
    storedSha: stored?.agents,
    isLeftover: (rest, removedBlock) => removedBlock && rest === ''
  });
  // Opt-in rule blocks follow the variant's, in the same file.
  const afterVariant = agentsPlan.write === undefined ? agentsText : agentsPlan.write;
  const rulesPlan = await planRuleBlocks({ label: 'AGENTS.md', text: agentsText, base: afterVariant, rules, storedRules });
  state.issues.push(...rulesPlan.issues);
  state.warnings.push(...rulesPlan.warnings);
  if (rulesPlan.next !== afterVariant) {
    const removedAll = (agentsPlan.removedBlock || rulesPlan.removedAny) && rulesPlan.next !== null && rulesPlan.next.trim() === '';
    agentsPlan.write = removedAll ? null : rulesPlan.next;
  }
  if (agentsPlan.write === agentsText) agentsPlan.write = undefined;
  record(agentsPath, agentsPlan);
  const agentsGone = agentsPlan.write === null;

  // CLAUDE.md, with the claude-code shim: it must import AGENTS.md, and a missing one is created
  // as that import (plus the variant's Claude block, if it has one). Without the shim, a block
  // left from before is still removed.
  const shim = hasClaudeShim(manifest);
  const claudeText = managed && shim ? await readManagedFile(claudePath, 'CLAUDE.md') : await peekManagedFile(claudePath, 'CLAUDE.md');
  if (managed && shim && claudeText !== null && !findClaudeImport(claudeText.split(/\r?\n/).map((line) => line.trim())).direct) {
    throw new Error(`CLAUDE.md does not import AGENTS.md, so Claude Code would never see the managed block; add a line "${AGENTS_IMPORT_LINE}".`);
  }
  if (shim || stored?.claude !== undefined || (claudeText !== null && hasBlockMarker(claudeText))) {
    const content = managed && shim ? managed.claude : null;
    record(claudePath, await planInstructionFile({
      label: 'CLAUDE.md',
      text: claudeText,
      base: claudeText === null && managed && shim ? `${AGENTS_IMPORT_LINE}\n` : claudeText,
      block: blockFor(content),
      storedSha: stored?.claude,
      // An import of an AGENTS.md this pass deletes would dangle.
      isLeftover: (rest, removedBlock) => (removedBlock && rest === '') || (agentsGone && rest === AGENTS_IMPORT_LINE)
    }));
  }

  // claudeMdExcludes: Claude Code loads every ancestor's CLAUDE.md, and this root carries its own.
  // Sync owns exactly the entries for the root's current skf ancestors; any other entry is the user's.
  const ancestors = await skfAncestors(projectRoot);
  const { entries, unsafe } = excludeEntries(ancestors);
  const ownedDirs = ancestors.filter((dir) => !unsafe.includes(dir));
  state.excludes = managed ? entries : [];
  if (managed) {
    for (const dir of unsafe) {
      state.issues.push(`cannot exclude ${printableOnly(dir)} from Claude Code: its path has glob characters, so its instruction files load in sessions here too.`);
    }
  }
  const settingsPath = path.join(projectRoot, CLAUDE_LOCAL_SETTINGS);
  const settingsText = await readManagedFile(settingsPath, CLAUDE_LOCAL_SETTINGS);
  let settings = {};
  if (settingsText !== null) {
    try {
      settings = JSON.parse(settingsText);
    } catch {
      throw new Error(`${CLAUDE_LOCAL_SETTINGS} is not valid JSON; fix it by hand, then run sync again.`);
    }
    if (!isPlainObject(settings)) throw new Error(`${CLAUDE_LOCAL_SETTINGS} must hold a JSON object.`);
  }
  const current = settings.claudeMdExcludes ?? [];
  if (!Array.isArray(current)) throw new Error(`${CLAUDE_LOCAL_SETTINGS} "claudeMdExcludes" must be an array.`);
  for (const entry of state.excludes.filter((item) => !current.includes(item))) {
    state.issues.push(`${CLAUDE_LOCAL_SETTINGS} does not exclude ${printableOnly(entry)}; run "${CLI_NAME} sync".`);
  }
  for (const entry of current.filter((item) => isOwnedExclude(item, ownedDirs) && !state.excludes.includes(item))) {
    state.issues.push(`${CLAUDE_LOCAL_SETTINGS} still excludes ${printableOnly(entry)}; run "${CLI_NAME} sync".`);
  }
  const merged = mergeExcludes(current, state.excludes, ownedDirs);
  if (JSON.stringify(merged) !== JSON.stringify(current)) {
    if ((await fs.lstat(path.join(projectRoot, '.claude')).catch(() => null))?.isSymbolicLink()) {
      throw new Error('.claude is a symlink; skill-forge will not write settings.local.json through it, since the target may be shared by other projects.');
    }
    if (await gitWorkTreeInfo(projectRoot)) {
      const { stdout } = await execFileAsync('git', ['-C', projectRoot, 'ls-files', '--', CLAUDE_LOCAL_SETTINGS], { env: gitEnvironment(), timeout: DOCTOR_GIT_TIMEOUT_MS });
      if (stdout.trim() !== '') {
        throw new Error(`${CLAUDE_LOCAL_SETTINGS} is tracked by git, so changing its exclude entries would change a committed file. Untrack it (it is personal), then run sync again.`);
      }
    }
    const next = { ...settings };
    if (merged.length > 0) next.claudeMdExcludes = merged;
    else delete next.claudeMdExcludes;
    state.settings = { path: settingsPath, next: Object.keys(next).length > 0 ? `${JSON.stringify(next, null, 2)}\n` : null };
  }
  return state;
}

async function applyManagedState(state) {
  for (const warning of state.warnings) console.log(chalk.yellow(`  ${warning}`));
  for (const { path: filePath, next } of [...state.files, ...(state.settings ? [state.settings] : [])]) {
    const shown = path.relative(process.cwd(), filePath) || path.basename(filePath);
    if (next === null) {
      await fs.remove(filePath);
      console.log(chalk.yellow(`  removed ${shown} (nothing left in it)`));
    } else {
      await fs.ensureDir(path.dirname(filePath));
      await fs.writeFile(filePath, next);
      console.log(chalk.green(`  updated ${shown}`));
    }
  }
}

/** This work tree's info/exclude line for the settings file sync writes (gitignore metacharacters escaped). */
function managedExcludeLine(git) {
  return `/${escapeGitignore(`${git.prefix}${CLAUDE_LOCAL_SETTINGS.split(path.sep).join('/')}`)}`;
}

/** The managed line already in this work tree's block, so overlay commands that rewrite the block keep it. */
async function keptManagedExcludeLines(git) {
  return (await readOverlayExclude(git) ?? []).filter((line) => line === managedExcludeLine(git));
}

/** registry.commit moves with unrelated registry commits; drift compares content only. */
function comparableProjectLock(lock) {
  if (!lock) return null;
  return JSON.stringify({ ...lock, registry: { ...lock.registry, commit: null } }, null, 2);
}

async function computeProjectState(projectRoot, { noHome = process.env.SKF_NO_HOME === '1' } = {}) {
  const registry = await readRegistry();
  const manifest = await readProjectManifest(projectRoot);
  const overlay = await readOverlayManifest(projectRoot);
  const catalog = await resolveCatalogSkills(projectRoot, registry, manifest, overlay);
  const resolution = resolveProjectProfile(registry, manifest, catalog);
  const { realDir, linkDirs } = projectSkillLayout(manifest);
  const targetDirs = [realDir, ...linkDirs];
  const managed = await resolveManagedInstructions(registry, manifest);
  const rules = await resolveOptInRules(registry, manifest);
  const instructionsLock = await instructionsLockEntry(managed, rules, hasClaudeShim(manifest), coreRuleSettings(registry, manifest), readRulesChosen(manifest));
  const expectedLock = await buildProjectLock(projectRoot, registry, resolution, 'registry', instructionsLock);
  const lockPath = projectLockPath(projectRoot);
  const storedLock = await fs.pathExists(lockPath) ? await fs.readJson(lockPath) : null;
  const managedState = await computeManagedState(projectRoot, { manifest, managed, rules, storedLock });
  const ignoredMode = generatedMode(manifest) === 'ignored';
  if (ignoredMode) assertGeneratedShim(manifest);
  const home = ignoredMode ? await homeProvidedSkills(projectRoot, resolution, noHome) : { provided: new Map(), conflicts: [] };
  const gitignore = await planGitignore(projectRoot, ignoredMode ? gitignoreBlockLines(resolution.locals) : null);

  const overlayResolved = resolveOverlay(registry, overlay, resolution, catalog);
  const expectedOverlayLock = overlayResolved.length > 0
    ? await buildProjectLock(projectRoot, registry, { resolved: overlayResolved, locals: [] }, 'overlay')
    : null;
  const storedOverlayLock = await fs.pathExists(overlayLockPath(projectRoot)) ? await fs.readJson(overlayLockPath(projectRoot)) : null;
  const git = overlay || storedOverlayLock || managedState.active ? await gitWorkTreeInfo(projectRoot) : null;
  if (overlayResolved.length > 0 && !git) {
    throw new Error(`${PROJECT_OVERLAY_NAME} needs a git work tree: it exists to keep skills out of a repository. Outside git, declare them in ${PROJECT_MANIFEST_NAME}.`);
  }

  const issues = [];
  if (!storedLock) {
    issues.push(`${PROJECT_LOCK_NAME} is missing; run "${CLI_NAME} sync".`);
  } else if (comparableProjectLock(storedLock) !== comparableProjectLock(expectedLock)) {
    issues.push(`${PROJECT_LOCK_NAME} is stale (manifest, registry, or local skill changed); run "${CLI_NAME} sync".`);
  }

  // Content is checked only in the real directory: the tool dirs are symlinks to
  // it, so walking them would re-report the same files under a second path.
  const vendored = [];
  for (const { name } of resolution.resolved) {
    const expected = expectedLock.skills[name];
    for (const dir of [realDir]) {
      const destPath = path.join(projectRoot, dir, name);
      if (home.provided.has(name)) {
        const duplicate = await fs.pathExists(destPath);
        vendored.push({ name, dir, status: duplicate ? 'home-duplicate' : 'home' });
        if (duplicate) issues.push(`${path.join(dir, name)} duplicates the $HOME copy (${name}@${home.provided.get(name)}); run "${CLI_NAME} sync" to prune it.`);
      } else if (!await fs.pathExists(destPath)) {
        vendored.push({ name, dir, status: 'missing' });
        issues.push(`${path.join(dir, name)} is missing; run "${CLI_NAME} sync".`);
      } else {
        const { integrity } = await hashTree(destPath);
        const status = integrity === expected.integrity ? 'clean' : 'differs';
        vendored.push({ name, dir, status });
        if (status === 'differs') issues.push(`${path.join(dir, name)} differs from the resolved skill; run "${CLI_NAME} sync".`);
      }
    }
  }

  if (expectedOverlayLock) {
    if (!storedOverlayLock) {
      issues.push(`overlay: ${PROJECT_OVERLAY_LOCK_NAME} is missing; run "${CLI_NAME} sync".`);
    } else if (comparableProjectLock(storedOverlayLock) !== comparableProjectLock(expectedOverlayLock)) {
      issues.push(`overlay: ${PROJECT_OVERLAY_LOCK_NAME} is stale (overlay or registry changed); run "${CLI_NAME} sync".`);
    }
  } else if (storedOverlayLock) {
    issues.push(`overlay: ${PROJECT_OVERLAY_LOCK_NAME} is left over from an emptied overlay; run "${CLI_NAME} sync".`);
  }
  for (const { name } of overlayResolved) {
    const destPath = path.join(projectRoot, realDir, name);
    if (!await fs.pathExists(destPath)) {
      vendored.push({ name, dir: realDir, status: 'missing' });
      issues.push(`overlay: ${path.join(realDir, name)} is missing; run "${CLI_NAME} sync".`);
    } else {
      const { integrity } = await hashTree(destPath);
      const status = integrity === expectedOverlayLock.skills[name].integrity ? 'clean' : 'differs';
      vendored.push({ name, dir: realDir, status });
      if (status === 'differs') issues.push(`overlay: ${path.join(realDir, name)} differs from the resolved skill; run "${CLI_NAME} sync".`);
    }
  }

  const resolvedNames = new Set(resolution.resolved.map(({ name }) => name));
  const overlayNames = new Set(overlayResolved.map(({ name }) => name));
  const overlayStaleNames = Object.keys(storedOverlayLock?.skills || {})
    .filter((name) => !overlayNames.has(name) && !resolvedNames.has(name));
  for (const name of overlayStaleNames) {
    if (await fs.pathExists(path.join(projectRoot, realDir, name))) {
      issues.push(`overlay: ${path.join(realDir, name)} is no longer in the overlay; run "${CLI_NAME} sync" to prune it.`);
    }
  }
  // The same per-work-tree block keeps the Claude settings file this checkout writes out of git.
  const overlayExclude = git
    ? [
        ...(overlay ? overlayExcludeLines(git, overlayNames, { manifest: true, lock: overlayResolved.length > 0 }) : []),
        ...(managedState.excludes.length > 0 ? [managedExcludeLine(git)] : [])
      ]
    : [];
  if (git && JSON.stringify(await readOverlayExclude(git) ?? []) !== JSON.stringify(overlayExclude)) {
    issues.push(`overlay: this work tree's block in ${git.excludePath} is out of date; run "${CLI_NAME} sync".`);
  }

  const staleNames = Object.entries(storedLock?.skills || {})
    .filter(([name, entry]) => isManagedSource(entry.source) && !resolvedNames.has(name) && SKILL_NAME_PATTERN.test(name))
    .map(([name]) => name);
  for (const name of staleNames) {
    for (const dir of [realDir]) {
      if (await fs.pathExists(path.join(projectRoot, dir, name))) {
        issues.push(`${path.join(dir, name)} is no longer in the profile; run "${CLI_NAME} sync" to prune it.`);
      }
    }
  }

  for (const dir of linkDirs) {
    const info = await toolDirLinkStatus(projectRoot, dir, realDir);
    if (info.status === 'missing') {
      issues.push(`${dir} is missing; run "${CLI_NAME} sync".`);
    } else if (info.status === 'real-dir') {
      issues.push(`${dir} is a directory; it should be a symlink to ${info.expected}. Run "${CLI_NAME} sync".`);
    } else if (info.status === 'wrong-target') {
      issues.push(`${dir} points at ${info.actual}; expected ${info.expected}. Run "${CLI_NAME} sync".`);
    }
  }

  // Copies left in dirs the current tool set no longer targets (e.g. after
  // narrowing tools to claude-code only). Declared local paths are exempt.
  const inactiveDirs = allCandidateSkillDirs().filter((dir) => !targetDirs.includes(dir));
  const inactiveLinks = [];
  for (const dir of inactiveDirs) {
    const stat = await fs.lstat(path.join(projectRoot, dir)).catch(() => null);
    if (stat?.isSymbolicLink()) {
      inactiveLinks.push(dir);
      issues.push(`${dir} is not a declared shim; run "${CLI_NAME} sync" to remove the link.`);
    }
  }
  const localPaths = new Set(resolution.locals.map(({ relPath }) => path.normalize(relPath)));
  const registryNames = new Set([
    ...resolvedNames,
    ...Object.entries(storedLock?.skills || {})
      .filter(([, entry]) => isManagedSource(entry.source))
      .map(([name]) => name),
    ...overlayNames,
    ...Object.keys(storedOverlayLock?.skills || {})
  ]);
  const orphaned = [];
  for (const name of registryNames) {
    for (const dir of inactiveDirs.filter((entry) => !inactiveLinks.includes(entry))) {
      const relPath = path.join(dir, name);
      if (localPaths.has(path.normalize(relPath))) continue;
      if (await fs.pathExists(path.join(projectRoot, relPath))) {
        orphaned.push(relPath);
        issues.push(`${relPath} is not a declared shim; run "${CLI_NAME} sync" to prune it.`);
      }
    }
  }

  issues.push(...managedState.issues);

  const notices = [];
  if (gitignore.changed) {
    issues.push(ignoredMode
      ? `.gitignore ${gitignore.hadBlock ? 'has an out-of-date' : 'lacks the'} "${GITIGNORE_BLOCK_START}" block; run "${CLI_NAME} sync".`
      : `.gitignore still has the "${GITIGNORE_BLOCK_START}" block, but "generated" is not "ignored"; run "${CLI_NAME} sync" to remove it.`);
  }
  if (ignoredMode) {
    for (const { name, version, ranges, full, other } of home.conflicts) {
      if (other) {
        issues.push(`$HOME has another skill named ${name} (${other}@${version}), not this repo's ${full}; Claude Code prefers the personal copy, so remove it from ~/${PROJECT_MANIFEST_NAME} and run "${CLI_NAME} home sync".`);
        continue;
      }
      issues.push(`$HOME has ${name}@${version}, outside this repo's range ${ranges.join(', ')}; Claude Code prefers the personal copy, so update the $HOME profile ("${CLI_NAME} home sync") or this range.`);
    }
    const tree = git ?? await gitWorkTreeInfo(projectRoot);
    if (!tree) {
      notices.push('not a git work tree: the git checks for "generated": "ignored" were skipped.');
    } else try {
      const dir = toPosix(realDir);
      for (const relPath of await gitTrackedPaths(projectRoot, resolution.resolved.map(({ name }) => `${dir}/${name}`))) {
        issues.push(`${relPath} is still tracked; run "${CLI_NAME} project generated ignored" (it untracks the copies; the files stay).`);
      }
      // Ignore rules are judged against the block sync would write; with the block stale they would only repeat that issue.
      if (!gitignore.changed) {
        const copies = [];
        for (const { name } of resolution.resolved) {
          if (!home.provided.has(name) && await fs.pathExists(path.join(projectRoot, realDir, name, 'SKILL.md'))) copies.push(`${dir}/${name}/SKILL.md`);
        }
        const localFiles = resolution.locals.map(({ relPath }) => `${toPosix(path.normalize(relPath))}/SKILL.md`);
        const link = toPosix(linkDirs.find((entry) => entry === SKILL_COMPAT_SHIMS['claude-code']));
        const ignored = await gitIgnoredPaths(projectRoot, [...copies, ...localFiles, ...(localFiles.length > 0 ? [link] : [])]);
        for (const file of copies.filter((entry) => !ignored.has(entry))) {
          issues.push(`${path.posix.dirname(file)} is not ignored by git, though the block ignores it; a later .gitignore rule re-includes it.`);
        }
        for (const file of localFiles.filter((entry) => ignored.has(entry))) {
          issues.push(`${path.posix.dirname(file)} is a repo skill but git ignores it; fix .gitignore so it stays committed.`);
        }
        if (ignored.has(link)) {
          issues.push(`${link} is ignored by git, so threads and DD jobs cannot see this repo's own skills; remove that ignore line.`);
        }
      }
      // What `skf-cloud.mjs setup` installed here for the project (docs/LOCAL-SETUP.md) is its own to keep.
      const setupState = await fs.readJson(path.join(projectRoot, '.claude', 'skill-forge', 'state.json')).catch(() => null);
      const declared = new Set([
        ...Object.keys(setupState?.skillSources ?? {}), ...resolvedNames, ...overlayNames, ...staleNames, ...overlayStaleNames,
        ...resolution.locals.map(({ relPath }) => path.basename(relPath))
      ]);
      const entries = await fs.readdir(path.join(projectRoot, realDir), { withFileTypes: true }).catch(() => []);
      for (const entry of entries.filter((item) => item.isDirectory() && !declared.has(item.name)).sort((a, b) => a.name.localeCompare(b.name))) {
        issues.push(`${dir}/${printableOnly(entry.name)} is not declared; add it to skills.local or remove it (git ignores it, so it would never be committed).`);
      }
    } catch (error) {
      // Like project doctor's layout rules: a git failure is reported, it never fails sync.
      notices.push(`the git checks for "generated": "ignored" were skipped (${error.message}).`);
    }
  }

  return {
    registry, manifest, resolution, realDir, linkDirs, targetDirs, expectedLock, storedLock, staleNames, orphaned, inactiveLinks, vendored, issues,
    overlay, overlayResolved, expectedOverlayLock, storedOverlayLock, overlayStaleNames, overlayExclude, git, managed, rules, managedState,
    ignoredMode, home, gitignore, notices
  };
}

/**
 * Sync writes and removes under the skills folder, so it must be this project's own folder: a
 * committed symlink there could point sync's removals at another tree (for example $HOME's skills).
 */
async function assertRealSkillDirInside(projectRoot, realDir) {
  const dir = path.join(projectRoot, realDir);
  const stat = await fs.lstat(dir).catch(() => null);
  if (!stat) return;
  const root = await fs.realpath(projectRoot);
  const real = await fs.realpath(dir).catch(() => null);
  if (stat.isSymbolicLink() || !real || !real.startsWith(root + path.sep)) {
    throw new Error(`${toPosix(realDir)} is a symlink or resolves outside this project; Skill Forge only writes its own folder. Replace it with a real directory.`);
  }
}

/**
 * Takes the skills sync now manages out of the record of `skf-cloud.mjs setup` (docs/LOCAL-SETUP.md), which filled the
 * folder before the first sync: from then on it neither updates nor removes them.
 */
async function dropFromSetupRecord(projectRoot, names) {
  const file = path.join(await fs.realpath(projectRoot), '.claude', 'skill-forge', 'state.json');
  if (await fs.realpath(file).catch(() => null) !== file) return; // none, or reached through a link
  const state = await fs.readJson(file).catch(() => null);
  const ours = (dest) => names.has(/[\\/]\.claude[\\/]skills[\\/]([^\\/]+)[\\/]/.exec(dest)?.[1]);
  if (!state?.files || !Object.keys(state.files).some(ours)) return;
  const without = (record, drop) => record && Object.fromEntries(Object.entries(record).filter(([key]) => !drop(key)));
  await fs.writeJson(file, {
    ...state, files: without(state.files, ours), skillSources: without(state.skillSources, (name) => names.has(name)),
    versions: without(state.versions, (key) => key.startsWith('skill:') && names.has(key.slice('skill:'.length)))
  }, { spaces: 2 });
}

async function syncProject(projectRoot, options = {}) {
  // Persist a schemaVersion 1 manifest's migration, so the old shape is rewritten
  // once rather than re-derived on every read.
  // Persist a schemaVersion 1 manifest's migration, so the old shape is rewritten
  // once rather than re-derived on every read.
  const rawManifest = await fs.readJson(projectManifestPath(projectRoot)).catch(() => null);
  if (rawManifest && manifestNeedsMigration(rawManifest)) {
    await writeProjectManifest(projectRoot, migrateManifest(rawManifest));
    console.log(chalk.yellow(`  migrated ${PROJECT_MANIFEST_NAME} to schemaVersion 2 ("tools" -> "skills.shims")`));
  }

  const state = await computeProjectState(projectRoot, options);
  const { resolution, realDir, linkDirs, targetDirs, expectedLock, storedLock, overlayResolved, expectedOverlayLock, storedOverlayLock } = state;
  await assertRealSkillDirInside(projectRoot, realDir);

  // One real copy, in the tool-neutral directory. A copy either lock owns may be replaced:
  // a skill can move between the tracked profile and the overlay.
  const ownedByLock = (name) => isManagedSource(storedLock?.skills?.[name]?.source) || Boolean(storedOverlayLock?.skills?.[name]);
  const vendor = async ({ name, skill }, lock, label) => {
    const sourcePath = skillSourceDir(skill);
    const destPath = path.join(projectRoot, realDir, name);
    // A locked copy kept while SKF Cloud cannot give it is its own source.
    if (path.resolve(sourcePath) === path.resolve(destPath)) return;
    if (await fs.pathExists(destPath)) {
      const { integrity } = await hashTree(destPath);
      if (!ownedByLock(name) && integrity !== lock.skills[name].integrity) {
        throw new Error(`${path.join(realDir, name)} exists but is not managed by Skill Forge. Declare it in skills.local, rename it, or remove it.`);
      }
      await fs.remove(destPath);
    }
    await fs.ensureDir(path.dirname(destPath));
    await fs.copy(sourcePath, destPath);
    console.log(chalk.green(`  ${name}@${skill.version} -> ${targetDirs.join(', ')}${label}`));
  };
  for (const entry of resolution.resolved) {
    if (!state.home.provided.has(entry.name)) {
      await vendor(entry, expectedLock, '');
      continue;
    }
    const destPath = path.join(projectRoot, realDir, entry.name);
    const exists = await fs.pathExists(destPath);
    // Only a copy that is byte-for-byte the resolved skill goes; anything else is the user's to settle.
    if (exists && (await hashTree(destPath)).integrity !== expectedLock.skills[entry.name].integrity) {
      throw new Error(`${path.join(realDir, entry.name)} differs from ${entry.name}@${entry.skill.version}, and the $HOME profile provides it; remove the folder, or sync with --no-home to keep a project copy.`);
    }
    if (exists) {
      await fs.remove(destPath);
      console.log(chalk.yellow(`  pruned ${path.join(realDir, entry.name)}: the $HOME profile provides ${entry.name}@${state.home.provided.get(entry.name)}`));
    } else {
      console.log(chalk.green(`  ${entry.name}: using the $HOME copy (${state.home.provided.get(entry.name)})`));
    }
  }
  for (const entry of overlayResolved) await vendor(entry, expectedOverlayLock, ' (overlay)');
  await dropFromSetupRecord(projectRoot, new Set([...resolution.resolved, ...overlayResolved].map(({ name }) => name)));

  // Every tool directory is a link to that copy. Done after the copies exist so
  // a link never briefly resolves to nothing.
  const managedNames = new Set([
    ...resolution.resolved.map(({ name }) => name),
    ...Object.entries(storedLock?.skills || {})
      .filter(([, entry]) => isManagedSource(entry.source))
      .map(([name]) => name),
    ...overlayResolved.map(({ name }) => name),
    ...Object.keys(storedOverlayLock?.skills || {})
  ]);
  for (const dir of linkDirs) {
    if (await ensureToolDirLink(projectRoot, dir, realDir, managedNames)) {
      console.log(chalk.green(`  ${dir} -> ${toolDirLinkTarget(projectRoot, dir, realDir)} (compat shim)`));
    }
  }

  for (const dir of state.inactiveLinks) {
    await fs.remove(path.join(projectRoot, dir));
    console.log(chalk.yellow(`  removed ${dir} (no longer a declared shim)`));
  }

  for (const name of state.staleNames) {
    const destPath = path.join(projectRoot, realDir, name);
    if (await fs.pathExists(destPath)) {
      await fs.remove(destPath);
      console.log(chalk.yellow(`  pruned ${path.join(realDir, name)}`));
    }
  }

  for (const name of state.overlayStaleNames) {
    const destPath = path.join(projectRoot, realDir, name);
    if (await fs.pathExists(destPath)) {
      await fs.remove(destPath);
      console.log(chalk.yellow(`  pruned ${path.join(realDir, name)} (overlay)`));
    }
  }

  for (const relPath of state.orphaned) {
    await fs.remove(path.join(projectRoot, relPath));
    console.log(chalk.yellow(`  pruned ${relPath} (not a declared shim)`));
  }

  // A narrowed tool set shouldn't leave husk directories behind: drop inactive
  // candidate dirs (and their parents) once they are empty.
  for (const dir of allCandidateSkillDirs()) {
    if (targetDirs.includes(dir)) continue;
    let current = path.join(projectRoot, dir);
    while (current !== projectRoot) {
      const entries = await fs.readdir(current).catch(() => null);
      if (!entries || entries.length > 0) break;
      await fs.remove(current);
      current = path.dirname(current);
    }
  }

  await applyManagedState(state.managedState);
  if (state.gitignore.changed) {
    if (state.gitignore.next === null) await fs.remove(state.gitignore.file);
    else await fs.writeFile(state.gitignore.file, state.gitignore.next);
    console.log(chalk.green(`  .gitignore: ${state.ignoredMode ? 'wrote' : 'removed'} the skill-forge generated block`));
  }

  await fs.writeJson(projectLockPath(projectRoot), expectedLock, { spaces: 2 });
  if (expectedOverlayLock) {
    await fs.writeJson(overlayLockPath(projectRoot), expectedOverlayLock, { spaces: 2 });
  } else if (storedOverlayLock) {
    await fs.remove(overlayLockPath(projectRoot));
  }
  if (state.git) await writeOverlayExclude(state.git, state.overlayExclude);

  const git = state.git ?? await gitWorkTreeInfo(projectRoot);
  if (git) {
    for (const name of await dropTrackedFromOverlayExcludes(git, resolution.resolved.map(({ name: n }) => n))) {
      console.log(chalk.yellow(`  ${name} is now tracked; removed it from overlay exclude blocks in ${git.excludePath}`));
    }
  }

  const overlayCount = state.overlay ? `, ${overlayResolved.length} overlay` : '';
  console.log(chalk.green(`Wrote ${PROJECT_LOCK_NAME} (${resolution.resolved.length} registry, ${resolution.locals.length} local skill(s)${overlayCount}).`));
  for (const notice of state.notices) console.log(chalk.gray(`  note: ${notice}`));
}

program
  .command('list')
  .description('List available skills')
  .option('--all', 'Include all tracked skill inventory')
  .action(async (options) => {
    try {
      const registry = await readRegistry();
      const skills = getSkillEntries(registry, {
        installableOnly: !options.all
      });

      console.log(chalk.blue.bold(options.all ? '\nAll Skills:' : '\nAvailable Skills:'));
      if (skills.length === 0) {
        console.log(chalk.yellow('  No skills found.'));
      } else {
        for (const skill of skills) {
          const installable = skill.installable ? 'installable' : 'tracked';
          console.log(`- ${skillKey(skill)} (${installable}, v${skill.version})`);
        }
      }
      console.log();
    } catch (error) {
      console.error(chalk.red('Error listing skills:'), error.message);
      process.exitCode = 1;
    }
  });

const skillCommand = program
  .command('skill')
  .description('Read, write, and delete skill inventory artifacts (agent-facing; auto-runs lock + validate on mutation)');

skillCommand
  .command('list')
  .description('List skills in the registry')
  .option('--all', 'Include tracked (non-installable) skills')
  .option('--json', 'Output structured JSON')
  .action(async (options) => {
    try {
      const registry = await readRegistry();
      const skills = getSkillEntries(registry, { installableOnly: !options.all });

      if (options.json) {
        const summaries = await Promise.all(skills.map(async (skill) => ({
          ...toSkillSummary(skill),
          description: await readSkillDescription(skill)
        })));
        console.log(JSON.stringify(summaries, null, 2));
        return;
      }

      console.log(chalk.blue.bold(options.all ? '\nAll Skills:' : '\nAvailable Skills:'));
      if (skills.length === 0) {
        console.log(chalk.yellow('  No skills found.'));
      } else {
        for (const skill of skills) {
          const installable = skill.installable ? 'installable' : 'tracked';
          console.log(`- ${skillKey(skill)} (${installable}, v${skill.version})`);
        }
      }
      console.log();
    } catch (error) {
      printSkillError(options, `Error listing skills: ${error.message}`);
    }
  });

skillCommand
  .command('read <name>')
  .description("Print a skill's SKILL.md and companion file contents plus registry metadata")
  .option('--json', 'Output structured JSON')
  .action(async (name, options) => {
    try {
      const registry = await readRegistry();
      const { skill, ambiguous, matches } = resolveSkill(registry, name);
      if (!skill) throw new Error(`Skill "${name}" not found.`);
      if (ambiguous) throw new Error(`Multiple skills named "${name}" found: ${matches.map(skillKey).join(', ')}. Use a scoped name.`);

      const skillDir = assertPathWithinInventorySkills(skill.path);
      const body = await fs.readFile(path.join(skillDir, 'SKILL.md'), 'utf8');
      const companionPaths = (await listFilesRecursive(skillDir))
        .map((filePath) => path.relative(skillDir, filePath))
        .filter((relPath) => !isSkillMdRelPath(relPath));
      const companions = {};
      for (const relPath of companionPaths) {
        companions[relPath] = await fs.readFile(path.join(skillDir, relPath), 'utf8');
      }

      if (options.json) {
        console.log(JSON.stringify({ ...toSkillSummary(skill), body, companions }, null, 2));
        return;
      }

      console.log(chalk.blue.bold(`\n${skillKey(skill)} (v${skill.version})`));
      console.log(chalk.gray(`tags: ${(skill.tags || []).join(', ') || '—'} | installable: ${skill.installable} | path: ${skill.path}`));
      if (companionPaths.length > 0) console.log(chalk.gray(`companions: ${companionPaths.join(', ')}`));
      console.log();
      console.log(chalk.blue.bold('--- SKILL.md ---'));
      console.log(body);
      for (const relPath of companionPaths) {
        console.log(chalk.blue.bold(`\n--- ${relPath} ---`));
        console.log(companions[relPath]);
      }
    } catch (error) {
      printSkillError(options, `Error reading skill: ${error.message}`);
    }
  });

skillCommand
  .command('write <name>')
  .description("Create or update a skill's SKILL.md and companion files, optionally remove companion files, and sync the registry (auto-runs lock + validate)")
  .option('--set-version <semver>', 'Registry version, e.g. 0.2.0 (required when creating a new skill; named --set-version to avoid colliding with the global -V/--version flag)')
  .option('--tags <list>', 'Comma-separated tags; replaces existing tags when provided')
  .option('--requires <text>', 'Product or connector the skill needs to work, e.g. "Briefed connector"; an empty value removes it')
  .option('--load-with <list>', 'Comma-separated skills to load with this one (registry skills, or third-party skills in the SKF Cloud catalog), e.g. "ui-design-tokens,phone-usability"; replaces the list, an empty value removes it')
  .option('--installable <bool>', '"true" or "false"; defaults to "true" for new skills, unchanged on update')
  .option('--file <assignment>', 'Additional file to write, formatted <relative-path>=<local-source-path>; repeatable. Use "SKILL.md=<path>" instead of stdin, or any other relative path for a companion file', (value, previous) => [...previous, value], [])
  .option('--remove-file <relativePath>', 'Companion file to delete from the skill directory; repeatable. Cannot remove "SKILL.md" — use "skill delete" to remove the whole skill', (value, previous) => [...previous, value], [])
  .option('--skip-skill-md', 'Leave SKILL.md untouched (only valid when updating an existing skill); use for companion/metadata/removal-only changes')
  .option('--json', 'Output structured JSON')
  .action(async (name, options) => {
    try {
      if (!SKILL_NAME_PATTERN.test(name)) {
        throw new Error(`Invalid skill name "${name}". Use lowercase letters, digits, and hyphens (e.g. "my-skill").`);
      }
      if (options.setVersion && !SEMVER_PATTERN.test(options.setVersion)) {
        throw new Error(`Invalid --set-version "${options.setVersion}". Use semver, e.g. "0.1.0".`);
      }
      if (options.installable !== undefined && !['true', 'false'].includes(options.installable)) {
        throw new Error('--installable must be "true" or "false".');
      }
      if (options.requires !== undefined && options.requires.trim() && !isValidRequires(options.requires.trim())) {
        throw new Error(`--requires must be ${REQUIRES_RULE}, e.g. "Briefed connector".`);
      }

      const fileAssignments = options.file.map(parseFileAssignment);
      assertNoDuplicateRelPaths(fileAssignments.map((assignment) => assignment.relPath), '--file');
      const skillMdAssignment = fileAssignments.find((assignment) => assignment.relPath === 'SKILL.md');
      const companionAssignments = fileAssignments.filter((assignment) => assignment.relPath !== 'SKILL.md');
      if (options.skipSkillMd && skillMdAssignment) {
        throw new Error('--skip-skill-md and --file SKILL.md=<path> are mutually exclusive.');
      }

      const removeFiles = options.removeFile.map((relPath) => {
        const safe = assertSafeRelativePath(relPath, '--remove-file path');
        if (isSkillMdRelPath(safe)) {
          throw new Error('Cannot remove "SKILL.md" via --remove-file; use "skill delete" to remove the whole skill.');
        }
        return safe;
      });
      assertNoDuplicateRelPaths(removeFiles, '--remove-file');
      const overlap = removeFiles.find((relPath) => fileAssignments.some((assignment) => assignment.relPath === relPath));
      if (overlap) throw new Error(`"--file" and "--remove-file" both target "${overlap}"; that's ambiguous.`);

      const registry = await readRegistry();
      const existingIndex = registry.skills.findIndex((skill) => skill.scope === 'custom' && skill.name === name);
      const isNew = existingIndex === -1;
      if (isNew && !options.setVersion) throw new Error('--set-version is required when creating a new skill.');
      if (isNew && options.skipSkillMd) throw new Error('--skip-skill-md cannot be used when creating a new skill; SKILL.md is required.');
      if (options.loadWith !== undefined) {
        const list = splitTags(options.loadWith);
        // A name the registry lacks is a third-party skill from the SKF Cloud catalog (spec #190).
        const known = new Map(registry.skills.map((s) => [s.name, s]));
        const unusable = (s) => s.installable === false || (s.tags || []).includes('retired');
        const bad = list.filter((other) => other === name || !SKILL_NAME_PATTERN.test(other) || (known.has(other) && unusable(known.get(other))));
        if (list.length > LOAD_WITH_MAX || new Set(list).size !== list.length || bad.length) {
          throw new Error(`--load-with must name 1 to ${LOAD_WITH_MAX} other installable registry skills or SKF Cloud catalog skills, each once${bad.length ? `; not usable: ${bad.join(', ')}` : ''}.`);
        }
      }

      const skillDir = path.join(REPO_ROOT, 'inventory/skills', name);

      // Preflight: resolve and validate everything in memory before touching the filesystem,
      // so a bad input (missing local file, bad frontmatter) never leaves a partial write behind.
      let body = null;
      if (!options.skipSkillMd) {
        if (!skillMdAssignment) assertSkillMdStdinAvailable(Boolean(process.stdin.isTTY));
        if (skillMdAssignment) await assertLocalSourceFile('SKILL.md', skillMdAssignment.localPath, path.join(skillDir, 'SKILL.md'));
        body = skillMdAssignment ? await fs.readFile(skillMdAssignment.localPath, 'utf8') : await readStdin();
        if (!body.trim()) {
          throw new Error('No SKILL.md content received (via stdin or --file SKILL.md=<path>). Pass --skip-skill-md to leave SKILL.md untouched on an update.');
        }

        const frontmatter = parseFrontmatter(body);
        if (!frontmatter) throw new Error('SKILL.md content is missing YAML frontmatter (--- name/description ---).');
        if (!frontmatter.name) throw new Error('Frontmatter is missing required field "name".');
        if (!frontmatter.description) throw new Error('Frontmatter is missing required field "description".');
        if (frontmatter.name !== name) throw new Error(`Frontmatter name "${frontmatter.name}" does not match "${name}".`);
        if (frontmatter.version) throw new Error('Frontmatter must not include "version"; pass --set-version instead.');
      }

      for (const { relPath, localPath } of companionAssignments) {
        await assertLocalSourceFile(relPath, localPath, path.join(skillDir, relPath));
      }

      const removalPlans = [];
      for (const relPath of removeFiles) {
        const destPath = path.join(skillDir, relPath);
        const stat = await fs.stat(destPath).catch(() => null);
        if (stat && stat.isDirectory()) {
          throw new Error(`--remove-file "${relPath}" is a directory; refusing to remove it recursively. Remove its files individually.`);
        }
        removalPlans.push({ relPath, destPath, exists: Boolean(stat) });
      }

      // Mutate: preflight passed. Failures here are genuine I/O/registry issues.
      // New-skill dirs are rolled back only if the registry entry was never written.
      // Any durable change sets partial: true on JSON errors so agents can re-issue write.
      const skillDirExistedBefore = await fs.pathExists(skillDir);
      let mutated = false;
      let registryWritten = false;
      const removedFiles = [];
      const removeNotices = [];

      try {
        await fs.ensureDir(skillDir);
        if (!options.skipSkillMd) {
          await fs.writeFile(path.join(skillDir, 'SKILL.md'), body.endsWith('\n') ? body : `${body}\n`);
          mutated = true;
        }
        for (const { relPath, localPath } of companionAssignments) {
          const destPath = path.join(skillDir, relPath);
          await fs.ensureDir(path.dirname(destPath));
          await fs.copy(localPath, destPath, { overwrite: true });
          mutated = true;
        }

        for (const { relPath, destPath, exists } of removalPlans) {
          if (exists) {
            await fs.remove(destPath);
            await pruneEmptyParents(path.dirname(destPath), skillDir);
            removedFiles.push(relPath);
            mutated = true;
          } else {
            removeNotices.push(`--remove-file "${relPath}" not found; nothing removed.`);
          }
        }

        const entry = isNew
          ? {
              type: 'skill',
              name,
              version: options.setVersion,
              scope: 'custom',
              path: `inventory/skills/${name}`,
              installable: options.installable === undefined ? true : options.installable === 'true',
              tags: options.tags ? splitTags(options.tags) : []
            }
          : { ...registry.skills[existingIndex] };

        if (!isNew) {
          if (options.setVersion) entry.version = options.setVersion;
          if (options.tags) entry.tags = splitTags(options.tags);
          if (options.installable !== undefined) entry.installable = options.installable === 'true';
        }
        if (options.requires !== undefined) {
          if (options.requires.trim()) entry.requires = options.requires.trim();
          else delete entry.requires;
        }
        if (options.loadWith !== undefined) {
          const list = splitTags(options.loadWith);
          if (list.length) entry.loadWith = list;
          else delete entry.loadWith;
        }

        if (isNew) registry.skills.push(entry);
        else registry.skills[existingIndex] = entry;

        await writeRegistry(registry);
        registryWritten = true;
        mutated = true;
        await writeLock({ silent: options.json });
        mutated = true;

        const { errors, warnings: validationWarnings } = await validateRegistry();
        const warnings = [...removeNotices, ...validationWarnings];
        if (!options.json) for (const warning of warnings) console.log(chalk.yellow(`Warning: ${warning}`));

        if (errors.length > 0) {
          const message = `Skill "${name}" was written but registry validation failed; fix and re-run "${CLI_NAME} validate".`;
          if (options.json) {
            console.log(JSON.stringify({ error: message, errors, warnings, partial: true }, null, 2));
          } else {
            for (const error of errors) console.error(chalk.red(`Error: ${error}`));
            console.error(chalk.red(message));
          }
          process.exitCode = 1;
          return;
        }

        if (options.json) {
          console.log(JSON.stringify({ action: isNew ? 'created' : 'updated', skill: toSkillSummary(entry), removedFiles, warnings }, null, 2));
          return;
        }
        console.log(chalk.green(`${isNew ? 'Created' : 'Updated'} ${skillKey(entry)} (v${entry.version}).`));
        if (removedFiles.length > 0) console.log(chalk.gray(`Removed: ${removedFiles.join(', ')}`));
      } catch (mutationError) {
        if (isNew && !skillDirExistedBefore && !registryWritten) {
          await fs.remove(skillDir).catch(() => {});
          mutated = false;
        }
        if (mutated) mutationError.partial = true;
        throw mutationError;
      }
    } catch (error) {
      printSkillError(
        options,
        `Error writing skill: ${error.message}`,
        error.partial ? { partial: true } : {}
      );
    }
  });

skillCommand
  .command('delete <name>')
  .description('Delete a skill from inventory and the registry (auto-runs lock + validate)')
  .option('-y, --yes', 'Confirm deletion (required — there is no interactive prompt)')
  .option('--json', 'Output structured JSON')
  .action(async (name, options) => {
    try {
      if (!options.yes) throw new Error('Refusing to delete without --yes.');

      const registry = await readRegistry();
      const { skill, ambiguous, matches } = resolveSkill(registry, name);
      if (!skill) throw new Error(`Skill "${name}" not found.`);
      if (ambiguous) throw new Error(`Multiple skills named "${name}" found: ${matches.map(skillKey).join(', ')}. Use a scoped name.`);

      const resolvedSkillPath = assertPathWithinInventorySkills(skill.path);
      registry.skills = registry.skills.filter((entry) => entry !== skill);
      await fs.remove(resolvedSkillPath);
      // Its showcase (docs/SHOWCASE.md) goes with it, or validate would fail on the orphan folder.
      // Only when no other registry entry keeps the name, and only a plain skill-name folder.
      if (SHOWCASE_NAME.test(skill.name) && !registry.skills.some((entry) => entry.name === skill.name)) {
        await fs.remove(path.join(REPO_ROOT, SHOWCASE_DIR, skill.name));
      }
      await writeRegistry(registry);
      await writeLock({ silent: options.json });
      const { errors, warnings } = await validateRegistry();
      if (!options.json) for (const warning of warnings) console.log(chalk.yellow(`Warning: ${warning}`));

      if (errors.length > 0) {
        const message = `Skill "${name}" was deleted but registry validation failed; fix and re-run "${CLI_NAME} validate".`;
        if (options.json) {
          console.log(JSON.stringify({ error: message, errors, warnings, partial: true }, null, 2));
        } else {
          for (const error of errors) console.error(chalk.red(`Error: ${error}`));
          console.error(chalk.red(message));
        }
        process.exitCode = 1;
        return;
      }

      if (options.json) {
        console.log(JSON.stringify({ action: 'deleted', name, warnings }, null, 2));
        return;
      }
      console.log(chalk.green(`Deleted ${skillKey(skill)}.`));
    } catch (error) {
      printSkillError(options, `Error deleting skill: ${error.message}`);
    }
  });

/** Local profiles this machine can see: the registry repo itself, and $HOME. */
function localProfileRoots() {
  const roots = [{ kind: 'project', root: REPO_ROOT }];
  const home = os.homedir();
  if (path.resolve(home) !== path.resolve(REPO_ROOT)) {
    roots.push({ kind: 'home', root: home });
  }
  return roots;
}

/**
 * Profiles whose declared range for `skillName` does not satisfy `version`.
 * Missing or unreadable manifests are skipped — a broken home profile must
 * not fail a registry version write.
 */
async function collectStalePins(skillName, version) {
  const stale = [];
  for (const { kind, root } of localProfileRoots()) {
    if (!await fs.pathExists(projectManifestPath(root))) continue;
    let manifest;
    try {
      manifest = await readProjectManifest(root);
    } catch {
      continue;
    }
    for (const declared of [shortOf(skillName), `${OFFICIAL_NAMESPACE}/${shortOf(skillName)}`]) {
      const range = manifest.skills?.dependencies?.[declared];
      if (!range) continue;
      let ok = false;
      try {
        ok = satisfiesRange(version, range);
      } catch {
        ok = false;
      }
      if (!ok) stale.push({ kind, root, range, declared });
    }
  }
  return stale;
}

async function rewritePins(stalePins, nextVersion) {
  const nextRange = `^${nextVersion}`;
  const updated = [];
  for (const pin of stalePins) {
    const manifest = await readProjectManifest(pin.root);
    const from = manifest.skills.dependencies[pin.declared];
    manifest.skills.dependencies[pin.declared] = nextRange;
    await writeProjectManifest(pin.root, manifest);
    updated.push({ kind: pin.kind, root: pin.root, from, to: nextRange });
  }
  return updated;
}

function formatPinList(pins) {
  return pins.map((pin) => `  ${pin.kind} (${pin.root}): ${pin.range}`).join('\n');
}

/**
 * After a version write, offer to retarget local profile ranges that the new
 * version no longer satisfies. `--json` never prompts; `--update-pins` applies
 * without asking. Silent except for the TTY confirm — the caller prints.
 */
async function maybeUpdateStalePins(skillName, nextVersion, options) {
  const stalePins = await collectStalePins(skillName, nextVersion);
  if (stalePins.length === 0) return { stalePins: [], updatedPins: [] };

  let shouldUpdate = Boolean(options.updatePins);
  if (!shouldUpdate && !options.json && process.stdin.isTTY) {
    const answer = await inquirer.prompt([{
      type: 'confirm',
      name: 'update',
      message: `Update ${stalePins.length} profile pin(s) to ^${nextVersion}?\n${formatPinList(stalePins)}`,
      default: true
    }]);
    shouldUpdate = answer.update;
  }

  if (shouldUpdate) {
    return { stalePins: [], updatedPins: await rewritePins(stalePins, nextVersion) };
  }

  return {
    stalePins,
    updatedPins: [],
    pinWarning: `Skill "${skillName}"@${nextVersion} does not satisfy ${stalePins.length} profile pin(s). Re-run with --update-pins, or run "${CLI_NAME} project add ${skillName}" / "${CLI_NAME} home add ${skillName}" in each consumer.`
  };
}

function printPinResult(nextVersion, pinResult) {
  if (pinResult.updatedPins.length > 0) {
    console.log(chalk.green(`Updated ${pinResult.updatedPins.length} profile pin(s) to ^${nextVersion}.`));
    console.log(chalk.gray(`Run "${CLI_NAME} sync" (or "${CLI_NAME} home sync") to vendor the new copy.`));
    return;
  }
  if (pinResult.stalePins.length === 0) return;
  console.log(chalk.yellow(`The new version does not satisfy these profile pins:\n${formatPinList(pinResult.stalePins)}`));
}

/**
 * Update a skill's registry version only (no inventory file changes).
 * Shared by set-version and bump.
 */
async function applySkillVersion(name, nextVersion, options, { action, previousVersion }) {
  parseSemver(nextVersion); // validate shape
  const registry = await readRegistry();
  const { skill, ambiguous, matches } = resolveSkill(registry, name);
  if (!skill) throw new Error(`Skill "${name}" not found.`);
  if (ambiguous) throw new Error(`Multiple skills named "${name}" found: ${matches.map(skillKey).join(', ')}. Use a scoped name.`);

  const from = previousVersion ?? skill.version;
  if (from === nextVersion) {
    // The registry needs nothing, but pins may still lag: a bump run without
    // --update-pins is repaired by re-running set-version at the same version.
    const pinResult = await maybeUpdateStalePins(name, nextVersion, options);
    if (options.json) {
      console.log(JSON.stringify({
        action: 'unchanged',
        skill: toSkillSummary(skill),
        previousVersion: from,
        version: nextVersion,
        warnings: pinResult.pinWarning ? [pinResult.pinWarning] : [],
        stalePins: pinResult.stalePins,
        updatedPins: pinResult.updatedPins
      }, null, 2));
      return;
    }
    const pinsInSync = pinResult.stalePins.length === 0 && pinResult.updatedPins.length === 0;
    console.log(chalk.gray(`${skillKey(skill)} already at v${nextVersion}${pinsInSync ? '; nothing to do.' : '.'}`));
    printPinResult(nextVersion, pinResult);
    return;
  }

  skill.version = nextVersion;
  await writeRegistry(registry);
  await writeLock({ silent: options.json });
  const { errors, warnings } = await validateRegistry();
  const pinResult = await maybeUpdateStalePins(name, nextVersion, options);
  if (pinResult.pinWarning) warnings.push(pinResult.pinWarning);

  if (errors.length > 0) {
    // Version is already written + locked; partial signals durable mutation before validate failed.
    const message = `Skill "${name}" version was set to ${nextVersion} but registry validation failed; fix and re-run "${CLI_NAME} validate".`;
    if (options.json) {
      console.log(JSON.stringify({
        error: message,
        errors,
        warnings,
        previousVersion: from,
        version: nextVersion,
        partial: true,
        stalePins: pinResult.stalePins,
        updatedPins: pinResult.updatedPins
      }, null, 2));
    } else {
      for (const warning of warnings) console.log(chalk.yellow(`Warning: ${warning}`));
      for (const error of errors) console.error(chalk.red(`Error: ${error}`));
      console.error(chalk.red(message));
      printPinResult(nextVersion, pinResult);
    }
    process.exitCode = 1;
    return;
  }

  if (options.json) {
    console.log(JSON.stringify({
      action,
      skill: toSkillSummary(skill),
      previousVersion: from,
      version: nextVersion,
      warnings,
      stalePins: pinResult.stalePins,
      updatedPins: pinResult.updatedPins
    }, null, 2));
    return;
  }
  for (const warning of warnings) console.log(chalk.yellow(`Warning: ${warning}`));
  console.log(chalk.green(`${skillKey(skill)} ${from} → ${nextVersion}.`));
  printPinResult(nextVersion, pinResult);
}

skillCommand
  .command('set-version <name> <semver>')
  .description('Set a skill\'s registry version (auto-runs lock + validate); does not modify SKILL.md')
  .option('--update-pins', 'Rewrite local profile ranges that the new version no longer satisfies')
  .option('--json', 'Output structured JSON')
  .action(async (name, semver, options) => {
    try {
      await applySkillVersion(name, semver, options, { action: 'set-version' });
    } catch (error) {
      printSkillError(options, `Error setting skill version: ${error.message}`);
    }
  });

skillCommand
  .command('bump <name>')
  .description('Bump a skill\'s registry version by one major/minor/patch step (default: --patch)')
  .option('--patch', 'Increment patch (default)')
  .option('--minor', 'Increment minor and reset patch to 0')
  .option('--major', 'Increment major and reset minor and patch to 0')
  .option('--update-pins', 'Rewrite local profile ranges that the new version no longer satisfies')
  .option('--json', 'Output structured JSON')
  .action(async (name, options) => {
    try {
      const levels = [
        options.major && 'major',
        options.minor && 'minor',
        options.patch && 'patch'
      ].filter(Boolean);
      if (levels.length > 1) throw new Error('Specify only one of --major, --minor, or --patch.');
      const level = levels[0] || 'patch';

      const registry = await readRegistry();
      const { skill, ambiguous, matches } = resolveSkill(registry, name);
      if (!skill) throw new Error(`Skill "${name}" not found.`);
      if (ambiguous) throw new Error(`Multiple skills named "${name}" found: ${matches.map(skillKey).join(', ')}. Use a scoped name.`);

      const previousVersion = skill.version;
      const nextVersion = bumpSemver(previousVersion, level);
      await applySkillVersion(name, nextVersion, options, { action: 'bump', previousVersion });
    } catch (error) {
      printSkillError(options, `Error bumping skill version: ${error.message}`);
    }
  });

// The $HOME profile is the same mechanism as a project profile, rooted at the
// home directory; "skf home <verb>" is the ergonomic spelling for it.
const HOME_SEED_SKILLS = ['skill-forge-project'];

const projectCommand = program
  .command('project')
  .description(`Manage this repository's Skill Forge profile (${PROJECT_MANIFEST_NAME})`);

const homeCommand = program
  .command('home')
  .description(`Manage the machine-wide $HOME profile (same mechanism as "project", rooted at your home directory)`);

async function runProjectInit(projectRoot, options, { namespace, seedSkills = [] }) {
  if (await fs.pathExists(projectManifestPath(projectRoot))) {
    throw new Error(`${PROJECT_MANIFEST_NAME} already exists in ${projectRoot}.`);
  }

  let enabledShims;
  if (options.shims || options.tools) {
    // --tools named the old copy targets; of those only the shims ever mattered,
    // so an old invocation keeps working by filtering to the ones that do.
    const requested = splitTags(options.shims || options.tools);
    if (options.tools && !options.shims) {
      console.log(chalk.yellow(`Warning: "--tools" is deprecated; use "--shims". Keeping: ${requested.filter((name) => KNOWN_SHIMS.includes(name)).join(', ') || 'none'}.`));
      enabledShims = requested.filter((name) => KNOWN_SHIMS.includes(name));
    } else {
      const unknown = requested.filter((name) => !KNOWN_SHIMS.includes(name));
      if (unknown.length > 0) throw new Error(`Unknown shim(s): ${unknown.join(', ')}. Known: ${KNOWN_SHIMS.join(', ') || 'none'}.`);
      enabledShims = requested;
    }
  } else {
    enabledShims = [...KNOWN_SHIMS];
  }

  const dependencies = {};
  if (seedSkills.length > 0) {
    const registry = await readRegistry();
    for (const name of seedSkills) {
      const { skill } = resolveSkill(registry, name);
      if (!skill || !skill.installable) {
        throw new Error(`Seed skill "${name}" is not in the registry; the Skill Forge install looks broken.`);
      }
      dependencies[skill.name] = `^${skill.version}`;
    }
  }

  const manifest = {
    schemaVersion: 2,
    extends: [],
    skills: { dependencies, shims: enabledShims }
  };
  await writeProjectManifest(projectRoot, manifest);
  console.log(chalk.green(`Wrote ${path.join(projectRoot, PROJECT_MANIFEST_NAME)}.`));
  if (seedSkills.length > 0) {
    console.log(chalk.gray(`Seeded: ${Object.entries(dependencies).map(([name, range]) => `${name} ${range}`).join(', ')}.`));
    console.log(chalk.gray(`Next: "${CLI_NAME} ${namespace} sync"; "${CLI_NAME} ${namespace} add <skills...>" for more.`));
    if (namespace === 'home') {
      console.log(chalk.gray(`Also: "${CLI_NAME} home env --install" declares this machine's agent role for delegation tooling.`));
    }
  } else {
    console.log(chalk.gray(`Next: "${CLI_NAME} ${namespace} add <skills...>" then "${CLI_NAME} ${namespace === 'project' ? 'sync' : `${namespace} sync`}".`));
  }
}

projectCommand
  .command('init')
  .description(`Create ${PROJECT_MANIFEST_NAME} in the current directory (all compat shims unless narrowed with --shims)`)
  .option('--shims <list>', `Comma-separated compat shims to create: ${KNOWN_SHIMS.join(', ')} (default: all)`)
  .option('--tools <list>', 'Deprecated alias for --shims')
  .action(async (options) => {
    try {
      await runProjectInit(process.cwd(), options, { namespace: 'project' });
    } catch (error) {
      console.error(chalk.red('Error initializing project:'), error.message);
      process.exitCode = 1;
    }
  });

homeCommand
  .command('init')
  .description(`Create the $HOME profile, seeded with ${HOME_SEED_SKILLS.join(', ')} only; baseline/process skills belong in each repo's own profile`)
  .option('--shims <list>', `Comma-separated compat shims to create: ${KNOWN_SHIMS.join(', ')} (default: all)`)
  .option('--tools <list>', 'Deprecated alias for --shims')
  .action(async (options) => {
    try {
      await runProjectInit(os.homedir(), options, { namespace: 'home', seedSkills: HOME_SEED_SKILLS });
    } catch (error) {
      console.error(chalk.red('Error initializing home profile:'), error.message);
      process.exitCode = 1;
    }
  });

const PROMPT_ESCAPED = Symbol('prompt-escaped');

/**
 * Run one inquirer prompt, resolving to PROMPT_ESCAPED when the user presses
 * Esc (the go-back convention in agent tool CLIs). Piggybacks on the keypress
 * events inquirer already enables on stdin while a prompt is active.
 */
async function promptWithEscape(question) {
  const promptPromise = inquirer.prompt([question]);
  let onKeypress;
  const escaped = new Promise((resolve) => {
    onKeypress = (_char, key) => {
      if (key?.name === 'escape') resolve(PROMPT_ESCAPED);
    };
    process.stdin.on('keypress', onKeypress);
  });

  try {
    const result = await Promise.race([promptPromise, escaped]);
    if (result === PROMPT_ESCAPED) {
      promptPromise.ui.close();
      process.stdout.write('\n');
      return PROMPT_ESCAPED;
    }
    return result;
  } finally {
    process.stdin.removeListener('keypress', onKeypress);
  }
}

/** Interactive search/select; resolves to null when the user cancels with Esc. */
async function promptForRegistrySkills(registry) {
  const entries = [];
  for (const skill of getSkillEntries(registry, { installableOnly: true })) {
    entries.push({ skill, description: await readSkillDescription(skill) });
  }

  for (;;) {
    const queryAnswer = await promptWithEscape({
      type: 'input',
      name: 'query',
      message: 'Search skills (name/tag/description; empty lists all, esc cancels):'
    });
    if (queryAnswer === PROMPT_ESCAPED) return null;

    const needle = queryAnswer.query.trim().toLowerCase();
    const matches = needle
      ? entries.filter(({ skill, description }) =>
          [skill.name, description, ...(skill.tags || [])].join(' ').toLowerCase().includes(needle))
      : entries;
    if (matches.length === 0) {
      console.log(chalk.yellow(`No skills match "${queryAnswer.query}".`));
      continue;
    }

    const selectAnswer = await promptWithEscape({
      type: 'checkbox',
      name: 'selected',
      message: `Select skills to add (${matches.length} match${matches.length === 1 ? '' : 'es'}; esc goes back to search):`,
      pageSize: 15,
      choices: matches.map(({ skill, description }) => ({
        name: `${skill.name}@${skill.version} — ${description.length > 80 ? `${description.slice(0, 80)}…` : description}`,
        value: skill.name,
        short: skill.name
      }))
    });
    if (selectAnswer === PROMPT_ESCAPED || selectAnswer.selected.length === 0) continue;
    return selectAnswer.selected;
  }
}

/**
 * The key `project add` writes for a skill: the name it is declared by, or the spelling the manifest already has.
 * Another skill with the same short name is refused, as sync would.
 */
function declaredKey(registry, manifest, skill, full) {
  const key = Object.keys(manifest.skills.dependencies).find((name) => shortOf(name) === shortOf(skill.name));
  if (!key || [skill.name, full].includes(key) || resolveSkill(registry, key).skill === skill) return key ?? skill.name;
  throw new Error(`"${full}" has the same short name as "${key}", which is already declared, and both would be installed in one folder; remove that one first.`);
}

async function runProjectAdd(projectRoot, skillNames, { syncHint }) {
  const registry = await readRegistry();
  const manifest = await readProjectManifest(projectRoot);

  let names = skillNames;
  if (names.length === 0) {
    if (!process.stdin.isTTY) {
      throw new Error('Provide skill names, e.g. "project add frontend-engineering"; interactive search needs a terminal.');
    }
    names = await promptForRegistrySkills(registry);
    if (names === null) {
      console.log(chalk.gray('Cancelled; nothing added.'));
      return;
    }
  }

  manifest.skills = manifest.skills || {};
  manifest.skills.dependencies = manifest.skills.dependencies || {};

  let catalogRows;
  let officialRows;
  for (const name of names) {
    const { skill: registrySkill } = resolveSkill(registry, name);
    let skill = registrySkill;
    if (!skill) {
      officialRows ??= (await officialCatalogRows()).rows;
      const pick = pickCatalogRow(officialRows, name);
      if (pick?.problem) throw new Error(`Skill "${name}" ${pick.problem}.`);
      if (pick) skill = { name: pick.row.name, version: pick.row.version, installable: true, tags: Array.isArray(pick.row.tags) ? pick.row.tags : [] };
    }
    // A name the registry lacks may be a third-party skill in the SKF Cloud catalog (spec #190): its live version.
    if ((!skill || !skill.installable) && catalogConfig()) {
      catalogRows ??= await readCatalog(catalogConfig()).catch((error) => {
        console.log(chalk.yellow(`  note: ${error.message}`));
        return [];
      });
      const pick = pickCatalogRow(catalogRows, name);
      if (pick?.problem) throw new Error(`Skill "${name}" ${pick.problem}.`);
      if (pick) skill = { name: pick.row.name, full: pick.row.full, version: pick.row.version, installable: true, tags: (Array.isArray(pick.row.tags) ? pick.row.tags : []).filter((tag) => typeof tag === 'string') };
    }
    if (!skill || !skill.installable) {
      const options = name.includes('/') ? [] : fullNamesFor(catalogRows ?? [], name);
      if (options.length > 0) throw new Error(`Skill "${name}" is not an installable registry skill. The SKF Cloud catalog has ${options.join(' and ')}: add it by its full name.`);
      throw new Error(`Skill "${name}" is not an installable registry skill or SKF Cloud catalog skill. See "${CLI_NAME} list".`);
    }
    const short = shortOf(skill.name);
    if (manifest.skills.local?.[short]) {
      throw new Error(`"${short}" is already declared in skills.local; a name cannot be both.`);
    }
    const range = `^${skill.version}`;
    // A skill already declared in its other spelling keeps that one, so it is never declared twice.
    const key = declaredKey(registry, manifest, skill, skill.full ?? `${OFFICIAL_NAMESPACE}/${skill.name}`);
    manifest.skills.dependencies[key] = range;
    const tags = (skill.tags || []).join(', ') || '—';
    console.log(chalk.green(`+ ${key} ${range}`) + chalk.gray(` (tags: ${tags})`));
    if (key.includes('/')) {
      console.log(chalk.yellow(`  note: ${key} is a full name. A Skill Forge CLI from before full names stops with an error on it, so everyone who runs "${syncHint}" here needs an updated one.`));
    }
  }

  await writeProjectManifest(projectRoot, manifest);
  console.log(chalk.gray(`Run "${syncHint}" to vendor and lock.`));
}

async function runOverlayAdd(projectRoot, skillNames) {
  const registry = await readRegistry();
  const manifest = await readProjectManifest(projectRoot);
  const git = await gitWorkTreeInfo(projectRoot);
  if (!git) {
    throw new Error(`${PROJECT_OVERLAY_NAME} needs a git work tree: it exists to keep skills out of a repository. Outside git, declare them in ${PROJECT_MANIFEST_NAME}.`);
  }
  if (skillNames.length === 0) {
    throw new Error('Provide skill names, e.g. "project add umbrella-workspace --overlay".');
  }
  const resolution = resolveProjectProfile(registry, manifest, await resolveCatalogSkills(projectRoot, registry, manifest));
  const tracked = new Set([...resolution.resolved.map(({ name }) => name), ...resolution.locals.map(({ name }) => name)]);
  const overlay = await readOverlayManifest(projectRoot) || { schemaVersion: 1, skills: { dependencies: {} } };
  overlay.skills = overlay.skills || {};
  overlay.skills.dependencies = overlay.skills.dependencies || {};

  for (const name of skillNames) {
    const { skill } = resolveSkill(registry, name);
    if (!skill || !skill.installable) {
      throw new Error(`Skill "${name}" is not an installable registry skill. See "${CLI_NAME} list".`);
    }
    if (tracked.has(shortOf(skill.name))) {
      throw new Error(`"${skill.name}" is already declared in ${PROJECT_MANIFEST_NAME}; it needs no overlay.`);
    }
    overlay.skills.dependencies[skill.name] = `^${skill.version}`;
    console.log(chalk.green(`+ ${skill.name} ^${skill.version} (overlay)`));
  }

  await fs.writeJson(overlayManifestPath(projectRoot), overlay, { spaces: 2 });
  // Excluded at once, so the new file never shows in git status, even before a sync.
  await writeOverlayExclude(git, [
    ...overlayExcludeLines(git, new Set(Object.keys(overlay.skills.dependencies).map(shortOf)), {
      manifest: true,
      lock: await fs.pathExists(overlayLockPath(projectRoot))
    }),
    ...await keptManagedExcludeLines(git)
  ]);
  console.log(chalk.gray(`Run "${CLI_NAME} sync" to vendor and lock. ${PROJECT_OVERLAY_NAME} is untracked; this checkout only.`));
}

async function runProjectOverlay(projectRoot, { clear }) {
  const overlay = await readOverlayManifest(projectRoot);
  const storedOverlayLock = await fs.pathExists(overlayLockPath(projectRoot)) ? await fs.readJson(overlayLockPath(projectRoot)) : null;
  if (!clear) {
    if (!overlay) {
      console.log(chalk.gray(`No overlay (${PROJECT_OVERLAY_NAME} absent).`));
      return;
    }
    const deps = Object.entries(overlay.skills?.dependencies || {});
    console.log(chalk.blue.bold(`\nOverlay (${PROJECT_OVERLAY_NAME}, untracked)`));
    for (const [name, range] of deps) {
      const locked = storedOverlayLock?.skills?.[shortOf(name)]?.version;
      console.log(`- ${name} ${range}${locked ? ` (locked ${locked})` : chalk.yellow(' (not synced)')}`);
    }
    if (deps.length === 0) console.log(chalk.gray('Overlay declares no skills.'));
    return;
  }

  // Never remove a copy the tracked profile owns, even if the overlay still names it.
  const trackedLock = await fs.pathExists(projectLockPath(projectRoot)) ? await fs.readJson(projectLockPath(projectRoot)) : null;
  const names = [...new Set([...Object.keys(overlay?.skills?.dependencies || {}).map(shortOf), ...Object.keys(storedOverlayLock?.skills || {})])]
    .filter((name) => !trackedLock?.skills?.[name]);
  for (const name of names) await fs.remove(path.join(projectRoot, PROJECT_NEUTRAL_SKILL_DIR, name));
  await fs.remove(overlayManifestPath(projectRoot));
  await fs.remove(overlayLockPath(projectRoot));
  const git = await gitWorkTreeInfo(projectRoot);
  // The block also keeps managed instructions' settings file out of git; that line stays.
  if (git) await writeOverlayExclude(git, await keptManagedExcludeLines(git));
  console.log(chalk.green(`Cleared the overlay: ${names.length} skill(s), ${PROJECT_OVERLAY_NAME}, its lock and its lines in this work tree's info/exclude block.`));
}

projectCommand
  .command('add [skills...]')
  .description(`Add registry skills as project dependencies in ${PROJECT_MANIFEST_NAME}; with no names, search interactively`)
  .option('--overlay', `Add to the untracked ${PROJECT_OVERLAY_NAME} instead: this checkout only (e.g. a git worktree), kept out of git`)
  .action(async (skillNames, options) => {
    try {
      if (options.overlay) await runOverlayAdd(process.cwd(), skillNames);
      else await runProjectAdd(process.cwd(), skillNames, { syncHint: `${CLI_NAME} sync` });
    } catch (error) {
      console.error(chalk.red('Error adding project skill:'), error.message);
      process.exitCode = 1;
    }
  });

homeCommand
  .command('add [skills...]')
  .description('Add registry skills to the $HOME profile; with no names, search interactively')
  .action(async (skillNames) => {
    try {
      await runProjectAdd(os.homedir(), skillNames, { syncHint: `${CLI_NAME} home sync` });
    } catch (error) {
      console.error(chalk.red('Error adding home profile skill:'), error.message);
      process.exitCode = 1;
    }
  });

/**
 * Switch a repo between committing registry copies and ignoring them. Validates the new manifest
 * before writing it, syncs, then (ignored, in git) untracks the registry copies from the index only.
 * Never commits.
 */
async function runProjectGenerated(projectRoot, mode) {
  if (!GENERATED_MODES.includes(mode)) throw new Error(`Mode must be one of ${GENERATED_MODES.join(', ')}.`);
  const manifest = await readProjectManifest(projectRoot);
  const next = { ...manifest };
  if (mode === 'committed') delete next.generated;
  else next.generated = mode;
  // Everything that can refuse is checked before the manifest is written, so a refusal changes nothing.
  const registry = await readRegistry();
  const resolution = resolveProjectProfile(registry, next, await resolveCatalogSkills(projectRoot, registry, next));
  if (mode === 'ignored') assertGeneratedShim(next);
  await planGitignore(projectRoot, mode === 'ignored' ? gitignoreBlockLines(resolution.locals) : null);
  await writeProjectManifest(projectRoot, next);
  console.log(chalk.green(`${PROJECT_MANIFEST_NAME}: generated = ${mode}`));
  try {
    await syncProject(projectRoot);
  } catch (error) {
    await writeProjectManifest(projectRoot, manifest);
    throw new Error(`${error.message} (${PROJECT_MANIFEST_NAME} was put back as it was)`);
  }

  const git = await gitWorkTreeInfo(projectRoot);
  const dir = toPosix(PROJECT_NEUTRAL_SKILL_DIR);
  if (!git) {
    console.log(chalk.gray('  note: not a git work tree; nothing to untrack.'));
    return;
  }
  if (mode === 'committed') {
    console.log(`Copies are on disk again. Track them and commit: git add ${dir} .gitignore ${PROJECT_MANIFEST_NAME}`);
    return;
  }
  const tracked = [...await gitTrackedPaths(projectRoot, resolution.resolved.map(({ name }) => `${dir}/${name}`))];
  if (tracked.length > 0) {
    await execFileAsync('git', ['-C', projectRoot, 'rm', '-r', '--cached', '--quiet', '--', ...tracked], { env: gitEnvironment() });
    console.log(chalk.yellow(`  untracked from git's index (nothing deleted by git): ${tracked.join(', ')}`));
  }
  console.log(`Nothing was committed. Review "git status", then commit ${PROJECT_MANIFEST_NAME}, .gitignore${tracked.length > 0 ? ' and the untracked copies' : ''}.`);
}

projectCommand
  .command('generated <mode>')
  .description('Commit registry skill copies ("committed", the default) or keep them out of git ("ignored": sync installs them locally, one managed .gitignore block)')
  .action(async (mode) => {
    try {
      await runProjectGenerated(process.cwd(), mode);
    } catch (error) {
      console.error(chalk.red('Error setting generated:'), error.message);
      process.exitCode = 1;
    }
  });

projectCommand
  .command('overlay')
  .description(`List the untracked ${PROJECT_OVERLAY_NAME} skills for this checkout; --clear removes the overlay entirely`)
  .option('--clear', 'Remove overlay skills, the overlay file, its lock and this work tree\'s info/exclude block')
  .action(async (options) => {
    try {
      await runProjectOverlay(process.cwd(), options);
    } catch (error) {
      console.error(chalk.red('Error with project overlay:'), error.message);
      process.exitCode = 1;
    }
  });

function buildProjectStatusJson(state) {
  const skills = [];
  for (const { name, skill } of state.resolution.resolved) {
    const states = state.vendored.filter((entry) => entry.name === name);
    const worst = states.find((entry) => entry.status !== 'clean');
    skills.push({ name, version: skill.version, source: skill.catalog ? 'catalog' : 'registry', state: worst ? worst.status : 'clean' });
  }
  for (const { name, relPath } of state.resolution.locals) {
    skills.push({ name, path: relPath, source: 'local', state: 'clean' });
  }
  for (const { name, skill } of state.overlayResolved) {
    const worst = state.vendored.find((entry) => entry.name === name && entry.status !== 'clean');
    skills.push({ name, version: skill.version, source: 'overlay', state: worst ? worst.status : 'clean' });
  }
  return {
    shims: state.manifest.skills?.shims || [],
    targets: state.targetDirs,
    extends: state.manifest.extends || [],
    skills,
    staleNames: state.staleNames,
    ...(state.overlay ? { overlay: { file: PROJECT_OVERLAY_NAME, skills: state.overlayResolved.map(({ name }) => name) } } : {}),
    instructions: {
      variant: state.managed ? { name: state.managed.variant, version: state.managed.version } : null,
      rules: state.rules.map(({ name, version }) => ({ name, version }))
    },
    issues: state.issues
  };
}

async function runProjectStatus(projectRoot, options) {
  const state = await computeProjectState(projectRoot);

  if (options.json) {
    console.log(JSON.stringify(buildProjectStatusJson(state), null, 2));
    return;
  }

  console.log(chalk.blue.bold('\nProject profile'));
  console.log(chalk.gray(`shims: ${(state.manifest.skills?.shims || []).join(', ') || '—'} | targets: ${state.targetDirs.join(', ')} | registry: ${state.registry.name} v${state.registry.version}`));
  if ((state.manifest.extends || []).length > 0) console.log(chalk.gray(`extends: ${state.manifest.extends.join(', ')}`));

  for (const { name, skill } of state.resolution.resolved) {
    const states = state.vendored.filter((entry) => entry.name === name);
    const worst = states.find((entry) => entry.status !== 'clean');
    const marker = worst ? chalk.yellow(worst.status) : chalk.green('clean');
    console.log(`- ${name}@${skill.version} (registry) ${marker}`);
  }
  for (const { name, relPath } of state.resolution.locals) {
    console.log(`- ${name} (local: ${relPath})`);
  }
  for (const name of state.staleNames) {
    console.log(chalk.yellow(`- ${name} (no longer in profile; sync will prune)`));
  }
  for (const { name, skill } of state.overlayResolved) {
    const worst = state.vendored.find((entry) => entry.name === name && entry.status !== 'clean');
    console.log(`- ${name}@${skill.version} (overlay) ${worst ? chalk.yellow(worst.status) : chalk.green('clean')}`);
  }
  for (const name of state.overlayStaleNames) {
    console.log(chalk.yellow(`- ${name} (no longer in overlay; sync will prune)`));
  }
  if (state.resolution.resolved.length === 0 && state.resolution.locals.length === 0) {
    console.log(chalk.yellow(`No skills declared. Use "${CLI_NAME} project add <skills...>".`));
  }

  console.log(chalk.blue.bold('\nInstructions'));
  console.log(`- variant: ${state.managed ? `${state.managed.variant}@${state.managed.version}` : 'none'}`);
  console.log(`- opt-in rules on: ${state.rules.map(({ name, version }) => `${name}@${version}`).join(', ') || `none (see "${CLI_NAME} project rules")`}`);

  console.log();
  if (state.issues.length === 0) {
    console.log(chalk.green('In sync.'));
  } else {
    for (const issue of state.issues) console.log(chalk.yellow(`! ${issue}`));
  }
}

projectCommand
  .command('status')
  .description('Show the active project profile: skills, sources, and sync state')
  .option('--json', 'Output structured JSON')
  .action(async (options) => {
    try {
      await runProjectStatus(process.cwd(), options);
    } catch (error) {
      printSkillError(options, `Error reading project status: ${error.message}`);
    }
  });

homeCommand
  .command('status')
  .description('Show the $HOME profile: skills, sources, and sync state')
  .option('--json', 'Output structured JSON')
  .action(async (options) => {
    try {
      await runProjectStatus(os.homedir(), options);
    } catch (error) {
      printSkillError(options, `Error reading home profile status: ${error.message}`);
    }
  });

const CLAUDE_SHIM = 'claude-code';
const AGENTS_IMPORT_LINE = '@AGENTS.md';

const UNREADABLE_CODES = new Set(['EACCES', 'EPERM']);
const NOT_A_FILE_CODES = new Set(['ENOENT', 'ELOOP', 'ENOTDIR']);

async function inspectInstructionFile(filePath) {
  let linkStat;
  try {
    linkStat = await fs.lstat(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') return { state: 'missing' };
    if (UNREADABLE_CODES.has(error.code)) return { state: 'unreadable' };
    throw error;
  }
  const symlink = linkStat.isSymbolicLink();
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return { state: 'not-a-file', symlink };
    return { state: 'ok', symlink, text: await fs.readFile(filePath, 'utf8') };
  } catch (error) {
    if (NOT_A_FILE_CODES.has(error.code)) return { state: 'not-a-file', symlink };
    if (UNREADABLE_CODES.has(error.code)) return { state: 'unreadable', symlink };
    throw error;
  }
}

/** Finds the AGENTS.md import in CLAUDE.md lines, ignoring fenced code, which Claude Code does not import from. */
function findClaudeImport(lines) {
  let inFence = false;
  let otherTarget = null;
  for (const line of lines) {
    if (/^(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (line === AGENTS_IMPORT_LINE) return { direct: true, otherTarget };
    const match = line.match(/^@(\S+)$/);
    if (!otherTarget && match && /[./]/.test(match[1])) otherTarget = match[1];
  }
  return { direct: false, otherTarget };
}

/** The home instruction files belong to `agent install`; the project instruction commands must not touch them. */
async function assertNotHome(projectRoot, subcommand, pointer = `~/.claude/CLAUDE.md and the other home instruction files are managed by "${CLI_NAME} agent install" and "${CLI_NAME} agent diff".`) {
  const homeReal = await fs.realpath(os.homedir()).catch(() => null);
  if (homeReal && await fs.realpath(projectRoot) === homeReal) {
    throw new Error(`"${CLI_NAME} project ${subcommand}" does not run in $HOME; ${pointer}`);
  }
}

/** Soft validation: only the instruction commands read `instructions`, so a bad value cannot break sync or status. */
function readInstructionsRole(manifest) {
  const config = manifest.instructions;
  if (config === undefined) return null;
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new Error(`${PROJECT_MANIFEST_NAME} "instructions" must be an object.`);
  }
  if (config.role !== undefined && !INSTRUCTION_ROLES.includes(config.role)) {
    throw new Error(`${PROJECT_MANIFEST_NAME} "instructions.role" must be one of: ${INSTRUCTION_ROLES.join(', ')}.`);
  }
  return config.role ?? null;
}

const hasClaudeShim = (manifest) => (manifest.skills?.shims || []).includes(CLAUDE_SHIM);

/** Read-only: reports which instruction files a session root is missing or has mis-wired. */
async function computeInstructionsState(projectRoot) {
  await assertNotHome(projectRoot, 'instructions');
  const manifest = await readProjectManifest(projectRoot);
  readInstructionsRole(manifest);
  const claudeMdRequired = hasClaudeShim(manifest);
  const files = [];
  const notes = [];
  const issues = [];

  const agents = await inspectInstructionFile(path.join(projectRoot, 'AGENTS.md'));
  if (agents.state === 'ok' && agents.text.trim() === '') agents.state = 'empty';
  if (agents.state === 'ok' && agents.text.split(/\r?\n/).some((line) => line.trim() === SCAFFOLD_MARKER)) {
    notes.push('AGENTS.md still has the scaffold marker; fill in the placeholders and delete that line.');
  }
  files.push({ path: 'AGENTS.md', state: agents.state });
  if (agents.state === 'missing') issues.push('AGENTS.md is missing.');
  else if (agents.state === 'empty') issues.push('AGENTS.md is empty.');
  else if (agents.state === 'not-a-file') issues.push('AGENTS.md is not a regular file.');
  else if (agents.state === 'unreadable') issues.push('AGENTS.md is not readable.');

  // CLAUDE.md is judged only when the claude-code shim is declared; otherwise its state is reported, never an issue.
  const claude = await inspectInstructionFile(path.join(projectRoot, 'CLAUDE.md'));
  const claudeIssues = [];
  if (claude.state === 'ok') {
    const lines = claude.text.split(/\r?\n/).map((line) => line.trim());
    const symlinkedToAgents = claude.symlink && ['ok', 'empty'].includes(agents.state)
      && await fs.realpath(path.join(projectRoot, 'CLAUDE.md')) === await fs.realpath(path.join(projectRoot, 'AGENTS.md'));
    const found = findClaudeImport(lines);
    if (symlinkedToAgents || found.direct) {
      claude.state = 'ok';
    } else if (found.otherTarget) {
      claude.state = 'indirect-import';
      const shown = found.otherTarget.replace(/[^\x20-\x7e]/g, '?').slice(0, 120);
      if (claudeMdRequired) notes.push(`CLAUDE.md imports ${shown}; not verified to reach AGENTS.md.`);
    } else {
      claude.state = 'no-import';
      claudeIssues.push(`CLAUDE.md does not import AGENTS.md; add a line "${AGENTS_IMPORT_LINE}".`);
    }
  } else if (claude.state === 'not-a-file') {
    claudeIssues.push('CLAUDE.md is not a regular file.');
  } else if (claude.state === 'unreadable') {
    claudeIssues.push('CLAUDE.md is not readable.');
  } else {
    claudeIssues.push(`CLAUDE.md is missing (the ${CLAUDE_SHIM} shim is enabled).`);
  }
  if (claudeMdRequired) issues.push(...claudeIssues);
  files.push({ path: 'CLAUDE.md', state: claude.state });

  return { root: projectRoot, claudeMdRequired, files, notes, issues };
}

async function runProjectInstructions(projectRoot, options) {
  const state = await computeInstructionsState(projectRoot);

  if (options.json) {
    console.log(JSON.stringify(state, null, 2));
    if (options.check && state.issues.length > 0) process.exitCode = 1;
    return;
  }

  console.log(chalk.blue.bold('\nAgent instructions'));
  for (const file of state.files) console.log(`- ${file.path.padEnd(10)} ${file.state}`);
  for (const note of state.notes) console.log(chalk.gray(`note: ${note}`));

  console.log();
  if (state.issues.length === 0) {
    console.log(chalk.green('Agent instructions look complete.'));
    return;
  }
  if (options.check) {
    for (const issue of state.issues) console.error(chalk.yellow(`! ${issue}`));
    process.exitCode = 1;
  } else {
    for (const issue of state.issues) console.log(chalk.yellow(`! ${issue}`));
  }
}

/**
 * `use <variant>[@range]` records the managed variant and syncs; `use none` removes it and syncs.
 * Everything is validated before the manifest is written, and a failed sync restores it (a block
 * it already wrote is still found by its markers, so the next sync removes or repairs it).
 */
async function runInstructionsUse(projectRoot, spec) {
  if (!spec) throw new Error(`Name a variant: "${CLI_NAME} project instructions use <variant>[@range]" or "use none".`);
  await assertNotHome(projectRoot, 'instructions use', 'managed instructions never go in $HOME: a ~/AGENTS.md or ~/CLAUDE.md would load in every project under it.');
  const registry = await readRegistry();
  const manifest = await readProjectManifest(projectRoot);
  if (manifest.instructions !== undefined && !isPlainObject(manifest.instructions)) {
    throw new Error(`${PROJECT_MANIFEST_NAME} "instructions" must be an object; fix it by hand first.`);
  }
  const before = await fs.readFile(projectManifestPath(projectRoot), 'utf8');
  const next = { ...manifest, instructions: { ...manifest.instructions } };
  let addedShim = false;

  if (spec === 'none') {
    delete next.instructions.variant;
    delete next.instructions.version;
  } else {
    const at = spec.indexOf('@');
    const name = at < 0 ? spec : spec.slice(0, at);
    const variant = getInstructionVariant(registry, name);
    if (!variant) throw new Error(`Unknown instructions variant "${name}". Known: ${variantNames(registry)}.`);
    const range = at < 0 ? `^${variant.version}` : spec.slice(at + 1);
    if (!RANGE_PATTERN.test(range)) throw new Error(`Invalid range "${range}"; use an exact, ~ or ^ version.`);
    if (!satisfiesRange(variant.version, range)) {
      throw new Error(`Instructions variant "${name}"@${variant.version} does not satisfy range "${range}".`);
    }
    next.instructions.variant = name;
    next.instructions.version = range;
    if (variant.requiresClaude === true && !hasClaudeShim(next)) {
      next.skills = { ...next.skills, shims: [...(next.skills?.shims || []), CLAUDE_SHIM] };
      addedShim = true;
    }
  }
  if (Object.keys(next.instructions).length === 0) delete next.instructions;

  const changed = JSON.stringify(next) !== JSON.stringify(manifest);
  if (changed) await writeProjectManifest(projectRoot, next);
  try {
    await syncProject(projectRoot);
  } catch (error) {
    if (changed) await fs.writeFile(projectManifestPath(projectRoot), before);
    throw error;
  }
  const chosen = next.instructions?.variant;
  if (addedShim) console.log(chalk.yellow(`Added the ${CLAUDE_SHIM} shim: variant "${chosen}" is for Claude Code sessions, which read CLAUDE.md and .claude/.`));
  console.log(chalk.green(chosen
    ? `Instructions: ${chosen}@${getInstructionVariant(registry, chosen).version} (${next.instructions.version}).`
    : 'Instructions: none (managed blocks removed).'));
}

/**
 * Every rule in the registry, below the variant in use: this repo's setting, the state that
 * results (on, off, or new: no setting once the rules are chosen), and the fits and skip lines.
 * A core rule only acts where the variant in use marks it (`applies`).
 */
async function computeRulesListing(projectRoot) {
  const registry = await readRegistry();
  const manifest = await readProjectManifest(projectRoot);
  const switches = readRuleSwitches(manifest);
  const chosen = readRulesChosen(manifest);
  const declared = readManagedInstructions(manifest);
  const variant = declared ? getInstructionVariant(registry, declared.variant) : null;
  const stateOf = (rule) => ruleState(rule, switches[rule.name], chosen);
  const rules = registryRules(registry).map((rule) => {
    const setting = switches[rule.name] === undefined ? null : (switches[rule.name] ? 'on' : 'off');
    const state = stateOf(rule);
    const entry = {
      name: rule.name,
      version: rule.version,
      kind: rule.file ? 'opt-in' : 'core',
      description: rule.description,
      setting,
      state,
      on: state === 'on',
      applies: rule.file ? true : Boolean(declared && (rule.in || []).includes(declared.variant)),
      fits: rule.fits ?? null,
      skip: rule.skip ?? null,
      needs: rule.needs || [],
      coordinator: rule.coordinator === true
    };
    if (state !== 'on') entry.neededBy = rulesNeeding(registry, rule.name, stateOf);
    return entry;
  });
  return {
    instructions: declared ? { variant: declared.variant, range: declared.range, version: variant?.version ?? null } : null,
    rulesChosen: chosen,
    rules,
    unknown: Object.keys(switches).filter((name) => !getRule(registry, name))
  };
}

/** The warning for leaving off a rule that rules still on lean on; never a refusal (docs/RULES.md). */
function needsWarning(name, neededBy) {
  if (neededBy.length === 0) return null;
  const one = neededBy.length === 1;
  return `${neededBy.join(', ')} ${one ? 'leans' : 'lean'} on ${name}; with ${name} off, ${one ? 'it reads' : 'they read'} without what ${name} defines.`;
}

/** Writes the next manifest and syncs; a failed sync restores the manifest, as "instructions use" does. */
async function writeManifestAndSync(projectRoot, manifest, next) {
  const before = await fs.readFile(projectManifestPath(projectRoot), 'utf8');
  const changed = JSON.stringify(next) !== JSON.stringify(manifest);
  if (changed) await writeProjectManifest(projectRoot, next);
  try {
    await syncProject(projectRoot);
  } catch (error) {
    if (changed) await fs.writeFile(projectManifestPath(projectRoot), before);
    throw error;
  }
}

/** The manifest with `instructions` tidied: empty `rules` and an empty `instructions` are removed. */
function tidyInstructions(next) {
  if (next.instructions?.rules && Object.keys(next.instructions.rules).length === 0) delete next.instructions.rules;
  if (next.instructions && Object.keys(next.instructions).length === 0) delete next.instructions;
  return next;
}

async function readRulesManifest(projectRoot, what) {
  await assertNotHome(projectRoot, what, 'rules never go in $HOME: a ~/AGENTS.md would load in every project under it.');
  const manifest = await readProjectManifest(projectRoot);
  if (manifest.instructions !== undefined && !isPlainObject(manifest.instructions)) {
    throw new Error(`${PROJECT_MANIFEST_NAME} "instructions" must be an object; fix it by hand first.`);
  }
  readRuleSwitches(manifest);
  readRulesChosen(manifest);
  return manifest;
}

/**
 * `on <name>` sets instructions.rules.<name> to true, `off <name>` to false, and `unset <name>`
 * removes the entry; each then syncs.
 */
async function runRulesSwitch(projectRoot, action, name) {
  if (!name) throw new Error(`Name a rule: "${CLI_NAME} project rules ${action} <rule>".`);
  const registry = await readRegistry();
  const manifest = await readRulesManifest(projectRoot, `rules ${action}`);
  const switches = readRuleSwitches(manifest);
  const rule = getRule(registry, name);
  if (!rule && (action !== 'unset' || switches[name] === undefined)) {
    throw new Error(`Unknown rule "${name}". Known: ${ruleNames(registry)}.`);
  }
  const next = { ...manifest, instructions: { ...manifest.instructions, rules: { ...manifest.instructions?.rules } } };
  if (action === 'on') next.instructions.rules[name] = true;
  else if (action === 'off') next.instructions.rules[name] = false;
  else delete next.instructions.rules[name];
  await writeManifestAndSync(projectRoot, manifest, tidyInstructions(next));
  if (!rule) {
    console.log(chalk.green(`Removed the setting for "${name}", which the registry does not have.`));
    return;
  }
  const nextSwitches = next.instructions?.rules ?? {};
  const chosen = readRulesChosen(next);
  const state = ruleState(rule, nextSwitches[name], chosen);
  console.log(chalk.green(`Rule ${name}@${rule.version} is ${state === 'new' ? 'new here (off until you choose)' : `${state} here`}.`));
  const declared = readManagedInstructions(next);
  if (!rule.file && !(declared && (rule.in || []).includes(declared.variant))) {
    console.log(chalk.yellow(`  ${name} is a core rule of the ${(rule.in || []).join(', ')} variant; this repo uses ${declared ? declared.variant : 'no variant'}, so the setting changes nothing here yet.`));
  }
  const stateOf = (entry) => ruleState(entry, nextSwitches[entry.name], chosen);
  if (state !== 'on') {
    const warning = needsWarning(name, rulesNeeding(registry, name, stateOf));
    if (warning) console.log(chalk.yellow(`  ${warning}`));
  } else {
    // On, while a rule it leans on is not.
    const missing = (rule.needs || []).filter((need) => getRule(registry, need) && stateOf(getRule(registry, need)) !== 'on');
    if (missing.length > 0) console.log(chalk.yellow(`  ${name} leans on ${missing.join(', ')}, which ${missing.length === 1 ? 'is' : 'are'} not on here.`));
  }
}

/** `chosen on` marks this repo's rules as picked (exactly the rules set to true are on); `chosen off` removes the mark. */
async function runRulesChosen(projectRoot, value) {
  if (value !== 'on' && value !== 'off') throw new Error(`Use "${CLI_NAME} project rules chosen on" or "chosen off".`);
  const manifest = await readRulesManifest(projectRoot, 'rules chosen');
  const next = { ...manifest, instructions: { ...manifest.instructions } };
  if (value === 'on') next.instructions.rulesChosen = true;
  else delete next.instructions.rulesChosen;
  await writeManifestAndSync(projectRoot, manifest, tidyInstructions(next));
  console.log(chalk.green(value === 'on'
    ? 'Rules chosen: only the rules set on here are on; a rule with no setting is new and off.'
    : 'Rules not chosen: core rules are on and opt-in rules off unless set here.'));
  // A rule the mark turns from on to new (off) that rules still on lean on gets the same warning as `off`.
  if (value !== 'on') return;
  const registry = await readRegistry();
  const switches = next.instructions?.rules ?? {};
  const chosen = readRulesChosen(next);
  const stateOf = (entry) => ruleState(entry, switches[entry.name], chosen);
  const before = readRulesChosen(manifest);
  for (const rule of registryRules(registry)) {
    if (stateOf(rule) === 'on' || ruleState(rule, switches[rule.name], before) !== 'on') continue;
    const warning = needsWarning(rule.name, rulesNeeding(registry, rule.name, stateOf));
    if (warning) console.log(chalk.yellow(`  ${warning}`));
  }
}

async function runProjectRules(projectRoot, action, name, options) {
  if (action === 'on' || action === 'off' || action === 'unset') return runRulesSwitch(projectRoot, action, name);
  if (action === 'chosen') return runRulesChosen(projectRoot, name);
  if (action !== undefined) throw new Error(`Unknown action "${action}"; use "on <rule>", "off <rule>", "unset <rule>" or "chosen on|off", or no action to list.`);
  const listing = await computeRulesListing(projectRoot);
  if (options.json) {
    console.log(JSON.stringify(listing, null, 2));
    return;
  }
  const { instructions } = listing;
  console.log(chalk.blue.bold('\nInstructions'));
  console.log(instructions
    ? `variant: ${instructions.variant}@${instructions.version ?? '?'} (${instructions.range})`
    : 'variant: none');
  console.log(listing.rulesChosen
    ? 'rules: chosen (only the rules set on here are on)'
    : 'rules: not chosen (core rules on, opt-in rules off, unless set here)');
  const colour = { on: chalk.green, off: chalk.gray, new: chalk.yellow };
  const print = (rule) => {
    const source = rule.setting === null ? 'no setting' : 'set here';
    const where = rule.applies ? '' : chalk.gray(' (not in this repo\'s variant)');
    console.log(`- ${rule.name}@${rule.version} ${colour[rule.state](rule.state)} (${source})${where}: ${rule.description}`);
    if (rule.fits) console.log(chalk.gray(`    fits a project that ${rule.fits}`));
    if (rule.skip) console.log(chalk.gray(`    leave it off when ${rule.skip}`));
    const warning = needsWarning(rule.name, rule.neededBy || []);
    if (warning) console.log(chalk.yellow(`    ! ${warning}`));
  };
  const core = listing.rules.filter((rule) => rule.kind === 'core');
  const optIn = listing.rules.filter((rule) => rule.kind === 'opt-in');
  console.log(chalk.blue.bold('\nCore rules (in the variant)'));
  if (core.length === 0) console.log(chalk.gray('The registry has no core rules.'));
  core.forEach(print);
  console.log(chalk.blue.bold('\nOpt-in rules (their own block)'));
  if (optIn.length === 0) console.log(chalk.gray('The registry has no opt-in rules.'));
  optIn.forEach(print);
  for (const unknown of listing.unknown) console.log(chalk.yellow(`! ${PROJECT_MANIFEST_NAME} names "${unknown}", which the registry does not have; sync refuses it.`));
  console.log(chalk.gray(`\nSwitch one with "${CLI_NAME} project rules on <rule>", "off <rule>" or "unset <rule>"; mark the picks with "chosen on".`));
}

projectCommand
  .command('rules [action] [name]')
  .description('List every rule and whether it is on here (read-only), or "on|off|unset <rule>" / "chosen on|off" to switch and sync')
  .option('--json', 'Output structured JSON (listing only)')
  .action(async (action, name, options) => {
    try {
      await runProjectRules(process.cwd(), action, name, options);
    } catch (error) {
      printSkillError(options, `Error with rules: ${error.message}`);
    }
  });

projectCommand
  .command('instructions [action] [spec]')
  .description('Check this session root\'s AGENTS.md / CLAUDE.md (read-only), or "use <variant>[@range] | none" to choose the managed instructions variant and sync')
  .option('--check', 'Exit non-zero when a file is missing or mis-wired')
  .option('--json', 'Output structured JSON')
  .action(async (action, spec, options) => {
    const verb = action === undefined ? 'checking agent instructions' : 'choosing the instructions variant';
    try {
      if (action === undefined) await runProjectInstructions(process.cwd(), options);
      else if (action === 'use') await runInstructionsUse(process.cwd(), spec);
      else throw new Error(`Unknown action "${action}"; the only action is "use".`);
    } catch (error) {
      printSkillError(options, `Error ${verb}: ${error.message}`);
    }
  });

/** 'missing', 'exists' (a regular file) or 'not-a-file' (a directory or any symlink, even a dangling one). */
async function classifyForScaffold(filePath) {
  try {
    return (await fs.lstat(filePath)).isFile() ? 'exists' : 'not-a-file';
  } catch (error) {
    if (error.code === 'ENOENT') return 'missing';
    throw error;
  }
}

/** Creates missing AGENTS.md / CLAUDE.md with exclusive-create, so an existing path (symlinks included) is never written. */
async function runProjectScaffold(projectRoot, options, created) {
  await assertNotHome(projectRoot, 'scaffold');
  const manifest = await readProjectManifest(projectRoot);
  const storedRole = readInstructionsRole(manifest);
  if (options.role !== undefined && !INSTRUCTION_ROLES.includes(options.role)) {
    throw new Error(`Unknown role "${options.role}". Valid roles: ${INSTRUCTION_ROLES.join(', ')}.`);
  }
  if (options.role !== undefined && storedRole && options.role !== storedRole) {
    throw new Error(`${PROJECT_MANIFEST_NAME} already records role "${storedRole}"; edit "instructions.role" there to change it.`);
  }
  const role = options.role ?? storedRole ?? 'repo';
  const claudeMdRequired = hasClaudeShim(manifest);
  const realRoot = await fs.realpath(projectRoot);
  const needsRoleWrite = !options.dryRun && storedRole !== role;
  if (needsRoleWrite && manifestNeedsMigration(await fs.readJson(projectManifestPath(projectRoot)))) {
    throw new Error(`${PROJECT_MANIFEST_NAME} is schemaVersion 1; run "${CLI_NAME} sync" to migrate it first. Nothing was written.`);
  }

  const plan = [];
  const skipped = [];
  const agentsState = await classifyForScaffold(path.join(projectRoot, 'AGENTS.md'));
  if (agentsState === 'missing') plan.push({ path: 'AGENTS.md', content: renderAgentsMd(role, realRoot, path.basename(realRoot)) });
  else skipped.push({ path: 'AGENTS.md', reason: agentsState });
  const claudeState = await classifyForScaffold(path.join(projectRoot, 'CLAUDE.md'));
  if (claudeState !== 'missing') skipped.push({ path: 'CLAUDE.md', reason: claudeState });
  else if (!claudeMdRequired) skipped.push({ path: 'CLAUDE.md', reason: 'shim-not-declared' });
  else plan.push({ path: 'CLAUDE.md', content: CLAUDE_MD_CONTENT });

  // The role goes in first: a manifest failure then creates nothing, and a later file failure
  // cannot leave an umbrella AGENTS.md next to a role that a rerun would record as "repo".
  let roleRecorded = false;
  if (needsRoleWrite) {
    try {
      manifest.instructions = { ...(manifest.instructions || {}), role };
      await writeProjectManifest(projectRoot, manifest);
      roleRecorded = true;
    } catch (error) {
      throw new Error(`could not record the role in ${PROJECT_MANIFEST_NAME}: ${error.message}. Nothing was created.`);
    }
  }
  if (options.dryRun) {
    created.push(...plan.map((item) => item.path));
  } else {
    for (const item of plan) {
      try {
        await fs.writeFile(path.join(projectRoot, item.path), item.content, { flag: 'wx', mode: 0o644 });
        created.push(item.path);
      } catch (error) {
        if (error.code === 'EEXIST') {
          skipped.push({ path: item.path, reason: 'exists' });
          continue;
        }
        throw new Error(`could not create ${item.path}: ${error.message}${created.length > 0 ? `; created so far: ${created.join(', ')}` : ''}${roleRecorded ? `; role "${role}" was recorded` : ''}`);
      }
    }
  }

  const state = await computeInstructionsState(projectRoot);
  const report = { root: projectRoot, role, roleRecorded, dryRun: Boolean(options.dryRun), created, skipped, issues: state.issues };

  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(chalk.blue.bold(`\nScaffold (role: ${role})${report.dryRun ? ' - dry run' : ''}`));
  for (const file of created) console.log(chalk.green(`+ ${file} ${report.dryRun ? 'would create' : 'created'}`));
  for (const entry of skipped) console.log(chalk.gray(`- ${entry.path} left alone (${entry.reason})`));
  if (created.length === 0) console.log(chalk.gray('Nothing to create.'));
  if (roleRecorded) console.log(chalk.gray(`Recorded role "${role}" in ${PROJECT_MANIFEST_NAME}.`));
  if (report.dryRun && storedRole !== role) console.log(chalk.gray(`Would record role "${role}" in ${PROJECT_MANIFEST_NAME}.`));
  if (report.dryRun && state.issues.length > 0) console.log(chalk.gray('Issues below describe the directory as it is now.'));
  for (const issue of state.issues) console.log(chalk.yellow(`! ${issue}`));
  if (created.includes('AGENTS.md') && !report.dryRun) {
    console.log(chalk.gray(`Next: fill in the placeholders in AGENTS.md, then run "${CLI_NAME} project instructions --check".`));
  }
}

projectCommand
  .command('scaffold')
  .description('Create a missing AGENTS.md (and CLAUDE.md with the claude-code shim) for this session root; never overwrites')
  .option('--role <role>', `Template and recorded role: ${INSTRUCTION_ROLES.join(', ')} (default: the stored role, else repo)`)
  .option('--dry-run', 'Show what would be created without writing anything')
  .option('--json', 'Output structured JSON')
  .action(async (options) => {
    const created = [];
    try {
      await runProjectScaffold(process.cwd(), options, created);
    } catch (error) {
      printSkillError(options, `Error scaffolding agent instructions: ${error.message}`, { created });
    }
  });

const DOCTOR_GIT_TIMEOUT_MS = 5000;

/** Text for content rules, or null when the path is not a readable regular file (the instructions section reports that). */
async function readRegularText(filePath) {
  try {
    return (await fs.stat(filePath)).isFile() ? await fs.readFile(filePath, 'utf8') : null;
  } catch {
    return null;
  }
}

/** lstat, so a dangling `.git` symlink still counts as an entry. */
const hasGitEntry = (dir) => fs.lstat(path.join(dir, '.git')).then(() => true, () => false);

/** Whole-token match, so a child named "a" or "web" is not satisfied by "capital" or "website". */
function namesToken(text, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w.-])${escaped}(?![\\w.-])`).test(text);
}

const printableOnly = (text) => text.replace(/[^\x20-\x7e]/g, '?');

/** check-ignore must query this directory's repository, not one that a calling git hook or wrapper selected. */
function gitEnvironment() {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
  return env;
}

function describeGitFailure(error) {
  if (error.code === 'ENOENT') return 'git was not found';
  if (error.killed) return `git timed out after ${DOCTOR_GIT_TIMEOUT_MS / 1000}s`;
  return `git exited with ${error.code}`;
}

/** Read-only layout rules for a declared role; the instructions section already reports a missing or unreadable AGENTS.md. */
async function computeLayoutState(projectRoot, role) {
  const layout = { applicable: false, notes: [], issues: [], warnings: [] };
  if (role === null) {
    layout.notes.push(`no role recorded; run "${CLI_NAME} project scaffold --role <${INSTRUCTION_ROLES.join('|')}>" (it creates nothing when the files exist) to declare one.`);
    return layout;
  }
  if (role === 'repo') {
    layout.notes.push('role repo has no layout rules.');
    return layout;
  }
  layout.applicable = true;
  const agentsText = await readRegularText(path.join(projectRoot, 'AGENTS.md'));

  if (role === 'umbrella') {
    const ledger = path.join(projectRoot, 'tasks', 'todo.md');
    if (!(await fs.stat(ledger).catch(() => null))?.isFile()) {
      layout.issues.push('tasks/todo.md is missing or not a regular file; the umbrella keeps its cross-repo ledger there.');
    }
    if (agentsText !== null) {
      const realLedger = path.join(await fs.realpath(projectRoot), 'tasks', 'todo.md');
      if (![realLedger, ledger].some((candidate) => agentsText.includes(candidate))) {
        layout.issues.push(`AGENTS.md does not contain this root's tasks/todo.md path (${realLedger}).`);
      }
      const names = [];
      for (const entry of await fs.readdir(projectRoot, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const isDirectory = entry.isDirectory()
          || (entry.isSymbolicLink() && (await fs.stat(path.join(projectRoot, entry.name)).catch(() => null))?.isDirectory());
        if (isDirectory) names.push(entry.name);
      }
      for (const name of names.sort()) {
        if (await hasGitEntry(path.join(projectRoot, name)) && !namesToken(agentsText, name)) {
          layout.warnings.push(`child repo "${printableOnly(name)}" is not named in AGENTS.md.`);
        }
      }
    }
  }

  if (role === 'child') {
    if (agentsText !== null && !agentsText.includes('SESSION.md')) {
      layout.issues.push('AGENTS.md does not mention SESSION.md; add the session-ownership hook from the umbrella-workspace skill.');
    }
    if (!await hasGitEntry(projectRoot)) {
      layout.notes.push('not a git repository; the ledger-ignore rule was skipped.');
    } else {
      try {
        await execFileAsync('git', ['check-ignore', '-q', '--', 'tasks/archive.md'], { cwd: projectRoot, timeout: DOCTOR_GIT_TIMEOUT_MS, env: gitEnvironment() });
      } catch (error) {
        if (error.code === 1) {
          layout.issues.push('tasks/ ledger is not ignored by git; ignore it, for example "/tasks/*" with "!/tasks/todo.md" (keeps a pointer stub tracked), or "/tasks/" when the repo has no stub.');
        } else {
          layout.warnings.push(`could not run git to check the ledger rule: ${describeGitFailure(error)}`);
        }
      }
    }
  }
  return layout;
}

/**
 * Managed instructions against skf ancestors (umbrellas). Claude Code still loads a child's
 * CLAUDE.md lazily in an umbrella session, so the two must carry the same variant and version.
 * Both sides are read the same way: the variant the manifest declares, at the version its lock
 * recorded (the registry's version when the lock has none for that variant).
 */
async function computeManagedDoctorState(projectRoot) {
  const section = { notes: [], issues: [] };
  const registry = await readRegistry();
  const declaredAt = async (dir) => {
    const declared = readManagedInstructions(await fs.readJson(path.join(dir, PROJECT_MANIFEST_NAME)));
    if (!declared) return null;
    const lock = await fs.readJson(path.join(dir, PROJECT_LOCK_NAME)).catch(() => null);
    const version = lock?.instructions?.variant === declared.variant
      ? lock.instructions.version
      : getInstructionVariant(registry, declared.variant)?.version ?? '?';
    return `${declared.variant}@${version}`;
  };

  const mine = await declaredAt(projectRoot);
  const ancestors = await skfAncestors(projectRoot);
  for (const dir of ancestors) {
    let theirs;
    try {
      theirs = await declaredAt(dir);
    } catch (error) {
      section.notes.push(`could not read the managed instructions of ${printableOnly(dir)}: ${error.message}`);
      continue;
    }
    if (!theirs) continue;
    if (!mine) {
      section.notes.push(`${printableOnly(dir)} uses ${theirs} and this root declares none; Claude Code sessions here load that copy.`);
    } else if (theirs !== mine) {
      section.issues.push(`this root uses ${mine} but ${printableOnly(dir)} uses ${theirs}; an umbrella session that touches this root loads both, so declare the same variant and version in each.`);
    }
  }
  if (!mine) section.notes.push('no managed instructions variant declared.');
  const { entries, unsafe } = excludeEntries(ancestors);
  const skips = entries.map(printableOnly).join(', ');
  if (entries.length > 0) {
    section.notes.push(mine ? `Claude Code sessions rooted here skip: ${skips}` : `with a variant declared, Claude Code sessions rooted here would skip: ${skips}`);
  }
  for (const dir of unsafe) section.notes.push(`${printableOnly(dir)} has glob characters in its path, so it cannot be excluded.`);
  return section;
}

async function checkedSection(label, produce) {
  try {
    return { value: await produce() };
  } catch (error) {
    return { failure: `${label} could not be checked: ${error.message}` };
  }
}

/** One read-only report composed from the existing checks; a failing section never hides the others. */
async function runProjectDoctor(projectRoot, options) {
  await assertNotHome(projectRoot, 'doctor', `use "${CLI_NAME} home sync --check" and "${CLI_NAME} home status" for the $HOME profile, and "${CLI_NAME} agent diff" for its instruction files.`);
  const manifest = await readProjectManifest(projectRoot);
  const role = readInstructionsRole(manifest);

  const profileResult = await checkedSection('profile', () => computeProjectState(projectRoot));
  const profile = { issues: profileResult.failure ? [profileResult.failure] : profileResult.value.issues };

  const instructionsResult = await checkedSection('instructions', () => computeInstructionsState(projectRoot));
  const instructions = instructionsResult.failure
    ? { claudeMdRequired: null, files: [], notes: [], issues: [instructionsResult.failure] }
    : (({ root, ...rest }) => rest)(instructionsResult.value);

  const layoutResult = await checkedSection('layout', () => computeLayoutState(projectRoot, role));
  const layout = layoutResult.failure
    ? { applicable: false, notes: [], issues: [layoutResult.failure], warnings: [] }
    : layoutResult.value;

  const managedResult = await checkedSection('managed instructions', () => computeManagedDoctorState(projectRoot));
  const managed = managedResult.failure ? { notes: [], issues: [managedResult.failure] } : managedResult.value;

  const sections = { profile, instructions, layout, managed };
  const issues = Object.entries(sections).flatMap(([section, value]) => value.issues.map((message) => ({ section, message })));
  const warnings = layout.warnings.map((message) => ({ section: 'layout', message }));
  const report = { root: projectRoot, role, ok: issues.length === 0, sections, issues, warnings };

  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
    if (options.check && !report.ok) process.exitCode = 1;
    return;
  }

  const count = (list) => chalk.gray(`  ${list.length} issue(s)`);
  console.log(chalk.blue.bold(`\nProject doctor (role: ${role ?? 'none'})`));
  console.log(chalk.bold('\nProfile'));
  console.log(profile.issues.length === 0 ? chalk.green('  in sync') : count(profile.issues));
  console.log(chalk.bold('\nInstructions'));
  for (const file of instructions.files) console.log(`  - ${file.path.padEnd(10)} ${file.state}`);
  for (const note of instructions.notes) console.log(chalk.gray(`  note: ${note}`));
  if (instructions.issues.length > 0) console.log(count(instructions.issues));
  console.log(chalk.bold(`\nLayout${layout.applicable ? ` (${role})` : layout.issues.length > 0 ? ' (failed)' : ' (skipped)'}`));
  for (const note of layout.notes) console.log(chalk.gray(`  note: ${note}`));
  for (const warning of layout.warnings) console.log(chalk.yellow(`  warning: ${warning}`));
  if (layout.issues.length > 0) console.log(count(layout.issues));
  console.log(chalk.bold('\nManaged instructions'));
  for (const note of managed.notes) console.log(chalk.gray(`  note: ${note}`));
  if (managed.issues.length > 0) console.log(count(managed.issues));

  console.log();
  if (issues.length === 0) {
    console.log(chalk.green('No issues.'));
    return;
  }
  const print = options.check ? console.error : console.log;
  for (const { section, message } of issues) print(chalk.yellow(`! ${section}: ${message}`));
  if (options.check) process.exitCode = 1;
}

projectCommand
  .command('doctor')
  .description('One read-only health check for this session root: skill profile, agent instructions, and role-aware layout')
  .option('--check', 'Exit non-zero when any section has an issue (warnings never fail)')
  .option('--json', 'Output structured JSON')
  .action(async (options) => {
    try {
      await runProjectDoctor(process.cwd(), options);
    } catch (error) {
      printSkillError(options, `Error running project doctor: ${error.message}`);
    }
  });

async function runSyncCommand(projectRoot, options) {
  const stateOptions = options.home === false ? { noHome: true } : {};
  if (options.check) {
    const state = await computeProjectState(projectRoot, stateOptions);
    for (const notice of state.notices) console.error(chalk.gray(`note: ${notice}`));
    if (state.issues.length === 0) {
      console.log(chalk.green('Project profile is in sync.'));
      return;
    }
    for (const issue of state.issues) console.error(chalk.yellow(`! ${issue}`));
    process.exitCode = 1;
    return;
  }
  await syncProject(projectRoot, stateOptions);
}

program
  .command('sync')
  .description(`Make this repository match its declared profile: vendor skills and write ${PROJECT_LOCK_NAME}`)
  .option('--check', 'Read-only; exit non-zero when manifest, lockfile, or vendored copies are stale')
  .option('--no-home', 'With "generated": "ignored", copy every skill even when the $HOME profile provides it (same as SKF_NO_HOME=1)')
  .action(async (options) => {
    try {
      await runSyncCommand(process.cwd(), options);
    } catch (error) {
      console.error(chalk.red('Error syncing project:'), error.message);
      process.exitCode = 1;
    }
  });

homeCommand
  .command('sync')
  .description('Make the $HOME profile match its manifest: vendor skills to ~/.agents/skills (+ tool user dirs)')
  .option('--check', 'Read-only; exit non-zero when manifest, lockfile, or vendored copies are stale')
  .action(async (options) => {
    try {
      await runSyncCommand(os.homedir(), options);
    } catch (error) {
      console.error(chalk.red('Error syncing home profile:'), error.message);
      process.exitCode = 1;
    }
  });

// --- Shell environment ($HOME profile) ---

const SHELL_ENV_ROLES = ['orchestrator', 'worker'];
const SHELL_ENV_START = '# >>> skill-forge >>>';
const SHELL_ENV_END = '# <<< skill-forge <<<';

/** Shell family from $SHELL; unknown shells fall back to POSIX export syntax. */
function detectShell(provided) {
  const name = provided || path.basename(process.env.SHELL || '');
  if (name.includes('fish')) return 'fish';
  if (name.includes('zsh')) return 'zsh';
  return 'bash';
}

function shellRcPath(shell) {
  const home = os.homedir();
  if (shell === 'fish') return path.join(home, '.config', 'fish', 'config.fish');
  if (shell === 'zsh') return path.join(home, '.zshrc');
  // macOS Terminal starts login shells, which read .bash_profile rather than .bashrc.
  return path.join(home, process.platform === 'darwin' ? '.bash_profile' : '.bashrc');
}

function shellEnvLine(shell, role) {
  return shell === 'fish'
    ? `set -gx SKILL_FORGE_AGENT_ROLE ${role}`
    : `export SKILL_FORGE_AGENT_ROLE=${role}`;
}

/** Replace the managed block if present, otherwise append one. Idempotent. */
function withShellEnvBlock(existing, body) {
  const managed = `${SHELL_ENV_START}\n${body}\n${SHELL_ENV_END}`;
  const start = existing.indexOf(SHELL_ENV_START);
  const end = existing.indexOf(SHELL_ENV_END);
  if (start !== -1 && end > start) {
    return existing.slice(0, start) + managed + existing.slice(end + SHELL_ENV_END.length);
  }
  const prefix = existing.length === 0 || existing.endsWith('\n') ? existing : `${existing}\n`;
  return `${prefix}${prefix.length > 0 ? '\n' : ''}${managed}\n`;
}

async function runHomeEnv(options) {
  const role = options.role || 'orchestrator';
  if (!SHELL_ENV_ROLES.includes(role)) {
    throw new Error(`Unknown role "${role}". Use one of: ${SHELL_ENV_ROLES.join(', ')}.`);
  }
  const shell = detectShell(options.shell);
  const line = shellEnvLine(shell, role);

  if (!options.install) {
    // Printed alone so `eval "$(skf home env)"` works; no side effects.
    console.log(line);
    return;
  }

  const rcPath = options.rc || shellRcPath(shell);
  await fs.ensureDir(path.dirname(rcPath));
  const existing = await fs.pathExists(rcPath) ? await fs.readFile(rcPath, 'utf8') : '';
  const updated = withShellEnvBlock(existing, line);
  if (updated === existing) {
    console.log(chalk.gray(`${rcPath} already up to date.`));
    return;
  }
  await fs.writeFile(rcPath, updated);
  console.log(chalk.green(`Wrote the skill-forge block to ${rcPath} (${shell}).`));
  console.log(chalk.gray(`  ${line}`));
  console.log(chalk.gray(`Open a new shell, or run: ${line}`));
}

homeCommand
  .command('env')
  .description('Print the shell line that declares this machine\'s agent role; --install writes it to your shell rc')
  .option('--install', 'Write a managed block into the shell rc file instead of printing')
  .option('--role <role>', `Role to declare: ${SHELL_ENV_ROLES.join(' | ')} (default: orchestrator)`)
  .option('--shell <shell>', 'Override shell detection: zsh, bash, or fish')
  .option('--rc <path>', 'Override the rc file path (implies --install target)')
  .action(async (options) => {
    try {
      await runHomeEnv(options);
    } catch (error) {
      console.error(chalk.red('Error configuring shell environment:'), error.message);
      process.exitCode = 1;
    }
  });

function describeProbedHost(host) {
  const tags = [host.dedicated ? 'dedicated' : null, host.proxy ? 'via proxy' : null].filter(Boolean);
  const suffix = tags.length ? chalk.gray(`  [${tags.join(', ')}]`) : '';
  if (host.status !== 'reachable') {
    return `${chalk.red('✗')} ${host.name}  unknown (${host.reason})${suffix}`;
  }
  const f = host.facts;
  const facts = [
    [f.os, f.arch].filter(Boolean).join(' '),
    f.memMb == null ? null : `${Math.round(f.memMb / 1024)} GB RAM`,
    f.diskFreeGb == null ? null : `${f.diskFreeGb} GB free`,
    f.grokVersion ?? 'no grok',
    f.grokProcs ? `${f.grokProcs} grok running` : null,
    f.tempC == null ? null : `${f.tempC} °C`
  ].filter(Boolean).join(', ');
  return `${chalk.green('✓')} ${host.name}  ${facts}${suffix}`;
}

async function runHomeHosts(options) {
  let file = null;
  let hosts;
  try {
    file = await resolveHostsFile(process.env);
    hosts = await loadHostsFile(file);
  } catch (error) {
    if (!(error instanceof HostsFileError)) throw error;
    printSkillError(options, error.message, { file, problems: error.problems });
    return;
  }

  const probed = options.probe ? await probeAll(hosts) : null;
  if (options.json) {
    console.log(JSON.stringify({
      schema: HOSTS_SCHEMA,
      file,
      ...(probed ? { probedAt: new Date().toISOString() } : {}),
      hosts: probed ?? hosts
    }, null, 2));
    return;
  }

  console.log(chalk.gray(`${file}  (${hosts.length} declared host${hosts.length === 1 ? '' : 's'})`));
  if (probed) {
    for (const host of probed) console.log(describeProbedHost(host));
    return;
  }
  for (const host of hosts) {
    console.log(`${host.name}  ssh ${host.ssh}${host.dedicated ? chalk.gray('  [dedicated]') : ''}`);
  }
}

homeCommand
  .command('hosts')
  .description('List the remote hosts declared in ~/.skill-forge/hosts.json; --probe checks each over ssh (read-only)')
  .option('--probe', 'Connect to each declared host over ssh and report reachability and basic facts')
  .option('--json', 'Output structured JSON')
  .action(async (options) => {
    try {
      await runHomeHosts(options);
    } catch (error) {
      printSkillError(options, `Error reading declared hosts: ${error.message}`);
    }
  });

program
  .command('add [skillName]', { hidden: true })
  .description('Deprecated: install skill(s) to a global tool directory')
  .option('-d, --dir <path>', 'Destination directory for skills')
  .option('--target <tool>', 'Target tool for default path selection')
  .option('-y, --yes', 'Overwrite existing target paths without prompting')
  .action(async (skillName, options) => {
    try {
      console.log(chalk.yellow('Warning: "add" is deprecated. Use "project add" + "sync" in a repository, or a $HOME profile for skills wanted everywhere.'));
      const result = await installArtifacts({
        artifactName: skillName,
        providedType: 'skills',
        providedTarget: options.target || 'codex',
        providedPath: options.dir,
        yes: options.yes
      });
      console.log(chalk.blue(`\nDone. Installed ${result.copied}/${result.total} skill artifact(s).`));
    } catch (error) {
      console.error(chalk.red('Error installing skill:'), error.message);
      process.exitCode = 1;
    }
  });

function registerInstallCommand() {
  program
    .command('install [artifactName]')
    .description('Install skills, agents, or subagents with target selection and overwrite confirmation')
    .option('-t, --type <type>', 'Artifact type: skill, agent, or subagent')
    .option('--target <tool>', 'Target tool: codex, copilot-cli, claude-code, or grok')
    .option('-p, --path <path>', 'Custom target path')
    .option('-y, --yes', 'Overwrite existing target paths without prompting')
    .action(async (artifactName, options) => {
      try {
        const result = await installArtifacts({
          artifactName,
          providedType: options.type,
          providedTarget: options.target,
          providedPath: options.path,
          yes: options.yes
        });
        console.log(chalk.blue(`\nDone. Installed ${result.copied}/${result.total} ${result.type} artifact(s).`));
      } catch (error) {
        console.error(chalk.red('Error running install:'), error.message);
        process.exitCode = 1;
      }
    });
}

registerInstallCommand();

function registerArtifactNamespace(noun, type, listArtifacts) {
  const namespace = program
    .command(noun)
    .description(`Manage global ${type} installs (these stay global; skills are project-scoped via "project"/"sync")`);

  namespace
    .command('install [artifactName]')
    .description(`Install managed ${type} for a target tool`)
    .option('--target <tool>', 'Target tool: codex, copilot-cli, claude-code, or grok')
    .option('-p, --path <path>', 'Custom target path')
    .option('-y, --yes', 'Overwrite existing target paths without prompting')
    .action(async (artifactName, options) => {
      try {
        const result = await installArtifacts({
          artifactName,
          providedType: type,
          providedTarget: options.target,
          providedPath: options.path,
          yes: options.yes
        });
        console.log(chalk.blue(`\nDone. Installed ${result.copied}/${result.total} ${result.type} artifact(s).`));
      } catch (error) {
        console.error(chalk.red(`Error installing ${type}:`), error.message);
        process.exitCode = 1;
      }
    });

  namespace
    .command('diff')
    .description(`Compare managed ${type} against their runtime targets without writing`)
    .action(async () => {
      try {
        const registry = await readRegistry();
        for (const artifact of listArtifacts(registry)) {
          printDiffResult(await diffArtifact(artifact, artifact.name));
        }
      } catch (error) {
        console.error(chalk.red(`Error diffing managed ${type}:`), error.message);
        process.exitCode = 1;
      }
    });
}

registerArtifactNamespace('agent', 'agents', (registry) => registry.managedAgents || []);
registerArtifactNamespace('subagent', 'subagents', (registry) => registry.managedSubagents || []);
registerArtifactNamespace('hook', 'hooks', (registry) => registry.managedHooks || []);

program
  .command('validate')
  .description('Validate registry metadata, skill frontmatter, managed artifacts, and lock freshness')
  .action(async () => {
    try {
      const { errors, warnings } = await validateRegistry({ strictHistory: true });
      for (const warning of warnings) console.log(chalk.yellow(`Warning: ${warning}`));

      if (errors.length > 0) {
        for (const error of errors) console.error(chalk.red(`Error: ${error}`));
        process.exitCode = 1;
        return;
      }

      console.log(chalk.green('Registry validation passed.'));
    } catch (error) {
      console.error(chalk.red('Error validating registry:'), error.message);
      process.exitCode = 1;
    }
  });

program
  .command('lock')
  .description('Regenerate registry-lock.json, and registry-versions.json from the base branch\'s history')
  .option('--base <ref>', 'base branch whose first-parent history holds the published versions (default origin/dev, then origin/main)')
  .action(async (options) => {
    try {
      await writeLock({ strict: true, base: options.base ?? null });
    } catch (error) {
      console.error(chalk.red('Error writing registry lock:'), error.message);
      process.exitCode = 1;
    }
  });

function registerLegacyDiffCommand(legacyName, replacement, listArtifacts) {
  program
    .command(legacyName, { hidden: true })
    .description(`Deprecated alias for "${replacement}"`)
    .action(async () => {
      try {
        console.log(chalk.gray(`Note: "${legacyName}" is deprecated; use "${replacement}".`));
        const registry = await readRegistry();
        for (const artifact of listArtifacts(registry)) {
          printDiffResult(await diffArtifact(artifact, artifact.name));
        }
      } catch (error) {
        console.error(chalk.red(`Error running ${legacyName}:`), error.message);
        process.exitCode = 1;
      }
    });
}

registerLegacyDiffCommand('diff-agents', 'agent diff', (registry) => registry.managedAgents || []);
registerLegacyDiffCommand('diff-subagents', 'subagent diff', (registry) => registry.managedSubagents || []);
registerLegacyDiffCommand('diff-hooks', 'hook diff', (registry) => registry.managedHooks || []);

program
  .command('stats')
  .argument('<action>', 'Only "record" is supported')
  .description('Record a usage-stats event: reads a JSON payload from stdin and appends metadata JSONL under $SKILL_FORGE_HOME/stats (default ~/.skill-forge/stats)')
  .action(async (action) => {
    try {
      if (action !== 'record') throw new Error(`Unsupported stats action "${action}". Use: record`);
      const stdin = await readStdin();
      let payload = {};
      try {
        payload = JSON.parse(stdin || '{}');
      } catch {
        throw new Error('stdin is not valid JSON');
      }
      const cwd = payload.cwd || process.cwd();
      const record = {
        schema: 1,
        ts: new Date().toISOString(),
        tool: payload.tool || 'unknown',
        event: payload.event || payload.hook_event_name || 'unknown',
        session_id: payload.session_id || null,
        project: path.basename(cwd),
        cwd,
        tool_name: payload.tool_name || null,
        agent_type: payload.agent_type || payload.tool_input?.subagent_type || null,
        model: payload.model || payload.tool_input?.model || null,
        description: payload.description || payload.tool_input?.description || null
      };
      const home = process.env.SKILL_FORGE_HOME || path.join(process.env.HOME, '.skill-forge');
      const statsDir = path.join(home, 'stats');
      await fs.ensureDir(statsDir);
      const slug = cwd.replace(/\//g, '-').replace(/^-/, '').replace(/[^A-Za-z0-9._-]/g, '_') || 'unknown';
      await fs.appendFile(path.join(statsDir, `${slug}.jsonl`), `${JSON.stringify(record)}\n`);
      console.log(chalk.green(`Recorded ${record.event} for ${record.project}`));
    } catch (error) {
      console.error(chalk.red('Error recording stats:'), error.message);
      process.exitCode = 1;
    }
  });

program
  .command('diff-global', { hidden: true })
  .description('Deprecated: compare custom inventory skills against global runtime skill targets')
  .action(async () => {
    try {
      console.log(chalk.yellow('Warning: "diff-global" is deprecated. Skills are project-scoped now; use "sync --check" in each profiled directory (including $HOME).'));
      const registry = await readRegistry();
      const globalSkills = registry.skills.filter((skill) => skill.runtimeTarget);
      for (const skill of sortSkills(globalSkills)) {
        printDiffResult(await diffArtifact(skill, skillKey(skill)));
      }
    } catch (error) {
      console.error(chalk.red('Error diffing global skills:'), error.message);
      process.exitCode = 1;
    }
  });

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function parseTomlSubagent(text) {
  const field = (name) => text.match(new RegExp(`^${name}\\s*=\\s*"([^"]*)"`, 'm'))?.[1] || '';
  return { name: field('name'), description: field('description'), model: field('model') };
}

async function collectStats() {
  const home = process.env.SKILL_FORGE_HOME || path.join(process.env.HOME, '.skill-forge');
  const statsDir = path.join(home, 'stats');
  if (!await fs.pathExists(statsDir)) return { statsDir, projects: [] };

  const projects = new Map();
  for (const file of (await fs.readdir(statsDir)).filter((name) => name.endsWith('.jsonl'))) {
    const lines = (await fs.readFile(path.join(statsDir, file), 'utf8')).split('\n').filter(Boolean);
    for (const line of lines) {
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      const key = record.project || file;
      if (!projects.has(key)) projects.set(key, { project: key, events: 0, agents: new Map(), models: new Map(), lastTs: '' });
      const entry = projects.get(key);
      entry.events += 1;
      if (record.agent_type) entry.agents.set(record.agent_type, (entry.agents.get(record.agent_type) || 0) + 1);
      if (record.model) entry.models.set(record.model, (entry.models.get(record.model) || 0) + 1);
      if (record.ts > entry.lastTs) entry.lastTs = record.ts;
    }
  }
  return { statsDir, projects: [...projects.values()].sort((a, b) => b.events - a.events) };
}

function countMapToText(map) {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).map(([key, count]) => `${key} (${count})`).join(', ') || '—';
}

async function buildSiteHtml(registry) {
  const sections = [];

  const tagIndex = new Map();
  for (const skill of sortSkills(registry.skills)) {
    for (const tag of skill.tags || ['untagged']) {
      if (!tagIndex.has(tag)) tagIndex.set(tag, []);
      tagIndex.get(tag).push(skill.name);
    }
  }
  const tagRows = [...tagIndex.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([tag, names]) => `<tr><td><span class="tag">${escapeHtml(tag)}</span></td><td>${names.map((name) => `<a href="#skill-${escapeHtml(name)}">${escapeHtml(name)}</a>`).join(', ')}</td></tr>`)
    .join('\n');

  const skillCards = [];
  for (const skill of sortSkills(registry.skills)) {
    const skillDir = path.join(REPO_ROOT, skill.path);
    const frontmatter = parseFrontmatter(await fs.readFile(path.join(skillDir, 'SKILL.md'), 'utf8')) || {};
    const companions = (await fs.readdir(skillDir)).filter((name) => name !== 'SKILL.md');
    skillCards.push(`<article class="card" id="skill-${escapeHtml(skill.name)}">
<h3>${escapeHtml(skill.name)} <small>v${escapeHtml(skill.version)}</small></h3>
<p>${(skill.tags || []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join(' ')}</p>
<p>${escapeHtml(frontmatter.description || '')}</p>
${companions.length > 0 ? `<p><small>Companions: ${companions.map(escapeHtml).join(', ')}</small></p>` : ''}
</article>`);
  }
  sections.push(`<section><h2>Skills (${registry.skills.length})</h2>
<h3>By tag</h3><table><thead><tr><th>Tag</th><th>Skills</th></tr></thead><tbody>${tagRows}</tbody></table>
${skillCards.join('\n')}</section>`);

  const agentBlocks = [];
  for (const artifact of (registry.managedAgents || []).filter((entry) => !entry.sourceOnly)) {
    const composed = await composeAgentContent(registry, artifact);
    const vars = Object.entries(artifact.vars || {}).map(([key, value]) => `${key} → ${value}`).join(', ');
    agentBlocks.push(`<article class="card"><h3>${escapeHtml(artifact.name)} <small>v${escapeHtml(artifact.version)} → ${escapeHtml(artifact.runtimeTarget)}</small></h3>
${vars ? `<p><small>Vars: ${escapeHtml(vars)}</small></p>` : ''}
<details><summary>Composed preview (${composed.split('\n').length} lines)</summary><pre>${escapeHtml(composed)}</pre></details></article>`);
  }
  sections.push(`<section><h2>Managed Agents</h2>${agentBlocks.join('\n')}</section>`);

  const subagentBlocks = [];
  for (const artifact of registry.managedSubagents || []) {
    const dir = path.join(REPO_ROOT, artifact.path);
    const rows = [];
    for (const file of (await fs.readdir(dir)).sort()) {
      const text = await fs.readFile(path.join(dir, file), 'utf8');
      const meta = file.endsWith('.toml') ? parseTomlSubagent(text) : (parseFrontmatter(text) || {});
      rows.push(`<tr><td>${escapeHtml(meta.name || file)}</td><td>${escapeHtml(meta.model || 'default')}</td><td>${escapeHtml(meta.tools || 'all')}</td><td>${escapeHtml(meta.description || '')}</td></tr>`);
    }
    subagentBlocks.push(`<article class="card"><h3>${escapeHtml(artifact.name)} <small>v${escapeHtml(artifact.version)} → ${escapeHtml(artifact.runtimeTarget)}</small></h3>
<table><thead><tr><th>Name</th><th>Model</th><th>Tools</th><th>Description</th></tr></thead><tbody>${rows.join('\n')}</tbody></table></article>`);
  }
  sections.push(`<section><h2>Managed Subagents</h2><p><small>Role sets intentionally differ per tool; Claude Code maps exploration/planning to built-in Explore/Plan.</small></p>${subagentBlocks.join('\n')}</section>`);

  const hookBlocks = [];
  for (const artifact of registry.managedHooks || []) {
    const files = await fs.readdir(path.join(REPO_ROOT, artifact.path));
    hookBlocks.push(`<article class="card"><h3>${escapeHtml(artifact.name)} <small>v${escapeHtml(artifact.version)} → ${escapeHtml(artifact.runtimeTarget)}</small></h3>
<p><small>Files: ${files.map(escapeHtml).join(', ')}</small></p></article>`);
  }
  if (hookBlocks.length > 0) sections.push(`<section><h2>Managed Hooks</h2>${hookBlocks.join('\n')}</section>`);

  const stats = await collectStats();
  if (stats.projects.length === 0) {
    sections.push(`<section><h2>Usage Stats</h2><p>No usage stats recorded yet in <code>${escapeHtml(stats.statsDir)}</code>. Install <code>claude-code-hooks</code> (merge the settings snippet) or <code>grok-hooks</code> (loads JSON under <code>~/.grok/hooks/</code>) to start recording.</p></section>`);
  } else {
    const statRows = stats.projects.map((entry) => `<tr><td>${escapeHtml(entry.project)}</td><td>${entry.events}</td><td>${escapeHtml(countMapToText(entry.agents))}</td><td>${escapeHtml(countMapToText(entry.models))}</td><td>${escapeHtml(entry.lastTs)}</td></tr>`).join('\n');
    sections.push(`<section><h2>Usage Stats</h2><p><small>Aggregated from ${escapeHtml(stats.statsDir)} — metadata only.</small></p>
<table><thead><tr><th>Project</th><th>Events</th><th>Agents</th><th>Models</th><th>Last activity</th></tr></thead><tbody>${statRows}</tbody></table></section>`);
  }

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Skill Forge Catalog</title>
<link rel="icon" href="mark.svg" type="image/svg+xml">
<style>
:root { color-scheme: light dark; --border: #8884; --tagbg: #8882; }
body { font: 15px/1.5 system-ui, sans-serif; max-width: 60rem; margin: 0 auto; padding: 1rem; }
h1 { margin-bottom: 0; } h1 + p { margin-top: 0.2rem; opacity: 0.7; }
.card { border: 1px solid var(--border); border-radius: 8px; padding: 0.4rem 1rem; margin: 0.7rem 0; }
.tag { background: var(--tagbg); border-radius: 999px; padding: 0.1rem 0.6rem; font-size: 0.8rem; }
table { border-collapse: collapse; width: 100%; } td, th { border: 1px solid var(--border); padding: 0.3rem 0.5rem; text-align: left; vertical-align: top; }
pre { overflow-x: auto; background: var(--tagbg); padding: 0.6rem; border-radius: 6px; }
small { opacity: 0.7; }
</style></head><body>
<h1>Skill Forge Catalog</h1>
<p>Generated ${new Date().toISOString()} from registry v${escapeHtml(registry.version)} — read-only preview of canonical inventory.</p>
${sections.join('\n')}
</body></html>\n`;
}

program
  .command('site')
  .description('Generate a static HTML catalog of skills, agents, subagents, hooks, and local usage stats')
  .option('-o, --out <dir>', 'Output directory', 'site')
  .action(async (options) => {
    try {
      const registry = await readRegistry();
      const outDir = path.resolve(options.out);
      await fs.ensureDir(outDir);
      const outFile = path.join(outDir, 'index.html');
      await fs.writeFile(outFile, await buildSiteHtml(registry));
      // The favicon is the brand mark, copied from its one source (docs/brand) rather than redrawn.
      await fs.copy(path.join(REPO_ROOT, 'docs', 'brand', 'logo', 'mark.svg'), path.join(outDir, 'mark.svg'));
      console.log(chalk.green(`Wrote ${outFile}`));
    } catch (error) {
      console.error(chalk.red('Error generating site:'), error.message);
      process.exitCode = 1;
    }
  });

program.parse(process.argv);
