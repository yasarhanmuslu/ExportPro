// offerLabels.js — Fiyat Teklifi modülünün dil (EN/TR) sözlüğü.
//
// Teklif kalemleri ürün kartından (urunler) doldurulur. Kart değerleri Türkçe
// olduğundan İngilizce teklifte tür / seri / renk / delik çevrilir. Çeviri yalnızca
// İLK doldurmada yapılır; hücreler teklif içinde serbestçe düzenlenebilir ve
// ürün kartına geri yazılmaz.

import { resolveProductHole, holeLabel } from './proformaPdf.js';

export const SELLER = {
    name: 'IDEVIT SERAMIK SAN. VE TIC. A.S.',
    address: ['Sifa Mah. Comlek Sok. No:5', '34950 Tuzla, Istanbul / TURKIYE'],
    phone: '+90 216 423 47 12',
    web: 'www.idevit.com.tr',
};

// Fiyat Robotu (price_list) liste kolonları ve teklifte yazılan liste adı.
// GBP 14.11.2026'da kaldırıldı (patron: kullanılmıyor).
export const OFFER_PRICE_LISTS = {
    EUR: { field: 'list_price_eur', label: '2022-3 EURO' },
    USD: { field: 'list_price_usd', label: '2022-3 USD' },
    TRY: { field: 'list_price_tl',  label: '2026 TL' },
};
export const OFFER_CURRENCIES = ['EUR', 'USD', 'TRY'];

export const CURRENCY_SYMBOL = { EUR: '€', USD: '$', TRY: 'TL', GBP: '£' };

// Tanım hücresinde vurgu için kullanılabilen renkler (kullanıcının Excel şablonundaki tonlar).
export const DESC_COLORS = [
    { hex: 'FF0000', label: 'Kırmızı' },
    { hex: 'C00000', label: 'Koyu kırmızı' },
    { hex: '0070C0', label: 'Mavi' },
    { hex: '00B050', label: 'Yeşil' },
];
export const DESC_SIZES = [5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 10];
export const DEFAULT_DESC_SIZE = 6;   // şablonun 9 pt'si × %66 baskı ölçeği

// ── Çıktı etiketleri ─────────────────────────────────────────────
export const LABELS = {
    en: {
        titles: { proforma: 'PROFORMA INVOICE', offer: 'PRICE OFFER' },
        fileWord: 'Price Offer',
        no:   { proforma: 'PI NO',   offer: 'OFFER NO' },
        date: { proforma: 'PI DATE', offer: 'OFFER DATE' },
        revised: 'REVISED',
        revisedNo: { proforma: 'Revised Proforma', offer: 'Revised Offer' },
        revisedDate: 'Revised Date',
        validity: 'VALIDITY PERIOD',
        priceList: 'PRICE LIST',
        currency: 'CURRENCY',
        sellerCaption: 'SELLER',
        buyerCaption: 'BUYER',
        seller: { company: 'Company', address: 'Address', phone: 'Phone', web: 'Web' },
        buyer: { company: 'Buyer', address: 'Address', attention: 'Attention', phone: 'Phone', mobile: 'Mobile', email: 'E-Mail', web: 'Web' },
        cols: {
            picture: 'PICTURE', type: 'PRODUCT TYPE', serie: 'SERIE NAME', code: 'PRODUCT CODE',
            description: 'DESCRIPTION', colour: 'COLOUR', hole: 'HOLE', qty: 'QUANTITY',
            net: 'NET PRICE', pallet: 'PALLET QTY',
        },
        qtyText: '1 pcs.',
        descTitle: 'DESCRIPTION',
        paymentTitle: 'PAYMENT TERMS:',
        notesTitle: 'GENERAL NOTES:',
        terms: { origin: 'ORIGIN OF THE GOODS', delivery: 'DELIVERY TERMS', hs_code: 'HS CODE', goods: 'DESCRIPTION OF GOODS' },
        page: (i, n) => `Page ${i} / ${n}`,
        fileWordProforma: 'Proforma Inv.',
        // Proforma (PAFFONI 2026-05 v.3 şablonu)
        pf: {
            cols: { qty: 'QUANTITY', pallets: 'PALLETS', net: 'NET PRICE', amount: 'AMOUNT', list: 'LIST PRICE', discount: 'DISCOUNT %' },
            pcs: 'pcs.',
            total: 'TOTAL',
            costs: { freight: 'Freight', insurance: 'Insurance', other_costs: 'Other Costs', other_discounts: 'Other Discounts' },
            totalQty: 'TOTAL QTY', totalPallet: 'TOTAL PALLET', netWeight: 'NET WEIGHT', grossWeight: 'GROSS WEIGHT', transport: 'TRANSPORT MODE',
            unitPcs: 'Pcs.', unitPallets: 'Pallets', unitKgs: 'Kgs.',
            bank: { code: 'CODE', company: 'COMPANY NAME', bank: 'BANK NAME', branch: 'BRANCH', currency: 'CURRENCY', account: 'ACCOUNT NO', iban: 'IBAN', swift: 'SWIFT' },
            payment: 'PAYMENT TERMS',
            legal: 'LEGAL NOTICEMENTS',
            special: 'SPECIAL INSTRUCTIONS',
            sellerInfo: 'SELLER INFORMATION',
            buyerConfirm: 'BUYER CONFIRMATION',
            signHere: 'PLS SIGN & STAMP HERE',
        },
    },
    tr: {
        titles: { proforma: 'PROFORMA FATURA', offer: 'FİYAT TEKLİFİ' },
        fileWord: 'Fiyat Teklifi',
        no:   { proforma: 'PROFORMA NO',    offer: 'TEKLİF NO' },
        date: { proforma: 'PROFORMA TARİHİ', offer: 'TEKLİF TARİHİ' },
        revised: 'REVİZE',
        revisedNo: { proforma: 'Revize Proforma', offer: 'Revize Teklif' },
        revisedDate: 'Revize Tarihi',
        validity: 'GEÇERLİLİK SÜRESİ',
        priceList: 'FİYAT LİSTESİ',
        currency: 'PARA BİRİMİ',
        sellerCaption: 'SATICI',
        buyerCaption: 'ALICI',
        seller: { company: 'Firma', address: 'Adres', phone: 'Telefon', web: 'Web' },
        buyer: { company: 'Alıcı', address: 'Adres', attention: 'Yetkili', phone: 'Telefon', mobile: 'Cep', email: 'E-Posta', web: 'Web' },
        cols: {
            picture: 'GÖRSEL', type: 'ÜRÜN TÜRÜ', serie: 'SERİ', code: 'ÜRÜN KODU',
            description: 'TANIM', colour: 'RENK', hole: 'FONKSİYON', qty: 'MİKTAR',
            net: 'NET FİYAT', pallet: 'PALET ADEDİ',
        },
        qtyText: '1 adet',
        descTitle: 'AÇIKLAMA',
        paymentTitle: 'ÖDEME KOŞULLARI:',
        notesTitle: 'GENEL NOTLAR:',
        terms: { origin: 'MALIN MENŞEİ', delivery: 'TESLİM ŞEKLİ', hs_code: 'GTİP', goods: 'MALIN TANIMI' },
        page: (i, n) => `Sayfa ${i} / ${n}`,
        fileWordProforma: 'Proforma Fatura',
        pf: {
            cols: { qty: 'MİKTAR', pallets: 'PALET', net: 'NET FİYAT', amount: 'TUTAR', list: 'LİSTE FİYATI', discount: 'İSKONTO %' },
            pcs: 'adet',
            total: 'TOPLAM',
            costs: { freight: 'Navlun', insurance: 'Sigorta', other_costs: 'Diğer Masraflar', other_discounts: 'Diğer İndirimler' },
            totalQty: 'TOPLAM MİKTAR', totalPallet: 'TOPLAM PALET', netWeight: 'NET AĞIRLIK', grossWeight: 'BRÜT AĞIRLIK', transport: 'TAŞIMA ŞEKLİ',
            unitPcs: 'Adet', unitPallets: 'Palet', unitKgs: 'Kg.',
            bank: { code: 'KOD', company: 'FİRMA ADI', bank: 'BANKA ADI', branch: 'ŞUBE', currency: 'PARA BİRİMİ', account: 'HESAP NO', iban: 'IBAN', swift: 'SWIFT' },
            payment: 'ÖDEME KOŞULLARI',
            legal: 'YASAL BİLDİRİMLER',
            special: 'ÖZEL TALİMATLAR',
            sellerInfo: 'SATICI BİLGİLERİ',
            buyerConfirm: 'ALICI ONAYI',
            signHere: 'LÜTFEN İMZALAYIP KAŞELEYİNİZ',
        },
    },
};

// ── Zengin tanım (renkli / kalın parçalar) ───────────────────────
// item.desc_runs = [{ t: 'metin', b: true|false, c: 'C00000'|null }, …]
// Boşsa düz item.description kullanılır.
export function descRuns(item) {
    const runs = Array.isArray(item?.desc_runs) ? item.desc_runs.filter(r => r && r.t) : [];
    return runs.length ? runs : [{ t: item?.description || '', b: false, c: null }];
}
export function runsToText(runs) { return (runs || []).map(r => r.t).join(''); }

// ── Alt kısım standart metinleri (varsayılan) ────────────────────
// Kullanıcı modülde "Varsayılan yap" ile kendi metnini kaydedebilir
// (price_offer_defaults); bu sabitler yalnızca ilk açılış için.
export const DEFAULT_TERMS = {
    en: {
        origin:   'TURKIYE',
        delivery: 'EX-WORKS / ISTANBUL',
        hs_code:  '691090000000',
        goods:    'CERAMIC SANITARY WARE\nTHE GOODS ARE OF FIRST QUALITY',
        payment:  '100% T/T Payment by bank\n30% Prepayment when the order is confirmed\n70% Before Shipment',
        notes:    'Pallets are stackable\nAll Prices are Exworks delivery based\nPacking is carton boxed and palletized\nCarton boxes are "IDEVIT" printed and custom stickers on boxes',
        // Yalnızca proformada kullanılanlar
        legal:    'HEREBY WE CONFIRM THAT ALL INFORMATION CONTAINED IN THE PROFORMA IS TRUE AND CORRECT.\n'
                + 'ANY DISPUTE REPUDIATION OF THE GOODS OR ANY OTHER REASON MUST BE NOTIFIED TO IDEVIT SERAMIK SAN. VE TIC. A.S. IN 7 WORKING DAYS AFTER THE GOODS HAVE BEEN RECEIVED.\n'
                + 'THE GOODS DELIVERED SHALL REMAIN PROPERTY OF IDEVIT SERAMIK SAN. VE TIC. A.S. UNTIL THE PROFORMA AMOUNT HAS BEEN FULLY PAID.\n'
                + 'ANY CHANGES IN SHIPPING COST OR INSURANCE RATES ARE FOR BUYER ACCOUNT.\n'
                + 'WE WOULD LIKE TO INFORM YOU THAT, UNLESS WE HAVE CONFIRMED WE CAN NOT START FOR THE PREPARATION OF YOUR ORDER.',
        seller_name:  'YAŞARHAN MUSLU',
        seller_title: 'EXPORT SALES & MARKETING AREA MANAGER',
    },
    tr: {
        origin:   'TÜRKİYE',
        delivery: 'EX-WORKS / İSTANBUL',
        hs_code:  '691090000000',
        goods:    'SERAMİK VİTRİFİYE ÜRÜNLER\nÜRÜNLER BİRİNCİ KALİTEDİR',
        payment:  '%100 Banka havalesi (T/T)\nSipariş onayında %30 peşin\nSevkiyat öncesi %70',
        notes:    'Paletler istiflenebilir\nTüm fiyatlar Ex-Works teslim esaslıdır\nAmbalaj kolili ve paletlidir\nKolilerde "IDEVIT" baskısı ve özel etiket bulunur',
        legal:    'BU PROFORMADAKİ TÜM BİLGİLERİN DOĞRU VE EKSİKSİZ OLDUĞUNU BEYAN EDERİZ.\n'
                + 'MALLARA İLİŞKİN HER TÜRLÜ İTİRAZ VEYA RET, MALLARIN TESLİM ALINMASINDAN İTİBAREN 7 İŞ GÜNÜ İÇİNDE IDEVIT SERAMİK SAN. VE TİC. A.Ş.\'YE BİLDİRİLMELİDİR.\n'
                + 'TESLİM EDİLEN MALLAR, PROFORMA BEDELİ TAMAMEN ÖDENENE KADAR IDEVIT SERAMİK SAN. VE TİC. A.Ş.\'NİN MÜLKİYETİNDE KALIR.\n'
                + 'NAVLUN VEYA SİGORTA BEDELLERİNDEKİ DEĞİŞİKLİKLER ALICIYA AİTTİR.\n'
                + 'ONAYINIZ OLMADAN SİPARİŞİNİZİN HAZIRLIĞINA BAŞLAYAMAYACAĞIMIZI BİLGİNİZE SUNARIZ.',
        seller_name:  'YAŞARHAN MUSLU',
        seller_title: 'İHRACAT SATIŞ VE PAZARLAMA BÖLGE MÜDÜRÜ',
    },
};

// Excel şablonundaki (D397) taşıma şekli listesi.
export const TRANSPORT_MODES = ['TRUCK', 'CONTAINER', '20" DC CONTAINER', '40" DC CONTAINER', '40" HC CONTAINER', 'AIR', 'TRAIN'];

// "Teklif Amacı" (PI NO yanındaki sarı not) için hazır öneriler; geçmiş tekliflerde
// yazılanlar da listeye eklenir.
export function headerNotePresets(year = new Date().getFullYear()) {
    return [`UNICERA ${year} PRICE OFFER`, 'VISIT OFFER', `${year} PRICE OFFER`, 'SPECIAL PRICE OFFER'];
}

// ── Proforma hesapları ───────────────────────────────────────────
// Palet = adet / palet başı adet (Excel: =J/W). Küsurat kalır (karışık palet).
export function itemPallets(it) {
    const q = Number(it?.qty), per = Number(it?.pallet_qty);
    return isFinite(q) && q > 0 && isFinite(per) && per > 0 ? q / per : null;
}
export function itemAmount(it) {
    const q = Number(it?.qty), n = Number(it?.net_price);
    return isFinite(q) && isFinite(n) && it?.net_price !== null && it?.net_price !== '' ? Math.round(q * n * 100) / 100 : 0;
}
// Brüt ağırlığı ürün kartında olmayan kalem için tahmin: net + %10. 09.12.2026 patron:
// "genelde net ile brüt arasında yaklaşık %10 fark var" — geçmiş proformalardaki
// 12.701 satırın medyanı da 1,12. Ürün kartına YAZILMAZ, yalnızca hesapta kullanılır.
export const GROSS_ESTIMATE_RATIO = 1.10;
// Kalemin birim brüt kg'ı: ürün kartındaki değer, yoksa net + %10 (estimated: true).
export function itemGrossKg(it) {
    const g = Number(it?.gross_kg), n = Number(it?.net_kg);
    if (g > 0) return { kg: g, estimated: false };
    if (n > 0) return { kg: Math.round(n * GROSS_ESTIMATE_RATIO * 100) / 100, estimated: true };
    return { kg: null, estimated: false };
}

export function proformaTotals(offer) {
    const items = offer.items || [];
    const pf = offer.proforma || {};
    const c = pf.costs || {};
    const num = v => (isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : 0);
    let qty = 0, pallets = 0, amount = 0, net = 0, gross = 0, missingKg = 0, missingGrossKg = 0, estGrossKg = 0, missingPallet = 0;
    items.forEach(it => {
        const q = num(it.qty);
        qty += q;
        const p = itemPallets(it);
        if (p != null) pallets += p; else if (q > 0) missingPallet++;
        amount += itemAmount(it);
        if (q > 0) {
            if (Number(it.net_kg) > 0) net += q * Number(it.net_kg); else missingKg++;
            const g = itemGrossKg(it);
            if (g.kg != null) { gross += q * g.kg; if (g.estimated) estGrossKg++; } else missingGrossKg++;
        }
    });
    amount = Math.round(amount * 100) / 100;
    const extra = num(c.freight) + num(c.insurance) + num(c.other_costs) - num(c.other_discounts);
    const lg = pf.logistics || {};
    const has = v => v != null && v !== '';
    // Elle yazılan değer varsa o kalemlerin eksikliği önemsizdir.
    if (has(lg.net_override)) missingKg = 0;
    if (has(lg.gross_override)) { missingGrossKg = 0; estGrossKg = 0; }
    return {
        qty, pallets: Math.round(pallets * 100) / 100, amount,
        grand: Math.round((amount + extra) * 100) / 100,
        net: lg.net_override != null && lg.net_override !== '' ? Number(lg.net_override) : Math.round(net * 100) / 100,
        gross: lg.gross_override != null && lg.gross_override !== '' ? Number(lg.gross_override) : Math.round(gross * 100) / 100,
        missingKg, missingGrossKg, estGrossKg, missingPallet,
    };
}

export function formatNumber(v, digits = 2) {
    const n = Number(v);
    if (!isFinite(n)) return '';
    return n.toLocaleString('tr-TR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
// Toplam palet: tam sayıysa "53", değilse "52,75" (şablondaki gibi)
export function formatPalletTotal(v) {
    const n = Number(v) || 0;
    return Number.isInteger(Math.round(n * 100) / 100) ? String(Math.round(n)) : formatNumber(n, 2);
}

// ── Ürün kartı → teklif hücresi çevirileri ───────────────────────
const TURU_EN = {
    'Klozet': 'WC', 'Lavabo': 'Basin', 'Bide': 'Bidet', 'Rezervuar': 'Cistern',
    'Kapak': 'Seat Cover', 'Kolon Ayak': 'Pedestal Full', 'Yarım Ayak': 'Pedestal Half',
    'Sifon': 'Siphon', 'İç Takım': 'Flushing Mechanism', 'Montaj Malzemesi': 'Installation Kit',
    'Panel': 'Panel', 'Ayak Yıkama': 'Foot Wash', 'Set': 'Set', 'Gömme Rezervuar': 'Concealed Cistern',
    'Aksesuar': 'Accessory', 'Aksesuarlar': 'Accessory', 'Helataşı': 'Squat Pan',
    'Pisuar': 'Urinal', 'Ara Bölme': 'Urinal Divider',
};

// Ürün grubu ürünün montaj biçimini anlatıyorsa türe eklenir ("WC WH", "Basin Furniture").
// Seri adı olan gruplar (Afacan, Vega …) burada yok — onlar SERİ sütununda.
const GRUBU_EN = {
    'Asma': 'WH', 'Duvara Sıfır': 'BTW', 'Monoblok': 'Close Coupled', 'Tek Parça': 'One Piece',
    'Tezgah Üstü': 'Countertop', 'Tezgah Altı': 'Undercounter', 'Dolap Uyumlu': 'Furniture',
    'Lavabo': 'Wall Mounted',
};
const GRUBU_TR_SUFFIX = new Set(Object.keys(GRUBU_EN));

// Setlerde grup, setin ana parçasını söyler ("Klozet", "Asma").
const SET_GRUBU_EN = { 'Klozet': 'WC', 'Asma': 'WC WH', 'Duvara Sıfır': 'WC BTW', 'Monoblok': 'WC Close Coupled' };

// Seri alanında özel ad yerine Türkçe kelime duran değerler. Özel adlar (Vega, Gökkuşağı …)
// çevrilmez, yalnızca Türkçe harfleri sadeleştirilir ("Gokkusagi").
const SERI_EN = {
    'Bedensel Engelli': 'Disabled', 'Tezgah Üstü': 'Countertop', 'Tek Parça': 'One Piece',
    'Pisuarlar': 'Urinals', 'Kapak': 'Seat Cover', 'İç Takım': 'Flushing Mechanism',
    'Montaj Malzemesi': 'Installation Kit', 'Gömme Rezervuar': 'Concealed Cistern',
    'Ayak Yıkama': 'Foot Wash', 'Aksesuar': 'Accessory', 'Helataşı': 'Squat Pan',
};

const RENK_EN = {
    'Beyaz': 'White', 'Siyah': 'Black', 'Dekorlu': 'Decor',
    'Mat Beyaz': 'Matt White', 'Mat Siyah': 'Matt Black', 'Mat Gri': 'Matt Grey',
    'Altın Kaplama': 'Gold Plated', 'Platin Kaplama': 'Platinum Plated',
    'Altın Dekor': 'Gold Decor', 'Platin Dekor': 'Platinum Decor',
    'Mat Krom': 'Matt Chrome', 'Parlak Krom': 'Bright Chrome',
};

// İngilizce çıktıda Türkçe harfleri sadeleştir (DIDA/PAFFONI şablonlarında "Gokkusagi").
export function asciiFold(s) {
    return String(s || '')
        .replace(/ğ/g, 'g').replace(/Ğ/g, 'G').replace(/ü/g, 'u').replace(/Ü/g, 'U')
        .replace(/ş/g, 's').replace(/Ş/g, 'S').replace(/ı/g, 'i').replace(/İ/g, 'I')
        .replace(/ö/g, 'o').replace(/Ö/g, 'O').replace(/ç/g, 'c').replace(/Ç/g, 'C');
}

function productTypeLabel(p, lang) {
    const turu  = (p.urun_turu  || '').trim();
    const grubu = (p.urun_grubu || '').trim();
    if (lang === 'tr') {
        if (turu === 'Set') return grubu ? `Set (${grubu})` : 'Set';
        return GRUBU_TR_SUFFIX.has(grubu) && grubu !== turu ? `${turu} ${grubu}`.trim() : turu;
    }
    if (turu === 'Set') return SET_GRUBU_EN[grubu] || 'Set';
    const base = TURU_EN[turu] || asciiFold(turu);
    const suffix = grubu !== turu ? GRUBU_EN[grubu] : null;
    return suffix ? `${base} ${suffix}` : base;
}

function holeText(p, lang) {
    const hole = resolveProductHole(p);
    if (!hole) return '-';
    if (lang === 'tr') return holeLabel(hole);
    const what = hole.kind === 'taharet' ? 'Bidet Hole' : 'Mixer Hole';
    return `${hole.hasHole ? 'With' : 'Without'} ${what}`;
}

// Ürün kartından bir teklif kalemi üretir (fiyat alanları çağıran tarafta).
export function itemFromProduct(p, lang) {
    const seri = (p.seri_adi || '').trim();
    const renk = (p.renk || '').trim();
    return {
        product_id:  p.id,
        image_path:  p.resim_path || null,
        code:        p.stok_kodu || '',
        type:        productTypeLabel(p, lang),
        serie:       lang === 'tr' ? seri : (SERI_EN[seri] || asciiFold(seri)),
        description: lang === 'tr' ? (p.stok_adi_1 || p.stok_adi_2 || '') : (p.stok_adi_2 || asciiFold(p.stok_adi_1 || '')),
        colour:      lang === 'tr' ? renk : (RENK_EN[renk] || asciiFold(renk)),
        hole:        holeText(p, lang),
        pallet_qty:  p.palet_adedi ?? null,
        // Proforma ağırlık hesabı için birim ağırlıklar (ürün kartından; çıktıda görünmez)
        net_kg:      p.agirlik_net ?? null,
        gross_kg:    p.agirlik_brut ?? null,
    };
}

// ── Biçimlendirme ────────────────────────────────────────────────
export function formatPrice(value, currency) {
    const n = Number(value);
    if (!isFinite(n) || value === null || value === '') return '';
    const s = n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${s} ${CURRENCY_SYMBOL[currency] || currency}`;
}

export function formatDate(iso) {
    if (!iso) return '';
    const [y, m, d] = String(iso).slice(0, 10).split('-');
    return d && m && y ? `${d}.${m}.${y}` : String(iso);
}

// "DIDA Price Offer (€) 29.07.2026 v.2" — kullanıcının mevcut dosya adı düzeni.
// Proforma: "PAFFONI 2026-05 Proforma Inv. 11.11.2026 v.3"
export function offerFileBase(offer) {
    const L = LABELS[offer.language] || LABELS.en;
    const who = (offer.short_name || offer.buyer?.company || 'Offer').trim();
    const sym = CURRENCY_SYMBOL[offer.currency] || offer.currency;
    const date = formatDate(offer.revision > 1 && offer.revision_date ? offer.revision_date : offer.offer_date);
    const rev = offer.revision > 1 ? ` v.${offer.revision}` : '';
    const base = offer.doc_type === 'proforma'
        ? `${who} ${offer.offer_no || ''} ${L.fileWordProforma} ${date}${rev}`
        : `${who} ${L.fileWord} (${sym}) ${date}${rev}`;
    return base.replace(/\s+/g, ' ').replace(/[\\/:*?"<>|]+/g, '-');
}
