#!/usr/bin/env node
// Runs on a dedicated disposable worker, never on the review workstation.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { safePath, readText } from './azure-tools.mjs';
import { redact } from './documentdb-cluster.mjs';

export function workerConfiguration(value) {
  if (!value || value.disposable !== true || !/^[a-z0-9-]{1,60}$/.test(value.id || '') ||
      !path.isAbsolute(value.root || '') || !Array.isArray(value.capabilities) ||
      !value.capabilities.includes('process') ||
      value.capabilities.some((c) => !['process', 'docker', 'database', 'azure', 'network'].includes(c)) ||
      !Array.isArray(value.environment_names) ||
      value.environment_names.some((n) => !/^[A-Z][A-Z0-9_]*$/.test(n))) {
    throw new Error('Worker requires disposable:true, id, an absolute dedicated root, capabilities and environment_names.');
  }
  const root = path.resolve(value.root);
  if (value.capabilities.includes('azure') &&
      (!/^[a-f0-9-]{36}$/i.test(value.azure_scope?.subscription || '') ||
       !/^[a-zA-Z0-9_.()-]{1,90}$/.test(value.azure_scope?.resource_group || ''))) {
    throw new Error('Azure capability requires an explicit azure_scope subscription and resource_group, enforced by the worker identity/policy.');
  }
  if ([path.parse(root).root, os.homedir(), process.cwd()].some((p) => root === path.resolve(p)) ||
      fs.lstatSync(root).isSymbolicLink() || !fs.statSync(root).isDirectory()) {
    throw new Error('Worker root must be an existing dedicated non-symlink subdirectory, not home, cwd or a filesystem root.');
  }
  return { ...value, root };
}

function workerRedact(text, config, env = process.env) {
  let clean = redact(text, env);
  for (const name of config.environment_names) {
    const secret = env[name];
    if (secret) clean = clean.split(secret).join('<redacted>').split(encodeURIComponent(secret)).join('<redacted>');
  }
  return clean;
}

function commandSpec(value) {
  if (!value || typeof value.file !== 'string' || !value.file.trim() ||
      !Array.isArray(value.args) || value.args.length > 100 ||
      value.args.some((a) => typeof a !== 'string' || a.includes('\0')) ||
      (value.timeout_ms !== undefined && (!Number.isInteger(value.timeout_ms) || value.timeout_ms < 1 || value.timeout_ms > 300000))) {
    throw new Error('Command requires file, string[] args and optional timeout_ms (1..300000). No implicit shell.');
  }
  return value;
}

export function runWorkerCommand(spec, { cwd, env }) {
  commandSpec(spec);
  return new Promise((resolve, reject) => {
    const child = spawn(spec.file, spec.args, { cwd, env, shell: false, windowsHide: true,
      detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', truncated = false, timedOut = false;
    const append = (key, bytes) => {
      const current = key === 'stdout' ? stdout : stderr;
      const text = bytes.toString();
      if (current.length + text.length > 16000) truncated = true;
      if (key === 'stdout') stdout = (current + text).slice(0, 16000);
      else stderr = (current + text).slice(0, 16000);
    };
    const terminate = () => {
      if (!child.pid) return;
      if (process.platform === 'win32') {
        execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
      } else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch (error) {
          if (error.code !== 'ESRCH') reject(error);
        }
      }
    };
    const timer = setTimeout(() => { timedOut = true; terminate(); }, spec.timeout_ms || 120000);
    child.stdout.on('data', (b) => append('stdout', b));
    child.stderr.on('data', (b) => append('stderr', b));
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('exit', terminate);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ exit_code: code, signal, timed_out: timedOut, truncated,
        stdout: redact(stdout, env), stderr: redact(stderr, env) });
    });
  });
}

export async function workerRequest(rawConfig, request, execute = runWorkerCommand) {
  const config = workerConfiguration(rawConfig);
  if (!request || typeof request.action !== 'string') throw new Error('Worker action required.');
  if (request.action === 'inspect') {
    const capabilities = {};
    for (const [name, spec] of Object.entries({
      process: { file: process.execPath, args: ['--version'] },
      ...(config.capabilities.includes('docker') ? { docker: { file: 'docker', args: ['info', '--format', '{{.ServerVersion}}'] } } : {}),
      ...(config.capabilities.includes('azure') ? { azure: { file: 'az', args: ['version'] } } : {}),
    })) {
      try { capabilities[name] = await execute(spec, { cwd: config.root, env: process.env }); }
      catch (error) { capabilities[name] = { exit_code: null, error: redact(error.message) }; }
    }
    return { id: config.id, disposable: true, capabilities: config.capabilities, probes: capabilities,
      ...(config.azure_scope ? { azure_scope: config.azure_scope } : {}),
      platform: process.platform, version: 1,
      configuration_sha256: createHash('sha256').update(JSON.stringify(config)).digest('hex') };
  }
  if (!/^[a-f0-9]{32}$/.test(request.session || '')) throw new Error('A host-generated session id is required.');
  const folder = path.join(config.root, request.session);
  if (request.action === 'prepare') {
    if (fs.existsSync(folder)) throw new Error('Worker session already exists; inspect it rather than overwrite.');
    if (!Array.isArray(request.files) || request.files.length > 20000 ||
        JSON.stringify(request.files).length > 12 * 1024 * 1024) throw new Error('Bounded source files required.');
    fs.mkdirSync(folder);
    fs.mkdirSync(path.join(folder, 'app'));
    fs.mkdirSync(path.join(folder, 'home'));
    fs.writeFileSync(path.join(folder, 'ownership.json'), JSON.stringify({ session: request.session, worker: config.id }));
    for (const file of request.files) {
      if (typeof file.content !== 'string' || (file.encoding !== undefined && file.encoding !== 'base64')) throw new Error('File content must be text or base64.');
      const target = safePath(folder, file.path, { missing: true });
      if (!file.path.startsWith('source/') && !file.path.startsWith('app/')) throw new Error('Seed files belong under source/ or app/.');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.encoding === 'base64' ? Buffer.from(file.content, 'base64') : file.content);
    }
    return { prepared: true };
  }
  const owned = JSON.parse(readText(folder, 'ownership.json'));
  if (owned.session !== request.session || owned.worker !== config.id) throw new Error('Worker session ownership mismatch.');
  if (request.action === 'read') return { content: workerRedact(readText(folder, request.path), config) };
  if (request.action === 'write') {
    if (!request.path?.startsWith('app/') || typeof request.content !== 'string' || request.content.length > 2 * 1024 * 1024) {
      throw new Error('Runner writes require app/ paths and bounded text.');
    }
    const target = safePath(folder, request.path, { missing: true });
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, request.content);
    return { written: true };
  }
  if (request.action === 'release') {
    // Release only after independently verified resource cleanup; retain evidence on failure.
    if (request.cleanup_verified !== true) throw new Error('Cleanup must be independently verified before release.');
    safePath(config.root, request.session);
    fs.rmSync(folder, { recursive: true });
    return { released: true };
  }
  if (request.action !== 'command') throw new Error('Unknown worker action.');
  const cwd = safePath(folder, request.command?.cwd || 'app');
  const env = {};
  for (const name of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP',
    ...config.environment_names]) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  env.HOME = path.join(folder, 'home');
  env.USERPROFILE = env.HOME;
  env.AZURE_CONFIG_DIR = path.join(env.HOME, 'azure');
  env.AGENT_KIT_SESSION = request.session;
  env.AGENT_KIT_CAPABILITIES = config.capabilities.join(',');
  env.AGENT_KIT_APP = path.join(folder, 'app');
  env.AGENT_KIT_SOURCE = path.join(folder, 'source');
  const result = await execute(commandSpec(request.command), { cwd, env });
  return { ...result, stdout: workerRedact(result.stdout, config, env), stderr: workerRedact(result.stderr, config, env) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let config;
  try {
    if (process.argv[2] !== '--config' || !path.isAbsolute(process.argv[3] || '')) throw new Error('Use --config <absolute-worker-config>.');
    config = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 14 * 1024 * 1024) throw new Error('Worker request exceeds 14 MiB.');
      chunks.push(chunk);
    }
    const result = await workerRequest(config, JSON.parse(Buffer.concat(chunks).toString()));
    process.stdout.write(JSON.stringify({ result }) + '\n');
  } catch (error) {
    process.stdout.write(JSON.stringify({ error: config?.environment_names ?
      workerRedact(error.message, config) : redact(error.message) }) + '\n');
    process.exitCode = 1;
  }
}
