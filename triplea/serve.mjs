// Starts the bridge for the play page:  node triplea/serve.mjs
// Needs JAVA_HOME (Java 25) and the engine: either TRIPLEA_HOME (the TripleA copy, with the engine built:
// ./gradlew :web-host:installDist) or TRIPLEA_INSTALL (the engine's own folder, …/web-host/build/install/web-host)
// with TRIPLEA_XML (the rules file).
// TRIPLEA_PAGES: the folder the play page's own files are served from; without it, this folder. PORT, TRIPLEA_WORK.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import '../public/engine/board.js';
import * as index from '../public/engine/index.js';
import { botPhase, BOT_LEVELS } from '../public/engine/bot.js';
import { battleOdds } from '../public/engine/odds.js';
import { createBridge } from './bridge.mjs';
import { engineHome } from './host.mjs';
import { createOurBot } from './ourbot.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const home = engineHome();
if (!home) {
  console.error('Set JAVA_HOME (Java 25) and TRIPLEA_HOME (the TripleA copy, with the engine built: ./gradlew :web-host:installDist) first.\nOr, instead of TRIPLEA_HOME: TRIPLEA_INSTALL (the engine\'s folder) and TRIPLEA_XML (the rules file).');
  process.exit(2);
}
const names = JSON.parse(fs.readFileSync(path.join(here, '..', 'public', 'play', 'names.json'), 'utf8'));
const engine = { ...index, botPhase, BOT_LEVELS, battleOdds };

const bridge = createBridge({
  ...home,
  work: process.env.TRIPLEA_WORK ?? path.join(process.env.TRIPLEA_HOME ?? home.install, '..', 'play-work'),
  site: path.join(here, '..', 'public'), pages: process.env.TRIPLEA_PAGES ?? path.join(here, '..', 'public', 'play'),
  port: Number(process.env.PORT) || 8796,
  ours: (level) => createOurBot({ engine, names, level }),
});
console.log(`Play at ${await bridge.start()}`);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await bridge.stop(); process.exit(0); });
