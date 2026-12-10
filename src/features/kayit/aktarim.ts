// eksper.mobi günlük aktarımının sağlığı. Yerel görev her akşam 20:30
// (İstanbul) Arabam.com işlerini `harici_is_emri_aktar` ile yazar; 8-9.12.2026
// akşamları hiçbir şey yazmadı ve fark edilmedi. Bu modül son aktarımı ve
// beklenen çalışmanın gelip gelmediğini hesaplar (İstanbul = UTC+3, DST yok).

export interface AktarimKayit {
  harici_kaynak?: string | null
  created_at: string
}

export interface AktarimDurumu {
  /** son aktarılan kaydın created_at'i (yoksa null) */
  son: string | null
  /** son aktarımın yapıldığı İstanbul gününde aktarılan iş sayısı */
  sonAdet: number
  /** çalışmış olması gereken son akşamın günü (YYYY-MM-DD, İstanbul) */
  beklenenGun: string
  /** o akşamın aktarımı yok */
  gecikti: boolean
}

const SAAT = 3_600_000
const IST = 3 * SAAT
/** 20:30 çalışmasına 30 dk tampon: 21:00'dan sonra bugünün çalışması beklenir */
const TAMPON_DK = 21 * 60
/** bu saatten (İstanbul) sonra yazılan aktarım o akşamın çalışması sayılır */
const PENCERE_SAAT = 18

function istGun(ms: number): string {
  return new Date(ms + IST).toISOString().slice(0, 10)
}

export function aktarimDurumu(rows: AktarimKayit[], now: Date, kaynak = 'EKSPER'): AktarimDurumu {
  const aktarilan = rows.filter((r) => r.harici_kaynak === kaynak)
  let son: string | null = null
  let sonMs = -Infinity
  for (const r of aktarilan) {
    const ms = Date.parse(r.created_at)
    if (ms > sonMs) {
      sonMs = ms
      son = r.created_at
    }
  }
  const sonGun = son ? istGun(sonMs) : null
  const sonAdet = sonGun ? aktarilan.filter((r) => istGun(Date.parse(r.created_at)) === sonGun).length : 0

  const nowMs = now.getTime()
  const ist = new Date(nowMs + IST)
  const dk = ist.getUTCHours() * 60 + ist.getUTCMinutes()
  const beklenenGun = istGun(dk >= TAMPON_DK ? nowMs : nowMs - 24 * SAAT)
  // beklenen günün 18:00'i (İstanbul) = 15:00Z
  const pencere = Date.parse(`${beklenenGun}T00:00:00Z`) + (PENCERE_SAAT * SAAT - IST)
  return { son, sonAdet, beklenenGun, gecikti: son == null || sonMs < pencere }
}
