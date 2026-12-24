# Global Front 1940

An online WWII grand-strategy board game for up to nine people, played in the browser. Make a game, share its link, and everyone who opens it claims a nation or several. Computer players can take the rest. The server rolls the dice and keeps the game, so it can be played in one evening or a turn at a time over weeks.

![The board at the start of a game, with Germany to move](docs/images/board.png)

## Run it on your own computer

You need [Node](https://nodejs.org) (made and tested on Node 24). Download or clone this folder, and in it:

```
npm install
```

Copy `wrangler.example.jsonc` to `wrangler.jsonc`, then:

```
npm run dev
```

Open http://localhost:8787. No account of any kind is needed, and games are kept in `.wrangler`.

## Put it online

It is one [Cloudflare Worker](https://developers.cloudflare.com/workers/) with Durable Objects, so you need a Cloudflare account. `npm run deploy` puts it on your own `workers.dev` address. `wrangler.jsonc` is also where these go, all optional:

- an address of your own
- **Sign in with Google**, so that a player's games follow them from one device to another. With it on, everybody has to sign in.
- **"It's your turn" emails**, for games played over weeks

## The rulesets

| | |
|---|---|
| **Standard 1940** | The full war from summer 1940: nine powers, bonus objectives, scrambling, neutrals. |
| **Short War** | The same with nearer victory targets, and the US and the Soviets free to act from round 3. |
| **Bloodbath (BBR)** | Early version. Its combat and points; no research or blockades yet. |
| **Tournament Rules (LHTR)** | Early version. Revised-style units and combat, everyone at war from the start; no research or national advantages yet. |

Computer players come in Easy, Normal and Hard. Defenders' choices (casualties, scrambling, submarines diving) are made by a written rule, so nobody has to be online to be attacked.

## Working on it

- `public/engine` is the rules: plain JavaScript with no screen, no server and nothing to install. The server and the page both use it.
- `src` is the server. `public/js` is the page, and `public/js/board.js` draws the map.
- `npm test` runs all the tests, in about 20 seconds.
- `npm run map` builds the board from the coastlines, and `node tools/bot-games.mjs` plays computers against each other. You only need the picture tools in `tools` (Python with Pillow and NumPy) to change the art. `npm run relief` also needs Natural Earth's 1:50m "Shaded Relief Basic".
- Comments that mention `docs/…`, or audit numbers like `D47`, point to the author's working notes, which aren't in this repository.

## Whose work is what

This is an unofficial fan project in the tradition of the Global 1940 board game. It isn't connected with or endorsed by the designers or publishers of that game or of the rulesets named above, whose names belong to their owners. It plays by those games' rules on the same territories. To learn the rules properly, get the real thing: this doesn't replace the rulebooks.

- Coastlines and relief: [Natural Earth](https://www.naturalearthdata.com), public domain.
- The terrain picture and the unit pieces were made with ChatGPT for this game. There are no flags or wartime insignia, on purpose.
- Fonts: Barlow and Barlow Condensed, SIL Open Font License (`public/fonts/OFL.txt`).
- Dice: [dice-box-threejs](https://github.com/3d-dice/dice-box-threejs), with three.js and cannon-es inside it, MIT (`public/vendor/README.md`).
