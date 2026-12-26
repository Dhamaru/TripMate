# TripMate → desktop app (Tauri, free)

Wraps the deployed site (`https://tripmate-ylt6.onrender.com`) in a native
window — no URL bar, no tabs, no ⋮ menu, no extensions. Normal OS title bar
(drag / minimize / maximize / resize / snap). Ships a Windows
`.exe` installer with a built-in **auto-updater**. First launch shows a
one-time "unknown publisher" warning (More info → Run anyway) — removing
that needs a paid code-signing cert, optional.

## 1. Rust (one time)

<https://rustup.rs> → `rustup-init.exe` → accept defaults, reopen the
shell. Needs the MS C++ Build Tools ("Desktop development with C++" in the
Visual Studio Installer) — rustup prompts.

`~/.cargo/bin` is not on PATH in non-interactive shells; prepend it there.

## 2. Scaffold

```powershell
cd desktop
npm create tauri-app@latest tripmate-desktop -- --template vanilla --manager npm --yes
cd tripmate-desktop
```

## 3. Apply the tracked customization

Copy the four tracked files (in `desktop/`) into the scaffold:

| tracked                             | → destination                         |
| ----------------------------------- | ------------------------------------- |
| `desktop/lib.rs`                    | `src-tauri/src/lib.rs`                |
| `desktop/index.html`                | `src/index.html`                      |
| `desktop/tauri.conf.json`           | `src-tauri/tauri.conf.json`           |
| `desktop/capabilities-default.json` | `src-tauri/capabilities/default.json` |

Then:

```powershell
npm install @tauri-apps/plugin-updater @tauri-apps/plugin-process
cd src-tauri; cargo add tauri-plugin-updater tauri-plugin-dialog tauri-plugin-notification; cargo add tokio --features time; cd ..
npm run tauri icon ../icon-512.png
```

The window opens on `index.html` ("Opening TripMate"). `lib.rs` then checks
`plugins.updater.endpoints`: a newer signed build is downloaded, installed without asking,
and the app starts again. Offline, slow (5 seconds to check, 60 to download) or up to date,
it goes straight on to the live site. Links that open a new tab go to the default browser
(`on_new_window` in `lib.rs`): without that the window drops them. So an outside link on the
site needs `target="_blank"`, or it takes over the app's window, which has no back button. It only ever updates at launch, so nobody loses what
they were doing.

## 4. Build a signed release

The updater only accepts builds signed with the key whose public half is in
`tauri.conf.json > plugins.updater.pubkey`. The private key is
`~/.tauri/tripmate-updater-2.key` on the owner's computer and its password is in their
password manager. **Lose either and no installed copy can ever auto-update again.** That
happened to the first key, so apps up to 1.0.2 can't install 1.1.0 by themselves: people run
the new installer once. `signer generate` needs `-p`; it ignores the password variable and
makes a key without one.

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content "$env:USERPROFILE\.tauri\tripmate-updater-2.key" -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<from the owner's password manager>"
npm run tauri build
```

Produces `src-tauri/target/release/bundle/nsis/TripMate_<ver>_x64-setup.exe`
and `…-setup.exe.sig`.

## 5. Publish (this is what makes auto-update work)

Into `client/public/download/`, then commit + push (Render redeploys):

1. `TripMate_<ver>_x64-setup.exe` — the versioned installer the updater fetches
2. `TripMate-Setup.exe` — copy of the same, the stable "download now" link
3. `TripMate.apk`, only when Android changed: signed with the same key as before, and never a newer version than Windows
4. `latest.json` — the update manifest, which the download page also shows (one line of `notes` per change):

```json
{
  "version": "1.0.1",
  "notes": "…",
  "pub_date": "<ISO-8601 UTC>",
  "platforms": {
    "windows-x86_64": {
      "signature": "<full contents of the .sig file>",
      "url": "https://tripmate-ylt6.onrender.com/download/TripMate_1.0.1_x64-setup.exe"
    }
  },
  "android": { "version": "1.0.1", "sha256": "<of TripMate.apk>" }
}
```

Installed apps poll `…/download/latest.json` on launch; if its `version` is
newer than theirs, it installs itself. Versions up to 1.0.2 ask first, then refuse it because their key was lost.

`npm run build` runs `scripts/check-downloads.mjs`, which fails when these files disagree.

> Write `latest.json` as UTF-8 **without a BOM** — the updater's JSON parser
> rejects a leading BOM. `Set-Content -Encoding utf8` in Windows PowerShell 5
> adds one; use `[System.IO.File]::WriteAllText($path,$json)` or write it
> from `node`/`python` instead.

## Each new release

Bump `version` in `desktop/tauri.conf.json` **and** the scaffold's
`src-tauri/tauri.conf.json`, rebuild signed (step 4), redo step 5 with the
new version number in all three places. Web-only changes need nothing — the
window loads the live site.

## Notes

- `desktop/tripmate-desktop/` is gitignored (generated). Tracked: this doc,
  `icon-512.png`, `index.html`, `lib.rs`, `tauri.conf.json`, `capabilities-default.json`.
- The v1.0.0 installer (pre-updater) can't auto-update — that one machine
  needs a manual reinstall of ≥1.0.1 once; after that it's automatic.
- WebView2 (Edge) renders it — same engine family as the PWA.
