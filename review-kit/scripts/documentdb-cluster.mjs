import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';

const API = '2025-09-01';
const OWNER = 'agentkit-validator';
export const clusterFile = (root) => path.join(root, 'documentdb-cluster.json');
export function resourceId(value) {
  if (typeof value !== 'string' || !/^\/subscriptions\/[a-f0-9-]{36}\/resourceGroups\/[a-z0-9_.()-]+\/providers\/Microsoft\.DocumentDB\/mongoClusters\/[a-z0-9-]+$/i.test(value)) {
    throw new Error('Expected the ARM resource ID of a Microsoft.DocumentDB/mongoClusters cluster.');
  }
  return value;
}

export function redact(value, env = process.env) {
  let text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const secret of [env.DOCUMENTDB_TEST_URI, env.DOCUMENTDB_PASSWORD, env.AZURE_OPENAI_API_KEY].filter(Boolean)) {
    text = text.split(secret).join('<redacted>').split(encodeURIComponent(secret)).join('<redacted>');
  }
  return text.replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '<redacted-mongodb-uri>');
}

export class Arm {
  constructor({ credential, fetcher = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
    Object.assign(this, { credential, fetcher, sleep });
  }
  async request(id, method = 'GET', body) {
    resourceId(id.split('/firewallRules/')[0]);
    if (!this.credential) {
      const { AzureCliCredential } = await import('@azure/identity');
      this.credential = new AzureCliCredential();
    }
    const token = await this.credential.getToken('https://management.azure.com/.default');
    const response = await this.fetcher(`https://management.azure.com${id}?api-version=${API}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: { Authorization: `Bearer ${token.token}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    const result = text ? JSON.parse(text) : {};
    if (!response.ok && !(response.status === 404 && ['GET', 'DELETE'].includes(method))) {
      throw new Error(redact(`Azure HTTP ${response.status}: ${result.error?.code || 'UnknownError'}: ${result.error?.message || 'Request failed'}`));
    }
    return { status: response.status, value: result };
  }
  async wait(id, deleting = false) {
    for (let i = 0; i < 180; i++) {
      const result = await this.request(id);
      if (deleting && result.status === 404) return null;
      const state = result.value.properties?.provisioningState;
      if (!deleting && result.status !== 404 && state === 'Succeeded') return result.value;
      if (['Failed', 'Canceled'].includes(state)) throw new Error(`Azure provisioning ${state}; inspect the resource deployment in Azure.`);
      await this.sleep(10000);
    }
    throw new Error('Azure operation still pending after 30 minutes. Use the status command; do not blindly recreate the cluster.');
  }
}

export function setupSettings(options, env = process.env) {
  const { subscription, 'resource-group': group, name, location, tier, 'client-ip': ip } = options;
  const storage = Number(options['storage-gb']);
  const estimate = Number(options['monthly-estimate-usd']);
  if (!/^[a-f0-9-]{36}$/i.test(subscription || '') || !/^[a-z0-9_.()-]+$/i.test(group || '') ||
      !/^[a-z][a-z0-9-]{6,38}[a-z0-9]$/.test(name || '') || !/^[a-z0-9]+$/.test(location || '') ||
      !/^M[0-9]+$/.test(tier || '') || !Number.isInteger(storage) || storage < 32 ||
      !Number.isFinite(estimate) || estimate <= 0 || isIP(ip || '') !== 4 || ip === '0.0.0.0' || ip === '255.255.255.255') {
    throw new Error('Setup needs --subscription, --resource-group, --name (8-40 lowercase characters), --location, --tier, --storage-gb (>=32), --client-ip (one IPv4), and --monthly-estimate-usd (>0, your pricing-calculator estimate).');
  }
  if (!env.DOCUMENTDB_USERNAME || !env.DOCUMENTDB_PASSWORD) throw new Error('Set DOCUMENTDB_USERNAME and DOCUMENTDB_PASSWORD locally; never pass secrets as command arguments.');
  const id = resourceId(`/subscriptions/${subscription}/resourceGroups/${group}/providers/Microsoft.DocumentDB/mongoClusters/${name}`);
  return { id, name, location, tier, storage, ip, estimate };
}

function save(root, config) {
  fs.mkdirSync(root, { recursive: true });
  const file = clusterFile(root);
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(config, null, 2) + '\n');
  fs.renameSync(temporary, file);
}

export function loadCluster(root) {
  if (!fs.existsSync(clusterFile(root))) throw new Error('No dedicated cluster configured. Run npm run documentdb -- setup --help first, or explicitly select --no-exec for a static review.');
  const config = JSON.parse(fs.readFileSync(clusterFile(root), 'utf8'));
  resourceId(config.id);
  if (config.owner !== OWNER || !/^[a-f0-9-]{36}$/.test(config.token)) throw new Error('Invalid cluster ownership configuration.');
  return config;
}

export async function ownedCluster(config, arm) {
  const result = await arm.request(config.id);
  if (result.status === 404) throw new Error('Configured cluster does not exist. Inspect setup status before creating another.');
  if (result.value.tags?.['agentkit-owner'] !== OWNER || result.value.tags?.['agentkit-instance'] !== config.token) {
    throw new Error('Cluster ownership tags do not match. Refusing to test or delete this resource.');
  }
  return result.value;
}

export async function setupCluster(root, options, { arm = new Arm(), env = process.env, ask, print = console.log } = {}) {
  const settings = setupSettings(options, env);
  let config;
  if (fs.existsSync(clusterFile(root))) {
    config = loadCluster(root);
    if (config.id.toLowerCase() !== settings.id.toLowerCase()) throw new Error('A different reusable cluster is already configured. Delete it explicitly before setting up another.');
    if (JSON.stringify(config.settings) !== JSON.stringify(settings)) throw new Error('Setup settings changed. This command never resizes or reconfigures an existing cluster.');
  } else {
    if ((await arm.request(settings.id)).status !== 404) throw new Error('Resource already exists. This setup command will not adopt or modify it.');
    config = { owner: OWNER, token: randomUUID(), id: settings.id, settings };
  }
  print(JSON.stringify(settings, null, 2));
  print('BILLABLE: your monthly estimate is not a quote, budget cap, or automatic stop. Charges continue until explicit cluster deletion. One shard; HA disabled; NativeAuth; TLS; firewall limited to the specified client IPv4. No resource-group deletion.');
  if (await ask(`Type "create ${settings.name}" to confirm region/tier, ongoing cost, and this single-client firewall rule: `) !== `create ${settings.name}`) {
    throw new Error('Cluster setup not confirmed.');
  }
  save(root, config);
  const existing = await arm.request(config.id);
  if (existing.status === 404) {
    await arm.request(config.id, 'PUT', {
      location: settings.location,
      tags: { 'agentkit-owner': OWNER, 'agentkit-instance': config.token },
      properties: {
        administrator: { userName: env.DOCUMENTDB_USERNAME, password: env.DOCUMENTDB_PASSWORD },
        authConfig: { allowedModes: ['NativeAuth'] }, serverVersion: '8.0',
        compute: { tier: settings.tier }, storage: { sizeGb: settings.storage },
        sharding: { shardCount: 1 }, highAvailability: { targetMode: 'Disabled' }, publicNetworkAccess: 'Enabled',
      },
    });
  } else await ownedCluster(config, arm);
  await arm.wait(config.id);
  await ownedCluster(config, arm);
  const rule = await arm.request(`${config.id}/firewallRules/agentkit-client`);
  if (rule.status === 404) {
    await arm.request(`${config.id}/firewallRules/agentkit-client`, 'PUT',
      { properties: { startIpAddress: settings.ip, endIpAddress: settings.ip } });
  } else if (rule.value.properties?.startIpAddress !== settings.ip || rule.value.properties?.endIpAddress !== settings.ip) {
    throw new Error('Existing firewall rule differs; refusing to reconfigure it.');
  }
  print(`Reusable cluster configured: ${config.id}\nMetadata (no credentials): ${clusterFile(root)}\nRun npm run documentdb -- check to verify data-plane access.`);
  return config;
}

export async function deleteCluster(root, { arm = new Arm(), ask, print = console.log } = {}) {
  const config = loadCluster(root);
  const leases = fs.readdirSync(root).filter((name) => name.startsWith('.documentdb-active-'));
  if (leases.length) throw new Error(`Cluster is in use, or a terminated run left a lease: ${leases.join(', ')}. Do not delete it during validation; inspect lease PIDs before removing any stale lease.`);
  const existing = await arm.request(config.id);
  if (existing.status !== 404) {
    await ownedCluster(config, arm);
    if (await ask(`Delete ONLY this tagged cluster and ALL its data: ${config.id}\nType "delete ${config.id}" to confirm: `) !== `delete ${config.id}`) {
      throw new Error('Cluster deletion not confirmed.');
    }
    await ownedCluster(config, arm);
    await arm.request(config.id, 'DELETE');
    await arm.wait(config.id, true);
  }
  fs.unlinkSync(clusterFile(root));
  print('Cluster deletion verified. The resource group and other resources were not deleted.');
}
