// Help: what BoniDMS does, how it keeps documents safe, a short guide, search and keys.
import { $, esc, fillIcons } from './util.js';
import { icon } from './icons.js';

const page = $('#view-page');
const card = (title, ic, body) => `<section class="info-card help">${title ? `<h2>${icon(ic, 18)}${esc(title)}</h2>` : ''}${body}</section>`;
const kbd = (k) => k.split('+').map((p) => `<kbd>${esc(p)}</kbd>`).join('+');

const STEPS = [
  ['Add documents', 'Drag files or whole folders into the window, click <b>Add documents</b>, or press <kbd>Ctrl</kbd>+<kbd>V</kbd> to paste. PDFs, photos, scans, Word, Excel and e-mails (.eml) all work. Under <b>Settings → Adding documents</b> you can watch a folder, for example where your scanner saves.'],
  ['Check the Inbox', 'BoniDMS reads each new document, even scans, and fills in sender, date, type, amount and due date. Look them over in the <b>Inbox</b>, correct what is wrong and click <b>File</b>. BoniDMS learns from your corrections.'],
  ['Find anything', 'Type in the search box at the top (<kbd>Ctrl</kbd>+<kbd>K</kbd>). Words are found inside the documents too, and marked on the page. Save searches you use often.'],
  ['Keep order', 'Use correspondents, types, tags and folders, or let <b>Rules</b> do it: “when the text contains … then file it here”. Star important papers as favorites.'],
  ['Never miss a date', '<b>Due dates</b> lists bills and deadlines. <b>Amounts</b> adds up what you paid per year, sender or type.'],
  ['Make a backup', 'Choose a backup folder on another drive under <b>Settings → Backup</b>. Backups are encrypted and made automatically.'],
];

const SEARCH = [
  ['rech tele', 'all words; beginnings are enough'],
  ['"final notice"', 'exact phrase'],
  ['insurance -car', 'without a word'],
  ['from:telekom', 'by correspondent'],
  ['type:invoice', 'by document type'],
  ['tag:tax folder:home', 'by tag or folder'],
  ['after:2025 before:2025-06', 'by document date'],
  ['amount:>100', 'by amount'],
  ['is:due is:overdue is:favorite is:inbox', 'by state'],
];

const KEYS = [
  ['Ctrl+K', 'Search'], ['Ctrl+O', 'Add files'], ['Ctrl+V', 'Add from the clipboard'], ['Ctrl+L', 'Lock now'],
  ['Ctrl+A', 'Select all in a list'], ['Delete', 'Move to the trash'], ['Alt+← / Alt+→', 'Previous / next document'],
  ['F', 'Favorite (in a document)'], ['Ctrl+P', 'Print'], ['Esc', 'Close the document'], ['F1', 'This help'],
];

export function help(app) {
  page.innerHTML = `<div class="page-head"><h1>Help</h1><span class="muted small">BoniDMS ${esc(app.config.version)}</span></div>
    ${card('', 'info', `<p class="lead">BoniDMS keeps your letters, bills, contracts and scans in one encrypted archive on this PC. It reads them, fills in the details and finds any of them again in a moment. It never goes online: no account, no cloud, no tracking.</p>`)}
    ${card('Getting started', 'inbox', `<ol class="steps">${STEPS.map(([t, d]) => `<li><b>${esc(t)}</b><span>${d}</span></li>`).join('')}</ol>`)}
    ${card('How your documents are protected', 'shield', `<ul class="plain">
      <li><b>Encrypted.</b> Documents, their text and even their names are encrypted with AES-256 in the vault folder <span class="mono">${esc(app.config.dir)}</span>.</li>
      <li><b>Master password and recovery key.</b> Only they open the vault. Nobody can reset them, not even the maker of BoniDMS, so keep the recovery key outside this PC.</li>
      <li><b>Locks itself</b> when you are away, when Windows locks, and with <kbd>Ctrl</kbd>+<kbd>L</kbd>. On PCs with Windows Hello you can unlock with your fingerprint, face or PIN (Settings → Security).</li>
      <li><b>Opened safely.</b> Documents are read in a sealed-off part of the program that cannot reach your files or the internet.</li>
      <li><b>Never locked in.</b> Export everything as normal files and folders at any time (Settings → Backup).</li></ul>`)}
    ${card('Search', 'search', `<table class="help-table">${SEARCH.map(([q, d]) => `<tr><td><code>${esc(q)}</code></td><td>${esc(d)}</td></tr>`).join('')}</table>`)}
    ${card('Keys', 'grid', `<table class="help-table">${KEYS.map(([k, d]) => `<tr><td>${k.split(' / ').map(kbd).join(' / ')}</td><td>${esc(d)}</td></tr>`).join('')}</table>`)}
    ${card('If something goes wrong', 'key', `<ul class="plain">
      <li><b>Forgot the password?</b> Lock BoniDMS, click <b>Forgot password?</b> and enter your recovery key.</li>
      <li><b>New PC or broken disk?</b> Install BoniDMS, click <b>I have a backup</b> and choose your backup folder.</li>
      <li><b>Uninstalling</b> removes only the program. Your vault folder stays.</li>
      <li><b>Questions or problems:</b> <span class="mono">${esc(app.config.supportUrl)}</span></li></ul>`)}`;
  fillIcons(page);
}
