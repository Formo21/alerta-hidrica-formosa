# Security Specification — Alerta Hídrica Formosa

## 1. Data Invariants
1. **No PII in public collections:** Citizen reports store only display name (not email); user email and notification settings live strictly in `/users/{userId}/private/{docId}`.
2. **Verified authors only:** Creating, voting on, or modifying reports requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Immutable authorship & timestamps:** `authorId`, `ownerId`, and `createdAt` cannot be modified after creation. `createdAt` and `updatedAt` must equal `request.time`.
4. **Atomic community voting:** Incrementing `confirmCount` or `clearCount` on `/reports/{reportId}` requires creating `/reports/{reportId}/votes/{request.auth.uid}` in the same batch (`existsAfter` + `getAfter`), incrementing by exactly `1`.
5. **Terminal state locking:** Once a report's `status` becomes `resolved`, non-admins cannot re-open or alter it.
6. **Geographic bounding:** Reports and saved locations must fall inside Formosa Province (`-27.1 <= lat <= -24.5`, `-60.5 <= lon <= -57.2`).
7. **Admin escalation prevention:** Only documents in `/admins/{uid}` or verified `chachoeltano@gmail.com` hold admin privilege. Clients can never write `/admins/*` or set `verificadoOficial: true` during create.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Identity Spoofing on Report Create:** `{ authorId: "other-uid", ... }` by `alice`.
2. **Self-Verification Ghost Field:** `{ ..., verificadoOficial: true }` by non-admin.
3. **Shadow Field Injection:** `{ ..., isAdmin: true }` on `/reports` or `/users/{uid}/savedLocations`.
4. **Unverified Email Write:** `request.auth.token.email_verified == false` attempting `create` on `/reports`.
5. **Out-of-Province Coordinates:** `{ lat: -34.6, lon: -58.4, ... }` on `/reports`.
6. **Oversized Photo Blob:** `{ photoDataUrl: "data:image/jpeg;base64," + "A".repeat(100000) }`.
7. **Double Counter Inflation Without Vote Doc:** `update` on `/reports/{id}` incrementing `confirmCount` by `5` or without creating `/reports/{id}/votes/{uid}`.
8. **Cross-User Saved Location Read/List:** `bob` querying `/users/alice/savedLocations`.
9. **Cross-User PII Read:** `bob` reading `/users/alice/private/info`.
10. **Non-Admin Shelter Tampering:** regular user calling `setDoc` / `updateDoc` on `/shelters/caritas_formosa`.
11. **Reopening Terminal Resolved Report:** `alice` updating a `status: "resolved"` report back to `status: "active"`.
12. **Client-Forged Timestamp / ID Poisoning:** `createdAt: "2020-01-01T00:00:00Z"` or `reportId` of length 200 containing `$` / spaces.
