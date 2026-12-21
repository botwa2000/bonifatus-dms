- add to memory
- avoid hard coded elements in the code. any definitions are to be made either in centralized config files or environmental variables
- NEVER apply fixes or changes to individual user accounts or records. Always fix issues at the system/code level so the solution works for ALL users automatically. Manual user account modifications are prohibited except when explicitly requested by the user for testing/debugging purposes
# BoniDMS (formerly DocuBot)

Encrypted document archive for Windows, Electron. See README.md (features, code outline, commands) and SECURITY.md.
Internal names stay as they were so data and tests keep working: app ID `com.docubot.vault`, `docubot.db`, `docubot.log`, `DOCUBOT_*` variables, `app://docubot`.

## Microsoft Store

- Published as **BoniDMS** by Bonifatus. Identity (`build.appx` in package.json) must match Partner Center → BoniDMS → Product identity exactly:
  `Bonifatus.BoniDMS`, `CN=C5C4F8C4-92B6-4E8A-A479-D8B0B3F05014`, display name BoniDMS. Store ID `9MXB42P6P5V9`, PFN `Bonifatus.BoniDMS_d1qeh94jwjyq6`.
- CI (`.github/workflows/build.yml`) builds the `.msix` on every push to main (artifact `BoniDMS-Store`) and installs and tests it first
  (`scripts/test-store-package.js` → `test/store-test.mjs`). The owner's PC has Developer mode off and no admin rights: only CI can install the package.
- MinVersion stays 10.0.17763.0 or higher (Partner Center refuses 10.0.17134.0 or lower). Raise `version` for every upload; it must not start with 0.
- The vault must never be inside AppData: the Store version's AppData is private to the package and Windows deletes it on uninstall.
  Default `%USERPROFILE%\BoniDMS vault` (`vault.dirName` in src/config/app.json). Copies for "Open in app" go to `<vault>\open`, because other programs can't see a Store app's AppData.
- Fetch a package for upload: `.\scripts\get-store-package.ps1` (into `packages\<version>\`, gitignored, with build.txt).
  Check it: `pwsh -NoProfile -File "C:\Users\Alexa\OneDrive\Documents\Biz\pdfBot\packages\validate-msix.ps1" <path.msix>` must say "RESULT: valid for Partner Center upload"; delete the `%TEMP%\msix-check-*` copy it leaves.
- Building the `.msix` locally: set `ELECTRON_BUILDER_WINDOWS_KITS_PATH='C:\Program Files (x86)\Windows Kits\10\bin\10.0.19041.0\x64'` (bundled makepri fails here), then `npm run dist:store`. Build it after `npm run dist`, not in the same run (both write the install manifest).
- Listing texts in `store/listing.md`, screenshots in `store/screenshots/` (`node test/store-shots.mjs`, invented documents, no user name).
  `PRIVACY.md` (its GitHub URL is the privacy policy) and `THIRD-PARTY-NOTICES.txt` (`npm run notices`; CI checks it) ship with the app and open from Settings.
- Partner Center: the owner uploads the `.msix` and ticks the IARC/age box themselves. Properties → "Windows can include this product's data in automatic backups to OneDrive" stays off. Submit for certification only after the owner's explicit yes.
- Automatic submission (`store` job on `v*` tags) is off until the variable `MSSTORE_APP_ID` is set; needs the four `PARTNER_CENTER_*` secrets.
  As of 2026-12-21 the client secret fails with AADSTS7000215: a new key's Value (not its Secret ID) must be saved. `store-check.yml` checks access read-only.
