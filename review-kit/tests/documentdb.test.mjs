import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Arm, clusterFile, setupSettings, setupCluster, deleteCluster, redact } from '../scripts/documentdb-cluster.mjs';
import { connectionOptions, openDocumentDB } from '../scripts/azure-execution.mjs';

const subscription = '00000000-0000-0000-0000-000000000001';
const env = { DOCUMENTDB_USERNAME: 'testadmin', DOCUMENTDB_PASSWORD: 'local-only-test-password' };
const options = { subscription, 'resource-group': 'test-group', name: 'akr-test-cluster', location: 'eastus2',
  tier: 'M30', 'storage-gb': '128', 'client-ip': '203.0.113.1', 'monthly-estimate-usd': '123' };
const temp = (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'akr-cluster-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
};
function fakeArm() {
  const resources = new Map();
  const writes = [];
  return {
    resources, writes,
    async request(id, method = 'GET', body) {
      if (method === 'PUT') {
        writes.push({ id, body });
        resources.set(id, { ...body, id, properties: { ...body.properties, provisioningState: 'Succeeded',
          ...(id.includes('/firewallRules/') ? {} : { connectionString: 'mongodb+srv://<user>:<password>@akr-test-cluster.global.mongocluster.cosmos.azure.com/?tls=true' }) } });
      } else if (method === 'DELETE') { writes.push({ id, method }); resources.delete(id); }
      return { status: resources.has(id) ? 200 : 404, value: resources.get(id) || {} };
    },
    async wait(id) { return resources.get(id); },
  };
}

test('cluster setup requires explicit cost/network settings and never creates before confirmation', async (t) => {
  const root = temp(t);
  const arm = fakeArm();
  for (const change of [{ 'monthly-estimate-usd': '' }, { 'client-ip': '0.0.0.0' }, { location: '' }, { tier: '' }]) {
    assert.throws(() => setupSettings({ ...options, ...change }, env), /Setup needs/);
  }
  await assert.rejects(setupCluster(root, options, { arm, env, print: () => {}, ask: async () => 'no' }), /not confirmed/);
  assert.equal(arm.writes.length, 0);
  assert.equal(fs.existsSync(clusterFile(root)), false);
  const output = [];
  const config = await setupCluster(root, options, { arm, env, print: (s) => output.push(s),
    ask: async () => `create ${options.name}` });
  assert.equal(arm.writes.length, 2);
  assert.equal(arm.writes[0].id, config.id);
  assert.equal(arm.writes[0].body.properties.administrator.password, env.DOCUMENTDB_PASSWORD);
  assert.deepEqual(arm.writes[1].body.properties, { startIpAddress: options['client-ip'], endIpAddress: options['client-ip'] });
  assert.equal(fs.readFileSync(clusterFile(root), 'utf8').includes(env.DOCUMENTDB_PASSWORD), false);
  assert.equal(output.join('').includes(env.DOCUMENTDB_PASSWORD), false);
  await setupCluster(root, options, { arm, env, print: () => {}, ask: async () => `create ${options.name}` });
  assert.equal(arm.writes.length, 2);
  await assert.rejects(setupCluster(root, { ...options, tier: 'M40' }, { arm, env }), /settings changed/);
});

test('deletion requires ownership, no active runs, and exact confirmation; never deletes the resource group', async (t) => {
  const root = temp(t);
  const arm = fakeArm();
  const config = await setupCluster(root, options, { arm, env, print: () => {}, ask: async () => `create ${options.name}` });
  const originalTags = arm.resources.get(config.id).tags;
  arm.resources.get(config.id).tags = {};
  await assert.rejects(deleteCluster(root, { arm, ask: async () => 'yes' }), /ownership/);
  arm.resources.get(config.id).tags = originalTags;
  const lease = path.join(root, '.documentdb-active-test.json');
  fs.writeFileSync(lease, '{}');
  await assert.rejects(deleteCluster(root, { arm, ask: async () => `delete ${config.id}` }), /in use/);
  fs.unlinkSync(lease);
  await assert.rejects(deleteCluster(root, { arm, ask: async () => 'yes' }), /not confirmed/);
  await deleteCluster(root, { arm, ask: async () => `delete ${config.id}`, print: () => {} });
  assert.deepEqual(arm.writes.filter((w) => w.method === 'DELETE').map((w) => w.id), [config.id]);
  assert.equal(fs.existsSync(clusterFile(root)), false);
});

test('preflight binds credentials to the tagged Azure target, authenticates, and releases its lease on errors', async (t) => {
  const root = temp(t);
  const arm = fakeArm();
  const config = await setupCluster(root, options, { arm, env, print: () => {}, ask: async () => `create ${options.name}` });
  const cluster = arm.resources.get(config.id);
  const settings = connectionOptions(cluster, env);
  assert.equal(settings.uri.includes(env.DOCUMENTDB_PASSWORD), false);
  assert.equal(settings.options.tls, true);
  assert.throws(() => connectionOptions(cluster, { DOCUMENTDB_TEST_URI:
    'mongodb+srv://test:password@other.global.mongocluster.cosmos.azure.com/' }), /does not match/);
  assert.throws(() => connectionOptions(cluster, { ...env, DOCUMENTDB_TEST_URI:
    'mongodb+srv://akr-test-cluster.global.mongocluster.cosmos.azure.com/?tlsAllowInvalidCertificates=true' }), /insecure/);
  let closed = 0;
  const clientFactory = () => ({
    connect: async () => {},
    db: () => ({ command: async () => { throw new Error(`Authentication failed ${env.DOCUMENTDB_PASSWORD}`); } }),
    close: async () => { closed++; },
  });
  await assert.rejects(openDocumentDB(root, { arm, env, clientFactory }), (e) => {
    assert.match(e.message, /Authentication failed/);
    assert.equal(e.message.includes(env.DOCUMENTDB_PASSWORD), false);
    return true;
  });
  assert.equal(closed, 1);
  assert.equal(fs.readdirSync(root).some((n) => n.startsWith('.documentdb-active-')), false);
  const commands = [];
  const live = await openDocumentDB(root, { arm, env, clientFactory: () => ({
    connect: async () => {}, close: async () => { closed++; },
    db: (name) => ({ command: async (c) => { commands.push({ name, c }); return { ok: 1 }; } }),
  }) });
  assert.equal(commands[0].name, 'admin');
  assert.equal(commands[0].c.ping, 1);
  await assert.rejects(deleteCluster(root, { arm }), /in use/);
  await live.close();
  assert.equal(fs.readdirSync(root).some((n) => n.startsWith('.documentdb-active-')), false);
});

test('ARM failures surface policy errors with redaction, and failed mutations are not success-shaped', async () => {
  const arm = new Arm({ credential: { getToken: async () => ({ token: 'test-token' }) },
    fetcher: async () => new Response(JSON.stringify({ error: { code: 'RequestDisallowedByPolicy', message: 'Policy denied' } }), { status: 403 }) });
  const id = setupSettings(options, env).id;
  await assert.rejects(arm.request(id, 'PUT', {}), /RequestDisallowedByPolicy/);
  arm.fetcher = async () => new Response('{}', { status: 404 });
  await assert.rejects(arm.request(id, 'PUT', {}), /HTTP 404/);
  assert.equal((await arm.request(id)).status, 404);
  assert.equal(redact(`failed ${env.DOCUMENTDB_PASSWORD}`, env).includes(env.DOCUMENTDB_PASSWORD), false);
});
