ALTER TABLE event_menu_items ADD COLUMN auto_sold_out boolean NOT NULL DEFAULT false;
CREATE INDEX orders_pending_expiry ON orders (reservation_expires_at)
  WHERE payment_status = 'PENDING' AND reservation_expires_at IS NOT NULL;
