// Kayıt saat dilimleri (yarım saatlik). Dükkân hafta içi 07:00, hafta sonu 08:00'de
// açılır (owner 2026-12-10); 21:00'e kadar seçilebilir ki eski kayıtların saati kaybolmasın.
const dilimler = (basDk: number, adet: number): string[] =>
  Array.from({ length: adet }, (_, i) => {
    const mins = basDk + i * 30
    return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
  })

/** Kayıt başlangıç/bitiş saati: 07:00–21:00 */
export const SAAT_OPTIONS: string[] = dilimler(7 * 60, 29)

/**
 * 060: mesai kapanış saati için daha geniş liste (06:00–23:00).
 * ÜST SINIR 23:00 BİLEREK: otomatik kapatma kapanış+5'te çalışır, 23:00 ile
 * bu 23:05 eder ve gün sınırını hiç aşmaz.
 */
export const KAPANIS_SAAT_OPTIONS: string[] = dilimler(6 * 60, 35)
