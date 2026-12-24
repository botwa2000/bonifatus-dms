// Help: what BoniDMS does, how it keeps documents safe, a short guide, search and keys.
import { $, esc, fillIcons } from './util.js';
import { icon } from './icons.js';
import { L, t } from './i18n.js';
import { introduce } from './slides.js';

const page = $('#view-page');
const card = (title, ic, body) => L`<section class="info-card help">${title ? `<h2>${icon(ic, 18)}${esc(t(title))}</h2>` : ''}${body}</section>`;
const kbd = (k) => k.split('+').map((p) => `<kbd>${esc(t(p))}</kbd>`).join('+');

const STEPS = [
  ['Add documents', 'Drag files or whole folders into the window, click <b>Add documents</b>, or press <kbd>Ctrl</kbd>+<kbd>V</kbd> to paste. PDFs, photos, scans, Word, Excel and e-mails (.eml) all work. Under <b>Settings → Adding documents</b> you can watch a folder, for example where your scanner saves.'],
  ['Check the Inbox', 'BoniDMS reads each new document, even scans, and fills in sender, date, category, amount and due date. Look them over in the <b>Inbox</b>, correct what is wrong and click <b>File it</b>. BoniDMS learns from your corrections.'],
  ['Find anything', 'Type in the search box at the top (<kbd>Ctrl</kbd>+<kbd>K</kbd>). Words are found inside the documents too, and marked on the page. Save searches you use often.'],
  ['Keep order', 'A document can be in several categories, for example Invoice, Tax and Real estate: open it and add them under <b>Also in these categories</b>. The first field is the main category; it decides the file name and the folder. Use categories, correspondents and tags, or let <b>Rules</b> do it: “when the text contains … then file it here”. Star important papers as favorites.'],
  ['One folder for each car, flat or job', 'In the encrypted vault folders can contain folders: <b>Cars</b> with one for each car, <b>Homes</b> with one for each flat. Click <b>Add documents → A whole folder…</b> and choose your main folder: its subfolders are created too. By hand: right-click a folder, then <b>New subfolder…</b>. A main folder shows everything below it.'],
  ['Decide where files go', 'Under <b>Settings → Where documents are kept</b> choose the encrypted vault or a normal folder. In a normal folder every category has its own subfolder and files can be named by a pattern. Edit names, codes and recognition words under <b>Categories</b>.'],
  ['Never miss a date', '<b>Due dates</b> lists bills and deadlines. <b>Amounts</b> adds up what you paid per year, sender or category.'],
  ['Make a backup', 'Choose a backup folder on another drive under <b>Settings → Backup</b>. Backups are encrypted and made automatically.'],
];

const SEARCH = [
  ['rech tele', 'all words; beginnings are enough'],
  ['"final notice"', 'exact phrase'],
  ['insurance -car', 'without a word'],
  ['from:telekom', 'by correspondent'],
  ['category:invoice', 'by category'],
  ['category:invoice category:tax', 'in both categories'],
  ['tag:tax folder:home', 'by tag or folder'],
  ['after:2025 before:2025-06', 'by document date'],
  ['amount:>100', 'by amount'],
  ['is:due is:overdue is:favorite is:inbox', 'by state'],
];

const KEYS = [
  ['Ctrl+K', 'Search'], ['Ctrl+O', 'Add files'], ['Ctrl+V', 'Add from the clipboard'], ['Ctrl+L', 'Lock now'],
  ['Ctrl+A', 'Select all in a list'], ['Del', 'Move to the trash'], ['Alt+← / Alt+→', 'Previous / next document'],
  ['F', 'Favorite (in a document)'], ['Ctrl+P', 'Print'], ['Esc', 'Close the document'], ['F1', 'This help'],
];

export function help(app) {
  page.innerHTML = L`<div class="page-head"><h1>Help</h1><span class="muted small">BoniDMS ${esc(app.config.version)}</span><div class="acts"><button class="btn-outline" id="h-intro">${icon('open', 16)}Show the introduction</button></div></div>
    ${card('', 'info', L`<p class="lead">BoniDMS keeps your letters, bills, contracts and scans in order on this PC. It reads them, suggests category, name and details, and finds any of them again in a moment. It never goes online: no account, no cloud, no tracking.</p>`)}
    ${card('Getting started', 'inbox', L`<ol class="steps">${STEPS.map(([title, d]) => `<li><b>${esc(t(title))}</b><span>${t(d)}</span></li>`).join('')}</ol>`)}
    ${card('How your documents are protected', 'shield', L`<ul class="plain">
      ${app.inFolder() ? L`<li><b>Normal folder.</b> Your documents are ordinary files in <span class="mono">${esc(app.config.folderRoot)}</span>. They are not encrypted: whoever can open this folder can read them. The index with texts and details, older versions and the trash are encrypted.</li>` : L`<li><b>Encrypted.</b> Documents, their text and even their names are encrypted with AES-256 in the vault folder <span class="mono">${esc(app.config.dir)}</span>.</li>`}
      ${app.config.protection === 'none' ? L`<li><b>No protection.</b> BoniDMS opens by itself for your Windows account. You can add a password or fingerprint in Settings → Security.</li>` : L`<li><b>Locks itself</b> when you are away, when Windows locks, and with <kbd>Ctrl</kbd>+<kbd>L</kbd>.</li>`}
      <li><b>Recovery key.</b> It opens BoniDMS if you forget the password or move to a new PC. Nobody can replace it, not even the maker of BoniDMS, so keep it outside this PC.</li>
      <li><b>Opened safely.</b> Documents are read in a sealed-off part of the program that cannot reach your files or the internet.</li>
      <li><b>Never locked in.</b> Export everything as normal files and folders at any time (Settings → Backup).</li></ul>`)}
    ${card('Search', 'search', L`<table class="help-table">${SEARCH.map(([q, d]) => `<tr><td><code>${esc(q)}</code></td><td>${esc(t(d))}</td></tr>`).join('')}</table>`)}
    ${card('Keys', 'grid', L`<table class="help-table">${KEYS.map(([k, d]) => `<tr><td>${k.split(' / ').map(kbd).join(' / ')}</td><td>${esc(t(d))}</td></tr>`).join('')}</table>`)}
    ${card('If something goes wrong', 'key', L`<ul class="plain">
      <li><b>Forgot the password?</b> Lock BoniDMS, click <b>Forgot password?</b> and enter your recovery key.</li>
      <li><b>New PC or broken disk?</b> Install BoniDMS, click <b>I have a backup</b> and choose your backup folder.</li>
      <li><b>Uninstalling</b> removes only the program. Your vault folder stays.</li>
      <li><b>Questions or problems:</b> <span class="mono">${esc(app.config.supportUrl)}</span></li></ul>`)}`;
  fillIcons(page);
  page.onclick = (e) => e.target.closest('#h-intro') && introduce(true);
}
