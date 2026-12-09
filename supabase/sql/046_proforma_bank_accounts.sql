-- ============================================================
-- 046 — Proforma (Fiyat Teklifi modülü içinde) + firma banka hesapları
-- ============================================================
-- 08.12.2026: patron, Fiyat Teklifi modülüne sipariş hazırlamak için
-- PROFORMA eklenmesini istedi. Referans: "PAFFONI 2026-05 Proforma Inv.
-- 11.11.2026 v.3.xlsx".
--
--   price_offers.doc_type   → 'offer' (fiyat teklifi) | 'proforma'
--   price_offers.proforma   → proformaya özgü bilgiler (jsonb):
--                             masraflar (freight, insurance, other_costs,
--                             other_discounts), lojistik (palet ölçüsü,
--                             taşıma şekli, ağırlık düzeltmeleri) ve seçilen
--                             banka hesabının KOPYASI. Kopya bilerek: hesap
--                             bilgisi ileride değişirse eski proformalar
--                             değişmesin.
--   company_bank_accounts   → Excel'deki gizli "Banka Bilgileri" sayfasının
--                             karşılığı (D399 hücresindeki kod listesi).
--                             3 banka × 2 firma (IDEVIT / Ideal) × 3 para birimi.
--
-- Supabase SQL Editor'de bir kez çalıştırın. Tekrar çalıştırmak güvenlidir
-- (hesaplar yalnızca tablo boşsa eklenir).
-- ============================================================

-- ── 1) price_offers: belge türü + proforma alanları ─────────────
alter table public.price_offers add column if not exists doc_type text not null default 'offer';
alter table public.price_offers add column if not exists proforma jsonb not null default '{}'::jsonb;

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'price_offers_doc_type_check') then
        alter table public.price_offers
            add constraint price_offers_doc_type_check check (doc_type in ('offer', 'proforma'));
    end if;
end $$;

create index if not exists price_offers_doc_type_idx on public.price_offers(doc_type);

-- ── 2) company_bank_accounts ─────────────────────────────────────
create table if not exists public.company_bank_accounts (
    id            uuid primary key default gen_random_uuid(),
    user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
    code          text not null,                -- ör. VAKIF KATILIM-IDEVIT-EUR (Excel D399)
    company_name  text not null,                -- hesap sahibi firma
    bank_name     text not null,
    branch        text,
    currency      text not null check (currency in ('EUR','USD','TRY')),
    account_no    text,
    iban          text,
    swift         text,
    sort_order    integer not null default 0,
    is_active     boolean not null default true,
    created_at    timestamptz not null default now(),
    unique (user_id, code)
);

create index if not exists company_bank_accounts_user_idx on public.company_bank_accounts(user_id);

-- Yeni tablolar için açık GRANT şart (Supabase 30.10.2026'dan beri otomatik vermiyor)
grant select, insert, update, delete on public.company_bank_accounts to authenticated, service_role;

alter table public.company_bank_accounts enable row level security;

drop policy if exists company_bank_accounts_select on public.company_bank_accounts;
create policy company_bank_accounts_select on public.company_bank_accounts for select
    using (has_module_access(user_id, array['price-offers'], 'view'));
drop policy if exists company_bank_accounts_insert on public.company_bank_accounts;
create policy company_bank_accounts_insert on public.company_bank_accounts for insert
    with check (has_module_access(user_id, array['price-offers'], 'edit'));
drop policy if exists company_bank_accounts_update on public.company_bank_accounts;
create policy company_bank_accounts_update on public.company_bank_accounts for update
    using (has_module_access(user_id, array['price-offers'], 'edit'))
    with check (has_module_access(user_id, array['price-offers'], 'edit'));
drop policy if exists company_bank_accounts_delete on public.company_bank_accounts;
create policy company_bank_accounts_delete on public.company_bank_accounts for delete
    using (has_module_access(user_id, array['price-offers'], 'edit'));

-- ── 3) Proformada "Müşterinin Ürünleri" → Müşteri Sabit Fiyatlar okuma ──
-- customer_prices şimdiye kadar client-prices (ve analiz modülleri) ile okunuyordu;
-- mevcut politikayı bozmadan 'price-offers' modülüne de okuma izni eklenir.
drop policy if exists customer_prices_select_price_offers on public.customer_prices;
create policy customer_prices_select_price_offers on public.customer_prices for select
    using (has_module_access(user_id, array['price-offers'], 'view'));

-- ── 4) Hesapları ekle ("Banka Bilgileri" sayfasından, 08.12.2026) ──
do $$
declare
    v_owner uuid;
begin
    if exists (select 1 from public.company_bank_accounts) then
        raise notice 'company_bank_accounts dolu — hesap ekleme atlandı.';
        return;
    end if;

    select id into v_owner from app_users where role = 'owner' limit 1;
    if v_owner is null then
        raise exception 'owner kullanıcı bulunamadı (app_users.role = owner).';
    end if;

    insert into public.company_bank_accounts
        (user_id, sort_order, code, company_name, bank_name, branch, currency, account_no, iban, swift)
    values
    (v_owner,  1, 'ALBARAKA-IDEVIT-TRY',      'IDEVIT SERAMIK SAN. VE TIC. A.S.',               'ALBARAKA TURK KATILIM BANKASI A.S.', 'MERKEZ',     'TRY', '1-1466205-5',   'TR12 0020 3000 0146 6205 0000 05', 'BTFHTRIS'),
    (v_owner,  2, 'ALBARAKA-IDEVIT-USD',      'IDEVIT SERAMIK SAN. VE TIC. A.S.',               'ALBARAKA TURK KATILIM BANKASI A.S.', 'MERKEZ',     'USD', '1-1466205-6',   'TR82 0020 3000 0146 6205 0000 06', 'BTFHTRIS'),
    (v_owner,  3, 'ALBARAKA-IDEVIT-EUR',      'IDEVIT SERAMIK SAN. VE TIC. A.S.',               'ALBARAKA TURK KATILIM BANKASI A.S.', 'MERKEZ',     'EUR', '1-1466205-7',   'TR55 0020 3000 0146 6205 0000 07', 'BTFHTRIS'),
    (v_owner,  4, 'ALBARAKA-Ideal-TRY',       'IDEAL SERAMIK SIH. TES. MLZ. SAN. VE TIC. A.S.', 'ALBARAKA TURK KATILIM BANKASI A.S.', 'MERKEZ',     'TRY', '1-1466143-2',   'TR89 0020 3000 0146 6143 0000 02', 'BTFHTRIS'),
    (v_owner,  5, 'ALBARAKA-Ideal-USD',       'IDEAL SERAMIK SIH. TES. MLZ. SAN. VE TIC. A.S.', 'ALBARAKA TURK KATILIM BANKASI A.S.', 'MERKEZ',     'USD', '1-1466143-3',   'TR62 0020 3000 0146 6143 0000 03', 'BTFHTRIS'),
    (v_owner,  6, 'ALBARAKA-Ideal-EUR',       'IDEAL SERAMIK SIH. TES. MLZ. SAN. VE TIC. A.S.', 'ALBARAKA TURK KATILIM BANKASI A.S.', 'MERKEZ',     'EUR', '1-1466143-9',   'TR94 0020 3000 0146 6143 0000 09', 'BTFHTRIS'),
    (v_owner,  7, 'KUVEYTTURK-IDEVIT-TRY',    'IDEVIT SERAMIK SAN. VE TIC. A.S.',               'KUVEYT TURK KATILIM BANKASI A.S.',   'SEKERPINAR', 'TRY', '6853077 - 3',   'TR88 0020 5000 0068 5307 7000 03', 'KTEFTRIS'),
    (v_owner,  8, 'KUVEYTTURK-IDEVIT-USD',    'IDEVIT SERAMIK SAN. VE TIC. A.S.',               'KUVEYT TURK KATILIM BANKASI A.S.',   'SEKERPINAR', 'USD', '6853077 - 107', 'TR93 0020 5000 0068 5307 7001 07', 'KTEFTRIS'),
    (v_owner,  9, 'KUVEYTTURK-IDEVIT-EUR',    'IDEVIT SERAMIK SAN. VE TIC. A.S.',               'KUVEYT TURK KATILIM BANKASI A.S.',   'SEKERPINAR', 'EUR', '6853077 - 108', 'TR66 0020 5000 0068 5307 7001 08', 'KTEFTRIS'),
    (v_owner, 10, 'KUVEYTTURK-Ideal-TRY',     'IDEAL SERAMIK SIH. TES. MLZ. SAN. VE TIC. A.S.', 'KUVEYT TURK KATILIM BANKASI A.S.',   'SEKERPINAR', 'TRY', '8000101 - 5',   'TR39 0020 5000 0080 0010 1000 05', 'KTEFTRIS'),
    (v_owner, 11, 'KUVEYTTURK-Ideal-USD',     'IDEAL SERAMIK SIH. TES. MLZ. SAN. VE TIC. A.S.', 'KUVEYT TURK KATILIM BANKASI A.S.',   'SEKERPINAR', 'USD', '8000101 - 113', 'TR33 0020 5000 0080 0010 1001 13', 'KTEFTRIS'),
    (v_owner, 12, 'KUVEYTTURK-Ideal-EUR',     'IDEAL SERAMIK SIH. TES. MLZ. SAN. VE TIC. A.S.', 'KUVEYT TURK KATILIM BANKASI A.S.',   'SEKERPINAR', 'EUR', '8000101 - 114', 'TR06 0020 5000 0080 0010 1001 14', 'KTEFTRIS'),
    (v_owner, 13, 'VAKIF KATILIM-IDEVIT-TRY', 'IDEVIT SERAMIK SAN. VE TIC. A.S.',               'VAKIF KATILIM BANKASI A.S.',         'GEBZE',      'TRY', '27612-1',       'TR65 0021 0000 0000 2761 2000 01', 'VAKFTRIS'),
    (v_owner, 14, 'VAKIF KATILIM-IDEVIT-USD', 'IDEVIT SERAMIK SAN. VE TIC. A.S.',               'VAKIF KATILIM BANKASI A.S.',         'GEBZE',      'USD', '27612-101',     'TR81 0021 0000 0000 2761 2001 01', 'VAKFTRIS'),
    (v_owner, 15, 'VAKIF KATILIM-IDEVIT-EUR', 'IDEVIT SERAMIK SAN. VE TIC. A.S.',               'VAKIF KATILIM BANKASI A.S.',         'GEBZE',      'EUR', '27612-102',     'TR54 0021 0000 0000 2761 2001 02', 'VAKFTRIS'),
    (v_owner, 16, 'VAKIF KATILIM-Ideal-TRY',  'IDEAL SERAMIK SIH. TES. MLZ. SAN. VE TIC. A.S.', 'VAKIF KATILIM BANKASI A.S.',         'GEBZE',      'TRY', '27610-1',       'TR75 0021 0000 0000 2761 0000 01', 'VAKFTRIS'),
    (v_owner, 17, 'VAKIF KATILIM-Ideal-USD',  'IDEAL SERAMIK SIH. TES. MLZ. SAN. VE TIC. A.S.', 'VAKIF KATILIM BANKASI A.S.',         'GEBZE',      'USD', '27610-101',     'TR91 0021 0000 0000 2761 0001 01', 'VAKFTRIS'),
    (v_owner, 18, 'VAKIF KATILIM-Ideal-EUR',  'IDEAL SERAMIK SIH. TES. MLZ. SAN. VE TIC. A.S.', 'VAKIF KATILIM BANKASI A.S.',         'GEBZE',      'EUR', '27610-102',     'TR64 0021 0000 0000 2761 0001 02', 'VAKFTRIS');

    raise notice '18 banka hesabı eklendi.';
end $$;

-- ── 5) Doğrulama ─────────────────────────────────────────────────
select code, currency, iban from public.company_bank_accounts order by sort_order;
