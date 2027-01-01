// Pushes the engine's image to Cloudflare's own image registry and writes its digest into the test copy's settings
// (wrangler.test.jsonc), so that `wrangler deploy -c wrangler.test.jsonc` names exactly this image and needs no Docker.
// For this computer: Docker lives in its Linux side (WSL) and is run there as its administrator; Wrangler runs on Windows.
//   node triplea/image/push.mjs [local-tag]        (the image built from the folder make.mjs puts together)
// The registry's password is a short-lived one Wrangler makes for the push. It goes from Wrangler to Docker through a
// pipe: it is never printed, never on a command line, and Docker is signed out again at the end.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), settings = path.join(root, 'wrangler.test.jsonc');
const REGISTRY = 'registry.cloudflare.com', local = process.argv[2] ?? 'gf-engine:s4b';
const fail = (words) => { console.error(words); process.exit(1); };
const docker = (args, opts = {}) => spawnSync('wsl', ['-u', 'root', 'docker', ...args], { encoding: 'utf8', ...opts });

const text = fs.readFileSync(settings, 'utf8');
const named = text.match(/registry\.cloudflare\.com\/([0-9a-f]{32})\/([a-z0-9-]+)@sha256:[0-9a-f]{64}/);
if (!named) fail('wrangler.test.jsonc names no image of the form registry.cloudflare.com/<account>/<name>@sha256:<digest>.');
const [, account, name] = named, remote = `${REGISTRY}/${account}/${name}:${local.split(':')[1] ?? 'latest'}`;

// a password for this push only, from Wrangler's own sign-in
const made = spawnSync('npx', ['wrangler', 'containers', 'registries', 'credentials', REGISTRY, '--push', '--json'], { cwd: root, shell: true, encoding: 'utf8', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } });
let creds = null;
for (let at = made.stdout.lastIndexOf('{'); at >= 0 && !creds; at = made.stdout.lastIndexOf('{', at - 1)) { try { creds = JSON.parse(made.stdout.slice(at)); } catch { /* not the start of it */ } }
const password = creds?.password, username = creds?.username ?? creds?.user ?? 'v1';
if (made.status !== 0 || typeof password !== 'string') fail(`Wrangler gave no password for the registry (exit ${made.status}; it answered with: ${creds ? Object.keys(creds).join(', ') : 'nothing readable'}).`);

try {
  const login = docker(['login', REGISTRY, '--username', username, '--password-stdin'], { input: password });
  if (login.status !== 0) fail(`Docker could not sign in to the registry: ${(login.stderr || login.stdout).trim().split('\n').at(-1)}`);
  if (docker(['tag', local, remote]).status !== 0) fail(`There is no image called ${local}: build it first.`);
  console.log(`Pushing ${local} …`);
  const push = docker(['push', remote]);
  if (push.status !== 0) fail(`The push failed: ${(push.stderr || push.stdout).trim().split('\n').slice(-3).join(' | ')}`);
  console.log(push.stdout.trim().split('\n').at(-1).replace(account, '<account>'));
  const seen = docker(['image', 'inspect', '--format', '{{join .RepoDigests "\\n"}}', remote]);
  const digest = seen.stdout.split('\n').map((l) => l.trim()).find((l) => l.startsWith(`${REGISTRY}/${account}/${name}@sha256:`))?.split('@')[1];
  if (!digest) fail('The image was pushed, but its digest could not be read.');
  fs.writeFileSync(settings, text.replace(named[0], `${REGISTRY}/${account}/${name}@${digest}`));
  console.log(`The test copy's settings now name the image by its digest: ${digest.slice(0, 19)}…`);
} finally {
  docker(['logout', REGISTRY]);
}
