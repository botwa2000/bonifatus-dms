# Microsoft Store listing (English, United States)

Upload `BoniDMS-Store-x.y.z.msix` (artifact **BoniDMS-Store** of the GitHub build, fetched with `scripts/get-store-package.ps1`). It is unsigned on purpose: the Store signs it.

**Store ID:** 9MXB42P6P5V9. **Category:** Productivity. **Privacy policy:** https://github.com/botwa2000/bonifatus-dms/blob/main/PRIVACY.md
**Website:** https://github.com/botwa2000/bonifatus-dms. **Support:** https://github.com/botwa2000/bonifatus-dms/issues

## Short description

Your private, encrypted archive for letters, bills, contracts and scans. Offline, no account.

## Description

BoniDMS keeps your paperwork in one safe place on your PC. Add letters, invoices, contracts, payslips and scans. BoniDMS encrypts them, reads their text, works out the sender, date and amount, and finds any of them again in a moment.

Everything stays on your PC. There is no account, no cloud and no advertising, and BoniDMS does not go online at all. Your documents, their text and even their names are encrypted with AES-256. Without your password or recovery key nobody can read them.

Drag files or whole folders into the window, or let your scanner save into a watched folder: new documents are added by themselves. Text recognition works offline in English, German, French, Italian, Spanish, Russian and Ukrainian. BoniDMS fills in the date, due date, amount, reference number, IBAN and sender, and learns from the documents you have filed.

Search as you type, with the matching words marked on the page, or narrow it down: from:insurance type:invoice after:2025 amount:>100. Due dates remind you of bills, and Amounts adds up what you paid per year, sender or type.

Make encrypted backups to another drive with one click, and restore them when you need to. Export everything as ordinary files and folders at any time: your documents are never locked in.

## Features

- Encrypted archive for all your documents (AES-256)
- Works offline: no account, no cloud, no tracking
- Text recognition for scans and photos, on your PC
- Fills in sender, date, due date, amount and reference
- Learns from the documents you have filed
- Rules that file documents automatically
- Inbox for new documents to check
- Watched folders for your scanner or downloads
- Full-text search with filters and saved searches
- Hits marked on the page
- Correspondents, types, tags and folders
- Due dates with reminders
- Totals per year, sender or type
- Versions, notes and links between documents
- PDF, images, TIFF, Word, Excel, OpenDocument and e-mail
- Combine documents into one PDF
- Encrypted backups with restore
- Locks itself when you are away
- Export everything as normal files
- Light and dark theme

## Search terms

document management, paperless, document archive, encrypted documents, scan organizer, invoice organizer, OCR

## What's new

Leave empty for the first submission (Partner Center asks for that). From 1.0.1 on: what changed.

## Why the app needs runFullTrust

BoniDMS is a desktop app built with Electron. It needs full trust to run as a desktop program, to read the documents and folders the user chooses on any drive, to watch the folders the user selects for new scans, to keep the encrypted vault in a folder the user chooses outside the app's own data (so that uninstalling never deletes the user's documents), and to open a document in another program when the user asks for it.

## Notes for certification

Entered on Partner Center → Additional Testing Information. That page asks for no credentials, so no example password is given.

No account, sign-in or internet connection is needed. On first start, choose any new password of at least 12 characters, enter it twice and click "Create vault". When the recovery key is shown, tick "I have stored the recovery key in a safe place" and click "Open BoniDMS". Click "Add documents" and choose any PDF, image or Office file; BoniDMS encrypts it, reads its text and shows it in the Inbox. Try the search box at the top. The app makes no network requests. Its encrypted vault is created in %USERPROFILE%\BoniDMS vault, outside the package data, so uninstalling never deletes the user's documents. runFullTrust is needed because BoniDMS is an Electron desktop app that reads documents and watched folders the user chooses on any drive and keeps the vault in a user-chosen folder.

## Other listing fields

Copyright and trademark info: Copyright © 2026 Bonifatus. Developed by: Bonifatus.
