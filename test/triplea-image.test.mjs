// The image for Cloudflare Containers (triplea/image/): what goes into it, and that its recipe and the server's settings
// name the same port and the same rules file. No Docker is run here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assemble } from '../triplea/image/make.mjs';

const recipe = fs.readFileSync(new URL('../triplea/image/Dockerfile', import.meta.url), 'utf8');
const tree = (dir, at = '') => fs.readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(dir, `${at}${e.name}/`) : [`${at}${e.name}`])).sort();

test('the image folder holds the recipe, every jar and the two rules files, and nothing else', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'image-')), install = path.join(root, 'install'), out = path.join(root, 'out');
  fs.mkdirSync(path.join(install, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(install, 'bin'));
  for (const f of ['lib/web-host.jar', 'lib/game-core.jar', 'lib/notes.txt', 'lib/kept.json', 'bin/web-host.bat']) fs.writeFileSync(path.join(install, f), f.endsWith('.jar') ? 'PK jar' : 'not for the image');
  const xml = path.join(root, 'ww2_g40_balanced.xml');
  fs.writeFileSync(xml, '<game/>');
  const standard = path.join(root, 'global_1940_standard.xml');
  fs.writeFileSync(standard, '<game>ours</game>');
  fs.mkdirSync(path.join(out, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(out, 'lib', 'old.jar'), 'from an earlier build');
  fs.writeFileSync(path.join(out, 'save.tsvg'), 'left lying about');
  const made = assemble({ install, xml, standard, out });
  assert.deepEqual(tree(out), ['Dockerfile', 'lib/game-core.jar', 'lib/web-host.jar', 'rules/global_1940_standard.xml', 'rules/ww2_g40_balanced.xml']);
  assert.deepEqual({ jars: made.jars, rules: made.rules }, { jars: 2, rules: ['ww2_g40_balanced.xml', 'global_1940_standard.xml'] });
  assert.equal(fs.readFileSync(path.join(out, 'rules', 'global_1940_standard.xml'), 'utf8'), '<game>ours</game>');
  fs.rmSync(standard);
  assert.throws(() => assemble({ install, xml, standard, out }), /rules file/);
  assert.equal(tree(out).length, 5, 'and what was there is left alone');
  assert.equal(made.bytes, 12, 'the size it reports is the jars\' own');
  assert.equal(fs.readFileSync(path.join(out, 'Dockerfile'), 'utf8'), recipe);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a folder that is not an engine is refused before anything is touched', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'image-')), out = path.join(root, 'out');
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, 'keep.txt'), 'x');
  assert.throws(() => assemble({ install: path.join(root, 'nowhere'), xml: path.join(root, 'no.xml'), out }), /engine|rules file/);
  assert.deepEqual(tree(out), ['keep.txt']);
  fs.rmSync(root, { recursive: true, force: true });
});

test('the recipe runs the door where the room looks for it, as nobody special, with the rules file the settings name', () => {
  assert.match(recipe, /^FROM eclipse-temurin:25-jre$/m);
  const entry = JSON.parse(recipe.match(/^ENTRYPOINT (\[.*\])$/m)[1]);
  const arg = (name) => entry[entry.indexOf(name) + 1];
  assert.equal(entry[0], 'java');
  assert.equal(arg('--port'), '8080', 'the port src/engine.js calls');
  assert.equal(arg('--bind'), '0.0.0.0');
  assert.equal(arg('--work'), '/work');
  assert.ok(entry.includes('-Djava.io.tmpdir=/work/tmp'));
  assert.ok(entry.includes('org.globalfront.webhost.WebHostMain'));
  assert.ok(!entry.includes('--parent'), 'nothing holds a pipe to it in a container');
  assert.match(recipe, /^USER (?!root)\w+$/m, 'not as root');
  assert.match(recipe, /^COPY rules\/ \/opt\/gf\/rules\/$/m);
  assert.deepEqual(recipe.split(/\r?\n/).filter((l) => /^\s*(COPY|ADD)\b/i.test(l)), ['COPY lib/ /opt/gf/lib/', 'COPY rules/ /opt/gf/rules/'], 'the jars and the rules file, and nothing else, go in');
  // the test copy's settings, where they are on this computer (they are not in git)
  const settings = new URL('../wrangler.test.jsonc', import.meta.url);
  if (fs.existsSync(settings)) {
    const text = fs.readFileSync(settings, 'utf8');
    assert.match(text, /"ENGINE_XML":\s*"\/opt\/gf\/rules\/ww2_g40_balanced\.xml"/);
    assert.match(text, /"ENGINE_STANDARD":\s*"\/opt\/gf\/rules\/global_1940_standard\.xml"/);
    assert.match(text, /"ENGINE":\s*"container"/);
    assert.match(text, /"class_name":\s*"GameRoom",\s*"scheduling_policy":\s*"durable_object"/);
    assert.match(text, /"name":\s*"global-front-1940-test"/, 'never the live game\'s name');
    assert.ok(!/"custom_domain"/.test(text), 'nor an address of its own: the live game has the only one');
  }
});
