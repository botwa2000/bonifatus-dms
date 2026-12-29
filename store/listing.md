# Microsoft Store listing (English, United States)

Upload `BoniDMS-Store-x.y.z.msix` (artifact **BoniDMS-Store** of the GitHub build, fetched with `scripts/get-store-package.ps1`). It is unsigned on purpose: the Store signs it.

**Store ID:** 9MXB42P6P5V9. **Category:** Productivity. **Privacy policy:** https://bonitool.com/privacy/bonidms
**Website:** https://bonitool.com. **Support:** https://bonitool.com/imprint

## Short description

Your private archive for letters, bills, contracts and scans. Offline, no account.

## Description

BoniDMS keeps your paperwork in one safe place on your PC. Add letters, invoices, contracts, payslips and scans. BoniDMS reads their text, suggests category, name, sender, date and amount, and finds any of them again in a moment.

You choose where documents are kept: in an encrypted vault, or as ordinary files in a folder of yours, sorted by category. Keep the original names or use a pattern such as category code, date and name. Copy the originals or move them.

Everything stays on your PC. There is no account, no cloud and no advertising, and BoniDMS does not go online at all. In the vault your documents, their text and even their names are encrypted with AES-256. Protect BoniDMS with a password, your fingerprint or face, or leave it open on your own PC.

Drag files or whole folders into the window, or let your scanner save into a watched folder: new documents are added by themselves. Text recognition works offline in English, German, French, Italian, Spanish, Russian and Ukrainian. BoniDMS fills in the date, due date, amount, reference number, IBAN and sender, and learns from the documents you have filed.

Search as you type, with the matching words marked on the page, or narrow it down: from:insurance category:invoice after:2025 amount:>100. Due dates remind you of bills, and Amounts adds up what you paid per year, sender or category.

Make encrypted backups to another drive with one click, and restore them when you need to. Export everything as ordinary files and folders at any time: your documents are never locked in.

## Features

- Encrypted vault (AES-256) or a normal folder: your choice
- Files sorted by category and named by your own pattern
- Password, fingerprint, face, PIN or no protection
- In English, German, French, Italian, Spanish, Russian and Ukrainian
- Works offline: no account, no cloud, no tracking
- Text recognition for scans and photos, on your PC
- Fills in sender, date, due date, amount and reference
- Learns from the documents you have filed
- Rules that file documents automatically
- Inbox for new documents to check
- Watched folders for your scanner or downloads
- Full-text search with filters and saved searches
- Correspondents, categories, tags and folders
- Due dates with reminders
- Totals per year, sender or category
- Versions, notes and links between documents
- PDF, images, TIFF, Word, Excel, OpenDocument and e-mail
- Encrypted backups with restore
- Locks itself when you are away
- Export everything as normal files

## Search terms

document management, paperless, document archive, encrypted documents, scan organizer, invoice organizer, OCR

## What's new

Leave empty for the first submission (Partner Center asks for that).

1.3.0:
- Settings have a field for your activation key from bonitool.com
- BoniDMS is still free, with all features and without a key

1.2.1:
- The privacy policy, help and contact are now at bonitool.com

1.2.0:
- A document can be in several categories, for example Invoice, Tax and Real estate, and is found under each of them
- Filter by documents that are in all chosen categories
- Further categories are suggested, and rules can add them
- The document list has column titles and shows each document's folder
- Fingerprint, password or no protection: vaults from older versions can choose too
- Changed: BoniDMS can now be seen in screenshots, screen sharing and Windows Recall. To hide it, use Settings, Security
- Saving no longer fails when a virus scanner holds a file for a moment

1.1.2:
- Column titles in the document list; click one to sort
- Each document shows its folder
- Screenshots of BoniDMS are possible; you can still switch them off in Settings
- Older vaults get the choice between fingerprint, password and no protection

1.1.1:
- Fingerprint, password or no protection: vaults from older versions now get the choice too, right after unlocking
- Fingerprint and password can be set up together at the first start
- Change the protection from the lock screen
- Lost password and recovery key: start with a new vault, the old one is kept

1.1.0:
- Keep documents in the encrypted vault or as normal files in a folder of yours
- Categories with short codes, name patterns, copy or move
- Password, fingerprint, face or no protection
- Seven languages
- A short introduction and a Help page

## Why the app needs runFullTrust

BoniDMS is a desktop app built with Electron. It needs full trust to run as a desktop program, to read the documents and folders the user chooses on any drive, to watch the folders the user selects for new scans, to keep the encrypted vault in a folder the user chooses outside the app's own data (so that uninstalling never deletes the user's documents), and to open a document in another program when the user asks for it.

## Notes for certification

Entered on Partner Center → Additional Testing Information. That page asks for no credentials, so no example password is given.

No account, sign-in or internet connection is needed. On first start, skip the introduction, keep "Encrypted vault" and click "Next", choose "Password only", choose any new password of at least 12 characters and enter it twice. When the recovery key is shown, tick "I have stored the recovery key in a safe place" and click "Open BoniDMS". Click "Add documents" and choose any PDF, image or Office file; BoniDMS encrypts it, reads its text and shows it in the Inbox. Try the search box at the top. The app makes no network requests. Its encrypted vault is created in %USERPROFILE%\BoniDMS vault, outside the package data, so uninstalling never deletes the user's documents. runFullTrust is needed because BoniDMS is an Electron desktop app that reads documents and watched folders the user chooses on any drive and keeps the vault in a user-chosen folder.

## Other listing fields

Copyright and trademark info: Copyright © 2026 Bonifatus. Developed by: Bonifatus.
