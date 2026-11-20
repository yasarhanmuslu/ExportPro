-- ============================================================
-- 042 — Fiyat Teklifi (price-offers) modülü
-- ============================================================
-- Ziyaret / fuar sonrası müşterilere gönderilen SADE fiyat teklifleri.
-- (Palet hesabı yapan tam proforma bu modülün işi değil.)
--
--   price_offers          → her teklif tek satır. Kalemler ve alt bilgiler
--                           jsonb olarak teklifin içinde tutulur: teklif bir
--                           belge; kopyala / revize et işlemleri tek satırı
--                           çoğaltır, kalem bazında ayrı sorgu ihtiyacı yok.
--   price_offer_defaults  → alt kısımdaki standart metinlerin (Description,
--                           Payment Terms, General Notes) dile göre varsayılanı.
--
-- Supabase 30.10.2026'dan beri yeni tablolara Data API erişimini otomatik
-- vermediği için GRANT satırları bu dosyada açıkça yazılı.
-- Erişim, diğer iş tablolarıyla aynı modül bazlı RLS kalıbıyla
-- (has_module_access, bkz. 003) 'price-offers' modülüne bağlandı.
--
-- Supabase SQL Editor'de bir kez çalıştırın. Tekrar çalıştırmak güvenlidir.
-- ============================================================

-- ── 1) price_offers ──────────────────────────────────────────
create table if not exists public.price_offers (
    id             uuid primary key default gen_random_uuid(),
    user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
    offer_no       text not null,
    revision       integer not null default 1,
    offer_date     date not null default current_date,
    revision_date  date,
    validity       text,
    price_list     text,
    language       text not null default 'en' check (language in ('en','tr')),
    currency       text not null default 'EUR' check (currency in ('EUR','USD','TRY')),
    customer_id    uuid references public.customers(id) on delete set null,
    short_name     text,                       -- dosya adında kullanılan kısa firma adı (ör. DIDA)
    buyer          jsonb not null default '{}'::jsonb,   -- company, address, attention, phone, mobile, email
    items          jsonb not null default '[]'::jsonb,   -- kalemler (görsel yolu, kod, tanım, renk, delik, palet, fiyat…)
    terms          jsonb not null default '{}'::jsonb,   -- origin, delivery, hs_code, goods, payment, notes
    options        jsonb not null default '{}'::jsonb,   -- görünür sütunlar, imza kartı vb.
    discount_rate  numeric(6,2),                         -- teklif geneli iskonto % (kalemde ayrıca değiştirilebilir)
    internal_note  text,                                 -- yalnızca programda görünür, çıktıya girmez
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now()
);

create index if not exists price_offers_user_idx     on public.price_offers(user_id);
create index if not exists price_offers_customer_idx on public.price_offers(customer_id);
create index if not exists price_offers_date_idx     on public.price_offers(offer_date desc);

-- ── 2) price_offer_defaults ──────────────────────────────────
create table if not exists public.price_offer_defaults (
    user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
    language    text not null check (language in ('en','tr')),
    terms       jsonb not null default '{}'::jsonb,
    updated_at  timestamptz not null default now(),
    primary key (user_id, language)
);

-- ── 3) GRANT (yeni tablolar için zorunlu) ─────────────────────
grant select, insert, update, delete on public.price_offers         to authenticated, service_role;
grant select, insert, update, delete on public.price_offer_defaults to authenticated, service_role;

-- ── 4) RLS ───────────────────────────────────────────────────
alter table public.price_offers         enable row level security;
alter table public.price_offer_defaults enable row level security;

drop policy if exists price_offers_select on public.price_offers;
create policy price_offers_select on public.price_offers for select
    using (has_module_access(user_id, array['price-offers'], 'view'));
drop policy if exists price_offers_insert on public.price_offers;
create policy price_offers_insert on public.price_offers for insert
    with check (has_module_access(user_id, array['price-offers'], 'edit'));
drop policy if exists price_offers_update on public.price_offers;
create policy price_offers_update on public.price_offers for update
    using (has_module_access(user_id, array['price-offers'], 'edit'))
    with check (has_module_access(user_id, array['price-offers'], 'edit'));
drop policy if exists price_offers_delete on public.price_offers;
create policy price_offers_delete on public.price_offers for delete
    using (has_module_access(user_id, array['price-offers'], 'edit'));

drop policy if exists price_offer_defaults_select on public.price_offer_defaults;
create policy price_offer_defaults_select on public.price_offer_defaults for select
    using (has_module_access(user_id, array['price-offers'], 'view'));
drop policy if exists price_offer_defaults_insert on public.price_offer_defaults;
create policy price_offer_defaults_insert on public.price_offer_defaults for insert
    with check (has_module_access(user_id, array['price-offers'], 'edit'));
drop policy if exists price_offer_defaults_update on public.price_offer_defaults;
create policy price_offer_defaults_update on public.price_offer_defaults for update
    using (has_module_access(user_id, array['price-offers'], 'edit'))
    with check (has_module_access(user_id, array['price-offers'], 'edit'));
drop policy if exists price_offer_defaults_delete on public.price_offer_defaults;
create policy price_offer_defaults_delete on public.price_offer_defaults for delete
    using (has_module_access(user_id, array['price-offers'], 'edit'));

-- ── 5) Fiyat Robotu liste fiyatlarını okuma ──────────────────
-- Teklif kalemi eklenirken liste fiyatı price_list'ten gelir.
drop policy if exists price_list_select on price_list;
create policy price_list_select on price_list for select
    using (has_module_access(user_id, array['prices','client-prices','price-offers'], 'view'));

-- customers / urunler zaten has_reference_read_access ile okunuyor; değişiklik gerekmez.
