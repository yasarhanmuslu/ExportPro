// price-offers.js — Fiyat Teklifi & Proforma
//
// İki belge türü aynı tabloda (price_offers.doc_type):
//  • offer    — ziyaret / fuar sonrası SADE fiyat teklifi: her satır tek adet için net
//               fiyat; toplam, miktar ve palet hesabı yok.
//  • proforma — sipariş hazırlama (08.12.2026, şablon "PAFFONI 2026-05 v.3"): miktar,
//               palet, tutar, masraflar, ağırlıklar, banka hesabı. Kalemler müşterinin
//               Müşteri Sabit Fiyatlar kartından seçilebilir ("Müşterinin Ürünleri").
//               Bedelsiz / CN Fiyatı işaretleri ortak priceFlags.js ile.
// Kalemler ürün kartından doldurulur ama belge içinde serbestçe düzenlenir — ürün
// kartına ve Müşteri Sabit Fiyatlar'a GERİ YAZILMAZ (patron: fiyat farkı yalnızca bilgi notu).
//
// Veri: price_offers (kalemler/alt bilgiler jsonb) + price_offer_defaults (dile göre
// varsayılan alt metinler) — SQL 042; doc_type / proforma / company_bank_accounts — SQL 046.

import { supabase } from './utils/supabaseClient.js';
import { renderNavbar } from './components/navbar.js';
import { requireAuth } from './auth/auth.js';
import { showAlertDialog, showConfirmDialog, showPromptDialog } from './utils/dialogs.js';
import { getAccessContext, guardModuleAccess, canEdit, applyEditLock, isOwner } from './utils/permissions.js';
import { logChange } from './utils/auditLog.js';
import { attachProductAutocomplete, closeProductPicker } from './utils/productPicker.js';
import {
    LABELS, DEFAULT_TERMS, OFFER_PRICE_LISTS, CURRENCY_SYMBOL, DESC_COLORS, DESC_SIZES, DEFAULT_DESC_SIZE,
    TRANSPORT_MODES, headerNotePresets, itemPallets, itemAmount, proformaTotals, formatNumber, formatPalletTotal,
    descRuns, runsToText,
    itemFromProduct, formatDate, offerFileBase,
} from './utils/offerLabels.js';
import { buildOfferPdf, buildOfferExcel, loadImageData } from './utils/offerExport.js';
import { buildProformaPdf, buildProformaExcel } from './utils/proformaExport.js';
import { createPriceFlags } from './utils/priceFlags.js';
import { fetchAllRows } from './utils/fetchAll.js';

const MODULE_ID = 'price-offers';
const BUCKET_URUN_RESIM = 'urun-resimleri';
const DEFAULT_FOOTER_CODE = 'İH-FR-010 Rev.05 (22.02.2022)';
const TERM_KEYS = ['origin', 'delivery', 'hs_code', 'goods', 'payment', 'notes', 'legal', 'seller_name', 'seller_title'];
const PF_COST_KEYS = ['freight', 'insurance', 'other_costs', 'other_discounts'];
const PF_LOGI_KEYS = ['pallet_dims', 'pallet_note', 'net_override', 'gross_override'];
// 09.12.2026 patron: ağırlık tolerans notu eklendi (brüt kısmen net + %10 tahmini).
const PALLET_NOTE = {
    en: 'Pallets Are Stackable\nWeights are approximate (tolerance: ±10%)',
    tr: 'Paletler İstiflenebilir\nAğırlıklar yaklaşıktır (tolerans: ±%10)',
};
const BUYER_KEYS = ['company', 'address', 'attention', 'phone', 'mobile', 'email', 'web'];

let ctx = null;
let products = [];                 // urunler
let productByCode = new Map();     // STOK_KODU -> ürün
let priceListByCode = new Map();   // STOK_KODU -> price_list satırı
let customers = [];
let offers = [];
let defaultsByLang = { en: { ...DEFAULT_TERMS.en }, tr: { ...DEFAULT_TERMS.tr } };
let bankAccounts = [];             // company_bank_accounts (SQL 046)
let hasDocType = true;             // price_offers.doc_type var mı (SQL 046 çalıştırıldı mı)
let orderNumbers = [];             // { no, customer_id } — proforma no önerisi (müşteri bazlı sıra)
let listDoc = 'offer';             // listede açık sekme
let fixedPrices = { customerId: null, rows: [] };   // seçili müşterinin Müşteri Sabit Fiyatlar satırları
const signedUrlCache = new Map();  // resim_path -> imzalı URL
const imageDataCache = new Map();  // resim_path -> { dataUrl, w, h } (PDF/Excel için)

let current = null;                // düzenlenen teklif (taslak)
let snapshot = '';                 // son kaydedilen/açılan hâl — kaydedilmemiş değişiklik tespiti

// Bedelsiz / CN Fiyatı işaretleri — Siparişler ve Teklifler ile ortak arayüz.
// Kalemler jsonb'de olduğu için kolon yoklaması yok (table: null).
const priceFlags = createPriceFlags({
    table: null, supabase, getBuffer: () => current?.items || [],
    priceField: 'net_price', codeField: 'code',
    onToggle: () => { refreshRowNotes(); updateDirty(); },
});
const isProforma = (o = current) => o?.doc_type === 'proforma';

// ════════════════════════════════════════════════════════════════
//  AÇILIŞ
// ════════════════════════════════════════════════════════════════
document.addEventListener('DOMContentLoaded', async () => {
    const session = await requireAuth();
    if (!session) return;
    ctx = await getAccessContext();
    if (!(await guardModuleAccess(ctx, MODULE_ID))) return;
    await renderNavbar(MODULE_ID, ctx);

    wireEvents();
    document.getElementById('list-container').innerHTML = loadingState();

    try { const t = localStorage.getItem('po-list-doc'); if (t === 'proforma' || t === 'offer') listDoc = t; } catch { /* yok */ }
    const ok = await fetchOffers();
    await Promise.all([fetchProducts(), fetchPriceList(), fetchCustomers(), ok ? fetchDefaults() : null,
        fetchBankAccounts(), fetchOrderNumbers(), probeDocType()]);
    setListDoc(listDoc);
    applyEditLock(ctx, MODULE_ID);
});

window.addEventListener('beforeunload', e => {
    if (current && isDirty()) { e.preventDefault(); e.returnValue = ''; }
});

// ════════════════════════════════════════════════════════════════
//  VERİ
// ════════════════════════════════════════════════════════════════
async function fetchOffers() {
    const { data, error } = await supabase
        .from('price_offers')
        .select('*')
        .eq('user_id', ctx.ownerId)
        .order('offer_date', { ascending: false })
        .order('created_at', { ascending: false });
    if (error) {
        console.error('Teklifler yüklenemedi:', error);
        const missing = /does not exist|permission denied|schema cache/i.test(error.message || '');
        document.getElementById('list-container').innerHTML = emptyState(
            missing
                ? 'Teklif tabloları henüz oluşturulmamış. <strong>supabase/sql/042_price_offers.sql</strong> dosyasını Supabase SQL Editor\'de bir kez çalıştırın.'
                : 'Teklifler yüklenemedi: ' + escapeHtml(error.message),
            'fa-database');
        offers = [];
        return false;
    }
    offers = data || [];
    return true;
}

async function fetchProducts() {
    const { data, error } = await fetchAllRows(() => supabase
        .from('urunler')
        .select('id, stok_kodu, stok_adi_1, stok_adi_2, urun_turu, urun_grubu, seri_adi, fonksiyon_1, fonksiyon_2, fonksiyon_3, renk, palet_adedi, agirlik_net, agirlik_brut, resim_path')
        .eq('user_id', ctx.ownerId)
        .order('stok_kodu', { ascending: true }));
    if (error) { console.error('Ürünler yüklenemedi:', error.message); return; }
    products = data || [];
    productByCode = new Map(products.map(p => [normCode(p.stok_kodu), p]));
}

async function fetchPriceList() {
    const { data, error } = await supabase
        .from('price_list')
        .select('product_code, list_price_tl, list_price_eur, list_price_usd')
        .eq('user_id', ctx.ownerId);
    if (error) { console.error('Fiyat Robotu listesi yüklenemedi:', error.message); return; }
    priceListByCode = new Map();
    (data || []).forEach(r => {
        const k = normCode(r.product_code);
        if (k && !priceListByCode.has(k)) priceListByCode.set(k, r);
    });
}

async function fetchCustomers() {
    const { data, error } = await supabase
        .from('customers')
        .select('id, company_name, contact_name, phone, email, website, country, currency')
        .eq('user_id', ctx.ownerId)
        .order('company_name', { ascending: true });
    if (error) { console.error('Müşteriler yüklenemedi:', error.message); return; }
    customers = data || [];
    document.getElementById('customer-options').innerHTML =
        customers.map(c => `<option value="${escapeHtml(customerLabel(c))}"></option>`).join('');
}

// SQL 046 çalıştırılmadıysa doc_type kolonu yoktur: proforma sekmesi uyarı gösterir.
async function probeDocType() {
    const { error } = await supabase.from('price_offers').select('doc_type, proforma').limit(1);
    hasDocType = !error;
    if (!hasDocType) console.info('price_offers.doc_type yok — supabase/sql/046_proforma_bank_accounts.sql çalıştırılmamış.');
}

async function fetchBankAccounts() {
    const { data, error } = await supabase
        .from('company_bank_accounts')
        .select('code, company_name, bank_name, branch, currency, account_no, iban, swift, sort_order, is_active')
        .eq('user_id', ctx.ownerId)
        .order('sort_order', { ascending: true });
    if (error) { console.info('Banka hesapları yüklenemedi (SQL 046?):', error.message); bankAccounts = []; return; }
    bankAccounts = (data || []).filter(b => b.is_active !== false);
}

// Proforma numarası sipariş numarasıyla aynı seriden gider (PAFFONI 2026-05 = sipariş 2026-05).
async function fetchOrderNumbers() {
    const y = new Date().getFullYear();
    const { data, error } = await supabase
        .from('orders').select('order_number, customer_id').eq('user_id', ctx.ownerId).like('order_number', `${y}-%`);
    if (error) { orderNumbers = []; return; }
    orderNumbers = (data || []).map(r => ({ no: r.order_number, customer_id: r.customer_id }));
}

async function fetchDefaults() {
    const { data, error } = await supabase
        .from('price_offer_defaults')
        .select('language, terms')
        .eq('user_id', ctx.ownerId);
    if (error) { console.error('Varsayılan metinler yüklenemedi:', error.message); return; }
    (data || []).forEach(r => {
        if (defaultsByLang[r.language]) defaultsByLang[r.language] = { ...DEFAULT_TERMS[r.language], ...(r.terms || {}) };
    });
}

// ════════════════════════════════════════════════════════════════
//  LİSTE
// ════════════════════════════════════════════════════════════════
function renderList() {
    const box = document.getElementById('list-container');
    if (!offers.length && box.querySelector('.fa-database')) return; // tablo yok uyarısı ekranda kalsın

    const q = document.getElementById('list-search').value.toLocaleLowerCase('tr-TR').trim();
    const words = q ? q.split(/\s+/) : [];
    const docOffers = offers.filter(o => (o.doc_type || 'offer') === listDoc);
    const rows = docOffers.filter(o => {
        if (!words.length) return true;
        const hay = [o.offer_no, o.short_name, o.buyer?.company, o.buyer?.attention,
            ...(o.items || []).map(i => i.code)].join(' ').toLocaleLowerCase('tr-TR');
        return words.every(w => hay.includes(w));
    });

    const word = listDoc === 'proforma' ? 'proforma' : 'teklif';
    ['offer', 'proforma'].forEach(d => {
        const n = offers.filter(o => (o.doc_type || 'offer') === d).length;
        document.getElementById('cnt-' + d).textContent = n ? `(${n})` : '';
    });
    document.getElementById('list-count').textContent = docOffers.length
        ? (rows.length === docOffers.length ? `${docOffers.length} ${word}` : `${rows.length} / ${docOffers.length} ${word}`) : '';

    if (listDoc === 'proforma' && !hasDocType) {
        box.innerHTML = emptyState('Proforma alanları henüz oluşturulmamış. <strong>supabase/sql/046_proforma_bank_accounts.sql</strong> dosyasını Supabase SQL Editor\'de bir kez çalıştırın.', 'fa-database');
        return;
    }
    if (!docOffers.length) {
        box.innerHTML = listDoc === 'proforma'
            ? emptyState('Henüz proforma yok. <strong>Yeni Proforma</strong> ile başlayın ya da Teklifler sekmesinde bir teklifi <strong>Proformaya Dönüştür</strong>ün.', 'fa-file-invoice')
            : emptyState('Henüz teklif yok. <strong>Yeni Teklif</strong> ile başlayın.', 'fa-file-invoice-dollar');
        return;
    }
    if (!rows.length) {
        box.innerHTML = emptyState(`Aramaya uyan ${word} yok.`, 'fa-magnifying-glass');
        return;
    }
    const pf = listDoc === 'proforma';

    box.innerHTML = `
        <div class="po-table-wrap">
            <table class="po-table">
                <thead><tr>
                    <th>${pf ? 'Proforma No' : 'Teklif No'}</th><th>Tarih</th><th>Alıcı</th><th>Dil</th><th>Para</th>
                    <th style="text-align:right;">Kalem</th>${pf ? '<th style="text-align:right;">Toplam</th>' : ''}<th></th>
                </tr></thead>
                <tbody>
                    ${rows.map(o => `
                        <tr data-id="${o.id}">
                            <td style="white-space:nowrap;font-weight:700;">${escapeHtml(o.offer_no)}
                                ${o.revision > 1 ? `<span class="po-pill po-pill-rev">v.${o.revision}</span>` : ''}</td>
                            <td style="white-space:nowrap;">${formatDate(o.revision > 1 && o.revision_date ? o.revision_date : o.offer_date)}</td>
                            <td>
                                <div style="font-weight:600;">${escapeHtml(o.buyer?.company || '—')}</div>
                                ${o.buyer?.attention ? `<div class="muted" style="margin:0;">${escapeHtml(o.buyer.attention)}</div>` : ''}
                                ${o.internal_note ? `<div class="muted" style="margin:0;"><i class="fa-regular fa-note-sticky"></i> ${escapeHtml(o.internal_note)}</div>` : ''}
                            </td>
                            <td><span class="po-pill">${o.language === 'tr' ? 'TR' : 'EN'}</span></td>
                            <td>${escapeHtml(o.currency)}</td>
                            <td style="text-align:right;">${(o.items || []).length}</td>
                            ${pf ? `<td style="text-align:right;white-space:nowrap;font-weight:700;">${formatNumber(proformaTotals(o).grand, 2)} ${escapeHtml(CURRENCY_SYMBOL[o.currency] || o.currency)}</td>` : ''}
                            <td>
                                <div class="po-actions">
                                    <button class="po-icon-btn" data-act="edit" title="Aç / düzenle"><i class="fa-solid fa-pen"></i></button>
                                    <button class="po-icon-btn" data-act="pdf" title="PDF indir"><i class="fa-solid fa-file-pdf"></i></button>
                                    <button class="po-icon-btn" data-act="excel" title="Excel indir"><i class="fa-solid fa-file-excel"></i></button>
                                    ${pf ? '' : '<button class="po-icon-btn" data-act="to-proforma" title="Proformaya dönüştür (alıcı ve kalemler aktarılır, adetleri siz girersiniz)"><i class="fa-solid fa-file-invoice"></i></button>'}
                                    <button class="po-icon-btn" data-act="copy" title="${pf ? 'Kopyala (yeni proforma)' : 'Başka müşteri için kopyala'}"><i class="fa-solid fa-copy"></i></button>
                                    <button class="po-icon-btn" data-act="revise" title="Revize et (v.${(o.revision || 1) + 1})"><i class="fa-solid fa-code-branch"></i></button>
                                    <button class="po-icon-btn danger" data-act="delete" title="Sil"><i class="fa-solid fa-trash"></i></button>
                                </div>
                            </td>
                        </tr>`).join('')}
                </tbody>
            </table>
        </div>`;
}

async function onListAction(act, id, btn) {
    const offer = offers.find(o => o.id === id);
    if (!offer) return;
    if (act === 'edit')   return openEditor(clone(offer));
    if (act === 'copy')   return openEditor(copyDraft(offer));
    if (act === 'to-proforma') {
        if (!hasDocType) return showAlertDialog('Önce supabase/sql/046_proforma_bank_accounts.sql dosyasını çalıştırın.', { variant: 'warn' });
        return openEditor(proformaFromOffer(offer));
    }
    if (act === 'revise') return openEditor(reviseDraft(offer));
    if (act === 'pdf' || act === 'excel') return runExport(act, offer, btn);
    if (act === 'delete') {
        if (!canEdit(ctx, MODULE_ID)) return showAlertDialog('Bu modülde düzenleme yetkiniz yok.', { variant: 'warn' });
        const ok = await showConfirmDialog(
            `${offer.offer_no}${offer.revision > 1 ? ' v.' + offer.revision : ''} — ${offer.buyer?.company || 'adsız'} ${isProforma(offer) ? 'proforması' : 'teklifi'} silinsin mi? Bu işlem geri alınamaz.`,
            { title: isProforma(offer) ? 'Proformayı Sil' : 'Teklifi Sil', variant: 'danger', confirmText: 'Sil' });
        if (!ok) return;
        const { error } = await supabase.from('price_offers').delete().eq('id', id);
        if (error) return showAlertDialog('Silinemedi: ' + error.message, { variant: 'danger' });
        logChange({ ctx, moduleId: MODULE_ID, action: 'delete', summary: `${isProforma(offer) ? 'Proforma' : 'Fiyat teklifi'} silindi: ${offer.offer_no} — ${offer.buyer?.company || ''}` });
        offers = offers.filter(o => o.id !== id);
        renderList();
    }
}

// ════════════════════════════════════════════════════════════════
//  TASLAKLAR
// ════════════════════════════════════════════════════════════════
function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// T-2026-001, T-2026-002 … (yıl içindeki en büyük numara + 1)
// Patronun düzeni: teklifler "Yıl-00" (ör. 2026-00); sıra numarası verilmez.
// Aynı numara birden çok teklifte bulunabilir — teklifler alıcı ve tarihle ayrışır.
function nextOfferNo() {
    return `${new Date().getFullYear()}-00`;
}

function defaultOptions() {
    return {
        title_kind: 'proforma', show_type: true, show_serie: true, show_qty: true,
        show_card: isOwner(ctx),      // kartvizit sahibin; ekip üyeleri isterse açar
        footer_code: DEFAULT_FOOTER_CODE,
        desc_size: DEFAULT_DESC_SIZE,
        desc_bold: true,          // şablondaki gibi tanımlar kalın
        header_note: '',          // PI NO yanındaki sarı not (ör. "UNICERA 2026 PRICE OFFER")
    };
}

// Proforma numarası: yılın siparişleri ve proformaları içindeki en büyük sıra + 1
// (PAFFONI 2026-05 → siparişi de 2026-05). Kullanıcı değiştirebilir.
// Sipariş numaraları müşteri bazlı sıralıdır (PAFFONI 2026-05 = Paffoni'nin yılın 5. siparişi):
// müşterinin bu yılki siparişleri + proformaları içinden en büyüğün bir fazlası. Müşteri yoksa YYYY-01.
function nextProformaNo(customerId = null) {
    const y = new Date().getFullYear();
    const re = new RegExp(`^${y}-(\\d+)$`);
    if (!customerId) return `${y}-01`;
    const nums = [
        ...orderNumbers.filter(r => r.customer_id === customerId).map(r => r.no),
        ...offers.filter(o => isProforma(o) && o.customer_id === customerId).map(o => o.offer_no),
    ].map(n => (String(n || '').trim().match(re) || [])[1]).filter(Boolean).map(Number);
    const next = (nums.length ? Math.max(...nums) : 0) + 1;
    return `${y}-${String(next).padStart(2, '0')}`;
}

function plusDays(iso, n) {
    const d = new Date(iso + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return formatDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
}

function defaultProforma() {
    return { costs: {}, logistics: { transport_mode: 'TRUCK', pallet_note: PALLET_NOTE.en, pallet_dims: '' }, bank: null };
}

// Proforma ayarları: başlık hep PROFORMA, kartvizit ve form kodu yok (PAFFONI şablonunda logo şeridi var).
function proformaOptions(base = {}) {
    return { ...defaultOptions(), ...base, title_kind: 'proforma', show_card: false, footer_code: '', show_qty: true };
}

function newDraft(docType = 'offer') {
    const lang = 'en', currency = 'EUR';
    const pf = docType === 'proforma';
    const date = todayIso();
    return {
        id: null, doc_type: docType, offer_no: pf ? nextProformaNo() : nextOfferNo(), revision: 1, offer_date: date, revision_date: null,
        validity: pf ? plusDays(date, 15) : '', price_list: OFFER_PRICE_LISTS[currency]?.label || '', language: lang, currency,
        customer_id: null, short_name: '', buyer: {}, items: [],
        terms: { ...defaultsByLang[lang] }, options: pf ? proformaOptions() : defaultOptions(),
        proforma: pf ? defaultProforma() : {}, discount_rate: null, internal_note: '',
    };
}

function copyDraft(src) {
    const d = clone(src);
    const pf = isProforma(src);
    Object.assign(d, {
        id: null, offer_no: pf ? nextProformaNo() : nextOfferNo(), revision: 1, offer_date: todayIso(), revision_date: null,
        customer_id: null, short_name: '', buyer: {}, internal_note: '',
    });
    if (pf) {
        d.validity = plusDays(d.offer_date, 15);
        d.proforma = { ...defaultProforma(), ...(d.proforma || {}), bank: null };
    }
    return d;
}

// Teklif → Proforma: alıcı, dil, para birimi, kalemler ve fiyatlar aktarılır; adetleri kullanıcı girer.
function proformaFromOffer(src) {
    const d = clone(src);
    const date = todayIso();
    Object.assign(d, {
        id: null, doc_type: 'proforma', offer_no: nextProformaNo(src.customer_id), revision: 1, offer_date: date, revision_date: null,
        validity: plusDays(date, 15), internal_note: src.internal_note ? `Teklif ${src.offer_no}: ${src.internal_note}` : '',
        options: proformaOptions({ ...src.options, header_note: '' }),
        proforma: { ...defaultProforma(), bank: lastBankFor(src.customer_id, src.currency) },
    });
    d.terms = { ...defaultsByLang[d.language || 'en'], ...(d.terms || {}) };
    d.items = (d.items || []).map(it => ({ ...it, qty: null }));
    return d;
}

// Bu müşteri için aynı para biriminde en son kullanılan banka hesabı (yoksa boş).
function lastBankFor(customerId, currency) {
    if (!customerId) return null;
    const prev = offers.filter(o => isProforma(o) && o.customer_id === customerId && o.currency === currency && o.proforma?.bank?.code)
        .sort((a, b) => String(b.offer_date).localeCompare(String(a.offer_date)))[0];
    if (!prev) return null;
    return bankAccounts.find(b => b.code === prev.proforma.bank.code) ? bankSnapshot(prev.proforma.bank.code) : prev.proforma.bank;
}

function bankSnapshot(code) {
    const b = bankAccounts.find(x => x.code === code);
    if (!b) return null;
    const { code: c, company_name, bank_name, branch, currency, account_no, iban, swift } = b;
    return { code: c, company_name, bank_name, branch, currency, account_no, iban, swift };
}

function reviseDraft(src) {
    const d = clone(src);
    // Numara herkeste "2026-00" olduğundan revizyon, aynı numaralı tüm tekliflerden değil
    // kaynak tekliften türetilir.
    Object.assign(d, { id: null, revision: (src.revision || 1) + 1, revision_date: todayIso() });
    return d;
}

// ════════════════════════════════════════════════════════════════
//  DÜZENLEYİCİ
// ════════════════════════════════════════════════════════════════
async function openEditor(offer) {
    if (current && isDirty()) {
        const ok = await showConfirmDialog('Kaydedilmemiş değişiklikler var. Yine de devam edilsin mi?', { variant: 'warn', confirmText: 'Devam Et' });
        if (!ok) return;
    }
    current = offer;
    current.doc_type = current.doc_type || 'offer';
    current.options = isProforma() ? proformaOptions(current.options || {}) : { ...defaultOptions(), ...(current.options || {}) };
    current.terms   = { ...defaultsByLang[current.language || 'en'], ...(current.terms || {}) };
    current.buyer   = current.buyer || {};
    current.items   = current.items || [];
    if (isProforma()) {
        const p = current.proforma || {};
        current.proforma = { ...defaultProforma(), ...p, costs: { ...(p.costs || {}) }, logistics: { ...defaultProforma().logistics, ...(p.logistics || {}) } };
    }

    const ev = document.getElementById('editor-view');
    ev.classList.toggle('is-proforma', isProforma());
    ev.classList.toggle('is-offer', !isProforma());
    if (isProforma()) await loadFixedPrices(current.customer_id);

    fillForm();
    renderItems();
    snapshot = serialize(current);
    updateDirty();

    document.getElementById('list-view').classList.add('hidden');
    document.getElementById('editor-view').classList.remove('hidden');
    window.scrollTo(0, 0);
    applyEditLock(ctx, MODULE_ID);
}

async function closeEditor() {
    if (current && isDirty()) {
        const ok = await showConfirmDialog('Kaydedilmemiş değişiklikler kaybolacak. Listeye dönülsün mü?', { variant: 'warn', confirmText: 'Listeye Dön' });
        if (!ok) return;
    }
    closeProductPicker();
    current = null;
    document.getElementById('editor-view').classList.add('hidden');
    document.getElementById('list-view').classList.remove('hidden');
    renderList();
}

function fillForm() {
    const o = current;
    const id = s => document.getElementById(s);
    const isNew = !o.id;
    const pf = isProforma(o);
    const word = pf ? 'Proforma' : 'Teklif';
    id('editor-title').textContent = isNew
        ? (o.revision > 1 ? `Revizyon: ${o.offer_no} v.${o.revision}` : `Yeni ${word}`)
        : `${o.offer_no}${o.revision > 1 ? ' v.' + o.revision : ''} — ${o.buyer.company || 'adsız'}`;
    id('lbl-info-card').textContent = `${word} Bilgileri`;
    id('lbl-no').textContent = `${word} No`;
    id('lbl-date').textContent = `${word} Tarihi`;
    fillHeaderNoteOptions();

    setLangToggle(o.language);
    setToggle('f-title-kind', o.options.title_kind || 'proforma');
    setToggle('f-currency', o.currency);
    id('f-offer-no').value = o.offer_no || '';
    id('f-offer-no').dataset.auto = !o.id && isProforma(o) ? (o.offer_no || '') : '';
    id('f-rev-badge').textContent = o.revision > 1 ? `v.${o.revision}` : '';
    id('f-date').value = o.offer_date || '';
    id('f-rev-date').value = o.revision_date || '';
    id('wrap-rev-date').style.display = o.revision > 1 ? '' : 'none';
    id('f-validity').value = o.validity || '';
    id('f-price-list').value = o.price_list || '';

    const cust = o.customer_id ? customers.find(c => c.id === o.customer_id) : null;
    id('f-customer').value = cust ? customerLabel(cust) : '';
    id('f-short-name').value = o.short_name || '';
    BUYER_KEYS.forEach(k => { id('b-' + k).value = o.buyer[k] || ''; });

    id('f-discount').value = o.discount_rate ?? '';
    id('o-type').checked  = o.options.show_type  !== false;
    id('o-serie').checked = o.options.show_serie !== false;
    id('o-qty').checked   = o.options.show_qty   !== false;
    id('o-card').checked  = o.options.show_card  !== false;
    id('o-footer').value  = o.options.footer_code || '';
    id('o-desc-size').value = String(o.options.desc_size || DEFAULT_DESC_SIZE);
    id('o-desc-bold').checked = o.options.desc_bold !== false;
    id('items-body').classList.toggle('desc-all-bold', o.options.desc_bold !== false);
    id('o-header-note').value = o.options.header_note || '';
    id('items-body').style.setProperty('--desc-size', ((o.options.desc_size || DEFAULT_DESC_SIZE) * 1.33) + 'px');

    TERM_KEYS.forEach(k => { id('t-' + k).value = o.terms[k] || ''; });
    id('f-internal-note').value = o.internal_note || '';
    if (pf) fillProformaForm();
    refreshTermLabels();
    refreshListHeader();
    refreshColumnShading();
    refreshFileName();
}

// Form alanlarını taslağa yazar (kalemler zaten canlı güncelleniyor).
function readForm(o = current) {
    const v = s => document.getElementById(s).value;
    o.options.title_kind = getToggle('f-title-kind') || 'proforma';
    o.offer_no      = v('f-offer-no').trim();
    o.offer_date    = v('f-date') || todayIso();
    o.revision_date = o.revision > 1 ? (v('f-rev-date') || todayIso()) : null;
    o.validity      = v('f-validity').trim();
    o.price_list    = v('f-price-list').trim();
    o.short_name    = v('f-short-name').trim();
    BUYER_KEYS.forEach(k => { o.buyer[k] = v('b-' + k).trim(); });
    o.discount_rate = parseNum(v('f-discount'));
    o.options.show_type  = document.getElementById('o-type').checked;
    o.options.show_serie = document.getElementById('o-serie').checked;
    o.options.show_qty   = document.getElementById('o-qty').checked;
    o.options.show_card  = document.getElementById('o-card').checked;
    o.options.footer_code = v('o-footer').trim();
    o.options.desc_size = parseFloat(v('o-desc-size')) || DEFAULT_DESC_SIZE;
    o.options.desc_bold = document.getElementById('o-desc-bold').checked;
    o.options.header_note = v('o-header-note').trim();
    TERM_KEYS.forEach(k => { o.terms[k] = v('t-' + k); });
    o.internal_note = v('f-internal-note').trim();
    if (isProforma(o)) {
        o.options.title_kind = 'proforma';
        const p = o.proforma = o.proforma || defaultProforma();
        p.costs = {};
        PF_COST_KEYS.forEach(k => { const n = parseNum(v('pf-' + k)); if (n != null) p.costs[k] = n; });
        p.logistics = { ...(p.logistics || {}) };
        PF_LOGI_KEYS.forEach(k => {
            const raw = v('pf-' + k).trim();
            p.logistics[k] = k.endsWith('_override') ? parseNum(raw) : raw;
        });
        p.logistics.transport_mode = v('pf-transport');
        const code = v('pf-bank');
        if (!code) p.bank = null;
        else if (!p.bank || p.bank.code !== code) p.bank = bankSnapshot(code) || p.bank;
    }
}

// ── Proforma formu ──────────────────────────────────────────────
function fillProformaForm() {
    const p = current.proforma;
    const id = s => document.getElementById(s);
    PF_COST_KEYS.forEach(k => { id('pf-' + k).value = p.costs?.[k] != null ? fmtNum(p.costs[k]) : ''; });
    PF_LOGI_KEYS.forEach(k => {
        const val = p.logistics?.[k];
        id('pf-' + k).value = k.endsWith('_override') ? (val != null ? fmtNum(val) : '') : (val || '');
    });
    const tr = id('pf-transport');
    const mode = p.logistics?.transport_mode || '';
    const modes = TRANSPORT_MODES.includes(mode) || !mode ? TRANSPORT_MODES : [...TRANSPORT_MODES, mode];
    tr.innerHTML = '<option value="">—</option>' + modes.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
    tr.value = mode;
    fillBankSelect();
    refreshTotals();
    refreshClientProductsLabel();
}

function fillBankSelect() {
    const sel = document.getElementById('pf-bank');
    const all = document.getElementById('pf-bank-all').checked;
    const cur = current.currency;
    const chosen = current.proforma?.bank?.code || '';
    let list = bankAccounts.filter(b => all || b.currency === cur || b.code === chosen);
    if (!bankAccounts.length) {
        sel.innerHTML = chosen
            ? `<option value="${escapeHtml(chosen)}">${escapeHtml(chosen)}</option>`
            : '<option value="">Banka hesabı listesi yok (SQL 046)</option>';
    } else {
        sel.innerHTML = '<option value="">— Hesap seçin —</option>' + list.map(b =>
            `<option value="${escapeHtml(b.code)}">${escapeHtml(b.code)}</option>`).join('');
    }
    sel.value = chosen;
    refreshBankPreview();
}

function refreshBankPreview() {
    const box = document.getElementById('pf-bank-preview');
    const code = document.getElementById('pf-bank').value;
    const b = (code && (bankSnapshot(code) || (current.proforma?.bank?.code === code ? current.proforma.bank : null))) || null;
    if (!b) { box.innerHTML = '<span class="pf-warn">Hesap seçilmedi — proformada banka bilgileri boş çıkar.</span>'; return; }
    const warn = b.currency && b.currency !== current.currency
        ? `<div class="pf-warn"><i class="fa-solid fa-triangle-exclamation"></i> Hesap ${escapeHtml(b.currency)}, proforma ${escapeHtml(current.currency)}.</div>` : '';
    box.innerHTML = `<b>${escapeHtml(b.company_name)}</b><br>${escapeHtml(b.bank_name)} · ${escapeHtml(b.branch || '')} · ${escapeHtml(b.currency)}<br>
        Hesap: ${escapeHtml(b.account_no || '')}<br>IBAN: <b>${escapeHtml(b.iban || '')}</b> · SWIFT: ${escapeHtml(b.swift || '')}${warn}`;
}

// Kalem tablosu altındaki toplamlar (adet / palet / tutar / genel toplam / ağırlık)
function refreshTotals() {
    if (!isProforma()) return;
    const probe = clone(current);
    readForm(probe);
    const t = proformaTotals(probe);
    const sym = CURRENCY_SYMBOL[current.currency] || current.currency;
    const warns = [];
    if (t.missingPallet) warns.push(`${t.missingPallet} kalemde palet başı adet yok`);
    if (t.missingKg) warns.push(`${t.missingKg} kalemde net ağırlık yok`);
    if (t.missingGrossKg) warns.push(`${t.missingGrossKg} kalemde ağırlık yok — aşağıdaki "Brüt Ağırlık" kutusuna yazın`);
    const est = t.estGrossKg ? `<span class="pf-est" title="Ürün kartında brüt ağırlık olmayan ${t.estGrossKg} kalemde brüt = net + %10 alındı. Kesin değer için aşağıdaki Brüt Ağırlık kutusuna yazın."><i class="fa-solid fa-circle-info"></i> ${t.estGrossKg} kalemde brüt tahmini (net + %10)</span>` : '';
    const kg = (v, missing) => (missing && !v ? '?' : formatNumber(v, 0));
    document.getElementById('pf-totals').innerHTML = `
        <span>Toplam miktar: <b>${formatNumber(t.qty, Number.isInteger(t.qty) ? 0 : 2)}</b></span>
        <span>Palet: <b>${formatPalletTotal(t.pallets)}</b></span>
        <span>Net / Brüt: <b>${kg(t.net, t.missingKg)} / ${kg(t.gross, t.missingGrossKg)} kg</b></span>
        <span>Kalem toplamı: <b>${formatNumber(t.amount, 2)} ${escapeHtml(sym)}</b></span>
        <span>Genel toplam: <b style="color:#C00000;">${formatNumber(t.grand, 2)} ${escapeHtml(sym)}</b></span>
        ${est}
        ${warns.length ? `<span class="pf-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${warns.join(' · ')}</span>` : ''}`;
    const hint = document.getElementById('pf-weight-hint');
    const calc = proformaTotals({ ...probe, proforma: { ...probe.proforma, logistics: {} } });
    hint.textContent = `Hesaplanan: net ${formatNumber(calc.net, 2)} kg, brüt ${formatNumber(calc.gross, 2)} kg (ürün kartındaki birim ağırlıklardan`
        + (calc.estGrossKg ? `; ${calc.estGrossKg} kalemde brüt = net + %10 tahmini` : '') + '). Kutuya yazarsanız hesaplanan yerine o kullanılır.';
}

function fillHeaderNoteOptions() {
    const past = offers.map(o => (o.options?.header_note || '').trim()).filter(Boolean);
    const all = [...new Set([...headerNotePresets(), ...past])];
    document.getElementById('header-note-options').innerHTML = all.map(n => `<option value="${escapeHtml(n)}"></option>`).join('');
}

// Para birimi ve başlık düğme grubu olarak gösteriliyor: açılır kutuda seçenekler
// görünmüyordu (kullanıcı yalnızca € olduğunu sandı).
function setToggle(groupId, value) {
    document.querySelectorAll(`#${groupId} button[data-v]`).forEach(b => b.classList.toggle('active', b.dataset.v === value));
}
function getToggle(groupId) {
    return document.querySelector(`#${groupId} button.active`)?.dataset.v || null;
}

function setLangToggle(lang) {
    document.querySelectorAll('#f-lang button').forEach(b => b.classList.toggle('active', b.dataset.lang === lang));
}

function refreshTermLabels() {
    const L = LABELS[current.language] || LABELS.en;
    document.querySelectorAll('[data-term-label]').forEach(el => { el.textContent = L.terms[el.dataset.termLabel]; });
    document.getElementById('lbl-payment').textContent = L.paymentTitle.replace(/:$/, '');
    document.getElementById('lbl-notes').textContent = isProforma() ? L.pf.special : L.notesTitle.replace(/:$/, '');
    document.getElementById('lbl-legal').textContent = L.pf.legal;
}

function refreshListHeader() {
    const cfg = OFFER_PRICE_LISTS[current.currency];
    document.getElementById('th-list').textContent = cfg ? `Liste (${CURRENCY_SYMBOL[current.currency]})` : 'Liste';
    document.getElementById('th-list').title = cfg
        ? `Fiyat Robotu ${cfg.label} liste fiyatı — çıktıda görünmez`
        : 'Bu para birimi için Fiyat Robotu listesi yok — net fiyatı elle girin';
}

function refreshColumnShading() {
    const show = { type: document.getElementById('o-type').checked, serie: document.getElementById('o-serie').checked };
    document.querySelectorAll('.items-table [data-col]').forEach(el => {
        el.classList.toggle('col-hidden', show[el.dataset.col] === false);
        if (el.tagName === 'TH') el.title = show[el.dataset.col] === false ? 'Çıktıda gizli' : '';
    });
}

function refreshFileName() {
    readForm();
    document.getElementById('file-name-preview').textContent = 'Dosya: ' + offerFileBase(current) + '.pdf';
}

// ── Kalem tablosu ───────────────────────────────────────────────
function renderItems() {
    const body = document.getElementById('items-body');
    const items = current.items;
    document.getElementById('items-count').textContent = items.length ? `${items.length} kalem` : '';

    const pf = isProforma();
    if (!items.length) {
        body.innerHTML = `<tr><td colspan="${pf ? 17 : 13}" style="text-align:center;padding:26px;color:var(--po-ink-3);font-size:12.5px;">
            Henüz ürün yok — ${pf ? '<strong>Müşterinin Ürünleri</strong> ile sabit fiyatlı ürünlerden seçin, ' : ''}<strong>Ürün Ekle</strong> ile kod arayın ya da <strong>Kodları Yapıştır</strong> ile toplu ekleyin.</td></tr>`;
        refreshTotals();
        return;
    }

    body.innerHTML = items.map((it, i) => {
        const prod = it.product_id ? products.find(p => p.id === it.product_id) : null;
        const cardHint = prod ? '' : (it.code ? '<div class="muted">Ürün kartı yok — serbest satır</div>' : '');
        return `
        <tr data-idx="${i}">
            <td style="color:var(--po-ink-3);font-size:11px;padding-top:12px;">${i + 1}</td>
            <td><div class="thumb">${it.image_path
                ? `<img data-path="${escapeHtml(it.image_path)}" alt="">`
                : '<i class="fa-regular fa-image"></i>'}</div></td>
            <td>
                <input type="text" class="item-search" data-idx="${i}" data-f="code" value="${escapeHtml(it.code || '')}" placeholder="Kod veya ürün adı ara…" autocomplete="off">
                ${cardHint}
            </td>
            <td data-col="type"><input type="text" data-f="type" value="${escapeHtml(it.type || '')}"></td>
            <td data-col="serie"><input type="text" data-f="serie" value="${escapeHtml(it.serie || '')}"></td>
            <td><div class="desc-edit" contenteditable="true" data-f="description" spellcheck="false">${runsToHtml(descRuns(it))}</div></td>
            <td><input type="text" data-f="colour" value="${escapeHtml(it.colour || '')}"></td>
            <td><input type="text" data-f="hole" value="${escapeHtml(it.hole || '')}"></td>
            <td><input type="text" data-f="pallet_qty" class="num" value="${escapeHtml(it.pallet_qty ?? '')}"></td>
            ${pf ? `<td><input type="text" data-f="qty" class="num" value="${escapeHtml(it.qty ?? '')}" placeholder="adet"></td>
            <td class="ro-cell" style="color:#C00000;" data-ro="pallets">${palletsText(it)}</td>` : ''}
            <td><input type="text" data-f="list_price" class="num" value="${fmtNum(it.list_price)}"></td>
            <td><input type="text" data-f="discount" class="num" value="${fmtNum(it.discount)}"></td>
            <td><input type="text" data-f="net_price" class="num net-input" value="${fmtNum(it.net_price)}">
                ${pf ? `<div class="price-note" data-ro="note">${priceNoteHtml(it)}</div>` : ''}</td>
            ${pf ? `<td class="ro-cell" data-ro="amount">${amountText(it)}</td>
            <td><div class="flag-cell" data-idx="${i}">${priceFlags.chips(it, i)}</div></td>` : ''}
            <td><div class="row-tools">
                <button type="button" data-row-act="up" title="Yukarı"><i class="fa-solid fa-chevron-up"></i></button>
                <button type="button" data-row-act="down" title="Aşağı"><i class="fa-solid fa-chevron-down"></i></button>
                <button type="button" data-row-act="del" class="del" title="Satırı sil"><i class="fa-solid fa-xmark"></i></button>
            </div></td>
        </tr>`;
    }).join('');

    attachProductAutocomplete({
        root: body,
        getProducts: () => products,
        onSelect: (prod, idx) => fillRowFromProduct(idx, prod),
    });
    refreshColumnShading();
    resolveThumbnails();
    refreshTotals();
}

// ── Proforma satır hesapları / sabit fiyat notu ──────────────────
function palletsText(it) { const p = itemPallets(it); return p == null ? '-' : formatNumber(p, 2); }
function amountText(it) {
    return it.qty == null || it.qty === '' ? '' : `${formatNumber(itemAmount(it), 2)} ${escapeHtml(CURRENCY_SYMBOL[current.currency] || current.currency)}`;
}

// Müşterinin bu para birimindeki anlaşılan (güncel) fiyatı: net_price_2 doluysa o, değilse net_price.
function fixedPriceFor(it) {
    if (!current?.customer_id || fixedPrices.customerId !== current.customer_id) return null;
    const code = normCode(it.code);
    const row = fixedPrices.rows.find(r => r.currency === current.currency && ((it.product_id && r.product_id === it.product_id) || (code && r.code === code)));
    return row ? row.price : null;
}

// Patron (08.12.2026): fiyat sabit fiyattan farklıysa yalnızca bilgi notu — kart GÜNCELLENMEZ.
// Bedelsiz / CN işaretli satırda not çıkmaz (o fiyat zaten anlaşılan fiyat değildir).
function priceNoteHtml(it) {
    if (it.is_free || it.cn_adjusted) return '';
    const fixed = fixedPriceFor(it);
    const net = it.net_price;
    if (fixed == null || net == null || net === '' || Math.abs(Number(net) - fixed) < 0.005) return '';
    const sym = CURRENCY_SYMBOL[current.currency] || current.currency;
    return `<i class="fa-solid fa-circle-info"></i> Sabit fiyat ${formatNumber(fixed, 2)} ${escapeHtml(sym)} → bu proformada ${formatNumber(net, 2)} ${escapeHtml(sym)}`;
}

function refreshRowNotes() {
    if (!isProforma()) return;
    document.querySelectorAll('#items-body tr[data-idx]').forEach(tr => {
        const it = current.items[parseInt(tr.dataset.idx, 10)];
        if (!it) return;
        const set = (k, html) => { const el = tr.querySelector(`[data-ro="${k}"]`); if (el) el.innerHTML = html; };
        set('pallets', palletsText(it));
        set('amount', amountText(it));
        set('note', priceNoteHtml(it));
    });
    refreshTotals();
}

async function loadFixedPrices(customerId) {
    if (!customerId) { fixedPrices = { customerId: null, rows: [] }; return; }
    if (fixedPrices.customerId === customerId) return;
    const { data, error } = await supabase.from('customer_prices').select('*').eq('customer_id', customerId).eq('user_id', ctx.ownerId);
    if (error) { console.warn('Müşteri sabit fiyatları okunamadı:', error.message); fixedPrices = { customerId, rows: [], error: error.message }; return; }
    const byId = new Map(products.map(p => [p.id, p]));
    fixedPrices = {
        customerId,
        rows: (data || []).map(r => {
            const prod = r.product_id ? byId.get(r.product_id) : null;
            const price = r.net_price_2 != null && r.net_price_2 !== '' ? Number(r.net_price_2) : Number(r.net_price);
            return {
                product_id: r.product_id || null, prod, code: prod ? normCode(prod.stok_kodu) : '',
                name: r.product_name || '', currency: r.currency || 'EUR', price: isFinite(price) ? price : null,
                list_price: Number(r.list_price) > 0 ? Number(r.list_price) : null,
                is_symbolic: r.is_symbolic === true,
                date: r.net_price_2 != null && r.net_price_2 !== '' ? r.net_price_2_date : r.price_date,
            };
        }),
    };
}

function refreshClientProductsLabel() {
    const el = document.getElementById('lbl-client-products');
    if (!el) return;
    const n = current?.customer_id && fixedPrices.customerId === current.customer_id
        ? fixedPrices.rows.filter(r => r.currency === current.currency).length : null;
    el.textContent = n != null ? `Müşterinin Ürünleri (${n})` : 'Müşterinin Ürünleri';
}

function listPriceFor(code, currency) {
    const cfg = OFFER_PRICE_LISTS[currency];
    if (!cfg) return null;
    const row = priceListByCode.get(normCode(code));
    const v = row ? parseFloat(row[cfg.field]) : NaN;
    return isFinite(v) && v > 0 ? v : null;
}

function priceItem(it, list) {
    it.list_price = list;
    const d = current.discount_rate;
    if (list != null) {
        it.discount = d ?? null;
        it.net_price = round2(list * (1 - (d || 0) / 100));
    }
}

// Proformada müşterinin sabit fiyatı varsa net fiyat odur (liste fiyatı yalnız iskontoyu göstermek için).
function applyFixedPrice(it) {
    if (!isProforma()) return;
    const fixed = fixedPriceFor(it);
    if (fixed == null) return;
    it.net_price = fixed;
    it.discount = it.list_price > 0 ? round2((1 - fixed / it.list_price) * 100) : null;
}

function fillRowFromProduct(idx, prod) {
    const base = itemFromProduct(prod, current.language);
    const it = { ...current.items[idx], ...base };
    priceItem(it, listPriceFor(prod.stok_kodu, current.currency));
    applyFixedPrice(it);
    current.items[idx] = it;
    renderItems();
    updateDirty();
    // Bir sonraki boş satıra ya da yeni satıra hazırlan
    const next = document.querySelector(`#items-body tr[data-idx="${idx}"] textarea`);
    if (next) next.focus();
}

function addEmptyRow() {
    current.items.push({ code: '', type: '', serie: '', description: '', colour: '', hole: '-', pallet_qty: null,
        list_price: null, discount: null, net_price: null, image_path: null, product_id: null,
        ...(isProforma() ? { qty: null, net_kg: null, gross_kg: null, is_free: false, cn_adjusted: false } : {}) });
    renderItems();
    updateDirty();
    const inputs = document.querySelectorAll('#items-body .item-search');
    inputs[inputs.length - 1]?.focus();
}

async function pasteCodes() {
    const raw = await showPromptDialog('Ürün kodlarını boşluk, virgül veya satır ile ayırarak yapıştırın.', '', { title: 'Kodları Yapıştır', confirmText: 'Ekle' });
    if (!raw) return;
    const codes = [...new Set(raw.split(/[\s,;]+/).map(normCode).filter(Boolean))];
    const missing = [];
    codes.forEach(code => {
        const prod = productByCode.get(code);
        if (!prod) { missing.push(code); return; }
        const it = itemFromProduct(prod, current.language);
        priceItem(it, listPriceFor(prod.stok_kodu, current.currency));
        applyFixedPrice(it);
        current.items.push(it);
    });
    // Kod girilmemiş boş satırları temizle
    current.items = current.items.filter(it => it.code || it.description || it.net_price != null);
    renderItems();
    updateDirty();
    if (missing.length) {
        showAlertDialog(`Ürün kartı bulunamayan ${missing.length} kod eklenmedi:\n${missing.join('\n')}`, { title: 'Bazı Kodlar Bulunamadı', variant: 'warn' });
    }
}

function onItemInput(e) {
    const el = e.target;
    const f = el.dataset.f;
    const tr = el.closest('tr[data-idx]');
    if (!f || !tr) return;
    const it = current.items[parseInt(tr.dataset.idx, 10)];
    if (!it) return;

    if (f === 'list_price' || f === 'discount' || f === 'net_price') {
        it[f] = parseNum(el.value);
        const set = (field, val) => {
            it[field] = val;
            const inp = tr.querySelector(`[data-f="${field}"]`);
            if (inp && inp !== el) inp.value = fmtNum(val);
        };
        if (f === 'net_price') {
            if (it.list_price > 0 && it.net_price != null) set('discount', round2((1 - it.net_price / it.list_price) * 100));
        } else if (it.list_price > 0) {
            set('net_price', round2(it.list_price * (1 - (it.discount || 0) / 100)));
        }
    } else if (f === 'qty') {
        it.qty = parseNum(el.value);
    } else if (f === 'pallet_qty') {
        const n = parseNum(el.value);
        it.pallet_qty = n ?? (el.value.trim() || null);
    } else if (f === 'description' && el.isContentEditable) {
        const runs = htmlToRuns(el);
        const styled = runs.some(r => r.b || r.c);
        it.desc_runs = styled ? runs : null;   // vurgu yoksa düz metin yeter
        it.description = runsToText(runs);
    } else {
        it[f] = el.value;
    }
    if (['qty', 'pallet_qty', 'list_price', 'discount', 'net_price'].includes(f)) { refreshRowNotes(); priceFlags.refresh(document.getElementById('items-body')); }
    updateDirty();
}

// ── Zengin tanım: düzenleyici ↔ parçalar ───────────────────────
// Düzenleyici contenteditable; araç çubuğu document.execCommand ile <b> / <font color>
// üretir. Kaydedilen biçim yalnızca { t, b, c } parçalarıdır — HTML saklanmaz.
function runsToHtml(runs) {
    return runs.map(r => {
        let h = escapeHtml(r.t).replace(/\n/g, '<br>');
        if (r.c) h = `<font color="#${r.c}">${h}</font>`;
        if (r.b) h = `<b>${h}</b>`;
        return h;
    }).join('');
}

function cssColorToHex(v) {
    if (!v) return null;
    let hex = null;
    const m = String(v).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    if (m) hex = [m[1], m[2], m[3]].map(n => (+n).toString(16).padStart(2, '0')).join('');
    else if (/^#?[0-9a-f]{6}$/i.test(v)) hex = v.replace('#', '');
    else if (/^#?[0-9a-f]{3}$/i.test(v)) hex = v.replace('#', '').split('').map(ch => ch + ch).join('');
    hex = hex ? hex.toUpperCase() : null;
    return hex === '000000' ? null : hex;
}

function htmlToRuns(root) {
    const runs = [];
    const push = (t, st) => {
        if (!t) return;
        const last = runs[runs.length - 1];
        if (last && last.b === st.b && last.c === st.c) last.t += t;
        else runs.push({ t, b: st.b, c: st.c });
    };
    const walk = (node, st) => {
        if (node.nodeType === 3) { push(node.nodeValue.replace(/\u00a0/g, ' '), st); return; }
        if (node.nodeType !== 1) return;
        const tag = node.tagName;
        if (tag === 'BR') { push('\n', st); return; }
        const s = { ...st };
        if (tag === 'B' || tag === 'STRONG') s.b = true;
        const fw = node.style && node.style.fontWeight;
        if (fw === 'bold' || parseInt(fw, 10) >= 600) s.b = true;
        if (fw === 'normal' || fw === '400') s.b = false;
        const rawCol = node.getAttribute('color') || (node.style && node.style.color);
        if (rawCol) s.c = cssColorToHex(rawCol);
        const block = tag === 'DIV' || tag === 'P';
        if (block && runs.length && !runs[runs.length - 1].t.endsWith('\n')) push('\n', { b: false, c: null });
        node.childNodes.forEach(ch => walk(ch, s));
    };
    root.childNodes.forEach(ch => walk(ch, { b: false, c: null }));
    if (runs.length) runs[runs.length - 1].t = runs[runs.length - 1].t.replace(/\n+$/, '');
    return runs.filter(r => r.t);
}

// Araç çubuğu: seçili metni kalın / renkli yapar. mousedown'da varsayılan engellenir ki
// düzenleyicideki seçim kaybolmasın.
function applyDescFormat(cmd, value) {
    const sel = window.getSelection();
    const node = sel && sel.anchorNode;
    const el = node ? (node.nodeType === 1 ? node : node.parentElement) : null;
    const host = el ? el.closest('.desc-edit') : null;
    if (!host || sel.isCollapsed) {
        showAlertDialog('Önce bir ürünün tanımında vurgulamak istediğiniz kelimeleri fareyle seçin.', { variant: 'info' });
        return;
    }
    document.execCommand('styleWithCSS', false, false);
    if (cmd === 'clear') {
        document.execCommand('removeFormat');
        document.execCommand('foreColor', false, '#000000');
    } else {
        document.execCommand(cmd, false, value);
    }
    host.dispatchEvent(new Event('input', { bubbles: true }));
}

function onItemBlur(e) {
    const el = e.target;
    if (['list_price', 'discount', 'net_price', 'qty'].includes(el.dataset.f)) {
        const tr = el.closest('tr[data-idx]');
        const it = tr && current.items[parseInt(tr.dataset.idx, 10)];
        if (it) el.value = el.dataset.f === 'qty'
            ? (it.qty == null ? '' : String(it.qty).replace('.', ','))
            : fmtNum(it[el.dataset.f]);
    }
}

function onRowAction(act, idx) {
    const items = current.items;
    if (act === 'del') items.splice(idx, 1);
    if (act === 'up' && idx > 0) [items[idx - 1], items[idx]] = [items[idx], items[idx - 1]];
    if (act === 'down' && idx < items.length - 1) [items[idx + 1], items[idx]] = [items[idx], items[idx + 1]];
    renderItems();
    updateDirty();
}

// ── Dil / para birimi değişimi ──────────────────────────────────
async function changeLanguage(lang) {
    if (!current || lang === current.language) return;
    readForm();
    const old = current.language;

    if (current.items.some(it => it.product_id)) {
        const ok = await showConfirmDialog(
            'Kalem metinleri (tür, seri, tanım, renk, fonksiyon) ürün kartından yeni dilde yeniden doldurulsun mu?\nElle yaptığınız metin değişiklikleri kaybolur; fiyatlar değişmez.',
            { title: 'Dil Değişiyor', confirmText: 'Yeniden Doldur', cancelText: 'Metinlere Dokunma' });
        if (ok) {
            current.items = current.items.map(it => {
                const prod = it.product_id ? products.find(p => p.id === it.product_id) : null;
                if (!prod) return it;
                const t = itemFromProduct(prod, lang);
                return { ...it, type: t.type, serie: t.serie, description: t.description, desc_runs: null, colour: t.colour, hole: t.hole };
            });
        }
    }

    const termsUntouched = TERM_KEYS.every(k => (current.terms[k] || '') === (defaultsByLang[old][k] || ''));
    let swapTerms = termsUntouched;
    if (!termsUntouched) {
        swapTerms = await showConfirmDialog(
            'Alt bilgi metinlerini değiştirmiştiniz. Yeni dilin varsayılan metinleri yüklensin mi?',
            { title: 'Alt Bilgiler', confirmText: 'Varsayılanı Yükle', cancelText: 'Mevcudu Koru' });
    }
    if (swapTerms) current.terms = { ...defaultsByLang[lang] };
    // Palet notu varsayılan hâlindeyse yeni dile çevir (elle yazılmışsa dokunma).
    const lg = current.proforma?.logistics;
    if (isProforma() && lg && (lg.pallet_note || '') === PALLET_NOTE[old]) lg.pallet_note = PALLET_NOTE[lang];

    current.language = lang;
    fillForm();
    renderItems();
    updateDirty();
}

async function changeCurrency(cur) {
    readForm();
    const old = current.currency;
    if (cur === old) return;
    if ((current.price_list || '') === (OFFER_PRICE_LISTS[old]?.label || '')) {
        current.price_list = OFFER_PRICE_LISTS[cur]?.label || '';
    }
    current.currency = cur;

    if (current.items.length) {
        const cfg = OFFER_PRICE_LISTS[cur];
        const ok = await showConfirmDialog(
            cfg
                ? `Liste fiyatları Fiyat Robotu'ndaki ${cfg.label} listesinden yeniden doldurulsun mu? Net fiyatlar iskontoya göre yeniden hesaplanır.`
                : `${cur} için Fiyat Robotu'nda liste yok. Liste fiyatları ve iskontolar temizlensin mi? (Net fiyatları elle girersiniz.)`,
            { title: 'Para Birimi Değişti', confirmText: cfg ? 'Yeniden Doldur' : 'Temizle', cancelText: 'Fiyatlara Dokunma' });
        if (ok) {
            current.items.forEach(it => {
                const list = it.code ? listPriceFor(it.code, cur) : null;
                if (list != null) {
                    it.list_price = list;
                    it.net_price = round2(list * (1 - (it.discount ?? current.discount_rate ?? 0) / 100));
                } else {
                    it.list_price = null; it.discount = null; it.net_price = null;
                }
            });
        }
    }
    fillForm();
    renderItems();
    updateDirty();
}

function applyDiscountToAll() {
    readForm();
    const d = current.discount_rate;
    if (d == null) return showAlertDialog('Önce genel iskonto oranını girin.', { variant: 'warn' });
    let n = 0;
    current.items.forEach(it => {
        if (it.list_price > 0) { it.discount = d; it.net_price = round2(it.list_price * (1 - d / 100)); n++; }
    });
    renderItems();
    updateDirty();
    if (!n) showAlertDialog('Liste fiyatı olan satır yok — net fiyatları elle girin.', { variant: 'warn' });
}

function applyCustomer() {
    const val = document.getElementById('f-customer').value.trim();
    const c = customers.find(x => customerLabel(x) === val);
    if (!c) return;
    current.customer_id = c.id;
    // Yeni proformada numara elle değiştirilmediyse müşterinin sıradaki numarasını öner.
    if (isProforma() && !current.id) {
        const noEl = document.getElementById('f-offer-no');
        if (!noEl.dataset.auto || noEl.value.trim() === noEl.dataset.auto) {
            noEl.value = noEl.dataset.auto = current.offer_no = nextProformaNo(c.id);
        }
    }
    const set = (k, v) => { if (v) document.getElementById('b-' + k).value = v; };
    set('company', c.company_name);
    set('attention', c.contact_name);
    set('phone', c.phone);
    set('email', c.email);
    set('web', c.website);
    if (c.country && !document.getElementById('b-address').value.trim()) set('address', c.country);
    refreshFileName();
    updateDirty();
    if (isProforma()) {
        loadFixedPrices(c.id).then(() => {
            if (!current.proforma.bank) {
                current.proforma.bank = lastBankFor(c.id, current.currency);
                fillBankSelect();
            }
            refreshClientProductsLabel();
            refreshRowNotes();
            updateDirty();
        });
    }
}

// ── Müşterinin Ürünleri (Müşteri Sabit Fiyatlar) ─────────────────
// Patron (08.12.2026): "Paffoni'nin 13 ürününden 5'i sipariş edildi — ben sadece bu 5'i
// seçerim ve adetlerini yazarım." Hiçbiri baştan seçili gelmez; adet yazılan satır
// kendiliğinden işaretlenir; yalnızca işaretliler eklenir.
async function openClientProducts() {
    readForm();
    if (!current.customer_id) {
        return showAlertDialog('Önce "Müşteri Kartından Doldur" kutusundan alıcıyı seçin — liste o müşterinin Müşteri Sabit Fiyatlar kartından gelir.', { title: 'Müşteri Seçilmedi', variant: 'info' });
    }
    await loadFixedPrices(current.customer_id);
    if (fixedPrices.error) return showAlertDialog('Müşteri Sabit Fiyatlar okunamadı: ' + fixedPrices.error + '\n\nsupabase/sql/046_proforma_bank_accounts.sql çalıştırıldı mı?', { variant: 'danger' });
    const cur = current.currency;
    const rows = fixedPrices.rows.filter(r => r.currency === cur);
    const company = current.buyer.company || 'Müşteri';
    if (!rows.length) {
        const other = {};
        fixedPrices.rows.forEach(r => { other[r.currency] = (other[r.currency] || 0) + 1; });
        const txt = Object.entries(other).map(([k, n]) => `${k}: ${n} ürün`).join(', ');
        return showAlertDialog(txt
            ? `${company} için ${cur} sabit fiyat kartı yok. Diğer kartlar — ${txt}.\nProformanın para birimini değiştirebilir ya da ürünleri "Ürün Ekle" ile girebilirsiniz.`
            : `${company} için Müşteri Sabit Fiyatlar'da kayıtlı ürün yok. Ürünleri "Ürün Ekle" ile girebilirsiniz.`,
        { title: 'Sabit Fiyat Bulunamadı', variant: 'warn' });
    }

    const inDoc = new Set(current.items.map(it => normCode(it.code)).filter(Boolean));
    const sym = CURRENCY_SYMBOL[cur] || cur;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop open';
    backdrop.innerHTML = `
        <div class="modal-content cp-modal">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
                <div style="font-size:15px;font-weight:700;margin-right:auto;"><i class="fa-solid fa-list-check" style="color:var(--po-accent);"></i>
                    ${escapeHtml(company)} — sabit fiyatlı ürünler (${rows.length}, ${escapeHtml(cur)})</div>
                <div class="search-wrap" style="max-width:260px;min-width:180px;"><i class="fa-solid fa-magnifying-glass search-icon"></i>
                    <input type="text" class="po-input search-box cp-search" placeholder="Kod veya ad ara…"></div>
            </div>
            <div class="muted" style="margin:0 0 8px;">Sipariş edilen ürünlerin adetini yazın — adet yazılan satır kendiliğinden seçilir. Yalnızca seçili satırlar eklenir; fiyat Müşteri Sabit Fiyatlar'daki güncel fiyattır.</div>
            <div class="cp-scroll"><table class="cp-table">
                <thead><tr><th style="width:30px;"><input type="checkbox" class="cp-all" title="Tümünü seç / kaldır"></th><th style="width:56px;">Görsel</th><th>Kod</th><th>Tanım</th>
                    <th style="text-align:right;">Sabit Fiyat</th><th style="text-align:right;">Adet</th></tr></thead>
                <tbody>${rows.map((r, i) => {
                    const desc = r.prod ? itemFromProduct(r.prod, current.language).description : r.name;
                    return `<tr data-i="${i}" data-hay="${escapeHtml(`${r.code} ${r.name} ${desc}`.toLocaleLowerCase('tr-TR'))}">
                        <td><input type="checkbox" class="cp-check"></td>
                        <td><div class="thumb">${r.prod?.resim_path ? `<img data-path="${escapeHtml(r.prod.resim_path)}" alt="">` : '<i class="fa-regular fa-image"></i>'}</div></td>
                        <td style="white-space:nowrap;font-weight:700;">${escapeHtml(r.code || '—')}
                            ${!r.prod ? '<div class="muted">ürün kartı eşleşmedi</div>' : ''}
                            ${inDoc.has(r.code) ? '<div><span class="po-pill po-pill-pf">zaten ekli</span></div>' : ''}</td>
                        <td>${escapeHtml(desc)}${r.is_symbolic ? ' <span class="po-pill" title="Sabit Fiyatlar\'da Bedelsiz / Numune işaretli — eklenirse Bedelsiz etiketiyle gelir"><i class="fa-solid fa-gift"></i> Bedelsiz</span>' : ''}</td>
                        <td style="text-align:right;white-space:nowrap;color:#0070C0;font-weight:700;">${r.price != null ? `${formatNumber(r.price, 2)} ${escapeHtml(sym)}` : '—'}
                            ${r.date ? `<div class="muted">${formatDate(r.date)}</div>` : ''}</td>
                        <td style="text-align:right;"><input type="number" min="0" step="1" class="cp-qty" placeholder="adet"></td>
                    </tr>`;
                }).join('')}</tbody>
            </table></div>
            <div style="display:flex;align-items:center;gap:8px;margin-top:14px;">
                <span class="cp-count muted" style="margin:0 auto 0 0;font-size:12px;">Seçili ürün yok</span>
                <button type="button" class="po-btn cp-cancel">Vazgeç</button>
                <button type="button" class="po-btn po-btn-primary cp-ok" disabled><i class="fa-solid fa-plus"></i> Ekle</button>
            </div>
        </div>`;
    document.body.appendChild(backdrop);

    const trs = [...backdrop.querySelectorAll('tbody tr')];
    const okBtn = backdrop.querySelector('.cp-ok');
    const refreshCount = () => {
        const n = trs.filter(tr => tr.querySelector('.cp-check').checked).length;
        trs.forEach(tr => tr.classList.toggle('sel', tr.querySelector('.cp-check').checked));
        backdrop.querySelector('.cp-count').textContent = n ? `${n} ürün seçili` : 'Seçili ürün yok';
        okBtn.disabled = !n;
        okBtn.innerHTML = `<i class="fa-solid fa-plus"></i> ${n ? n + ' ürünü ekle' : 'Ekle'}`;
    };
    backdrop.addEventListener('input', e => {
        if (e.target.classList.contains('cp-qty')) {
            const v = parseNum(e.target.value);
            e.target.closest('tr').querySelector('.cp-check').checked = v != null && v > 0;
            refreshCount();
        } else if (e.target.classList.contains('cp-search')) {
            const q = e.target.value.toLocaleLowerCase('tr-TR').trim().split(/\s+/).filter(Boolean);
            trs.forEach(tr => { tr.style.display = q.every(w => tr.dataset.hay.includes(w)) ? '' : 'none'; });
        }
    });
    backdrop.addEventListener('change', e => {
        if (e.target.classList.contains('cp-check')) refreshCount();
        if (e.target.classList.contains('cp-all')) {
            trs.filter(tr => tr.style.display !== 'none').forEach(tr => { tr.querySelector('.cp-check').checked = e.target.checked; });
            refreshCount();
        }
    });
    const close = () => { backdrop.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    backdrop.querySelector('.cp-cancel').addEventListener('click', close);
    backdrop.addEventListener('mousedown', e => { if (e.target === backdrop) close(); });
    okBtn.addEventListener('click', () => {
        const picked = trs.filter(tr => tr.querySelector('.cp-check').checked)
            .map(tr => ({ r: rows[parseInt(tr.dataset.i, 10)], qty: parseNum(tr.querySelector('.cp-qty').value) }));
        close();
        addFromFixedPrices(picked);
    });
    // görseller
    const imgs = [...backdrop.querySelectorAll('img[data-path]')];
    signPaths(imgs.map(i => i.dataset.path)).then(() => imgs.forEach(img => { const u = signedUrlCache.get(img.dataset.path); if (u) img.src = u; }));
    backdrop.querySelector('.cp-search').focus();
}

function addFromFixedPrices(picked) {
    const lang = current.language;
    picked.forEach(({ r, qty }) => {
        const it = r.prod
            ? itemFromProduct(r.prod, lang)
            : { code: '', type: '', serie: '', description: r.name, colour: '', hole: '-', pallet_qty: null,
                image_path: null, product_id: null, net_kg: null, gross_kg: null };
        const list = r.list_price ?? (it.code ? listPriceFor(it.code, current.currency) : null);
        Object.assign(it, {
            qty: qty != null && qty > 0 ? qty : null,
            list_price: list,
            net_price: r.price,
            discount: list > 0 && r.price != null ? round2((1 - r.price / list) * 100) : null,
            is_free: r.is_symbolic === true,
            cn_adjusted: false,
        });
        current.items.push(it);
    });
    current.items = current.items.filter(it => it.code || it.description || it.net_price != null);
    renderItems();
    updateDirty();
}

// ── Kaydet / varsayılanlar ──────────────────────────────────────
async function saveOffer() {
    if (!canEdit(ctx, MODULE_ID)) return showAlertDialog('Bu modülde düzenleme yetkiniz yok.', { variant: 'warn' });
    readForm();
    const o = current;
    if (!o.offer_no) return showAlertDialog('Teklif numarası boş olamaz.', { variant: 'warn' });
    if (!o.buyer.company) return showAlertDialog('Alıcı firma adını girin.', { variant: 'warn' });
    if (isProforma(o) && !hasDocType) return showAlertDialog("Proforma kaydedilemez: önce supabase/sql/046_proforma_bank_accounts.sql dosyasını Supabase SQL Editor'de çalıştırın.", { variant: 'warn' });
    o.items = o.items.filter(it => it.code || it.description || it.net_price != null);

    const payload = {
        offer_no: o.offer_no, revision: o.revision || 1, offer_date: o.offer_date, revision_date: o.revision_date,
        validity: o.validity || null, price_list: o.price_list || null, language: o.language, currency: o.currency,
        customer_id: o.customer_id || null, short_name: o.short_name || null,
        buyer: o.buyer, items: o.items, terms: o.terms, options: o.options,
        discount_rate: o.discount_rate, internal_note: o.internal_note || null,
        updated_at: new Date().toISOString(),
        ...(hasDocType ? { doc_type: o.doc_type || 'offer', proforma: isProforma(o) ? o.proforma : {} } : {}),
    };

    const btn = document.getElementById('btn-save');
    btn.disabled = true;
    try {
        let saved;
        if (o.id) {
            const { data, error } = await supabase.from('price_offers').update(payload).eq('id', o.id).select().single();
            if (error) throw error;
            saved = data;
        } else {
            const { data, error } = await supabase.from('price_offers').insert({ ...payload, user_id: ctx.ownerId }).select().single();
            if (error) throw error;
            saved = data;
        }
        const isNew = !o.id;
        current = { ...saved, doc_type: saved.doc_type || o.doc_type || 'offer', options: { ...defaultOptions(), ...(saved.options || {}) } };
        if (isProforma()) current.proforma = { ...defaultProforma(), ...(saved.proforma || {}) };
        const i = offers.findIndex(x => x.id === saved.id);
        if (i >= 0) offers[i] = saved; else offers.unshift(saved);
        fillForm();
        renderItems();
        snapshot = serialize(current);
        updateDirty();
        logChange({ ctx, moduleId: MODULE_ID, action: isNew ? 'create' : 'update',
            summary: `${isProforma(saved) ? 'Proforma' : 'Fiyat teklifi'} ${isNew ? 'oluşturuldu' : 'güncellendi'}: ${saved.offer_no}${saved.revision > 1 ? ' v.' + saved.revision : ''} — ${saved.buyer?.company || ''} (${(saved.items || []).length} kalem)` });
        flashButton(btn, '<i class="fa-solid fa-check"></i> Kaydedildi');
    } catch (err) {
        console.error(err);
        showAlertDialog((isProforma(o) ? 'Proforma' : 'Teklif') + ' kaydedilemedi: ' + err.message, { variant: 'danger' });
    } finally {
        btn.disabled = false;
    }
}

async function saveTermsAsDefault() {
    if (!canEdit(ctx, MODULE_ID)) return showAlertDialog('Bu modülde düzenleme yetkiniz yok.', { variant: 'warn' });
    readForm();
    const lang = current.language;
    const ok = await showConfirmDialog(
        `Bu alt bilgi metinleri bundan sonraki ${lang === 'tr' ? 'Türkçe' : 'İngilizce'} tekliflerde varsayılan olarak gelsin mi? Kayıtlı teklifler değişmez.`,
        { title: 'Varsayılan Yap', confirmText: 'Varsayılan Yap' });
    if (!ok) return;
    const terms = {};
    TERM_KEYS.forEach(k => { terms[k] = current.terms[k] || ''; });
    const { error } = await supabase.from('price_offer_defaults')
        .upsert({ user_id: ctx.ownerId, language: lang, terms, updated_at: new Date().toISOString() }, { onConflict: 'user_id,language' });
    if (error) return showAlertDialog('Kaydedilemedi: ' + error.message, { variant: 'danger' });
    defaultsByLang[lang] = { ...DEFAULT_TERMS[lang], ...terms };
    logChange({ ctx, moduleId: MODULE_ID, action: 'update', summary: `Fiyat teklifi varsayılan alt metinleri güncellendi (${lang.toUpperCase()})` });
    flashButton(document.getElementById('btn-terms-default'), '<i class="fa-solid fa-check"></i> Kaydedildi');
}

function resetTerms() {
    const d = defaultsByLang[current.language];
    TERM_KEYS.forEach(k => { document.getElementById('t-' + k).value = d[k] || ''; });
    updateDirty();
}

// ── Dışa aktarma ────────────────────────────────────────────────
async function ensureImageData(paths) {
    const need = [...new Set(paths.filter(p => p && !imageDataCache.has(p)))];
    if (!need.length) return;
    await signPaths(need);
    await Promise.all(need.map(async p => {
        const url = signedUrlCache.get(p);
        if (!url) return;
        try { imageDataCache.set(p, await loadImageData(url, { maxPx: 600, analyze: true })); }
        catch (err) { console.warn('Görsel alınamadı:', p, err.message); }
    }));
}

async function runExport(kind, offer, btn, previewWin = null) {
    const pf = isProforma(offer);
    const o = { ...offer, options: pf ? proformaOptions(offer.options || {}) : { ...defaultOptions(), ...(offer.options || {}) } };
    if (pf) o.terms = { ...defaultsByLang[o.language || 'en'], ...(o.terms || {}) };
    if (!(o.items || []).length) {
        if (previewWin) previewWin.close();
        return showAlertDialog(pf ? 'Proformada ürün yok.' : 'Teklifte ürün yok.', { variant: 'warn' });
    }
    const old = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>' + (btn.classList.contains('po-icon-btn') ? '' : ' Hazırlanıyor'); }
    try {
        await ensureImageData(o.items.map(i => i.image_path));
        let warnings = [];
        if (kind === 'excel') {
            const res = pf ? await buildProformaExcel(o, imageDataCache, bankAccounts) : await buildOfferExcel(o, imageDataCache);
            downloadBlob(res.blob, res.fileName);
            warnings = res.warnings || [];
        } else {
            const res = pf ? await buildProformaPdf(o, imageDataCache) : await buildOfferPdf(o, imageDataCache);
            if (kind === 'preview' && previewWin) previewWin.location.href = res.doc.output('bloburl');
            else res.doc.save(res.fileName);
            warnings = res.warnings || [];
        }
        const noImg = o.items.filter(i => i.image_path && !imageDataCache.has(i.image_path)).map(i => i.code);
        if (noImg.length) warnings.push(`Şu ürünlerin görseli alınamadı: ${noImg.join(', ')}`);
        if (warnings.length) showAlertDialog(warnings.join('\n\n'), { title: 'Dosya oluşturuldu, ama…', variant: 'warn' });
    } catch (err) {
        console.error(err);
        if (previewWin) previewWin.close();
        showAlertDialog('Dosya oluşturulamadı: ' + err.message, { variant: 'danger' });
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = old; }
    }
}

function exportFromEditor(kind, btn) {
    readForm();
    // Önizleme penceresi tıklama anında açılmalı; aksi halde açılır pencere engelleyicisi durdurur.
    const win = kind === 'preview' ? window.open('', '_blank') : null;
    if (win) win.document.write(`<p style="font-family:Verdana;padding:24px;color:#6B655B;">${isProforma() ? 'Proforma' : 'Teklif'} hazırlanıyor…</p>`);
    return runExport(kind, current, btn, win);
}

function downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = fileName;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ── Görseller ───────────────────────────────────────────────────
async function signPaths(paths) {
    const need = [...new Set(paths.filter(p => p && !signedUrlCache.has(p)))];
    if (!need.length) return;
    const { data, error } = await supabase.storage.from(BUCKET_URUN_RESIM).createSignedUrls(need, 3600);
    if (error) { console.warn('Görsel adresleri alınamadı:', error.message); return; }
    (data || []).forEach(r => { if (r.signedUrl) signedUrlCache.set(r.path, r.signedUrl); });
}

async function resolveThumbnails() {
    const imgs = [...document.querySelectorAll('#items-body img[data-path]')];
    await signPaths(imgs.map(i => i.dataset.path));
    imgs.forEach(img => { const u = signedUrlCache.get(img.dataset.path); if (u) img.src = u; });
}

// ════════════════════════════════════════════════════════════════
//  OLAYLAR
// ════════════════════════════════════════════════════════════════
function wireEvents() {
    const id = s => document.getElementById(s);

    // Tanım araç çubuğu
    id('desc-toolbar').innerHTML = `
        <span class="tb-label">Tanım vurgusu:</span>
        <button type="button" data-fmt="bold" title="Seçili kelimeleri kalın yap"><b>K</b></button>
        ${DESC_COLORS.map(c => `<button type="button" data-fmt="foreColor" data-val="#${c.hex}" title="${c.label}"><span class="sw" style="background:#${c.hex}"></span></button>`).join('')}
        <button type="button" data-fmt="clear" title="Seçili metindeki vurguyu kaldır"><i class="fa-solid fa-eraser"></i></button>
        <span class="tb-label" style="margin-left:10px;">Tanım punto:</span>
        <select id="o-desc-size">${DESC_SIZES.map(s => `<option value="${s}">${String(s).replace('.', ',')}</option>`).join('')}</select>
        <label class="check-inline" style="margin-left:10px;"><input type="checkbox" id="o-desc-bold"> Tümü kalın</label>
        <span class="tb-hint">Kelimeleri seçip düğmeye basın.</span>`;
    id('desc-toolbar').addEventListener('mousedown', e => {
        const b = e.target.closest('button[data-fmt]');
        if (!b) return;
        e.preventDefault();
        applyDescFormat(b.dataset.fmt, b.dataset.val);
    });
    id('o-desc-bold').addEventListener('change', e => {
        id('items-body').classList.toggle('desc-all-bold', e.target.checked);
        updateDirty();
    });
    id('o-desc-size').addEventListener('change', e => {
        id('items-body').style.setProperty('--desc-size', (parseFloat(e.target.value) * 1.33) + 'px');
        updateDirty();
    });
    // Dışarıdan yapıştırılan biçim (Word/Excel yazı tipleri vb.) taşınmasın: düz metin.
    id('items-body').addEventListener('paste', e => {
        if (!e.target.closest('.desc-edit')) return;
        e.preventDefault();
        document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain'));
    });
    id('btn-new').addEventListener('click', () => {
        if (!canEdit(ctx, MODULE_ID)) return showAlertDialog('Bu modülde düzenleme yetkiniz yok.', { variant: 'warn' });
        if (listDoc === 'proforma' && !hasDocType) return showAlertDialog("Önce supabase/sql/046_proforma_bank_accounts.sql dosyasını Supabase SQL Editor'de çalıştırın.", { variant: 'warn' });
        openEditor(newDraft(listDoc));
    });
    id('doc-tabs').addEventListener('click', e => {
        const b = e.target.closest('button[data-doc]');
        if (b) setListDoc(b.dataset.doc);
    });
    id('btn-client-products').addEventListener('click', openClientProducts);
    id('pf-bank').addEventListener('change', () => { readForm(); refreshBankPreview(); updateDirty(); });
    id('pf-bank-all').addEventListener('change', () => { readForm(); fillBankSelect(); });
    priceFlags.bind(id('items-body'));
    id('list-search').addEventListener('input', renderList);
    id('list-container').addEventListener('click', e => {
        const btn = e.target.closest('button[data-act]');
        if (btn) return onListAction(btn.dataset.act, btn.closest('tr').dataset.id, btn);
        const tr = e.target.closest('tr[data-id]');
        if (tr) onListAction('edit', tr.dataset.id);
    });

    id('btn-back').addEventListener('click', closeEditor);
    id('btn-save').addEventListener('click', saveOffer);
    id('btn-preview').addEventListener('click', e => exportFromEditor('preview', e.currentTarget));
    id('btn-pdf').addEventListener('click', e => exportFromEditor('pdf', e.currentTarget));
    id('btn-excel').addEventListener('click', e => exportFromEditor('excel', e.currentTarget));

    id('f-lang').addEventListener('click', e => {
        const b = e.target.closest('button[data-lang]');
        if (b) changeLanguage(b.dataset.lang);
    });
    id('f-currency').addEventListener('click', e => {
        const b = e.target.closest('button[data-v]');
        if (b) changeCurrency(b.dataset.v);
    });
    id('f-title-kind').addEventListener('click', e => {
        const b = e.target.closest('button[data-v]');
        if (!b) return;
        setToggle('f-title-kind', b.dataset.v);
        refreshFileName();
        updateDirty();
    });
    id('f-customer').addEventListener('change', applyCustomer);
    id('btn-apply-discount').addEventListener('click', applyDiscountToAll);
    ['o-type', 'o-serie'].forEach(s => id(s).addEventListener('change', () => { refreshColumnShading(); updateDirty(); }));

    id('btn-add-row').addEventListener('click', addEmptyRow);
    id('btn-paste-codes').addEventListener('click', pasteCodes);
    id('btn-terms-default').addEventListener('click', saveTermsAsDefault);
    id('btn-terms-reset').addEventListener('click', resetTerms);

    const body = id('items-body');
    body.addEventListener('input', onItemInput);
    body.addEventListener('focusout', onItemBlur);
    body.addEventListener('click', e => {
        const b = e.target.closest('button[data-row-act]');
        if (b) onRowAction(b.dataset.rowAct, parseInt(b.closest('tr').dataset.idx, 10));
    });

    // Form alanlarındaki her değişiklik: dosya adı önizlemesi + kaydedilmemiş işareti
    id('editor-view').addEventListener('input', e => {
        if (e.target.closest('#items-body')) return;
        refreshFileName();
        if (/^pf-/.test(e.target.id || '')) refreshTotals();
        updateDirty();
    });
    id('editor-view').addEventListener('change', e => {
        if (e.target.closest('#items-body')) return;
        updateDirty();
    });
}

// ════════════════════════════════════════════════════════════════
//  YARDIMCILAR
// ════════════════════════════════════════════════════════════════
// Anahtar sırası önemsiz: Postgres jsonb anahtarları kendi sırasına dizer, kaydedilen hâl
// ile ekrandaki hâl aynı olsa da düz JSON.stringify farklı çıkıp "kaydedilmedi" gösteriyordu.
function stableJson(v) {
    if (Array.isArray(v)) return '[' + v.map(stableJson).join(',') + ']';
    if (v && typeof v === 'object') {
        return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort()
            .map(k => JSON.stringify(k) + ':' + stableJson(v[k])).join(',') + '}';
    }
    return JSON.stringify(v ?? null);
}

function serialize(o) {
    return stableJson({
        n: o.offer_no, r: o.revision, d: o.offer_date, rd: o.revision_date, v: o.validity, pl: o.price_list,
        l: o.language, c: o.currency, cu: o.customer_id, s: o.short_name, b: o.buyer, i: o.items,
        t: o.terms, o: o.options, dr: o.discount_rate, in: o.internal_note,
        dt: o.doc_type, pf: isProforma(o) ? o.proforma : null,
    });
}

// Taslağı DEĞİŞTİRMEDEN karşılaştırır: dil/para birimi akışları ekrandaki alanları
// güncellemeden önce kendi değerlerini taslağa yazıyor; burada readForm(current) çağrılsaydı
// aynı anda tetiklenen change olayı eski ekran değerini geri yazardı.
function isDirty() {
    if (!current) return false;
    const probe = clone(current);
    readForm(probe);
    return serialize(probe) !== snapshot;
}

function updateDirty() {
    document.getElementById('editor-bar').classList.toggle('dirty', isDirty());
}

function flashButton(btn, html) {
    const old = btn.innerHTML;
    btn.innerHTML = html;
    setTimeout(() => { btn.innerHTML = old; }, 1600);
}

function setListDoc(doc) {
    listDoc = doc === 'proforma' ? 'proforma' : 'offer';
    try { localStorage.setItem('po-list-doc', listDoc); } catch { /* yok */ }
    document.querySelectorAll('#doc-tabs button').forEach(b => b.classList.toggle('active', b.dataset.doc === listDoc));
    document.getElementById('btn-new-label').textContent = listDoc === 'proforma' ? 'Yeni Proforma' : 'Yeni Teklif';
    document.getElementById('list-search').placeholder = listDoc === 'proforma'
        ? 'Firma, proforma no veya ürün kodu ara…' : 'Firma, teklif no veya ürün kodu ara…';
    renderList();
}

function customerLabel(c) {
    return c.country ? `${c.company_name} — ${c.country}` : (c.company_name || '');
}

function normCode(v) { return (v || '').toString().trim().toUpperCase(); }

function parseNum(v) {
    if (v === null || v === undefined) return null;
    let s = String(v).trim().replace(/\s|€|\$|£|TL|%/gi, '');
    if (!s) return null;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    const n = parseFloat(s);
    return isFinite(n) ? n : null;
}

function fmtNum(v) {
    if (v === null || v === undefined || v === '' || !isFinite(Number(v))) return '';
    return Number(v).toFixed(2).replace('.', ',');
}

function round2(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }

function clone(o) { return JSON.parse(JSON.stringify(o)); }

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function emptyState(html, icon) {
    return `<div class="text-center py-12 rounded-xl" style="background:var(--surface,#fff);border:1px dashed var(--po-border);">
        <i class="fa-solid ${icon} text-3xl mb-3" style="color:var(--po-ink-3);"></i>
        <p class="text-sm" style="color:var(--po-ink-2);">${html}</p></div>`;
}

function loadingState() {
    return `<p class="text-sm" style="color:var(--po-ink-2);"><i class="fa-solid fa-spinner fa-spin"></i> Yükleniyor…</p>`;
}

