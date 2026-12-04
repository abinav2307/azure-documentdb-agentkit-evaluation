import fs from 'node:fs';
import path from 'node:path';
import { functionTool } from './azure-client.mjs';

export function inside(file, root) {
  const rel = path.relative(root, file);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`));
}

const hidden = (name) => /^(?:\.git|node_modules|\.venv|venv|__pycache__|\.azure|\.ssh|\.env(?:\..*)?)$/i.test(name) ||
  /(?:\.pem|\.pfx|\.key|\.p12)$|^(?:credentials|settings\.local\.json)$/i.test(name);

export function safePath(root, relative, { missing = false } = {}) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) ||
      /^[A-Za-z]:|^[/\\]/.test(relative) || relative.includes('\0')) throw new Error('Use a relative path inside the selected root.');
  const parts = relative.split(/[/\\]/);
  if (parts.some((part) => part === '..' || hidden(part))) throw new Error('Private, dependency, and parent paths are not accessible.');
  const target = path.resolve(root, ...parts);
  if (!inside(target, path.resolve(root))) throw new Error('Path escapes its root.');
  let current = path.resolve(root);
  if (fs.lstatSync(current).isSymbolicLink()) throw new Error('Root is a symbolic link.');
  for (const part of parts.filter((p) => p && p !== '.')) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error('Symbolic links and junctions are not accessible.');
    } catch (error) {
      if (missing && error.code === 'ENOENT') continue;
      throw error;
    }
  }
  return target;
}

export function listFiles(root, directory = '.') {
  const start = safePath(root, directory);
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (hidden(entry.name) || entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) files.push(path.relative(root, file).split(path.sep).join('/'));
      if (files.length > 20000) throw new Error('Directory exceeds 20000 files; select a smaller directory.');
    }
  }
  walk(start);
  return files;
}

export function readText(root, file) {
  const target = safePath(root, file);
  if (fs.statSync(target).size > 2 * 1024 * 1024) throw new Error('File exceeds the 2 MiB text limit.');
  const content = fs.readFileSync(target, 'utf8');
  if (content.includes('\0')) throw new Error('Binary files are not accessible.');
  return content;
}

const WEB_HOSTS = [
  'learn.microsoft.com', 'azure.microsoft.com', 'github.com', 'raw.githubusercontent.com', 'api.github.com',
  'code.claude.com', 'platform.claude.com', 'docs.claude.com', 'anthropic.com', 'mongodb.com',
  'aws.amazon.com', 'docs.aws.amazon.com', 'neon.com', 'neon.tech', 'supabase.com',
  'cloud.google.com', 'developers.google.com', 'google-gemini.github.io', 'geminicli.com',
  'cursor.com', 'docs.cursor.com', 'agentskills.io', 'developers.openai.com', 'platform.openai.com',
  'docs.github.com', 'modelcontextprotocol.io', 'openai.com',
];

export function webURL(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') ||
      !WEB_HOSTS.some((host) => url.hostname === host || url.hostname === `www.${host}`)) {
    throw new Error('Only HTTPS URLs on the documented public documentation/vendor allowlist are accessible.');
  }
  return url;
}

export async function fetchPublic(value, fetcher = fetch) {
  let url = webURL(value);
  for (let redirect = 0; redirect < 5; redirect++) {
    const response = await fetcher(url, {
      redirect: 'manual', signal: AbortSignal.timeout(30000),
      headers: { 'User-Agent': 'agent-kit-review', Accept: 'text/html,text/plain,application/json' },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      url = webURL(new URL(response.headers.get('location'), url).href);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Fetch returned HTTP ${response.status} for ${url.origin}${url.pathname}`);
    }
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    try {
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        bytes += chunk.length;
        if (bytes > 2 * 1024 * 1024) throw new Error('Web response exceeds 2 MiB; fetch a specific document instead.');
        chunks.push(chunk);
      }
    } finally {
      await reader.cancel();
    }
    return { url: url.href, fetched: new Date().toISOString().slice(0, 10), text: Buffer.concat(chunks).toString('utf8') };
  }
  throw new Error('Too many web redirects.');
}

export async function connectLearn() {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const client = new Client({ name: 'agent-kit-review', version: '1.0.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL('https://learn.microsoft.com/api/mcp')));
    const { tools } = await client.listTools();
    return { client, tools: tools.filter((t) => ['microsoft_docs_search', 'microsoft_docs_fetch', 'microsoft_code_sample_search'].includes(t.name)) };
  } catch (error) {
    await client.close();
    throw error;
  }
}

export function readTools(roots, learn = null) {
  const rootSchema = { type: 'string', enum: Object.keys(roots), description: 'repo = current checkout; framework = review rules; run = prior reports' };
  const tools = [
    functionTool('Read', 'Read a page of a UTF-8 file; offsets are 1-based line numbers.', {
      root: rootSchema, file: { type: 'string' }, offset: { type: 'integer', minimum: 1 },
      limit: { type: 'integer', minimum: 1, maximum: 200 },
    }, ['root', 'file']),
    functionTool('ListFiles', 'List files recursively. Use offset to page through results.', {
      root: rootSchema, directory: { type: 'string' }, offset: { type: 'integer', minimum: 0 },
    }, ['root', 'directory']),
    functionTool('Search', 'Search text literally, returning matching file:line excerpts (at most 100).', {
      root: rootSchema, directory: { type: 'string' }, text: { type: 'string' },
    }),
    functionTool('WebFetch', 'Fetch an official document or public vendor/GitHub page. Use offset to page through text.', {
      url: { type: 'string' }, offset: { type: 'integer', minimum: 0 },
    }, ['url']),
    functionTool('FindRepositories', 'Search public GitHub repository metadata, NOT a general web search.', {
      query: { type: 'string' },
    }),
  ];
  for (const tool of learn?.tools ?? []) tools.push({
    type: 'function', name: tool.name, description: tool.description,
    parameters: tool.inputSchema, strict: false,
  });
  const webCache = new Map();
  const pagination = (value, fallback, min, max = Number.MAX_SAFE_INTEGER) => {
    const n = value ?? fallback;
    if (!Number.isInteger(n) || n < min || n > max) throw new Error('Invalid pagination value.');
    return n;
  };
  const rootFor = (name) => {
    if (!Object.hasOwn(roots, name)) throw new Error('Unknown file root.');
    return roots[name];
  };
  async function dispatch(name, args) {
    if (name === 'Read') {
      const lines = readText(rootFor(args.root), args.file).split(/\r?\n/);
      const offset = pagination(args.offset, 1, 1);
      const limit = pagination(args.limit, 120, 1, 200);
      const page = [];
      let characters = 0;
      let truncatedLine = false;
      for (let i = offset - 1; i < Math.min(lines.length, offset - 1 + limit); i++) {
        const text = `${i + 1}: ${lines[i].slice(0, 2000)}`;
        if (characters + text.length > 16000) break;
        truncatedLine ||= lines[i].length > 2000;
        characters += text.length;
        page.push(text);
      }
      return { totalLines: lines.length, lines: page, nextOffset: offset + page.length,
        truncatedLine, note: truncatedLine ? 'Lines longer than 2000 characters were truncated.' : undefined };
    }
    if (name === 'ListFiles') {
      const files = listFiles(rootFor(args.root), args.directory);
      const offset = pagination(args.offset, 0, 0);
      return { total: files.length, files: files.slice(offset, offset + 250) };
    }
    if (name === 'Search') {
      if (typeof args.text !== 'string' || !args.text) throw new Error('Search text is required.');
      const root = rootFor(args.root);
      const hits = [];
      for (const file of listFiles(root, args.directory)) {
        if (!/\.(?:md|markdown|json|jsonl|ya?ml|mjs|[cm]?js|tsx?|py|ps1|sh|toml|txt|bicep|tf)$|(?:^|\/)(?:LICENSE|Dockerfile|\.gitignore|\.gitattributes)$/.test(file)) continue;
        readText(root, file).split(/\r?\n/).forEach((line, i) => {
          if (line.toLowerCase().includes(args.text.toLowerCase()) && hits.length < 100) {
            hits.push({ file, line: i + 1, text: line.slice(0, 1000) });
          }
        });
        if (hits.length >= 100) break;
      }
      return { hits, possiblyTruncated: hits.length === 100 };
    }
    if (name === 'WebFetch') {
      if (!webCache.has(args.url)) webCache.set(args.url, await fetchPublic(args.url));
      const page = webCache.get(args.url);
      const offset = pagination(args.offset, 0, 0);
      return { ...page, text: page.text.slice(offset, offset + 16000), totalCharacters: page.text.length, offset };
    }
    if (name === 'FindRepositories') {
      const page = await fetchPublic(`https://api.github.com/search/repositories?per_page=5&q=${encodeURIComponent(args.query)}`);
      const result = JSON.parse(page.text);
      return { url: page.url, fetched: page.fetched, repositories: result.items.map((r) => ({
        name: r.full_name, url: r.html_url, description: r.description, updated: r.updated_at,
      })) };
    }
    if (learn?.tools.some((tool) => tool.name === name)) {
      const result = await learn.client.callTool({ name, arguments: args });
      if (result.isError) throw new Error(`Learn MCP tool ${name} failed: ${JSON.stringify(result.content)}`);
      return result;
    }
    throw new Error(`Tool not allowed: ${name}`);
  }
  return { tools, dispatch };
}
