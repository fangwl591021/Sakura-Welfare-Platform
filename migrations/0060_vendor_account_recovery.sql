-- No backfill. Password reset and link invalidation commit in one statement.
CREATE TABLE IF NOT EXISTS welfare_vendor_recovery (
  vendor_id TEXT PRIMARY KEY,
  digest TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('mail','verified')),
  expires INTEGER NOT NULL,
  line_uid TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS vendor_recovery_expiry ON welfare_vendor_recovery(expires);
CREATE INDEX IF NOT EXISTS vendor_recovery_digest ON welfare_vendor_recovery(digest);
CREATE TABLE IF NOT EXISTS welfare_vendor_recovery_limits (
  bucket TEXT PRIMARY KEY,
  expires INTEGER NOT NULL,
  hits INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS vendor_recovery_limit_expiry ON welfare_vendor_recovery_limits(expires);
CREATE TRIGGER IF NOT EXISTS vendor_recovery_changed AFTER UPDATE ON welfare_vendors
WHEN NEW.vendor_portal_password IS NOT OLD.vendor_portal_password
  OR NEW.vendor_portal_username IS NOT OLD.vendor_portal_username
  OR NEW.email IS NOT OLD.email OR NEW.tax_id IS NOT OLD.tax_id
  OR NEW.contact_line_user_id IS NOT OLD.contact_line_user_id
  OR NEW.submitted_by_line_user_id IS NOT OLD.submitted_by_line_user_id
  OR NEW.is_hidden IS NOT OLD.is_hidden OR NEW.status IS NOT OLD.status
  OR NEW.contract_terminated_at IS NOT OLD.contract_terminated_at
BEGIN
  DELETE FROM welfare_vendor_recovery WHERE digest IN (
    SELECT digest FROM welfare_vendor_recovery WHERE vendor_id=OLD.id
  );
END;
CREATE TRIGGER IF NOT EXISTS vendor_recovery_deleted AFTER DELETE ON welfare_vendors
BEGIN
  DELETE FROM welfare_vendor_recovery WHERE vendor_id=OLD.id;
END;
