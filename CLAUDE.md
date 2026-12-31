- add to memory
- avoid hard coded elements in the code. any definitions are to be made either in centralized config files or environmental variables
- NEVER apply fixes or changes to individual user accounts or records. Always fix issues at the system/code level so the solution works for ALL users automatically. Manual user account modifications are prohibited except when explicitly requested by the user for testing/debugging purposes
# BoniDMS (formerly DocuBot)

Encrypted document archive for Windows, Electron. See README.md (features, code outline, commands) and SECURITY.md.
Internal names stay as they were so data and tests keep working: app ID `com.docubot.vault`, `docubot.db`, `docubot.log`, `DOCUBOT_*` variables, `app://docubot`.

## How it is built

- One storage engine, two modes (`settings.storage`: `vault` | `folder`); `organizer.js` puts every file where it belongs. Protection (`password`, `hello`, `none`) is separate from storage; risky choices need `acceptReadable` / `acceptOpen`, checked in `ipc.js`.
  Protection choices (`both`, `password`, `hello`, `none`) must be reachable for vaults of older versions too: `prefs.protectAsked` holds the vault that was asked. Every new request also goes into `src/preload/preload.js`.
- Claude's own shell has a private AppData copy: read the owner's real `prefs.json` and log through their Terminal panel (`mcp__terminal__*`), never by launching BoniDMS from Claude.
- Every visible text goes through `t`, `tn` or the `L` template (`src/renderer/js/i18n.js`, `src/main/i18n.js`); the English text is the key in `src/locales/*.json`. After changing a text run `npm run i18n` and `npm test`; all six files must be updated.
- Categories are called "type" in code and database. Default categories, codes and recognition words: `src/config/defaults.json`; dates, amounts, senders: `src/config/extraction.json`.
- `js/intro.js` + `css/intro.css` (introduction slides) are shared with Photobot and pdfBot: keep the copies the same; only `slides.js` differs.

## Microsoft Store

- Published as **BoniDMS** by Bonifatus. Identity (`build.appx` in package.json) must match Partner Center → BoniDMS → Product identity exactly:
  `Bonifatus.BoniDMS`, `CN=C5C4F8C4-92B6-4E8A-A479-D8B0B3F05014`, display name BoniDMS. Store ID `9MXB42P6P5V9`, PFN `Bonifatus.BoniDMS_d1qeh94jwjyq6`.
- CI (`.github/workflows/build.yml`) builds the `.msix` on every push to main (artifact `BoniDMS-Store`) and installs and tests it first
  (`scripts/test-store-package.js` → `test/store-test.mjs`). The owner's PC has Developer mode off and no admin rights: only CI can install the package.
- MinVersion stays 10.0.17763.0 or higher (Partner Center refuses 10.0.17134.0 or lower). Raise `version` for every upload; it must not start with 0.
- The vault must never be inside AppData: the Store version's AppData is private to the package and Windows deletes it on uninstall.
  Default `%USERPROFILE%\BoniDMS vault` (`vault.dirName` in src/config/app.json). Copies for "Open in app" go to `<vault>\open`, because other programs can't see a Store app's AppData.
- Fetch a package for upload: `.\scripts\get-store-package.ps1` (into `packages\<version>\`, gitignored, with build.txt).
  Check it: `pwsh -NoProfile -File "%USERPROFILE%\OneDrive\Documents\Biz\pdfBot\packages\validate-msix.ps1" <path.msix>` must say "RESULT: valid for Partner Center upload"; delete the `%TEMP%\msix-check-*` copy it leaves.
- Building the `.msix` locally: set `ELECTRON_BUILDER_WINDOWS_KITS_PATH='C:\Program Files (x86)\Windows Kits\10\bin\10.0.19041.0\x64'` (bundled makepri fails here), then `npm run dist:store`. Build it after `npm run dist`, not in the same run (both write the install manifest).
- Listing texts in `store/listing.md`, screenshots in `store/screenshots/` (`node test/store-shots.mjs`, invented documents, no user name).
  `PRIVACY.md` (published at https://bonitool.com/privacy/bonidms) and `THIRD-PARTY-NOTICES.txt` (`npm run notices`; CI checks it) ship with the app and open from Settings.
- Partner Center: the owner uploads the `.msix` and ticks the IARC/age box themselves. Properties → "Windows can include this product's data in automatic backups to OneDrive" stays off. Submit for certification only after the owner's explicit yes.
- **Pushing a `v*` tag submits to the Store by itself** (`store` job; `MSSTORE_APP_ID` and the four `PARTNER_CENTER_*` secrets are set since 2026-12-21). So tag only after the owner's explicit yes. `store-check.yml` checks access read-only.
- **Submitting without a tag** (no GitHub release): `gh workflow run build.yml --ref main -f submit_to_store=true`, also only after the owner's explicit yes. Both ways take the texts from `store/listing.md` (`scripts/store-listing.js`; "What's new" needs an entry for the version). Screenshots are not sent: change those in Partner Center.
- **Upload a package without Partner Center** (the browser tools take only 10 MB): `gh workflow run store-draft.yml --ref main -f step=draft -f build=<run ID of the build>`
  replaces the open draft with that package and the texts of `store/listing.md`; the privacy, website and support links can only be changed in Partner Center → Properties (the API ignores them). Submits nothing. `-f step=submit` starts certification: only after the owner's explicit yes.
- Public links (privacy policy, website, support) go to bonitool.com, never to GitHub: the repository becomes private.
  The policy exists twice, `PRIVACY.md` here and `content/privacy/<language>/bonidms.md` in the repository `bonitool`: change both. CI keeps build files for one day only.

## Activation keys

`src/main/keys.js` checks keys from bonitool.com offline; `keys.json` holds the public half of the signing key. `keys.js` and `test/unit/keys.test.js` are the same in BoniDMS, BoniGallery and BoniPDF: keep the copies the same. The site makes the keys (`src/keys.js` in the repository `bonitool`).

## Free and Plus

`src/main/plus.js` (the same in all three apps) decides whether the free version's limits apply; `plus.json` holds them: 200 documents, not counting those from before the limit (`plusAfter` in the vault); attachments come in with their mail, watched files wait where they are.
**`"on": false` means nothing is limited. Turn it on only when buying works (Stripe) and the owner says so.** `BONI_PLUS=on` shows the limits in a development run; `test/plus-e2e` checks them.
Rules agreed with the owner: opening, searching, saving, exporting and backups are never limited; no reminders, the price page is offered only when a limit is reached; whoever used the app before keeps their documents outside the count.
The link `bonidms://key/<key>` enters a key (registered through `build.protocols` in the Store package).
