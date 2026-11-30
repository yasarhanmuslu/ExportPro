// Supabase (PostgREST) tek sorguda en fazla 1000 satır döndürür ve sınırı aşınca
// UYARI VERMEZ — liste sessizce eksik gelir. Büyüyen tablolar bu yardımcıyla çekilmeli.
//
// Kullanım (sorguyu her sayfa için yeniden kuran bir fonksiyon verilir):
//   const { data, error } = await fetchAllRows(() =>
//       supabase.from('urunler').select('id, stok_kodu').order('stok_kodu'));
//
// Sorguda .order() yoksa sayfalar arası sıra kararsız olabileceği için 'id' ile sıralanır.
const PAGE_SIZE = 1000;

export async function fetchAllRows(buildQuery, { orderBy = 'id' } = {}) {
    const rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
        let q = buildQuery();
        // Kullanıcı sıralaması korunur; ek olarak id ile kararlı ikincil sıralama.
        if (orderBy) q = q.order(orderBy, { ascending: true });
        const { data, error } = await q.range(from, from + PAGE_SIZE - 1);
        if (error) return { data: null, error };
        rows.push(...(data || []));
        if (!data || data.length < PAGE_SIZE) break;
    }
    return { data: rows, error: null };
}
