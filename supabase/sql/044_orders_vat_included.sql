-- 044_orders_vat_included.sql
-- Supabase SQL Editor'de BİR KERE çalıştırın. İdempotent yazıldı.
--
-- GEREKÇE (30.11.2026, patron onayıyla)
-- "KDV" türündeki siparişlerde kalem fiyatları KDV HARİÇ, sipariş tutarı
-- (total_amount) ise KDV DAHİL giriliyor: tutar = kalem toplamı × 1,20.
-- Bu fark bugün hiçbir yere yazılmıyor; sipariş ekranı "kalem toplamı sipariş
-- tutarından farklı" diye uyarıyor, kayıt doğru olduğu halde hata sanılıyor.
--
-- Yeni alan: orders.vat_included — "Sipariş tutarı KDV dahil (%20)" tiki.
-- Yalnızca Sipariş Türü = KDV olan siparişlerde gösterilir. Alan farkı AÇIKLAR,
-- hesaplamaz: total_amount ve kalan bakiye hesabı değişmez.
--
-- Mevcut veri (30.11.2026 taraması): 28 KDV siparişinin 28'i de
-- (kalem toplamı − fatura altı indirim) × 1,20 = sipariş tutarı. İhracat ve
-- İhraç Kayıt siparişlerinin hiçbirinde KDV yok. Aşağıdaki 2. adım yalnızca bu
-- kurala uyan KDV siparişlerini işaretler; uymayan kalırsa 3. adım gösterir.
--
-- NOT: Kolon YOKKEN de uygulama çalışır (orders.js kolonu yoklar, bulamazsa
-- tiki gizler ve payload'a eklemez).
--
--   1) Kolon
--   2) Mevcut KDV siparişlerini işaretle
--   3) Doğrulama

-- ============================================================
-- 1) KOLON
-- ============================================================
alter table orders
    add column if not exists vat_included boolean not null default false;

comment on column orders.vat_included is
    'Sipariş tutarı KDV dahil (%20); kalem fiyatları KDV hariç. Yalnız order_type = KDV için anlamlı.';

-- ============================================================
-- 2) MEVCUT KDV SİPARİŞLERİNİ İŞARETLE
-- Tolerans: KDV satır bazında yuvarlandığı için birkaç kuruşluk fark normal
-- (canlı veride en büyük fark 0,18 ₺). 1 birimden büyük fark işaretlenmez.
-- ============================================================
with item_totals as (
    select order_id, sum(coalesce(quantity, 0) * coalesce(unit_price, 0)) as items_total
      from order_items
     group by order_id
)
update orders o
   set vat_included = true
  from item_totals t
 where t.order_id = o.id
   and o.order_type = 'KDV'
   and o.vat_included = false
   and t.items_total > 0
   and abs((t.items_total - coalesce(o.invoice_deduction, 0)) * 1.20 - o.total_amount) <= 1;

-- ============================================================
-- 3) DOĞRULAMA
--   a) İşaretlenen sipariş sayısı — 30.11.2026 itibarıyla 28 beklenir.
--   b) İşaretlenMEYEN KDV siparişleri — boş dönmeli; dönerse elle kontrol edin.
-- ============================================================
select count(*) as kdv_dahil_isaretlenen
  from orders
 where vat_included;

select c.company_name, o.order_number, o.order_date, o.currency, o.total_amount
  from orders o
  join customers c on c.id = o.customer_id
 where o.order_type = 'KDV'
   and not o.vat_included
 order by c.company_name, o.order_date;
