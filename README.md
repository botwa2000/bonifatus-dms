# BoniDMS

A private, encrypted document archive for Windows. Add your letters, invoices, contracts and scans. BoniDMS encrypts them, reads their text, works out sender, date and amount, and finds any of them again in a moment. Everything stays on your PC: no account, no cloud, no internet.

BoniDMS belongs to the same family as PDFBot and PhotoBot and looks and works like them.

## Install

Get **BoniDMS** from the [Microsoft Store](https://apps.microsoft.com/detail/9MXB42P6P5V9) (signed by Microsoft, updates itself), or use the installer:

1. Download **BoniDMS-Setup-x.y.z.exe** from [**Releases**](../../releases), or build it yourself (see below).
2. Run it. BoniDMS isn't code-signed yet, so Windows SmartScreen may show "Windows protected your PC". Click **More info → Run anyway**. Compare the file's hash with `SHA256SUMS.txt` first (PowerShell: `Get-FileHash .\BoniDMS-Setup-*.exe`).
3. Start BoniDMS, choose a master password and **store the recovery key outside this PC**. Without password and recovery key nobody can open your documents, and nobody can reset them.
4. In **Settings → Backup**, choose a folder on another drive.

## Features

**Adding documents**
- Drag files or whole folders onto the window (folders can be kept), choose them, or paste from the clipboard.
- **Watched folders**: whatever a scanner or your downloads folder saves there is added by itself. The original is kept, or moved to the Recycle Bin after the encrypted copy has been read back and compared.
- E-mails (`.eml`) with their attachments, linked to each other.
- Files you already have are recognised and not stored twice.

**Reading and filling in**
- Text recognition (OCR) for scans and photos, offline, in German, English, French, Italian, Spanish, Russian and Ukrainian.
- Finds document date, due date, amount, currency, reference number, IBAN, sender and type.
- Learns from the documents you have filed: similar new ones get the same sender, type and folder.
- **Rules**: "when the text contains … then set type, sender, folder, tags and file it".
- **Inbox**: new documents wait there until you have checked them. One click files a document and opens the next.

**Organising**
- Correspondents, types, tags, nested folders, your own fields, notes, favorites, links between documents, "similar documents".
- Edit, tag, move or file many documents at once. Rename and merge names.
- **Versions**: add a new version, look at old ones, go back.
- **Due dates** with a reminder, and **Amounts** per year, correspondent or type.

**Finding**
- Full-text search as you type, with the matching passage in the list and the hit marked on the page.
- `"exact words"`, `-without`, `from:telekom`, `type:invoice`, `tag:car`, `folder:taxes`, `after:2024-03`, `before:2025`, `amount:>100`, `is:overdue`.
- Filters, saved searches, list and preview layouts. Tested with 20,000 documents.

**Working with documents**
- Built-in viewer with zoom and selectable text, also in scans. Print.
- Open in PDFBot, Word or any other program and save the changes back as a new version.
- Combine several documents into one PDF.
- Export single documents, a CSV list, or everything as normal files and folders (no lock-in).

**Safety**
- Everything is encrypted: documents, text, previews, names, settings and backups.
- Locks when you are away, when Windows locks and when the PC sleeps. Hidden from screenshots and Windows Recall.
- Encrypted, incremental backups with several restore points, tested restore, and a check of the whole vault.
- Trash for 30 days, deletion protection until a date you choose, and an activity log that shows if it was tampered with.

**Help**: the Help page (sidebar or F1) explains what BoniDMS does, how documents are protected, a six-step guide, the search words and the keys.

**Files**: PDF, JPG, PNG, WEBP, GIF, BMP, TIFF, Word, Excel, PowerPoint, OpenDocument, RTF, HTML, TXT, MD, CSV, XML, JSON, EML. HEIC, DOC, XLS, PPT and MSG are stored safely and open in their own program, but have no preview or text search.

**Not included**: direct control of a scanner (let the scanner save to a watched folder), several users or sync between devices, fetching mail from an account, code signing. BoniDMS makes no claim to meet tax or archiving law such as the German GoBD; ask your tax adviser before you throw away originals.

### Keyboard

`Ctrl+K` search · `Ctrl+O` add · `Ctrl+V` add from clipboard · `Ctrl+L` lock · `↑ ↓ Enter Space` move, open, select · `Ctrl+A` select all · `Del` delete · `F` favorite · `Alt+← →` previous/next document · `Ctrl + −` zoom · `Ctrl+P` print · `Esc` back

### Where things are

The vault is in `%USERPROFILE%\BoniDMS vault`, or in the folder you chose when you created it. It is never inside the program's own data folder, so uninstalling never deletes your documents. `prefs.json` (theme, window position, where the vault is) and a technical log without names or contents are in `%APPDATA%\BoniDMS`; the Microsoft Store version keeps them in `%LOCALAPPDATA%\Packages\Bonifatus.BoniDMS_d1qeh94jwjyq6`, which Windows deletes on uninstall. See the [privacy policy](PRIVACY.md).

## Security

AES-256-GCM for files, SQLCipher for the index, scrypt for the password. Documents are opened only in sandboxed processes without any access to your files, the vault or the network. [SECURITY.md](SECURITY.md) has the threat list, the design and, just as important, the limits. On first start BoniDMS can suggest a strong master password for your password manager; right-click in any text field to paste. On PCs with Windows Hello, BoniDMS offers after a password unlock to unlock with your fingerprint, face or Windows PIN from then on (or Settings → Security); the master password is still asked every 14 days.

## Development

Needs Node.js 22+ and Windows.

```bash
npm ci                 # exact versions
npm run test:hello     # Windows Hello with the real fingerprint reader (needs a person at the PC)
npm run setup          # fetch Electron (checksum verified), copy the bundled libraries, build the Windows Hello helper (needs the Windows SDK)
npm start              # run the app
npm test               # unit tests
npm run test:e2e       # the whole app, like a user
npm run test:security  # attacks on the running app
npm run dist           # build dist/BoniDMS-Setup-x.y.z.exe
npm run test:release   # the finished, locked-down exe
npm run dist:store     # Microsoft Store package (dist/BoniDMS-Store-x.y.z.msix)
npm run notices        # rewrite THIRD-PARTY-NOTICES.txt after changing a library
node test/store-shots.mjs   # Store screenshots from invented sample documents
```

`DOCUBOT_DATA_DIR` starts the app with another data folder, so development never touches your own documents.

### Code outline

```
src/config/            every setting, limit and list in one place (nothing hard-coded elsewhere)
  app.json             crypto costs, limits, file types, choices, default settings
  defaults.json        first folders and document types
  extraction.json      words used to find dates, amounts, references, senders
  native-hashes.json   pinned fingerprint of the database driver
src/main/              main process: the only part that has keys and disk access
  main.js              start, window, auto-lock, page and picture addresses
  ipc.js               every request the window can make, each one validated
  security.js          policies, validators, safe file names
  crypto.js  vault.js  keys, encrypted files, password and recovery key
  hello.js             Windows Hello unlock through native/hello/BoniDMSHello.cs
  db.js  search.js     encrypted index and the search language
  pipeline.js          import → read → fill in → rules
  processor.js         starts and checks the sandboxed document processor
  watcher.js  external.js  exporter.js  backup.js
  native.js  installcheck.js   verify the driver and the installed files
src/preload/           the two narrow bridges
src/renderer/          the window (plain HTML, CSS, JavaScript; no framework)
  index.html  js/app.js list.js doc.js pages.js settings.js help.js gate.js
  processor.html  js/processor.js formats.js extract.js   the sandboxed processor
native/hello/          C# helper for Windows Hello (built by scripts/build-hello.js)
scripts/               bundle libraries, Windows Hello helper, icon and Store tiles, installation manifest, licence notices
store/                 Microsoft Store listing texts and screenshots
test/                  unit, end-to-end, attack, speed, release and installer tests
```

Bundled: [Electron](https://www.electronjs.org/) (MIT), [better-sqlite3-multiple-ciphers](https://github.com/m4heshd/better-sqlite3-multiple-ciphers) (MIT), [pdf.js](https://mozilla.github.io/pdf.js/) (Apache 2.0), [Tesseract.js](https://tesseract.projectnaptha.com/) (Apache 2.0), [pdf-lib](https://github.com/cantoo-scribe/pdf-lib) (MIT), [postal-mime](https://github.com/postalsys/postal-mime) (MIT-0), [UTIF](https://github.com/photopea/UTIF.js) (MIT).
