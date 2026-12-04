#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { Arm, clusterFile, loadCluster, ownedCluster, setupCluster, deleteCluster, redact } from './documentdb-cluster.mjs';
import { openDocumentDB } from './azure-execution.mjs';
import { inside } from './azure-tools.mjs';

const HELP = `Dedicated Azure DocumentDB validation cluster (az login required)

npm run documentdb -- setup --subscription <id> --resource-group <existing-group> --name <unique-name> --location <region> --tier <M-tier> --storage-gb <GiB> --client-ip <your-public-IPv4> --monthly-estimate-usd <your-estimate>
npm run documentdb -- status
npm run documentdb -- check
npm run documentdb -- delete

Set DOCUMENTDB_USERNAME and DOCUMENTDB_PASSWORD in your local environment.
Setup confirms region, tier, your pricing-calculator estimate (NOT a price quote or spending cap),
and one client firewall rule before creating a billable, reusable cluster.
No automatic provisioning during reviews. No automatic cluster deletion or group deletion.
Reviews remove only their own random test databases. Setup credentials are not persisted.
Metadata: AGENT_KIT_REVIEW_ROOT/documentdb-cluster.json (default ../agent-kit-review).
Azure policy, quota, regional and tier limitations are surfaced, never bypassed.
`;

async function main(argv) {
  if (argv.includes('--help') || !argv.length) { console.log(HELP); return; }
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('DocumentDB setup and live validation require Node.js 22 or later.');
  const [action, ...args] = argv;
  if (!['setup', 'status', 'check', 'delete'].includes(action)) throw new Error('Expected setup, status, check or delete.');
  const options = {};
  const allowed = ['subscription', 'resource-group', 'name', 'location', 'tier', 'storage-gb', 'client-ip', 'monthly-estimate-usd'];
  for (let i = 0; i < args.length; i += 2) {
    if (action !== 'setup' || !args[i].startsWith('--') || !allowed.includes(args[i].slice(2)) || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error('Invalid cluster setup arguments. Use --help.');
    options[args[i].slice(2)] = args[i + 1];
  }
  const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const root = path.resolve(process.env.AGENT_KIT_REVIEW_ROOT || path.join(project, '..', 'agent-kit-review'));
  if (inside(root, project)) throw new Error('Cluster metadata must be outside the framework repository.');
  fs.mkdirSync(root, { recursive: true });
  const lockPath = `${clusterFile(root)}.lock`;
  const lock = fs.openSync(lockPath, 'wx');
  let terminal;
  try {
    fs.writeFileSync(lock, `${process.pid}\n`);
    const arm = new Arm();
    const ask = async (prompt) => {
      if (!process.stdin.isTTY) throw new Error('Run setup/delete interactively to confirm costs or deletion.');
      terminal ||= createInterface({ input: process.stdin, output: process.stdout });
      return (await terminal.question(prompt)).trim();
    };
    if (action === 'setup') await setupCluster(root, options, { arm, ask });
    else if (action === 'delete') await deleteCluster(root, { arm, ask });
    else if (action === 'status') {
      const cluster = await ownedCluster(loadCluster(root), arm);
      console.log(JSON.stringify({ id: cluster.id, location: cluster.location, tier: cluster.properties?.compute?.tier,
        provisioningState: cluster.properties?.provisioningState }, null, 2));
    } else {
      const live = await openDocumentDB(root, { arm, lifecycleCheck: true });
      try { console.log('Azure DocumentDB ownership, TLS connection and authenticated ping: PASS. No skills validated by this check.'); }
      finally { await live.close(); }
    }
  } finally {
    terminal?.close();
    fs.closeSync(lock);
    fs.unlinkSync(lockPath);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { console.error(redact(error.message)); process.exitCode = 1; });
}
