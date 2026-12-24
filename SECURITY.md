# BoniDMS security

BoniDMS keeps the most private papers people have, and it opens files it did not create. This document lists the threats we considered, what BoniDMS does about each one, and what it cannot do. No program is impossible to attack, so the limits at the end matter as much as the table.

Report security problems privately through GitHub's **Report a vulnerability** (Security tab). Please don't open a public issue.

## What you choose

| | Encrypted vault | Normal folder |
|---|---|---|
| Current documents | encrypted, random file names | **ordinary readable files**; anyone who can use this Windows account or the folder can read them, even if BoniDMS has a password. A synchronised folder (OneDrive …) sends copies to that service |
| Index with text, notes, amounts; older versions; trash; backups | encrypted | encrypted |

| Protection | How the key is kept |
|---|---|
| Fingerprint and password | wrapped twice: with the password, and with a signature of this PC's TPM |
| Password only | wrapped with the password (below) |
| Fingerprint only (Windows Hello) | wrapped with a signature of this PC's TPM; no password exists |
| None | wrapped by Windows for this Windows account (DPAPI). Protects a stolen disk or a copied vault, not against anybody or any program using this account |

Each choice with less protection needs an explicit confirmation of its risks, checked again in the main process. A recovery key is always created. The choice is part of the setup; a vault from an older version gets it right after the next unlock, and the lock screen and Settings lead to it at any time, always after the current proof. Someone without password and recovery key can only start a new vault: the old one is moved aside, still encrypted. The threat table below describes the encrypted vault with a password; the rows that say "encrypted" do not apply to current documents in a normal folder.

## Design in short

- **Keys**: master password → scrypt (N=2¹⁷, r=8, p=1, 128 MB per guess) → unwraps a random 256-bit master key. A 150-bit random recovery key is a second, independent way to unwrap it. HKDF-SHA256 derives separate keys for files, index and activity log.
- **Windows Hello** (optional): turning it on asks for the master password, then Windows creates an RSA key in this PC's TPM. BoniDMS has Windows sign a random challenge with it; HKDF-SHA256 of the signature wraps the master key. The wrapped key and the challenge stay on this PC (settings file), never in the vault or its backups, and only that TPM, after fingerprint, face or Windows PIN, can produce the signature again. Each time it is turned on a new key is made, and the old one is deleted only after the new one is confirmed and saved, so cancelling never locks anyone out. The master password is still asked every 14 days (`hello.passwordEveryDays`), so it is not forgotten. The small helper that talks to Windows Hello (`native/hello/BoniDMSHello.cs`) is built from source with the C# compiler that ships with Windows.
- **Documents**: AES-256-GCM in 1 MB pieces, a new random key for every file. Each piece is bound to its file, position and end, so changed, cut, reordered or swapped files are detected.
- **Index** (titles, text, previews, notes, settings, log): SQLCipher 4 format, AES-256 with an HMAC on every page.
- **While locked**, BoniDMS holds no key, no open database and no document processor, and the window is reloaded.
- **Documents are parsed only in hidden, sandboxed processes** that have no Node.js, no network, no access to the vault and no way to ask for another document. The window you see only gets finished page pictures and plain text.

## Threats and countermeasures

| # | Threat | What BoniDMS does |
|---|---|---|
| 1 | **Stolen PC, disk or backup** | Everything is encrypted as above; file names on disk are random. The tests search the whole data folder for known words, open and locked. Guessing the password costs about a second and 128 MB per try even outside BoniDMS; inside, there are growing delays after 3 wrong tries. The header cannot be changed to cheaper settings. |
| 2 | **Someone at your unlocked PC** | Locks after 10 minutes (adjustable), with Windows, and on sleep. On request (Settings → Security, off by default) the window is black in screenshots, screen sharing and Windows Recall. "Export everything" and key changes ask for the password again. Notifications show only a number. |
| 3 | **Malicious PDF, image, Office file or mail** using a bug in a parser | Parsed only in the sandboxed processor (pdf.js without eval, pictures by Chromium, Office and mail by small JavaScript readers, OCR in WebAssembly). Its process is replaced regularly and after every error, has a time limit, and its answers are checked for type, size and range. Macros, scripts, links and remote pictures are never run or loaded. |
| 4 | **Zip, pixel and entity bombs** | Limits on unpacked size, entries, pixels (checked before decoding), pages and text. XML entities are not expanded. |
| 5 | **Script injection** through names, mails or document text | All text is escaped, and a strict Content-Security-Policy allows only BoniDMS's own script files. The window has no Node.js and one narrow function. |
| 6 | **Abusing the main process** | Every request checks the sender and validates each argument; all database access is parameterised. Folders for backups and watching can only be chosen in the Windows dialog. While locked, requests are refused. |
| 7 | **Reading other files** through built-in addresses | Pages come from `app://docubot`, limited to the program's own folder. Pictures come from `dv://` by number only. `file://` is blocked. |
| 8 | **Sending data away** | No feature uses the network. Every request other than `app:` and `dv:` is cancelled, navigation, pop-ups, downloads and all permissions are refused, and a dead proxy is the second barrier. There is no telemetry and no update check. |
| 9 | **Programs disguised as documents** | Only document types are accepted, never programs, scripts or shortcuts. Content that starts like a program is refused. When a document is opened in another program, the copy always gets its checked file ending, however long or tricky the name is, and is marked as coming from the internet so that Office opens it in Protected View. |
| 10 | **Readable leftovers** | Plain text is never written to disk, except when you export or use "Open in app". Those temporary copies are deleted when BoniDMS locks, quits and starts. Deleted documents are overwritten before removal. No disk cache, no crash dumps. Error messages are stripped of names before they reach the log. |
| 11 | **Network paths** that make Windows send your login (NTLM leaks) | Network paths dropped or sent to the window are refused; links and junctions are not followed. |
| 12 | **Changed program files** | Electron fuses: no Node.js mode, no `NODE_OPTIONS`, no debugger, only the integrity-checked archive is loaded. The single file outside it, the database driver, has its SHA-256 pinned inside. After each installation all files are compared with the build's manifest. |
| 13 | **Unnoticed manipulation** | Damaged or exchanged documents fail to decrypt. "Check the vault" reads everything back. The activity log is an HMAC chain, so changed or removed entries show. |
| 14 | **Losing data** (broken disk, ransomware, mistakes) | Incremental encrypted backups with up to 90 restore points, copies verified after writing. A restore is fully checked before it replaces anything, and the old vault is kept. Trash, versions and deletion protection. |
| 15 | **Supply chain** | One runtime dependency. Exact versions from the lockfile, no install scripts of dependencies, the driver's hash pinned, build actions pinned to commits, read-only tokens, and checksums and build attestation for releases. |

## Tests

- `npm test`: encryption at all piece boundaries, every kind of manipulation, key handling, validators, rules, backup, loss and restore.
- `npm run test:security`: hostile files (scripts, entity, zip and pixel bombs, noise in 9 formats, disguised programs, junctions), hostile names in every field, malformed requests, address tricks, network attempts against a local listener, and searches of the disk for plain text.
- `npm run test:protect`: every protection at setup, after unlocking an older vault, from the lock screen and in Settings; cancelled fingerprint, lost Windows key, password due, lost password.
- `npm run test:folder`: both kinds of storage and moving between them, outside changes, name patterns, every protection choice with its confirmation, every language.
- `npm run test:release`: the finished exe: fuses in effect, no debugger, changed archive refused, changed files noticed.
- `test/install-test.js`: real installation, update over an old version, uninstall.
- `test/store-test.mjs` (build server): the Microsoft Store package installed as Windows does it, inside the app container: program files verified, vault found outside the package, uninstall removes only the app's own settings and leaves every document untouched.

## What BoniDMS cannot do

- **Protect files in a normal folder.** They are as private as any other file on the PC. Changing to the vault encrypts them and removes the readable files, but SSDs, file history and cloud services may keep old copies.
- **Protect you without protection.** Without password or Windows Hello, whoever uses your Windows account can open BoniDMS.
- **Malware that runs as you** while BoniDMS is open can read what you see, log your password or copy the memory. No desktop app can prevent that. Keep Windows updated and lock BoniDMS when you don't need it.
- **Weak passwords.** Encryption is as strong as your master password. BoniDMS can suggest a random one (about 145 bits) to keep in a password manager; otherwise use four or five random words. A suggested password copied with its Copy button is taken off the clipboard again after 30 seconds (`crypto.clipboardClearSeconds`); text fields never offer to copy a password out.
- **Windows Hello accepts the Windows PIN** as well as a fingerprint or face; that is Windows's rule, not BoniDMS's. The TPM blocks PIN guessing after a few tries, but someone who knows your Windows PIN can unlock BoniDMS on this PC while Windows Hello is on.
- **Lost password and lost recovery key** mean lost documents. There is no back door.
- **Memory**: keys are wiped when locking, but JavaScript cannot guarantee that copies of passwords or text are erased at once, and Windows may write memory to the page file or the hibernation file. Turn on BitLocker or Windows device encryption.
- **Overwriting on SSDs** is not reliable, because the drive moves data around. Deleted documents were encrypted anyway. The same is not true for exported or temporarily opened copies.
- **Other programs** you open a document with may keep their own copies, history and caches.
- **Old backups** keep opening with the password they were made with, and still contain documents you deleted later, until they are replaced.
- **The installer is not signed**, so Windows warns. Signing needs a certificate in your name, for example [Azure Trusted Signing](https://learn.microsoft.com/azure/trusted-signing/). Until then, compare the checksum, or use the Microsoft Store version, which Microsoft signs.
- **No external audit** has taken place.
