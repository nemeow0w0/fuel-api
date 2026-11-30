import 'dotenv/config'
import express from "express";
import os from "node:os";
import pg from "pg";



const app = express();
app.use(express.json());
const PORT = process.env.PORT || 8789; // มี env PORT → ใช้ค่านั้น, ไม่มี → 8789
const HOST = process.env.HOST || "127.0.0.1"; // 0.0.0.0 = เปิดให้เครื่องอื่นในวง LAN เข้าได้, 127.0.0.1 = เฉพาะเครื่องนี้

const SERVICE_NAME = process.env.SERVICE_NAME || "fuel-api";
const FUEL_PRICE_PER_LITER = Number(process.env.FUEL_PRICE_PER_LITER || 35); // ราคาน้ำมันต่อ 1 ลิตร (ตั้งจาก env ได้)

// pg อ่าน PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE จาก env เอง
const pool = new pg.Pool({ connectionTimeoutMillis: 3000 }); // ต่อ db ไม่ได้ใน 3 วิ = error (ไม่ค้าง)
pool.on("error", (err) => {
    console.error("db connection lost:", err.message); // db ล่ม: log ไว้ แต่แอปไม่ตาย
});

// ไว้เช็คว่าตัวไหนตอบ (hostname = ชื่อ container / pod)
app.get("/", (req, res) => {
    res.json({ service: SERVICE_NAME, port: Number(PORT), hostname: os.hostname() });
});

// สำหรับ healthcheck / readiness: ต่อ db ได้ไหม
app.get("/health", async (req, res) => {
    try {
        await pool.query("SELECT 1");
        res.json({ status: "ok" });
    } catch {
        res.status(503).json({ status: "db down" });
    }
});


// 1. API ดูรายการรถทั้งหมด
app.get("/vehicles", async (req, res) => {
    const { rows } = await pool.query('SELECT id, name, fuel_rate AS "fuelRate" FROM vehicles ORDER BY id');
    res.json({
        success: true,
        data: rows,
    });
});


// 2. API คำนวณค่าน้ำมัน (และบันทึกลงประวัติ trips)
app.post("/calculate-fuel", async (req, res) => {
    const vehicleId = Number(req.body.vehicleId);
    const distance = Number(req.body.distance);

    if (!Number.isInteger(vehicleId) || !(distance > 0)) {
        return res.status(400).json({
            success: false,
            message: "กรุณาระบุ รหัสรถและระยะทาง",
        });
    }

    // ค้นหารถตาม vehicleId ($1 = ส่งค่าแยกจาก SQL กัน SQL injection)
    const { rows } = await pool.query("SELECT name, fuel_rate FROM vehicles WHERE id = $1", [vehicleId]);
    const vehicle = rows[0];
    if (!vehicle) {
        return res.status(404).json({
            success: false,
            message: "ไม่พบรถที่ระบุ",
        });
    }

    // คำนวณค่าน้ำมัน
    const litersUsed = Number((distance / vehicle.fuel_rate).toFixed(2));
    const totalCost = Number((litersUsed * FUEL_PRICE_PER_LITER).toFixed(2));

    await pool.query(
        "INSERT INTO trips (vehicle_id, distance, liters_used, total_cost) VALUES ($1, $2, $3, $4)",
        [vehicleId, distance, litersUsed, totalCost]
    );

    res.json({
        success: true,
        data: {
            vehicle: vehicle.name,
            distance,
            litersUsed,
            totalCost,
        },
    });
});


// 3. API ดูประวัติการคำนวณ (ล่าสุด 50 รายการ)
app.get("/trips", async (req, res) => {
    const { rows } = await pool.query(`
        SELECT t.id, v.name AS vehicle,
               t.distance::float8 AS distance,
               t.liters_used::float8 AS "litersUsed",
               t.total_cost::float8 AS "totalCost",
               t.created_at AS "createdAt"
        FROM trips t
        JOIN vehicles v ON v.id = t.vehicle_id
        ORDER BY t.id DESC
        LIMIT 50
    `);
    res.json({
        success: true,
        data: rows,
    });
});


// เปิด port ก่อน แม้ db ยังไม่พร้อม (healthcheck จะตอบ 503 จนกว่า db พร้อม)
const server = app.listen(PORT, HOST, () => {
    console.log(`Server running at http://localhost:${PORT}`);

    if (HOST === "0.0.0.0") {
        // แสดง IP ของเครื่องนี้ในวง LAN เพื่อให้เครื่องอื่นเรียกใช้
        for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
            for (const addr of addrs ?? []) {
                if (addr.family === "IPv4" && !addr.internal) {
                    console.log(`  LAN: http://${addr.address}:${PORT}  (${name})`);
                }
            }
        }
    }
});


// สร้างตาราง + ใส่รถ 2 คันเริ่มต้น (ลองใหม่ทุก 3 วิ จนกว่า db พร้อม)
async function initDb() {
    while (true) {
        try {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS vehicles (
                    id int PRIMARY KEY,
                    name text NOT NULL,
                    fuel_rate int NOT NULL CHECK (fuel_rate > 0)
                );
                CREATE TABLE IF NOT EXISTS trips (
                    id serial PRIMARY KEY,
                    vehicle_id int NOT NULL REFERENCES vehicles(id),
                    distance numeric(10,2) NOT NULL,
                    liters_used numeric(10,2) NOT NULL,
                    total_cost numeric(10,2) NOT NULL,
                    created_at timestamptz NOT NULL DEFAULT now()
                );
                INSERT INTO vehicles (id, name, fuel_rate) VALUES
                    (1, 'รถกระบะ 4 ล้อ', 10),
                    (2, 'รถบรรทุก 6 ล้อ', 5)
                ON CONFLICT (id) DO NOTHING;
            `);
            console.log("db ready");
            return;
        } catch (err) {
            console.error("db not ready, retry in 3s:", err.message);
            await new Promise((r) => setTimeout(r, 3000));
        }
    }
}

initDb();


// docker stop / K8s ส่ง SIGTERM: ปิด server กับ db ให้เรียบร้อย แล้วออกทันที (ไม่ต้องรอโดน kill)
process.on("SIGTERM", () => {
    console.log("SIGTERM received, shutting down");
    server.close(() => {
        pool.end().then(() => process.exit(0));
    });
});
