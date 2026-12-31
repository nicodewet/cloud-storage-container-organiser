import { clean } from './analysis.mjs';
import { logicalInventory } from './global.mjs';
import { GuardrailError } from './s3.mjs';

export const defaults = ['finder', 'thumbs', 'temporary', 'empty'];
export function validRules(rules) {
  return Array.isArray(rules) && rules.length <= defaults.length &&
    new Set(rules).size === rules.length && rules.every(id => defaults.includes(id));
}

const reasons = {
  metadata: 'Recognised metadata or sidecar name. Preserve.',
  finder: 'Exact .DS_Store name and typical Finder block alignment.',
  thumbs: 'Exact Thumbs.db name and typical thumbnail database block alignment.',
  atypical: 'Cache name with unexpected size. Check for valuable content.',
  temporary: 'Temporary or backup name. This may be the only copy.',
  empty: 'Zero length. This may be an intentional placeholder.',
};

export function decide(name, size, rules = defaults) {
  if (name.startsWith('._') || /^(desktop\.ini|\.nomedia)$/i.test(name) ||
      /\.(xmp|aae|json|xml|thm|lrv|srt|vtt|dop|pp3|exif|plist|ini|nfo|yaml|yml|gpx|cue|db3|sqlite)(\.|$)/i.test(name))
    return ['protected', 'metadata'];
  if (rules.includes('finder') && name === '.DS_Store')
    return size >= 6148 && size % 512 === 4 ? ['system', 'finder'] : ['review', 'atypical'];
  if (rules.includes('thumbs') && name === 'Thumbs.db')
    return size >= 1536 && size % 512 === 0 ? ['system', 'thumbs'] : ['review', 'atypical'];
  if (rules.includes('temporary') && /^~\$|\.(tmp|temp|bak|swp)$/i.test(name)) return ['review', 'temporary'];
  if (rules.includes('empty') && size === 0) return ['review', 'empty'];
  return ['other', 'retain'];
}

export function classify(mission, rules = defaults) {
  if (!validRules(rules)) throw new GuardrailError('invalid_rules');
  const global = mission.state.global;
  const rows = { review: [], system: [], protected: [] };
  const totals = {};
  for (const id of [...Object.keys(rows), 'other']) totals[id] = { count: 0, bytes: 0, archived: 0 };
  let unresolvedRar = 0, bytes = 0;
  const files = logicalInventory(mission, parts => {
    if (/\.rar$/i.test(parts.at(-1))) unresolvedRar++;
  });
  for (const { parts, ref, size } of files) {
    const name = parts.at(-1).split('/').at(-1);
    const [category, rule] = decide(name, size, rules);
    const total = totals[category];
    total.count++;
    total.bytes += size;
    bytes += size;
    if (parts.length > 1) total.archived++;
    if (category !== 'other') rows[category].push({ ref, size, rule,
      path: clean(parts.join(' → '), 320), name: clean(name, 128) });
  }
  if (files.length !== global.files || bytes !== global.bytes) throw new GuardrailError('invalid_checkpoint');
  return { rows, summary: { version: 1, rules, totals, unresolvedRar, incomplete: global.incomplete || unresolvedRar > 0 } };
}

export function reviewPage(rows, category, page) {
  if (!['review','system','protected'].includes(category) || !Number.isSafeInteger(page) || page < 0) return;
  const items = rows[category], start = page * 20;
  if (start >= items.length) return;
  return { more: start + 20 < items.length, items: items.slice(start, start + 20)
    .map(item => ({ ...item, reason: reasons[item.rule] })) };
}
