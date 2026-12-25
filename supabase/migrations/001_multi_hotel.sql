-- ============================================================================
-- 001_multi_hotel.sql  -  Turn the single-restaurant schema into a multi-hotel one.
-- Idempotent: safe on a fresh DB (after the base tables exist) and on an
-- existing DB that already holds data. Run in the Supabase SQL Editor.
-- ============================================================================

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
  kitchen_pin_hash    TEXT,            -- scrypt hash, NULL = login disabled
  owner_username      TEXT,
  owner_password_hash TEXT,            -- scrypt hash, NULL = login disabled
  qr_version          INTEGER NOT NULL DEFAULT 1,  -- bump to invalidate every printed QR
  active              BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Demo Hotel placeholder row (credentials are hashed + filled in by Node on first start)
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

-- 5. orders: idempotency key unique per hotel; table range widened (real limit = hotels.tables_count)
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
--    Only the server (service_role) may touch it.
ALTER TABLE public.hotels ENABLE ROW LEVEL SECURITY;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
