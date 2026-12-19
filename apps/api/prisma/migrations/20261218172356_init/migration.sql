-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('USER', 'PLATFORM_ADMIN');

-- CreateEnum
CREATE TYPE "OrganizationRole" AS ENUM ('OWNER', 'ORGANISER', 'VIEWER');

-- CreateEnum
CREATE TYPE "VendorRole" AS ENUM ('OWNER', 'MANAGER', 'STAFF');

-- CreateEnum
CREATE TYPE "EventStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'LIVE', 'ENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('REQUESTED', 'ACCEPTED', 'CONFIRMED', 'DECLINED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PickupWindowStatus" AS ENUM ('OPEN', 'PAUSED', 'FULL', 'CLOSED');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('PLACED', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'COMPLETED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'SIMULATED_PAID', 'FAILED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PaymentProvider" AS ENUM ('SIMULATED_UPI', 'RAZORPAY');

-- CreateEnum
CREATE TYPE "PaymentAttemptStatus" AS ENUM ('INITIATED', 'SUCCEEDED', 'FAILED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "IdempotencyStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('PREVIEW', 'SCHEDULED', 'PAID');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "full_name" TEXT NOT NULL,
    "password_hash" TEXT,
    "platform_role" "PlatformRole" NOT NULL DEFAULT 'USER',
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_members" (
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "OrganizationRole" NOT NULL DEFAULT 'ORGANISER',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_members_pkey" PRIMARY KEY ("organization_id","user_id")
);

-- CreateTable
CREATE TABLE "events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "venue_name" TEXT NOT NULL,
    "pickup_zone" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "daily_open_time" TEXT NOT NULL DEFAULT '10:00',
    "daily_close_time" TEXT NOT NULL DEFAULT '22:00',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "expected_daily_attendance" INTEGER NOT NULL,
    "slot_interval_minutes" INTEGER NOT NULL DEFAULT 15,
    "attendee_platform_fee_paise" INTEGER NOT NULL DEFAULT 1500,
    "vendor_commission_bps" INTEGER NOT NULL DEFAULT 500,
    "requirements_text" TEXT,
    "target_vendor_count" INTEGER NOT NULL DEFAULT 5,
    "status" "EventStatus" NOT NULL DEFAULT 'DRAFT',
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendors" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "cuisines" TEXT[],
    "description" TEXT,
    "fssai_verified" BOOLEAN NOT NULL DEFAULT false,
    "fssai_number" TEXT,
    "rating_avg" DECIMAL(2,1) NOT NULL DEFAULT 4.5,
    "rating_count" INTEGER NOT NULL DEFAULT 0,
    "is_pure_veg" BOOLEAN NOT NULL DEFAULT false,
    "capacity_per_hour" INTEGER NOT NULL,
    "avg_prep_min" INTEGER NOT NULL,
    "avg_price_min_paise" INTEGER NOT NULL,
    "avg_price_max_paise" INTEGER NOT NULL,
    "payout_account_label" TEXT,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "vendors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_members" (
    "vendor_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "VendorRole" NOT NULL DEFAULT 'MANAGER',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_members_pkey" PRIMARY KEY ("vendor_id","user_id")
);

-- CreateTable
CREATE TABLE "menu_items" (
    "id" UUID NOT NULL,
    "vendor_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "is_veg" BOOLEAN NOT NULL DEFAULT true,
    "is_bestseller" BOOLEAN NOT NULL DEFAULT false,
    "base_price_paise" INTEGER NOT NULL,
    "image_url" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "menu_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_bookings" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "vendor_id" UUID NOT NULL,
    "status" "BookingStatus" NOT NULL DEFAULT 'REQUESTED',
    "stall_code" TEXT,
    "collection_point" TEXT,
    "requested_by_user_id" UUID,
    "request_note" TEXT,
    "slot_capacity_override" INTEGER,
    "responded_at" TIMESTAMPTZ,
    "confirmed_at" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "vendor_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_menu_items" (
    "id" UUID NOT NULL,
    "vendor_booking_id" UUID NOT NULL,
    "menu_item_id" UUID NOT NULL,
    "event_price_paise" INTEGER NOT NULL,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "stock_remaining" INTEGER,
    "sold_count" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "event_menu_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pickup_windows" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "vendor_booking_id" UUID NOT NULL,
    "service_date" DATE NOT NULL,
    "starts_at" TIMESTAMPTZ NOT NULL,
    "ends_at" TIMESTAMPTZ NOT NULL,
    "max_capacity" INTEGER NOT NULL,
    "reserved_count" INTEGER NOT NULL DEFAULT 0,
    "status" "PickupWindowStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "pickup_windows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "vendor_booking_id" UUID NOT NULL,
    "pickup_window_id" UUID NOT NULL,
    "attendee_user_id" UUID NOT NULL,
    "order_code" TEXT NOT NULL,
    "pickup_pin" TEXT NOT NULL,
    "pin_attempts" INTEGER NOT NULL DEFAULT 0,
    "pin_locked_at" TIMESTAMPTZ,
    "pin_override_by_user_id" UUID,
    "pin_override_reason" TEXT,
    "pin_override_at" TIMESTAMPTZ,
    "status" "OrderStatus" NOT NULL DEFAULT 'PLACED',
    "payment_status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "subtotal_paise" INTEGER NOT NULL,
    "attendee_fee_paise" INTEGER NOT NULL,
    "total_paise" INTEGER NOT NULL,
    "commission_paise" INTEGER NOT NULL,
    "net_vendor_paise" INTEGER NOT NULL,
    "customer_name_snapshot" TEXT NOT NULL,
    "stall_code_snapshot" TEXT NOT NULL,
    "reservation_expires_at" TIMESTAMPTZ,
    "placed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_at" TIMESTAMPTZ,
    "preparing_at" TIMESTAMPTZ,
    "ready_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "cancelled_at" TIMESTAMPTZ,
    "cancel_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "event_menu_item_id" UUID NOT NULL,
    "item_name_snapshot" TEXT NOT NULL,
    "is_veg_snapshot" BOOLEAN NOT NULL,
    "unit_price_paise_snapshot" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "line_total_paise" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_status_history" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "from_status" "OrderStatus",
    "to_status" "OrderStatus" NOT NULL,
    "actor_user_id" UUID,
    "actor_role" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "provider" "PaymentProvider" NOT NULL DEFAULT 'SIMULATED_UPI',
    "provider_ref" TEXT,
    "amount_paise" INTEGER NOT NULL,
    "status" "PaymentAttemptStatus" NOT NULL DEFAULT 'INITIATED',
    "is_simulated" BOOLEAN NOT NULL DEFAULT true,
    "metadata_json" JSONB,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMPTZ,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "status" "IdempotencyStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "response_status" INTEGER,
    "response_body_json" JSONB,
    "order_id" UUID,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_activities" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "vendor_booking_id" UUID,
    "order_id" UUID,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "subtitle" TEXT,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlement_summaries" (
    "id" UUID NOT NULL,
    "vendor_booking_id" UUID NOT NULL,
    "gross_sales_paise" BIGINT NOT NULL DEFAULT 0,
    "order_count" INTEGER NOT NULL DEFAULT 0,
    "commission_bps" INTEGER NOT NULL,
    "commission_paise" BIGINT NOT NULL DEFAULT 0,
    "net_settlement_paise" BIGINT NOT NULL DEFAULT 0,
    "payout_status" "PayoutStatus" NOT NULL DEFAULT 'PREVIEW',
    "payout_reference" TEXT,
    "is_simulated" BOOLEAN NOT NULL DEFAULT true,
    "computed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "settlement_summaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "event_name" TEXT NOT NULL,
    "rooms" TEXT[],
    "payload_json" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "processed_at" TIMESTAMPTZ,
    "next_attempt_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_key" ON "users"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_user_id_expires_at_idx" ON "refresh_tokens"("user_id", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "events_slug_key" ON "events"("slug");

-- CreateIndex
CREATE INDEX "events_organization_id_status_idx" ON "events"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "vendors_slug_key" ON "vendors"("slug");

-- CreateIndex
CREATE INDEX "menu_items_vendor_id_is_active_idx" ON "menu_items"("vendor_id", "is_active");

-- CreateIndex
CREATE INDEX "vendor_bookings_event_id_status_idx" ON "vendor_bookings"("event_id", "status");

-- CreateIndex
CREATE INDEX "vendor_bookings_vendor_id_status_idx" ON "vendor_bookings"("vendor_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_bookings_event_id_vendor_id_key" ON "vendor_bookings"("event_id", "vendor_id");

-- CreateIndex
CREATE INDEX "event_menu_items_vendor_booking_id_is_available_idx" ON "event_menu_items"("vendor_booking_id", "is_available");

-- CreateIndex
CREATE UNIQUE INDEX "event_menu_items_vendor_booking_id_menu_item_id_key" ON "event_menu_items"("vendor_booking_id", "menu_item_id");

-- CreateIndex
CREATE INDEX "pickup_windows_vendor_booking_id_service_date_starts_at_idx" ON "pickup_windows"("vendor_booking_id", "service_date", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "pickup_windows_vendor_booking_id_starts_at_key" ON "pickup_windows"("vendor_booking_id", "starts_at");

-- CreateIndex
CREATE INDEX "orders_vendor_booking_id_status_placed_at_idx" ON "orders"("vendor_booking_id", "status", "placed_at" DESC);

-- CreateIndex
CREATE INDEX "orders_event_id_pickup_window_id_status_idx" ON "orders"("event_id", "pickup_window_id", "status");

-- CreateIndex
CREATE INDEX "orders_attendee_user_id_event_id_placed_at_idx" ON "orders"("attendee_user_id", "event_id", "placed_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "orders_event_id_order_code_key" ON "orders"("event_id", "order_code");

-- CreateIndex
CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");

-- CreateIndex
CREATE INDEX "order_status_history_order_id_created_at_idx" ON "order_status_history"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "payments_order_id_idx" ON "payments"("order_id");

-- CreateIndex
CREATE INDEX "idempotency_keys_expires_at_idx" ON "idempotency_keys"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_user_id_scope_key_key" ON "idempotency_keys"("user_id", "scope", "key");

-- CreateIndex
CREATE INDEX "event_activities_event_id_created_at_idx" ON "event_activities"("event_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "settlement_summaries_vendor_booking_id_key" ON "settlement_summaries"("vendor_booking_id");

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_members" ADD CONSTRAINT "vendor_members_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_members" ADD CONSTRAINT "vendor_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_bookings" ADD CONSTRAINT "vendor_bookings_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_bookings" ADD CONSTRAINT "vendor_bookings_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_bookings" ADD CONSTRAINT "vendor_bookings_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_menu_items" ADD CONSTRAINT "event_menu_items_vendor_booking_id_fkey" FOREIGN KEY ("vendor_booking_id") REFERENCES "vendor_bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_menu_items" ADD CONSTRAINT "event_menu_items_menu_item_id_fkey" FOREIGN KEY ("menu_item_id") REFERENCES "menu_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pickup_windows" ADD CONSTRAINT "pickup_windows_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pickup_windows" ADD CONSTRAINT "pickup_windows_vendor_booking_id_fkey" FOREIGN KEY ("vendor_booking_id") REFERENCES "vendor_bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_vendor_booking_id_fkey" FOREIGN KEY ("vendor_booking_id") REFERENCES "vendor_bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_pickup_window_id_fkey" FOREIGN KEY ("pickup_window_id") REFERENCES "pickup_windows"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_attendee_user_id_fkey" FOREIGN KEY ("attendee_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_pin_override_by_user_id_fkey" FOREIGN KEY ("pin_override_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_event_menu_item_id_fkey" FOREIGN KEY ("event_menu_item_id") REFERENCES "event_menu_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_activities" ADD CONSTRAINT "event_activities_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_activities" ADD CONSTRAINT "event_activities_vendor_booking_id_fkey" FOREIGN KEY ("vendor_booking_id") REFERENCES "vendor_bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_activities" ADD CONSTRAINT "event_activities_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_summaries" ADD CONSTRAINT "settlement_summaries_vendor_booking_id_fkey" FOREIGN KEY ("vendor_booking_id") REFERENCES "vendor_bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- =============================================================================
-- Custom PostgreSQL Constraints & Partial Indexes for Swiggy Occasion
-- Append to the initial migration generated by `prisma migrate dev --create-only`
-- (Prisma schema DSL does not natively express CHECK or partial unique indexes.)
-- =============================================================================

-- Events
ALTER TABLE events
  ADD CONSTRAINT chk_events_slot_interval CHECK (slot_interval_minutes IN (15, 20, 30)),
  ADD CONSTRAINT chk_events_date_range CHECK (end_date >= start_date),
  ADD CONSTRAINT chk_events_attendee_fee CHECK (attendee_platform_fee_paise >= 0),
  ADD CONSTRAINT chk_events_commission_bps CHECK (vendor_commission_bps BETWEEN 0 AND 10000);

-- Vendors & Menu Items
ALTER TABLE vendors
  ADD CONSTRAINT chk_vendors_capacity_pos CHECK (capacity_per_hour > 0),
  ADD CONSTRAINT chk_vendors_prep_pos CHECK (avg_prep_min > 0),
  ADD CONSTRAINT chk_vendors_price_range CHECK (avg_price_min_paise > 0 AND avg_price_max_paise >= avg_price_min_paise);

ALTER TABLE menu_items
  ADD CONSTRAINT chk_menu_items_price_pos CHECK (base_price_paise > 0);

-- Unique confirmed stall code per event
CREATE UNIQUE INDEX uq_vendor_bookings_confirmed_stall
  ON vendor_bookings (event_id, stall_code)
  WHERE stall_code IS NOT NULL AND status = 'CONFIRMED';

-- Event-scoped menu items (transactional stock guard)
ALTER TABLE event_menu_items
  ADD CONSTRAINT chk_event_menu_items_price_pos CHECK (event_price_paise > 0),
  ADD CONSTRAINT chk_event_menu_items_stock_nonneg CHECK (stock_remaining IS NULL OR stock_remaining >= 0),
  ADD CONSTRAINT chk_event_menu_items_sold_nonneg CHECK (sold_count >= 0);

-- Pickup windows (atomic capacity guard)
ALTER TABLE pickup_windows
  ADD CONSTRAINT chk_pickup_windows_time_range CHECK (ends_at > starts_at),
  ADD CONSTRAINT chk_pickup_windows_max_cap_pos CHECK (max_capacity > 0),
  ADD CONSTRAINT chk_pickup_windows_reserved_bounds CHECK (reserved_count >= 0 AND reserved_count <= max_capacity);

-- Orders & Order Items (integer paise math invariants)
ALTER TABLE orders
  ADD CONSTRAINT chk_orders_subtotal_pos CHECK (subtotal_paise > 0),
  ADD CONSTRAINT chk_orders_fee_nonneg CHECK (attendee_fee_paise >= 0),
  ADD CONSTRAINT chk_orders_total_math CHECK (total_paise = subtotal_paise + attendee_fee_paise),
  ADD CONSTRAINT chk_orders_pin_format CHECK (pickup_pin ~ '^[0-9]{4}$'),
  ADD CONSTRAINT chk_orders_pin_attempts_nonneg CHECK (pin_attempts >= 0);

ALTER TABLE order_items
  ADD CONSTRAINT chk_order_items_qty_pos CHECK (quantity > 0),
  ADD CONSTRAINT chk_order_items_line_total CHECK (line_total_paise = unit_price_paise_snapshot * quantity);

-- Payments (unique provider reference when present)
CREATE UNIQUE INDEX uq_payments_provider_ref
  ON payments (provider, provider_ref)
  WHERE provider_ref IS NOT NULL;

-- Partial index for fast outbox polling
CREATE INDEX idx_outbox_unprocessed
  ON outbox_events (next_attempt_at, created_at)
  WHERE processed_at IS NULL;

