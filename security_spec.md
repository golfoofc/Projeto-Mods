# Security Specification — Mods Golfo & Área Golfo

## Phase 0: Data Invariants
1. **User PII Isolation**: Regular signed-in users can only `get` their own `/users/{uid}` document; `list` on `/users` is strictly restricted to the bootstrapped verified developer admin (`email_verified == true` and bootstrapped email).
2. **Self-Suspension Tamper-Resistance**: While a user's `suspendedUntil > request.time`, regular owner updates to `/users/{uid}` (profile, onboarding, activity) are rejected. Only `isAdmin()` or expiration (`suspendedUntil <= request.time`) restores normal owner updates. Self-suspension can only set `suspendedUntil` between `request.time + 55m` and `request.time + 65m`.
3. **Global Reforma Control**: Regular users can `get` `/system_state/reforma` solely to receive the maintenance/update lock state in real time, and cannot `list`, `create`, `update`, or `delete` `/system_state/*` or `/scheduled_reformas/*`.
4. **Email Spoofing Guard**: Bootstrapped admin verification strictly enforces `request.auth.token.email_verified == true`.
5. **Terminal State Locking on Scheduled Reformas**: Once a `/scheduled_reformas/{reformaId}` reaches `completed` or `cancelled`, further state mutation is blocked by rules.

## The "Dirty Dozen" Payloads (All Expected `PERMISSION_DENIED`)
1. Regular user listing `/users` to scrape emails/onboarding forms (`allow list` restricted to `isBootstrappedAdmin()`).
2. Regular user reading another user's `/users/{otherUid}` document.
3. Suspended user clearing `suspendedUntil` or resetting `suspensionReason` before expiration.
4. Suspended user extending/updating `lastLoginAt` to bypass lock checks.
5. Regular user writing a shadow `isAdmin: true` or `role: "admin"` field inside `/users/{uid}`.
6. Spoofed admin email without `email_verified: true` attempting to read `/users` or mutate `/system_state/reforma`.
7. Regular user flipping `/system_state/reforma` `active: false` during an active Reforma.
8. Regular user writing a 1MB junk payload into `suspensionReason` or `title` (`size()` limits enforced).
9. Admin creating `/system_state/other_doc` (only `stateId == 'reforma'` permitted).
10. Re-opening a `completed` or `cancelled` `/scheduled_reformas/{id}` document.
11. Unauthenticated read or write on `/scheduled_reformas/{id}` or `/admins/{uid}`.
12. Path ID poisoning on `/scheduled_reformas/{badId}` containing spaces, slashes, or length > 128.
13. Non-author resetting or inflating `likesCount` / `downloadsCount` on `/community_showcase/{itemId}` beyond a +1 atomic increment, or publishing new showcase items with pre-inflated counters.
14. Unauthenticated read on `/test/{docId}`.

