
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const dotenv = require('dotenv');

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 4000);
const JWT_SECRET = process.env.JWT_SECRET || 'super_maxfiy_kalitni_almashtiring';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS || 10);

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || 'reanimatsiya_tashkent',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
});

app.use(cors());
app.use(express.json());

function getSafeUser(user) {
  return {
    id: user.id,
    login: user.login,
    fullName: user.full_name,
    role: user.role,
  };
}

function getTokenFromRequest(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  return auth.slice(7);
}

async function requireAuth(req, res, next) {
  try {
    const token = getTokenFromRequest(req);
    if (!token) {
      return res.status(401).json({ message: 'Avval tizimga kiring' });
    }

    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch (error) {
      return res.status(401).json({ message: 'Sessiya muddati tugagan yoki token noto‘g‘ri' });
    }

    const { rows } = await pool.query(
      'SELECT id, login, full_name, role FROM users WHERE id = $1',
      [payload.userId]
    );

    const user = rows[0];
    if (!user) {
      return res.status(401).json({ message: 'Foydalanuvchi topilmadi' });
    }

    req.user = getSafeUser(user);
    req.tokenPayload = payload;
    next();
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Autentifikatsiyada xatolik' });
  }
}

function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ message: 'Bu amal faqat Super Admin uchun' });
  }
  next();
}

function calculatePatientFinancials(services, paid) {
  const servicesTotal = services.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const paidSafe = Number(paid || 0);
  const debt = Math.max(servicesTotal - paidSafe, 0);
  return { servicesTotal, paid: paidSafe, debt };
}

async function createTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      login TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'operator')),
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS patients (
      id SERIAL PRIMARY KEY,
      full_name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      admit_date TEXT NOT NULL,
      discharge_date TEXT DEFAULT '',
      status TEXT DEFAULT 'Oddiy',
      diagnosis TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      paid NUMERIC(14,2) NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS stock (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      unit TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS medicine_assignments (
      id SERIAL PRIMARY KEY,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      stock_id INTEGER NOT NULL REFERENCES stock(id),
      medicine TEXT NOT NULL,
      qty INTEGER NOT NULL,
      unit TEXT NOT NULL,
      before_count INTEGER NOT NULL,
      after_count INTEGER NOT NULL,
      assigned_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS patient_services (
      id SERIAL PRIMARY KEY,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      service_name TEXT NOT NULL,
      amount NUMERIC(14,2) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS patient_payments (
      id SERIAL PRIMARY KEY,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      amount NUMERIC(14,2) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
  `);
}

async function seedDatabase() {
  const userCount = await pool.query('SELECT COUNT(*)::int AS count FROM users');
  if (userCount.rows[0].count > 0) return;

  const adminHash = await bcrypt.hash('admin123', BCRYPT_ROUNDS);
  const operatorHash = await bcrypt.hash('operator123', BCRYPT_ROUNDS);

  await pool.query(
    `INSERT INTO users (login, password, full_name, role) VALUES
      ($1, $2, $3, $4),
      ($5, $6, $7, $8)`,
    ['admin', adminHash, 'Super Admin', 'admin', 'operator', operatorHash, 'Ish yurituvchi', 'operator']
  );

  await pool.query(`
    INSERT INTO stock (name, count, unit) VALUES
    ('Ceftriaxone 1g', 42, 'flakon'),
    ('NaCl 0.9% 500 ml', 18, 'dona'),
    ('Meropenem 1g', 9, 'flakon');

    INSERT INTO patients (full_name, phone, admit_date, discharge_date, status, diagnosis, notes, paid) VALUES
    ('Abdullayev Jasur', '+998901112233', '2026-03-28', '', 'VIP', 'Pnevmoniya', 'Kuzatuvda', 3650000),
    ('Karimova Mohira', '+998909998877', '2026-03-27', '2026-03-29', 'Qarzdor', 'Sepsis', 'Davolash yakunlangan', 250000);

    INSERT INTO patient_services (patient_id, service_name, amount) VALUES
    (1, 'Yotoq xizmati', 1200000),
    (1, 'Dorilar', 2500000),
    (1, 'Laboratoriya', 1300000),
    (2, 'Reanimatsiya xizmati', 1500000);

    INSERT INTO patient_payments (patient_id, amount) VALUES
    (1, 3650000),
    (2, 250000);
  `);
}

async function migratePlaintextPasswords() {
  const { rows } = await pool.query('SELECT id, password FROM users');
  for (const row of rows) {
    const password = row.password || '';
    if (!password.startsWith('$2a$') && !password.startsWith('$2b$') && !password.startsWith('$2y$')) {
      const hashed = await bcrypt.hash(password, BCRYPT_ROUNDS);
      await pool.query('UPDATE users SET password = $1 WHERE id = $2', [hashed, row.id]);
    }
  }
}

async function getPatientById(patientId) {
  const patientResult = await pool.query('SELECT * FROM patients WHERE id = $1', [patientId]);
  const patient = patientResult.rows[0];
  if (!patient) return null;

  const servicesResult = await pool.query(
    'SELECT id, service_name AS "serviceName", amount, created_at AS "createdAt" FROM patient_services WHERE patient_id = $1 ORDER BY id DESC',
    [patientId]
  );

  const medicinesResult = await pool.query(
    `SELECT id, stock_id AS "stockId", medicine, qty, unit, before_count AS before, after_count AS after,
            assigned_at AS "assignedAt"
     FROM medicine_assignments
     WHERE patient_id = $1
     ORDER BY id DESC`,
    [patientId]
  );

  const paymentsResult = await pool.query(
    'SELECT COALESCE(SUM(amount), 0)::numeric AS total_paid FROM patient_payments WHERE patient_id = $1',
    [patientId]
  );

  const financials = calculatePatientFinancials(servicesResult.rows, paymentsResult.rows[0].total_paid);

  return {
    id: patient.id,
    fullName: patient.full_name,
    phone: patient.phone,
    admitDate: patient.admit_date,
    dischargeDate: patient.discharge_date,
    status: patient.status,
    diagnosis: patient.diagnosis,
    notes: patient.notes,
    medicines: medicinesResult.rows,
    services: servicesResult.rows,
    paid: Number(financials.paid),
    servicesTotal: Number(financials.servicesTotal),
    debt: Number(financials.debt),
    medicineCount: medicinesResult.rows.length,
    serviceCount: servicesResult.rows.length,
  };
}

async function getAllPatients() {
  const result = await pool.query('SELECT id FROM patients ORDER BY id DESC');
  const patients = [];
  for (const row of result.rows) {
    patients.push(await getPatientById(row.id));
  }
  return patients;
}

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, message: 'Server va PostgreSQL ishlayapti' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ ok: false, message: 'Database ulanmagan' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { login, password } = req.body;
    if (!login || !password) {
      return res.status(400).json({ message: 'Login va parol majburiy' });
    }

    const { rows } = await pool.query(
      'SELECT id, login, password, full_name, role FROM users WHERE login = $1',
      [login]
    );
    const user = rows[0];

    const isValid = user ? await bcrypt.compare(password, user.password) : false;
    if (!user || !isValid) {
      return res.status(401).json({ message: 'Login yoki parol noto‘g‘ri' });
    }

    const token = jwt.sign(
      {
        userId: user.id,
        role: user.role,
        login: user.login,
      },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    res.json({ token, user: getSafeUser(user) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Login xatosi' });
  }
});

app.get('/api/me', requireAuth, async (req, res) => {
  res.json({ user: req.user });
});

app.post('/api/logout', requireAuth, async (req, res) => {
  res.json({ success: true, message: 'Sessiya client tomonda yopiladi' });
});

app.get('/api/patients', requireAuth, async (req, res) => {
  try {
    const patients = await getAllPatients();
    res.json(patients);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Bemorlarni olishda xatolik' });
  }
});

app.post('/api/patients', requireAuth, async (req, res) => {
  try {
    const { fullName, phone = '', admitDate, dischargeDate = '', status = 'Oddiy', diagnosis = '', notes = '' } = req.body;
    if (!fullName || !admitDate) {
      return res.status(400).json({ message: 'Ism va kelgan sana majburiy' });
    }

    const insertResult = await pool.query(
      `INSERT INTO patients (full_name, phone, admit_date, discharge_date, status, diagnosis, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [fullName, phone, admitDate, dischargeDate, status, diagnosis, notes]
    );

    const patient = await getPatientById(insertResult.rows[0].id);
    res.status(201).json(patient);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Bemorni saqlashda xatolik' });
  }
});

app.delete('/api/patients/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const result = await pool.query('DELETE FROM patients WHERE id = $1', [id]);
    if (!result.rowCount) {
      return res.status(404).json({ message: 'Bemor topilmadi' });
    }
    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Bemorni o‘chirishda xatolik' });
  }
});

app.get('/api/stock', requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, name, count, unit FROM stock ORDER BY id ASC');
    res.json(rows.map((row) => ({ ...row, count: Number(row.count) })));
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Skladni olishda xatolik' });
  }
});

app.post('/api/assign-medicine', requireAuth, async (req, res) => {
  const client = await pool.connect();
  try {
    const { patientId, stockId, qty } = req.body;
    const quantity = Number(qty);
    if (!patientId || !stockId || !quantity) {
      return res.status(400).json({ message: 'Bemor, dori va miqdor majburiy' });
    }
    if (quantity <= 0) {
      return res.status(400).json({ message: 'Miqdor 0 dan katta bo‘lishi kerak' });
    }

    await client.query('BEGIN');

    const patientResult = await client.query('SELECT id, full_name FROM patients WHERE id = $1 FOR UPDATE', [patientId]);
    const patient = patientResult.rows[0];
    if (!patient) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Bemor topilmadi' });
    }

    const stockResult = await client.query('SELECT id, name, count, unit FROM stock WHERE id = $1 FOR UPDATE', [stockId]);
    const stockItem = stockResult.rows[0];
    if (!stockItem) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Dori topilmadi' });
    }

    if (Number(stockItem.count) < quantity) {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: `Omborda yetarli dori yo‘q. Hozir ${stockItem.count} ${stockItem.unit} bor.` });
    }

    const before = Number(stockItem.count);
    const after = before - quantity;

    await client.query('UPDATE stock SET count = $1 WHERE id = $2', [after, stockId]);

    const insertResult = await client.query(
      `INSERT INTO medicine_assignments (patient_id, stock_id, medicine, qty, unit, before_count, after_count)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, stock_id AS "stockId", medicine, qty, unit, before_count AS before, after_count AS after, assigned_at AS "assignedAt"`,
      [patientId, stockId, stockItem.name, quantity, stockItem.unit, before, after]
    );

    await client.query('COMMIT');

    res.json({
      success: true,
      message: `${stockItem.name} ${patient.full_name} ga biriktirildi`,
      assignment: insertResult.rows[0],
      stock: { id: stockItem.id, name: stockItem.name, count: after, unit: stockItem.unit },
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error(error);
    res.status(500).json({ message: 'Dori biriktirishda xatolik' });
  } finally {
    client.release();
  }
});

app.post('/api/patient-services', requireAuth, async (req, res) => {
  try {
    const { patientId, serviceName, amount } = req.body;
    const normalizedAmount = Number(amount);

    if (!patientId || !serviceName || !normalizedAmount) {
      return res.status(400).json({ message: 'Bemor, xizmat nomi va summa majburiy' });
    }
    if (normalizedAmount <= 0) {
      return res.status(400).json({ message: 'Summa 0 dan katta bo‘lishi kerak' });
    }

    const patientResult = await pool.query('SELECT id FROM patients WHERE id = $1', [patientId]);
    if (!patientResult.rows[0]) {
      return res.status(404).json({ message: 'Bemor topilmadi' });
    }

    const insertResult = await pool.query(
      `INSERT INTO patient_services (patient_id, service_name, amount)
       VALUES ($1, $2, $3)
       RETURNING id, service_name AS "serviceName", amount, created_at AS "createdAt"`,
      [patientId, serviceName, normalizedAmount]
    );

    const patient = await getPatientById(Number(patientId));

    res.json({
      success: true,
      message: 'Xizmat chekga qo‘shildi',
      service: insertResult.rows[0],
      patient: {
        id: patient.id,
        services: patient.services,
        servicesTotal: patient.servicesTotal,
        paid: patient.paid,
        debt: patient.debt,
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Xizmat qo‘shishda xatolik' });
  }
});

app.post('/api/patient-payment', requireAuth, async (req, res) => {
  try {
    const { patientId, paidAmount } = req.body;
    const addPayment = Number(paidAmount);

    if (!patientId || !addPayment) {
      return res.status(400).json({ message: 'Bemor va to‘lov summasi majburiy' });
    }
    if (addPayment <= 0) {
      return res.status(400).json({ message: 'To‘lov summasi 0 dan katta bo‘lishi kerak' });
    }

    const patientResult = await pool.query('SELECT id FROM patients WHERE id = $1', [patientId]);
    if (!patientResult.rows[0]) {
      return res.status(404).json({ message: 'Bemor topilmadi' });
    }

    await pool.query(
      'INSERT INTO patient_payments (patient_id, amount) VALUES ($1, $2)',
      [patientId, addPayment]
    );

    const patient = await getPatientById(Number(patientId));

    res.json({
      success: true,
      message: 'To‘lov saqlandi',
      patient: {
        id: patient.id,
        paid: patient.paid,
        servicesTotal: patient.servicesTotal,
        debt: patient.debt,
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'To‘lovni saqlashda xatolik' });
  }
});

async function start() {
  try {
    await pool.query('SELECT NOW()');
    await createTables();
    await seedDatabase();
    await migratePlaintextPasswords();

    app.listen(PORT, () => {
      console.log(`RT server ishladi: http://localhost:${PORT}`);
      console.log('PostgreSQL ulandi, bcrypt hash va JWT security yoqildi');
    });
  } catch (error) {
    console.error('PostgreSQL ulanish xatosi:', error.message);
    console.error('server/.env fayldagi DB_NAME, DB_USER, DB_PASSWORD ni tekshiring.');
    process.exit(1);
  }
}

start();
