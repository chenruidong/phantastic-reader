English | [简体中文](README.zh-CN.md)

# Phantastic

A book reader for people with aphantasia. It paints visual passages beside the text—from eye level and from above—and builds character pages and a map of places up to the page you are on.

Your library stays on your Mac, reachable only from your own devices; drawing uses your own signed-in CLI (`claude`, `codex`, or `agy`). Early version, used on one person's devices so far.

## Examples

All screenshots are from Chapter VIII ("The Deadly Poppy Field") of [*The Wonderful Wizard of Oz*](https://www.gutenberg.org/ebooks/55) (public-domain 1900 edition). Without losing your place, choose whether to picture the scene, remember a character, or get oriented:

![Chapter VIII poppy-field passage beside a painting of Dorothy in silver shoes and her companions in scarlet poppies](examples/poppy-field.png)

*Illustrate this paragraph: scarlet poppies beside the text, faithful to Baum's book (silver shoes, not ruby slippers).*

![The same Chapter VIII poppy-field passage toggled to the view from above](examples/poppy-field-above.png)

*From above: tap the corner toggle for an overhead view of the same scene.*

![People page for the Tin Woodman opened over Chapter VIII](examples/tin-woodman.png)

*Show this character: Tin Woodman from Chapters V–VIII only, separating book quotes from details the painter guessed.*

![Places map opened over Chapter VIII showing the Land of Oz](examples/places-map.png)

*Show where we are: the river, poppy field, and road toward the Emerald City—solid lines for stated compass directions, dashed where guessed.*

## Install

macOS 15+, via [Homebrew](https://brew.sh):

```bash
brew install --cask chenruidong/tap/phantastic
```

Open **Phantastic** from Applications and add a book. Reading works immediately; drawing requires a signed-in CLI (`claude`, `codex`, or `agy` — API keys in the environment are ignored).

- `brew upgrade --cask phantastic` — upgrade (finishes any active drawing first).
- `brew uninstall --cask phantastic` — remove the app; books stay in `~/Library/Application Support/Phantastic` (add `--zap` to trash them too).

The iPhone and iPad app is built [from source](apps/README.md).

## Other devices

With `helper/install.sh` this is automatic. With the Homebrew app (on a Mac signed in to [Tailscale](https://tailscale.com)):

1. Put your Tailscale login and host in `~/Library/Application Support/Phantastic/settings.json`:
   `{"owner": "someone@example.com", "hosts": "mac.example.ts.net:10000"}`
2. Restart the helper: `launchctl kickstart -k gui/$(id -u)/com.chenruidong.PhantasticReader.helper`
3. Expose it to your tailnet: `tailscale serve --bg --https=10000 http://127.0.0.1:8893`

Then open `https://mac.example.ts.net:10000` on the other device. Only that login is let in.

## From source

Needs Node.js and Python 3 (no npm packages or build step for the helper). Xcode is only needed for the [Swift apps](apps/README.md) (macOS 15+ / iOS & iPadOS 18+).

```bash
cp helper/site/private.example.js helper/site/private.js   # optional: skip-list books and page shortcut
cp apps/local.xcconfig.example apps/local.xcconfig         # optional: signing team & helper host for the apps

PORT=8899 DATA=/tmp/reader-data node helper/helper.mjs     # local test at http://localhost:8899
helper/install.sh                                          # run in background + serve on tailnet (`remove` undoes)
apps/scripts/test.sh                                       # run Swift app tests against a mock helper
```

> `helper/install.sh` points the single background service at the folder it is run from; move `helper/data/` first if replacing an existing install.

## Settings & data

- **Library:** `helper/data/` (source) or `~/Library/Application Support/Phantastic/Library` (Homebrew app), git-ignored. Never commit your own books or drawings.
- **Config:** `~/Library/Application Support/Phantastic/settings.json` supports `port`, `owner`, `hosts`, and `lookup` (see top of `helper/helper.mjs`); `Library/private.js` lists books that never get pictures.
- **Maps:** Earth ships built in; other real worlds and missing Earth places are looked up by name only (never book text) on Wikidata/open maps, or painted when fictional. Set `LOOKUP=off` to disable lookups.

## Layout

```
helper/
  helper.mjs       HTTP server, auth, and CLI drawing runner
  work.mjs         background illustration queue from reading position
  worlds.mjs       real-world map lookup (`worlds/` holds Earth)
  soften.js        blurs parts of a picture
  install.sh       LaunchAgent + Tailscale Serve setup
  site/            web reader (gallery, Drawings, People, Places)
apps/              Swift app for iPhone, iPad, and Mac (offline cache + read aloud; see apps/README.md)
```

## Credit

Logo: Vivien Gu. Map of places and character pages come from [Mira](https://github.com/liuyuze2005/mira). Map data: Natural Earth, NASA, USGS Astrogeology, IAU Gazetteer of Planetary Nomenclature, and Wikidata (see [NOTICE](NOTICE)).

## License

Copyright 2026 Ruidong Chen. Licensed under the [Apache License 2.0](LICENSE). See also [NOTICE](NOTICE).
