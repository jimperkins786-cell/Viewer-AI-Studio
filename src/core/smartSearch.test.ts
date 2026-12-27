import test from 'node:test';
import assert from 'node:assert/strict';
import { addToPool, correctedSearch, countOtherCapitals, matchesExactly, orderCommunities, orderSearch, parseSearch, planSearch, similarWords, spellingsFound, stem, type SearchPool } from './smartSearch';
import type { RedditPost, SubredditAbout } from './types';

let n = 0;
const post = (title: string, over: Partial<RedditPost> = {}): RedditPost =>
  ({ id: String((n += 1)), fullName: `t3_${n}`, title, selftext: '', subreddit: 'x', author: 'a', over18: false, score: 10, numComments: 0, createdUtc: 1, ...over }) as RedditPost;
const poolOf = (...posts: RedditPost[]) => {
  const pool: SearchPool = new Map();
  addToPool(pool, posts, { q: '', sort: 'relevance', t: 'all', trust: 1 });
  return [...pool.values()];
};
const titles = (list: RedditPost[]) => list.map((p) => p.title);

test('reading what was typed', () => {
  const p = parseSearch('red “Dune Art” -toy author:ann flair:"Fan Art" worm,');
  assert.deepEqual(p.words, ['red', 'worm']);
  assert.deepEqual(p.phrases, ['Dune Art']);
  assert.deepEqual(p.excluded, ['toy']);
  assert.deepEqual(p.fields, ['author:ann', 'flair:"Fan Art"']);
  assert.equal(p.custom, false);
  assert.equal(parseSearch('cats OR dogs').custom, true);
  assert.deepEqual(parseSearch('c++ 50% wi-fi "unfinished').words, ['c++', '50%', 'wi-fi', 'unfinished']);
});

test('exact: words as spelled, capitals do not matter', () => {
  const p = parseSearch('doing Laundry');
  assert.equal(matchesExactly(post('DOING laundry again'), p), true);
  assert.equal(matchesExactly(post('Do laundry'), p), false);
  assert.equal(matchesExactly(post('doing', { selftext: 'the laundry' }), p), true);
  assert.equal(matchesExactly(post('undoing laundry'), p), false);
  assert.equal(matchesExactly(post("Dune's art"), parseSearch('dune art')), true);
  const list = poolOf(post('Laundry, doing it'), post('Washing clothes'), post('I did laundry'));
  assert.deepEqual(titles(orderSearch(list, p, { exact: true, sort: 'relevance' })), ['Laundry, doing it']);
});

test('quotes: the same text and the same capitals, in both modes', () => {
  const p = parseSearch('"Dune Art"');
  const list = poolOf(post('My Dune Art'), post('my dune art'), post('Dune Artist'), post('Art of Dune'));
  for (const exact of [true, false]) assert.deepEqual(titles(orderSearch(list, p, { exact, sort: 'relevance' })), ['My Dune Art']);
  assert.equal(countOtherCapitals(list, p), 1);
});

test('similar: other forms and meanings count, but the words themselves come first', () => {
  assert.equal(stem('running'), stem('runs'));
  assert.equal(stem('shoes'), stem('shoe'));
  assert.equal(stem('comics'), stem('comic'));
  assert.ok(similarWords('fixing').includes('repair'));
  const list = poolOf(post('Something else entirely', { score: 90000 }), post('Repair a creaking chair'), post('Fix chair'), post('How to fix a chair'));
  const out = titles(orderSearch(list, parseSearch('fix chair'), { exact: false, sort: 'relevance' }));
  assert.equal(out[0], 'Fix chair');
  assert.equal(out[1], 'How to fix a chair');
  assert.equal(out[2], 'Repair a creaking chair');
});

test('a list by score leaves out what only half fits', () => {
  const list = poolOf(post('blue car', { score: 5 }), post('blue sky', { score: 9000 }), post('Blue cars', { score: 50 }));
  assert.deepEqual(titles(orderSearch(list, parseSearch('blue car'), { exact: false, sort: 'top' })), ['Blue cars', 'blue car']);
});

test('the questions asked', () => {
  const adult = planSearch(parseSearch('dune porn'), { exact: false, sort: 'relevance', t: 'all' }).map((q) => q.q);
  assert.equal(adult[0], 'dune porn');
  assert.ok(adult.includes('title:dune nsfw:yes'));
  const exact = planSearch(parseSearch('dune porn -toy'), { exact: true, sort: 'new', t: 'year' });
  assert.ok(exact.every((q) => q.q.endsWith('-toy') && q.t === 'year' && !q.q.includes('nsfw')));
  assert.ok(exact.some((q) => q.sort === 'new'));
  for (const q of ['x', '"a b"', 'author:ann', 'cats OR dogs', 'dune porn art']) {
    const plan = planSearch(parseSearch(q), { exact: false, sort: 'top', t: 'all' });
    assert.ok(plan.length >= 1 && plan.length <= 9, q);
    assert.ok(plan.every((x) => x.q.length > 0));
  }
});

test('fuzzy: other spellings and slips are found, after what is spelled as typed', () => {
  const list = poolOf(post('Omni-Man kills', { score: 5000 }), post('Omni Man art'), post('omniman figure'), post('Superman'), post('Batman and more'));
  assert.deepEqual(titles(orderSearch(list, parseSearch('omniman'), { exact: false, sort: 'relevance' })).slice(0, 3).sort(), ['Omni Man art', 'Omni-Man kills', 'omniman figure'].sort());
  const typed = titles(orderSearch(list.slice(0, 4), parseSearch('omnimam'), { exact: false, sort: 'top' }));
  assert.equal(typed[0], 'Omni-Man kills');
  assert.deepEqual(titles(orderSearch(list, parseSearch('omniman'), { exact: true, sort: 'relevance' })), ['omniman figure']);
  const joined = poolOf(post('Spiderman suit'), post('A man in a suit'));
  assert.equal(titles(orderSearch(joined, parseSearch('spider man'), { exact: false, sort: 'relevance' }))[0], 'Spiderman suit');
});

test('slips are not forgiven when enough is spelled as typed', () => {
  const houses = Array.from({ length: 8 }, (_, i) => post(`House ${i}`));
  const list = poolOf(...houses, post('Horse'), post('Horse riding'));
  for (const h of list) h.rank = 0.5;
  assert.ok(!titles(orderSearch(list, parseSearch('house'), { exact: false, sort: 'top' })).some((t) => t.startsWith('Horse')));
});

test('fuzzy questions ask for the other spellings, exact ones do not', () => {
  const ask = (q: string, exact = false) => planSearch(parseSearch(q), { exact, sort: 'relevance', t: 'all' }).map((x) => x.q);
  assert.ok(ask('omniman')[1].includes('"omni man"'));
  assert.equal(ask('omni-man')[1], '(omni-man OR omniman)');
  assert.ok(ask('spider man')[1].includes('spiderman'));
  assert.ok(ask('omniman -fight').every((q) => q.endsWith('-fight')));
  assert.ok(ask('omniman', true).every((q) => !q.includes('omni man')));
  for (const q of ['extraordinarily incomprehensible transformation machinery '.repeat(6), 'mechanicalkeyboards switches']) {
    assert.ok(ask(q.trim()).slice(1, 2).every((x) => x.length < 512));
  }
});

test('what was meant is learned from the answers', () => {
  const answers = [post('Omni-Man wins'), post('Omni Man art'), post('Mark')];
  assert.deepEqual(correctedSearch(answers, parseSearch('omnimam fan'))?.words, ['omniman', 'fan']);
  assert.equal(correctedSearch([...answers, post('omnimam')], parseSearch('omnimam')), null);
  assert.deepEqual(spellingsFound(answers, parseSearch('omniman')).sort(), ['omni man', 'omni-man']);
});

test('communities: near names in fuzzy, only the words in exact', () => {
  const sub = (name: string, title = '') => ({ name, title, publicDescription: '', subscribers: 1000 }) as SubredditAbout;
  const subs = [sub('Invincible', 'Omni things'), sub('Omni_man'), sub('keyboards'), sub('MechanicalKeyboards')];
  assert.equal(orderCommunities(subs, parseSearch('omniman'))[0].name, 'Omni_man');
  assert.equal(orderCommunities(subs, parseSearch('mechanicalkeybords'))[0].name, 'MechanicalKeyboards');
  assert.deepEqual(orderCommunities(subs, parseSearch('mechanical'), true).map((s) => s.name), ['MechanicalKeyboards']);
});
