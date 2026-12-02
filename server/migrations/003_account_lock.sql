-- Migration 003: lost-device protection
-- locked_*: an Administrator locked the account (e.g. resident reported a lost phone)
-- sessions_revoked_at: every sign-in issued before this moment is invalid ("Sign out of all devices")
ALTER TABLE users ADD COLUMN locked_at DATETIME NULL;
ALTER TABLE users ADD COLUMN locked_reason VARCHAR(255) NULL;
ALTER TABLE users ADD COLUMN locked_by INT NULL;
ALTER TABLE users ADD COLUMN sessions_revoked_at DATETIME NULL;
