const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const QRCode = require('qrcode');
const { Binary } = require('mongodb');
const { createWorker } = require('tesseract.js');
require('dotenv').config();

const { getDb, getNextId, initDb } = require('./db');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const UPLOAD_DIR = path.join(__dirname, 'uploads');

const PAYMENT_METHODS = ['UPI', 'Cash'];
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  crypto
    .createHash('sha256')
    .update(`${ADMIN_USERNAME}:${ADMIN_PASSWORD}:wedding-session`)
    .digest('hex');
const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || '';
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '';
const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || '';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const RECEIPT_VERIFY_MODE = (
  process.env.RECEIPT_VERIFY_MODE || (GEMINI_API_KEY ? 'gemini' : 'ocr')
).toLowerCase();
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only image files (PNG, JPG, WEBP, GIF) or PDF receipts are allowed.'));
    }
  },
});

let initPromise = null;
function ensureInitialized() {
  if (!initPromise) {
    initPromise = initDb().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

// Razorpay Webhook MUST be registered before express.json() to preserve raw body for HMAC verification
app.post(
  '/api/webhooks/razorpay',
  express.raw({ type: 'application/json' }),
  async (req, res) => {
    try {
      await ensureInitialized();
      if (!RAZORPAY_WEBHOOK_SECRET) {
        return res.status(503).json({ error: 'Razorpay webhook secret is not configured.' });
      }

      const signature = req.headers['x-razorpay-signature'];
      if (!signature || !Buffer.isBuffer(req.body)) {
        return res.status(400).json({ error: 'Missing webhook signature or body.' });
      }

      const expected = crypto
        .createHmac('sha256', RAZORPAY_WEBHOOK_SECRET)
        .update(req.body)
        .digest('hex');

      const sigBuf = Buffer.from(String(signature));
      const expBuf = Buffer.from(expected);
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return res.status(401).json({ error: 'Invalid webhook signature.' });
      }

      const event = JSON.parse(req.body.toString('utf8'));
      if (event.event === 'payment.captured' || event.event === 'order.paid') {
        const payment = event.payload?.payment?.entity;
        const order = event.payload?.order?.entity;
        const orderId = payment?.order_id || order?.id;
        const paymentId = payment?.id;
        const paidPaise = payment?.amount || order?.amount_paid || 0;
        const paidRupees = Math.round(Number(paidPaise) / 100);
        const contributorId = Number(
          payment?.notes?.contributor_id || order?.notes?.contributor_id || 0
        );

        if (paymentId) {
          const db = await getDb();
          const filter =
            contributorId > 0
              ? { $or: [{ razorpay_order_id: orderId || '' }, { id: contributorId }] }
              : { razorpay_order_id: orderId || '' };
          const existing = await db.collection('contributors').findOne(filter);
          if (existing) {
            const today = new Date().toISOString().slice(0, 10);
            await db.collection('contributors').updateOne(
              { id: existing.id },
              {
                $set: {
                  payment_status: 'Done',
                  payment_method: 'UPI',
                  amount: paidRupees > 0 ? paidRupees : existing.amount,
                  gift_date: existing.gift_date || today,
                  razorpay_payment_id: paymentId,
                  razorpay_order_id: existing.razorpay_order_id || orderId || null,
                  is_false_receipt: false,
                  updated_at: new Date(),
                },
              }
            );
          }
        }
      }

      res.json({ status: 'ok' });
    } catch (err) {
      console.error('POST /api/webhooks/razorpay error:', err);
      res.status(500).json({ error: 'Webhook processing failed.' });
    }
  }
);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.use('/api', async (_req, _res, next) => {
  try {
    await ensureInitialized();
    next();
  } catch (err) {
    console.error('Database initialization error:', err.message);
    next(err);
  }
});

// Serve uploaded files from MongoDB (with local disk fallback)
app.get('/uploads/:filename', async (req, res) => {
  try {
    await ensureInitialized();
    const db = await getDb();
    const filename = path.basename(req.params.filename);
    const doc = await db.collection('uploaded_files').findOne({ filename });
    if (doc) {
      const buf = Buffer.isBuffer(doc.data) ? doc.data : Buffer.from(doc.data.buffer);
      res.setHeader('Content-Type', doc.mime_type);
      res.setHeader('Cache-Control', 'public, max-age=31536000');
      return res.send(buf);
    }
    const localPath = path.join(UPLOAD_DIR, filename);
    if (fs.existsSync(localPath)) {
      return res.sendFile(localPath);
    }
    return res.status(404).send('File not found');
  } catch (err) {
    console.error('GET /uploads/:filename error:', err);
    return res.status(500).send('Failed to load file');
  }
});

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

function safeCompare(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signSessionToken(expiresAt) {
  const payload = String(expiresAt);
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('hex');
  return `${payload}.${sig}`;
}

function getAdminSession(req) {
  const cookies = parseCookies(req);
  const token = cookies.admin_session;
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expiresAt = Number(payload);
  if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) {
    return null;
  }
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('hex');
  if (!safeCompare(sig, expectedSig)) return null;
  return { username: ADMIN_USERNAME, expiresAt };
}

// Admin authentication endpoints
app.get('/api/admin/me', (req, res) => {
  const session = getAdminSession(req);
  if (!session) {
    return res.json({ isAdmin: false, username: null });
  }
  res.json({ isAdmin: true, username: session.username });
});

app.post('/api/admin/login', (req, res) => {
  const { username = '', password = '' } = req.body || {};
  if (!safeCompare(username, ADMIN_USERNAME) || !safeCompare(password, ADMIN_PASSWORD)) {
    return res.status(401).json({ error: 'Invalid admin username or password.' });
  }

  const token = signSessionToken(Date.now() + SESSION_TTL_MS);

  res.setHeader(
    'Set-Cookie',
    `admin_session=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${SESSION_TTL_MS / 1000}; SameSite=Lax`
  );
  res.json({ isAdmin: true, username: ADMIN_USERNAME });
});

app.post('/api/admin/logout', (_req, res) => {
  res.setHeader(
    'Set-Cookie',
    'admin_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax'
  );
  res.json({ isAdmin: false });
});

async function resolveWeddingId(rawId) {
  const db = await getDb();
  const parsed = Number(rawId);
  if (Number.isInteger(parsed) && parsed > 0) {
    const found = await db.collection('weddings').findOne({ id: parsed });
    if (found) return parsed;
  }
  const first = await db.collection('weddings').find({}).sort({ id: 1 }).limit(1).toArray();
  return first[0]?.id || null;
}

function formatWeddingRow(row) {
  return {
    id: row.id,
    wedding_title: row.title,
    payee_name: row.payee_name,
    upi_id: row.upi_id || '',
    default_amount: Number(row.default_amount || 0),
    total_budget: Number(row.total_budget || 0),
    last_collection_date: row.last_collection_date || '',
    custom_qr_path: row.custom_qr_path || '',
    loader_image_path: row.loader_image_path || '',
    is_closed: Boolean(row.is_closed),
    gift_photo_path: row.gift_photo_path || '',
    gift_receipt_path: row.gift_receipt_path || '',
    closing_note: row.closing_note || '',
    closed_at: row.closed_at || null,
    razorpay_enabled: Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET),
    ai_verify_enabled: RECEIPT_VERIFY_MODE === 'gemini' && Boolean(GEMINI_API_KEY),
    receipt_verify_mode:
      RECEIPT_VERIFY_MODE === 'gemini' && !GEMINI_API_KEY ? 'ocr' : RECEIPT_VERIFY_MODE,
  };
}

async function getAppSettings(weddingId) {
  const db = await getDb();
  const id = await resolveWeddingId(weddingId);
  const row = await db.collection('weddings').findOne({ id });
  if (!row) {
    return {
      id: null,
      wedding_title: "Pradunya's Wedding Gift Collection",
      upi_id: '',
      payee_name: 'Nilam Jyoti Sharma',
      default_amount: 0,
      total_budget: 0,
      last_collection_date: '',
      custom_qr_path: '',
      loader_image_path: '',
      is_closed: false,
      gift_photo_path: '',
      gift_receipt_path: '',
      closing_note: '',
      closed_at: null,
      razorpay_enabled: Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET),
      ai_verify_enabled: RECEIPT_VERIFY_MODE === 'gemini' && Boolean(GEMINI_API_KEY),
      receipt_verify_mode:
        RECEIPT_VERIFY_MODE === 'gemini' && !GEMINI_API_KEY ? 'ocr' : RECEIPT_VERIFY_MODE,
    };
  }
  return formatWeddingRow(row);
}

async function saveUploadedFile(file) {
  const db = await getDb();
  const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
  const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  await db.collection('uploaded_files').insertOne({
    filename,
    mime_type: file.mimetype || 'application/octet-stream',
    data: new Binary(file.buffer),
    created_at: new Date(),
  });
  return `/uploads/${filename}`;
}

async function safeRemoveFile(receiptPath) {
  if (!receiptPath) return;
  const db = await getDb();
  const filename = path.basename(receiptPath);
  await db.collection('uploaded_files').deleteOne({ filename });
  const fullPath = path.join(UPLOAD_DIR, filename);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
}

// List all weddings
app.get('/api/weddings', async (_req, res) => {
  try {
    const db = await getDb();
    const rows = await db.collection('weddings').find({}).sort({ id: 1 }).toArray();
    res.json({ weddings: rows.map(formatWeddingRow) });
  } catch (err) {
    console.error('GET /api/weddings error:', err);
    res.status(500).json({ error: 'Failed to load weddings.' });
  }
});

// Create a new wedding (Admin only)
app.post('/api/weddings', async (req, res) => {
  if (!getAdminSession(req)) {
    return res.status(403).json({ error: 'Admin login is required to create a wedding.' });
  }

  try {
    const db = await getDb();
    const {
      title = '',
      payee_name = 'Nilam Jyoti Sharma',
      copy_from_wedding_id = null,
    } = req.body || {};

    const cleanTitle = String(title).trim();
    if (!cleanTitle) {
      return res.status(400).json({ error: 'Wedding title is required.' });
    }
    const cleanPayee = String(payee_name).trim() || 'Nilam Jyoti Sharma';

    const newId = await getNextId('weddings');
    const newWedding = {
      id: newId,
      title: cleanTitle,
      payee_name: cleanPayee,
      upi_id: '',
      default_amount: 0,
      total_budget: 0,
      last_collection_date: '',
      custom_qr_path: '',
      loader_image_path: '',
      is_closed: false,
      gift_photo_path: '',
      gift_receipt_path: '',
      closing_note: '',
      closed_at: null,
      created_at: new Date(),
    };
    await db.collection('weddings').insertOne(newWedding);

    const sourceId = Number(copy_from_wedding_id);
    if (Number.isInteger(sourceId) && sourceId > 0) {
      const givers = await db
        .collection('contributors')
        .find({ wedding_id: sourceId })
        .sort({ id: 1 })
        .toArray();
      if (givers.length > 0) {
        const now = new Date();
        const docs = [];
        for (const g of givers) {
          const cid = await getNextId('contributors');
          docs.push({
            id: cid,
            wedding_id: newId,
            giver_name: g.giver_name,
            giver_name_lower: g.giver_name.trim().toLowerCase(),
            gift_date: '',
            amount: 0,
            payment_method: null,
            payment_status: 'Pending',
            is_false_receipt: false,
            receipt_path: null,
            receipt_original_name: null,
            razorpay_order_id: null,
            razorpay_payment_id: null,
            created_at: now,
            updated_at: now,
          });
        }
        await db.collection('contributors').insertMany(docs);
      }
    }

    res.status(201).json({ wedding: formatWeddingRow(newWedding) });
  } catch (err) {
    console.error('POST /api/weddings error:', err);
    res.status(500).json({ error: 'Failed to create wedding.' });
  }
});

// Close collection with gift photo or gift buying receipt + note (Admin only)
app.post(
  '/api/weddings/:id/close',
  upload.fields([
    { name: 'gift_photo', maxCount: 1 },
    { name: 'gift_receipt', maxCount: 1 },
  ]),
  async (req, res) => {
    const uploadedPhoto = req.files?.gift_photo?.[0];
    const uploadedReceipt = req.files?.gift_receipt?.[0];

    if (!getAdminSession(req)) {
      return res.status(403).json({ error: 'Admin login is required to close the collection.' });
    }

    try {
      const db = await getDb();
      const weddingId = Number(req.params.id);
      if (!Number.isInteger(weddingId) || weddingId <= 0) {
        return res.status(400).json({ error: 'Invalid wedding ID.' });
      }

      const existing = await db.collection('weddings').findOne({ id: weddingId });
      if (!existing) {
        return res.status(404).json({ error: 'Wedding not found.' });
      }

      if (
        !uploadedPhoto &&
        !uploadedReceipt &&
        !existing.gift_photo_path &&
        !existing.gift_receipt_path
      ) {
        return res.status(400).json({
          error: 'Please upload a Gift Photo or Gift Buying Receipt to close the collection.',
        });
      }

      if (uploadedPhoto && existing.gift_photo_path) {
        await safeRemoveFile(existing.gift_photo_path);
      }
      if (uploadedReceipt && existing.gift_receipt_path) {
        await safeRemoveFile(existing.gift_receipt_path);
      }

      const nextPhotoPath = uploadedPhoto
        ? await saveUploadedFile(uploadedPhoto)
        : existing.gift_photo_path || '';
      const nextReceiptPath = uploadedReceipt
        ? await saveUploadedFile(uploadedReceipt)
        : existing.gift_receipt_path || '';

      const closingNote = String(req.body?.closing_note ?? existing.closing_note ?? '').trim();
      const closedAt = existing.closed_at || new Date();

      const updated = await db.collection('weddings').findOneAndUpdate(
        { id: weddingId },
        {
          $set: {
            is_closed: true,
            gift_photo_path: nextPhotoPath,
            gift_receipt_path: nextReceiptPath,
            closing_note: closingNote,
            closed_at: closedAt,
          },
        },
        { returnDocument: 'after' }
      );

      res.json({ wedding: formatWeddingRow(updated) });
    } catch (err) {
      console.error('POST /api/weddings/:id/close error:', err);
      res.status(500).json({ error: 'Failed to close collection.' });
    }
  }
);

// Reopen a closed collection (Admin only)
app.post('/api/weddings/:id/reopen', async (req, res) => {
  if (!getAdminSession(req)) {
    return res.status(403).json({ error: 'Admin login is required to reopen collection.' });
  }

  try {
    const db = await getDb();
    const weddingId = Number(req.params.id);
    if (!Number.isInteger(weddingId) || weddingId <= 0) {
      return res.status(400).json({ error: 'Invalid wedding ID.' });
    }

    const updated = await db.collection('weddings').findOneAndUpdate(
      { id: weddingId },
      { $set: { is_closed: false } },
      { returnDocument: 'after' }
    );
    if (!updated) {
      return res.status(404).json({ error: 'Wedding not found.' });
    }
    res.json({ wedding: formatWeddingRow(updated) });
  } catch (err) {
    console.error('POST /api/weddings/:id/reopen error:', err);
    res.status(500).json({ error: 'Failed to reopen collection.' });
  }
});

// Get public settings for a wedding
app.get('/api/settings', async (req, res) => {
  try {
    const settings = await getAppSettings(req.query.weddingId);
    if (!settings.custom_qr_path && settings.upi_id) {
      const qsParts = [
        `pa=${settings.upi_id.trim()}`,
        `pn=${encodeURIComponent(settings.payee_name || 'Nilam Jyoti Sharma')}`,
      ];
      if (settings.default_amount > 0) {
        qsParts.push(`am=${encodeURIComponent(String(settings.default_amount))}`);
      }
      qsParts.push('cu=INR');
      settings.generated_qr_data_url = await QRCode.toDataURL(`upi://pay?${qsParts.join('&')}`, {
        width: 240,
        margin: 2,
      });
    } else {
      settings.generated_qr_data_url = '';
    }
    res.json(settings);
  } catch (err) {
    console.error('GET /api/settings error:', err);
    res.status(500).json({ error: 'Failed to load settings.' });
  }
});

// Update wedding title, UPI, budget, and last date settings (Admin only)
app.put('/api/settings', async (req, res) => {
  if (!getAdminSession(req)) {
    return res.status(403).json({ error: 'Admin login is required to update settings.' });
  }

  try {
    const db = await getDb();
    const weddingId = await resolveWeddingId(req.query.weddingId || req.body?.wedding_id);
    const {
      wedding_title = "Pradunya's Wedding Gift Collection",
      upi_id = '',
      payee_name = 'Nilam Jyoti Sharma',
      default_amount = 0,
      total_budget = 0,
      last_collection_date = '',
      apply_to_zero = false,
      split_budget = false,
    } = req.body || {};

    const cleanTitle = String(wedding_title).trim() || "Pradunya's Wedding Gift Collection";
    const cleanUpi = String(upi_id).trim();
    if (cleanUpi && !cleanUpi.includes('@')) {
      return res.status(400).json({ error: 'Please enter a valid UPI ID (e.g. name@bank).' });
    }

    const cleanPayee = String(payee_name).trim() || 'Nilam Jyoti Sharma';
    const numericDefault = Number(default_amount || 0);
    if (Number.isNaN(numericDefault) || numericDefault < 0) {
      return res.status(400).json({ error: 'Contribution amount must be a non-negative number.' });
    }

    const numericBudget = Number(total_budget || 0);
    if (Number.isNaN(numericBudget) || numericBudget < 0) {
      return res.status(400).json({ error: 'Total budget must be a non-negative number.' });
    }

    const cleanDate = String(last_collection_date || '').trim();

    await db.collection('weddings').updateOne(
      { id: weddingId },
      {
        $set: {
          title: cleanTitle,
          upi_id: cleanUpi,
          payee_name: cleanPayee,
          default_amount: numericDefault,
          total_budget: numericBudget,
          last_collection_date: cleanDate,
        },
      }
    );

    if (split_budget && numericBudget > 0) {
      const totalPeople = await db
        .collection('contributors')
        .countDocuments({ wedding_id: weddingId });
      if (totalPeople > 0) {
        const perPerson = Math.ceil(numericBudget / totalPeople);
        await db.collection('contributors').updateMany(
          { wedding_id: weddingId },
          { $set: { amount: perPerson, updated_at: new Date() } }
        );
        await db
          .collection('weddings')
          .updateOne({ id: weddingId }, { $set: { default_amount: perPerson } });
      }
    } else if (apply_to_zero && numericDefault > 0) {
      await db.collection('contributors').updateMany(
        { wedding_id: weddingId, payment_status: 'Pending', amount: 0 },
        { $set: { amount: numericDefault, updated_at: new Date() } }
      );
    }

    const updated = await getAppSettings(weddingId);
    res.json(updated);
  } catch (err) {
    console.error('PUT /api/settings error:', err);
    res.status(500).json({ error: 'Failed to save settings.' });
  }
});

// Upload custom QR code image (Admin only)
app.post('/api/settings/qr', upload.single('qr'), async (req, res) => {
  if (!getAdminSession(req)) {
    return res.status(403).json({ error: 'Admin login is required to upload QR code.' });
  }

  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please select a QR code image to upload.' });
    }

    const db = await getDb();
    const weddingId = await resolveWeddingId(req.query.weddingId);
    const current = await getAppSettings(weddingId);
    if (current.custom_qr_path) {
      await safeRemoveFile(current.custom_qr_path);
    }

    const qrPath = await saveUploadedFile(req.file);
    await db
      .collection('weddings')
      .updateOne({ id: weddingId }, { $set: { custom_qr_path: qrPath } });

    res.json({ custom_qr_path: qrPath });
  } catch (err) {
    console.error('POST /api/settings/qr error:', err);
    res.status(500).json({ error: 'Failed to upload QR code.' });
  }
});

// Remove custom QR code image (Admin only)
app.delete('/api/settings/qr', async (req, res) => {
  if (!getAdminSession(req)) {
    return res.status(403).json({ error: 'Admin login is required to remove QR code.' });
  }

  try {
    const db = await getDb();
    const weddingId = await resolveWeddingId(req.query.weddingId);
    const current = await getAppSettings(weddingId);
    if (current.custom_qr_path) {
      await safeRemoveFile(current.custom_qr_path);
    }

    await db
      .collection('weddings')
      .updateOne({ id: weddingId }, { $set: { custom_qr_path: '' } });
    res.json({ custom_qr_path: '' });
  } catch (err) {
    console.error('DELETE /api/settings/qr error:', err);
    res.status(500).json({ error: 'Failed to remove QR code.' });
  }
});

// Upload custom loader image (Admin only)
app.post('/api/settings/loader', upload.single('loader'), async (req, res) => {
  if (!getAdminSession(req)) {
    return res.status(403).json({ error: 'Admin login is required to upload loader image.' });
  }

  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please select a loader image to upload.' });
    }

    if (req.file.size > 500 * 1024) {
      return res.status(400).json({ error: 'Loader image must be below 500 KB.' });
    }

    const db = await getDb();
    const weddingId = await resolveWeddingId(req.query.weddingId);
    const current = await getAppSettings(weddingId);
    if (current.loader_image_path) {
      await safeRemoveFile(current.loader_image_path);
    }

    const loaderPath = await saveUploadedFile(req.file);
    await db
      .collection('weddings')
      .updateOne({ id: weddingId }, { $set: { loader_image_path: loaderPath } });

    res.json({ loader_image_path: loaderPath });
  } catch (err) {
    console.error('POST /api/settings/loader error:', err);
    res.status(500).json({ error: 'Failed to upload loader image.' });
  }
});

// Remove custom loader image (Admin only)
app.delete('/api/settings/loader', async (req, res) => {
  if (!getAdminSession(req)) {
    return res.status(403).json({ error: 'Admin login is required to remove loader image.' });
  }

  try {
    const db = await getDb();
    const weddingId = await resolveWeddingId(req.query.weddingId);
    const current = await getAppSettings(weddingId);
    if (current.loader_image_path) {
      await safeRemoveFile(current.loader_image_path);
    }

    await db
      .collection('weddings')
      .updateOne({ id: weddingId }, { $set: { loader_image_path: '' } });
    res.json({ loader_image_path: '' });
  } catch (err) {
    console.error('DELETE /api/settings/loader error:', err);
    res.status(500).json({ error: 'Failed to remove loader image.' });
  }
});

// Generate UPI deep link & QR code for a contributor
app.get('/api/contributors/:id/pay-info', async (req, res) => {
  try {
    const db = await getDb();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid contributor ID.' });
    }

    const contributor = await db.collection('contributors').findOne({ id });
    if (!contributor) {
      return res.status(404).json({ error: 'Contributor not found.' });
    }
    const settings = await getAppSettings(contributor.wedding_id);

    if (!settings.upi_id && !settings.custom_qr_path && !settings.razorpay_enabled) {
      return res.status(400).json({
        error: 'Admin has not configured a UPI ID, QR code, or Razorpay yet.',
      });
    }

    const rowAmount = Number(contributor.amount || 0);
    const amount = rowAmount > 0 ? rowAmount : settings.default_amount;
    if (!amount || amount <= 0) {
      return res.status(400).json({
        error: 'Contribution amount is not set. Admin can set it in Settings or on the row.',
      });
    }

    let upiUrl = '';
    let gpayUrl = '';
    let phonepeUrl = '';
    let paytmUrl = '';
    let qrDataUrl = settings.custom_qr_path || '';

    if (settings.upi_id) {
      const safeUpi = settings.upi_id.trim();
      const qs = [
        `pa=${safeUpi}`,
        `pn=${encodeURIComponent(settings.payee_name)}`,
        `am=${encodeURIComponent(String(amount))}`,
        `cu=INR`,
        `tn=${encodeURIComponent(`Wedding Gift - ${contributor.giver_name}`)}`,
      ].join('&');
      upiUrl = `upi://pay?${qs}`;
      gpayUrl = `tez://upi/pay?${qs}`;
      phonepeUrl = `phonepe://pay?${qs}`;
      paytmUrl = `paytmmp://pay?${qs}`;
      if (!qrDataUrl) {
        qrDataUrl = await QRCode.toDataURL(upiUrl, { width: 240, margin: 2 });
      }
    }

    res.json({
      giver_name: contributor.giver_name,
      upi_id: settings.upi_id,
      payee_name: settings.payee_name,
      amount,
      upiUrl,
      gpayUrl,
      phonepeUrl,
      paytmUrl,
      qrDataUrl,
      isCustomQr: Boolean(settings.custom_qr_path),
      razorpay_enabled: settings.razorpay_enabled,
    });
  } catch (err) {
    console.error('GET /api/contributors/:id/pay-info error:', err);
    res.status(500).json({ error: 'Failed to generate payment link.' });
  }
});

// Create Razorpay Order for a contributor
app.post('/api/payments/razorpay/order', async (req, res) => {
  try {
    if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
      return res.status(503).json({
        error: 'Razorpay API keys are not configured in .env.',
      });
    }

    const db = await getDb();
    const contributorId = Number(req.body?.contributorId);
    if (!Number.isInteger(contributorId) || contributorId <= 0) {
      return res.status(400).json({ error: 'Invalid contributor ID.' });
    }

    const contributor = await db.collection('contributors').findOne({ id: contributorId });
    if (!contributor) {
      return res.status(404).json({ error: 'Contributor not found.' });
    }
    const settings = await getAppSettings(contributor.wedding_id);

    const rowAmount = Number(contributor.amount || 0);
    const amount = rowAmount > 0 ? rowAmount : settings.default_amount;
    if (!amount || amount <= 0) {
      return res.status(400).json({ error: 'Contribution amount must be greater than 0.' });
    }

    const auth = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64');
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: Math.round(amount * 100),
        currency: 'INR',
        receipt: `w${contributor.wedding_id}_c${contributor.id}_${Date.now()}`,
        notes: {
          contributor_id: String(contributor.id),
          wedding_id: String(contributor.wedding_id),
          giver_name: contributor.giver_name,
        },
      }),
    });

    const orderData = await rzpRes.json();
    if (!rzpRes.ok) {
      throw new Error(orderData.error?.description || 'Failed to create Razorpay order.');
    }

    await db.collection('contributors').updateOne(
      { id: contributor.id },
      { $set: { razorpay_order_id: orderData.id, updated_at: new Date() } }
    );

    res.json({
      key_id: RAZORPAY_KEY_ID,
      order_id: orderData.id,
      amount: orderData.amount,
      currency: orderData.currency,
      giver_name: contributor.giver_name,
      wedding_title: settings.wedding_title,
    });
  } catch (err) {
    console.error('POST /api/payments/razorpay/order error:', err);
    res.status(500).json({ error: err.message || 'Failed to create Razorpay order.' });
  }
});

// Verify Razorpay Checkout payment signature immediately on return
app.post('/api/payments/razorpay/verify', async (req, res) => {
  try {
    if (!RAZORPAY_KEY_SECRET) {
      return res.status(503).json({ error: 'Razorpay is not configured.' });
    }

    const {
      contributorId,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body || {};

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing Razorpay verification fields.' });
    }

    const expected = crypto
      .createHmac('sha256', RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    const sigBuf = Buffer.from(String(razorpay_signature));
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return res.status(400).json({ error: 'Invalid Razorpay payment signature.' });
    }

    const db = await getDb();
    const id = Number(contributorId || 0);
    const filter =
      id > 0
        ? { $or: [{ razorpay_order_id }, { id }] }
        : { razorpay_order_id };
    const existing = await db.collection('contributors').findOne(filter);
    if (!existing) {
      return res.status(404).json({ error: 'Contributor not found for this order.' });
    }

    const today = new Date().toISOString().slice(0, 10);
    const updated = await db.collection('contributors').findOneAndUpdate(
      { id: existing.id },
      {
        $set: {
          payment_status: 'Done',
          payment_method: 'UPI',
          gift_date: existing.gift_date || today,
          razorpay_payment_id,
          is_false_receipt: false,
          updated_at: new Date(),
        },
      },
      { returnDocument: 'after' }
    );

    res.json({ contributor: formatRow(updated) });
  } catch (err) {
    console.error('POST /api/payments/razorpay/verify error:', err);
    res.status(500).json({ error: 'Failed to verify payment.' });
  }
});

function computeSummary(rows) {
  let totalCollected = 0;
  let paidContributors = 0;

  const methodMap = new Map(
    PAYMENT_METHODS.map((m) => [m, { method: m, count: 0, totalAmount: 0 }])
  );

  for (const row of rows) {
    const amount = Number(row.amount || 0);
    if (row.payment_status === 'Done') {
      totalCollected += amount;
      paidContributors += 1;
      if (row.payment_method && methodMap.has(row.payment_method) && amount > 0) {
        const entry = methodMap.get(row.payment_method);
        entry.count += 1;
        entry.totalAmount += amount;
      }
    }
  }

  const averageGift = paidContributors > 0 ? totalCollected / paidContributors : 0;

  return {
    totalCollected,
    totalContributors: paidContributors,
    totalGivers: rows.length,
    averageGift,
    paymentMethods: Array.from(methodMap.values()),
  };
}

function formatRow(row) {
  return {
    id: row.id,
    wedding_id: row.wedding_id,
    giver_name: row.giver_name,
    gift_date: row.gift_date || '',
    amount: Number(row.amount || 0),
    payment_method: row.payment_method || null,
    payment_status: row.payment_status || 'Pending',
    is_false_receipt: Boolean(row.is_false_receipt),
    receipt_path: row.receipt_path || null,
    receipt_original_name: row.receipt_original_name || null,
  };
}

// Get all contributors + summary for a wedding
app.get('/api/contributors', async (req, res) => {
  try {
    const db = await getDb();
    const weddingId = await resolveWeddingId(req.query.weddingId);
    const rows = await db
      .collection('contributors')
      .find({ wedding_id: weddingId })
      .sort({ giver_name_lower: 1 })
      .toArray();
    const contributors = rows.map(formatRow);
    const summary = computeSummary(contributors);
    res.json({ weddingId, contributors, summary });
  } catch (err) {
    console.error('GET /api/contributors error:', err);
    res.status(500).json({ error: 'Failed to load contributors.' });
  }
});

// Add a new contributor (Admin only)
app.post('/api/contributors', async (req, res) => {
  if (!getAdminSession(req)) {
    return res.status(403).json({ error: 'Admin login is required to add a contributor.' });
  }

  try {
    const db = await getDb();
    const {
      wedding_id,
      giver_name,
      gift_date,
      amount = 0,
      payment_method = null,
      payment_status = 'Pending',
    } = req.body;

    const weddingId = await resolveWeddingId(wedding_id);
    const cleanName = String(giver_name || '').trim();
    if (!cleanName) {
      return res.status(400).json({ error: 'Giver Name is required.' });
    }

    if (payment_status === 'Done') {
      return res.status(400).json({
        error: 'Cannot mark payment as Done without uploading a payment receipt screenshot.',
      });
    }

    const numericAmount = Number(amount || 0);
    if (Number.isNaN(numericAmount) || numericAmount < 0) {
      return res.status(400).json({ error: 'Amount must be a non-negative number.' });
    }

    const dup = await db.collection('contributors').findOne({
      wedding_id: weddingId,
      giver_name_lower: cleanName.toLowerCase(),
    });
    if (dup) {
      return res.status(409).json({ error: `${cleanName} is already in the list.` });
    }

    const cleanMethod =
      payment_method && PAYMENT_METHODS.includes(payment_method) ? payment_method : null;

    const newId = await getNextId('contributors');
    const now = new Date();
    const doc = {
      id: newId,
      wedding_id: weddingId,
      giver_name: cleanName,
      giver_name_lower: cleanName.toLowerCase(),
      gift_date: gift_date || '',
      amount: numericAmount,
      payment_method: cleanMethod,
      payment_status: 'Pending',
      is_false_receipt: false,
      receipt_path: null,
      receipt_original_name: null,
      razorpay_order_id: null,
      razorpay_payment_id: null,
      created_at: now,
      updated_at: now,
    };

    await db.collection('contributors').insertOne(doc);
    res.status(201).json({ contributor: formatRow(doc) });
  } catch (err) {
    console.error('POST /api/contributors error:', err);
    res.status(500).json({ error: 'Failed to create contributor.' });
  }
});

// Update contributor details (Admin only)
app.put('/api/contributors/:id', async (req, res) => {
  if (!getAdminSession(req)) {
    return res.status(403).json({
      error: 'Admin login is required to update contributor details.',
    });
  }

  try {
    const db = await getDb();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid contributor ID.' });
    }

    const existing = await db.collection('contributors').findOne({ id });
    if (!existing) {
      return res.status(404).json({ error: 'Contributor not found.' });
    }

    const giver_name =
      req.body.giver_name !== undefined
        ? String(req.body.giver_name).trim()
        : existing.giver_name;

    if (!giver_name) {
      return res.status(400).json({ error: 'Giver Name cannot be empty.' });
    }

    const gift_date =
      req.body.gift_date !== undefined ? req.body.gift_date || '' : existing.gift_date;

    const amount =
      req.body.amount !== undefined ? Number(req.body.amount || 0) : Number(existing.amount);
    if (Number.isNaN(amount) || amount < 0) {
      return res.status(400).json({ error: 'Amount must be a non-negative number.' });
    }

    let payment_method = existing.payment_method;
    if (req.body.payment_method !== undefined) {
      payment_method =
        req.body.payment_method && PAYMENT_METHODS.includes(req.body.payment_method)
          ? req.body.payment_method
          : null;
    }

    let payment_status =
      req.body.payment_status !== undefined ? req.body.payment_status : existing.payment_status;
    if (!['Pending', 'In Review', 'Done'].includes(payment_status)) {
      return res.status(400).json({ error: 'Invalid payment status.' });
    }

    if (
      req.body.payment_method === 'Cash' &&
      existing.payment_status === 'Pending' &&
      req.body.payment_status === undefined
    ) {
      payment_status = 'In Review';
    }

    if (
      req.body.payment_method !== undefined &&
      payment_method !== 'Cash' &&
      payment_status !== 'Pending' &&
      !existing.receipt_path
    ) {
      payment_status = 'Pending';
    }

    if (payment_method !== 'Cash' && payment_status === 'Done' && !existing.receipt_path) {
      return res.status(400).json({
        error: 'Cannot mark UPI payment as Done without uploading a payment receipt screenshot.',
      });
    }

    const nextIsFalse =
      payment_status === 'Done' ? false : Boolean(existing.is_false_receipt);

    const updated = await db.collection('contributors').findOneAndUpdate(
      { id },
      {
        $set: {
          giver_name,
          giver_name_lower: giver_name.toLowerCase(),
          gift_date,
          amount,
          payment_method,
          payment_status,
          is_false_receipt: nextIsFalse,
          updated_at: new Date(),
        },
      },
      { returnDocument: 'after' }
    );

    res.json({ contributor: formatRow(updated) });
  } catch (err) {
    console.error('PUT /api/contributors/:id error:', err);
    res.status(500).json({ error: 'Failed to update contributor.' });
  }
});

async function verifyReceiptWithNodeOCR(file) {
  if (!file || !String(file.mimetype || '').startsWith('image/')) {
    return { verified: true, skipped: true };
  }

  const worker = await createWorker('eng', 1, {
    cachePath: os.tmpdir(),
  });
  try {
    const result = await worker.recognize(file.buffer);
    const lower = String(result?.data?.text || '').toLowerCase();
    const paymentKeywords = [
      'paid', 'payment', 'upi', 'transaction', 'completed', 'success',
      'successful', 'debited', 'utr', 'ref', 'gpay', 'google', 'pay',
      'phonepe', 'paytm', 'bhim', 'bank', 'rs', 'inr', 'sent', 'transfer',
      'amount', 'received', 'credited', 'order', '₹',
    ];
    const isReceipt = paymentKeywords.some((kw) => lower.includes(kw));
    return { verified: isReceipt, skipped: false };
  } finally {
    await worker.terminate();
  }
}

async function verifyReceiptWithAI(file) {
  if (!GEMINI_API_KEY || !file || !String(file.mimetype || '').startsWith('image/')) {
    return { verified: true, skipped: true };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(
    GEMINI_API_KEY
  )}`;

  const payload = {
    contents: [
      {
        parts: [
          {
            text: 'Look at this image. Is it a genuine payment receipt or UPI/bank transaction screenshot (for example Google Pay, PhonePe, Paytm, BHIM, bank transfer, or payment confirmation)? Reply strictly in JSON: {"is_receipt": true or false, "reason": "brief reason"}.',
          },
          {
            inline_data: {
              mime_type: file.mimetype,
              data: file.buffer.toString('base64'),
            },
          },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0,
    },
  };

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`AI verification error: ${resp.status} ${errText}`);
  }

  const data = await resp.json();
  const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  let parsed = {};
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    parsed = {};
  }

  if (parsed.is_receipt !== true) {
    return { verified: false, reason: parsed.reason || 'Not a payment receipt' };
  }
  return { verified: true, skipped: false };
}

// Upload payment receipt screenshot (open to users for Pending/In Review; Done requires Admin)
app.post('/api/contributors/:id/receipt', upload.single('receipt'), async (req, res) => {
  try {
    const db = await getDb();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid contributor ID.' });
    }

    if (!req.file) {
      return res.status(400).json({ error: 'Please select a payment screenshot file to upload.' });
    }

    const existing = await db.collection('contributors').findOne({ id });
    if (!existing) {
      return res.status(404).json({ error: 'Contributor not found.' });
    }

    if (existing.payment_status === 'Done' && !getAdminSession(req)) {
      return res.status(403).json({
        error: 'Payment is already verified. Only Admin can replace this receipt.',
      });
    }

    const effectiveMode =
      RECEIPT_VERIFY_MODE === 'gemini' && !GEMINI_API_KEY ? 'ocr' : RECEIPT_VERIFY_MODE;

    if (effectiveMode === 'gemini') {
      const aiCheck = await verifyReceiptWithAI(req.file);
      if (!aiCheck.verified) {
        return res.status(400).json({
          error: 'Invalid photo! Please upload a payment screenshot instead of a different photo.',
        });
      }
    } else if (effectiveMode === 'ocr') {
      const ocrCheck = await verifyReceiptWithNodeOCR(req.file);
      if (!ocrCheck.verified) {
        return res.status(400).json({
          error: 'Invalid photo! Please upload a payment screenshot instead of a different photo.',
        });
      }
    }

    if (existing.receipt_path) {
      await safeRemoveFile(existing.receipt_path);
    }

    const settings = await getAppSettings(existing.wedding_id);
    const defaultAmt = Number(settings.default_amount || 0);
    const receiptUrlPath = await saveUploadedFile(req.file);
    const today = new Date().toISOString().slice(0, 10);

    const updated = await db.collection('contributors').findOneAndUpdate(
      { id },
      {
        $set: {
          receipt_path: receiptUrlPath,
          receipt_original_name: req.file.originalname,
          payment_status: 'In Review',
          is_false_receipt: false,
          payment_method: existing.payment_method || 'UPI',
          gift_date: existing.gift_date || today,
          amount: Number(existing.amount || 0) === 0 && defaultAmt > 0 ? defaultAmt : existing.amount,
          updated_at: new Date(),
        },
      },
      { returnDocument: 'after' }
    );

    res.json({ contributor: formatRow(updated) });
  } catch (err) {
    console.error('POST /api/contributors/:id/receipt error:', err);
    res.status(500).json({ error: 'Failed to upload receipt.' });
  }
});

// Flag or unflag a contributor's receipt as false/invalid (Admin only)
app.post('/api/contributors/:id/flag-false', async (req, res) => {
  if (!getAdminSession(req)) {
    return res.status(403).json({ error: 'Admin login is required to flag a receipt.' });
  }

  try {
    const db = await getDb();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid contributor ID.' });
    }

    const existing = await db.collection('contributors').findOne({ id });
    if (!existing) {
      return res.status(404).json({ error: 'Contributor not found.' });
    }

    const isFalse = req.body?.is_false !== undefined ? Boolean(req.body.is_false) : true;
    const updated = await db.collection('contributors').findOneAndUpdate(
      { id },
      {
        $set: {
          is_false_receipt: isFalse,
          payment_status: isFalse ? 'Pending' : existing.payment_status,
          updated_at: new Date(),
        },
      },
      { returnDocument: 'after' }
    );

    res.json({ contributor: formatRow(updated) });
  } catch (err) {
    console.error('POST /api/contributors/:id/flag-false error:', err);
    res.status(500).json({ error: 'Failed to update false receipt flag.' });
  }
});

// Remove payment receipt (Admin only, also reverts payment_status to Pending)
app.delete('/api/contributors/:id/receipt', async (req, res) => {
  if (!getAdminSession(req)) {
    return res.status(403).json({ error: 'Admin login is required to remove a receipt.' });
  }

  try {
    const db = await getDb();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid contributor ID.' });
    }

    const existing = await db.collection('contributors').findOne({ id });
    if (!existing) {
      return res.status(404).json({ error: 'Contributor not found.' });
    }

    if (existing.receipt_path) {
      await safeRemoveFile(existing.receipt_path);
    }

    const updated = await db.collection('contributors').findOneAndUpdate(
      { id },
      {
        $set: {
          receipt_path: null,
          receipt_original_name: null,
          payment_status: existing.payment_method === 'Cash' ? existing.payment_status : 'Pending',
          updated_at: new Date(),
        },
      },
      { returnDocument: 'after' }
    );

    res.json({ contributor: formatRow(updated) });
  } catch (err) {
    console.error('DELETE /api/contributors/:id/receipt error:', err);
    res.status(500).json({ error: 'Failed to remove receipt.' });
  }
});

// JSON 404 handler for unknown /api routes
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Multer & general error handler
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File is too large. Maximum size is 5 MB.' });
    }
    return res.status(400).json({ error: err.message });
  }
  if (err) {
    return res.status(500).json({ error: err.message || 'Unexpected error.' });
  }
});

if (require.main === module) {
  ensureInitialized()
    .then(() => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`Wedding Gift Collection server running at http://localhost:${PORT}`);
        const nets = os.networkInterfaces();
        for (const name of Object.keys(nets)) {
          for (const net of nets[name] || []) {
            if (net.family === 'IPv4' && !net.internal) {
              console.log(`Local network (mobile): http://${net.address}:${PORT}`);
            }
          }
        }
      });
    })
    .catch((err) => {
      console.error('Failed to initialize MongoDB:', err.message);
      process.exit(1);
    });
}

module.exports = app;
