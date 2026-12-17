# EDL Legal Documents — Mobile Service Update Guide (2026-12-17)

เอกสารฉบับนี้สรุปการอัปเดต Backend API ฝั่ง Mobile ประจำวันที่ **17 ธันวาคม 2026** (แยกออกจาก [MOBILE_INTEGRATION_GUIDE.md](./MOBILE_INTEGRATION_GUIDE.md) ฉบับหลัก) เพื่อให้ทีม **EDL Mobile App (Flutter)** นำไปอัปเดตโค้ดเพิ่มเติมได้อย่างรวดเร็ว

- **Base URL:** `https://hrlegal.edl.com.la`
- **Swagger UI:** `https://hrlegal.edl.com.la/api/docs` (หมวด `mobile`)
- **Authentication:** ทุก endpoint ใหม่ใช้ `Authorization: Bearer <accessToken>` (Employee JWT จาก `POST /api/v1/mobile/auth/session`)

---

## 1. สรุปการเปลี่ยนแปลงประจำวันนี้ (What's New)

1. **เพิ่ม Mobile Notification Inbox & Unread Service (5 Endpoints ใหม่):**
   - ดึงรายการแจ้งเตือนทั้งหมด หรือกรองเฉพาะที่ยังไม่ได้อ่าน (`unreadOnly=true`) พร้อมสถานะ `isRead` / `readAt` และจำนวนที่ยังไม่ได้อ่าน (`meta.unreadCount`)
   - ดึงเฉพาะตัวเลขแจ้งเตือนที่ยังไม่ได้อ่าน (`GET /unread-count`) สำหรับแสดง Badge ที่ไอคอนกระดิ่ง
   - ทำเครื่องหมายว่าอ่านแล้วแบบรายรายการ (`POST /:id/read`), ตามเอกสารหลังแตะ Push (`POST /documents/:documentId/read`), และอ่านทั้งหมด (`POST /read-all`)
2. **อัปเดตและยืนยันการทำงานของ FCM Push & `sync-device`:**
   - แก้ไขสิทธิ์ IAM ฝั่ง Server (`cloudmessaging.topicSubscriptions.create`) เพื่อให้ `subscribeToTopic('all_employees')` ทำงานสำเร็จจริง และเพิ่ม debug log ตรวจจับ `failureCount` / `FCM_DRY_RUN`
   - ยืนยันรูปแบบการเก็บ `fcmToken` ปัจจุบัน: **1 พนักงาน = 1 Token ล่าสุด** (รับ `fcmToken` + `platform`, ไม่มี `deviceId`)
   - ยืนยันกฎการมองเห็น: ทั้ง Push Notification และ Notification Inbox แสดง **เฉพาะเอกสาร `PUBLIC`** (`PUBLISHED` หรือ `SUPERSEDED`) ที่ไม่ถูกลบเท่านั้น (`INTERNAL` เป็น admin-only)

---

## 2. Quick Reference — Endpoints ใหม่

| Method | Path | หน้าที่ | Success |
|---|---|---|---|
| `GET` | `/api/v1/mobile/notifications` | รายการแจ้งเตือนทั้งหมด / ยังไม่ได้อ่าน (paginated + `meta.unreadCount`) | `200` |
| `GET` | `/api/v1/mobile/notifications/unread-count` | นับจำนวนแจ้งเตือนที่ยังไม่ได้อ่าน (สำหรับ Bell Badge) | `200` |
| `POST` | `/api/v1/mobile/notifications/:id/read` | ทำเครื่องหมายว่าอ่านแล้ว 1 รายการ (idempotent) | `200` |
| `POST` | `/api/v1/mobile/notifications/documents/:documentId/read` | ทำเครื่องหมายว่าอ่านแล้วทุกแจ้งเตือนของเอกสารนั้น (ใช้ตอนแตะ Push) | `200` |
| `POST` | `/api/v1/mobile/notifications/read-all` | ทำเครื่องหมายว่าอ่านแล้วทั้งหมด (idempotent) | `200` |

> **ข้อควรระวังเรื่องชนิดของ ID:**
> - `:id` ของ Notification เป็น **numeric string** (เช่น `"20"`) ไม่ใช่ UUID — หากส่งไม่ใช่ตัวเลขจำนวนเต็มบวกจะคืน `400`
> - `:documentId` เป็น **UUID v4** — หากส่งไม่ใช่ UUID จะคืน `400`

---

## 3. รายละเอียด API

### 3.1 ดึงรายการแจ้งเตือน (ทั้งหมด / ยังไม่ได้อ่าน)

```http
GET /api/v1/mobile/notifications?unreadOnly=false&page=1&limit=20
Authorization: Bearer <accessToken>
```

| Query Param | Type | Default | คำอธิบาย |
|---|---|---|---|
| `unreadOnly` | `true` / `false` | `false` | ส่ง `true` เพื่อดึงเฉพาะรายการที่พนักงานคนนี้ยังไม่ได้อ่าน |
| `page` | int ≥ 1 | `1` | หน้าที่ต้องการ |
| `limit` | int 1–100 | `20` | จำนวนรายการต่อหน้า (สูงสุด 100) |

**Response (`200 OK`):**

```json
{
  "success": true,
  "data": [
    {
      "id": "20",
      "documentId": "ae0bc5f8-e74c-4d10-84d6-3b677044ae3e",
      "title": "ຟຟລ ແຈ້ງການປັບປຸງເອກະສານເລກທີ: 0903/EDL.HR",
      "body": "ລະບຽບການບໍລິຫານບຸກຄະລາກອນ (ແທນສະບັບ 0725/EDL.HR)",
      "type": "REVISION",
      "isManual": false,
      "isRead": false,
      "readAt": null,
      "createdAt": "2026-12-16T07:41:40.144Z",
      "document": {
        "id": "ae0bc5f8-e74c-4d10-84d6-3b677044ae3e",
        "documentNumber": "0903/EDL.HR",
        "title": "ລະບຽບການບໍລິຫານບຸກຄະລາກອນ",
        "status": "PUBLISHED",
        "versionNo": 2,
        "publishedYear": 2026,
        "effectiveDate": "2026-03-01T00:00:00.000Z",
        "category": {
          "id": 1,
          "code": "REGULATION",
          "name": "ລະບຽບການ"
        }
      }
    }
  ],
  "meta": {
    "total": 12,
    "page": 1,
    "limit": 20,
    "totalPages": 1,
    "unreadCount": 3
  }
}
```

**หมายเหตุสำคัญของฟิลด์:**
- เรียงจากใหม่ไปเก่า (`id DESC`)
- `type`: `"NEW"` (`versionNo == 1`) หรือ `"REVISION"` (`versionNo > 1`)
- `document.status`: `"PUBLISHED"` (ມີຜົນບັງຄັບໃຊ້) หรือ `"SUPERSEDED"` (ຖືກລົບລ້າງ)
- หากเอกสารใดถูกเปลี่ยนเป็น `INTERNAL` หรือถูกลบ (soft-delete) แจ้งเตือนนั้นจะถูกกรองออกจากรายการและไม่ถูกนับใน `unreadCount` อัตโนมัติ
- `meta.unreadCount` คืนจำนวนที่ยังไม่ได้อ่านทั้งหมดของพนักงานเสมอ เพื่อให้แอปอัปเดตตัวเลข Badge ไปพร้อมกันได้ทันที

---

### 3.2 นับจำนวนแจ้งเตือนที่ยังไม่ได้อ่าน (Bell Badge)

```http
GET /api/v1/mobile/notifications/unread-count
Authorization: Bearer <accessToken>
```

**Response (`200 OK`):**

```json
{
  "success": true,
  "data": {
    "unreadCount": 3
  }
}
```

---

### 3.3 ทำเครื่องหมายว่าอ่านแล้ว 1 รายการ

ใช้เมื่อผู้ใช้กดเปิดรายการแจ้งเตือนจากหน้า Notification Inbox

```http
POST /api/v1/mobile/notifications/:id/read
Authorization: Bearer <accessToken>
```

**Response (`200 OK`):**

```json
{
  "success": true,
  "data": {
    "id": "20",
    "isRead": true,
    "readAt": "2026-12-17T08:05:12.310Z",
    "unreadCount": 2
  }
}
```

**Error ที่อาจพบ:**
- `400`: `:id` ไม่ใช่ตัวเลขจำนวนเต็มบวก
- `404`: ไม่พบแจ้งเตือนนี้ หรือเอกสารไม่พร้อมให้พนักงานดูแล้ว (`INTERNAL` / ถูกลบ)

---

### 3.4 ทำเครื่องหมายว่าอ่านแล้วตาม `documentId` (แนะนำสำหรับ FCM Push Tap)

เนื่องจาก FCM Push Payload ส่งมาเฉพาะ `data.documentId` (ไม่ได้ส่ง `notificationId`) เมื่อผู้ใช้แตะแบนเนอร์ Push เพื่อเข้าหน้า `/documents/detail` ให้เรียก endpoint นี้เพื่อตัดสถานะยังไม่ได้อ่านของเอกสารนั้นให้สอดคล้องกับ Inbox

```http
POST /api/v1/mobile/notifications/documents/:documentId/read
Authorization: Bearer <accessToken>
```

**Response (`200 OK`):**

```json
{
  "success": true,
  "data": {
    "documentId": "ae0bc5f8-e74c-4d10-84d6-3b677044ae3e",
    "markedCount": 1,
    "unreadCount": 2
  }
}
```

- ทำงานแบบ idempotent: ถ้าไม่มีแจ้งเตือนที่ยังไม่ได้อ่านของเอกสารนั้น จะคืน `200 OK` พร้อม `markedCount: 0`

---

### 3.5 ทำเครื่องหมายว่าอ่านแล้วทั้งหมด (Mark All as Read)

ใช้กับปุ่ม "อ่านทั้งหมด" ในหน้า Notification Inbox

```http
POST /api/v1/mobile/notifications/read-all
Authorization: Bearer <accessToken>
```

**Response (`200 OK`):**

```json
{
  "success": true,
  "data": {
    "markedCount": 3,
    "unreadCount": 0,
    "readAt": "2026-12-17T08:10:00.000Z"
  }
}
```

- แจ้งเตือนที่ถูกส่งมา **หลังจาก** เวลาที่กด `read-all` จะยังคงสถานะเป็น `isRead: false` ตามปกติ

---

## 4. แนวทางการอัปเดตโค้ดฝั่ง Flutter

### 4.1 Model ตัวอย่าง (Dart)

```dart
class MobileNotificationItem {
  final String id;
  final String documentId;
  final String title;
  final String body;
  final String type; // 'NEW' | 'REVISION'
  final bool isManual;
  final bool isRead;
  final DateTime? readAt;
  final DateTime createdAt;
  final MobileNotificationDoc document;

  MobileNotificationItem({
    required this.id,
    required this.documentId,
    required this.title,
    required this.body,
    required this.type,
    required this.isManual,
    required this.isRead,
    required this.readAt,
    required this.createdAt,
    required this.document,
  });

  factory MobileNotificationItem.fromJson(Map<String, dynamic> json) {
    return MobileNotificationItem(
      id: json['id'].toString(),
      documentId: json['documentId'] as String,
      title: json['title'] as String,
      body: json['body'] as String,
      type: json['type'] as String,
      isManual: json['isManual'] as bool? ?? false,
      isRead: json['isRead'] as bool? ?? false,
      readAt: json['readAt'] != null ? DateTime.parse(json['readAt'] as String) : null,
      createdAt: DateTime.parse(json['createdAt'] as String),
      document: MobileNotificationDoc.fromJson(
        json['document'] as Map<String, dynamic>,
      ),
    );
  }
}

class MobileNotificationDoc {
  final String id;
  final String documentNumber;
  final String title;
  final String status; // 'PUBLISHED' | 'SUPERSEDED'
  final int versionNo;
  final int publishedYear;
  final DateTime effectiveDate;
  final Map<String, dynamic> category;

  MobileNotificationDoc({
    required this.id,
    required this.documentNumber,
    required this.title,
    required this.status,
    required this.versionNo,
    required this.publishedYear,
    required this.effectiveDate,
    required this.category,
  });

  factory MobileNotificationDoc.fromJson(Map<String, dynamic> json) {
    return MobileNotificationDoc(
      id: json['id'] as String,
      documentNumber: json['documentNumber'] as String,
      title: json['title'] as String,
      status: json['status'] as String,
      versionNo: json['versionNo'] as int,
      publishedYear: json['publishedYear'] as int,
      effectiveDate: DateTime.parse(json['effectiveDate'] as String),
      category: json['category'] as Map<String, dynamic>,
    );
  }
}
```

### 4.2 Flow ที่แนะนำในแอป

1. **Bell Badge (จำนวนแจ้งเตือนที่ยังไม่ได้อ่าน):**
   - เรียก `GET /api/v1/mobile/notifications/unread-count` ตอนเปิดแอป, เมื่อแอปกลับมาจาก Background (`AppLifecycleState.resumed`), และเมื่อได้รับ Push ใน Foreground (`FirebaseMessaging.onMessage`)
2. **หน้า Notification Inbox:**
   - มี 2 แท็บหรือฟิลเตอร์: **ทั้งหมด** (`unreadOnly=false`) และ **ยังไม่ได้อ่าน** (`unreadOnly=true`)
   - ใช้ `meta.unreadCount` อัปเดต state ของ Bell Badge ทุกครั้งที่โหลดหน้านี้
   - เมื่อแตะรายการที่ `isRead == false`: เรียก `POST /api/v1/mobile/notifications/{id}/read` (อัปเดต UI + Badge จาก `data.unreadCount`) แล้วนำทางไป `/documents/detail` ด้วย `item.documentId`
   - ปุ่ม **"อ่านทั้งหมด"**: เรียก `POST /api/v1/mobile/notifications/read-all` แล้วอัปเดตทุกรายการเป็น `isRead = true` และตั้ง Badge เป็น `0`
3. **เมื่อผู้ใช้แตะ FCM Push Notification:**
   - ใน `getInitialMessage()` / `onMessageOpenedApp` ให้เปิดหน้า `/documents/detail` ด้วย `documentId` และเรียก `POST /api/v1/mobile/notifications/documents/{documentId}/read` แบบ non-blocking เพื่ออัปเดต `unreadCount` ให้ตรงกัน

```dart
Future<void> openFromPushMessage(RemoteMessage? message) async {
  final documentId = message?.data['documentId'];
  if (documentId == null || documentId.isEmpty) return;

  // 1. เปิดหน้าเอกสารทันที
  navigatorKey.currentState?.pushNamed('/documents/detail', arguments: documentId);

  // 2. ตัดสถานะ unread ใน Inbox และอัปเดต badge
  try {
    final res = await dio.post('/api/v1/mobile/notifications/documents/$documentId/read');
    final unreadCount = res.data['data']['unreadCount'] as int;
    notificationBadgeNotifier.value = unreadCount;
  } catch (_) {
    // non-fatal: จะ sync ใหม่อีกครั้งตอนเรียก unread-count
  }
}
```

---

## 5. ข้อควรตรวจสอบเพิ่มเติมสำหรับ FCM Push

1. **Firebase Project ID:** ตรวจสอบว่า `google-services.json` (Android) และ `GoogleService-Info.plist` (iOS) ชี้ไปที่โปรเจกต์ **`notifications-34d5e`** ตรงกับ Backend
2. **Android Notification Channel:** ต้องสร้าง `AndroidNotificationChannel` ด้วย ID **`edl_legal_announcements`** และ `Importance.high` ตอนเปิดแอป (ตรงกับ `android.notification.channelId` ที่ Backend ส่ง)
3. **Foreground Notification:** เมื่อแอปเปิดอยู่หน้าจอ (Foreground) OS จะไม่เด้งแบนเนอร์ให้อัตโนมัติ ต้องจับ `FirebaseMessaging.onMessage` เพื่อแสดง Local Notification / In-App Banner และรีเฟรช `unreadCount`
4. **การเก็บ `fcmToken` ปัจจุบัน (Single-Device):**
   - `POST /api/v1/mobile/sync-device` รับ `{ "fcmToken": "...", "platform": "ANDROID" | "IOS" | "WEB" }` (ไม่มี `deviceId`)
   - Backend เก็บได้ **1 `fcmToken` ล่าสุดต่อ 1 พนักงาน** หากนำ `employeeId` เดียวกันไปทดสอบพร้อมกัน 2 เครื่อง เครื่องล่าสุดจะทับและ unsubscribe เครื่องก่อนหน้าออกจาก topic `all_employees`
   - ตอน Logout หากไม่ต้องการให้เครื่องรับแจ้งเตือนต่อ ให้เรียก `FirebaseMessaging.instance.deleteToken()` บนอุปกรณ์

---

## 6. ทดสอบ API ด้วย cURL

```bash
# 1. ขอ Employee Bearer Token
TOKEN=$(curl -s -X POST "https://hrlegal.edl.com.la/api/v1/mobile/auth/session" \
  -H "Content-Type: application/json" \
  -H "X-App-Key: <MOBILE_APP_KEY>" \
  -d '{"employeeId":"EDL-0042","fullName":"Somphone Keomany"}' \
  | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.data.accessToken)")

# 2. ดูจำนวนแจ้งเตือนที่ยังไม่ได้อ่าน
curl -H "Authorization: Bearer $TOKEN" \
  "https://hrlegal.edl.com.la/api/v1/mobile/notifications/unread-count"

# 3. ดึงรายการแจ้งเตือนที่ยังไม่ได้อ่าน
curl -H "Authorization: Bearer $TOKEN" \
  "https://hrlegal.edl.com.la/api/v1/mobile/notifications?unreadOnly=true&page=1&limit=20"

# 4. ทำเครื่องหมายว่าอ่านแล้ว 1 รายการ (แทน 20 ด้วย id จริง)
curl -X POST -H "Authorization: Bearer $TOKEN" \
  "https://hrlegal.edl.com.la/api/v1/mobile/notifications/20/read"

# 5. ทำเครื่องหมายว่าอ่านแล้วตาม documentId
curl -X POST -H "Authorization: Bearer $TOKEN" \
  "https://hrlegal.edl.com.la/api/v1/mobile/notifications/documents/<DOCUMENT_UUID>/read"

# 6. ทำเครื่องหมายว่าอ่านแล้วทั้งหมด
curl -X POST -H "Authorization: Bearer $TOKEN" \
  "https://hrlegal.edl.com.la/api/v1/mobile/notifications/read-all"
```

---

## 7. Checklist สำหรับทีม Mobile (Update 2026-12-17)

- [ ] เพิ่ม Bell Badge โดยดึงจาก `GET /api/v1/mobile/notifications/unread-count` (ตอนเปิดแอป / resume / `onMessage`)
- [ ] สร้างหน้า Notification Inbox รองรับแท็บ "ทั้งหมด" และ "ยังไม่ได้อ่าน" (`unreadOnly=true`) พร้อม pagination
- [ ] แสดงสัญลักษณ์แยก `type` (`NEW` vs `REVISION`), สถานะ `isRead`, และป้าย `ຖືກລົບລ້າງ` เมื่อ `document.status == 'SUPERSEDED'`
- [ ] เมื่อแตะรายการใน Inbox ให้เรียก `POST /api/v1/mobile/notifications/:id/read` แล้วเปิดหน้า `/documents/detail`
- [ ] เพิ่มปุ่ม "อ่านทั้งหมด" เรียก `POST /api/v1/mobile/notifications/read-all`
- [ ] เมื่อแตะ Push Notification ให้เรียก `POST /api/v1/mobile/notifications/documents/:documentId/read` เพื่ออัปเดต Badge ให้ตรงกับ Inbox
- [ ] ตรวจสอบ Android Channel ID `edl_legal_announcements` และ Foreground `onMessage` handler
- [ ] ทดสอบ Push โดยใช้ `employeeId` แยกต่อเครื่อง (ไม่แชร์ `employeeId` เดียวกันระหว่าง 2 เครื่องพร้อมกัน)

> **หมายเหตุสำหรับทีม Backend (ก่อนส่งให้ทีม Mobile ทดสอบบน Server):**
> อัปเดตโค้ดขึ้น Server และรัน `docker compose --env-file .env.docker up -d --build` เพื่อให้ service `migrate` รัน migration `20261217080000_mobile_notification_reads` และสตาร์ท `backend` เวอร์ชันใหม่
