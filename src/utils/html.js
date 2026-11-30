// innerHTML'e basılan her veritabanı metni bu fonksiyondan geçmeli.
// Müşteri adı, e-posta, denetim kaydı özeti vb. kullanıcı girdisidir; kaçışsız
// basılırsa "<img onerror=...>" gibi bir değer başka kullanıcının oturumunda çalışır.
export function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
}
