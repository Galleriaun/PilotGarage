// Sayfalı çekim (src/lib/sayfala.ts) satırları id sırasıyla döndürür; ekranın
// beklediği sıra bu yardımcılarla istemcide kurulur. Girdi değiştirilmez.
// Test: scripts/test-siralama.mts

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** created_at artan, eşitlikte id artan — Onay kuyruğu (en eski önce). */
export function eskidenYeniye<T extends { id: string; created_at: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => cmp(a.created_at, b.created_at) || cmp(a.id, b.id))
}

/** tarih azalan → created_at azalan → id azalan — personel ödeme geçmişi. */
export function odemeSirasi<T extends { id: string; tarih: string; created_at: string }>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) => cmp(b.tarih, a.tarih) || cmp(b.created_at, a.created_at) || cmp(b.id, a.id),
  )
}
