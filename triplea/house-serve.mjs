// Starts the engine house (triplea/house.mjs) on this computer.
//   JAVA_HOME      Java 25
//   TRIPLEA_HOME   the TripleA copy, with the engine built (./gradlew :web-host:installDist);
//                  or TRIPLEA_INSTALL (the engine's folder), TRIPLEA_XML (TripleA's rules file) and TRIPLEA_STANDARD (ours)
//   HOUSE_KEY      what the game server must send with every call: any 16 letters or more, the same as its ENGINE_KEY
//   HOUSE_PORT     8798 unless set;  HOUSE_WORK  a folder for the programs' own files
//   HOUSE_MOST     how many games may run at once (3);  HOUSE_IDLE_MIN  minutes before an unused program is put away (10)
import path from 'node:path';
import { createHouse } from './house.mjs';
import { engineHome, startHost } from './host.mjs';

const home = engineHome(), key = process.env.HOUSE_KEY ?? '';
if (!home) {
  console.error('Set JAVA_HOME (Java 25) and TRIPLEA_HOME (the TripleA copy, with the engine built: ./gradlew :web-host:installDist) first.\nOr, instead of TRIPLEA_HOME: TRIPLEA_INSTALL (the engine\'s folder) and TRIPLEA_XML (the rules file).');
  process.exit(2);
}
if (key.length < 16) {
  console.error('Set HOUSE_KEY to 16 letters or more: the game server sends it with every call (its ENGINE_KEY).');
  process.exit(2);
}
const work = process.env.HOUSE_WORK ?? path.join(process.env.TRIPLEA_HOME ?? home.install, '..', 'house-work');
const stamp = () => new Date().toISOString().slice(11, 19);
const house = createHouse({
  start: (id) => startHost({ javaHome: home.javaHome, install: home.install, work: path.join(work, id) }),
  port: Number(process.env.HOUSE_PORT) || 8798, key,
  most: Number(process.env.HOUSE_MOST) || 3, idleMs: (Number(process.env.HOUSE_IDLE_MIN) || 10) * 60_000,
  log: (...a) => console.log(stamp(), ...a),
});
console.log(`The engine house is at ${await house.start()}`);
console.log(`The rules files (the game server's ENGINE_XML and ENGINE_STANDARD): ${home.xml} and ${home.standard ?? 'none'}`);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await house.stop(); process.exit(0); });
