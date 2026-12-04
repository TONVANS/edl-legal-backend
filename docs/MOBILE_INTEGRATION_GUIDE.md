# EDL Legal Documents — Mobile App Integration Guide

For the team integrating the **EDL Mobile Check-in app (Flutter)** with the EDMS backend (TOR Phase 5).
This guide covers how to authenticate, register devices for push, browse, view and cache documents,
and handle bookmarks. The behaviour described here is what the backend currently does, verified
against the code on branch `feat/document-versioning` (includes document versioning, see §5.4).

For field-level schemas, the interactive Swagger UI is the reference:
`http://<host>:4000/api/docs` (JSON spec: `/api/docs-json`). Use the **employee** bearer scheme.

---

## 1. Quick reference

All routes require `Authorization: Bearer <EDL Core employee JWT>`.

| Method | Path | Purpose | Success |
|---|---|---|---|
| `POST` | `/api/v1/mobile/sync-device` | Register this device's FCM token | `200` |
| `GET` | `/api/v1/mobile/categories` | Categories + types + visible document counts (filter chips) | `200` |
| `GET` | `/api/v1/mobile/documents` | Search / list documents (paginated) | `200` |
| `GET` | `/api/v1/mobile/documents/:id` | Document detail (also used to revalidate offline copies) | `200` |
| `GET` | `/api/v1/mobile/documents/:id/versions` | Other versions of the same regulation (to compare old vs new) | `200` |
| `GET` | `/api/v1/mobile/documents/:id/stream` | PDF for the inline viewer, supports `Range` | `200` / `206` |
| `GET` | `/api/v1/mobile/documents/:id/download` | Full PDF for offline caching | `200` |
| `GET` | `/api/v1/mobile/bookmarks` | The employee's bookmarks (paginated) | `200` |
| `POST` | `/api/v1/mobile/bookmarks/:documentId` | Add bookmark (idempotent) | `200` |
| `DELETE` | `/api/v1/mobile/bookmarks/:documentId` | Remove bookmark (idempotent) | `200` |

All `:id` / `:documentId` values are UUID v4 strings. A non-UUID value returns `400`.

---

## 2. Authentication

EDMS does **not** log employees in. The app keeps using the token it already gets from the
**EDL Core authentication server** and sends it to EDMS unchanged.

```
Authorization: Bearer <token from EDL Core>
```

### Required token claims

| Claim | Required | Notes |
|---|---|---|
| `iss` | yes | Must equal the issuer EDMS is configured with (`EDL_CORE_JWT_ISSUER`) |
| `aud` | yes | `edms` (unless configured otherwise) |
| `exp` | yes | Expired tokens are rejected |
| `employeeId` | yes | e.g. `EDL-0789`. Max 50 chars. **No leading/trailing spaces** (rejected, not trimmed) |
| `fullName` | yes | Max 255 chars |
| `department`, `branch`, `email`, `phone` | no | Copied into the EDMS employee profile |

Accepted algorithms: `RS256` / `ES256` (production, public key or JWKS) or `HS256` (development only).

> The claim contract above must be confirmed with the EDL Core team. If Core cannot add an `aud: edms`
> claim or uses different claim names, EDMS configuration has to change before go-live.

### What the app must do

- Send the token on **every** request, in the `Authorization` header only. Cookies are ignored for employees.
- The employee profile is created/updated in EDMS automatically from the token claims on each request.
  There is no profile or registration endpoint, and no identity is ever read from request bodies.
- On `401`: refresh the token **with EDL Core**, then retry once. If it still fails, send the user to login.
  EDMS has no refresh endpoint for employees.
- A deactivated employee gets `401` even with a valid token.

---

## 3. Response format

### Success, single object

```json
{ "success": true, "data": { "...": "..." } }
```

### Success, paginated list

```json
{
  "success": true,
  "data": [ { "...": "..." } ],
  "meta": { "total": 42, "page": 1, "limit": 20, "totalPages": 3 }
}
```

### Success, bookmark add/remove

These two return only `{ "success": true }` with **no `data` field**.

### Error (every non-2xx JSON response)

```json
{
  "success": false,
  "statusCode": 400,
  "message": ["limit must not be greater than 100"],
  "error": "Bad Request",
  "path": "/api/v1/mobile/documents?limit=500",
  "timestamp": "2026-10-04T03:12:45.120Z"
}
```

`message` is a **string or an array of strings** (validation errors are arrays). Handle both.

### Conventions

- Dates are ISO 8601 UTC strings (e.g. `2026-03-01T00:00:00.000Z`). Display them in `Asia/Vientiane`.
- `fileSize` is a number of bytes.
- Lao text is UTF-8. URL-encode query values (Dio does this for `queryParameters`).
- **Unknown query parameters or body fields are rejected with `400`.** Send only the documented ones.

### Status codes to handle

| Code | Meaning for the app |
|---|---|
| `400` | Bad parameter (non-UUID id, `limit` > 100, unknown field). A client bug: log it. |
| `401` | Token missing/invalid/expired, or employee deactivated. Refresh with EDL Core. |
| `404` | Document does not exist **or is no longer visible** (archived, deleted, reclassified). See §7. |
| `416` | Invalid `Range` header on `/stream`. |
| `5xx` | Server problem. Retry with backoff; keep showing cached data. |

---

## 4. Push notifications (FCM)

### 4.1 Registering the device

Call `POST /api/v1/mobile/sync-device`:

- after every successful login,
- on every app start (it is idempotent and cheap),
- whenever `FirebaseMessaging.instance.onTokenRefresh` fires.

Request body:

```json
{ "fcmToken": "dK3...f9", "platform": "ANDROID" }
```

| Field | Required | Values |
|---|---|---|
| `fcmToken` | yes | Non-empty string, max 500 chars |
| `platform` | no | `ANDROID` (default), `IOS`, `WEB` |

Response:

```json
{ "success": true, "data": { "id": "<internal employee uuid>", "platform": "ANDROID" } }
```

**Do not subscribe to the topic from the app.** The backend subscribes the token to the
`all_employees` topic itself and unsubscribes the previous token when it changes (TOR §2.4).

> ⚠️ **One device per employee.** EDMS stores a single FCM token per employee. When an employee
> syncs from a second phone, the first phone's token is unsubscribed and stops receiving
> notifications. That phone can still use the API normally.

> ⚠️ **No logout endpoint.** After logout, the device stays subscribed until another employee syncs
> on it or the employee syncs elsewhere. If notifications must stop on logout, call
> `FirebaseMessaging.instance.deleteToken()` on the device.

### 4.2 Notification payload

Sent to topic `all_employees` when HR publishes a PUBLIC or INTERNAL document for the first time, or
re-sends one manually. CONFIDENTIAL and SECRET documents never produce a notification. Re-publishing an
archived document or restoring an old version sends nothing.

There are two kinds, told apart by `data.type`:

| `data.type` | When | `notification.title` | `notification.body` |
|---|---|---|---|
| `NEW` | A new document | `ຟຟລ ແຈ້ງການນິຕິກຳໃໝ່: <number>` | `<title>` |
| `REVISION` | A new version of an existing regulation (§5.4) | `ຟຟລ ແຈ້ງການປັບປຸງເອກະສານເລກທີ: <new number>` | `<title> (ແທນສະບັບ <old number>)` |

A new document:

```json
{
  "notification": {
    "title": "ຟຟລ ແຈ້ງການນິຕິກຳໃໝ່: 0725/EDL.HR",
    "body": "<document title>"
  },
  "data": {
    "documentId": "3f6c1a7e-....",
    "docNumber": "0725/EDL.HR",
    "category": "ຂໍ້ຕົກລົງ",
    "publishedYear": "2026",
    "type": "NEW",
    "click_action": "FLUTTER_NOTIFICATION_CLICK",
    "route": "/documents/detail"
  },
  "android": { "priority": "high", "notification": { "channelId": "edl_legal_announcements", "sound": "default" } },
  "apns": { "payload": { "aps": { "sound": "default", "content-available": 1 } } }
}
```

A revision adds the version it replaces:

```json
{
  "notification": {
    "title": "ຟຟລ ແຈ້ງການປັບປຸງເອກະສານເລກທີ: 0903/EDL.HR",
    "body": "<document title> (ແທນສະບັບ 0725/EDL.HR)"
  },
  "data": {
    "documentId": "<new version id>",
    "docNumber": "0903/EDL.HR",
    "category": "ຂໍ້ຕົກລົງ",
    "publishedYear": "2027",
    "type": "REVISION",
    "previousDocumentId": "<replaced version id>",
    "previousDocNumber": "0725/EDL.HR",
    "click_action": "FLUTTER_NOTIFICATION_CLICK",
    "route": "/documents/detail"
  }
}
```

`previousDocumentId` and `previousDocNumber` are **omitted** when the replaced version is confidential,
because employees must not learn its number. The body then has no "(ແທນສະບັບ …)" part.

All `data` values are **strings** (FCM requirement), including `publishedYear`.

### 4.3 What the app must do

- **Android:** create the notification channel `edl_legal_announcements` at startup. If the channel
  does not exist, Android shows the notification on the default channel.
- **Handle taps** in all three app states and navigate to `data.route` with `data.documentId`:
  - terminated: `FirebaseMessaging.instance.getInitialMessage()`
  - background: `FirebaseMessaging.onMessageOpenedApp`
  - foreground: `FirebaseMessaging.onMessage` (show your own in-app banner or local notification)
- On opening, **load the detail endpoint**. Don't render from the payload alone: the document may have
  been archived since the push was sent, so be ready for a `404`.
- For `type: REVISION` with a `previousDocumentId`, offer a "ປຽບທຽບກັບສະບັບເດີມ" (compare) action on
  the detail screen (see §5.4).

```dart
Future<void> openFromMessage(RemoteMessage? message) async {
  final id = message?.data['documentId'];
  if (id == null) return;
  navigatorKey.currentState?.pushNamed('/documents/detail', arguments: id);
}

// at startup
openFromMessage(await FirebaseMessaging.instance.getInitialMessage());
FirebaseMessaging.onMessageOpenedApp.listen(openFromMessage);
```

---

## 5. Browsing and searching

### 5.1 Categories (filter chips)

`GET /api/v1/mobile/categories`. Not paginated. Returns active categories in a stable order:

```json
{
  "success": true,
  "data": [
    {
      "id": 1,
      "code": "REGULATION",
      "name": "ລະບຽບການ",
      "description": null,
      "documentCount": 12,
      "types": [ { "id": 3, "code": "DECISION", "name": "ຂໍ້ຕົກລົງ" } ]
    }
  ]
}
```

`documentCount` counts only documents the employee can see that are **in force**; replaced versions are
not counted. Hiding chips with a count of `0` is optional.

### 5.2 Document list / search

`GET /api/v1/mobile/documents`

| Query param | Type | Default | Notes |
|---|---|---|---|
| `keyword` | string | — | Case-insensitive substring match on title, document number and summary. Lao and English. Leading/trailing spaces ignored. |
| `categoryId` | int | — | From `/categories` |
| `publishedYear` | int | — | e.g. `2026` |
| `includeSuperseded` | `true` / `false` | `false` | Also return replaced versions (§5.4). By default only versions in force are listed. |
| `page` | int ≥ 1 | `1` | |
| `limit` | int 1–100 | `20` | |

Filters combine with AND. Results are sorted newest `effectiveDate` first.

List item:

```json
{
  "id": "3f6c1a7e-....",
  "documentNumber": "0725/EDL.HR",
  "title": "ລະບຽບການ ...",
  "summary": "...",
  "status": "PUBLISHED",
  "versionNo": 1,
  "publishedYear": 2026,
  "effectiveDate": "2026-03-01T00:00:00.000Z",
  "fileName": "regulation-0725.pdf",
  "fileSize": 482113,
  "viewCount": 37,
  "category": { "id": 1, "code": "REGULATION", "name": "ລະບຽບການ" },
  "type": { "id": 3, "code": "DECISION", "name": "ຂໍ້ຕົກລົງ" },
  "isBookmarked": false
}
```

`type` can be `null`. `summary` can be `null`. `status` is `PUBLISHED` or `SUPERSEDED` (§5.4).

**App guidance**

- Debounce the search box (≈300–400 ms) and cancel the in-flight request when the text changes.
- Paginate with `page` until `page >= meta.totalPages`. New publications between page loads can shift
  items, so de-duplicate by `id`.

### 5.3 Document detail

`GET /api/v1/mobile/documents/:id`. This returns everything in the list item, plus:

```json
{
  "expiryDate": null,
  "downloadCount": 4,
  "changeSummary": "ມາດຕາ 12: ປ່ຽນຈາກ 3 ວັນ ເປັນ 5 ວັນ",
  "currentVersion": null,
  "createdAt": "2026-02-20T08:15:00.000Z",
  "updatedAt": "2026-02-21T02:00:00.000Z"
}
```

`changeSummary` (what changed compared with the previous version) is optional and often `null`.
`currentVersion` is described in §5.4.

Each call increments `viewCount` and is recorded in the audit log as a `VIEW` by this employee.
**Call it when the user actually opens a document**, not to prefetch lists.

### 5.4 Versions: in force (ມີຜົນບັງຄັບໃຊ້) and replaced (ຖືກລົບລ້າງ)

Regulations are revised, typically every year. Each revision is a **separate document with its own number
and id**, linked to the earlier ones as versions of the same regulation. When HR publishes a new version,
the previous one switches immediately from `PUBLISHED` to `SUPERSEDED`. The old PDF is kept unchanged so
employees can compare the two.

| `status` | Show as | Meaning |
|---|---|---|
| `PUBLISHED` | **ມີຜົນບັງຄັບໃຊ້** | The version in force. At most one per regulation. |
| `SUPERSEDED` | **ຖືກລົບລ້າງ** | Replaced by a newer version. Still viewable and downloadable. |

- **Lists** show only versions in force unless `includeSuperseded=true` is sent. Use it for an
  "include old versions" toggle in search.
- **The detail of a replaced version** carries `currentVersion`, the version now in force:
  `{ "id", "documentNumber", "title", "versionNo" }`. Show a clear banner that links to it, for example
  "ສະບັບນີ້ຖືກລົບລ້າງແລ້ວ. ເບິ່ງສະບັບທີ່ມີຜົນບັງຄັບໃຊ້: 0903/EDL.HR". `currentVersion` is `null` for a
  version in force, and also when the version in force is confidential.
- **`GET /api/v1/mobile/documents/:id/versions`** lists every version of the regulation that the employee
  may see, in force or replaced, newest first. `:id` can be any of them. Calling it does not count as a view.

  ```json
  {
    "success": true,
    "data": [
      { "id": "…", "documentNumber": "0903/EDL.HR", "title": "…", "versionNo": 2, "status": "PUBLISHED",
        "effectiveDate": "2027-01-01T00:00:00.000Z", "publishedYear": 2027,
        "changeSummary": "ມາດຕາ 12: 3 ວັນ → 5 ວັນ", "fileSize": 501233 },
      { "id": "…", "documentNumber": "0725/EDL.HR", "title": "…", "versionNo": 1, "status": "SUPERSEDED",
        "effectiveDate": "2026-01-01T00:00:00.000Z", "publishedYear": 2026,
        "changeSummary": null, "fileSize": 482113 }
    ]
  }
  ```

  Drafts, archived and confidential versions are left out, so `versionNo` can have gaps. Show a
  "versions" section on the detail screen only when this returns more than one item.

**Comparing versions.** There is no server-side text diff, because it is unreliable for Lao PDFs. Let the
employee open two versions together: side by side on tablets, or swipe/toggle between them on phones. When
the newer version has a `changeSummary`, show it above both.

---

## 6. Viewing PDFs (online)

`GET /api/v1/mobile/documents/:id/stream`

- Supports a **single** byte range: `Range: bytes=0-65535`, `bytes=65536-`, `bytes=-1024`.
  Multi-range or malformed ranges return `416`.
- No `Range` → `200` with the full file. With `Range` → `206` + `Content-Range`.
- Response headers: `Content-Type: application/pdf`, `Accept-Ranges: bytes`,
  `Cache-Control: private, no-store`, `Content-Disposition: inline; filename*=UTF-8''...`.
- The bearer header must be sent on **every** range request. If your PDF widget fetches URLs itself,
  make sure it lets you set headers (most Flutter PDF viewers accept a `headers` map for network sources).
- There are **no presigned/public URLs**. Never try to build a direct storage URL.

Only the first request of a viewing session (no `Range`, or a range starting at byte 0) is audited,
so chunked loading does not inflate the logs.

---

## 7. Offline caching

### 7.1 Downloading

`GET /api/v1/mobile/documents/:id/download` returns the whole file with
`Content-Disposition: attachment`. It does **not** support `Range`. Each successful call increments
`downloadCount` and is audited as a `DOWNLOAD`, so download **once** and reuse the local copy.

Store files in **app-private storage** (e.g. `getApplicationSupportDirectory()`), never in the public
Downloads folder or shared storage. These are internal company documents.

Keep this metadata next to each file: `id`, `documentNumber`, `title`, `fileName`, `fileSize`,
`updatedAt`, and the time of the last successful revalidation. Check that the downloaded byte count
equals `fileSize` before marking the copy as usable.

### 7.2 Revalidation (required by TOR §2.3)

When the device is online, revalidate every cached or bookmarked document with
`GET /api/v1/mobile/documents/:id`:

| Result | Action |
|---|---|
| `200`, `status: PUBLISHED` | Still valid. Update the stored metadata (HR can correct the title or summary). |
| `200`, `status: SUPERSEDED` | Still valid, but replaced. **Keep the file**, label it "ຖືກລົບລ້າງ", and offer the version in `currentVersion`. |
| `404` | Archived, deleted or reclassified. **Delete the local PDF** and show the bookmark as "no longer available". |
| `401` | Refresh the token with EDL Core; do not delete anything. |
| network error / `5xx` | Keep the copy; try again later. |

Revalidation calls count as views (see §5.3), so throttle them, for example **once per document per day**
or on app start, not on every screen visit.

**The PDF of a published document never changes.** HR cannot replace it; a changed text is published as a
new version with a new id (§5.4). A cached file therefore stays correct for as long as its id returns `200`,
and never needs re-downloading.

### 7.3 On logout

Delete all cached PDFs and metadata. The next employee on the same device must not see them.

---

## 8. Bookmarks

- `GET /api/v1/mobile/bookmarks?page=1&limit=20`: newest bookmark first. Items have the same shape as
  list items, plus `isBookmarked: true` and `bookmarkedAt`.
- `POST /api/v1/mobile/bookmarks/:documentId`: add. Calling it again is fine. Returns `404` if the
  document is not visible.
- `DELETE /api/v1/mobile/bookmarks/:documentId`: remove. Always `200`, even if it was not bookmarked.

The list returns **only documents that are currently visible**. A bookmarked version that is replaced by a
newer one **stays** in the list with `status: SUPERSEDED`. Show it as "ຖືກລົບລ້າງ" and offer the new version
(its detail carries `currentVersion`). A bookmarked document that gets soft-deleted or changed to `INTERNAL`
disappears from the list, and comes back automatically if switched back to `PUBLIC`. If the app keeps an offline
copy of the bookmark list, an item that is missing from the server list (or returns `404` on detail)
should be shown as "no longer available" rather than silently removed. This matches the revalidation rule.

Because add/remove are idempotent, it is safe to queue them while offline and replay them later.

---

## 9. What employees can see

The backend enforces this on every mobile route. The app does not need to filter anything itself.

| Document state | Visible in the app |
|---|---|
| `PUBLISHED` (ມີຜົນບັງຄັບໃຊ້) + `PUBLIC` | ✅ |
| `SUPERSEDED` (ຖືກລົບລ້າງ) + `PUBLIC` | ✅ (in lists only with `includeSuperseded=true`) |
| `DRAFT`, soft-deleted | ❌ (`404`) |
| `INTERNAL` (any status) | ❌ (`404`) |

Admin tokens are rejected on mobile routes, and employee tokens are rejected on admin routes.

---

## 10. Development and testing

Run the backend locally (see the repo `README.md`), then mint a development employee token:

```bash
pnpm dev:employee-token --employeeId=EDL-0042 --fullName="Somphone Keomany"
```

```bash
TOKEN=$(pnpm -s dev:employee-token --employeeId=EDL-0042)
curl -H "Authorization: Bearer $TOKEN" "http://localhost:4000/api/v1/mobile/documents?keyword=ລະບຽບ"
curl -H "Authorization: Bearer $TOKEN" -H "Range: bytes=0-1023" -o part.pdf \
  "http://localhost:4000/api/v1/mobile/documents/<id>/stream"
```

Dev tokens are HS256 and only work against a backend configured with `EDL_CORE_JWT_SECRET`.
Production uses EDL Core's real tokens.

In non-production environments the backend sends FCM messages in **dry-run** mode by default, so
devices receive nothing. Ask the backend team to set `FCM_DRY_RUN=false` on the test server when you
test push reception.

### Integration checklist

- [ ] EDL Core token accepted by EDMS (claims confirmed: `iss`, `aud`, `employeeId`, `fullName`)
- [ ] `401` → refresh with EDL Core → retry once
- [ ] `sync-device` called on login, app start and token refresh; no client-side topic subscribe
- [ ] Android channel `edl_legal_announcements` created
- [ ] Notification tap opens the document in terminated, background and foreground states
- [ ] Opening a document from a push handles `404`
- [ ] Search debounced; Lao keywords work; pagination de-duplicates by `id`
- [ ] PDF viewer sends the bearer header on every range request
- [ ] Offline copy saved in app-private storage and size-checked against `fileSize`
- [ ] Revalidation deletes the copy on `404`, keeps and labels it on `SUPERSEDED`, and is throttled
- [ ] Status shown as ມີຜົນບັງຄັບໃຊ້ / ຖືກລົບລ້າງ; a replaced version links to `currentVersion`
- [ ] Versions section and compare view; `REVISION` pushes handled
- [ ] Bookmarks: add/remove idempotent, unavailable items shown as "no longer available"
- [ ] Cached files and metadata wiped on logout
- [ ] Error handling copes with `message` as a string **or** an array
