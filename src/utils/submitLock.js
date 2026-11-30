// Kaydet / Siparişe Gönder gibi butonlara çift tıklanınca aynı kaydın iki kez
// oluşmasını engeller. Aynı `key` ile çalışan bir işlem bitmeden yenisi başlamaz;
// süre boyunca ilgili butonlar kilitlenir, sonra eski durumlarına döner
// (yetki kilidi — applyEditLock — ile kapatılmış buton kapalı kalır).
const running = new Set();

export function isLocked(key) {
    return running.has(key);
}

export async function runLocked(key, buttons, fn) {
    if (running.has(key)) return undefined;
    running.add(key);
    const btns = (buttons || []).filter(Boolean);
    const prev = btns.map(b => b.disabled);
    btns.forEach(b => { b.disabled = true; });
    try {
        return await fn();
    } finally {
        running.delete(key);
        btns.forEach((b, i) => { b.disabled = prev[i]; });
    }
}

// Form submit handler'ını sarar: işlem sürerken formun submit butonları
// (form="id" ile dışarıda duranlar dahil) + ek butonlar kilitlenir.
export function lockedSubmit(key, form, handler, extraButtons = []) {
    return (e) => {
        e.preventDefault();
        const buttons = [
            ...form.querySelectorAll('button[type="submit"]'),
            ...(form.id ? document.querySelectorAll(`button[type="submit"][form="${form.id}"]`) : []),
            ...extraButtons,
        ];
        return runLocked(key, buttons, () => handler(e));
    };
}
