// Every text in the source exists in every language, with the same placeholders and markup.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { L, pieces } from '../../src/renderer/js/i18n.js';

const require = createRequire(import.meta.url);
const cfg = require('../../src/config/app.json');
const { scan } = require('../../scripts/i18n-scan.js');
const i18n = require('../../src/main/i18n.js');
const { texts, loose } = scan(pieces);
const marks = (s) => [...s.matchAll(/\{\w+\}|<\/?\w+>/g)].map((m) => m[0]).sort().join();

test('no text bypasses the translation', () => assert.deepEqual(loose, []));
for (const { id } of cfg.languages.filter((l) => l.id !== 'en')) {
  test(`${id}: complete, nothing left over, same placeholders`, () => {
    const dict = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../src/locales', `${id}.json`), 'utf8'));
    assert.deepEqual([...texts.keys()].filter((k) => !(k in dict)), [], 'missing (npm run i18n shows where)');
    assert.deepEqual(Object.keys(dict).filter((k) => !texts.has(k)), [], 'not used any more');
    for (const [k, v] of Object.entries(dict)) {
      if (k.startsWith('#')) assert.deepEqual(Object.keys(v).sort(), [...new Intl.PluralRules(id).resolvedOptions().pluralCategories].filter((c) => c !== 'many' || ['ru', 'uk'].includes(id)).sort(), k);
      else {
        assert.ok(v.trim(), k);
        assert.equal(marks(v), marks(k), k);
        assert.ok(!/<(?!\/?(?:b|kbd|br|code)>)/.test(v), `only simple markup: ${k}`);
      }
    }
  });
}
test('markup templates: text is cut out, values are not', () => {
  const keys = (s, ...v) => (void v, pieces(s).filter((p) => p.key).map((p) => p.key));
  assert.deepEqual(keys`<button title="Close ${1}">${'icon'}Close</button><b>${'name'}</b>`, ['Close {0}', 'Close']);
  assert.deepEqual(keys`<p>Press <kbd>F1</kbd> now.</p>`, ['Press <kbd>F1</kbd> now.']);
  assert.equal(L`<p class="${'a'}">Hello ${'<i>x</i>'}</p>`, '<p class="a">Hello <i>x</i></p>');
});
test('main process: languages, numbers, messages with names', () => {
  assert.equal(i18n.setLanguage('xx', 'de-AT'), 'de');
  assert.equal(i18n.tn(1, 'document'), '1 Dokument');
  assert.equal(i18n.tn(2, 'document'), '2 Dokumente');
  assert.equal(i18n.say('The backup is incomplete: “Strom {x}” is missing.'), 'Die Sicherung ist unvollständig: „Strom {x}“ fehlt.');
  assert.equal(i18n.setLanguage('ru'), 'ru');
  assert.deepEqual([1, 3, 5, 21].map((n) => i18n.tn(n, 'document')), ['1 документ', '3 документа', '5 документов', '21 документ']);
  assert.equal(i18n.setLanguage('nl'), 'en');
  assert.equal(i18n.tn(2, 'category'), '2 categories');
});
