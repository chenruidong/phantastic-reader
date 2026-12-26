# Phantastic

A book reader for people with aphantasia, who cannot picture things in their mind. It finds the visual descriptions in a book and shows
each one as a picture beside its passage: a calm painting with a few numbered labels, from eye level and from above.

It is for one person at a time. The library stays on your own Mac, and only your own devices can reach it. The parts of a book that are read
for scenes and drawn are sent to the drawing tool you choose, under your own plan with it.

This is an early version. It has been used on one person's devices so far.

## Examples

All screenshots below are real captures from the Mac app, anchored in Chapter VIII ("The Deadly Poppy Field") of L. Frank Baum's 1900 [*The Wonderful Wizard of Oz*](https://www.gutenberg.org/ebooks/55) (U.S. public-domain text and EPUB from Project Gutenberg). Starting from the paragraph where the travelers come upon the poppies, the reader can choose what kind of help they want without losing their place: picturing the scene, remembering a character, or getting oriented.

### Illustrate this paragraph

Tap any paragraph (or let the reader draw as you go) to paint the passage beside the text. The scene follows Baum's book rather than the 1939 film — Dorothy wears silver shoes, not ruby slippers, along with her faded blue-and-white gingham dress, pink sunbonnet and the Witch of the North's shining mark on her forehead.

![Chapter VIII poppy-field passage beside a calm painting of Dorothy in silver shoes and her companions in a field of scarlet poppies](examples/poppy-field.png)

Tap **From above** in the corner of a scene to switch the same passage to an overhead view of how the figures and ground sit together:

![The same Chapter VIII poppy-field passage with the picture toggled to the view from above](examples/poppy-field-above.png)

### Show this character

Tap a character's name or open **People** over the page to see a portrait alongside verbatim lines the book has revealed so far — here, Chapters V, VI and VIII only, with nothing from later chapters. Below **In the book**, a **Not in the book** list flags details the painter had to guess (such as the tilted tin funnel cap, which Baum's text never describes).

![People page for the Tin Woodman opened over Chapter VIII, showing his portrait and verbatim quotes from Chapters V, VI and VIII](examples/tin-woodman.png)

### Show where we are

Open **Places** over the page for a map of how the places reached so far connect — here, the broad river, the poppy field, the green fields beyond it, and the Road of Yellow Brick leading toward the Emerald City. Solid lines appear only where the book states a compass direction; dashed lines mean the book joins the places without giving one.

![Places map opened over Chapter VIII, connecting the broad river, the poppy field, the green fields, and the Road of Yellow Brick](examples/places-map.png)

## Install on a Mac

With [Homebrew](https://brew.sh), on macOS 15 or later:

    brew install --cask chenruidong/tap/phantastic

Open Phantastic from Applications and add a book. The first time, macOS asks whether to open an app downloaded from the internet, and says that
Phantastic can run in the background: that is the helper, which keeps the library and draws. To draw pictures you also need one of the drawing
tools under [What it needs](#what-it-needs), signed in. The app says how if none is ready. Reading works without one.

- `brew upgrade --cask phantastic` brings a new version. A picture being drawn is finished first.
- `brew uninstall --cask phantastic` removes the app and stops the helper. Your books and pictures stay in `~/Library/Application Support/Phantastic`.
- `brew uninstall --zap --cask phantastic` also moves the books, pictures and settings to the Trash.

The Homebrew app is for the Mac. The iPhone and iPad app is built [from source](apps/README.md). To read on other devices, see [Other devices](#other-devices).

## What is here

| Folder | What it is |
|---|---|
| `helper/` | The helper that runs on the Mac. It serves the reader, keeps the library and draws the pictures. |
| `helper/site/` | The reader itself, a web page. The helper needs this folder beside it. |
| `apps/` | One Swift app for iPhone, iPad and Mac that shows the reader, keeps opened books for offline use and reads aloud. See [its README](apps/README.md). |

In `helper/`:

- `helper.mjs` is the server. It decides who may come in and runs the drawing tools.
- `work.mjs` illustrates books in the background, starting from the reading position.
- `worlds.mjs` finds real maps for the places in a book. `worlds/` holds the map of the Earth.
- `soften.js` blurs parts of a picture.
- `install.sh` keeps the helper running and opens it to your tailnet.
- `start.sh` and `packaged.mjs` are for a Mac app that carries the helper inside it, as `apps/scripts/release.sh` builds.

In the reader, the gallery shows a book's pictures and takes you to their passages, and Drawings lists what is being drawn, in line and done,
with buttons to stop and start it. Both are in `helper/site/panels.js`. One picture can also be drawn from several chosen paragraphs, or from any words you select.
People has a page for each person with what the book says about them, and Places is a map of how the book's places are joined, both up to
the page you are on. Where a book is set in real places, the map is a real one. They are in `helper/site/companion.js` and `helper/site/story.js`.

## What it needs

- A Mac with Node.js and Python 3 (used so far with Node 26). Homebrew brings Node.js with the app. There are no packages to install and no build step for the helper.
- At least one of these command line tools, signed in: Claude Code (`claude`), Codex (`codex`) or Antigravity (`agy`). Drawing uses your own
  plan with that tool, and the text to be drawn is sent to it. API keys in the environment are ignored.
- Tailscale, only to read on other devices.
- Xcode, only to build the apps. They need macOS 15, or iOS or iPadOS 18, or later. An iPhone or iPad also needs an Apple developer team to sign for.
- An internet connection: the page loads its fonts from Google Fonts, and JSZip and PDF.js from cdnjs.

## Set up from source

Copy the settings you need. Git ignores the copies.

    cp helper/site/private.example.js helper/site/private.js     # optional: books that never get pictures, and the page shortcut's address
    cp apps/local.xcconfig.example apps/local.xcconfig           # for the apps: signing team and identifier, and the helper's address if it is another Mac

Try the helper on this computer only, with an empty library somewhere else:

    PORT=8899 DATA=/tmp/reader-data node helper/helper.mjs

Then open http://localhost:8899.

Keep it running, and open it to your own tailnet:

    helper/install.sh             # helper/install.sh remove undoes it and keeps the library

**Before running `install.sh`:** it points the one background service at the folder it is run from. If a reader is already installed from
another folder, this copy takes its place and starts with an empty library. Move the `data` folder first, with the helper stopped.

The apps are built and installed with `apps/scripts/install.sh`. See [their README](apps/README.md).

## Books and pictures

The library is in `helper/data/`, which Git ignores. Set `DATA` to keep it somewhere else. An app that carries the helper keeps the library in
`~/Library/Application Support/Phantastic/Library`, outside the app, so replacing or deleting the app leaves the books alone. Never commit your own books, passages from them or pictures made from them (the captures in `examples/` use the public-domain 1900 edition of *The Wonderful Wizard of Oz*).

## Settings

An app that carries the helper reads two optional files, which upgrades leave alone. The helper takes them up when it next starts.

- `~/Library/Application Support/Phantastic/settings.json` holds any of `port`, `owner`, `hosts` and `lookup`, as described at the top of
  `helper/helper.mjs`. For example `{"port": 8899}` moves the helper to another port; give the app the same one, as `localhost:8899`, under Phantastic, Settings.
- `~/Library/Application Support/Phantastic/Library/private.js` lists books that never get pictures. Start from `helper/site/private.example.js`.

The first time something is drawn, macOS may ask whether Phantastic may open files in some folder or on some drive. That is the drawing tool looking at
its own settings. Drawing waits for your answer.

## Other devices

With `helper/install.sh` this is done for you. With the Homebrew app it takes these steps, on a Mac signed in to [Tailscale](https://tailscale.com):

1. Put your own Tailscale login and this Mac's name on your tailnet in `~/Library/Application Support/Phantastic/settings.json`:
   `{"owner": "someone@example.com", "hosts": "mac.example.ts.net:10000"}`
2. Start the helper again: `launchctl kickstart -k gui/$(id -u)/com.chenruidong.PhantasticReader.helper`
3. Open it to your own tailnet: `tailscale serve --bg --https=10000 http://127.0.0.1:8893`

Then open `https://mac.example.ts.net:10000` on the other device. Only that login is let in.

## Real maps

The map of the Earth comes with the reader. When a book is set on another world with official place names and an open map, that map is fetched
once and kept. A place on the Earth that isn't on the built-in list is looked up on Wikidata. These lookups send the name of the world or
place, never text from the book. Start the helper with `LOOKUP=off` to stop them. If no real place is found, the background is painted.

## Tests

`apps/scripts/test.sh` runs the apps' tests against a stand-in for the helper. The helper and the page have no automated tests yet.

## Credit

Logo design: Vivien Gu.

The ideas of a map of places and of character pages come from Mira (https://github.com/liuyuze2005/mira).

Maps and place names: Natural Earth, NASA, USGS Astrogeology, the IAU Gazetteer of Planetary Nomenclature and Wikidata. See [NOTICE](NOTICE).

## License

Copyright 2026 Ruidong Chen. Licensed under the [Apache License 2.0](LICENSE). See also [NOTICE](NOTICE).
