-- 045_quotation_vat_cn_cargo_bedelsiz_tag.sql
-- Supabase SQL Editor'de BİR KERE çalıştırın. İdempotent yazıldı.
--
-- GEREKÇE (04.12.2026, patron bildirimi)
--   A) Teklifler'de "KDV Dahil (%20)" tiki yok — Siparişler'deki (SQL 044) ile
--      aynı alan teklife de eklendi; siparişe dönüştürmede siparişe taşınır.
--   B) Credit Note: bedelsiz ürün hiçbir siparişe bağlanmadan kargoyla
--      gönderilebiliyor (Tumpex CN 72). Yeni süreç durumu "Kargo ile Gönderildi".
--   C) Siparişlere "Bedelsiz" durum etiketi eklendi. Ödeme şekli "Bedelsiz" olan
--      mevcut siparişler etiketlenir (04.12.2026 taraması: 6 sipariş).
--
-- NOT: Kolon / kısıt YOKKEN de uygulama çalışır — quotations.js kolonu yoklar,
-- bulamazsa tiki gizler. Ancak "Kargo ile Gönderildi" durumu, 2. adım
-- çalıştırılmadan kaydedilemez (eski CHECK kısıtı reddeder).
--
--   1) quotations.vat_included + mevcut KDV tekliflerini işaretle
--   2) credit_notes süreç durumu kısıtına "Kargo ile Gönderildi" + Tumpex CN 72
--   3) "Bedelsiz" etiketi
--   4) Doğrulama

-- ============================================================
-- 1) TEKLİF: KDV DAHİL
-- ============================================================
alter table quotations
    add column if not exists vat_included boolean not null default false;

comment on column quotations.vat_included is
    'Teklif tutarı KDV dahil (%20); kalem fiyatları KDV hariç. Yalnız order_type = KDV için anlamlı.';

-- (kalem toplamı − fatura altı indirim) × 1,20 = teklif tutarı olan KDV teklifleri.
-- 04.12.2026 itibarıyla 1 teklif: Insteel 2026-38 (58.752 × 1,20 = 70.502,40 ₺).
with item_totals as (
    select quotation_id, sum(coalesce(quantity, 0) * coalesce(unit_price, 0)) as items_total
      from quotation_items
     group by quotation_id
)
update quotations q
   set vat_included = true
  from item_totals t
 where t.quotation_id = q.id
   and q.order_type = 'KDV'
   and q.vat_included = false
   and t.items_total > 0
   and abs((t.items_total - coalesce(q.invoice_deduction, 0)) * 1.20 - q.total_amount) <= 1;

-- ============================================================
-- 2) CREDIT NOTE: "Kargo ile Gönderildi"
-- ============================================================
alter table credit_notes drop constraint if exists credit_notes_process_status_chk;
alter table credit_notes
    add constraint credit_notes_process_status_chk
    check (process_status in ('İncelemede', 'Belge Gönderildi', 'Siparişe İşlendi', 'Kargo ile Gönderildi', 'İptal'));

-- Tumpex CN 72: bedelsiz ürün 01.12.2026'da siparişe bağlanmadan kargoyla
-- gönderildi (notunda yazıyor). "Belge Gönderildi"de kaldığı için bekleyen
-- CN'ler arasında görünüyordu.
update credit_notes cn
   set process_status = 'Kargo ile Gönderildi',
       target_order_id = null,
       target_order_text = null
  from customers c
 where c.id = cn.customer_id
   and c.company_name = 'Tumpex'
   and cn.cn_no = 72
   and cn.process_status = 'Belge Gönderildi';

-- ============================================================
-- 3) SİPARİŞ: "Bedelsiz" ETİKETİ
-- Ödeme şekli Bedelsiz olan siparişlere etiket eklenir; diğer etiketlere
-- dokunulmaz. (Woodstock 2026-01, Gk İhracat 2026-02, Aldex 2025-01,
-- Insteel 2026-22 / 2026-33 / 2026-37)
-- ============================================================
update orders
   set status_tags = coalesce(status_tags, array[]::text[]) || array['Bedelsiz']
 where payment_method ilike '%bedelsiz%'
   and not ('Bedelsiz' = any(coalesce(status_tags, array[]::text[])));

-- Tahsilat etiket senkronu (SQL 037): "Bedelsiz" etiketli sipariş, ödeme şekli
-- Bedelsiz olan gibi tahsilat etiketlerinden muaf (uygulamadaki isFreeShipment ile aynı).
-- Gövde 037'deki ile birebir; yalnızca 1. koşula etiket kontrolü eklendi.
create or replace function payment_sync_tags(p_tags text[], p_status text, p_remaining numeric, p_total numeric, p_method text)
returns text[]
language plpgsql
immutable
as $$
declare
    v text[] := coalesce(nullif(p_tags, '{}'::text[]), case when p_status is not null then array[p_status] else '{}'::text[] end);
begin
    if 'İptal' = any(v) or 'Bedelsiz' = any(v) or coalesce(p_method, '') ilike '%bedelsiz%' then
        return v;
    end if;
    if coalesce(p_total, 0) > 0 and coalesce(p_remaining, 0) <= 0.05 then
        v := array_remove(array_remove(v, 'Bakiye Bekliyor'), 'Gecikme');
        if not ('Ödeme Tamamlandı' = any(v)) then v := v || 'Ödeme Tamamlandı'::text; end if;
    elsif coalesce(p_remaining, 0) > 0.05 and 'Ödeme Tamamlandı' = any(v) then
        v := array_remove(v, 'Ödeme Tamamlandı');
        if not ('Bakiye Bekliyor' = any(v)) then v := v || 'Bakiye Bekliyor'::text; end if;
    end if;
    if coalesce(array_length(v, 1), 0) = 0 then v := array['Devam Ediyor']; end if;
    return v;
end;
$$;

-- ============================================================
-- 4) DOĞRULAMA
--   a) KDV dahil teklif sayısı — 1 beklenir
--   b) Tumpex CN 72 — "Kargo ile Gönderildi" beklenir
--   c) Bedelsiz etiketli siparişler — 6 beklenir
-- ============================================================
select count(*) as kdv_dahil_teklif from quotations where vat_included;

select c.company_name, cn.cn_no, cn.process_status, cn.target_order_id
  from credit_notes cn join customers c on c.id = cn.customer_id
 where cn.cn_no = 72;

select c.company_name, o.order_number, o.payment_method, o.status_tags
  from orders o join customers c on c.id = o.customer_id
 where 'Bedelsiz' = any(o.status_tags)
 order by c.company_name, o.order_number;
