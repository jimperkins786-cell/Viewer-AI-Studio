import assert from 'node:assert/strict';
import test from 'node:test';
import { feedPath, parseAppPath, postPath, sectionPath, subPath, userPath } from './appLinks';

test('every address the app makes leads back to the same place', () => {
  assert.deepEqual(parseAppPath(subPath('r/Pics')), { kind: 'sub', sub: 'Pics' });
  assert.deepEqual(parseAppPath(userPath('u/some-one_1')!), { kind: 'user', user: 'some-one_1' });
  assert.deepEqual(parseAppPath(feedPath('multi-/user/a b/m/x')), { kind: 'feed', feedId: 'multi-/user/a b/m/x' });
  assert.deepEqual(parseAppPath(postPath({ id: 't3_abc123', subreddit: 'pics' })), {
    kind: 'post',
    path: '/r/pics/comments/abc123',
    sub: 'pics',
  });
  for (const s of ['foryou', 'library', 'inbox', 'creators', 'stats', 'account', 'settings'] as const) {
    assert.deepEqual(parseAppPath(sectionPath(s)), { kind: 'section', section: s });
  }
  assert.equal(sectionPath('feed'), '/');
});

test('Reddit addresses work, anything else opens the app as usual', () => {
  assert.equal(parseAppPath('/r/pics/comments/abc123/some_title/')?.kind, 'post');
  assert.equal(parseAppPath('/u/someone')?.kind, 'user');
  assert.equal(parseAppPath('/r/u_someone')?.kind, 'sub');
  for (const path of ['/', '/index.html', '/r/', '/r/a%', '/r/..%2Fapi', '/settings/x']) assert.equal(parseAppPath(path), null);
  assert.equal(userPath('[deleted]'), undefined);
});
