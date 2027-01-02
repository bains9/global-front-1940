// Puts together the folder the engine's image is built from: this folder's Dockerfile, every jar of the built web host
// and the two rules files. It runs no Docker and sends nothing anywhere.
//   TRIPLEA_HOME  the TripleA copy, with the engine built (./gradlew :web-host:installDist); JAVA_HOME as for the house
//   IMAGE_OUT     where the folder is made (beside the TripleA copy, in `image-build`, unless set)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineHome } from '../host.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * @param install  the built web host (…/build/install/web-host);  @param xml, standard  the rules files: TripleA's Balanced, which
 *   games from before ours are made from, and our Standard;  @param out  the folder to make
 * @returns { jars, bytes, rules }: how many jars went in, their size, and the rules files' names
 */
export function assemble({ install, xml, standard, out }) {
  const lib = path.join(install, 'lib');
  if (!fs.existsSync(lib) || !fs.readdirSync(lib).some((f) => f.endsWith('.jar'))) throw new Error(`No built engine at ${install}: build it first (./gradlew :web-host:installDist).`);
  for (const file of [xml, standard]) if (!file || !fs.existsSync(file)) throw new Error(`No rules file at ${file}.`);
  fs.rmSync(out, { recursive: true, force: true }); // whatever an earlier build left: only what is named here goes in
  fs.mkdirSync(path.join(out, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(out, 'rules'));
  let jars = 0, bytes = 0;
  for (const f of fs.readdirSync(lib).filter((n) => n.endsWith('.jar')).sort()) {
    fs.copyFileSync(path.join(lib, f), path.join(out, 'lib', f));
    jars++; bytes += fs.statSync(path.join(lib, f)).size;
  }
  const rules = ['ww2_g40_balanced.xml', 'global_1940_standard.xml']; // the names the server's ENGINE_XML and ENGINE_STANDARD end in
  fs.copyFileSync(xml, path.join(out, 'rules', rules[0]));
  fs.copyFileSync(standard, path.join(out, 'rules', rules[1]));
  fs.copyFileSync(path.join(here, 'Dockerfile'), path.join(out, 'Dockerfile'));
  return { jars, bytes, rules };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const home = engineHome();
  if (!home) { console.error('Set JAVA_HOME and TRIPLEA_HOME (the TripleA copy, with the engine built) first.'); process.exit(2); }
  const out = process.env.IMAGE_OUT ?? path.join(process.env.TRIPLEA_HOME, '..', 'image-build');
  const made = assemble({ install: home.install, xml: home.xml, standard: home.standard, out });
  console.log(`The image folder is ${out}: ${made.jars} jars (${(made.bytes / 1e6).toFixed(1)} MB) and ${made.rules.join(' and ')}.`);
}
