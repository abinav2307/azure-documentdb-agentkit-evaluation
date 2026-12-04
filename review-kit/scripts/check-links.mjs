#!/usr/bin/env node
// Checks relative links and #anchors in Markdown files (GitHub heading-slug rules). Zero dependencies.
//   check-links.mjs <repo-root> [file-or-dir ...] [--json] [--learn-legacy]
// --learn-legacy also reports links to pre-rename Azure DocumentDB Learn paths (rubric R9.6).
// Exit 0 = clean, 1 = broken (or legacy, with --learn-legacy) links found, 2 = usage error.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build']);

export function slugify(text) {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*~]/g, '')
    .replace(/(^|\s)_+|_+(\s|$)/g, '$1$2')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

function stripCode(lines, { inline = true } = {}) {
  let fence = null;
  return lines.map((l) => {
    const m = l.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      return '';
    }
    if (m) {
      fence = m[1];
      return '';
    }
    return inline ? l.replace(/`+[^`]*`+/g, '') : l;
  });
}

export function anchorsOf(markdown) {
  const anchors = new Set();
  const counts = new Map();
  const lines = stripCode(markdown.split(/\r?\n/), { inline: false });
  lines.forEach((line, i) => {
    let heading = null;
    const atx = line.match(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/);
    if (atx) heading = atx[1];
    else if (i > 0 && /^\s{0,3}(=+|-+)\s*$/.test(line) && lines[i - 1].trim() && !/^\s*[-*+]\s/.test(lines[i - 1])) heading = lines[i - 1].trim();
    if (heading !== null) {
      const base = slugify(heading);
      const n = counts.get(base) ?? 0;
      counts.set(base, n + 1);
      anchors.add(n === 0 ? base : `${base}-${n}`);
    }
    for (const m of line.matchAll(/<a\s+[^>]*(?:name|id)\s*=\s*["']([^"']+)["']/gi)) anchors.add(m[1].toLowerCase());
  });
  return anchors;
}

export function linksOf(markdown) {
  const out = [];
  stripCode(markdown.split(/\r?\n/)).forEach((line, i) => {
    for (const m of line.matchAll(/!?\[(?:[^\]]|\][^(])*?\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g)) out.push({ line: i + 1, target: m[1] });
    const ref = line.match(/^\s{0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s+["'(].*)?$/);
    if (ref) out.push({ line: i + 1, target: ref[1] });
    for (const m of line.matchAll(/<a\s+[^>]*href\s*=\s*["']([^"']+)["']/gi)) out.push({ line: i + 1, target: m[1] });
  });
  return out;
}

function walk(p, acc) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const e of fs.readdirSync(p)) if (!SKIP_DIRS.has(e)) walk(path.join(p, e), acc);
  } else if (/\.(md|markdown)$/i.test(p)) acc.push(p);
  return acc;
}

// Pre-rename Learn paths for Azure DocumentDB; they redirect to /azure/documentdb/ (verified 2026-12-02).
export const LEGACY_LEARN = /^https?:\/\/(?:learn|docs)\.microsoft\.com\/(?:[a-z]{2}-[a-z]{2}\/)?azure\/cosmos-db\/mongodb\/vcore\b/i;

export function checkLinks(root, targets, { learnLegacy = false } = {}) {
  root = path.resolve(root);
  const files = (targets.length ? targets : [root]).flatMap((t) => walk(path.resolve(root, t), []));
  const anchorCache = new Map();
  const anchors = (f) => {
    if (!anchorCache.has(f)) anchorCache.set(f, anchorsOf(fs.readFileSync(f, 'utf8')));
    return anchorCache.get(f);
  };
  const broken = [];
  const legacy = [];
  for (const file of files) {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    for (const { line, target } of linksOf(fs.readFileSync(file, 'utf8'))) {
      if (learnLegacy && LEGACY_LEARN.test(target)) legacy.push({ file: rel, line, target, reason: 'legacy Learn path; use https://learn.microsoft.com/azure/documentdb/...' });
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue;
      const [rawPath, rawFrag] = target.split('#');
      let decoded;
      try {
        decoded = decodeURIComponent(rawPath);
      } catch {
        decoded = rawPath;
      }
      const dest = rawPath ? (decoded.startsWith('/') ? path.join(root, decoded) : path.resolve(path.dirname(file), decoded)) : file;
      if (!fs.existsSync(dest)) {
        broken.push({ file: rel, line, target, reason: 'target does not exist' });
        continue;
      }
      if (rawFrag && /\.(md|markdown)$/i.test(dest) && !/^L\d+(-L\d+)?$/.test(rawFrag)) {
        let frag = rawFrag;
        try {
          frag = decodeURIComponent(rawFrag);
        } catch {}
        if (!anchors(dest).has(frag.toLowerCase())) broken.push({ file: rel, line, target, reason: `anchor #${frag} not found in ${path.relative(root, dest).replace(/\\/g, '/')}` });
      }
    }
  }
  return { checked: files.length, broken, legacy };
}

function main(argv) {
  const json = argv.includes('--json');
  const learnLegacy = argv.includes('--learn-legacy');
  const args = argv.filter((a) => a !== '--json' && a !== '--learn-legacy');
  if (!args.length) {
    console.error('usage: check-links.mjs <repo-root> [file-or-dir ...] [--json] [--learn-legacy]');
    return 2;
  }
  const { checked, broken, legacy } = checkLinks(args[0], args.slice(1), { learnLegacy });
  if (json) console.log(JSON.stringify({ checked, broken, ...(learnLegacy ? { legacy } : {}) }, null, 2));
  else {
    for (const b of [...broken, ...legacy]) console.log(`${b.file}:${b.line}  ${b.target}  -> ${b.reason}`);
    console.log(`checked ${checked} markdown file(s); ${broken.length} broken link(s)` + (learnLegacy ? `; ${legacy.length} legacy Learn link(s)` : ''));
  }
  return broken.length || legacy.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
