const fs = require('fs');
const path = require('path');
const dns = require('dns');
const { MongoClient, Binary } = require('mongodb');
require('dotenv').config();

if (process.platform === 'win32') {
  try {
    dns.setServers(['8.8.8.8', '1.1.1.1']);
  } catch {
    // ignore if DNS override is not permitted
  }
}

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
  'Sauvik Nath',
  'Somnath Mandal',
  'Sujata Kalita',
  'Utpal Adhikary',
  'Uttam Kumar Mohanta',
];

const MONGODB_URI =
  process.env.MONGODB_URI ||
  process.env.MONGO_URI ||
  'mongodb://127.0.0.1:27017/wedding_gifts';

let client = null;
let dbInstance = null;

async function getDb() {
  if (dbInstance) return dbInstance;
  try {
    if (!client) {
      client = new MongoClient(MONGODB_URI, {
        maxPoolSize: 5,
        serverSelectionTimeoutMS: 8000,
      });
    }
    await client.connect();
    dbInstance = client.db();
    return dbInstance;
  } catch (err) {
    client = null;
    dbInstance = null;
    throw err;
  }
}

async function getNextId(sequenceName) {
  const db = await getDb();
  const res = await db.collection('counters').findOneAndUpdate(
    { _id: sequenceName },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' }
  );
  return res.seq;
}

async function initDb() {
  const db = await getDb();

  await db.collection('weddings').createIndex({ id: 1 }, { unique: true });
  await db.collection('contributors').createIndex({ id: 1 }, { unique: true });
  await db
    .collection('contributors')
    .createIndex({ wedding_id: 1, giver_name_lower: 1 }, { unique: true });
  await db.collection('uploaded_files').createIndex({ filename: 1 }, { unique: true });

  // Seed default wedding if none exists
  const weddingCount = await db.collection('weddings').countDocuments();
  let defaultWeddingId = 1;
  if (weddingCount === 0) {
    defaultWeddingId = await getNextId('weddings');
    await db.collection('weddings').insertOne({
      id: defaultWeddingId,
      title: "Pradunya's Wedding Gift Collection",
      payee_name: 'Nilam Jyoti Sharma',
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
    });
  } else {
    const first = await db
      .collection('weddings')
      .find({})
      .sort({ id: 1 })
      .limit(1)
      .toArray();
    defaultWeddingId = first[0].id;
  }

  // Seed initial 47 contributors if collection is empty
  const contribCount = await db.collection('contributors').countDocuments();
  if (contribCount === 0) {
    const now = new Date();
    const docs = [];
    for (const name of INITIAL_GIVERS) {
      const id = await getNextId('contributors');
      docs.push({
        id,
        wedding_id: defaultWeddingId,
        giver_name: name,
        giver_name_lower: name.trim().toLowerCase(),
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
    console.log(`Seeded ${docs.length} contributors in MongoDB.`);
  }

  // Migrate any local uploads into MongoDB uploaded_files if not already stored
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
      await db.collection('uploaded_files').updateOne(
        { filename: file },
        {
          $setOnInsert: {
            filename: file,
            mime_type: mime,
            data: new Binary(data),
            created_at: new Date(),
          },
        },
        { upsert: true }
      );
    }
  }
}

module.exports = { getDb, getNextId, initDb };
