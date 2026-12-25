-- ==============================================================================
-- Smart QR Multi-Hotel Restaurant System
-- Production Supabase Schema: Base Tables, Atomic Rate Limit RPC, RLS, Storage
-- + Multi-Hotel Migration (safe on both fresh and existing databases)
-- Run this script in Supabase SQL Editor.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. MENU ITEMS
CREATE TABLE IF NOT EXISTS public.menu_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  veg BOOLEAN NOT NULL DEFAULT true,
  price INTEGER NOT NULL CHECK (price >= 0),
  description TEXT DEFAULT '',
  image_url TEXT DEFAULT '',
  popular BOOLEAN NOT NULL DEFAULT false,
  sold_out BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL DEFAULT 100,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. ORDERS
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_num BIGSERIAL UNIQUE,
  table_num INTEGER NOT NULL CHECK (table_num BETWEEN 1 AND 200),
  items JSONB NOT NULL,
  subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
  gst INTEGER NOT NULL CHECK (gst >= 0),
  total INTEGER NOT NULL CHECK (total >= 0),
  note TEXT DEFAULT '',
  guest_phone TEXT DEFAULT '',
  idempotency_key TEXT,
  status TEXT NOT NULL DEFAULT 'NEW'
    CHECK (status IN ('NEW', 'COOKING', 'READY', 'SERVED', 'PAID')),
  payment_requested BOOLEAN NOT NULL DEFAULT false,
  paid BOOLEAN NOT NULL DEFAULT false,
  payment_method TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_requested BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

-- 3. WAITER CALLS
CREATE TABLE IF NOT EXISTS public.waiter_calls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_num INTEGER NOT NULL CHECK (table_num BETWEEN 1 AND 200),
  reason TEXT DEFAULT 'Need assistance',
  resolved BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. RATINGS
CREATE TABLE IF NOT EXISTS public.ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_num INTEGER NOT NULL,
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. WHATSAPP MESSAGE LOG (Audit + Retry tracking)
CREATE TABLE IF NOT EXISTS public.message_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  recipient TEXT NOT NULL,
  provider TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SENT', 'FAILED', 'SKIPPED')),
  attempts INTEGER NOT NULL DEFAULT 1,
  provider_message_id TEXT DEFAULT '',
  error_message TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. RATE LIMITS (Atomic per-table & per-IP anti-spam)
CREATE TABLE IF NOT EXISTS public.rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 1,
  window_start TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.increment_rate_limit(
  p_key TEXT,
  p_window_seconds INTEGER
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  INSERT INTO public.rate_limits (key, count, window_start)
  VALUES (p_key, 1, now())
  ON CONFLICT (key) DO UPDATE
  SET
    count = CASE
      WHEN public.rate_limits.window_start + make_interval(secs => p_window_seconds) < now()
      THEN 1
      ELSE public.rate_limits.count + 1
    END,
    window_start = CASE
      WHEN public.rate_limits.window_start + make_interval(secs => p_window_seconds) < now()
      THEN now()
      ELSE public.rate_limits.window_start
    END
  RETURNING count INTO v_count;

  RETURN v_count;
END;
$$;

-- ==============================================================================
-- ROW-LEVEL SECURITY (RLS)
-- Only menu_items is readable by anon. orders, waiter_calls, ratings,
-- message_log, rate_limits, and hotels are strictly private to service_role APIs.
-- ==============================================================================
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waiter_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read menu_items" ON public.menu_items;
CREATE POLICY "Public read menu_items" ON public.menu_items FOR SELECT TO anon USING (true);

-- ==============================================================================
-- REALTIME PUBLICATION (menu_items only, idempotent)
-- ==============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'menu_items'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.menu_items;
  END IF;
END $$;

-- ==============================================================================
-- STORAGE BUCKET FOR DISH PHOTOS
-- ==============================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('menu-photos', 'menu-photos', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Public read menu-photos" ON storage.objects;
CREATE POLICY "Public read menu-photos"
  ON storage.objects FOR SELECT TO anon
  USING (bucket_id = 'menu-photos');

-- ==============================================================================
-- 001_multi_hotel.sql  -  Turn the single-restaurant schema into a multi-hotel one.
-- ==============================================================================

-- 1. HOTELS (one row per hotel; holds branding, payment, Wi-Fi and credentials)
CREATE TABLE IF NOT EXISTS public.hotels (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                TEXT NOT NULL UNIQUE
                      CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) BETWEEN 3 AND 40),
  name                TEXT NOT NULL,
  tagline             TEXT NOT NULL DEFAULT '',
  address             TEXT NOT NULL DEFAULT '',
  hours               TEXT NOT NULL DEFAULT '',
  gst_rate            NUMERIC(4,3) NOT NULL DEFAULT 0.05 CHECK (gst_rate >= 0 AND gst_rate <= 0.28),
  tables_count        INTEGER NOT NULL DEFAULT 10 CHECK (tables_count BETWEEN 1 AND 200),
  upi_id              TEXT NOT NULL DEFAULT '',
  upi_payee_name      TEXT NOT NULL DEFAULT '',
  wifi_ssid           TEXT NOT NULL DEFAULT '',
  wifi_password       TEXT NOT NULL DEFAULT '',
  owner_whatsapp      TEXT NOT NULL DEFAULT '',
  google_review_url   TEXT NOT NULL DEFAULT '',
  kitchen_pin_hash    TEXT,
  owner_username      TEXT,
  owner_password_hash TEXT,
  qr_version          INTEGER NOT NULL DEFAULT 1,
  active              BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.hotels (slug, name, tagline, address, hours, tables_count)
VALUES ('demo-hotel', 'Demo Hotel', 'Family Restaurant · Veg & Non-Veg',
        '123 Demo Street, Demo City', '11:30 AM – 11:00 PM (Daily)', 8)
ON CONFLICT (slug) DO NOTHING;

-- 2. hotel_id on every tenant-owned table
ALTER TABLE public.menu_items    ADD COLUMN IF NOT EXISTS hotel_id UUID REFERENCES public.hotels(id) ON DELETE CASCADE;
ALTER TABLE public.orders        ADD COLUMN IF NOT EXISTS hotel_id UUID REFERENCES public.hotels(id) ON DELETE CASCADE;
ALTER TABLE public.waiter_calls  ADD COLUMN IF NOT EXISTS hotel_id UUID REFERENCES public.hotels(id) ON DELETE CASCADE;
ALTER TABLE public.ratings       ADD COLUMN IF NOT EXISTS hotel_id UUID REFERENCES public.hotels(id) ON DELETE CASCADE;
ALTER TABLE public.message_log   ADD COLUMN IF NOT EXISTS hotel_id UUID REFERENCES public.hotels(id) ON DELETE SET NULL;

-- 3. Backfill every pre-existing row into Demo Hotel
UPDATE public.menu_items   SET hotel_id = (SELECT id FROM public.hotels WHERE slug='demo-hotel') WHERE hotel_id IS NULL;
UPDATE public.orders       SET hotel_id = (SELECT id FROM public.hotels WHERE slug='demo-hotel') WHERE hotel_id IS NULL;
UPDATE public.waiter_calls SET hotel_id = (SELECT id FROM public.hotels WHERE slug='demo-hotel') WHERE hotel_id IS NULL;
UPDATE public.ratings      SET hotel_id = (SELECT id FROM public.hotels WHERE slug='demo-hotel') WHERE hotel_id IS NULL;

ALTER TABLE public.menu_items   ALTER COLUMN hotel_id SET NOT NULL;
ALTER TABLE public.orders       ALTER COLUMN hotel_id SET NOT NULL;
ALTER TABLE public.waiter_calls ALTER COLUMN hotel_id SET NOT NULL;
ALTER TABLE public.ratings      ALTER COLUMN hotel_id SET NOT NULL;

-- 4. menu_items: dish id is unique PER HOTEL, not globally
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.menu_items'::regclass AND c.contype = 'p' AND a.attname = 'hotel_id'
  ) THEN
    ALTER TABLE public.menu_items DROP CONSTRAINT menu_items_pkey;
    ALTER TABLE public.menu_items ADD PRIMARY KEY (hotel_id, id);
  END IF;
END $$;

-- 5. orders: idempotency key unique per hotel; table range widened
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_idempotency_key_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_hotel_idem
  ON public.orders (hotel_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.orders       DROP CONSTRAINT IF EXISTS orders_table_num_check;
ALTER TABLE public.orders       ADD  CONSTRAINT orders_table_num_check       CHECK (table_num BETWEEN 1 AND 200);
ALTER TABLE public.waiter_calls DROP CONSTRAINT IF EXISTS waiter_calls_table_num_check;
ALTER TABLE public.waiter_calls ADD  CONSTRAINT waiter_calls_table_num_check CHECK (table_num BETWEEN 1 AND 200);

-- 6. Tenant-aware indexes
DROP INDEX IF EXISTS public.idx_orders_table_created;
DROP INDEX IF EXISTS public.idx_orders_status;
DROP INDEX IF EXISTS public.idx_message_log_created;
CREATE INDEX IF NOT EXISTS idx_orders_hotel_table_created ON public.orders       (hotel_id, table_num, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_hotel_status        ON public.orders       (hotel_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_hotel_created       ON public.orders       (hotel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_waiter_hotel_open          ON public.waiter_calls (hotel_id, resolved);
CREATE INDEX IF NOT EXISTS idx_ratings_hotel_created      ON public.ratings      (hotel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_msglog_hotel_created       ON public.message_log  (hotel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_menu_hotel_sort            ON public.menu_items   (hotel_id, sort_order);

-- 7. RLS: hotels holds Wi-Fi passwords + credential hashes -> NO anon policy at all.
ALTER TABLE public.hotels ENABLE ROW LEVEL SECURITY;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
