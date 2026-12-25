import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isValidFirestoreId,
  sanitizeCloudPrefs,
  sanitizeCloudStats,
} from './cloudSyncSanitizer';
import type { ActivityStatsLedger } from './activityStats';
import type { PersistedPrefsPayload } from './apiClient';

describe('cloudSyncSanitizer', () => {
  it('validates Firestore IDs safely', () => {
    assert.equal(isValidFirestoreId('abc_123-XYZ'), true);
    assert.equal(isValidFirestoreId(''), false);
    assert.equal(isValidFirestoreId('../admin'), false);
    assert.equal(isValidFirestoreId('a'.repeat(129)), false);
  });

  it('bounds prefs payload strictly within firestore.rules limits', () => {
    const weightsBySub: Record<string, number> = {};
    for (let i = 0; i < 650; i++) weightsBySub[`sub_${i}`] = 1.2;

    const payload: PersistedPrefsPayload = {
      weightsBySub,
      customFeeds: Array.from({ length: 120 }, (_, i) => ({
        id: `cf_${i}`,
        name: `Feed ${i}`,
        subreddits: ['a', 'b'],
        kind: 'custom',
      })),
      readPostIds: Array.from({ length: 2000 }, (_, i) => `p_${i}`),
      settings: { theme: 'oled', undefField: undefined },
      searchHistory: Array.from({ length: 700 }, (_, i) => `q_${i}`),
      viewedMediaUrls: Array.from({ length: 1500 }, (_, i) => `https://i.redd.it/${i}.jpg`),
      updatedAt: 1700000000000,
    };

    const clean = sanitizeCloudPrefs(payload, 'uid_123');
    assert.equal(clean.ownerId, 'uid_123');
    assert.equal(Object.keys(clean.weightsBySub).length, 500);
    assert.equal(clean.customFeeds.length, 100);
    assert.equal(clean.readPostIds.length, 1500);
    assert.equal(clean.readPostIds[0], 'p_500');
    assert.equal(clean.searchHistory.length, 500);
    assert.equal(clean.viewedMediaUrls.length, 1000);
    assert.equal('undefField' in clean.settings, false);
  });

  it('bounds stats ledger to firestore.rules limits (<= 20 devices, <= 400 daily records)', () => {
    const devices: ActivityStatsLedger['devices'] = {};
    for (let d = 0; d < 25; d++) {
      const daily: ActivityStatsLedger['devices'][string]['daily'] = {};
      for (let i = 0; i < 420; i++) {
        const key = `2025-${String(Math.floor(i / 30) + 1).padStart(2, '0')}-${String((i % 30) + 1).padStart(2, '0')}`;
        daily[key] = {
          postsViewed: 1,
          activeTimeSec: 15,
          scrollPixels: 100,
          nsfwViews: 0,
          sfwViews: 1,
          byMedia: { video: 0, image: 1, gallery: 0, comics: 0, embed: 0, text: 0 },
        };
      }
      devices[`dev_${d}`] = {
        deviceId: `dev_${d}`,
        updatedAt: 1700000000000 + d,
        postsViewedTotal: 420,
        activeTimeSec: 6300,
        videoWatchSec: 0,
        scrollPixelsTotal: 42000,
        nsfwViews: 0,
        sfwViews: 420,
        byMedia: { video: 0, image: 420, gallery: 0, comics: 0, embed: 0, text: 0 },
        hourlyBuckets: Array(24).fill(0),
        daily,
        subVisits: {},
        feedVisits: {},
        userVisits: {},
        postRevisits: {},
      };
    }

    const ledger: ActivityStatsLedger = {
      version: 1,
      devices,
      updatedAt: 1700000000000,
    };

    const clean = sanitizeCloudStats(ledger, 'uid_123');
    assert.equal(clean.ownerId, 'uid_123');
    assert.equal(clean.version, 1);
    assert.equal(Object.keys(clean.devices).length, 20);
    assert.ok(Object.keys(clean.devices['dev_24'].daily as object).length <= 400);
  });
});

describe('firestore.rules static security invariants', () => {
  it('enforces email_verified, default deny, master gate, and immutability', () => {
    const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    assert.match(rules, /email_verified == true/);
    assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
    assert.match(rules, /exists\(\/databases\/\$\(database\)\/documents\/users\/\$\(userId\)\)/);
    assert.match(rules, /request\.resource\.data\.ownerId == resource\.data\.ownerId/);
    assert.match(rules, /request\.resource\.data\.createdAt == resource\.data\.createdAt/);
    assert.match(rules, /allow list: if false/);
  });
});
