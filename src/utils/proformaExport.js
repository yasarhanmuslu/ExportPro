// proformaExport.js — Proforma PDF (jsPDF + autoTable) ve Excel (ExcelJS) çıktısı.
//
// Referans: patronun kendi şablonu "PAFFONI 2026-05 Proforma Inv. 11.11.2026 v.3"
// (.xlsx + baskısı .pdf). Kural (Fiyat Teklifi v.4'ten): şablonda "yaratıcılık"
// yapma, formu birebir izle. Üst blok / başlık şeridi / PI bloğu tekliften ortak
// (offerExport.js), tablo ve alt bölüm proformaya özgü:
//
//   PICTURE | PRODUCT TYPE | SERIE NAME | PRODUCT CODE | DESCRIPTION | COLOUR | HOLE |
//   QUANTITY | PALLETS | NET PRICE | AMOUNT        (+ TOTAL satırı)
//   ORIGIN / DELIVERY / HS CODE / DESCRIPTION OF GOODS  |  Freight / Insurance / Other
//                                                          Costs / Other Discounts / toplam
//   TOTAL QTY / TOTAL PALLET / NET / GROSS / TRANSPORT     |  SELLER INFORMATION
//   banka bloğu + PAYMENT TERMS (kırmızı)                  |  BUYER CONFIRMATION
//   LEGAL NOTICEMENTS (son satır sarı) · SPECIAL INSTRUCTIONS
//   sayfa altı: Turkey / turkishceramics / idevit logo şeridi … Page n / N
//
// Liste fiyatı ve iskonto (Excel'deki M ve N sütunları) müşteriye giden PDF'te YOK.
// Excel çıktısında şablondaki gibi GİZLİ sütun olarak durur. Bedelsiz / CN işaretleri
// iç bilgidir; hiçbir çıktıda görünmez.

import {
    LABELS, SELLER, CURRENCY_SYMBOL, TRANSPORT_MODES,
    descRuns, formatPrice, formatNumber, formatPalletTotal, itemPallets, itemAmount, itemGrossKg, proformaTotals, offerFileBase,
} from './offerLabels.js';
import {
    newPdfDoc, pdfTools, drawPdfHeader, drawCellImage, drawDescCell, newExcelSheet, writeExcelHeader, addCellImage,
    C, loadBrand, layoutRuns, lineH, fitFontSize, LOGO_URL, splitLines, descSize, descBold, termRows, L_,
    argb, xlMM, XL_PT,
} from './offerExport.js';

const LOGOS_URL = new URL('../assets/img/proforma-footer-logos.jpg', import.meta.url).href;
const PF = offer => (LABELS[offer.language] || LABELS.en).pf;

// Sütunlar — genişlikler PAFFONI xlsx'inden (D..P). Resim sütunu bilerek dar (patron
// 08.12.2026: görsel hücresinde boşluk kalmasın); kazanılan yer TANIM'a gider.
function proformaColumns(offer) {
    const L = L_(offer).cols, P = PF(offer);
    const o = offer.options || {};
    return [
        { key: 'picture',     label: L.picture,     pdfW: xlMM(14),       xlW: 14 },
        o.show_type  !== false && { key: 'type',  label: L.type,  pdfW: xlMM(11.14), xlW: 11.14 },
        o.show_serie !== false && { key: 'serie', label: L.serie, pdfW: xlMM(9.86),  xlW: 9.86 },
        { key: 'code',        label: L.code,        pdfW: xlMM(21.57),    xlW: 21.57 },
        { key: 'description', label: L.description, pdfW: 'auto',         xlW: 38.86 },
        { key: 'colour',      label: L.colour,      pdfW: xlMM(9.86),     xlW: 9.86 },
        { key: 'hole',        label: L.hole,        pdfW: xlMM(9),        xlW: 9 },
        { key: 'qty',         label: P.cols.qty,    pdfW: xlMM(5, 4.57),  xlW: 5 },
        { key: 'pallets',     label: P.cols.pallets, pdfW: xlMM(8),       xlW: 8 },
        { key: 'net',         label: P.cols.net,    pdfW: xlMM(7.6),      xlW: 7.6 },
        { key: 'amount',      label: P.cols.amount, pdfW: xlMM(13.57),    xlW: 13.57 },
    ].filter(Boolean);
}

const num = v => (v === null || v === undefined || v === '' || !isFinite(Number(v)) ? null : Number(v));
const qtyText = (q, offer) => (num(q) == null ? '' : `${formatQty(q)} ${PF(offer).pcs}`);
function formatQty(q) {
    const n = Number(q);
    return Number.isInteger(n) ? String(n) : formatNumber(n, 2);
}
const money = (v, cur) => `${formatNumber(v || 0, 2)} ${cur}`;

function cellText(it, key, offer) {
    switch (key) {
        case 'picture': case 'description': return '';
        case 'qty':     return qtyText(it.qty, offer);
        case 'pallets': { const p = itemPallets(it); return p == null ? '-' : formatNumber(p, 2); }
        case 'net':     return formatPrice(it.net_price, offer.currency);
        case 'amount':  return num(it.qty) == null ? '' : formatPrice(itemAmount(it), offer.currency);
        case 'hole':    return (it.hole || '').trim() || '-';
        default:        return (it[key] ?? '').toString();
    }
}

function bankRows(offer) {
    const b = offer.proforma?.bank || {};
    const P = PF(offer).bank;
    return [
        { key: 'code', label: P.code, value: b.code || '' },
        { key: 'company', label: P.company, value: b.company_name || '' },
        { key: 'bank', label: P.bank, value: b.bank_name || '' },
        { key: 'branch', label: P.branch, value: b.branch || '' },
        { key: 'currency', label: P.currency, value: b.currency || '' },
        { key: 'account', label: P.account, value: b.account_no || '' },
        { key: 'iban', label: P.iban, value: b.iban || '' },
        { key: 'swift', label: P.swift, value: b.swift || '' },
    ];
}

function costRows(offer) {
    const P = PF(offer).costs;
    const c = offer.proforma?.costs || {};
    return ['freight', 'insurance', 'other_costs', 'other_discounts'].map(k => ({ key: k, label: P[k], value: num(c[k]) || 0 }));
}

// Toplam satırının etiketi teslim şeklidir (şablon: "EX-WORKS / ISTANBUL : 17.373,46 EUR").
const deliveryLabel = offer => splitLines(offer.terms?.delivery)[0] || PF(offer).total;
// Palet ölçüleri (ör. 100x120x120 / 80x120x135 — satır satır) ardından palet notu satırları.
const pfSideLines = lg => [...splitLines(lg?.pallet_dims), ...splitLines(lg?.pallet_note)];

// ══════════════════════════════════════════════════════════════════
//  PDF
// ══════════════════════════════════════════════════════════════════
export async function buildProformaPdf(offer, productImages) {
    const [doc, logo, logos] = await Promise.all([
        newPdfDoc(), loadBrand('logo', LOGO_URL, 900), loadBrand('pf-logos', LOGOS_URL, 1200),
    ]);
    const warnings = [];
    const P = PF(offer);
    const cur = offer.currency;
    const M = 6, PW = 210, PH = 297, W = PW - 2 * M;
    const BOTTOM = PH - 16;          // sayfa altı logo şeridine yer
    const { font, lw } = pdfTools(doc);
    const dSize = descSize(offer), dBold = descBold(offer);
    const totals = proformaTotals(offer);

    const headBottom = drawPdfHeader(doc, offer, logo);

    // ── Ürün tablosu ──
    const cols = proformaColumns(offer);
    const items = offer.items || [];
    const idx = key => cols.findIndex(c => c.key === key);
    const picIdx = idx('picture'), descIdx = idx('description'), netIdx = idx('net'),
        palIdx = idx('pallets'), qtyIdx = idx('qty'), amtIdx = idx('amount');
    const fixedW = cols.reduce((n, c) => n + (c.pdfW === 'auto' ? 0 : c.pdfW), 0);
    const descW = W - fixedW;
    const PADX = 0.7, PADY = 0.8;
    const descLayouts = items.map(it => layoutRuns(doc, descRuns(it), descW - 2 * PADX, dSize, dBold));
    const MIN_ROW = 11;              // şablonda 35 pt; görsel hücreyi doldursun diye 11 mm
    const BODY_PT = XL_PT(9), HEAD_PT = XL_PT(8);
    const colW = i => (cols[i].pdfW === 'auto' ? descW : cols[i].pdfW) - 2 * PADX;
    const SINGLE_LINE = new Set(['code', 'net', 'pallets', 'qty', 'amount']);

    const columnStyles = {};
    cols.forEach((c, i) => {
        columnStyles[i] = {
            cellWidth: c.pdfW === 'auto' ? descW : c.pdfW,
            halign: ['type', 'serie', 'code', 'description', 'hole'].includes(c.key) ? 'left'
                : (c.key === 'amount' ? 'right' : 'center'),
        };
    });

    const foot = cols.map(c => {
        if (c.key === 'description') return P.total;
        if (c.key === 'qty') return qtyText(totals.qty, offer);
        if (c.key === 'pallets') return formatPalletTotal(totals.pallets);
        if (c.key === 'amount') return formatPrice(totals.amount, cur);
        return '';
    });

    const headBottoms = [];
    doc.autoTable({
        startY: headBottom + 2.7,
        margin: { left: M, right: M, top: 10, bottom: 18 },
        head: [cols.map(c => c.label)],
        body: items.map(it => cols.map(c => cellText(it, c.key, offer))),
        foot: [foot],
        showFoot: 'lastPage',
        theme: 'grid',
        rowPageBreak: 'avoid',
        showHead: 'everyPage',
        styles: {
            font: 'Arimo', fontStyle: 'bold', fontSize: BODY_PT, textColor: C.ink, valign: 'middle', overflow: 'linebreak',
            cellPadding: { top: PADY, bottom: PADY, left: PADX, right: PADX }, lineColor: C.ink, lineWidth: 0.15,
        },
        headStyles: { fillColor: [255, 255, 255], textColor: C.ink, fontStyle: 'bold', fontSize: HEAD_PT, halign: 'center', valign: 'middle', minCellHeight: 8.5 },
        bodyStyles: { minCellHeight: MIN_ROW },
        footStyles: { fillColor: [255, 255, 255], textColor: C.ink, fontStyle: 'bold', fontSize: BODY_PT, minCellHeight: 4.6, cellPadding: { top: 0.6, bottom: 0.6, left: PADX, right: PADX } },
        columnStyles,
        didParseCell: (data) => {
            const ci = data.column.index;
            const key = cols[ci].key;
            if (data.section === 'head') {
                data.cell.styles.halign = 'center';
                if (ci === netIdx) data.cell.styles.textColor = C.blue;
                const words = String(cols[ci].label).split(/\s+/);
                data.cell.styles.fontSize = Math.min(...words.map(wd => fitFontSize(doc, wd, 'bold', colW(ci), HEAD_PT)));
                return;
            }
            if (data.section === 'foot') {
                data.cell.styles.halign = key === 'amount' ? 'right' : 'center';
                if (ci === palIdx) data.cell.styles.textColor = C.red;
                if (SINGLE_LINE.has(key)) data.cell.styles.fontSize = fitFontSize(doc, data.cell.raw, 'bold', colW(ci), BODY_PT);
                return;
            }
            if (ci === netIdx) data.cell.styles.textColor = C.blue;
            if (ci === palIdx) data.cell.styles.textColor = C.red;
            if (SINGLE_LINE.has(key)) data.cell.styles.fontSize = fitFontSize(doc, data.cell.raw, 'bold', colW(ci), BODY_PT);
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
            if (data.section !== 'body') return;
            const it = items[data.row.index];
            if (!it) return;
            if (data.column.index === picIdx) {
                const img = it.image_path ? productImages.get(it.image_path) : null;
                if (img) drawCellImage(doc, img, cell);
                return;
            }
            if (data.column.index === descIdx) drawDescCell(doc, descLayouts[data.row.index] || [], cell, dSize, PADX);
        },
        didDrawPage: () => {
            const yb = headBottoms[headBottoms.length - 1];
            if (yb) { lw(0.6); doc.line(M, yb, PW - M, yb); }
        },
    });

    // Tablo sonu: kalın çizgi
    let y = doc.lastAutoTable.finalY;
    lw(0.6); doc.line(M, y, PW - M, y);

    // Sağ sütun = COLOUR sütununun başladığı yer (şablonda masraf kutusu orada)
    const rightW = cols.slice(idx('colour')).reduce((n, c) => n + c.pdfW, 0);
    const RX = PW - M - rightW;
    const FS = XL_PT(8.5), LH = FS * 0.3528 * 1.3;
    const SMALL = XL_PT(7);

    const ensure = h => { if (y + h > BOTTOM) { doc.addPage(); y = 14; } };

    // Sol etiketli satırlar: "LABEL : değer". İki nokta, bloktaki en uzun etikete göre hizalı.
    const leftKV = (rows, startY, { colonX, valueX, color = C.ink, labelColor = null, maxW = RX - 4 - valueX } = {}) => {
        let yy = startY;
        rows.forEach(r => {
            const lines = Array.isArray(r.lines) ? r.lines : [r.value ?? ''];
            const lc = r.labelColor || labelColor || r.color || color;
            font(r.labelStyle || 'bold', r.size || FS, lc);
            if (r.label) { doc.text(r.label, M, yy); doc.text(':', colonX, yy); }
            lines.forEach((ln, i) => {
                font(r.valueStyle || 'bold', r.size || FS, r.color || color);
                const wrapped = doc.splitTextToSize(String(ln), maxW);
                wrapped.forEach((w, j) => { doc.text(w, valueX, yy); if (j < wrapped.length - 1 || i < lines.length - 1) yy += LH; });
            });
            if (r.extra) r.extra(yy);
            yy += LH;
        });
        return yy;
    };
    const colonFor = labels => {
        font('bold', FS);
        return M + Math.max(...labels.map(l => doc.getTextWidth(l || '')), 0) + 1.6;
    };

    // ── 1) Menşe / teslim / GTİP / mal tanımı  |  masraflar + toplam ──
    const terms = termRows(offer);
    const costs = costRows(offer);
    const termLineCount = terms.reduce((n, t) => n + t.lines.length, 0);
    const sec1H = Math.max(termLineCount * LH, (costs.length + 1) * 3.6 + 2) + 4;
    y += 4.5;
    ensure(sec1H);

    // Ortak iki nokta hizası (şablonda tüm sol bloklar aynı hizada)
    const allLabels = [...terms.map(t => t.label), P.totalQty, P.totalPallet, P.netWeight, P.grossWeight, P.transport,
        ...bankRows(offer).map(b => b.label), P.payment];
    const colonX = colonFor(allLabels);
    const valueX = colonX + 1.8;

    // masraf kutusu
    const cStep = 3.4;
    const boxTop = y - 2.6;
    costs.forEach((c, i) => {
        const yy = y + i * cStep;
        font('bold', FS);
        doc.text(c.label, RX + 0.8, yy);
        doc.text(':', PW - M - 24, yy);
        doc.text(money(c.value, cur), PW - M - 0.8, yy, { align: 'right' });
    });
    const totY = y + costs.length * cStep + 0.4;
    lw(0.5); doc.line(RX, totY - 2.9, PW - M, totY - 2.9);
    font('bold', XL_PT(10), C.red);
    const dl = deliveryLabel(offer);
    doc.text(doc.splitTextToSize(dl, PW - M - 26 - RX)[0] || '', RX + 0.8, totY + 0.3);
    doc.text(':', PW - M - 24, totY + 0.3);
    doc.text(money(totals.grand, cur), PW - M - 0.8, totY + 0.3, { align: 'right' });
    lw(0.3); doc.rect(RX, boxTop, PW - M - RX, totY + 1.8 - boxTop);

    let ly = leftKV(terms.map(t => ({ label: t.label, lines: t.lines })), y, { colonX, valueX, maxW: RX - 4 - valueX });
    y = Math.max(ly, totY + 2) + 4;

    // ── 2) Lojistik  |  SELLER INFORMATION ──
    const lg = offer.proforma?.logistics || {};
    const unitX = valueX + 14, noteX = valueX + 28;
    const logi = [
        { label: P.totalQty,    value: formatQty(totals.qty), extra: yy => { font('bold', FS); doc.text(P.unitPcs, unitX, yy); } },
        { label: P.totalPallet, value: formatPalletTotal(totals.pallets), extra: yy => { font('bold', FS); doc.text(P.unitPallets, unitX, yy); } },
        { label: P.netWeight,   value: formatNumber(totals.net, 2), extra: yy => { font('bold', FS); doc.text(P.unitKgs, unitX, yy); } },
        { label: P.grossWeight, value: formatNumber(totals.gross, 2), extra: yy => { font('bold', FS); doc.text(P.unitKgs, unitX, yy); } },
        { label: P.transport,   value: lg.transport_mode || '' },
    ];
    // Palet ölçüleri + palet notu: her satır ayrı satıra (farklı palet tipleri olabilir),
    // TOTAL PALLET satırından başlayarak alt alta; satırlar yetmezse blok uzar.
    font('bold', FS);
    const sideLines = [...pfSideLines(lg)].flatMap(s => doc.splitTextToSize(s, RX + 14 - noteX));
    while (logi.length < sideLines.length + 1) logi.push({ label: '', value: '' });
    logi.forEach((row, i) => {
        const s = i >= 1 ? sideLines[i - 1] : null;
        if (!s) return;
        const prev = row.extra;
        row.extra = yy => { if (prev) prev(yy); font('bold', FS); doc.text(s, noteX, yy); };
    });
    const sec2H = logi.length * LH + 2;
    ensure(sec2H + 2);
    const boxH2 = 17;
    const sellerBox = (yy) => {
        lw(0.3); doc.rect(RX + 16, yy - 2.8, PW - M - RX - 16, boxH2);
        doc.setFillColor(...C.grey); doc.rect(RX + 16, yy - 2.8, PW - M - RX - 16, 4.2, 'FD');
        font('bold', FS); doc.text(P.sellerInfo, (RX + 16 + PW - M) / 2, yy, { align: 'center' });
        const name = offer.terms?.seller_name || '', title = offer.terms?.seller_title || '';
        font('bold', FS);
        doc.text(name, (RX + 16 + PW - M) / 2, yy + 6.4, { align: 'center' });
        doc.text(doc.splitTextToSize(title, PW - M - RX - 18)[0] || '', (RX + 16 + PW - M) / 2, yy + 9.4, { align: 'center' });
    };
    sellerBox(y);
    ly = leftKV(logi, y, { colonX, valueX });
    y = Math.max(ly, y + boxH2 - 2) + 3;

    // ── 3) Banka + ödeme koşulları  |  BUYER CONFIRMATION ──
    const banks = bankRows(offer);
    const pay = splitLines(offer.terms?.payment);
    const sec3H = (banks.length + pay.length) * LH + 2;
    ensure(sec3H);
    const bTop = y;
    const bankDisplay = banks.map(b => b.key === 'code'
        ? { label: b.label, value: b.value, color: [150, 150, 150], labelStyle: 'normal', valueStyle: 'normal', size: SMALL }
        : { label: b.label, value: b.value });
    ly = leftKV(bankDisplay, y, { colonX, valueX });
    ly = leftKV([{ label: P.payment, lines: pay.length ? pay : [''], color: C.red }], ly, { colonX, valueX });
    // Alıcı onay kutusu (banka bloğunun 2. satırından başlar, şablondaki gibi)
    const cbTop = bTop + LH * 1.2;
    const cbH = Math.max(18, ly - cbTop - 2);
    lw(0.3); doc.rect(RX + 16, cbTop - 2.8, PW - M - RX - 16, cbH);
    doc.setFillColor(...C.grey); doc.rect(RX + 16, cbTop - 2.8, PW - M - RX - 16, 4.2, 'FD');
    font('bold', FS); doc.text(P.buyerConfirm, (RX + 16 + PW - M) / 2, cbTop, { align: 'center' });
    font('normal', FS, C.red); doc.text(P.signHere, (RX + 16 + PW - M) / 2, cbTop - 2.8 + cbH / 2 + 2, { align: 'center' });
    y = Math.max(ly, cbTop - 2.8 + cbH) + 4;

    // ── 4) Yasal bildirimler (son satır sarı)  ·  5) Özel talimatlar ──
    const legal = splitLines(offer.terms?.legal);
    const special = splitLines(offer.terms?.notes);
    const block = (label, lines, highlightLast) => {
        if (!lines.length) return;
        font('bold', XL_PT(8));
        const wrapped = lines.map(l => doc.splitTextToSize(l, PW - M - valueX));
        const h = wrapped.reduce((n, w) => n + w.length, 0) * (LH * 0.92) + 2;
        ensure(h);
        font('bold', XL_PT(8)); doc.text(label, M, y); doc.text(':', colonX, y);
        wrapped.forEach((wl, i) => {
            const last = highlightLast && i === wrapped.length - 1;
            wl.forEach(t => {
                font(last ? 'bold' : 'normal', XL_PT(8));
                if (last) { doc.setFillColor(...C.amber); doc.rect(valueX - 0.4, y - 2.3, doc.getTextWidth(t) + 0.8, 3, 'F'); font('bold', XL_PT(8)); }
                doc.text(t, valueX, y);
                y += LH * 0.92;
            });
        });
        y += 3;
    };
    block(P.legal, legal, true);
    block(P.special, special, false);

    // ── Sayfa altı: logo şeridi + sayfa no ──
    if (!logos) warnings.push('Sayfa altı logo şeridi yüklenemedi; dosya logosuz oluşturuldu.');
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
        doc.setPage(i);
        if (logos) {
            const w = Math.min(logos.w * 8.5 / logos.h, 70), h = w * logos.h / logos.w;
            doc.addImage(logos.dataUrl, 'PNG', M, PH - 5 - h, w, h);
        }
        font('normal', 6.5);
        if (offer.options?.footer_code) doc.text(offer.options.footer_code, PW / 2, PH - 6, { align: 'center' });
        doc.text(L_(offer).page(i, n), PW - M, PH - 6, { align: 'right' });
    }

    if (totals.missingKg) warnings.push(`${totals.missingKg} kalemin ürün kartında net ağırlık yok — net ağırlık eksik hesaplandı. "Net Ağırlık" kutusundan elle düzeltebilirsiniz.`);
    if (totals.missingGrossKg) warnings.push(`${totals.missingGrossKg} kalemde ağırlık yok — brüt ağırlık eksik hesaplandı. "Brüt Ağırlık" kutusuna yazın.`);
    if (totals.missingPallet) warnings.push(`${totals.missingPallet} kalemde palet başı adet yok — palet sayısına katılmadı.`);
    if (!offer.proforma?.bank?.iban) warnings.push('Banka hesabı seçilmemiş — banka bilgileri boş çıktı.');
    return { doc, fileName: offerFileBase(offer) + '.pdf', warnings };
}

// ══════════════════════════════════════════════════════════════════
//  EXCEL — şablondaki gibi formüllü: PALLETS = adet / palet başı adet,
//  AMOUNT = adet × net, LIST PRICE ve DISCOUNT % gizli sütun; banka kodu
//  gizli "Banka Bilgileri" sayfasından açılır listeyle seçilir (D399 + VLOOKUP).
// ══════════════════════════════════════════════════════════════════
export async function buildProformaExcel(offer, productImages, bankAccounts = []) {
    const logo = await loadBrand('logo', LOGO_URL, 900);
    const logos = await loadBrand('pf-logos', LOGOS_URL, 1200);
    const warnings = [];
    const L = L_(offer), P = PF(offer);
    const cur = offer.currency;
    const curSym = CURRENCY_SYMBOL[cur] || cur;
    const totals = proformaTotals(offer);

    // Görünen sütunlar + gizli liste/iskonto (net'ten önce) + baskı alanı dışında yardımcılar
    const vis = proformaColumns(offer);
    const before = vis.filter(c => !['net', 'amount'].includes(c.key));
    const cols = [
        ...before,
        { key: 'list', label: P.cols.list, xlW: 8.43, hidden: true },
        { key: 'discount', label: P.cols.discount, xlW: 8.71, hidden: true },
        { key: 'net', label: P.cols.net, xlW: 8 },
        { key: 'amount', label: P.cols.amount, xlW: 13.57 },
    ];
    // qty iki hücre: sayı + "pcs." (şablonda J + K)
    const qi = cols.findIndex(c => c.key === 'qty');
    cols.splice(qi + 1, 0, { key: 'unit', label: '', xlW: 4.57 });
    const printN = cols.length;
    cols.push(
        { key: 'gap', label: '', xlW: 1.71 },
        { key: 'per_pallet', label: 'Prod. Qty per Pallet', xlW: 9 },
        { key: 'net_kg', label: 'Net Kg (unit)', xlW: 8 },
        { key: 'gross_kg', label: 'Gross Kg (unit)', xlW: 8 },
    );
    const N = cols.length;
    const ci = key => cols.findIndex(c => c.key === key) + 1;
    const col = key => colLetter(ci(key));
    const descCol = ci('description'), codeCol = ci('code'), colourCol = descCol + 1;
    const sellerEnd = Math.max(2, codeCol - 1);
    const dPt = Math.round(descSize(offer) / 0.662 * 2) / 2;
    const dBold = descBold(offer);

    const { wb, ws, kit } = newExcelSheet(L.titles.proforma, cols.map(c => c.xlW));
    const { colPx, setH, rowPx, colLeft, placeImage, f, thin, thick, solid, merge, put, outline } = kit;
    cols.forEach((c, i) => { if (c.hidden) ws.getColumn(i + 1).hidden = true; });
    // Başlık ve alıcı kutusu yalnızca baskı alanına yayılsın
    writeExcelHeader(kit, offer, logo, { descCol, codeCol, colourCol, sellerEnd, N: printN });

    // ── Tablo başlığı ──
    setH(17, 6);
    const hRow = 18;
    setH(hRow, 24);
    cols.forEach((c, i) => {
        if (c.key === 'gap') return;
        if (c.key === 'unit') return;
        put(hRow, i + 1, c.label, f({ size: 8, color: { argb: c.key === 'net' ? argb(C.blue) : 'FF000000' } }), {
            alignment: { horizontal: 'center', vertical: 'middle', wrapText: true },
            border: { top: thin, left: thin, right: thin, bottom: thick },
        });
    });
    merge(hRow, ci('qty'), hRow, ci('unit'));
    ws.getCell(hRow, ci('qty')).border = { top: thin, left: thin, right: thin, bottom: thick };

    const descPx = colPx(descCol) - 8;
    const charPx = dPt * 0.6 * 96 / 72;
    const perLine = Math.max(10, Math.floor(descPx / charPx));

    const items = offer.items || [];
    const picCol = ci('picture');
    const first = hRow + 1;
    const pics = [];
    items.forEach((it, k) => {
        const r = first + k;
        const runs = descRuns(it);
        const lines = runs.map(x => x.t).join('').split('\n').reduce((n, para) => n + Math.max(1, Math.ceil(para.length / perLine)), 0);
        setH(r, Math.max(42, Math.ceil(lines * dPt * 1.3 + 8)));
        const R = n => `${col(n)}${r}`;

        cols.forEach((c, i) => {
            if (c.key === 'gap') return;
            const cell = ws.getCell(r, i + 1);
            if (i < printN) cell.border = { top: thin, left: c.key === 'unit' ? undefined : thin, right: c.key === 'qty' ? undefined : thin, bottom: k === items.length - 1 ? thick : thin };
            const left = ['type', 'serie', 'code', 'description', 'hole'].includes(c.key);
            const single = ['code', 'net', 'pallets', 'qty', 'amount', 'list', 'discount'].includes(c.key);
            cell.alignment = { horizontal: left ? 'left' : (c.key === 'amount' ? 'right' : (c.key === 'qty' ? 'right' : 'center')), vertical: 'middle', ...(single ? { shrinkToFit: true } : { wrapText: true }) };
            cell.font = f();
            switch (c.key) {
                case 'picture': break;
                case 'description':
                    cell.value = { richText: runs.map(x => ({ text: x.t, font: f({ size: dPt, bold: dBold || !!x.b, color: { argb: x.c ? 'FF' + x.c : 'FF000000' } }) })) };
                    break;
                case 'qty': cell.value = num(it.qty); break;
                case 'unit': cell.value = P.pcs; cell.alignment = { horizontal: 'left', vertical: 'middle' }; break;
                case 'pallets': {
                    const p = itemPallets(it);
                    cell.value = { formula: `IF(AND(ISNUMBER(${R('qty')}),${R('per_pallet')}>0),${R('qty')}/${R('per_pallet')},"-")`, result: p == null ? '-' : p };
                    cell.numFmt = '0.00';
                    cell.font = f({ color: { argb: argb(C.red) } });
                    break;
                }
                case 'list': cell.value = num(it.list_price); cell.numFmt = `#,##0.00 "${curSym}"`; break;
                case 'discount': {
                    const lp = num(it.list_price), np = num(it.net_price);
                    cell.value = { formula: `IF(AND(${R('list')}>0,ISNUMBER(${R('net')})),1-${R('net')}/${R('list')},"")`, result: lp > 0 && np != null ? 1 - np / lp : '' };
                    cell.numFmt = '0.00%';
                    break;
                }
                case 'net':
                    cell.value = num(it.net_price);
                    cell.numFmt = `#,##0.00 "${curSym}"`;
                    cell.font = f({ color: { argb: argb(C.blue) } });
                    break;
                case 'amount':
                    cell.value = { formula: `IF(ISNUMBER(${R('qty')}),${R('qty')}*${R('net')},"")`, result: num(it.qty) == null ? '' : itemAmount(it) };
                    cell.numFmt = `#,##0.00 "${curSym}"`;
                    break;
                case 'per_pallet': cell.value = num(it.pallet_qty); cell.font = f({ bold: false }); break;
                case 'net_kg': cell.value = num(it.net_kg); cell.font = f({ bold: false }); break;
                case 'gross_kg': {
                    // Ürün kartında brüt yoksa net + %10 tahmini (italik = tahmin).
                    const g = itemGrossKg(it);
                    cell.value = g.kg;
                    cell.font = f({ bold: false, italic: g.estimated });
                    break;
                }
                case 'hole': cell.value = (it.hole || '').trim() || '-'; break;
                default: cell.value = (it[c.key] ?? '').toString();
            }
        });
        const img = it.image_path ? productImages.get(it.image_path) : null;
        if (img && picCol) pics.push({ img, row: r });
    });
    for (const p of pics) await addCellImage(wb, ws, p.img, picCol, p.row, colPx(picCol), rowPx(p.row));

    // ── TOTAL satırı ──
    const last = first + Math.max(items.length, 1) - 1;
    const tRow = last + 1;
    setH(tRow, 14);
    const rng = key => `${col(key)}${first}:${col(key)}${last}`;
    merge(tRow, descCol, tRow, descCol);
    put(tRow, descCol, P.total, f(), { alignment: { horizontal: 'center', vertical: 'middle' } });
    put(tRow, ci('qty'), { formula: `SUM(${rng('qty')})`, result: totals.qty }, f(), { alignment: { horizontal: 'right' } });
    put(tRow, ci('unit'), P.pcs, f());
    put(tRow, ci('pallets'), { formula: `SUM(${rng('pallets')})`, result: totals.pallets }, f({ color: { argb: argb(C.red) } }), { numFmt: '0.##', alignment: { horizontal: 'center' } });
    put(tRow, ci('amount'), { formula: `SUM(${rng('amount')})`, result: totals.amount }, f(), { numFmt: `#,##0.00 "${curSym}"`, alignment: { horizontal: 'right' } });
    outline(tRow, 1, tRow, printN);
    outline(tRow, ci('qty'), tRow, ci('unit'));
    const amountTotalRef = `${col('amount')}${tRow}`;

    // ── Alt bölüm ──
    // Etiket A:B birleşik değil — sol blok etiketi A'da (geniş), ':' + değer B'de.
    // Excel'de etiket sütunu (resim) dar olduğu için etiket birleşik hücreye yazılır.
    // Değer sütunu kod sütunu; tür+seri gizliyse etikete yer kalsın diye tanım sütunu.
    const VAL = codeCol >= 3 ? codeCol : descCol;
    const LBL1 = 1, LBL2 = VAL - 1;
    const RL = colourCol, RC = ci('amount') - 1, RV = ci('amount'); // sağ blok: etiket renk.., ':' net önü, değer tutar
    const COLON_FMT = '": "@';      // formülle gelen metnin önüne ": " (şablondaki iki nokta)

    let r = tRow + 2;
    // 1) terimler + masraf kutusu
    const terms = termRows(offer);
    const costs = costRows(offer);
    const termStart = r;
    terms.forEach(t => t.lines.forEach((ln, i) => {
        merge(r, LBL1, r, LBL2);
        if (i === 0) put(r, LBL1, t.label, f({ size: 8 }));
        put(r, VAL, (i === 0 ? ': ' : '  ') + ln, f({ size: 8 }));
        r++;
    }));
    let cr = termStart;
    const costRefs = [];
    costs.forEach((c, i) => {
        merge(cr, RL, cr, RC - 1);
        put(cr, RL, c.label, f({ size: 8 }));
        put(cr, RC, ':', f({ size: 8 }), { alignment: { horizontal: 'center' } });
        put(cr, RV, c.value, f({ size: 8 }), { numFmt: `#,##0.00 "${cur}"`, alignment: { horizontal: 'right' } });
        costRefs.push(`${col('amount')}${cr}`);
        if (i === costs.length - 1) for (let k = RL; k <= RV; k++) ws.getCell(cr, k).border = { bottom: thick };
        cr++;
    });
    merge(cr, RL, cr, RC - 1);
    put(cr, RL, deliveryLabel(offer), f({ size: 9, color: { argb: argb(C.red) } }));
    put(cr, RC, ':', f({ size: 9, color: { argb: argb(C.red) } }), { alignment: { horizontal: 'center' } });
    put(cr, RV, { formula: `${amountTotalRef}+${costRefs[0]}+${costRefs[1]}+${costRefs[2]}-${costRefs[3]}`, result: totals.grand },
        f({ size: 9, color: { argb: argb(C.red) } }), { numFmt: `#,##0.00 "${cur}"`, alignment: { horizontal: 'right' } });
    outline(termStart, RL, cr, RV);
    r = Math.max(r, cr + 1) + 1;

    // 2) lojistik + satıcı kutusu
    const lg = offer.proforma?.logistics || {};
    const logiStart = r;
    const netF = lg.net_override != null && lg.net_override !== '' ? Number(lg.net_override)
        : { formula: `SUMPRODUCT(${rng('qty')},${rng('net_kg')})`, result: totals.net };
    const grossF = lg.gross_override != null && lg.gross_override !== '' ? Number(lg.gross_override)
        : { formula: `SUMPRODUCT(${rng('qty')},${rng('gross_kg')})`, result: totals.gross };
    const logiRows = [
        [P.totalQty, { formula: `${col('qty')}${tRow}`, result: totals.qty }, P.unitPcs, null, '0'],
        [P.totalPallet, { formula: `${col('pallets')}${tRow}`, result: totals.pallets }, P.unitPallets, null, '0.##'],
        [P.netWeight, netF, P.unitKgs, null, '#,##0.00'],
        [P.grossWeight, grossF, P.unitKgs, null, '#,##0.00'],
        [P.transport, lg.transport_mode || '', null, null, null],
    ];
    // Palet ölçüleri + palet notu alt alta (TOTAL PALLET satırından başlar; gerekirse blok uzar).
    // Sağdaki satıcı kutusu RL'de başladığı için not, değerin hemen sağındaki sütuna yazılır;
    // birim (Pcs./Pallets/Kgs.) o zaman sayı biçimine eklenir (": 14,9 Pallets").
    // Değer sütunu ile kutu arasında yer yoksa (tür+seri gizli) notlar bloğun altına iner.
    const sideLines = pfSideLines(lg);
    const noteCol = VAL + 1 < RL ? VAL + 1 : null;
    if (noteCol) {
        while (logiRows.length < sideLines.length + 1) logiRows.push([null, null, null, null, null]);
        sideLines.forEach((s, i) => { logiRows[i + 1][3] = s; });
    }
    let transportRow = r;
    logiRows.forEach(([label, value, unit, note, fmt]) => {
        if (label) {
            merge(r, LBL1, r, LBL2);
            put(r, LBL1, label, f({ size: 8 }));
            const c = put(r, VAL, value, f({ size: 8 }), { alignment: { horizontal: 'left' } });
            const u = unit ? ` "${unit.replace(/"/g, '')}"` : '';
            c.numFmt = fmt ? `": "${fmt}${u}` : COLON_FMT;
            if (label === P.transport) transportRow = r;
        }
        if (note) put(r, noteCol, note, f({ size: 8 }));
        r++;
    });
    if (!noteCol) sideLines.forEach(s => { put(r, VAL, s, f({ size: 8 })); r++; });
    const transportCell = ws.getCell(transportRow, VAL);

    // satıcı kutusu
    merge(logiStart, RL, logiStart, RV);
    put(logiStart, RL, P.sellerInfo, f({ size: 8 }), { fill: solid(C.grey), alignment: { horizontal: 'center' } });
    merge(logiStart + 1, RL, logiStart + 4, RV);
    put(logiStart + 1, RL, `${offer.terms?.seller_name || ''}\n${offer.terms?.seller_title || ''}`, f({ size: 8 }),
        { alignment: { horizontal: 'center', vertical: 'middle', wrapText: true } });
    outline(logiStart, RL, logiStart + 4, RV);
    r += 1;

    // 3) banka bloğu (gizli "Banka Bilgileri" sayfası + açılır liste + DÜŞEYARA)
    const bankWs = wb.addWorksheet('Banka Bilgileri', { state: 'hidden' });
    bankWs.columns = [{ width: 28 }, { width: 44 }, { width: 36 }, { width: 14 }, { width: 8 }, { width: 16 }, { width: 34 }, { width: 12 }, { width: 3 }, { width: 22 }];
    bankWs.addRow(['CODE', 'COMPANY NAME', 'BANK NAME', 'BRANCH', 'CURRENCY', 'ACCOUNT NO', 'IBAN', 'SWIFT', '', 'TRANSPORT MODE']);
    const accs = bankAccounts.length ? bankAccounts : (offer.proforma?.bank?.code ? [offer.proforma.bank] : []);
    accs.forEach(a => bankWs.addRow([a.code, a.company_name, a.bank_name, a.branch, a.currency, a.account_no, a.iban, a.swift]));
    TRANSPORT_MODES.forEach((m, i) => { bankWs.getCell(i + 2, 10).value = m; });
    const bankLast = Math.max(2, accs.length + 1);
    transportCell.dataValidation = { type: 'list', allowBlank: true, formulae: [`'Banka Bilgileri'!$J$2:$J$${TRANSPORT_MODES.length + 1}`] };

    const b = offer.proforma?.bank || {};
    const codeRow = r;
    const banks = bankRows(offer);
    banks.forEach((row, i) => {
        merge(r, LBL1, r, LBL2);
        const grey = row.key === 'code';
        put(r, LBL1, row.label, f({ size: grey ? 7 : 8, bold: !grey, color: { argb: grey ? 'FF969696' : 'FF000000' } }));
        let value;
        if (grey) value = b.code || '';   // açılır listeyle eşleşsin diye ":" biçimle eklenir
        else if (accs.length) value = { formula: `IFERROR(VLOOKUP($${colLetter(VAL)}$${codeRow},'Banka Bilgileri'!$A$2:$H$${bankLast},${i + 1},FALSE),"")`, result: row.value };
        else value = row.value;
        put(r, VAL, value, f({ size: grey ? 7 : 8, bold: !grey, color: { argb: grey ? 'FF969696' : 'FF000000' } }), { numFmt: COLON_FMT });
        if (grey && accs.length) ws.getCell(r, VAL).dataValidation = { type: 'list', allowBlank: true, formulae: [`'Banka Bilgileri'!$A$2:$A$${bankLast}`] };
        r++;
    });
    for (let k = codeRow; k < r; k++) ws.getCell(k, VAL).alignment = { horizontal: 'left' };
    const pay = splitLines(offer.terms?.payment);
    (pay.length ? pay : ['']).forEach((ln, i) => {
        merge(r, LBL1, r, LBL2);
        if (i === 0) put(r, LBL1, P.payment, f({ size: 8, color: { argb: argb(C.red) } }));
        put(r, VAL, (i === 0 ? ': ' : '  ') + ln, f({ size: 8, color: { argb: argb(C.red) } }));
        r++;
    });

    // alıcı onay kutusu
    merge(codeRow + 1, RL, codeRow + 1, RV);
    put(codeRow + 1, RL, P.buyerConfirm, f({ size: 8 }), { fill: solid(C.grey), alignment: { horizontal: 'center' } });
    merge(codeRow + 2, RL, Math.max(codeRow + 6, r - 1), RV);
    put(codeRow + 2, RL, P.signHere, f({ size: 8, bold: false, italic: true, color: { argb: argb(C.red) } }), { alignment: { horizontal: 'center', vertical: 'middle' } });
    outline(codeRow + 1, RL, Math.max(codeRow + 6, r - 1), RV);
    r = Math.max(r, codeRow + 7) + 1;

    // 4) yasal + 5) özel talimatlar
    const textBlock = (label, lines, highlightLast) => {
        lines.forEach((ln, i) => {
            merge(r, LBL1, r, LBL2);
            if (i === 0) put(r, LBL1, label, f({ size: 8 }));
            const last = highlightLast && i === lines.length - 1;
            put(r, VAL, (i === 0 ? ': ' : '  ') + ln, f({ size: 8, bold: last }), last ? { fill: solid(C.amber) } : {});
            r++;
        });
        r++;
    };
    textBlock(P.legal, splitLines(offer.terms?.legal), true);
    textBlock(P.special, splitLines(offer.terms?.notes), false);

    // Logo şeridi (Excel sayfa altına resim koyamıyor; şablondaki şerit en alta yerleştirilir)
    if (logos) {
        setH(r, 15); setH(r + 1, 15); setH(r + 2, 15);
        const s = { w: 300, h: 300 * logos.h / logos.w };
        placeImage(logos, 'png', 4, r, 0, s.w, s.h);
        r += 3;
    }

    ws.pageSetup.printArea = `A1:${colLetter(printN)}${r}`;
    ws.pageSetup.printTitlesRow = `${hRow}:${hRow}`;
    const fc = offer.options?.footer_code ? offer.options.footer_code.replace(/&/g, '&&') : '';
    ws.headerFooter.oddFooter = `&L&8${fc}&R&8Page &P / &N`;

    const buf = await wb.xlsx.writeBuffer();
    return {
        blob: new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        fileName: offerFileBase(offer) + '.xlsx',
        warnings,
    };
}

function colLetter(n) {
    let s = '';
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
}
