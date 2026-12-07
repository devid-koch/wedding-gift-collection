-- Schema for Multi-Wedding Gift Collection

CREATE TABLE IF NOT EXISTS weddings (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL DEFAULT 'Pradunya''s Wedding Gift Collection',
  payee_name VARCHAR(255) NOT NULL DEFAULT 'Nilam Jyoti Sharma',
  upi_id VARCHAR(255) NOT NULL DEFAULT '',
  default_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_budget NUMERIC(12, 2) NOT NULL DEFAULT 0,
  last_collection_date VARCHAR(20) NOT NULL DEFAULT '',
  custom_qr_path VARCHAR(500) NOT NULL DEFAULT '',
  loader_image_path VARCHAR(500) NOT NULL DEFAULT '',
  is_closed BOOLEAN NOT NULL DEFAULT FALSE,
  gift_photo_path VARCHAR(500) NOT NULL DEFAULT '',
  gift_receipt_path VARCHAR(500) NOT NULL DEFAULT '',
  closing_note TEXT NOT NULL DEFAULT '',
  closed_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS contributors (
  id SERIAL PRIMARY KEY,
  wedding_id INTEGER REFERENCES weddings(id) ON DELETE CASCADE,
  giver_name VARCHAR(255) NOT NULL,
  gift_date DATE,
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  payment_method VARCHAR(50),
  payment_status VARCHAR(20) NOT NULL DEFAULT 'Pending' CHECK (payment_status IN ('Pending', 'In Review', 'Done')),
  receipt_path VARCHAR(500),
  receipt_original_name VARCHAR(255),
  is_false_receipt BOOLEAN NOT NULL DEFAULT FALSE,
  razorpay_order_id VARCHAR(100),
  razorpay_payment_id VARCHAR(100),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_receipt_required_for_done CHECK (
    payment_status <> 'Done' OR receipt_path IS NOT NULL OR payment_method = 'Cash'
  )
);

CREATE TABLE IF NOT EXISTS settings (
  key VARCHAR(100) PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS uploaded_files (
  filename VARCHAR(255) PRIMARY KEY,
  mime_type VARCHAR(100) NOT NULL,
  data BYTEA NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
