import { tumSayfalar } from '../../lib/sayfala.ts'

type Sayfa<T> = PromiseLike<{ data: T[] | null; error: unknown }>

/**
 * Mesai satırlarını sayfalı çeker (1000 satır sınırı — src/lib/sayfala.ts) ve
 * ekranın beklediği sırayı kurar: created_at azalan, eşitlikte id azalan.
 * Saat raporu bu satırlardan GİRİŞ→ÇIKIŞ eşleştirdiği için eksik satır eksik
 * saat demektir; rapor sorguları kırpılmamalı.
 */
export async function mesaiTumSayfalar<T extends { id: string; created_at: string }>(
  sayfaGetir: (sonId: string | null, limit: number) => Sayfa<T>,
): Promise<T[]> {
  const rows = await tumSayfalar(sayfaGetir)
  return rows.sort((a, b) =>
    a.created_at === b.created_at
      ? a.id < b.id ? 1 : a.id > b.id ? -1 : 0
      : a.created_at < b.created_at ? 1 : -1,
  )
}
