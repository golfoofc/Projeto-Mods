import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const rulesContent = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');

test('firestore.rules preserves all Eight Pillars safety guards and collections', () => {
  assert.ok(rulesContent.includes("rules_version = '2';"));
  assert.ok(rulesContent.includes('match /{document=**} {\n      allow read, write: if false;\n    }'));

  // Preserved & new collections
  const requiredMatches = [
    'match /users/{userId}',
    'match /system_state/{stateId}',
    'match /scheduled_reformas/{reformaId}',
    'match /admins/{userId}',
    'match /directory_lookups/{lookupId}',
    'match /collaborations/{collabId}',
    'match /messages/{messageId}',
    'match /shared_state/{stateId}',
    'match /shared_files/{fileDocId}',
    'match /access_bans/{banId}',
  ];
  for (const m of requiredMatches) {
    assert.ok(rulesContent.includes(m), `Missing rules block: ${m}`);
  }
});

test('Dirty Dozen protections: PII isolation, email_verified guard, and anti-tamper suspension rules', () => {
  // Email spoofing guard
  assert.ok(rulesContent.includes('request.auth.token.email_verified == true'));

  // Users list strictly limited to bootstrapped verified admin (zero O(n) exists() inside list)
  assert.ok(rulesContent.includes('allow list: if isBootstrappedAdmin();'));

  // Non-suspended check blocks profile mutation while suspended or permanently banned
  assert.ok(rulesContent.includes('isNotCurrentlySuspended(existing())'));
  assert.ok(rulesContent.includes("(!('permanentBan' in data) || data.permanentBan == false)"));

  // Self-suspension bounded to ~1h and immutable by owner until expiration
  assert.ok(rulesContent.includes("duration.value(50, 'm')"));
  assert.ok(rulesContent.includes("duration.value(70, 'm')"));

  // Access bans allow only exact SHA-256 doc gets, no open list, admin-only writes
  assert.ok(rulesContent.includes('isValidBanDocId(banId)'));
  assert.ok(rulesContent.includes('isValidAccessBan(incoming(), banId)'));
  assert.ok(rulesContent.includes('allow get: if isVerifiedUser() && isValidBanDocId(banId);'));

  // System state & scheduled reformas write restricted to admin only
  assert.ok(rulesContent.includes("stateId == 'reforma'"));
  assert.ok(rulesContent.includes('isValidReformaState(incoming())'));
  assert.ok(rulesContent.includes('isValidScheduledReforma(incoming(), reformaId)'));
  assert.ok(rulesContent.includes("existing().status == 'scheduled' || existing().status == 'active'"));

  // Community showcase counter increment-by-one guard & authenticated /test check
  assert.ok(rulesContent.includes('match /community_showcase/{itemId}'));
  assert.ok(rulesContent.includes('isCounterIncrementedByOne'));
  assert.ok(rulesContent.includes("incoming().diff(existing()).affectedKeys().hasOnly(['likesCount', 'downloadsCount', 'updatedAt'])"));
  assert.ok(rulesContent.includes('match /test/{docId} {\n      allow read: if isSignedIn();'));
});
