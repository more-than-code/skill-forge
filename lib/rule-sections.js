// Core rules: marked sections of an instruction variant's source (docs/RULES.md).
// `<!-- rule <name> -->` opens a rule's text and `<!-- /rule -->` closes it, each on a line of
// its own. Pure functions, so the cut is easy to test. bin/skf-cloud.mjs carries its own copy of
// composeRuleSections (it is fetched as one file); a test keeps the two in step.

const OPEN = /^<!-- rule ([a-z][a-z0-9-]*) -->$/;
const CLOSE = '<!-- /rule -->';
const ANY_MARKER = /^<!--\s*\/?\s*rule\b/;

/**
 * The marked rules of one source text, in order: [{ name, text }] where text is the lines between
 * the markers. Throws on a marker that is not closed, a nested or stray one, a malformed marker
 * line or a name marked twice.
 */
export function parseRuleSections(text, label = 'text') {
  const sections = [];
  let open = null;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  lines.forEach((line, index) => {
    const at = `${label} line ${index + 1}`;
    const opening = OPEN.exec(line);
    if (opening) {
      if (open) throw new Error(`${at}: rule ${opening[1]} opens inside rule ${open.name} (rules do not nest)`);
      if (sections.some((section) => section.name === opening[1])) throw new Error(`${at}: rule ${opening[1]} is marked twice`);
      open = { name: opening[1], lines: [] };
    } else if (line === CLOSE) {
      if (!open) throw new Error(`${at}: ${CLOSE} closes no rule`);
      sections.push({ name: open.name, text: open.lines.join('\n') });
      open = null;
    } else if (ANY_MARKER.test(line.trim())) {
      throw new Error(`${at}: malformed rule marker "${line.trim().slice(0, 60)}"`);
    } else if (open) {
      open.lines.push(line);
    }
  });
  if (open) throw new Error(`${label}: rule ${open.name} is not closed`);
  return sections;
}

/** Whether the text holds any rule marker line. */
export function hasRuleMarkers(text) {
  return text.split('\n').some((line) => OPEN.test(line.replace(/\r$/, '')) || line.replace(/\r$/, '') === CLOSE);
}

/**
 * The text a consumer receives: marker lines removed, and each rule for which `isOn(name)` is
 * false removed with them. A `## ` heading outside any rule (a section cut into several rules)
 * goes when nothing is left under it, and runs of blank lines left by a cut close up. When the
 * text has rules and none is on, the result is '' (the opening lines are not a rule). Text with
 * no markers comes back unchanged. Assumes parseRuleSections accepted the text.
 */
export function composeRuleSections(text, isOn) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  // Every line with the rule it belongs to (null outside the rules); marker lines are dropped.
  const items = [];
  let rule = null;
  for (const line of lines) {
    const opening = OPEN.exec(line);
    if (opening) rule = opening[1];
    else if (line === CLOSE) rule = null;
    else items.push({ line, rule });
  }
  const names = new Set(items.map((item) => item.rule).filter((name) => name !== null));
  if (names.size === 0) return text;
  if (![...names].some((name) => isOn(name))) return '';

  // A `## ` heading outside the rules (not in a code fence) goes when every rule under it is off.
  const drop = new Set();
  let fence = false;
  let heading = null;
  const closeSection = () => {
    if (heading && heading.rules > 0 && heading.on === 0 && !heading.plain) drop.add(heading.index);
  };
  items.forEach((item, index) => {
    if (item.line.startsWith('```')) fence = !fence;
    if (!fence && /^## /.test(item.line)) {
      closeSection();
      heading = item.rule === null ? { index, rules: 0, on: 0, plain: false } : null;
      return;
    }
    if (!heading) return;
    if (item.rule !== null) {
      heading.rules += 1;
      if (isOn(item.rule)) heading.on += 1;
    } else if (item.line.trim() !== '') {
      heading.plain = true;
    }
  });
  closeSection();

  const out = items.filter((item, index) => !drop.has(index) && (item.rule === null || isOn(item.rule))).map((item) => item.line);
  const closed = out.filter((line, index) => !(line.trim() === '' && index > 0 && out[index - 1].trim() === ''));
  while (closed.length > 0 && closed[0].trim() === '') closed.shift();
  while (closed.length > 0 && closed[closed.length - 1].trim() === '') closed.pop();
  return closed.join('\n');
}
