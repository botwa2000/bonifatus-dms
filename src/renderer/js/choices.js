// The two choices of the setup that can be changed later in Settings: where documents are kept, and
// how BoniDMS is protected.
import { $, $$, attempt, call, esc } from './util.js';
import { icon } from './icons.js';
import { L, t } from './i18n.js';

export const card = (name, value, checked, ic, title, text, off = false) => `<label class="choice${off ? ' off' : ''}"><input type="radio" name="${name}" value="${value}" ${checked ? 'checked' : ''} ${off ? 'disabled' : ''}>${icon(ic, 22)}<span><b>${esc(t(title))}</b><span>${esc(t(text))}</span></span></label>`;
const option = (v, now, label) => `<option value="${v}" ${v === now ? 'selected' : ''}>${esc(t(label))}</option>`;

export const storageCards = (now) => card('storage', 'vault', now === 'vault', 'lock', 'Encrypted vault', 'BoniDMS keeps the documents encrypted. Only BoniDMS can open them. The safest choice for private papers.')
  + card('storage', 'folder', now === 'folder', 'folder', 'Normal folder', 'Documents are ordinary files, sorted into a folder for each category. You can also open them in Explorer and in other programs.');

/** @param o { folderRoot, importMode, naming, namePattern } @param ask whether the risk has to be accepted now */
export const folderForm = (o, ask) => L`<div class="field"><span>Folder for your documents</span><div class="pick"><span class="mono" id="s-root">${esc(o.folderRoot)}</span><button type="button" class="btn-outline btn-sm" id="s-pick">Change…</button></div></div>
  ${modeField(o)}
  <label class="field"><span>File names</span><select id="s-naming">${option('pattern', o.naming, 'By a pattern, for example category code, date and name')}${option('original', o.naming, 'Keep the original names')}</select></label>
  <label class="field" id="s-pattern-box"><span>Pattern</span><input id="s-pattern" maxlength="120" value="${esc(o.namePattern)}" spellcheck="false" autocomplete="off"></label>
  <div class="chips" id="s-parts">${[['code', 'Category code'], ['date', 'Date'], ['name', 'Name'], ['category', 'Category'], ['correspondent', 'Correspondent'], ['year', 'Year'], ['ref', 'Reference number']].map(([k, l]) => `<button type="button" class="chip" data-part="{${k}}">+ ${esc(t(l))}</button>`).join('')}</div>
  <p class="muted small">Example: <span class="mono" id="s-example"></span></p>
  ${ask ? L`<div class="warn"><b>Good to know:</b> files in a normal folder are not encrypted. Anyone who can use this PC or this folder can read them, even if BoniDMS itself has a password. If the folder is synchronised (OneDrive, Dropbox …), copies go to that service.</div>
  <label class="check"><input type="checkbox" id="s-accept" required><span>I understand this and want to use a normal folder.</span></label>` : ''}`;
export const modeField = (o) => L`<label class="field"><span>When you add documents</span><select id="s-mode">${option('copy', o.importMode, 'Copy them, the originals stay where they are')}${option('move', o.importMode, 'Move them, the originals go to the Recycle Bin')}</select></label>`;

export function wireFolder(box) {
  const example = async () => {
    const naming = $('#s-naming', box).value;
    const off = naming !== 'pattern';
    $('#s-pattern-box', box).hidden = off;
    $('#s-parts', box).hidden = off;
    const out = $('#s-example', box);
    try {
      out.textContent = await call('storage:example', { naming, ...(off ? {} : { namePattern: $('#s-pattern', box).value }) });
      out.classList.remove('danger-text');
    } catch (e) {
      out.textContent = e.message;
      out.classList.add('danger-text');
    }
  };
  $('#s-naming', box).onchange = example;
  const p = $('#s-pattern', box);
  p.oninput = example;
  $('#s-parts', box).onclick = (e) => {
    const part = e.target.closest('[data-part]')?.dataset.part;
    if (!part) return;
    p.setRangeText(part, p.selectionStart, p.selectionEnd, 'end');
    p.focus();
    example();
  };
  $('#s-pick', box).onclick = async () => {
    const dir = await attempt(() => call('storage:pickRoot'));
    if (dir) $('#s-root', box).textContent = dir;
  };
  example();
}
export const readFolder = (box) => ({ importMode: $('#s-mode', box).value, naming: $('#s-naming', box).value, namePattern: $('#s-pattern', box).value.trim(), acceptReadable: $('#s-accept', box)?.checked ?? false });

export const protectCards = (now, hello) => card('protect', 'password', now === 'password', 'key', 'Password', 'You enter it when BoniDMS starts. With Windows Hello you can also use your fingerprint or face afterwards.')
  + card('protect', 'hello', now === 'hello', 'fingerprint', 'Fingerprint, face or Windows PIN', hello ? 'Windows Hello opens BoniDMS on this PC. There is no password to remember.' : 'Not available: set up Windows Hello in Windows Settings → Accounts → Sign-in options.', !hello)
  + card('protect', 'none', now === 'none', 'eye', 'No protection', 'BoniDMS opens by itself for your Windows account.');
export const openRisks = () => L`<div class="warn"><b>Please consider:</b><ul>
    <li>Anyone who sits at this PC while you are signed in to Windows can open BoniDMS and read, change or delete everything in it.</li>
    <li>Programs that run in your Windows account, also harmful ones, can get at your documents more easily.</li>
    <li>BoniDMS never locks itself.</li></ul></div>
  <label class="check"><input type="checkbox" id="p-accept"><span>I understand these risks and accept them.</span></label>`;

/** Shows only the parts that belong to the chosen card: [data-for="value"]. */
export function follow(box, name) {
  const run = () => {
    const now = $(`input[name=${name}]:checked`, box)?.value;
    for (const el of $$('[data-for]', box)) {
      el.hidden = el.dataset.for !== now;
      for (const f of $$('input', el)) f.disabled = el.hidden;
    }
  };
  for (const r of $$(`input[name=${name}]`, box)) r.addEventListener('change', run);
  run();
}
export const chosen = (box, name) => $(`input[name=${name}]:checked`, box)?.value;
