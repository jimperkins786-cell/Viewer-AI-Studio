import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { closeSpelling, searchSettings, type SettingEntry } from './settingsSearch';

const entries: SettingEntry[] = [
  ['Even volume', 'Turns loud clips down and quiet ones up', 'Playback'],
  ['Sticky mute/unmute across videos', '', 'Playback'],
  ['Color Theme', 'carbon amoled midnight paper', 'Look'],
  ['Panic / Boss Cover button & B hotkey', '', 'Privacy'],
  ['Auto-lock with PIN on app return', '', 'Privacy'],
  ['Media Quality', 'max high data-saver', 'Media'],
  ['Video wall', 'Two to four clips side by side', 'Tools'],
  ['Keep copies of saved posts', 'Plays your copy when the original is deleted', 'Tools'],
  ['Keep a list of errors', 'Says what went wrong when Viewer cannot start', 'Tools'],
  ['Post card horizontal swipe gestures', '', 'Playback'],
  ['UI Scale', 'Make everything bigger or smaller', 'Look'],
  ['Mouse side buttons in Reels', '', 'Playback'],
  ['Keep screen awake in Fullscreen Reel', '', 'Playback'],
  ['Number of new posts next to Creators', '', 'Tools'],
].map(([label, detail, section]) => ({ id: label, label, detail, section }));
const first = (q: string) => searchSettings(entries, q)[0]?.entry.label;
const all = (q: string) => searchSettings(entries, q).map((m) => m.entry.label);

describe('settings search', () => {
  it('finds a setting by its own words, also half typed', () => {
    assert.equal(first('even volume'), 'Even volume');
    assert.equal(first('swi'), 'Post card horizontal swipe gestures');
    assert.equal(first('pin'), 'Auto-lock with PIN on app return');
  });
  it('finds it by other words for the same thing', () => {
    const cases: Array<[string, string]> = [
      ['dark mode', 'Color Theme'], ['password', 'Auto-lock with PIN on app return'], ['resolution', 'Media Quality'],
      ['split screen', 'Video wall'], ['offline', 'Keep copies of saved posts'], ['crash', 'Keep a list of errors'],
      ['font size', 'UI Scale'], ['boss key', 'Panic / Boss Cover button & B hotkey'], ['notifications', 'Number of new posts next to Creators'],
      ['how do i make the text bigger', 'UI Scale'], ['prevent sleep', 'Keep screen awake in Fullscreen Reel'],
    ];
    for (const [q, want] of cases) assert.equal(first(q), want, `${q} -> ${all(q).join(' | ')}`);
    assert.ok(all('audio').includes('Even volume') && all('audio').includes('Sticky mute/unmute across videos'));
  });
  it('goes by the word that says the most', () => {
    const more = [...entries, ...['Hide text-only posts in feed', 'Hide already-seen media', 'Hide a post when swiped'].map((label) => ({ id: label, label, detail: '', section: 'Feed' }))];
    assert.equal(searchSettings(more, 'hide seen posts')[0].entry.label, 'Hide already-seen media');
  });
  it('forgives a slip of the finger', () => {
    assert.equal(first('voluem'), 'Even volume');
    assert.equal(first('qualty'), 'Media Quality');
    assert.equal(first('pasword'), 'Auto-lock with PIN on app return');
    assert.ok(closeSpelling('gestrues', 'gestures'));
    assert.ok(!closeSpelling('mute', 'mode') && !closeSpelling('pin', 'pan'));
  });
  it('says through which word it was found, and finds nothing for nonsense', () => {
    assert.deepEqual(searchSettings(entries, 'password')[0].via, { typed: 'password', found: 'lock' });
    assert.equal(searchSettings(entries, 'even volume')[0].via, undefined);
    assert.deepEqual(all('xylophone'), []);
    assert.deepEqual(all(''), []);
  });
});
