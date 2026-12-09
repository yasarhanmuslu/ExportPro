// offerExport.js — Fiyat Teklifi PDF (jsPDF + autoTable) ve Excel (ExcelJS) çıktısı.
//
// Tasarım v.4 (14.11.2026) — patronun kendi şablonunun ("Desktop\2) Teklif.pdf",
// kaynağı "SİPARİŞLER\2) Teklif.xlsx") BİREBİR karşılığı. Ölçüler o PDF'ten alındı.
// Önceki denemeler reddedildi:
//   v1 kaba kopya ("çok basit"), v2 kartlı/panelli ("karışık", 5 ürün sığmıyor),
//   v3 düzenli ama TANIM sütunu ~42 mm → metin dar sütunda 5–6 satıra yığılıyordu.
// v.4'ün esası: TANIM sütunu geniş (~57 mm), satırlar kompakt (~10 mm), her şey kalın.
//
// Düzen (yukarıdan aşağı):
//   çerçeveli üst blok: [logo + satıcı kutusu] ………… [alıcı kutusu: Buyer/Address/…/Web]
//   çerçeveli başlık şeridi: P R O F O R M A   I N V O I C E
//   PI NO / PI DATE / VALIDITY PERIOD / PRICE LIST bloğu + yanında sarı not satırları
//   ürün tablosu (başlık altı ve tablo sonu kalın çizgi, sonda boş kapanış şeridi)
//   DESCRIPTION | PAYMENT TERMS | kartvizit, altta GENERAL NOTES
//   sayfa altı: form kodu … Page n / N
//
// Tanım hücresi zengin metindir (item.desc_runs: kalın / renkli parçalar); punto ve
// "tümü kalın" teklif bazında (options.desc_size, options.desc_bold).
//
// Sayfanın HTML'inde şu CDN'ler yüklü olmalı:
//   jspdf@2.5.1 (window.jspdf), jspdf-autotable@3.8.2, exceljs@4.4.0 (window.ExcelJS)
// jsPDF'in Helvetica'sı Türkçe harfleri basamadığı için Arimo (Arial ölçülerinde) gömülür.

import {
    LABELS, SELLER, CURRENCY_SYMBOL, DEFAULT_DESC_SIZE,
    descRuns, formatPrice, formatDate, offerFileBase,
} from './offerLabels.js';

const FONT_URLS = {
    normal: 'https://cdn.jsdelivr.net/npm/@expo-google-fonts/arimo@0.2.3/Arimo_400Regular.ttf',
    bold:   'https://cdn.jsdelivr.net/npm/@expo-google-fonts/arimo@0.2.3/Arimo_700Bold.ttf',
};
const LOGO_URL = new URL('../assets/img/idevit-logo.png', import.meta.url).href;
const CARD_URL = new URL('../assets/img/idevit-imza-karti.png', import.meta.url).href;

// Şablon renkleri
const C = {
    ink:   [0, 0, 0],
    grey:  [242, 242, 242],
    blue:  [0, 112, 192],
    red:   [192, 0, 0],
    amber: [255, 255, 153],
};
const hexToRgb = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));

// ── Ortak yardımcılar ────────────────────────────────────────────
let fontCache = null;
async function loadFonts() {
    if (fontCache) return fontCache;
    const toB64 = buf => {
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(bin);
    };
    const [n, b] = await Promise.all([FONT_URLS.normal, FONT_URLS.bold].map(async u => {
        const r = await fetch(u);
        if (!r.ok) throw new Error('Yazı tipi indirilemedi (' + r.status + ')');
        return toB64(await r.arrayBuffer());
    }));
    fontCache = { normal: n, bold: b };
    return fontCache;
}

function decodeImage(url) {
    return new Promise((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Görsel yüklenemedi: ' + String(url).slice(0, 80)));
        el.src = url;
    });
}

// Ürün fotoğraflarının kenarındaki düz arka planı (beyaz/gri) bulur: köşelerin ortalama
// rengine yakın olmayan ilk/son satır ve sütun. 08.12.2026: patron görsel hücresindeki
// boşluktan şikâyet etti — boşluğun bir kısmı fotoğrafın kendi kenar payıydı.
function contentBox(img) {
    const W = img.naturalWidth, H = img.naturalHeight;
    const k = Math.min(1, 400 / Math.max(W, H));
    const aw = Math.max(1, Math.round(W * k)), ah = Math.max(1, Math.round(H * k));
    const cv = document.createElement('canvas');
    cv.width = aw; cv.height = ah;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0, aw, ah);
    let data;
    try { data = cx.getImageData(0, 0, aw, ah).data; } catch { return { sx: 0, sy: 0, sw: W, sh: H, bg: null }; }
    const px = (x, y) => { const i = (y * aw + x) * 4; return [data[i], data[i + 1], data[i + 2], data[i + 3]]; };
    const corners = [px(0, 0), px(aw - 1, 0), px(0, ah - 1), px(aw - 1, ah - 1)];
    const bg = [0, 1, 2].map(ch => corners.reduce((s, p) => s + p[ch], 0) / 4);
    const TOL = 24;
    const isBg = (x, y) => {
        const p = px(x, y);
        if (p[3] < 16) return true;
        return Math.abs(p[0] - bg[0]) <= TOL && Math.abs(p[1] - bg[1]) <= TOL && Math.abs(p[2] - bg[2]) <= TOL;
    };
    let x0 = aw, y0 = ah, x1 = -1, y1 = -1;
    for (let y = 0; y < ah; y++) for (let x = 0; x < aw; x++) {
        if (isBg(x, y)) continue;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const bgRgb = bg.map(Math.round);
    if (x1 < 0 || (x1 - x0) < aw * 0.15 || (y1 - y0) < ah * 0.15) return { sx: 0, sy: 0, sw: W, sh: H, bg: bgRgb };
    return { sx: x0 / k, sy: y0 / k, sw: (x1 - x0 + 1) / k, sh: (y1 - y0 + 1) / k, bg: bgRgb };
}

// URL → { dataUrl, w, h }. Görseller tuvale çizilerek küçültülür (dosya boyutu küçük kalsın).
// analyze: true → fotoğraf KIRPILMAZ; ürünün kapladığı alan (box, çıktı pikseli) ve zemin
// rengi (bg) da döner — hücreye yerleştirmeyi cellCrop() bunlarla yapar.
export async function loadImageData(url, { maxPx = 320, format = 'image/jpeg', analyze = false } = {}) {
    const img = await decodeImage(url);
    const W = img.naturalWidth, H = img.naturalHeight;
    const scale = Math.min(1, maxPx / Math.max(W, H));
    const w = Math.max(1, Math.round(W * scale));
    const h = Math.max(1, Math.round(H * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const c = canvas.getContext('2d');
    if (format === 'image/jpeg') { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); }
    c.drawImage(img, 0, 0, w, h);
    const out = { dataUrl: canvas.toDataURL(format, 0.9), w, h };
    if (analyze) {
        const b = contentBox(img);
        out.box = { sx: b.sx * scale, sy: b.sy * scale, sw: b.sw * scale, sh: b.sh * scale };
        out.bg = b.bg || [255, 255, 255];
    }
    return out;
}

// Ürün görselini hücreyi TAMAMEN dolduracak şekilde yerleştirme (09.12.2026, patron:
// "Ürün Kartları'ndaki gibi resim tüm hücreyi doldursun"). Fotoğrafın hücre oranındaki
// bir penceresi seçilir:
//  • Ürün sığıyorsa: fotoğrafın içinde kalan en büyük pencere (Ürün Kartları'ndaki kare
//    önizleme gibi fotoğraf hücreyi kaplar), ürünün ortasına kaydırılır.
//  • Ürün sığmıyorsa (ör. uzun pisuar, geniş hücre): ürünü KESMEYEN en küçük pencere;
//    fotoğrafın dışına taşan kısım fotoğrafın kendi zemin rengiyle (bg) boyanır.
// Dönüş: görsel pikselinde { sx, sy, sw, sh } (fotoğraf dışına taşabilir).
export function cellCrop(img, cellW, cellH) {
    const W = img.w, H = img.h, A = cellW / cellH;
    const b = img.box || { sx: 0, sy: 0, sw: W, sh: H };
    const m = Math.max(b.sw, b.sh) * 0.04;                  // ürünün çevresinde ince pay
    const bw = Math.min(b.sw + 2 * m, img.box ? Infinity : W), bh = Math.min(b.sh + 2 * m, img.box ? Infinity : H);
    const cx = b.sx + b.sw / 2, cy = b.sy + b.sh / 2;
    let cw, ch;
    if (W / H > A) { ch = H; cw = H * A; } else { cw = W; ch = W / A; }
    if (cw < bw - 0.5 || ch < bh - 0.5) {
        if (bw / bh > A) { cw = bw; ch = bw / A; } else { ch = bh; cw = bh * A; }
    }
    const place = (c, size, full) => (size <= full ? Math.min(Math.max(c - size / 2, 0), full - size) : c - size / 2);
    return { sx: place(cx, cw, W), sy: place(cy, ch, H), sw: cw, sh: ch };
}

const cropOverflows = (img, k) => k.sx < -0.5 || k.sy < -0.5 || k.sx + k.sw > img.w + 0.5 || k.sy + k.sh > img.h + 0.5;

// Excel için: görsel hücre oranında, hücreyi dolduran bir PNG'ye çizilir (bkz. cellCrop).
// Görsel hücrenin İKİ köşesine bağlanır (twoCell) — piksel ofsetine dayanmadığından
// Excel 2010 dahil her sürümde aynı yerde durur. Kenarda 1 px saydam pay: hücre çizgisi görünsün.
export async function cropImageToBox(img, boxW, boxH, insetPx = 1) {
    const el = await decodeImage(img.dataUrl);
    const S = 3;                                    // çözünürlük çarpanı (baskıda net görünsün)
    const cw = Math.max(1, Math.round(boxW * S)), ch = Math.max(1, Math.round(boxH * S));
    const cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    const c = cv.getContext('2d');
    const ix = insetPx * S, iw = cw - 2 * ix, ih = ch - 2 * ix;
    const k = cellCrop(img, iw, ih);
    const s = iw / k.sw;
    c.save();
    c.beginPath(); c.rect(ix, ix, iw, ih); c.clip();
    c.fillStyle = `rgb(${(img.bg || [255, 255, 255]).join(',')})`;
    c.fillRect(ix, ix, iw, ih);
    c.drawImage(el, ix - k.sx * s, ix - k.sy * s, img.w * s, img.h * s);
    c.restore();
    return cv.toDataURL('image/png');
}

// Logo/kartvizit: yalnızca BAŞARILI yüklemeler önbelleğe alınır.
const brandCache = {};
async function loadBrand(key, url, maxPx) {
    if (brandCache[key]) return brandCache[key];
    try {
        brandCache[key] = await loadImageData(url, { maxPx, format: 'image/png' });
        return brandCache[key];
    } catch (err) {
        console.warn(err.message);
        return null;
    }
}

function fit(imgW, imgH, boxW, boxH) {
    const s = Math.min(boxW / imgW, boxH / imgH);
    return { w: imgW * s, h: imgH * s };
}

const L_ = offer => LABELS[offer.language] || LABELS.en;
const titleKind = offer => (offer.doc_type !== 'proforma' && offer.options?.title_kind === 'offer' ? 'offer' : 'proforma');
const splitLines = s => String(s || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
const descSize = offer => Number(offer.options?.desc_size) || DEFAULT_DESC_SIZE;
const descBold = offer => offer.options?.desc_bold !== false;

// Şablon sütunları — genişlikler DOĞRUDAN "SİPARİŞLER\2) Teklif.xlsx" sütun genişliklerinden:
// Excel piksel = 7·genişlik + 5; B..M toplamı 1130 px → 198 mm (Excel'in "sayfaya sığdır"
// küçültmesiyle aynı oran, ≈ %66). Puntolar da aynı oranla küçültülür (XL_PT), böylece
// metin Excel'de nasıl sığıyorsa PDF'te de öyle sığar. xlW = Excel çıktısındaki genişlik.
const XL_PX = w => 7 * w + 5;
const PX_TO_MM = 198 / 1130;
const xlMM = (...ws) => ws.reduce((n, w) => n + XL_PX(w), 0) * PX_TO_MM;
const XL_PT = pt => Math.round(pt * 0.662 * 10) / 10;   // Excel puntosu → PDF puntosu
function visibleColumns(offer) {
    const L = L_(offer).cols;
    const o = offer.options || {};
    return [
        // 08.12.2026: 16,2 → 12,5 (≈21,6 → 16,2 mm). 10 mm'lik satırda yatay ürün görseli
        // sütunun yarısını boş bırakıyordu; kazanılan genişlik TANIM'a geçer.
        { key: 'picture',     label: L.picture,     pdfW: xlMM(12.5),      xlW: 12.5 },
        o.show_type  !== false && { key: 'type',  label: L.type,  pdfW: xlMM(11.3), xlW: 11.3 },  // D
        o.show_serie !== false && { key: 'serie', label: L.serie, pdfW: xlMM(9.9),  xlW: 9.9 },   // E
        { key: 'code',        label: L.code,        pdfW: xlMM(24.0),      xlW: 24 },            // F
        { key: 'description', label: L.description, pdfW: 'auto',          xlW: 48.6 },          // G
        { key: 'colour',      label: L.colour,      pdfW: xlMM(9.9),       xlW: 9.9 },           // H
        { key: 'hole',        label: L.hole,        pdfW: xlMM(9.0),       xlW: 9 },             // I
        o.show_qty   !== false && { key: 'qty',   label: L.qty,   pdfW: xlMM(4.3, 4.6), xlW: 8.9 }, // J + K
        { key: 'net',         label: L.net,         pdfW: xlMM(7.9),       xlW: 7.9 },           // L
        { key: 'pallet',      label: L.pallet,      pdfW: xlMM(7.9),       xlW: 7.9 },           // M
    ].filter(Boolean);
}

function cellText(item, key, offer) {
    switch (key) {
        case 'picture':
        case 'description': return '';
        case 'qty':    return L_(offer).qtyText;
        case 'net':    return formatPrice(item.net_price, offer.currency);
        case 'pallet': return item.pallet_qty == null || item.pallet_qty === '' ? '-' : String(item.pallet_qty);
        case 'hole':   return (item.hole || '').trim() || '-';
        default:       return (item[key] ?? '').toString();
    }
}

function buyerRows(offer) {
    const L = L_(offer).buyer;
    const b = offer.buyer || {};
    return ['company', 'address', 'attention', 'phone', 'mobile', 'email', 'web']
        .map(k => ({ label: L[k], value: (b[k] || '').replace(/\s*\n\s*/g, ', ') }));
}

function infoRows(offer) {
    const L = L_(offer);
    const k = titleKind(offer);
    return [
        { label: L.no[k],     value: offer.offer_no || '-' },
        { label: L.date[k],   value: formatDate(offer.offer_date) || '-' },
        { label: L.validity,  value: offer.validity || '-' },
        { label: L.priceList, value: offer.price_list || '-' },
    ];
}

// PI bloğunun yanındaki sarı satırlar: serbest not + revize bilgisi (DIDA şablonundaki gibi).
function noteLines(offer) {
    const L = L_(offer);
    const k = titleKind(offer);
    const out = [];
    const note = (offer.options?.header_note || '').trim();
    if (note) out.push(note);
    if (offer.revision > 1) {
        out.push(`${L.revisedNo[k]}: ${offer.offer_no} v.${offer.revision}`);
        if (offer.revision_date) out.push(`${L.revisedDate}: ${formatDate(offer.revision_date)}`);
    }
    return out.slice(0, 4);
}

function termRows(offer) {
    const L = L_(offer).terms;
    const t = offer.terms || {};
    return ['origin', 'delivery', 'hs_code', 'goods'].map(k => ({ label: L[k], lines: splitLines(t[k]) }))
        .filter(x => x.lines.length);
}

// Zengin metni verilen genişliğe kelime kelime yerleştirir → satırlar: [{ t, b, c, w }]
function layoutRuns(doc, runs, maxW, size, allBold) {
    const lines = [[]];
    let lineW = 0;
    for (const r of runs) {
        const bold = allBold || !!r.b;
        for (const part of String(r.t).split(/(\n)/)) {
            if (part === '\n') { lines.push([]); lineW = 0; continue; }
            for (const tok of part.split(/(\s+)/).filter(Boolean)) {
                const space = /^\s+$/.test(tok);
                if (space && lineW === 0) continue;
                doc.setFont('Arimo', bold ? 'bold' : 'normal');
                doc.setFontSize(size);
                const w = doc.getTextWidth(space ? ' ' : tok);
                if (!space && lineW > 0 && lineW + w > maxW) { lines.push([]); lineW = 0; }
                lines[lines.length - 1].push({ t: space ? ' ' : tok, b: bold, c: r.c || null, w });
                lineW += w;
            }
        }
    }
    lines.forEach(l => { while (l.length && l[l.length - 1].t === ' ') l.pop(); });
    while (lines.length > 1 && !lines[lines.length - 1].length) lines.pop();
    return lines;
}
const lineH = size => size * 0.3528 * 1.18;

// Metni verilen genişliğe tek satırda sığacak en büyük puntoyu bulur (taban puntodan
// aşağı doğru). Ürün kodu, fiyat, sütun başlığı kelimeleri gibi bölünmemesi gereken
// metinler için: hiçbir veride alt satıra kaymasın.
function fitFontSize(doc, text, style, maxW, base, min = 4.4) {
    doc.setFont('Arimo', style);
    let size = base;
    doc.setFontSize(size);
    while (size > min && doc.getTextWidth(String(text)) > maxW) {
        size = Math.round((size - 0.1) * 10) / 10;
        doc.setFontSize(size);
    }
    return size;
}

// ══════════════════════════════════════════════════════════════════
//  PDF
// ══════════════════════════════════════════════════════════════════
// Arimo gömülü boş A4 belge (teklif ve proforma ortak)
export async function newPdfDoc() {
    if (!window.jspdf?.jsPDF) throw new Error('PDF kütüphanesi yüklenmedi (jsPDF).');
    const fonts = await loadFonts();
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    doc.addFileToVFS('Arimo-Regular.ttf', fonts.normal);
    doc.addFont('Arimo-Regular.ttf', 'Arimo', 'normal');
    doc.addFileToVFS('Arimo-Bold.ttf', fonts.bold);
    doc.addFont('Arimo-Bold.ttf', 'Arimo', 'bold');
    return doc;
}

export function pdfTools(doc) {
    return {
        font: (style, size, color = C.ink) => { doc.setFont('Arimo', style); doc.setFontSize(size); doc.setTextColor(...color); },
        lw: w => { doc.setDrawColor(...C.ink); doc.setLineWidth(w); },
    };
}

// Ürün görseli hücreyi doldurur (bkz. cellCrop); hücre dışına taşan kısım kırpma
// yoluyla (clip) gizlenir. inset: hücre çizgisi görünsün diye ince pay (mm).
export function drawCellImage(doc, img, cell, inset = 0.2) {
    const x = cell.x + inset, y = cell.y + inset, w = cell.width - 2 * inset, h = cell.height - 2 * inset;
    const k = cellCrop(img, w, h);
    const s = w / k.sw;
    doc.saveGraphicsState();
    doc.rect(x, y, w, h, null);
    doc.clip();
    doc.discardPath();
    if (cropOverflows(img, k)) {
        doc.setFillColor(...(img.bg || [255, 255, 255]));
        doc.rect(x, y, w, h, 'F');
    }
    doc.addImage(img.dataUrl, 'JPEG', x - k.sx * s, y - k.sy * s, img.w * s, img.h * s);
    doc.restoreGraphicsState();
}

export async function buildOfferPdf(offer, productImages) {
    const wantCard = offer.options?.show_card !== false;
    const [doc, logo, card] = await Promise.all([
        newPdfDoc(), loadBrand('logo', LOGO_URL, 900), wantCard ? loadBrand('card', CARD_URL, 1200) : null,
    ]);
    const warnings = [];
    if (wantCard && !card) warnings.push('Kartvizit görseli yüklenemedi; dosya kartvizitsiz oluşturuldu. Sayfayı yenileyip tekrar deneyin.');

    const L = L_(offer);
    const dSize = descSize(offer), dBold = descBold(offer);
    const M = 6, PW = 210, PH = 297, W = PW - 2 * M;
    const { font, lw } = pdfTools(doc);

    const headBottom = drawPdfHeader(doc, offer, logo);

    // ── Ürün tablosu ──
    const cols = visibleColumns(offer);
    const items = offer.items || [];
    const idx = key => cols.findIndex(c => c.key === key);
    const picIdx = idx('picture'), descIdx = idx('description'), netIdx = idx('net'), palIdx = idx('pallet');
    const fixedW = cols.reduce((n, c) => n + (c.pdfW === 'auto' ? 0 : c.pdfW), 0);
    const descW = W - fixedW;
    // Excel hücresi gibi dar iç boşluk (yatay 0,7 mm); satır yüksekliği şablondaki 42 pt × %66 ≈ 9,8 mm.
    const PADX = 0.7, PADY = 0.8;
    const PAD = PADX;
    const descLayouts = items.map(it => layoutRuns(doc, descRuns(it), descW - 2 * PADX, dSize, dBold));
    const MIN_ROW = 9.8;
    const BODY_PT = XL_PT(9), HEAD_PT = XL_PT(8);
    const colW = i => (cols[i].pdfW === 'auto' ? descW : cols[i].pdfW) - 2 * PADX;
    const SINGLE_LINE = new Set(['code', 'net', 'pallet', 'qty']);

    const columnStyles = {};
    cols.forEach((c, i) => {
        columnStyles[i] = {
            cellWidth: c.pdfW === 'auto' ? descW : c.pdfW,
            halign: ['type', 'serie', 'code', 'description', 'hole'].includes(c.key) ? 'left' : 'center',
        };
    });

    let headBottoms = [];
    doc.autoTable({
        startY: headBottom + 2.7,
        margin: { left: M, right: M, top: 10, bottom: 14 },
        head: [cols.map(c => c.label)],
        body: items.map(it => cols.map(c => cellText(it, c.key, offer))),
        theme: 'grid',
        rowPageBreak: 'avoid',
        showHead: 'everyPage',
        styles: {
            font: 'Arimo', fontStyle: 'bold', fontSize: BODY_PT, textColor: C.ink, valign: 'middle', overflow: 'linebreak',
            cellPadding: { top: PADY, bottom: PADY, left: PADX, right: PADX }, lineColor: C.ink, lineWidth: 0.15,
        },
        headStyles: { fillColor: [255, 255, 255], textColor: C.ink, fontStyle: 'bold', fontSize: HEAD_PT, halign: 'center', valign: 'top', minCellHeight: 8.5 },
        bodyStyles: { minCellHeight: MIN_ROW },
        columnStyles,
        didParseCell: (data) => {
            const ci = data.column.index;
            if (data.section === 'head') {
                data.cell.styles.halign = 'center';
                if (ci === netIdx) data.cell.styles.textColor = C.blue;
                // Başlık kelimeleri ortadan bölünmesin ("QUANTIT/Y" olmasın): en uzun kelime sığmalı.
                const words = String(cols[ci].label).split(/\s+/);
                data.cell.styles.fontSize = Math.min(...words.map(wd => fitFontSize(doc, wd, 'bold', colW(ci), HEAD_PT)));
                return;
            }
            if (ci === netIdx) data.cell.styles.textColor = C.blue;
            if (ci === palIdx) data.cell.styles.textColor = C.red;
            if (SINGLE_LINE.has(cols[ci].key)) {
                data.cell.styles.fontSize = fitFontSize(doc, data.cell.raw, 'bold', colW(ci), BODY_PT);
            }
            if (ci === descIdx) {
                const lines = descLayouts[data.row.index] || [[]];
                data.cell.styles.minCellHeight = Math.max(MIN_ROW, lines.length * lineH(dSize) + 2 * PADY + 0.6);
            }
        },
        didDrawCell: (data) => {
            const cell = data.cell;
            if (data.section === 'head') {
                if (data.column.index === 0) headBottoms.push(cell.y + cell.height);
                return;
            }
            const it = items[data.row.index];
            if (!it) return;

            if (data.column.index === picIdx) {
                const img = it.image_path ? productImages.get(it.image_path) : null;
                if (img) drawCellImage(doc, img, cell);
                return;
            }

            if (data.column.index === descIdx) drawDescCell(doc, descLayouts[data.row.index] || [], cell, dSize, PAD);
        },
        didDrawPage: () => {
            // Şablondaki gibi: başlık satırının altında kalın çizgi (her sayfada)
            const yb = headBottoms[headBottoms.length - 1];
            if (yb) { lw(0.6); doc.line(M, yb, PW - M, yb); }
        },
    });
    return finishOfferPdf(doc, offer, { card, warnings, L, font, lw });
}

// Zengin tanımı hücreye dikey ortalı çizer.
export function drawDescCell(doc, lines, cell, dSize, pad) {
    const { font } = pdfTools(doc);
    const lh = lineH(dSize);
    let y = cell.y + (cell.height - lines.length * lh) / 2 + lh * 0.8;
    lines.forEach(line => {
        let x = cell.x + pad;
        line.forEach(seg => {
            font(seg.b ? 'bold' : 'normal', dSize, seg.c ? hexToRgb(seg.c) : C.ink);
            doc.text(seg.t, x, y);
            x += seg.w;
        });
        y += lh;
    });
}

// Üst blok + başlık şeridi + PI bloğu (teklif ve proforma ortak). PI bloğunun alt
// kenarının y'sini döndürür.
export function drawPdfHeader(doc, offer, logo) {
    const L = L_(offer);
    const kind = titleKind(offer);
    const M = 6, PW = 210, W = PW - 2 * M;
    const { font, lw } = pdfTools(doc);

    // ── Üst blok: çerçeve + satıcı kutusu + alıcı kutusu ──
    const topY = 6, topH = 25.5;
    lw(0.5); doc.rect(M, topY, W, topH);

    const sX = M + 1, sY = topY + 0.9, sW = 48, sH = topH - 1.8;
    lw(0.3); doc.rect(sX, sY, sW, sH);
    const sc = sX + sW / 2;
    if (logo) {
        const s = fit(logo.w, logo.h, 36, 10);
        doc.addImage(logo.dataUrl, 'PNG', sc - s.w / 2, sY + 1.6, s.w, s.h);
    }
    font('bold', 6.6); doc.text(SELLER.name, sc, sY + 14.3, { align: 'center' });
    font('normal', 6);
    [SELLER.address[0], SELLER.address[1], `Tel: ${SELLER.phone}`]
        .forEach((ln, i) => doc.text(ln, sc, sY + 16.9 + i * 2.35, { align: 'center' }));

    const bX = 120, bY = sY, bW = PW - M - 1 - bX, bH = sH;
    lw(0.3); doc.rect(bX, bY, bW, bH);
    const bRows = buyerRows(offer);
    const bStep = (bH - 3) / bRows.length;
    bRows.forEach((r, i) => {
        const y = bY + 3.3 + i * bStep;
        font('bold', 6.6);
        doc.text(r.label, bX + 2.5, y);
        doc.text(':', bX + 17, y);
        doc.text(doc.splitTextToSize(r.value || '', bW - 22)[0] || '', bX + 18.8, y);
    });

    // ── Başlık şeridi ──
    const tY = topY + topH + 1.8, tH = 4.4;
    lw(0.45); doc.rect(M, tY, W, tH);
    const title = L.titles[kind];
    font('bold', 8.2);
    const cs = 1.9;
    const tw = doc.getTextWidth(title) + cs * (title.length - 1);
    doc.text(title, PW / 2 - tw / 2, tY + 3.2, { charSpace: cs });

    // ── PI bloğu + sarı not ──
    // Etiket genişliği dile göre değişir ("PROFORMA TARİHİ" > "PI DATE"): iki nokta ona göre hizalanır.
    const iY = tY + tH + 1.6, iStep = 3;
    const rows = infoRows(offer);
    const PI_PT = XL_PT(8.5);
    font('bold', PI_PT);
    const labelW = Math.max(...rows.map(r => doc.getTextWidth(r.label)));
    const colonX = M + 0.8 + Math.max(labelW + 1.5, 18.2);
    const valW = Math.max(16, ...rows.map(r => doc.getTextWidth(r.value) + 3));
    const iW = colonX - M + 1.5 + valW;
    lw(0.3); doc.rect(M, iY, iW, rows.length * iStep + 0.8);
    rows.forEach((r, i) => {
        const y = iY + 2.5 + i * iStep;
        font('bold', PI_PT);
        doc.text(r.label, M + 0.8, y);
        doc.text(':', colonX, y);
        doc.text(r.value, colonX + 1.5 + valW / 2, y, { align: 'center' });
    });
    noteLines(offer).forEach((ln, i) => {
        const y = iY + 2.5 + i * iStep;
        font('bold', PI_PT, C.red);
        const w = Math.min(doc.getTextWidth(ln) + 3, 120);
        doc.setFillColor(...C.amber);
        doc.rect(M + iW, y - 2.3, Math.max(w, 45), iStep, 'F');
        doc.text(ln, M + iW + 1, y);
    });

    return iY + rows.length * iStep + 0.8;
}

// Teklif tablosundan sonrası: kapanış şeridi, alt bilgiler, sayfa altı.
function finishOfferPdf(doc, offer, { card, warnings, L, font, lw }) {
    const M = 6, PW = 210, PH = 297, W = PW - 2 * M;
    // Tablo sonu: kalın çizgi + boş kapanış şeridi
    let y = doc.lastAutoTable.finalY;
    lw(0.6); doc.line(M, y, PW - M, y);
    lw(0.3); doc.rect(M, y, W, 3);

    // ── Alt bilgiler ──
    const FS = XL_PT(8.5), LH = FS * 0.3528 * 1.25, HEAD_FS = XL_PT(11);
    const terms = termRows(offer);
    const pay = splitLines(offer.terms?.payment);
    const notes = splitLines(offer.terms?.notes);
    const termLines = terms.reduce((n, t) => n + t.lines.length, 0);
    const leftH = (terms.length ? 4.6 + termLines * LH : 0) + (notes.length ? 4 + 4.6 + notes.length * LH : 0);
    const cardS = card ? fit(card.w, card.h, 52, 26) : null;
    const blockH = Math.max(leftH, 4.6 + pay.length * LH, cardS ? cardS.h : 0);

    y += 3 + 7;
    if (y + blockH > PH - 12) { doc.addPage(); y = 14; }

    const band = (x, yy, w, text) => {
        doc.setFillColor(...C.grey);
        doc.rect(x, yy - 3.2, w, 4.3, 'F');
        font('bold', HEAD_FS);
        doc.text(text, x + 0.4, yy);
    };
    // "DESCRIPTION OF GOODS" gibi uzun etiketler iki noktayla iç içe girmesin: hizayı ölç.
    font('normal', FS);
    const termColonX = M + Math.max(0, ...terms.map(t => doc.getTextWidth(t.label))) + 1.6;

    let ly = y;
    if (terms.length) {
        band(M, ly, Math.max(47, termColonX - M + 30), L.descTitle);
        ly += 3.4;
        terms.forEach(t => t.lines.forEach((ln, i) => {
            font('normal', FS);
            if (i === 0) { doc.text(t.label, M, ly); doc.text(':', termColonX, ly); }
            doc.text(ln, termColonX + 1.6, ly);
            ly += LH;
        }));
        ly += 4;
    }
    if (notes.length) {
        band(M, ly, Math.max(47, termColonX - M + 30), L.notesTitle);
        ly += 3.4;
        font('normal', FS);
        notes.forEach(n => { doc.text(n, M, ly); ly += LH; });
    }

    const pX = 84;
    if (pay.length) {
        band(pX, y, 65, L.paymentTitle);
        let py = y + 3.4;
        font('normal', FS);
        pay.forEach(p => { doc.text(doc.splitTextToSize(p, 64)[0], pX, py); py += LH; });
    }
    if (cardS) doc.addImage(card.dataUrl, 'PNG', PW - M - cardS.w, y - 2.5, cardS.w, cardS.h);

    // ── Sayfa altı ──
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
        doc.setPage(i);
        font('normal', 6.5);
        if (offer.options?.footer_code) doc.text(offer.options.footer_code, M, PH - 6);
        doc.text(L.page(i, n), PW - M, PH - 6, { align: 'right' });
    }

    return { doc, fileName: offerFileBase(offer) + '.pdf', warnings };
}

// ══════════════════════════════════════════════════════════════════
//  EXCEL — "2) Teklif.xlsx" düzeni, aynı sütun genişlikleri ve puntolarla
// ══════════════════════════════════════════════════════════════════
// Görsel konumu: ExcelJS'te { col: 0.3 } gibi küsuratlı adresler sütunun GERÇEK
// genişliğiyle değil kütüphanenin varsayılan ölçüsüyle çevriliyor; ilk sürümde ürün
// görselleri hücrenin sol üstüne yapışık ve küçük çıkıyordu (14.11.2026). Bu yüzden
// tüm görseller Excel'in kendi piksel hesabıyla (sütun px = 7·genişlik + 5,
// satır px = punto × 96/72) "nativeCol/nativeColOff" (EMU) olarak yerleştirilir.
// Ürün görselini hücreye iki köşesinden bağlar (col/row 1 tabanlı). Bkz. cropImageToBox.
export async function addCellImage(wb, ws, img, col, row, boxWpx, boxHpx) {
    const png = await cropImageToBox(img, boxWpx, boxHpx);
    const id = wb.addImage({ base64: png, extension: 'png' });
    ws.addImage(id, { tl: { col: col - 1, row: row - 1 }, br: { col, row }, editAs: 'twoCell' });
}

const XL_FONT = 'Arial';
const EMU_PER_PX = 9525;
const ptToPx = pt => pt * 96 / 72;
const argb = rgb => 'FF' + rgb.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();

export async function buildOfferExcel(offer, productImages) {
    if (!window.ExcelJS) throw new Error('Excel kütüphanesi yüklenmedi (ExcelJS).');
    const wantCard = offer.options?.show_card !== false;
    const [logo, card] = await Promise.all([
        loadBrand('logo', LOGO_URL, 900), wantCard ? loadBrand('card', CARD_URL, 1200) : null,
    ]);
    const warnings = [];
    if (wantCard && !card) warnings.push('Kartvizit görseli yüklenemedi; dosya kartvizitsiz oluşturuldu. Sayfayı yenileyip tekrar deneyin.');

    const L = L_(offer);
    const kind = titleKind(offer);
    const cols = visibleColumns(offer);
    const N = cols.length;
    const ci = key => cols.findIndex(c => c.key === key) + 1;      // 1 tabanlı sütun no
    const descCol = ci('description');
    const codeCol = ci('code');
    const colourCol = descCol + 1;
    // Şablonda satıcı kutusu Resim + Ürün Türü + Seri sütunları kadar (B..E); kod sütunu boşluk.
    const sellerEnd = Math.max(2, codeCol - 1);
    // PDF'teki tanım puntosu Excel'e şablon oranıyla geri çevrilir (6 pt → 9 pt).
    const dPt = Math.round(descSize(offer) / 0.662 * 2) / 2;
    const dBold = descBold(offer);

    const { wb, ws, kit } = newExcelSheet(L.titles[kind], cols.map(c => c.xlW));
    const { colPx, setH, rowPx, colLeft, placeImage, f, thin, thick, solid, merge, put, outline } = kit;
    writeExcelHeader(kit, offer, logo, { descCol, codeCol, colourCol, sellerEnd, N });

    // ── Ürün tablosu ──
    setH(17, 6);
    const hRow = 18;
    setH(hRow, 24);
    cols.forEach((c, i) => {
        put(hRow, i + 1, c.label, f({ size: 8, color: { argb: c.key === 'net' ? argb(C.blue) : 'FF000000' } }), {
            alignment: { horizontal: 'center', vertical: 'top', wrapText: true },
            border: { top: thin, left: thin, right: thin, bottom: thick },
        });
    });

    // Tanımın kaç satır tutacağını Excel'in sütun genişliğinden tahmin et (kalın Arial ≈ 0,6 em/karakter).
    const descPx = colPx(descCol) - 8;
    const charPx = dPt * 0.6 * 96 / 72;
    const perLine = Math.max(10, Math.floor(descPx / charPx));
    const SINGLE = new Set(['code', 'net', 'pallet', 'qty']);   // sığmazsa Excel küçültsün, alt satıra geçmesin

    const items = offer.items || [];
    const picCol = ci('picture');
    const pics = [];
    items.forEach((it, k) => {
        const r = hRow + 1 + k;
        const runs = descRuns(it);
        const lines = runs.map(x => x.t).join('').split('\n').reduce((n, para) => n + Math.max(1, Math.ceil(para.length / perLine)), 0);
        setH(r, Math.max(42, Math.ceil(lines * dPt * 1.3 + 8)));          // şablonda satır 42 pt

        cols.forEach((c, i) => {
            const cell = ws.getCell(r, i + 1);
            cell.border = { top: thin, left: thin, right: thin, bottom: k === items.length - 1 ? thick : thin };
            const left = ['type', 'serie', 'code', 'description', 'hole'].includes(c.key);
            cell.alignment = SINGLE.has(c.key)
                ? { horizontal: left ? 'left' : 'center', vertical: 'middle', shrinkToFit: true }
                : { horizontal: left ? 'left' : 'center', vertical: 'middle', wrapText: true };
            if (c.key === 'description') {
                cell.value = { richText: runs.map(x => ({ text: x.t, font: f({ size: dPt, bold: dBold || !!x.b, color: { argb: x.c ? 'FF' + x.c : 'FF000000' } }) })) };
            } else if (c.key === 'net') {
                const v = Number(it.net_price);
                cell.value = it.net_price !== '' && it.net_price != null && isFinite(v) ? v : null;
                cell.numFmt = `#,##0.00 "${CURRENCY_SYMBOL[offer.currency] || offer.currency}"`;
                cell.font = f({ color: { argb: argb(C.blue) } });
            } else if (c.key === 'pallet') {
                const v = it.pallet_qty;
                cell.value = v == null || v === '' ? '-' : (isFinite(Number(v)) ? Number(v) : v);
                cell.font = f({ color: { argb: argb(C.red) } });
            } else if (c.key !== 'picture') {
                cell.value = cellText(it, c.key, offer);
                cell.font = f();
            }
        });

        const img = it.image_path ? productImages.get(it.image_path) : null;
        if (img && picCol) pics.push({ img, row: r });
    });
    for (const p of pics) await addCellImage(wb, ws, p.img, picCol, p.row, colPx(picCol), rowPx(p.row));

    // Kapanış şeridi
    const closeRow = hRow + items.length + 1;
    setH(closeRow, 8);
    outline(closeRow, 1, closeRow, N);

    // ── Alt bilgiler ──
    // Etiket A:B birleşik (A tek başına "DESCRIPTION OF GOODS"a yetmiyor, yanındaki hücre
    // dolu olduğu için Excel taşırmaz, keser), ": değer" C sütununda → iki noktalar hizalı.
    const fr = closeRow + 3;
    const band = (row, c1, c2, text) => {
        merge(row, c1, row, c2);
        put(row, c1, text, f({ size: 11 }), { fill: solid(C.grey), alignment: { vertical: 'middle' } });
        setH(row, 16);
    };
    band(fr, 1, sellerEnd, L.descTitle);
    band(fr, descCol, descCol, L.paymentTitle);
    let lr = fr + 1;
    termRows(offer).forEach(t => t.lines.forEach((ln, i) => {
        merge(lr, 1, lr, 2);
        if (i === 0) put(lr, 1, t.label, f({ size: 8, bold: false }));
        put(lr, 3, (i === 0 ? ': ' : '  ') + ln, f({ size: 8, bold: false }));
        lr++;
    }));
    let rr = fr + 1;
    splitLines(offer.terms?.payment).forEach(ln => { put(rr, descCol, ln, f({ size: 8, bold: false })); rr++; });

    lr += 1;
    band(lr, 1, sellerEnd, L.notesTitle);
    lr++;
    splitLines(offer.terms?.notes).forEach(ln => { put(lr, 1, ln, f({ size: 8, bold: false })); lr++; });

    if (card) {
        let areaW = 0;
        for (let c = colourCol; c <= N; c++) areaW += colPx(c);
        const s = fit(card.w, card.h, Math.min(areaW - 8, 300), 150);
        placeImage(card, 'png', colLeft(colourCol) + (areaW - s.w) / 2, fr, 0, s.w, s.h);
    }

    const fc = offer.options?.footer_code ? offer.options.footer_code.replace(/&/g, '&&') : '';
    ws.headerFooter.oddFooter = `&L&8${fc}&R&8Page &P / &N`;

    const buf = await wb.xlsx.writeBuffer();
    return {
        blob: new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        fileName: offerFileBase(offer) + '.xlsx',
        warnings,
    };
}

// ── Excel ortak: çalışma kitabı + ölçü/biçim yardımcıları ─────────────
// widths: sütun genişlikleri (Excel birimi). Görseller Excel'in kendi piksel
// hesabıyla yerleştirilir (sütun px = trunc(7·w+5), satır px = punto × 96/72).
export function newExcelSheet(title, widths) {
    if (!window.ExcelJS) throw new Error('Excel kütüphanesi yüklenmedi (ExcelJS).');
    const wb = new window.ExcelJS.Workbook();
    wb.creator = SELLER.name;
    wb.calcProperties = { fullCalcOnLoad: true };   // formüller açılışta yeniden hesaplansın
    const ws = wb.addWorksheet(String(title).slice(0, 31), {
        pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
                     margins: { left: 0.2, right: 0.2, top: 0.3, bottom: 0.45, header: 0.15, footer: 0.2 } },
        views: [{ showGridLines: false }],
    });
    ws.columns = widths.map(w => ({ width: w }));
    const N = widths.length;

    const colPx = c => Math.trunc(7 * widths[c - 1] + 5);                  // c: 1 tabanlı
    const rowHeights = {};                                                 // satır no → punto
    const setH = (r, pt) => { rowHeights[r] = pt; ws.getRow(r).height = pt; };
    const rowPx = r => ptToPx(rowHeights[r] ?? 15);
    const xAnchor = xPx => {
        let c = 1, x = xPx;
        while (c < N && x >= colPx(c)) { x -= colPx(c); c++; }
        return { nativeCol: c - 1, nativeColOff: Math.round(Math.max(0, x) * EMU_PER_PX) };
    };
    const colLeft = c => { let x = 0; for (let k = 1; k < c; k++) x += colPx(k); return x; };
    const yAnchor = (r, yOffPx) => {
        let rr = r, y = yOffPx;
        while (y >= rowPx(rr)) { y -= rowPx(rr); rr++; }
        return { nativeRow: rr - 1, nativeRowOff: Math.round(Math.max(0, y) * EMU_PER_PX) };
    };
    const placeImage = (img, ext, xPx, row, yOffPx, w, h) => {
        const id = wb.addImage({ base64: img.dataUrl, extension: ext });
        ws.addImage(id, { tl: { ...xAnchor(xPx), ...yAnchor(row, yOffPx) }, ext: { width: w, height: h } });
    };

    const f = (o = {}) => ({ name: XL_FONT, size: 9, bold: true, color: { argb: 'FF000000' }, ...o });
    const thin = { style: 'thin', color: { argb: 'FF000000' } };
    const thick = { style: 'medium', color: { argb: 'FF000000' } };
    const solid = rgb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: argb(rgb) } });
    const merge = (r1, c1, r2, c2) => { if (r1 !== r2 || c1 !== c2) ws.mergeCells(r1, c1, r2, c2); };
    const put = (r, c, value, font, extra = {}) => {
        const cell = ws.getCell(r, c);
        cell.value = value;
        if (font) cell.font = font;
        Object.assign(cell, extra);
        return cell;
    };
    const outline = (r1, c1, r2, c2, side = thin) => {
        for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) {
            const b = { ...(ws.getCell(r, c).border || {}) };
            if (r === r1) b.top = side;
            if (r === r2) b.bottom = side;
            if (c === c1) b.left = side;
            if (c === c2) b.right = side;
            ws.getCell(r, c).border = b;
        }
    };
    const kit = { wb, ws, N, colPx, setH, rowPx, colLeft, placeImage, f, thin, thick, solid, merge, put, outline };
    return { wb, ws, kit };
}

// Satır 1–16: satıcı/alıcı kutuları, başlık şeridi, PI bloğu + sarı not (teklif ve proforma ortak).
export function writeExcelHeader(kit, offer, logo, { descCol, codeCol, colourCol, sellerEnd, N }) {
    const { setH, colLeft, placeImage, f, solid, merge, put, outline } = kit;
    const L = L_(offer);
    const kind = titleKind(offer);

    // ── Üst blok (satır 2–9): satıcı kutusu A..sellerEnd, alıcı kutusu tanım..son ──
    setH(1, 6);
    for (let r = 2; r <= 9; r++) setH(r, 13);
    if (logo) {
        const boxW = colLeft(sellerEnd + 1);
        const s = fit(logo.w, logo.h, Math.min(boxW - 16, 170), 46);
        placeImage(logo, 'png', (boxW - s.w) / 2, 2, 4, s.w, s.h);
    }
    [[SELLER.name, 9, true], [SELLER.address[0], 8, false], [SELLER.address[1], 8, false], [`Tel: ${SELLER.phone}`, 8, false]]
        .forEach(([txt, sz, b], i) => {
            const r = 6 + i;
            merge(r, 1, r, sellerEnd);
            put(r, 1, txt, f({ size: sz, bold: b }), { alignment: { horizontal: 'center', vertical: 'middle' } });
        });
    outline(2, 1, 9, sellerEnd);

    buyerRows(offer).forEach((b, i) => {
        const r = 2 + i;
        put(r, descCol, b.label, f(), { alignment: { horizontal: 'right', vertical: 'middle' } });
        merge(r, colourCol, r, N);
        put(r, colourCol, ': ' + (b.value || ''), f(), { alignment: { horizontal: 'left', vertical: 'middle' } });
    });
    outline(2, descCol, 9, N);

    // ── Başlık şeridi (11) ──
    setH(10, 6);
    setH(11, 17);
    merge(11, 1, 11, N);
    put(11, 1, L.titles[kind].split('').join(' '), f({ size: 12 }), { alignment: { horizontal: 'center', vertical: 'middle' } });
    outline(11, 1, 11, N);

    // ── PI bloğu (13–16) + sarı not ──
    setH(12, 6);
    const notes = noteLines(offer);
    infoRows(offer).forEach((info, i) => {
        const r = 13 + i;
        setH(r, 12.75);
        put(r, 1, info.label, f({ size: 8 }), { alignment: { vertical: 'middle' } });
        put(r, 2, ': ' + info.value, f({ size: 8 }), { alignment: { horizontal: 'left', vertical: 'middle' } });
        if (notes[i]) {
            merge(r, 3, r, Math.max(3, codeCol));
            put(r, 3, notes[i], f({ size: 8, color: { argb: argb(C.red) } }), { fill: solid(C.amber), alignment: { vertical: 'middle' } });
        }
    });
    outline(13, 1, 16, 2);
}

// Proforma çıktısı (proformaExport.js) aynı yardımcıları kullanır — kopya yok.
export {
    C, hexToRgb, loadBrand, fit, layoutRuns, lineH, fitFontSize, LOGO_URL, CARD_URL,
    splitLines, descSize, descBold, buyerRows, infoRows, noteLines, termRows, L_, XL_FONT, argb, ptToPx,
    titleKind, xlMM, XL_PT,
};
