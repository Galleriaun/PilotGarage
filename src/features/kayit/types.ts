import type { OdemeYontemi } from '../../lib/types'

export type KayitDurum = 'AKTIF' | 'BEKLENEN' | 'TAMAMLANDI'

export interface Paket {
  id: string
  name: string
  price: number | string // NUMERIC arrives as JSON number via PostgREST
}

export interface KayitFoto {
  id: string
  kayit_id: string
  storage_path: string
  created_at: string
}

export interface Kayit {
  id: string
  business_id: string
  musteri_adi: string
  plaka: string
  marka: string
  model: string
  yil: number | null
  km: number | null
  ruhsat_no: string
  paket_id: string | null
  tarih: string // YYYY-MM-DD
  /** "HH:MM:SS" (time column) or null — 30-min slots 07:00–21:00. */
  baslangic_saati: string | null
  bitis_saati: string | null
  durum: KayitDurum
  notlar: string
  /** Müşteri cep no, ulusal kısım "5XXXXXXXXX" (035); '' = girilmedi. */
  musteri_tel: string
  /** Finans kaydında baştan girilen tutar/yöntem/komisyon (034); yoksa null. */
  tutar: number | string | null
  odeme_yontemi: OdemeYontemi | null
  komisyon: number | string | null
  /** Fatura bilgisi (066) — finans-only yazılır. 066 çalışmadan önce kolon
   *  yoktur ve alanlar undefined gelir (KAYIT_SELECT `*`), o yüzden opsiyonel. */
  fatura_no?: string | null
  fatura_tarihi?: string | null
  fatura_kesildi?: boolean
  kdv_orani?: number
  /** 067 müşteri tipi — kolon yoksa undefined */
  musteri_tipi?: string | null
  /** 068 Cari (Vadeli): bağlı cari (embed) ve ondan doğan borcun durumu */
  cari_isletme_id?: string | null
  cari?: { id: string; name: string } | null
  vadeli_borc?: { kasa_durumu: 'YOK' | 'BEKLIYOR' | 'YANSIDI' }[]
  /** 069 dış sistemden aktarılan iş: kaynak (EKSPER…) ve oradaki iş emri no */
  harici_kaynak?: string | null
  harici_id?: string | null
  /** Set = a silme isteği is waiting in the Onay queue (013). RPC-only. */
  silme_talebi_by: string | null
  silme_talebi_at: string | null
  created_at: string
  paket: Paket | null
  fotograflar: KayitFoto[]
  /** The kayıt's queued gelir(ler) — empty for Personel (islemler RLS). */
  gelirler: { durum: 'BEKLIYOR' | 'ONAYLANDI' | 'REDDEDILDI' }[]
  /** NULL = deleted account. */
  creator: { full_name: string } | null
}

export interface KayitFields {
  musteri_adi: string
  musteri_tel: string
  plaka: string
  marka: string
  model: string
  yil: number | null
  km: number | null
  ruhsat_no: string
  paket_id: string | null
  tarih: string
  baslangic_saati: string | null
  bitis_saati: string | null
  notlar: string
  /** 067 — null = seçilmedi */
  musteri_tipi: string | null
}

/** Finance-only kayıt fields, set at creation (034). NUMERIC values as strings. */
export interface KayitFinansAlanlari {
  tutar: string | null
  odeme_yontemi: OdemeYontemi | null
  komisyon: string | null
  /** 068 Cari (Vadeli) — null = vadeli değil */
  cari_isletme_id: string | null
}
