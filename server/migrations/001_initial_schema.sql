-- SMILECare Full-Stack MySQL 8.0 Schema (Migration 001)
-- Municipal Health Office of Taytay, Rizal — Rolling Botika Information System

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(64) PRIMARY KEY,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS residents (
  id INT AUTO_INCREMENT PRIMARY KEY,
  qr_code_id VARCHAR(32) NOT NULL UNIQUE,
  full_name VARCHAR(160) NOT NULL,
  email VARCHAR(190) NULL,
  barangay VARCHAR(80) NOT NULL,
  birthdate DATE NULL,
  sex VARCHAR(16) NULL,
  contact_number VARCHAR(40) NULL,
  address VARCHAR(255) NULL,
  senior_pwd_pregnant ENUM('NONE','SENIOR','PWD','PREGNANT') NOT NULL DEFAULT 'NONE',
  verification_status ENUM('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING',
  remarks TEXT NULL,
  id_document_name VARCHAR(190) NULL,
  id_document_data MEDIUMTEXT NULL,
  is_walkin TINYINT(1) NOT NULL DEFAULT 0,
  privacy_consent_at DATETIME NULL,
  registered_date DATE NOT NULL,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_residents_barangay (barangay, verification_status),
  INDEX idx_residents_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NULL UNIQUE,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(160) NOT NULL,
  role ENUM('RESIDENT','ADMIN','DOCTOR','PHARMACIST','ROLLING_BOTIKA_STAFF') NOT NULL,
  title VARCHAR(120) NULL,
  barangay VARCHAR(80) NULL,
  resident_id INT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  reset_code_hash VARCHAR(128) NULL,
  reset_code_expires_at DATETIME NULL,
  last_login_at DATETIME NULL,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_users_role_active (role, is_active),
  CONSTRAINT fk_users_resident FOREIGN KEY (resident_id) REFERENCES residents(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  user_agent VARCHAR(255) NULL,
  ip_address VARCHAR(64) NULL,
  expires_at DATETIME NOT NULL,
  revoked_at DATETIME NULL,
  replaced_by_hash CHAR(64) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_refresh_user_exp (user_id, expires_at),
  CONSTRAINT fk_refresh_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS security_audit_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NULL,
  actor_name VARCHAR(160) NULL,
  actor_role VARCHAR(32) NULL,
  event_type VARCHAR(64) NOT NULL,
  resource_type VARCHAR(64) NOT NULL,
  resource_id VARCHAR(64) NULL,
  ip_address VARCHAR(64) NULL,
  details TEXT NULL,
  metadata_json JSON NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_created (created_at),
  INDEX idx_audit_event (event_type, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rolling_botika_units (
  id VARCHAR(40) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  kind ENUM('Central','Rolling Botika','Health Center') NOT NULL DEFAULT 'Rolling Botika',
  barangay VARCHAR(80) NOT NULL,
  location VARCHAR(190) NOT NULL,
  latitude DECIMAL(10,6) NOT NULL,
  longitude DECIMAL(10,6) NOT NULL,
  operating_hours VARCHAR(64) NOT NULL DEFAULT '08:00 - 15:00',
  open_until VARCHAR(16) NOT NULL DEFAULT '15:00',
  status ENUM('OPEN','IN_PROGRESS','PAUSED','CLOSED') NOT NULL DEFAULT 'OPEN',
  services_json JSON NULL,
  served_today INT NOT NULL DEFAULT 0,
  now_serving_number VARCHAR(20) NULL,
  row_version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS medicines (
  id INT AUTO_INCREMENT PRIMARY KEY,
  generic_name VARCHAR(160) NOT NULL,
  brand_name VARCHAR(160) NULL,
  dosage_form VARCHAR(64) NOT NULL,
  strength VARCHAR(64) NOT NULL,
  category VARCHAR(80) NOT NULL DEFAULT 'Primary Care',
  abc_class ENUM('A','B','C') NOT NULL DEFAULT 'B',
  ven_class ENUM('V','E','N') NOT NULL DEFAULT 'E',
  unit VARCHAR(40) NOT NULL DEFAULT 'tablets',
  reorder_level INT NOT NULL DEFAULT 100,
  purpose VARCHAR(255) NULL,
  usage_guidance VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_medicines_active_name (is_active, generic_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS medicine_batches (
  id INT AUTO_INCREMENT PRIMARY KEY,
  medicine_id INT NOT NULL,
  batch_number VARCHAR(64) NOT NULL,
  expiry_date DATE NOT NULL,
  quantity_available INT NOT NULL,
  initial_quantity INT NOT NULL,
  supplier_source VARCHAR(160) NULL,
  storage_location VARCHAR(120) NOT NULL DEFAULT 'Central Dispensary',
  unit_id VARCHAR(40) NOT NULL DEFAULT 'central',
  status ENUM('ACTIVE','NEAR_EXPIRY','EXPIRED','DEPLETED') NOT NULL DEFAULT 'ACTIVE',
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_med_batch_unit (medicine_id, batch_number, unit_id),
  INDEX idx_batches_med_expiry (medicine_id, status, expiry_date),
  INDEX idx_batches_unit_med (unit_id, medicine_id),
  CONSTRAINT fk_batches_medicine FOREIGN KEY (medicine_id) REFERENCES medicines(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventory_ledger (
  ledger_id CHAR(36) PRIMARY KEY,
  medicine_id INT NOT NULL,
  batch_id INT NOT NULL,
  action_type ENUM('STOCK_IN','DISPENSE_OUT','ADJUSTMENT_IN','ADJUSTMENT_OUT','EXPIRED_DISPOSAL','DAMAGED_WRITEOFF','RETURN_IN') NOT NULL,
  quantity_delta INT NOT NULL,
  balance_before INT NOT NULL,
  balance_after INT NOT NULL,
  reference_type VARCHAR(50) NULL,
  reference_id VARCHAR(64) NULL,
  reason_notes TEXT NULL,
  performed_by_user_id INT NOT NULL,
  performed_by_name VARCHAR(160) NULL,
  performed_by_role VARCHAR(32) NOT NULL,
  source_mode ENUM('ONLINE','OFFLINE_SYNCED') DEFAULT 'ONLINE',
  client_device_id VARCHAR(64) NULL,
  idempotency_key CHAR(36) UNIQUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ledger_med_created (medicine_id, created_at),
  INDEX idx_ledger_batch_created (batch_id, created_at),
  INDEX idx_ledger_created (created_at),
  CONSTRAINT fk_ledger_medicine FOREIGN KEY (medicine_id) REFERENCES medicines(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ledger_batch FOREIGN KEY (batch_id) REFERENCES medicine_batches(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dispensing_transactions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tx_ref VARCHAR(32) NOT NULL,
  resident_id INT NOT NULL,
  medicine_id INT NOT NULL,
  batch_id INT NOT NULL,
  quantity_dispensed INT NOT NULL,
  prescribed_by VARCHAR(160) NULL,
  dispensed_by_user_id INT NOT NULL,
  dispensed_by_name VARCHAR(160) NULL,
  unit_id VARCHAR(40) NOT NULL DEFAULT 'central',
  barangay_location VARCHAR(120) NOT NULL,
  notes TEXT NULL,
  override_cooldown TINYINT(1) NOT NULL DEFAULT 0,
  override_reason VARCHAR(255) NULL,
  source_mode ENUM('ONLINE','OFFLINE_SYNCED') NOT NULL DEFAULT 'ONLINE',
  idempotency_key VARCHAR(64) UNIQUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_dispensing_resident_med (resident_id, medicine_id, created_at),
  INDEX idx_dispensing_created (created_at),
  CONSTRAINT fk_disp_resident FOREIGN KEY (resident_id) REFERENCES residents(id) ON DELETE RESTRICT,
  CONSTRAINT fk_disp_medicine FOREIGN KEY (medicine_id) REFERENCES medicines(id) ON DELETE RESTRICT,
  CONSTRAINT fk_disp_batch FOREIGN KEY (batch_id) REFERENCES medicine_batches(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS suppliers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  contact_person VARCHAR(120) NULL,
  phone VARCHAR(40) NULL,
  email VARCHAR(190) NULL,
  address VARCHAR(255) NULL,
  lead_time_days INT NOT NULL DEFAULT 7,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supply_orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  po_ref VARCHAR(32) NOT NULL UNIQUE,
  medicine_id INT NOT NULL,
  medicine_label VARCHAR(190) NOT NULL,
  quantity INT NOT NULL,
  unit VARCHAR(40) NOT NULL,
  supplier_id INT NULL,
  supplier_name VARCHAR(160) NULL,
  requested_by VARCHAR(160) NOT NULL,
  status ENUM('REQUESTED','ORDERED','DELIVERED','CANCELLED') NOT NULL DEFAULT 'REQUESTED',
  batch_number VARCHAR(64) NULL,
  expiry_date DATE NULL,
  notes TEXT NULL,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  delivered_at DATETIME NULL,
  CONSTRAINT fk_orders_medicine FOREIGN KEY (medicine_id) REFERENCES medicines(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS schedules (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  category VARCHAR(80) NOT NULL,
  barangay VARCHAR(80) NOT NULL,
  location VARCHAR(190) NOT NULL,
  unit_id VARCHAR(40) NOT NULL DEFAULT 'unit-sj',
  schedule_date DATE NOT NULL,
  start_time VARCHAR(10) NOT NULL DEFAULT '08:00',
  end_time VARCHAR(10) NOT NULL DEFAULT '15:00',
  capacity INT NOT NULL DEFAULT 60,
  booked_count INT NOT NULL DEFAULT 0,
  doctor_name VARCHAR(160) NULL,
  status ENUM('SCHEDULED','ONGOING','COMPLETED','CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
  notes TEXT NULL,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_schedules_date_brgy (schedule_date, barangay)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS appointments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  appt_ref VARCHAR(32) NOT NULL UNIQUE,
  resident_id INT NOT NULL,
  schedule_id INT NULL,
  service_name VARCHAR(160) NOT NULL,
  barangay VARCHAR(80) NOT NULL,
  location VARCHAR(190) NOT NULL,
  appointment_date DATE NOT NULL,
  time_slot VARCHAR(32) NULL,
  doctor_name VARCHAR(160) NULL,
  requested_medicines_json JSON NULL,
  status ENUM('PENDING','CONFIRMED','COMPLETED','CANCELLED','NO_SHOW') NOT NULL DEFAULT 'PENDING',
  notes TEXT NULL,
  idempotency_key VARCHAR(64) UNIQUE,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_appointments_resident (resident_id, appointment_date),
  INDEX idx_appointments_date_status (appointment_date, status),
  CONSTRAINT fk_appt_resident FOREIGN KEY (resident_id) REFERENCES residents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS epila_tickets (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ticket_number VARCHAR(20) NOT NULL,
  resident_id INT NULL,
  resident_name VARCHAR(160) NOT NULL,
  unit_id VARCHAR(40) NOT NULL,
  unit_name VARCHAR(120) NOT NULL,
  barangay VARCHAR(80) NOT NULL,
  purpose VARCHAR(120) NOT NULL,
  lane VARCHAR(40) NOT NULL DEFAULT 'Consultation',
  priority_lane ENUM('NONE','SENIOR','PWD','PREGNANT') NOT NULL DEFAULT 'NONE',
  status ENUM('WAITING','CALLING','SERVING','COMPLETED','NO_SHOW','CANCELLED') NOT NULL DEFAULT 'WAITING',
  recall_count INT NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 1,
  queue_date DATE NOT NULL,
  idempotency_key VARCHAR(64) UNIQUE,
  called_at DATETIME NULL,
  completed_at DATETIME NULL,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_queue_date_status (queue_date, status, priority_lane),
  INDEX idx_queue_unit_date (unit_id, queue_date, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS consultations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  resident_id INT NOT NULL,
  consultation_type VARCHAR(80) NOT NULL,
  consultation_date DATE NOT NULL,
  barangay VARCHAR(80) NOT NULL,
  provider_name VARCHAR(160) NOT NULL,
  recorded_by_user_id INT NULL,
  bp_systolic INT NULL,
  bp_diastolic INT NULL,
  blood_sugar_mgdl INT NULL,
  temperature_c DECIMAL(4,1) NULL,
  weight_kg DECIMAL(5,2) NULL,
  chief_complaint VARCHAR(255) NULL,
  assessment TEXT NOT NULL,
  recommendation TEXT NULL,
  follow_up_date DATE NULL,
  idempotency_key VARCHAR(64) UNIQUE,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_consult_resident_date (resident_id, consultation_date),
  CONSTRAINT fk_consult_resident FOREIGN KEY (resident_id) REFERENCES residents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vaccinations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  resident_id INT NOT NULL,
  vaccine_name VARCHAR(120) NOT NULL,
  dose_number VARCHAR(32) NOT NULL,
  lot_number VARCHAR(64) NOT NULL,
  site VARCHAR(64) NULL,
  vaccination_date DATE NOT NULL,
  next_due_date DATE NULL,
  barangay VARCHAR(80) NOT NULL,
  administered_by VARCHAR(160) NOT NULL,
  recorded_by_user_id INT NULL,
  notes TEXT NULL,
  idempotency_key VARCHAR(64) UNIQUE,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_vacc_resident_date (resident_id, vaccination_date),
  CONSTRAINT fk_vacc_resident FOREIGN KEY (resident_id) REFERENCES residents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS announcements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  summary VARCHAR(320) NULL,
  body TEXT NOT NULL,
  category ENUM('ADVISORY','SCHEDULE','PROGRAM','URGENT') NOT NULL DEFAULT 'ADVISORY',
  barangay VARCHAR(80) NULL,
  image_url VARCHAR(255) NULL,
  cta_label VARCHAR(80) NULL,
  cta_route VARCHAR(80) NULL,
  is_pinned TINYINT(1) NOT NULL DEFAULT 0,
  published_date DATE NOT NULL,
  author_name VARCHAR(160) NOT NULL DEFAULT 'Municipal Health Office',
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_announce_pinned_date (is_pinned, published_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS knowledge_base (
  id INT AUTO_INCREMENT PRIMARY KEY,
  category VARCHAR(80) NOT NULL,
  question VARCHAR(255) NOT NULL,
  answer TEXT NOT NULL,
  keywords VARCHAR(255) NULL,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS support_tickets (
  id INT AUTO_INCREMENT PRIMARY KEY,
  resident_id INT NULL,
  name VARCHAR(160) NOT NULL,
  email VARCHAR(190) NOT NULL,
  category VARCHAR(80) NOT NULL DEFAULT 'General Support',
  message TEXT NOT NULL,
  status ENUM('OPEN','RESOLVED') NOT NULL DEFAULT 'OPEN',
  resolution_note TEXT NULL,
  resolved_by VARCHAR(160) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  resolved_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  endpoint VARCHAR(512) NOT NULL UNIQUE,
  p256dh VARCHAR(255) NOT NULL,
  auth VARCHAR(128) NOT NULL,
  user_agent VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_used_at DATETIME NULL,
  INDEX idx_push_user (user_id),
  CONSTRAINT fk_push_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NULL,
  role_target VARCHAR(32) NULL,
  category VARCHAR(48) NOT NULL,
  title VARCHAR(190) NOT NULL,
  body TEXT NOT NULL,
  action_url VARCHAR(190) NULL,
  metadata_json JSON NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_notif_user_read (user_id, is_read, created_at),
  INDEX idx_notif_role_created (role_target, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS processed_sync_keys (
  idempotency_key CHAR(36) PRIMARY KEY,
  user_id INT NOT NULL,
  entity_type VARCHAR(32) NOT NULL,
  operation_type VARCHAR(32) NOT NULL,
  response_json JSON NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sync_conflicts (
  conflict_id CHAR(36) PRIMARY KEY,
  idempotency_key CHAR(36) NULL,
  entity_type VARCHAR(40) NOT NULL,
  entity_id VARCHAR(64) NOT NULL,
  conflict_reason VARCHAR(80) NOT NULL,
  server_snapshot_json JSON NOT NULL,
  incoming_payload_json JSON NOT NULL,
  submitted_by_user_id INT NOT NULL,
  submitted_by_name VARCHAR(160) NULL,
  device_id VARCHAR(64) NULL,
  status ENUM('OPEN','RESOLVED_KEEP_SERVER','RESOLVED_APPLY_INCOMING','RESOLVED_MERGED') NOT NULL DEFAULT 'OPEN',
  resolution_notes TEXT NULL,
  resolved_by INT NULL,
  resolved_at DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_conflicts_status_created (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS api_traffic_metrics (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  bucket_minute DATETIME NOT NULL,
  route_template VARCHAR(160) NOT NULL,
  http_method VARCHAR(10) NOT NULL,
  user_role VARCHAR(32) NOT NULL DEFAULT 'ANONYMOUS',
  request_count INT NOT NULL DEFAULT 0,
  status_2xx INT NOT NULL DEFAULT 0,
  status_4xx INT NOT NULL DEFAULT 0,
  status_5xx INT NOT NULL DEFAULT 0,
  latency_sum_ms DOUBLE NOT NULL DEFAULT 0,
  latency_p50_ms DOUBLE NOT NULL DEFAULT 0,
  latency_p95_ms DOUBLE NOT NULL DEFAULT 0,
  latency_p99_ms DOUBLE NOT NULL DEFAULT 0,
  max_latency_ms DOUBLE NOT NULL DEFAULT 0,
  UNIQUE KEY uk_bucket_route_method_role (bucket_minute, route_template, http_method, user_role),
  INDEX idx_metrics_bucket (bucket_minute, route_template)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
