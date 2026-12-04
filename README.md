# Fuel API

REST API คำนวณปริมาณน้ำมันและค่าน้ำมันตามประเภทรถและระยะทาง และเก็บประวัติการคำนวณไว้ใน PostgreSQL
สร้างด้วย Node.js + Express 5 รันได้ทั้งด้วย Docker Compose และ Kubernetes (k3s) มี CI ที่สแกนความปลอดภัยก่อน push image

## ภาพรวม

```
 Windows                 GitHub                          lab01 (Ubuntu + k3s)
 ┌─────────────┐  push  ┌──────────────────────┐  pull  ┌────────────────────────────┐
 │ edit code   │ ─────▶ │ GitHub Actions (CI)  │ ─────▶ │ namespace: fuel            │
 │ git commit  │        │ gitleaks → build →   │ image  │                            │
 └─────────────┘        │ trivy → push to GHCR │        │  Service api               │
                        └──────────────────────┘        │   ├─ api pod 1 ─┐          │
                                                        │   └─ api pod 2 ─┤          │
                                                        │                 ▼          │
                                                        │  Service db → db pod → PVC │
                                                        └────────────────────────────┘
```

กฎของโปรเจกต์: **แก้ไฟล์ commit และ push จาก Windows เท่านั้น** ส่วน lab01 ทำแค่ `git pull` แล้วรัน

## สารบัญ

- [API](#api)
- [การตั้งค่า](#การตั้งค่า)
- [รันด้วย Docker Compose](#รันด้วย-docker-compose)
- [CI](#ci)
- [รันบน Kubernetes](#รันบน-kubernetes)
- [การทดสอบ](#การทดสอบ)
- [รันแบบไม่ใช้ Docker](#รันแบบไม่ใช้-docker)
- [ความปลอดภัย](#ความปลอดภัย)
- [โครงสร้างโปรเจกต์](#โครงสร้างโปรเจกต์)

## API

Base URL ขึ้นกับวิธีที่รัน:

| วิธีรัน | Base URL |
|---|---|
| Docker Compose | `http://127.0.0.1:8888` |
| Kubernetes (ผ่าน port-forward) | `http://localhost:8888` |
| รันตรงด้วย node | `http://localhost:8789` |

| Method | Path | ทำอะไร |
|---|---|---|
| `GET` | `/` | บอกชื่อ service, port และ `hostname` (ชื่อ container หรือ pod ที่ตอบ) |
| `GET` | `/health` | เช็คว่าแอปต่อ db ได้ไหม |
| `GET` | `/vehicles` | รายการรถทั้งหมด |
| `POST` | `/calculate-fuel` | คำนวณค่าน้ำมัน และบันทึกลงประวัติ |
| `GET` | `/trips` | ประวัติการคำนวณ 50 รายการล่าสุด (ใหม่สุดขึ้นก่อน) |

### `GET /`

```json
{ "service": "fuel-api", "port": 8888, "hostname": "api-59f8dcc5d7-gsg9g" }
```

### `GET /health`

| Status | Response | ความหมาย |
|---|---|---|
| `200` | `{ "status": "ok" }` | แอปต่อ db ได้ |
| `503` | `{ "status": "db down" }` | แอปทำงานอยู่ แต่ต่อ db ไม่ได้ |

### `GET /vehicles`

```json
{
  "success": true,
  "data": [
    { "id": 1, "name": "รถกระบะ 4 ล้อ", "fuelRate": 10 },
    { "id": 2, "name": "รถบรรทุก 6 ล้อ", "fuelRate": 5 }
  ]
}
```

`fuelRate` คือระยะทางที่วิ่งได้ต่อน้ำมัน 1 ลิตร (กม./ลิตร) แอปจะสร้างรถ 2 คันนี้ให้เองตอนเริ่มทำงานครั้งแรก

### `POST /calculate-fuel`

ต้องส่ง header `Content-Type: application/json`

| Field | จำเป็น | คำอธิบาย |
|---|---|---|
| `vehicleId` | ✅ | `id` ของรถ ต้องเป็นจำนวนเต็ม (`1` หรือ `"1"` ก็ได้) |
| `distance` | ✅ | ระยะทาง (กม.) ต้องมากกว่า 0 |

```json
{ "vehicleId": 1, "distance": 100 }
```

สูตร (ปัดทศนิยม 2 ตำแหน่ง):

```
litersUsed = distance / fuelRate
totalCost  = litersUsed × FUEL_PRICE_PER_LITER
```

Response `200` (ราคา 35 บาท/ลิตร):

```json
{
  "success": true,
  "data": { "vehicle": "รถกระบะ 4 ล้อ", "distance": 100, "litersUsed": 10, "totalCost": 350 }
}
```

ทุกครั้งที่คำนวณสำเร็จ แอปจะบันทึกหนึ่งแถวลงตาราง `trips`

| Status | กรณี |
|---|---|
| `400` | ไม่ส่ง `vehicleId` / `vehicleId` ไม่ใช่จำนวนเต็ม / `distance` ไม่ได้ส่งหรือ ≤ 0 → `{ "success": false, "message": "กรุณาระบุ รหัสรถและระยะทาง" }` |
| `404` | ไม่มีรถ `id` นี้ → `{ "success": false, "message": "ไม่พบรถที่ระบุ" }` |
| `500` | ไม่ได้ส่ง header `Content-Type: application/json` หรือ db ล่ม (ได้หน้า error เป็น HTML) |

### `GET /trips`

```json
{
  "success": true,
  "data": [
    { "id": 1, "vehicle": "รถกระบะ 4 ล้อ", "distance": 100, "litersUsed": 10, "totalCost": 350, "createdAt": "2026-12-01T01:26:37.357Z" }
  ]
}
```

## การตั้งค่า

แอปอ่านค่าทั้งหมดจาก environment variable

| ตัวแปร | ค่าเริ่มต้นใน code | ค่าที่ใช้จริง | ความหมาย |
|---|---|---|---|
| `PORT` | `8789` | `8888` (ตั้งใน Dockerfile) | port ที่แอปรอรับ |
| `HOST` | `127.0.0.1` | `0.0.0.0` (ตั้งใน Dockerfile) | `127.0.0.1` = รับเฉพาะจากเครื่องตัวเอง, `0.0.0.0` = รับจากทุก network |
| `SERVICE_NAME` | `fuel-api` | ConfigMap `fuel-config` (K8s) | ชื่อที่ `GET /` ตอบกลับ |
| `FUEL_PRICE_PER_LITER` | `35` | ConfigMap `fuel-config` (K8s) | ราคาน้ำมัน (บาท/ลิตร) |
| `PGHOST` | `localhost` | `db` | ชื่อเครื่อง db |
| `PGUSER` | ชื่อ user ของ OS | `fuel` | user ของ db |
| `PGPASSWORD` | - | `.env` (compose) / Secret `fuel-db` (K8s) | รหัสผ่าน db **ห้ามเขียนลงไฟล์ที่อยู่ใน Git** |
| `PGDATABASE` | เท่ากับ `PGUSER` | `fuel` | ชื่อฐานข้อมูล |

ตัวแปร `PG*` เป็นชื่อมาตรฐานที่ library `pg` อ่านเองโดยอัตโนมัติ

## รันด้วย Docker Compose

ต้องมี Docker และ Docker Compose plugin
compose จะดึง image จาก GHCR ที่ CI build และสแกนไว้แล้ว เครื่องที่รันจึงไม่ต้อง build เอง

**1. clone**

```bash
git clone https://github.com/nemeow0w0/fuel-api.git && cd fuel-api
```

**2. สร้างไฟล์ `.env`** ระบบจะสุ่มรหัสผ่านให้ คุณไม่ต้องพิมพ์และไม่ต้องเห็นรหัสเลย

```bash
(umask 077; echo "PG_PASS=$(openssl rand -hex 24)" > .env)
```

```bash
ls -l .env
```

ต้องเห็น `-rw-------` คืออ่านได้แค่เจ้าของไฟล์ ห้าม `cat` หรือเปิดไฟล์นี้ดู

**3. เปิด**

```bash
docker compose up -d
```

```bash
docker compose ps
```

รอจน api ขึ้น `(healthy)`

**4. ทดสอบ**

```bash
curl http://127.0.0.1:8888/health
```

**ปิด**

| คำสั่ง | ผลที่ได้ |
|---|---|
| `docker compose down` | ลบ container แต่ข้อมูลใน volume `pgdata` **ยังอยู่** |
| `docker compose down -v` | ลบ volume ด้วย **ข้อมูลหายหมด** ใช้หลัง backup และเช็คไฟล์แล้วเท่านั้น |

### Backup / Restore (compose)

Backup ไฟล์จะตั้งชื่อตามวันที่ให้เอง:

```bash
mkdir -p -m 700 ~/backups
```

```bash
docker compose exec -T db pg_dump -U fuel -d fuel --clean --if-exists > ~/backups/fuel-$(date +%F).sql
```

```bash
ls -l ~/backups
```

ขนาดไฟล์ต้องไม่ใช่ 0 ถ้าเป็น 0 แปลว่า backup ไม่สำเร็จ

Restore ให้เปลี่ยนชื่อไฟล์ให้ตรงกับไฟล์จริงที่เห็นใน `ls`:

```bash
docker compose exec -T db psql -U fuel -d fuel < ~/backups/fuel-2026-12-01.sql
```

`--clean --if-exists` จะลบตารางเดิมก่อนแล้วสร้างใหม่ ข้อมูลหลัง restore จึงตรงกับในไฟล์ backup ทุกแถว ข้อมูลที่เพิ่มหลัง backup จะหายไป

### อัปเดตเป็นเวอร์ชันใหม่ (compose)

1. push code แล้วรอ CI ผ่าน
2. แก้ `image:` ใน `compose.yaml` เป็น tag ใหม่ (tag คือ commit sha แบบเต็ม)
3. บน lab01: `git pull` แล้ว `docker compose up -d`

## CI

ไฟล์ [.github/workflows/ci.yml](.github/workflows/ci.yml) ทำงานทุกครั้งที่ push เข้า `main` บนเครื่องของ GitHub (`ubuntu-latest`)

| ขั้น | ทำอะไร | ถ้าไม่ผ่าน |
|---|---|---|
| 1. Checkout | ดึง code พร้อมประวัติทั้งหมด (`fetch-depth: 0`) | - |
| 2. Gitleaks | หารหัสผ่าน/token ในทุก commit ที่เคยมี | หยุด ไม่ build |
| 3. Build | `docker build` ได้ image `ghcr.io/nemeow0w0/fuel-api:<commit sha>` | หยุด |
| 4. Trivy | สแกนช่องโหว่ระดับ HIGH และ CRITICAL ใน image | หยุด **ไม่ push** |
| 5. Login GHCR | ใช้ `GITHUB_TOKEN` ส่งผ่าน stdin | หยุด |
| 6. Push | ส่ง image ขึ้น GHCR | - |

image ที่อยู่บน GHCR จึงเป็น image ที่ผ่านการสแกนแล้วทั้งหมด action และ image ของเครื่องมือทุกตัวใน CI ถูก pin ด้วย sha เพื่อกันการถูกสลับของ

## รันบน Kubernetes

ต้องมี k3s รันอยู่แล้ว (วิธีติดตั้งดูได้ที่ [devops-lab](https://github.com/nemeow0w0/devops-lab)) และเครื่องต้องเปิด AppArmor (Ubuntu เปิดไว้เป็นค่าเริ่มต้น)

| ไฟล์ | สร้างอะไร |
|---|---|
| `k8s/namespace.yaml` | namespace `fuel` บังคับกฎ Pod Security ระดับ `restricted` |
| `k8s/configmap.yaml` | `fuel-config`: ราคาน้ำมัน และชื่อ service |
| `k8s/apparmor/fuel-db` | AppArmor profile ของ db (ติดตั้งลงเครื่อง ไม่ได้ใช้ `kubectl apply`) |
| `k8s/db.yaml` | PVC 1Gi + Deployment `db` (1 ตัว) + Service `db` |
| `k8s/api.yaml` | Deployment `api` (2 ตัว, ระบุ image ด้วย digest) + Service `api` |
| `k8s/networkpolicy.yaml` | ปิดขาเข้าทั้งหมด → db รับเฉพาะจาก api → api รับที่ port 8888 |
| `k8s/rbac.yaml` | ServiceAccount `deployer` ที่ทำได้แค่ดูและแก้ Deployment |
| Secret `fuel-db` | **ไม่มีไฟล์** สร้างด้วยคำสั่งบนเครื่องเท่านั้น |

### ติดตั้ง (ต้องทำตามลำดับนี้)

รันทีละบรรทัด

**1. ติดตั้ง AppArmor profile** (ทำครั้งเดียวต่อเครื่อง ต้องทำก่อน db จะเริ่มได้)

```bash
sudo cp k8s/apparmor/fuel-db /etc/apparmor.d/fuel-db
```

```bash
sudo apparmor_parser -r /etc/apparmor.d/fuel-db
```

```bash
sudo aa-status | grep fuel-db
```

**2. สร้าง namespace ก่อน** (Secret ต้องมี namespace ให้ลงก่อน)

```bash
kubectl apply -f k8s/namespace.yaml
```

**3. สร้าง Secret** ระบบจะสุ่มรหัสผ่านให้ ไม่มีรหัสโผล่บนจอ

```bash
kubectl create secret generic fuel-db -n fuel --from-literal=PG_PASS="$(openssl rand -hex 24)"
```

**4. ที่เหลือทั้งหมด**

```bash
kubectl apply -f k8s/
```

```bash
kubectl get pods -n fuel
```

ต้องเห็น api 2 ตัวและ db 1 ตัว ทุกตัว `1/1 Running`

### ทดสอบจาก lab01 (ใช้ 2 หน้าต่าง)

**หน้าต่าง 1** เปิดทางเข้าชั่วคราว แล้วปล่อยค้างไว้:

```bash
kubectl port-forward svc/api 8888:8888 -n fuel
```

**หน้าต่าง 2**:

```bash
curl http://localhost:8888/health
```

port-forward จะต่อตรงไปที่ pod **ตัวเดียว** ถ้า pod นั้นถูกลบ ต้องสั่ง port-forward ใหม่

### เปลี่ยนราคาน้ำมัน

1. Windows: แก้ `FUEL_PRICE_PER_LITER` ใน `k8s/configmap.yaml` (ใส่ในเครื่องหมายคำพูด เช่น `"40"`) → commit → push
2. lab01: `git pull`
3. lab01: `kubectl apply -f k8s/configmap.yaml`
4. lab01: `kubectl rollout restart deployment/api -n fuel` (ต้องทำ เพราะแอปอ่าน env แค่ครั้งเดียวตอนเริ่ม)

### อัปเดตแอปเป็นเวอร์ชันใหม่

1. Windows: แก้ code → commit → push แล้วรอ CI ผ่าน
2. เปิด log ของขั้น **Push Image** ใน CI จะเห็นบรรทัด `digest: sha256:...`
3. Windows: แก้ `image:` ใน `k8s/api.yaml` เป็น `ghcr.io/nemeow0w0/fuel-api@sha256:...` → commit → push
4. lab01: `git pull` แล้ว `kubectl apply -f k8s/api.yaml`

K8s จะค่อยๆ เปลี่ยน api ทีละตัว ระบบจึงไม่หยุดตอบระหว่างอัปเดต

### Backup / Restore (K8s)

Backup ด้วยสคริปต์ (รันบน lab01):

```bash
./scripts/backup-db.sh
```

ได้ไฟล์ `~/backups/fuel/fuel-YYYYMMDD-HHMMSS.sql.gz` (สิทธิ์ 600) และลบไฟล์ที่เก่ากว่า 7 วันให้เอง เปลี่ยนค่าได้ด้วย env `NAMESPACE`, `BACKUP_DIR`, `KEEP_DAYS`

ซ้อม restore ลงฐานข้อมูลแยก `fuel_restore` (ไม่แตะข้อมูลจริง):

```bash
latest=$(ls -1t ~/backups/fuel/fuel-*.sql.gz | head -1)
kubectl exec deploy/db -n fuel -- psql -U fuel -d postgres -c "CREATE DATABASE fuel_restore"
zcat "$latest" | kubectl exec -i deploy/db -n fuel -- psql -U fuel -d fuel_restore -v ON_ERROR_STOP=1 -q
```

เทียบจำนวนแถว**ทุกตาราง** (`vehicles`, `trips`) ระหว่าง `-d fuel` กับ `-d fuel_restore` ต้องเท่ากัน:

```bash
kubectl exec deploy/db -n fuel -- psql -U fuel -d fuel_restore -tAc "SELECT count(*) FROM trips"
```

เสร็จแล้วลบทิ้ง:

```bash
kubectl exec deploy/db -n fuel -- psql -U fuel -d postgres -c "DROP DATABASE fuel_restore"
```

- restore ต้องมี `-i` ถ้าลืม จะได้ exit 0 แต่ไม่มีข้อมูลเข้าไปเลย
- ต้องใช้ `-U fuel` เพราะ db นี้ไม่มี user `postgres`
- กู้ของจริง (⚠️ ยังไม่ได้ซ้อม): scale api เป็น 0 → `DROP DATABASE fuel` แล้ว `CREATE DATABASE fuel` → restore แบบด้านบนแต่ใช้ `-d fuel` → scale api กลับเป็น 2
- ⚠️ backup อยู่บนเครื่องเดียวกับ db ถ้าเครื่องพังจะหายไปด้วยกัน

## การทดสอบ

### API

ตัวเลขในตารางคิดที่ราคา 35 บาท/ลิตร ถ้าใช้ K8s ที่ ConfigMap ตั้งไว้ 40 ให้คูณตาม

| # | Request | ผลที่ต้องได้ |
|---|---|---|
| 1 | `GET /vehicles` | `200` รถ 2 คัน |
| 2 | `POST` `{"vehicleId":1,"distance":100}` | `200` `litersUsed: 10`, `totalCost: 350` |
| 3 | `POST` `{"vehicleId":2,"distance":250}` | `200` `litersUsed: 50`, `totalCost: 1750` |
| 4 | `POST` `{"vehicleId":1}` | `400` |
| 5 | `POST` `{"vehicleId":99,"distance":100}` | `404` |
| 6 | `POST` `{"vehicleId":"1","distance":100}` | `200` (`"1"` ถูกแปลงเป็นตัวเลข) |
| 7 | `GET /trips` หลังทำข้อ 2–3 | มี trip ใหม่ขึ้นบนสุด |

### Kubernetes (ผลจริง 2026-12-01)

| ทดสอบ | วิธี | ผลที่ได้ |
|---|---|---|
| Pod Security | สร้าง pod ทดสอบใน `fuel` แบบไม่มี securityContext | `Forbidden: violates PodSecurity "restricted"` ✅ |
| AppArmor | `kubectl exec deploy/db -n fuel -- cat /proc/1/attr/current` | `fuel-db//&unconfined (enforce)` ✅ |
| NetworkPolicy (ก่อนใส่) | ต่อ db จาก namespace `default` | `accepting connections` |
| NetworkPolicy (หลังใส่) | ต่อ db จาก namespace `default` | `no response` ✅ |
| api ยังเข้าได้ | เรียก `http://api.fuel:8888/health` จาก `default` | `{"status":"ok"}` ✅ |
| ConfigMap | POST 100 กม. รถ 1 | `380` → แก้เป็น 40 + rollout restart → `400` ✅ |
| ย้ายข้อมูล | restore ไฟล์ backup จาก compose เข้า K8s | trip เดิมจาก compose กลับมาครบ ✅ |
| แบ่งงาน | เรียก `/` ผ่าน Service 6 ครั้ง | เห็น hostname 2 ชื่อ ✅ |
| ซ่อมตัวเอง | ลบ api pod 1 ตัว | สร้างตัวใหม่ให้เอง Service ยังตอบได้ ✅ |

### Backup (ผลจริง 2026-12-04)

| ทดสอบ | ผลที่ได้ |
|---|---|
| `./scripts/backup-db.sh` | `backup OK`, ไฟล์ `-rw-------`, มีข้อมูลรถและ trip จริง ✅ |
| `NAMESPACE=wrong ./scripts/backup-db.sh` | exit 1, ไม่มีไฟล์ใหม่และไม่มี `.part` ค้าง ✅ |
| ไฟล์ปลอมอายุ 10 วัน แล้วรันสคริปต์ | ไฟล์ปลอมถูกลบ ✅ |
| ซ้อม restore ลง `fuel_restore` | `vehicles` 2/2, `trips` 2/2, ใช้เวลา 0.14 วินาที ✅ |

คำสั่งทดสอบ NetworkPolicy (สร้าง pod ชั่วคราวใน `default` แล้วลบทิ้งเองเมื่อจบ):

```bash
kubectl run nettest -n default --rm -i --restart=Never --image=postgres:18.6-alpine3.24 --command -- pg_isready -h db.fuel -p 5432 -t 3
```

คำสั่งทดสอบการแบ่งงาน (เรียกผ่าน Service จากใน cluster):

```bash
kubectl exec deploy/api -n fuel -- sh -c 'for i in 1 2 3 4 5 6; do wget -qO- http://api:8888/; echo; done'
```

## รันแบบไม่ใช้ Docker

ใช้ตอนพัฒนา ต้องมี PostgreSQL อยู่แล้ว และมีไฟล์ `.env` ที่ตั้ง `PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` (แอปโหลด `.env` เองผ่าน `dotenv`)

```bash
npm install
```

```bash
npm start
```

`npm start` ใช้ nodemon ซึ่งจะรีสตาร์ทแอปให้เองทุกครั้งที่แก้ไฟล์ (nodemon อยู่ใน `devDependencies` จึงไม่ถูกใส่ลงใน image)

ถ้าจะรันบน server ด้วย PM2 มีไฟล์ [`ecosystem.config.cjs`](ecosystem.config.cjs) ให้แล้ว (ตั้ง `HOST=0.0.0.0` และ port `8789`):

```bash
pm2 start ecosystem.config.cjs --env production
```

## ความปลอดภัย

- API นี้**ไม่มีระบบยืนยันตัวตน** ใช้ในเครือข่ายที่ไว้ใจได้เท่านั้น ห้ามเปิด port ออก internet
- รหัสผ่าน db ไม่เคยอยู่ใน Git: compose อ่านจาก `.env` (สิทธิ์ 600) ส่วน K8s อ่านจาก Secret ที่สร้างบนเครื่อง
- CI สแกนหารหัสผ่าน (Gitleaks) และช่องโหว่ (Trivy) ก่อน push image ทุกครั้ง
- image ไม่มี npm, npx และ curl และรันด้วย user `node` (ไม่ใช่ root)
- K8s: Pod Security `restricted`, seccomp, ตัด capabilities ทั้งหมด, AppArmor ของ db, root filesystem ของ api เป็นแบบอ่านอย่างเดียว, NetworkPolicy, ไม่มี token ของ K8s ใน pod, และกำหนด resource limits ทุกตัว

## โครงสร้างโปรเจกต์

```
fuel-api/
├── index.js                  # Express app และ API ทั้งหมด
├── package.json
├── package-lock.json
├── Dockerfile                # สร้าง image
├── .dockerignore             # ไฟล์ที่ไม่ให้เข้า image (.env, node_modules)
├── compose.yaml              # รัน api + db ด้วย Docker Compose
├── ecosystem.config.cjs      # ตั้งค่า PM2 (รันแบบไม่ใช้ Docker)
├── .github/workflows/ci.yml  # CI: gitleaks → build → trivy → push
├── .gitattributes            # ไฟล์ .sh ใช้ LF เสมอ
├── scripts/backup-db.sh      # backup db จาก pod + ลบ backup เก่า
├── k8s/
│   ├── namespace.yaml
│   ├── configmap.yaml
│   ├── db.yaml
│   ├── api.yaml
│   ├── networkpolicy.yaml
│   ├── rbac.yaml
│   └── apparmor/fuel-db      # AppArmor profile ของ db
```
