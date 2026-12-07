const fs = require('fs');
const path = require('path');
const { Pool, Client } = require('pg');
require('dotenv').config();

const INITIAL_GIVERS = [
  'Amlan Jyoti Bordoloi',
  'Amlan Jyoti Saikia',
  'Arif Ansari',
  'Ashutosh Bhuyan',
  'Baharul Islam',
  'Bhaiswajyoti Lahon',
  'Bhaskar Ranjan Bora',
  'Bhrigu Deka',
  'Bidipta Dauka',
  'Bishal Dey',
  'Biswajit Dutta',
  'Biswajit Ghosh',
  'Biswajit Laskar',
  'Biswajit Mondal',
  'Darshana Mudoi',
  'Devid Koch',
  'Dhruba Jyoti Saikia',
  'Dhruwa Jyoti Kalita',
  'Gaurav Borah',
  'Golap Gunjan Barman',
  'Himanga Madhukalya',
  'Himangshu Raj Pathak',
  'Hitesh Baishya',
  'Hridayjit Kalita',
  'Jishnu Gayan',
  'Kapil Das',
  'Kingshok Kaustav Bora',
  'Kunal Arora',
  'Manas Pratim Dutta',
  'Mansi Sewa',
  'Masud Reza',
  'Mriganka Borah',
  'Muzammil Husain',
  'Neehal Bhuyan',
  'Nilam Jyoti Sharma',
  'Nilotpal Sahariah',
  'Nitin Singh',
  'Pallabi Devi',
  'Poushali Nag',
  'Pradunya Hazarika',
  'Prashant Kumar Mohanta',
  'Rhishav Kumar Barman',
  'Sauvik Nath',
  'Somnath Mandal',
  'Sujata Kalita',
  'Utpal Adhikary',
  'Uttam Kumar Mohanta',
];

function getDbConfig(databaseOverride) {
  if (process.env.DATABASE_URL && !databaseOverride) {
    const isLocal =
      process.env.DATABASE_URL.includes('localhost') ||
      process.env.DATABASE_URL.includes('127.0.0.1');
    if (isLocal) {
      return { connectionString: process.env.DATABASE_URL, ssl: false };
    }
    const url = new URL(process.env.DATABASE_URL);
    url.searchParams.delete('sslmode');
    return {
      connectionString: url.toString(),
      ssl: { rejectUnauthorized: false },
      max: 1,
      idleTimeoutMillis: 1000,
      connectionTimeoutMillis: 8000,
      allowExitOnIdle: true,
    };
  }
  return {
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || '12345678',
    database: databaseOverride || process.env.PGDATABASE || 'wedding_gifts',
  };
}

const pool = new Pool(getDbConfig());

/**
 * Create the target database if it does not already exist (skipped when DATABASE_URL is used).
 */
async function ensureDatabaseExists() {
  if (process.env.DATABASE_URL) return;

  const targetDb = process.env.PGDATABASE || 'wedding_gifts';
  const adminClient = new Client(getDbConfig('postgres'));
  await adminClient.connect();
  try {
    const res = await adminClient.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [targetDb]
    );
    if (res.rowCount === 0) {
      const safeName = targetDb.replace(/[^a-zA-Z0-9_]/g, '');
      await adminClient.query(`CREATE DATABASE "${safeName}"`);
      console.log(`Created database "${safeName}"`);
    }
  } finally {
    await adminClient.end();
  }
}

/**
 * Initialize schema and seed initial givers from the spreadsheet if table is empty.
 */
async function initDb() {
  await ensureDatabaseExists();

  const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(schemaSql);

  // Ensure Razorpay columns, false-receipt flag, and updated constraints exist on existing DBs
  await pool.query(`
    ALTER TABLE contributors ADD COLUMN IF NOT EXISTS is_false_receipt BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE contributors ADD COLUMN IF NOT EXISTS razorpay_order_id VARCHAR(100);
    ALTER TABLE contributors ADD COLUMN IF NOT EXISTS razorpay_payment_id VARCHAR(100);
    ALTER TABLE contributors DROP CONSTRAINT IF EXISTS contributors_payment_status_check;
    ALTER TABLE contributors ADD CONSTRAINT contributors_payment_status_check
      CHECK (payment_status IN ('Pending', 'In Review', 'Done'));
    ALTER TABLE contributors DROP CONSTRAINT IF EXISTS chk_receipt_required_for_done;
    ALTER TABLE contributors ADD CONSTRAINT chk_receipt_required_for_done
      CHECK (
        payment_status <> 'Done'
        OR receipt_path IS NOT NULL
        OR payment_method = 'Cash'
        OR razorpay_payment_id IS NOT NULL
      );
  `);

  // Ensure wedding_id column exists on older databases
  await pool.query(`
    ALTER TABLE contributors
    ADD COLUMN IF NOT EXISTS wedding_id INTEGER REFERENCES weddings(id) ON DELETE CASCADE;
  `);

  // Ensure closing columns exist on weddings table
  await pool.query(`
    ALTER TABLE weddings ADD COLUMN IF NOT EXISTS is_closed BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE weddings ADD COLUMN IF NOT EXISTS gift_photo_path VARCHAR(500) NOT NULL DEFAULT '';
    ALTER TABLE weddings ADD COLUMN IF NOT EXISTS gift_receipt_path VARCHAR(500) NOT NULL DEFAULT '';
    ALTER TABLE weddings ADD COLUMN IF NOT EXISTS closing_note TEXT NOT NULL DEFAULT '';
    ALTER TABLE weddings ADD COLUMN IF NOT EXISTS closed_at TIMESTAMP;
  `);

  // Ensure at least one wedding exists (migrating from legacy settings table if present)
  const weddingCountRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM weddings');
  let defaultWeddingId;
  if (weddingCountRes.rows[0].cnt === 0) {
    const legacyRes = await pool.query('SELECT key, value FROM settings');
    const legacy = {};
    for (const r of legacyRes.rows) {
      legacy[r.key] = r.value;
    }
    const inserted = await pool.query(
      `INSERT INTO weddings
        (title, payee_name, upi_id, default_amount, total_budget, last_collection_date, custom_qr_path)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        legacy.wedding_title || "Pradunya's Wedding Gift Collection",
        legacy.payee_name || 'Nilam Jyoti Sharma',
        legacy.upi_id || '',
        Number(legacy.default_amount || 0),
        Number(legacy.total_budget || 0),
        legacy.last_collection_date || '',
        legacy.custom_qr_path || '',
      ]
    );
    defaultWeddingId = inserted.rows[0].id;
  } else {
    const first = await pool.query('SELECT id FROM weddings ORDER BY id ASC LIMIT 1');
    defaultWeddingId = first.rows[0].id;
  }

  // Backfill any contributors without wedding_id
  await pool.query(
    'UPDATE contributors SET wedding_id = $1 WHERE wedding_id IS NULL',
    [defaultWeddingId]
  );

  // Deduplicate contributors per wedding (keep paid/receipted or lowest id)
  await pool.query(`
    DELETE FROM contributors c
    USING (
      SELECT id,
             ROW_NUMBER() OVER (
               PARTITION BY wedding_id, LOWER(TRIM(giver_name))
               ORDER BY
                 (CASE WHEN payment_status = 'Done' THEN 0 ELSE 1 END),
                 (CASE WHEN receipt_path IS NOT NULL THEN 0 ELSE 1 END),
                 amount DESC,
                 id ASC
             ) AS rn
      FROM contributors
    ) dup
    WHERE c.id = dup.id AND dup.rn > 1
  `);

  // Prevent future duplicate names within the same wedding
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_contributors_unique_name
    ON contributors (wedding_id, LOWER(TRIM(giver_name)))
  `);

  // Migrate any existing local uploads into uploaded_files table so they work on Vercel
  const uploadDir = path.join(__dirname, 'uploads');
  if (fs.existsSync(uploadDir)) {
    const mimeByExt = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.pdf': 'application/pdf',
    };
    for (const file of fs.readdirSync(uploadDir)) {
      const full = path.join(uploadDir, file);
      if (!fs.statSync(full).isFile()) continue;
      const ext = path.extname(file).toLowerCase();
      const mime = mimeByExt[ext] || 'application/octet-stream';
      const data = fs.readFileSync(full);
      await pool.query(
        `INSERT INTO uploaded_files (filename, mime_type, data)
         VALUES ($1, $2, $3)
         ON CONFLICT (filename) DO NOTHING`,
        [file, mime, data]
      );
    }
  }

  const countRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM contributors');
  if (countRes.rows[0].cnt === 0) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const name of INITIAL_GIVERS) {
        await client.query(
          `INSERT INTO contributors (wedding_id, giver_name, amount, payment_status)
           VALUES ($1, $2, 0, 'Pending')`,
          [defaultWeddingId, name]
        );
      }
      await client.query('COMMIT');
      console.log(`Seeded ${INITIAL_GIVERS.length} contributors.`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}

module.exports = { pool, initDb };
