import test from 'node:test';
import assert from 'node:assert/strict';
import { containsLoosely, countTypos, findNames, nearestWord, otherSpelling, splitsOf, squash, typosAllowed } from './fuzzy';

test('spaces, dashes, capitals and accents do not make another word', () => {
  assert.equal(squash('Omni-Man'), 'omniman');
  assert.equal(otherSpelling('Why Omni-Man left', 'omniman', true), 'Omni-Man');
  assert.equal(otherSpelling('two Omni Mans', 'omniman', true), 'Omni Man');
  assert.equal(otherSpelling('Omniman wins', 'omni-man', true), 'Omniman');
  assert.equal(otherSpelling('best Pokémon ever', 'pokemon', true), 'Pokemon');
  assert.equal(otherSpelling('my Wi-Fi is down', 'wifi', true), 'Wi-Fi');
});

test('letters that only happen to follow each other are not the word', () => {
  assert.equal(otherSpelling('this is land we own', 'island', true), null);
  assert.equal(otherSpelling('this landscape', 'island'), null);
  assert.equal(otherSpelling('Omni-Manual', 'omniman', true), null);
  assert.equal(otherSpelling('a b c', 'abc'), null);
});

test('filtering finds parts of words and other spellings', () => {
  assert.equal(containsLoosely('Modern architecture', 'arch'), true);
  assert.equal(containsLoosely('new omni-man figure', 'omniman'), true);
  assert.equal(containsLoosely('new figure', 'omniman'), false);
});

test('slips', () => {
  assert.equal(countTypos('omnimam', 'omniman', 1), 1);
  assert.equal(countTypos('spdierman', 'spiderman', 2), 1);
  assert.equal(countTypos('house', 'mouse', 0), -1);
  assert.equal(countTypos('keybords', 'mechanicalkeyboards', 1, true), 1);
  assert.deepEqual([4, 5, 8, 9].map(typosAllowed), [0, 1, 1, 2]);
  assert.equal(nearestWord('Omni-Man kills', 'omnimam'), 'Omni Man');
  assert.equal(nearestWord('A mouse', 'house'), null);
  assert.equal(nearestWord('cars', 'cats'), null);
});

test('splitting a word', () => {
  assert.deepEqual(splitsOf('omniman'), ['omn iman', 'omni man']);
  assert.ok(splitsOf('spiderman').includes('spider man'));
  assert.deepEqual(splitsOf('cat'), []);
  assert.deepEqual(splitsOf('c++20'), []);
  assert.ok(!splitsOf('island').includes('is land'));
});

test('names: best first, slips only when nothing is spelled as typed', () => {
  const subs = ['invincible', 'omni_man', 'omnimanfans', 'mechanicalkeyboards', 'opisomniman'];
  const find = (q: string) => findNames(subs, q, (s) => s);
  assert.deepEqual(find('omni man'), ['omni_man', 'omnimanfans', 'opisomniman']);
  assert.deepEqual(find('keybords'), ['mechanicalkeyboards']);
  assert.deepEqual(find('zebra'), []);
  assert.equal(find('').length, subs.length);
});
