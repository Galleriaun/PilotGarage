// Plaka: kayıtlarda yazım hataları ve çift kayıtlar sık (35FU507 / 35AFU507).
// Saklanan biçim boşluksuz büyük harf; TR kuralına uymayan plaka engellenmez
// (yabancı plaka olabilir), yalnızca uyarılır.

/** "35 abc-123" → "35ABC123" (Türkçe büyük harf, harf/rakam dışı atılır) */
export function plakaNormalize(raw: string): string {
  return raw
    .toLocaleUpperCase('tr-TR')
    .replace(/İ/g, 'I')
    .replace(/[^0-9A-ZÇĞÖŞÜ]/g, '')
}

const TR = /^(\d{2})([A-Z]{1,3})(\d{2,4})$/

/** İl kodu 01–81; 1 harf → 4 rakam, 2 harf → 3–4 rakam, 3 harf → 2–3 rakam */
export function plakaGecerli(norm: string): boolean {
  const m = TR.exec(norm)
  if (!m) return false
  const il = Number(m[1])
  if (il < 1 || il > 81) return false
  const harf = m[2]!.length
  const rakam = m[3]!.length
  if (harf === 1) return rakam === 4
  if (harf === 2) return rakam === 3 || rakam === 4
  return rakam === 2 || rakam === 3
}

/** "35ABC123" → "35 ABC 123"; TR biçimine uymayan olduğu gibi döner */
export function plakaBicimle(plaka: string): string {
  const norm = plakaNormalize(plaka)
  const m = TR.exec(norm)
  return m ? `${m[1]} ${m[2]} ${m[3]}` : norm
}

function mesafe(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!
    prev[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]!
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1))
      diag = tmp
    }
  }
  return prev[b.length]!
}

export interface PlakaSatir {
  id: string
  plaka: string
  tarih: string
}

const GUN = 86_400_000

/**
 * ±`gun` gün içindeki aynı (ayni=true) ya da tek harf farklı plakalar.
 * Önce aynılar, sonra tarihe göre yeni → eski.
 */
export function benzerPlakalar<T extends PlakaSatir>(
  plaka: string,
  tarih: string,
  rows: T[],
  haricId?: string,
  gun = 30,
): (T & { ayni: boolean })[] {
  const norm = plakaNormalize(plaka)
  if (norm.length < 5) return []
  const ref = Date.parse(`${tarih}T00:00:00Z`)
  const out: (T & { ayni: boolean })[] = []
  for (const r of rows) {
    if (r.id === haricId) continue
    if (Math.abs(Date.parse(`${r.tarih}T00:00:00Z`) - ref) > gun * GUN) continue
    const d = mesafe(norm, plakaNormalize(r.plaka))
    if (d <= 1) out.push({ ...r, ayni: d === 0 })
  }
  return out.sort((a, b) => Number(b.ayni) - Number(a.ayni) || b.tarih.localeCompare(a.tarih))
}
