-- 043_invalid_emails_alvano_pasif.sql
-- Supabase SQL Editor'de BİR KERE çalıştırın. İdempotent yazıldı (tekrar
-- çalıştırılırsa not ikinci kez eklenmez, durum zaten Pasif ise dokunulmaz).
--
-- 30.11.2026 yazılım testi sonrası veri temizliği (patron onayıyla):
--   a) Geçersiz e-posta kayıtlı iki firmaya "Geçmiş Notlar" kısmına not düşülür.
--      E-posta alanının kendisi DEĞİŞTİRİLMEZ (doğrusu bilinmiyor).
--        • Sanitaire Chawki          — hicham05@chawki@gmail.com (iki @ işareti)
--        • Total Bathroom Solutions  — jonathan.hugill@cmiae (alan adı eksik, ".ae" olmalı)
--   b) Alvano: firma kapandı, borç takibi sürüyor → durum Pasif.
--      Siparişi (2023-01, kalan borç takibi için) ve borç kayıtları aynen kalır.
--
-- history_notes jsonb kolonunda uygulama diziyi JSON METNİ olarak saklıyor
-- (customers.js: JSON.stringify). Aşağıdaki kod hem metin hem dizi biçimini
-- okur ve sonucu uygulamanın yazdığı biçimde (metin) geri yazar.
--
--   1) Önizleme (salt okunur)
--   2) Düzeltme
--   3) Doğrulama

-- ============================================================
-- 1) ÖNİZLEME
-- ============================================================
select company_name, email, status, history_notes
  from customers
 where company_name in ('Sanitaire Chawki', 'Total Bathroom Solutions', 'Alvano')
 order by company_name;

-- ============================================================
-- 2) DÜZELTME
-- ============================================================
with notes(company_name, note) as (
    values
        ('Sanitaire Chawki',
         '[Sistem] Kayıtlı e-posta geçersiz: "hicham05@chawki@gmail.com" (iki @ işareti var). Doğru adres teyit edilmeli.'),
        ('Total Bathroom Solutions',
         '[Sistem] Kayıtlı e-posta geçersiz: "jonathan.hugill@cmiae" (alan adı eksik — muhtemelen @cmi.ae). Doğru adres teyit edilmeli.')
),
current_notes as (
    select c.id, n.note,
           case jsonb_typeof(c.history_notes)
               when 'array'  then c.history_notes
               when 'string' then (c.history_notes #>> '{}')::jsonb
               else '[]'::jsonb
           end as arr
      from customers c
      join notes n on n.company_name = c.company_name
)
update customers c
   set history_notes = to_jsonb(
           (cn.arr || jsonb_build_array(jsonb_build_object('date', '2026-11-30', 'note', cn.note)))::text
       )
  from current_notes cn
 where c.id = cn.id
   and not exists (                      -- idempotent: aynı not zaten varsa ekleme
       select 1 from jsonb_array_elements(cn.arr) e
        where e->>'note' = cn.note
   );

update customers
   set status = 'Pasif'
 where company_name = 'Alvano'
   and status is distinct from 'Pasif';

-- ============================================================
-- 3) DOĞRULAMA — Chawki ve Total Bathroom'da son not 2026-11-30 tarihli,
--    Alvano 'Pasif' görünmeli.
-- ============================================================
select company_name, status,
       (case jsonb_typeof(history_notes)
            when 'string' then (history_notes #>> '{}')::jsonb
            else history_notes end) -> -1 as son_not
  from customers
 where company_name in ('Sanitaire Chawki', 'Total Bathroom Solutions', 'Alvano')
 order by company_name;
