import fs from 'fs';
import path from 'path';

// Skill showcases (docs/SHOWCASE.md): showcase/<skill>/showcase.json plus the images it names.
// They sit outside inventory/skills, so sync never installs them and the lock never hashes them.

export const SHOWCASE_DIR = 'showcase';
export const SHOWCASE_FILE = 'showcase.json';
export const MAX_IMAGE_BYTES = 512 * 1024;
export const MAX_SHOWCASE_BYTES = 64 * 1024;

export const SHOWCASE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NAME = SHOWCASE_NAME;
const IMAGE_FILE = /^[a-z0-9][a-z0-9-]{0,63}\.(png|jpg|webp)$/;
const HEX = /^#[0-9A-Fa-f]{6}$/;
// Printable text only: no control, bidi-override or invisible format characters, so a caption cannot
// be visually reordered. (Escaping is the Site's job; this keeps the text honest.)
const TEXT = /^[^\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]+$/;
const EXCERPT = /^[^\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]+$/; // newlines allowed
// Image signatures: PNG, JPEG, WebP (RIFF....WEBP).
const SIGNATURES = {
  png: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a,
  jpg: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  webp: (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'
};
// Lengths fit the Site's layout: SVG text does not wrap (stage box 184 units, swatch column 80).
export const LIMITS = { stageName: 18, stageLine: 26, swatchName: 10 };
// Explainer diagrams (model, operation, fit) are drawn by the Site at fixed box widths too.
export const EXPLAINER_LIMITS = {
  layerName: 36, layerHolds: 56, layerOwner: 40, layerOwnerNote: 44,
  boxName: 22, boxLine: 32, stepName: 24, partName: 26, partLine: 30,
  caption: 200, ask: 100, get: 200,
  headName: 36, headOwner: 24, stepWhere: 16, stepGate: 30,
  tools: 28,
  highlightTitle: 40, highlightLine: 100
};
// What a fit part is to the skill; the Site draws each as a label on its connector.
export const FIT_RELATIONS = ['calls', 'called-by', 'hands-to', 'instead', 'follows'];
// The icons the Site draws, from Lucide. Each means one thing: machine (the owner's computer), cloud (a cloud
// session or workspace), person (a person decides; every gate shows it), repo (a code repository or
// host), tracker (work items), files (shared files), lock (secrets).
export const ICONS = ['machine', 'cloud', 'person', 'repo', 'tracker', 'files', 'lock'];
const MAX_ICON_KINDS = 5;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function onlyKeys(object, allowed, where, errors) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) errors.push(`${where} has unknown key "${key}"`);
  }
}

// The Site is in English: showcase text carries no CJK characters (SKILL.md files may keep inline terms).
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3000-\u303F\uFF00-\uFFEF]/u;

function text(value, where, errors, max, pattern = TEXT) {
  if (typeof value !== 'string' || value.trim() === '' || !pattern.test(value)) {
    errors.push(`${where} must be non-empty printable text`);
  } else if (CJK.test(value)) {
    errors.push(`${where} must be in English (the Site shows no CJK text)`);
  } else if (value.length > max) {
    errors.push(`${where} is longer than ${max} characters`);
  }
}

function list(value, where, errors, min, max) {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    errors.push(`${where} must be a list of ${min} to ${max} items`);
    return [];
  }
  return value;
}

// Boxes with a name and short lines (operation reads and outputs, fit parts).
function boxes(value, at, errors, min, max, nameMax, lineMin, lineMax, lineLen, extra = []) {
  return list(value, at, errors, min, max).map((item, i) => {
    const where = `${at}[${i}]`;
    if (!isObject(item)) {
      errors.push(`${where} must be an object`);
      return null;
    }
    onlyKeys(item, ['name', 'lines', ...extra], where, errors);
    text(item.name, `${where}.name`, errors, nameMax);
    const lines = item.lines === undefined && lineMin === 0 ? [] : list(item.lines, `${where}.lines`, errors, lineMin, lineMax);
    lines.forEach((line, j) => text(line, `${where}.lines[${j}]`, errors, lineLen));
    return item;
  });
}

function captioned(object, at, allowed, errors) {
  if (!isObject(object)) {
    errors.push(`${at} must be an object`);
    return false;
  }
  onlyKeys(object, ['title', 'caption', ...allowed], at, errors);
  text(object.title, `${at}.title`, errors, 120);
  if (object.caption !== undefined) text(object.caption, `${at}.caption`, errors, EXPLAINER_LIMITS.caption);
  return true;
}

// Icons: a small fixed set, one per box at most, on step places and side boxes only,
// and at most MAX_ICON_KINDS kinds on a page (a gate counts as person), so each keeps its meaning.
function checkIcons(data, where, errors) {
  const op = isObject(data.operation) ? data.operation : {};
  const holders = [
    ...['steps', 'reads', 'outputs'].flatMap((side) => (Array.isArray(op[side]) ? op[side].map((b, i) => [b, `operation.${side}[${i}]`]) : []))
  ];
  const kinds = new Set();
  for (const [box, at] of holders) {
    if (!isObject(box) || box.icon === undefined) continue;
    if (!ICONS.includes(box.icon)) errors.push(`${where} ${at}.icon must be one of ${ICONS.join(', ')}`);
    else kinds.add(box.icon);
  }
  // Every gate is drawn with the person icon, so a page with a gate always uses that kind.
  if (Array.isArray(op.steps) && op.steps.some((s) => isObject(s) && s.gate !== undefined)) kinds.add('person');
  if (kinds.size > MAX_ICON_KINDS) errors.push(`${where} uses ${kinds.size} kinds of icon; at most ${MAX_ICON_KINDS}, so each keeps its meaning`);
}

// The optional explainer sections: model (layers), operation (reads, steps, outputs), fit, useCases.
function checkExplainer(data, where, errors, skillNames) {
  const L = EXPLAINER_LIMITS;
  if (data.model !== undefined && captioned(data.model, `${where} model`, ['heads', 'layers'], errors)) {
    const heads = data.model.heads;
    if (heads !== undefined) {
      if (!isObject(heads)) errors.push(`${where} model.heads must be an object`);
      else {
        onlyKeys(heads, ['name', 'owner'], `${where} model.heads`, errors);
        text(heads.name, `${where} model.heads.name`, errors, L.headName);
        text(heads.owner, `${where} model.heads.owner`, errors, L.headOwner);
      }
    }
    const layers = list(data.model.layers, `${where} model.layers`, errors, 2, 6);
    if (layers.filter((layer) => layer?.accent === true).length > 1) errors.push(`${where} model has more than one accent layer`);
    layers.forEach((layer, i) => {
      const at = `${where} model.layers[${i}]`;
      if (!isObject(layer)) return errors.push(`${at} must be an object`);
      onlyKeys(layer, ['name', 'holds', 'owner', 'ownerNote', 'accent'], at, errors);
      text(layer.name, `${at}.name`, errors, L.layerName);
      text(layer.holds, `${at}.holds`, errors, L.layerHolds);
      text(layer.owner, `${at}.owner`, errors, L.layerOwner);
      if (layer.ownerNote !== undefined) text(layer.ownerNote, `${at}.ownerNote`, errors, L.layerOwnerNote);
      if (layer.accent !== undefined && typeof layer.accent !== 'boolean') errors.push(`${at}.accent must be true or false`);
    });
  }
  if (data.operation !== undefined && captioned(data.operation, `${where} operation`, ['reads', 'steps', 'outputs'], errors)) {
    const steps = boxes(data.operation.steps, `${where} operation.steps`, errors, 2, 5, L.stepName, 0, 2, L.boxLine, ['where', 'gate', 'icon']);
    // A step's icon stands for its place, so steps in the same place share one icon.
    const placeIcon = new Map();
    steps.forEach((step, i) => {
      if (!step || step.where === undefined) return;
      const icon = step.icon ?? null;
      if (placeIcon.has(step.where) && placeIcon.get(step.where) !== icon) {
        errors.push(`${where} operation.steps[${i}].icon differs from another step that runs "${step.where}"`);
      }
      placeIcon.set(step.where, icon);
    });
    // And one place per icon: an icon stands for one place, so two places never share it.
    const iconPlace = new Map();
    steps.forEach((step, i) => {
      if (!step || step.icon === undefined || step.where === undefined) return;
      if (iconPlace.has(step.icon) && iconPlace.get(step.icon) !== step.where) {
        errors.push(`${where} operation.steps[${i}].icon "${step.icon}" already stands for "${iconPlace.get(step.icon)}"; one icon, one place`);
      }
      iconPlace.set(step.icon, step.where);
    });
    steps.forEach((step, i) => {
      if (!step) return;
      // Where each step runs is the skill's operating model, so every step names it.
      if (step.where === undefined) errors.push(`${where} operation.steps[${i}].where is required: say where the step runs`);
      else text(step.where, `${where} operation.steps[${i}].where`, errors, L.stepWhere);
      if (step.gate !== undefined) text(step.gate, `${where} operation.steps[${i}].gate`, errors, L.stepGate);
    });
    // A read or output may name the step (1-based) its connector meets; without one it meets the skill's name.
    // It may also name example tools that fill it (one line under its text); steps stay tool-neutral.
    for (const side of ['reads', 'outputs']) {
      const max = side === 'reads' ? 2 : 3;
      boxes(data.operation[side], `${where} operation.${side}`, errors, 1, 4, L.boxName, 1, max, L.boxLine, ['step', 'icon', 'tools']).forEach((b, i) => {
        if (b && b.tools !== undefined) {
          const tools = list(b.tools, `${where} operation.${side}[${i}].tools`, errors, 1, 3);
          tools.forEach((tool, j) => text(tool, `${where} operation.${side}[${i}].tools[${j}]`, errors, L.tools));
          if (tools.every((t) => typeof t === 'string') && tools.join(', ').length > L.tools) {
            errors.push(`${where} operation.${side}[${i}].tools must fit one line: at most ${L.tools} characters together`);
          }
        }
        if (!b || b.step === undefined) return;
        if (!Number.isInteger(b.step) || b.step < 1 || b.step > steps.length) {
          errors.push(`${where} operation.${side}[${i}].step must be a step number from 1 to ${steps.length}`);
        }
      });
    }
  }
  if (data.fit !== undefined && captioned(data.fit, `${where} fit`, ['parts'], errors)) {
    boxes(data.fit.parts, `${where} fit.parts`, errors, 1, 4, L.partName, 1, 2, L.partLine, ['skill', 'relation']).forEach((part, i) => {
      const at = `${where} fit.parts[${i}]`;
      if (part && part.relation !== undefined && !FIT_RELATIONS.includes(part.relation)) {
        errors.push(`${at}.relation must be one of ${FIT_RELATIONS.join(', ')}`);
      }
      if (!part || part.skill === undefined) return;
      if (part.skill !== true) errors.push(`${at}.skill must be true when present`);
      else if (skillNames && !skillNames.has(part.name)) errors.push(`${at}.name is marked as a skill but is not an installable registry skill`);
    });
  }
  checkIcons(data, where, errors);
  if (data.useCases !== undefined) {
    list(data.useCases, `${where} useCases`, errors, 2, 6).forEach((use, i) => {
      const at = `${where} useCases[${i}]`;
      if (!isObject(use)) return errors.push(`${at} must be an object`);
      onlyKeys(use, ['ask', 'get'], at, errors);
      text(use.ask, `${at}.ask`, errors, L.ask);
      text(use.get, `${at}.get`, errors, L.get);
    });
  }
}

/**
 * Checks one parsed showcase.json. Returns the image files it references.
 * @param {any} data
 * @param {string} where label for messages, e.g. "showcase/ui-design-tokens"
 * @param {string[]} errors
 * @param {Set<string>} [skillNames] registry skill names, to check fit parts marked as skills
 * @returns {string[]}
 */
export function checkShowcaseData(data, where, errors, skillNames) {
  const images = [];
  if (!isObject(data)) {
    errors.push(`${where}/${SHOWCASE_FILE} must be a JSON object`);
    return images;
  }
  onlyKeys(data, ['value', 'highlights', 'model', 'howItWorks', 'operation', 'fit', 'useCases', 'workflow', 'inAction'], `${where}/${SHOWCASE_FILE}`, errors);
  text(data.value, `${where} value`, errors, 400);
  // highlights: the two or three points a visitor should take from the page at a glance.
  if (data.highlights !== undefined) {
    list(data.highlights, `${where} highlights`, errors, 2, 3).forEach((item, i) => {
      const at = `${where} highlights[${i}]`;
      if (!isObject(item)) return errors.push(`${at} must be an object`);
      onlyKeys(item, ['title', 'line'], at, errors);
      text(item.title, `${at}.title`, errors, EXPLAINER_LIMITS.highlightTitle);
      text(item.line, `${at}.line`, errors, EXPLAINER_LIMITS.highlightLine);
    });
  }

  if (data.howItWorks === undefined && data.operation === undefined) {
    errors.push(`${where} needs howItWorks or operation (or both)`);
  } else if (data.howItWorks === undefined) {
    // operation stands in for the stage flow
  } else if (!isObject(data.howItWorks)) {
    errors.push(`${where} howItWorks must be an object`);
  } else {
    onlyKeys(data.howItWorks, ['title', 'stages'], `${where} howItWorks`, errors);
    text(data.howItWorks.title, `${where} howItWorks.title`, errors, 120);
    const stages = list(data.howItWorks.stages, `${where} howItWorks.stages`, errors, 2, 4);
    if (stages.filter((stage) => stage?.accent === true).length > 1) errors.push(`${where} howItWorks has more than one accent stage`);
    stages.forEach((stage, i) => {
      const at = `${where} howItWorks.stages[${i}]`;
      if (!isObject(stage)) return errors.push(`${at} must be an object`);
      onlyKeys(stage, ['name', 'lines', 'accent'], at, errors);
      text(stage.name, `${at}.name`, errors, LIMITS.stageName);
      list(stage.lines, `${at}.lines`, errors, 1, 4).forEach((line, j) => text(line, `${at}.lines[${j}]`, errors, LIMITS.stageLine));
      if (stage.accent !== undefined && typeof stage.accent !== 'boolean') errors.push(`${at}.accent must be true or false`);
    });
  }

  checkExplainer(data, where, errors, skillNames);

  list(data.workflow, `${where} workflow`, errors, 2, 6).forEach((step, i) => text(step, `${where} workflow[${i}]`, errors, 200));

  // inAction is optional: a skill with no real run to show leaves it out rather than invent one.
  if (data.inAction === undefined) return images;
  list(data.inAction, `${where} inAction`, errors, 1, 6).forEach((item, i) => {
    const at = `${where} inAction[${i}]`;
    if (!isObject(item)) return errors.push(`${at} must be an object`);
    onlyKeys(item, ['caption', 'source', 'image', 'excerpt', 'swatches'], at, errors);
    text(item.caption, `${at}.caption`, errors, 300);
    text(item.source, `${at}.source`, errors, 200);
    const kinds = ['image', 'excerpt', 'swatches'].filter((kind) => item[kind] !== undefined);
    if (kinds.length !== 1) return errors.push(`${at} needs exactly one of image, excerpt or swatches`);
    if (item.image !== undefined) {
      if (!isObject(item.image)) return errors.push(`${at}.image must be an object`);
      onlyKeys(item.image, ['file', 'alt'], `${at}.image`, errors);
      if (typeof item.image.file !== 'string' || !IMAGE_FILE.test(item.image.file)) {
        errors.push(`${at}.image.file must be a lowercase .png, .jpg or .webp file name in the same folder`);
      } else {
        images.push(item.image.file);
      }
      text(item.image.alt, `${at}.image.alt`, errors, 200);
    }
    if (item.excerpt !== undefined) text(item.excerpt, `${at}.excerpt`, errors, 1500, EXCERPT);
    if (item.swatches !== undefined) {
      list(item.swatches, `${at}.swatches`, errors, 1, 16).forEach((swatch, j) => {
        const sat = `${at}.swatches[${j}]`;
        if (!isObject(swatch)) return errors.push(`${sat} must be an object`);
        onlyKeys(swatch, ['name', 'hex'], sat, errors);
        text(swatch.name, `${sat}.name`, errors, LIMITS.swatchName);
        if (typeof swatch.hex !== 'string' || !HEX.test(swatch.hex)) errors.push(`${sat}.hex must be #RRGGBB`);
      });
    }
  });
  return images;
}

/**
 * Validates every showcase folder under repoRoot/showcase against the registry's skill names.
 * @param {string} repoRoot
 * @param {Set<string>} skillNames installable registry skill names
 * @returns {string[]} errors
 */
export function validateShowcases(repoRoot, skillNames) {
  const errors = [];
  const root = path.join(repoRoot, SHOWCASE_DIR);
  if (!fs.existsSync(root)) return errors;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const where = `${SHOWCASE_DIR}/${entry.name}`;
    if (!entry.isDirectory()) { // a symlinked folder is not a directory entry, so it lands here too
      errors.push(`${where} is not a folder; showcase/ holds one folder per skill`);
      continue;
    }
    if (!NAME.test(entry.name) || !skillNames.has(entry.name)) {
      errors.push(`${where} does not match an installable registry skill`);
      continue;
    }
    const folder = path.join(root, entry.name);
    const file = path.join(folder, SHOWCASE_FILE);
    const fileStat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!fileStat?.isFile()) {
      errors.push(`${where} has no ${SHOWCASE_FILE} (a regular file, not a link)`);
      continue;
    }
    if (fileStat.size > MAX_SHOWCASE_BYTES) {
      errors.push(`${where}/${SHOWCASE_FILE} is larger than ${MAX_SHOWCASE_BYTES / 1024} KB`);
      continue;
    }
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      errors.push(`${where}/${SHOWCASE_FILE} is not valid JSON (${error.message})`);
      continue;
    }
    const images = new Set(checkShowcaseData(data, where, errors, skillNames));
    for (const image of images) {
      const imagePath = path.join(folder, image);
      const stat = fs.lstatSync(imagePath, { throwIfNoEntry: false });
      if (!stat || !stat.isFile()) errors.push(`${where}/${image} is referenced but is not a file`);
      else if (stat.size > MAX_IMAGE_BYTES) errors.push(`${where}/${image} is larger than ${MAX_IMAGE_BYTES / 1024} KB`);
      else if (!SIGNATURES[path.extname(image).slice(1)](fs.readFileSync(imagePath))) errors.push(`${where}/${image} is not a ${path.extname(image).slice(1)} image`);
    }
    for (const name of fs.readdirSync(folder)) {
      if (name !== SHOWCASE_FILE && !images.has(name)) errors.push(`${where}/${name} is not referenced by ${SHOWCASE_FILE}`);
    }
  }
  return errors;
}
