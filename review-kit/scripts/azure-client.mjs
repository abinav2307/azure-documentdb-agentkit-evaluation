import { parseFrontmatter } from './check-frontmatter.mjs';
import fs from 'node:fs';
import path from 'node:path';

export function configuration(env = process.env) {
  if (!env.AZURE_OPENAI_ENDPOINT || !env.AZURE_OPENAI_DEPLOYMENT) {
    throw new Error('Set AZURE_OPENAI_ENDPOINT and AZURE_OPENAI_DEPLOYMENT (your deployed model name, for example gpt-6.1-sol).');
  }
  for (const name of ['AZURE_OPENAI_DEPLOYMENT', 'AZURE_OPENAI_REVIEW_DEPLOYMENT']) {
    if (env[name] && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(env[name])) {
      throw new Error(`${name} must be an Azure deployment name, not a URL or endpoint (for example gpt-6.1-sol, only if that is your actual deployment name).`);
    }
  }
  const endpoint = new URL(env.AZURE_OPENAI_ENDPOINT);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || (endpoint.port && endpoint.port !== '443') ||
      !['.openai.azure.com', '.services.ai.azure.com', '.cognitiveservices.azure.com',
        '.openai.azure.us', '.openai.azure.cn'].some((suffix) => endpoint.hostname.endsWith(suffix)) ||
      !['/', '/openai/v1', '/openai/v1/'].includes(endpoint.pathname)) {
    throw new Error('AZURE_OPENAI_ENDPOINT must be an HTTPS Azure resource endpoint, optionally ending in /openai/v1/.');
  }
  const integer = (name, fallback, max) => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`${name} must be an integer from 1 to ${max}.`);
    return value;
  };
  return {
    endpoint: `${endpoint.origin}/openai/v1/`,
    deployment: env.AZURE_OPENAI_DEPLOYMENT,
    reviewDeployment: env.AZURE_OPENAI_REVIEW_DEPLOYMENT || env.AZURE_OPENAI_DEPLOYMENT,
    concurrency: integer('AGENT_KIT_CONCURRENCY', 2, 8),
    maxTurns: integer('AGENT_KIT_MAX_TURNS', 60, 200),
    maxOutputTokens: integer('AGENT_KIT_MAX_OUTPUT_TOKENS', 24000, 64000),
  };
}

export async function createClient(config, env = process.env) {
  const { OpenAI } = await import('openai');
  const { AzureCliCredential, getBearerTokenProvider } = await import('@azure/identity');
  const token = env.AZURE_OPENAI_API_KEY || getBearerTokenProvider(new AzureCliCredential(), 'https://ai.azure.com/.default');
  return new OpenAI({ baseURL: config.endpoint, apiKey: token, timeout: 180000, maxRetries: 2 });
}

export const functionTool = (name, description, properties, required = Object.keys(properties)) => ({
  type: 'function', name, description, strict: false,
  parameters: { type: 'object', properties, required, additionalProperties: false },
});

export function agentInstructions(project, name) {
  if (!/^[a-z-]+$/.test(name)) throw new Error('Invalid agent name.');
  const active = path.join(project, '.claude', 'agents', `${name}.md`);
  const text = fs.readFileSync(fs.existsSync(active) ? active :
    path.join(project, 'review-kit', 'legacy-agents', `${name}.md`), 'utf8');
  const fm = parseFrontmatter(text);
  if (fm.error || fm.fields.name !== name) throw new Error(`Invalid agent definition: ${name}`);
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
}

// Each invocation has a fresh history. No server-side conversation or response storage is used.
export async function runAgent({ client, model, instructions, task, tools, dispatch, validate, maxTurns = 60,
  maxOutputTokens = 24000, onTurn = () => {}, onUsage = () => {} }) {
  const input = [{ role: 'user', content: task }];
  const submit = functionTool('Submit', 'Finish this task with the structured result requested in the task.', {
    result: { type: 'object', additionalProperties: true },
  });
  for (let turn = 0; turn < maxTurns; turn++) {
    onTurn(turn + 1);
    const response = await client.responses.create({
      model, instructions, input, tools: [...tools, submit], store: false,
      include: ['reasoning.encrypted_content'], max_output_tokens: maxOutputTokens,
    });
    onUsage({ model: response.model || model, usage: response.usage, at: new Date().toISOString() });
    if (response.status !== 'completed') {
      throw new Error(`Azure response did not complete: ${response.status} (${response.incomplete_details?.reason || response.error?.code || 'no reason supplied'}).`);
    }
    if (!Array.isArray(response.output)) throw new Error('Azure response has no output array.');
    input.push(...response.output);
    const calls = response.output.filter((item) => item.type === 'function_call');
    if (!calls.length) {
      input.push({ role: 'user', content: 'You must call Submit with the requested structured result. Plain text does not complete this job.' });
      continue;
    }
    for (const call of calls) {
      let output;
      try {
        const args = JSON.parse(call.arguments);
        if (call.name === 'Submit') {
          if (calls.length !== 1) throw new Error('Submit must be the only function call in its turn.');
          return await validate(args.result);
        }
        if (!tools.some((tool) => tool.name === call.name)) throw new Error(`Tool not allowed: ${call.name}`);
        output = await dispatch(call.name, args);
      } catch (error) {
        output = { error: error.message };
      }
      input.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(output) });
    }
  }
  throw new Error(`Agent exceeded its ${maxTurns}-turn budget; no result was accepted.`);
}
