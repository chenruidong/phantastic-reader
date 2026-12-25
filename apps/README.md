# Phantastic apps

One Swift app for iPhone, iPad and Mac. The books, the pictures and the drawing all stay on the Mac that runs the reader's helper
(`../helper`). This app shows the reader from there: on that Mac directly, on other devices over the tailnet.

**How it fits together**

- `App/SchemeHandler.swift` serves the reader's page to a web view and adds `App/Web/app-extra.css` and `app-extra.js`.
- `App/MacLink.swift` carries every request to the helper. It saves what comes back, so books already on the device open without the Mac.
  While away, only the reading position can change. It is sent when the Mac is back, unless the book was opened later elsewhere.
- `App/Address.swift` knows which Mac that is: the one in `local.xcconfig`, or one entered in the app. With neither, the Mac app looks on its own Mac.
- `App/HelperService.swift` starts the helper when it came inside the Mac app, and leaves any helper that already runs alone. `App/Screens.swift` says what is wrong when the reader can't be shown.
- `App/Narrator.swift` reads the book aloud with the device's own voices (AVSpeechSynthesizer), also with the screen locked. The page gives it the paragraphs once;
  it reports each word back, and `App/Web/app-voice.js` marks the sentence, scrolls along and holds the controls and the voice list. Only `#words [data-i]` is read, never labels, buttons or captions.
- `App/Web/` also holds the iPhone layout, full-screen pictures with pinch to zoom, and a small corner picture of the passage being read (off unless ticked in Options). What a number on a picture means shows only when that number is tapped.

The page itself is fetched from the Mac each time, so changes to the reader reach the apps without a new build.
Rebuild only when something in this folder changes. `app-extra.js` relies on these parts of the reader's page:
`#words [data-i]`, a `figure` placed after its passage, `.stage` or `.frame` around a picture, `#opts`, `#shProg`, `#pane`, `#file`, `#shot`, `#size`, `#chapter`, `#back`, `#back2`, `#add`, and the saved scenes' `p` and `q`.

**Set up:** copy `local.xcconfig.example` to `local.xcconfig` and fill it in. Git ignores that file. Keep `BUNDLE_ID` the same once the app is
installed: a new one makes a separate app, without the books saved in the first.

The app opens `phantastic://page`, for a shortcut that draws from a page. The older `illustratedreader://page` still works.

**Build and install**

    scripts/install.sh mac
    scripts/install.sh "NAME OF DEVICE" "ANOTHER"

**Build the Mac app with the helper inside**, signed with a Developer ID and notarized, as a disk image. It publishes nothing.

    SIGN_IDENTITY=… NOTARY_PROFILE=… scripts/release.sh

**Test** (none of this touches the real library)

    scripts/test.sh                                              # saved copies and reading position
    python3 Tests/mock/mock_helper.py SITE_DIR COPY_OF_DATA      # stand-in helper on port 8897
    READER_QUIET= scripts/simulate.sh …                          # with the voice heard; tests are silent
    scripts/simulate.sh "iPhone 17" "iPad Pro 11-inch (M5)"

Books and pictures are never kept in this repository.
