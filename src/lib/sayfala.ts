// Supabase (PostgREST) yanıt başına en fazla 1000 satır döndürür (varsayılan
// max_rows). Sayfalamasız bir select bu sınırı SESSİZCE uygular: hata yok,
// sadece eksik veri. Bakiye/toplam gibi her satırı toplayan sorgular bu yüzden
// mutlaka buradan geçmeli (2026-12 bulgu: 1000+ onaylı işlemde 10.000 ₺ gelir
// bakiyeyi yalnızca +1.000 ₺ artırıyordu — en eski satır pencereden düşüyordu).

export const MAX_ROWS = 1000
const MAX_SAYFA = 500

type Sayfa<T> = PromiseLike<{ data: T[] | null; error: unknown }>

/**
 * id'ye göre keyset sayfalama: `sayfaGetir(sonId, limit)` sorguyu
 * `.gt('id', sonId)` (sonId null değilse) + `.order('id')` + `.limit(limit)`
 * ile kurmalı. BOŞ sayfa gelene kadar döner — sunucu sınırı daha düşük
 * ayarlansa bile eksik bırakmaz. Dönüş id'ye göre artan sıradadır; ekranın
 * istediği sırayı çağıran kendisi kurar.
 */
export async function tumSayfalar<T extends { id: string }>(
  sayfaGetir: (sonId: string | null, limit: number) => Sayfa<T>,
): Promise<T[]> {
  const tum: T[] = []
  let sonId: string | null = null
  for (let i = 0; i < MAX_SAYFA; i++) {
    const { data, error } = await sayfaGetir(sonId, MAX_ROWS)
    if (error) throw error instanceof Error ? error : new Error(String((error as { message?: string }).message ?? error))
    if (!data || data.length === 0) return tum
    tum.push(...data)
    sonId = data[data.length - 1].id
  }
  throw new Error('Çok fazla satır — sayfalama sınırı aşıldı.')
}
