#!/usr/bin/env node
// Validates skills/*/SKILL.md frontmatter against the Agent Skills spec
// (https://agentskills.io/specification, fetched 2026-12-02). Zero dependencies.
//   check-frontmatter.mjs <repo-root> [--json]
// Exit 0 = no errors (warnings allowed), 1 = errors found, 2 = usage error.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KNOWN_FIELDS = new Set(['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools']);

// Parses top-level scalar keys of a YAML frontmatter block, including folded (>, >-) and literal (|) blocks.
export function parseFrontmatter(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return { error: 'first line is not "---"' };
  const end = lines.indexOf('---', 1);
  if (end < 0) return { error: 'no closing "---"' };
  const fields = {};
  for (let i = 1; i < end; i++) {
    const m = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    const [, key, rest] = m;
    if (/^[>|][+-]?\s*$/.test(rest)) {
      const block = [];
      while (i + 1 < end && (/^\s+/.test(lines[i + 1]) || lines[i + 1] === '')) block.push(lines[++i].trim());
      fields[key] = rest.startsWith('>') ? block.join(' ').replace(/\s+/g, ' ').trim() : block.join('\n').trim();
    } else if (rest === '') {
      const block = [];
      while (i + 1 < end && /^\s+/.test(lines[i + 1])) block.push(lines[++i]);
      fields[key] = block.length ? { nested: block.length } : '';
    } else {
      fields[key] = rest.trim().replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return { fields, bodyLines: lines.length - end - 1 };
}

export function checkSkill(dir) {
  const skillMd = path.join(dir, 'SKILL.md');
  const folder = path.basename(dir);
  const errors = [];
  const warnings = [];
  if (!fs.existsSync(skillMd)) return { skill: folder, errors: ['SKILL.md missing'], warnings };
  const text = fs.readFileSync(skillMd, 'utf8');
  const fm = parseFrontmatter(text);
  if (fm.error) return { skill: folder, errors: [fm.error], warnings };
  const { name, description, compatibility } = fm.fields;
  if (typeof name !== 'string' || !name) errors.push('name: missing');
  else {
    if (name.length > 64) errors.push(`name: ${name.length} chars > 64`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) errors.push(`name: "${name}" must be lowercase a-z0-9 and single hyphens, no leading/trailing hyphen`);
    if (name !== folder) errors.push(`name: "${name}" does not match parent directory "${folder}"`);
  }
  if (typeof description !== 'string' || !description) errors.push('description: missing');
  else if (description.length > 1024) errors.push(`description: ${description.length} chars > 1024`);
  if (typeof compatibility === 'string' && compatibility.length > 500) errors.push(`compatibility: ${compatibility.length} chars > 500`);
  for (const k of Object.keys(fm.fields)) if (!KNOWN_FIELDS.has(k)) warnings.push(`field "${k}" is not in the Agent Skills spec (may be a client extension)`);
  const totalLines = text.split(/\r?\n/).length;
  if (totalLines > 500) warnings.push(`SKILL.md has ${totalLines} lines; spec recommends < 500`);
  const approxTokens = Math.round(text.length / 4);
  if (approxTokens > 5000) warnings.push(`SKILL.md is ~${approxTokens} tokens (chars/4); spec recommends < 5000 for the body`);
  return { skill: folder, name, descriptionLength: description?.length ?? 0, lines: totalLines, approxTokens, errors, warnings };
}

export function checkRepo(root) {
  const skillsDir = path.join(path.resolve(root), 'skills');
  if (!fs.existsSync(skillsDir)) return [];
  return fs
    .readdirSync(skillsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => checkSkill(path.join(skillsDir, d.name)));
}

function main(argv) {
  const json = argv.includes('--json');
  const root = argv.find((a) => a !== '--json');
  if (!root) {
    console.error('usage: check-frontmatter.mjs <repo-root> [--json]');
    return 2;
  }
  const results = checkRepo(root);
  if (json) console.log(JSON.stringify(results, null, 2));
  else {
    for (const r of results) {
      const status = r.errors.length ? 'FAIL' : 'ok';
      console.log(`${status.padEnd(4)} skills/${r.skill}  (${r.lines ?? '?'} lines, ~${r.approxTokens ?? '?'} tokens, description ${r.descriptionLength ?? 0} chars)`);
      for (const e of r.errors) console.log(`     error: ${e}`);
      for (const w of r.warnings) console.log(`     warn:  ${w}`);
    }
    console.log(`source: https://agentskills.io/specification`);
  }
  return results.some((r) => r.errors.length) ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
