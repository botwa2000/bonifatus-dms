# BoniDMS privacy policy

Last updated: 22 December 2026. BoniDMS is published by Bonifatus.

**BoniDMS does not collect, upload, sell or share any of your data.** It has no account, no advertising, no telemetry and no server. It works on your PC, offline, and blocks its own access to the internet.

## What BoniDMS reads

The documents you add: by dragging them in, choosing them, pasting them, or by saving them into a folder you asked BoniDMS to watch. It reads their text, also from scans, to fill in date, sender, amount and similar details and to make them searchable. This happens only on your PC.

## What BoniDMS stores, and where

Your documents and everything BoniDMS knows about them (text, titles, notes, tags, amounts, previews, settings and the activity log) are kept **encrypted** in your vault, unless you choose a normal folder: then your current documents are ordinary, unencrypted files in the folder you chose, and only the index, older versions and the trash are encrypted. What is encrypted can be opened only with your password, Windows Hello or recovery key, or, if you chose no protection, by anyone using your Windows account. Bonifatus can never read any of it.

- The vault: `%USERPROFILE%\BoniDMS vault`, or the folder you chose when you created it. It stays when you uninstall BoniDMS; delete the folder to remove your documents.
- A few unencrypted settings (window position, theme, language, whether to show the introduction, where the vault is) and a technical log without document names or contents:
  - Version from the Microsoft Store: `%LOCALAPPDATA%\Packages\Bonifatus.BoniDMS_d1qeh94jwjyq6`. Windows deletes it when you uninstall the app.
  - Version from the installer: `%APPDATA%\BoniDMS`. It stays when you uninstall; delete the folder to remove it.
- Backups are written only to the folder you choose, encrypted.

## When readable copies are made

With a normal folder your documents are readable files all the time. With the encrypted vault, only when you ask for them: when you export documents, and when you open one in another program. Those temporary copies are deleted when BoniDMS locks, quits or starts again. The other program may keep its own copies or history.

## Internet

BoniDMS makes no network connections. If you installed it from the Microsoft Store, Microsoft may process installation and crash information under the [Microsoft privacy statement](https://privacy.microsoft.com/privacystatement).

## Children

BoniDMS collects no data from anyone, including children.

## Contact

Questions: open an issue at <https://github.com/botwa2000/bonifatus-dms/issues>, without private details, or report a security problem privately through the Security tab there.
