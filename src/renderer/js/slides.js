// The five slides that introduce BoniDMS.
import { call, toast } from './util.js';
import { lang, languages, t } from './i18n.js';
import { showIntro } from './intro.js';

const A = 'var(--accent)';
const S = 'var(--surface)';
const G = 'var(--line-strong)';
const T = 'var(--tile-bg)';
const svg = (body) => `<svg viewBox="0 0 320 240" aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const line = (x, y, w, c = G) => `<path d="M${x} ${y}h${w}" stroke="${c}" stroke-width="6"/>`;
const sheet = (x, y, w, h, turn = 0, inner = '') => `<g transform="translate(${x} ${y}) rotate(${turn})"><rect width="${w}" height="${h}" rx="8" fill="${S}" stroke="${G}" stroke-width="2"/>${inner}</g>`;
const folder = (x, y, c, label) => `<g transform="translate(${x} ${y})"><path d="M0 10a8 8 0 0 1 8-8h22l8 10h38a8 8 0 0 1 8 8v36a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8z" fill="${c}"/><text x="42" y="46" text-anchor="middle" font-size="17" font-weight="700" fill="#fff" stroke="none">${label}</text></g>`;
const tick = (x, y) => `<circle cx="${x}" cy="${y}" r="13" fill="${A}"/><path d="M${x - 6} ${y}l4 5 8-9" stroke="#fff" stroke-width="3"/>`;

const ART = {
  welcome: svg(`${sheet(38, 52, 92, 122, -12, line(16, 26, 50) + line(16, 46, 60) + line(16, 66, 40))}${sheet(196, 34, 92, 122, 10, `<rect x="16" y="18" width="60" height="42" rx="4" fill="${T}"/>${line(16, 80, 60)}${line(16, 98, 36)}`)}
    <path d="M70 132h180v64a14 14 0 0 1-14 14H84a14 14 0 0 1-14-14z" fill="${A}"/><path d="M70 132l18-26h144l18 26" stroke="${A}" stroke-width="5" fill="${S}"/>${sheet(112, 60, 96, 74, 0, line(16, 22, 64, A) + line(16, 42, 50))}<rect x="128" y="156" width="64" height="26" rx="8" fill="${S}"/>`),
  read: svg(`${sheet(24, 26, 128, 176, 0, line(18, 32, 58, A) + line(18, 58, 90) + line(18, 78, 80) + line(18, 98, 90) + line(18, 128, 40) + line(74, 128, 34, A))}<path d="M12 112h152" stroke="${A}" stroke-width="4" stroke-dasharray="2 9"/><path d="M174 112h26m-9-9l9 9-9 9" stroke="${A}" stroke-width="5"/>
    ${[52, 98, 144].map((y, i) => `<rect x="212" y="${y}" width="92" height="34" rx="10" fill="${S}" stroke="${G}" stroke-width="2"/>${line(226, y + 17, [44, 32, 50][i], i === 1 ? A : G)}${tick(302, y + 2)}`).join('')}`),
  order: svg(`${sheet(110, 14, 100, 66, 0, line(16, 24, 56, A) + line(16, 42, 66))}<path d="M160 88v22M160 110H66v18M160 110v18M160 110h94v18" stroke="${G}" stroke-width="4"/>
    ${folder(24, 136, A, 'INV')}${folder(118, 136, '#0F9D76', 'CON')}${folder(212, 136, '#B7791F', 'TAX')}<rect x="56" y="210" width="208" height="24" rx="8" fill="${S}" stroke="${G}" stroke-width="2"/><text x="160" y="227" text-anchor="middle" font-size="12.5" font-family="Consolas, monospace" fill="var(--text)" stroke="none">INV_2026-03-14_….pdf</text>`),
  privacy: svg(`<rect x="60" y="34" width="200" height="132" rx="12" fill="${S}" stroke="${G}" stroke-width="3"/><path d="M40 190h240l-14 18H54z" fill="${G}"/><path d="M160 54l40 14v28c0 26-18 42-40 48-22-6-40-22-40-48V68z" fill="${A}"/><path d="M143 98l12 13 23-26" stroke="#fff" stroke-width="7"/>
    <g transform="translate(242 6)"><path d="M18 40a13 13 0 0 1 2-26 18 18 0 0 1 34 5 11 11 0 0 1-1 21z" fill="${T}" stroke="${G}" stroke-width="2"/><path d="M12 48L62 4" stroke="var(--danger)" stroke-width="5"/></g>`),
  protect: svg(`<g transform="translate(34 56)"><rect width="76" height="108" rx="14" fill="${S}" stroke="${G}" stroke-width="2"/><rect x="20" y="48" width="36" height="28" rx="6" fill="${A}"/><path d="M27 48v-9a11 11 0 0 1 22 0v9" stroke="${A}" stroke-width="5"/></g>
    <g transform="translate(122 40)"><rect width="76" height="124" rx="14" fill="${S}" stroke="${A}" stroke-width="3"/><g stroke="${A}" stroke-width="4"><path d="M22 72V60a16 16 0 0 1 32 0v14"/><path d="M30 82V61a8 8 0 0 1 16 0v18c0 6-2 9-4 12"/><path d="M38 62v18"/></g></g>
    <g transform="translate(210 56)"><rect width="76" height="108" rx="14" fill="${S}" stroke="${G}" stroke-width="2"/><rect x="20" y="48" width="36" height="28" rx="6" fill="${G}"/><path d="M27 48v-9a11 11 0 0 1 21-5" stroke="${G}" stroke-width="5"/></g>${line(60, 200, 200)}${tick(160, 200)}`),
};

const slides = () => [
  { art: ART.welcome, title: t('All your papers in one place'), text: t('BoniDMS keeps your letters, bills, contracts and scans in order and finds any of them again in a moment.'),
    points: [t('Drag in files, paste them, or let BoniDMS watch your scanner’s folder'), t('PDFs, photos, scans, Word, Excel and e-mails'), t('Search finds words inside the documents too')] },
  { art: ART.read, title: t('It reads your documents for you'), text: t('Text recognition works on scans and photos as well. BoniDMS suggests category, name, date, sender and amount.'),
    points: [t('You check the suggestions in the Inbox and change what you like'), t('It learns from your corrections'), t('Due dates and amounts are kept in view')] },
  { art: ART.order, title: t('Filed the way you want'), text: t('Keep documents in an encrypted vault, or as normal files in a folder of your choice. You can switch at any time.'),
    points: [t('Categories you can edit, each with its own short code'), t('Keep the original names, or use a pattern such as code, date and name'), t('Copy the originals or move them')] },
  { art: ART.privacy, title: t('Your data stays with you'), text: t('Everything happens on this PC, also the text recognition. BoniDMS works without internet and never sends anything.'),
    points: [t('No account, no cloud, no tracking, no advertising'), t('Nobody else sees your documents, not even the maker of BoniDMS'), t('Export everything at any time')] },
  { art: ART.protect, title: t('You decide how it is protected'), text: t('Choose a password, your fingerprint or face, or no protection if only you use this PC.'),
    points: [t('A recovery key brings you back in if you forget the password'), t('Encrypted backups to another drive'), t('You can change your choice in Settings')] },
];

/** `again` is true when opened from Help. */
export async function introduce(again = false) {
  const state = await call('intro:get');
  if (!again && !state.show) return;
  const r = await showIntro({
    slides: slides(), name: 'BoniDMS', languages, lang, hidden: state.hidden,
    labels: { skip: t('Skip'), back: t('Back'), next: t('Next'), start: t(again ? 'Close' : 'Get started'), hide: t('Don’t show this again'), language: t('Language') },
    onLanguage: again ? null : (id) => call('i18n:set', id, true).catch((e) => toast(e.message)),
  });
  if (r.hidden !== state.hidden) await call('intro:hide', r.hidden).catch(() => {});
}
