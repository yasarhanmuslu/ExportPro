// Tarih yardımcıları — Türkiye UTC+3 olduğu için `new Date().toISOString().slice(0, 10)`
// gece 00:00–03:00 arasında bir ÖNCEKİ günü verir. "Bugün" ve dosya adı tarihleri
// her zaman yerel takvime göre üretilmeli.

const pad = n => String(n).padStart(2, '0');

// Yerel takvim günü, YYYY-MM-DD. Parametresiz çağrı = bugün.
export function localISODate(d = new Date()) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Excel seri numarası (1 = 1900-01-01, Excel'in 1900 artık yıl hatası dahil) -> YYYY-MM-DD.
// UTC üzerinden hesaplanır; yerel saatle hesaplamak İstanbul'da tarihi bir gün geri kaydırır.
export function excelSerialToISO(serial) {
    const n = Number(serial);
    if (!Number.isFinite(n)) return null;
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
    return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}
