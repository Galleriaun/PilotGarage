import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { istanbulTodayISO, shiftDaysISO } from '../../lib/dates'
import { mesaiTumSayfalar } from './sayfa'

export interface MesaiKayit {
  id: string
  profile_id: string
  tip: 'GIRIS' | 'CIKIS'
  // 060: 'OTOMATIK' yalnızca ÇIKIŞ satırlarında görülür (cron kapattı).
  kaynak: 'IP' | 'KONUM' | 'MANUEL' | 'OTOMATIK'
  mesafe_m: number | null
  created_at: string
  profile?: { full_name: string } | null
}

export interface AcikOturum {
  profileId: string
  name: string
  since: string // GIRIŞ created_at
}

async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getSession()
  const uid = data.session?.user.id
  if (!uid) throw new Error('Oturum bulunamadı — yeniden giriş yapın.')
  return uid
}

/** Current user's own mesai rows for a business (newest first). */
export function useMyMesai(businessId: string) {
  return useQuery({
    queryKey: ['mesai-mine', businessId],
    queryFn: async (): Promise<MesaiKayit[]> => {
      const uid = await currentUserId()
      const { data, error } = await supabase
        .from('mesai_kayitlari')
        .select('id, profile_id, tip, kaynak, mesafe_m, created_at')
        .eq('business_id', businessId)
        .eq('profile_id', uid)
        .order('created_at', { ascending: false })
        .limit(50)
      if (error) throw error
      return data as MesaiKayit[]
    },
    enabled: businessId !== '',
  })
}

/**
 * All staff mesai rows for the finance report, scoped to an Istanbul date
 * range (inclusive, YYYY-MM-DD). `range = null` → all time (paged, no cap).
 * Istanbul is UTC+3 year-round, so the day bounds map cleanly to +03:00.
 */
export function useMesaiKayitlari(
  businessId: string,
  range: { start: string; end: string } | null,
) {
  return useQuery({
    queryKey: ['mesai-all', businessId, range?.start ?? 'all', range?.end ?? 'all'],
    queryFn: async (): Promise<MesaiKayit[]> => {
      // Saat raporu bu satırların eşleşmesi — tek select 1000 satırda
      // sessizce kırpılır, o yüzden sayfalı (src/features/mesai/sayfa.ts)
      return mesaiTumSayfalar<MesaiKayit>((sonId, limit) => {
        let q = supabase
          .from('mesai_kayitlari')
          .select('id, profile_id, tip, kaynak, mesafe_m, created_at, profile:profiles!mesai_kayitlari_profile_id_fkey(full_name)')
          .eq('business_id', businessId)
        if (range) {
          q = q
            .gte('created_at', `${range.start}T00:00:00+03:00`)
            .lte('created_at', `${range.end}T23:59:59.999+03:00`)
        }
        if (sonId !== null) q = q.gt('id', sonId)
        return q.order('id', { ascending: true }).limit(limit) as unknown as PromiseLike<{
          data: MesaiKayit[] | null
          error: unknown
        }>
      })
    },
    enabled: businessId !== '',
  })
}

/** One staff member's mesai rows in a date range — per-person detail screen. */
export function useMesaiKisiKayitlari(
  businessId: string,
  profileId: string,
  range: { start: string; end: string } | null,
) {
  return useQuery({
    queryKey: ['mesai-kisi', businessId, profileId, range?.start ?? 'all', range?.end ?? 'all'],
    queryFn: async (): Promise<MesaiKayit[]> => {
      // Saat raporu bu satırların eşleşmesi — tek select 1000 satırda
      // sessizce kırpılır, o yüzden sayfalı (src/features/mesai/sayfa.ts)
      return mesaiTumSayfalar<MesaiKayit>((sonId, limit) => {
        let q = supabase
          .from('mesai_kayitlari')
          .select('id, profile_id, tip, kaynak, mesafe_m, created_at, profile:profiles!mesai_kayitlari_profile_id_fkey(full_name)')
          .eq('business_id', businessId)
          .eq('profile_id', profileId)
        if (range) {
          q = q
            .gte('created_at', `${range.start}T00:00:00+03:00`)
            .lte('created_at', `${range.end}T23:59:59.999+03:00`)
        }
        if (sonId !== null) q = q.gt('id', sonId)
        return q.order('id', { ascending: true }).limit(limit) as unknown as PromiseLike<{
          data: MesaiKayit[] | null
          error: unknown
        }>
      })
    },
    enabled: businessId !== '' && profileId !== '',
  })
}

/**
 * Who is currently clocked in — anyone whose latest event is a GIRIŞ.
 *
 * Looks back a few days. 060'a kadar bu pencere bir AÇIKTI: hiçbir şey açık
 * oturumu kapatmadığı için 3 günden eski unutulmuş bir oturum bu listeden
 * sessizce düşerdi (raporda hâlâ açık görünürken). 060'ın otomatik kapatması
 * bir oturumun günlerce açık kalmasını engelliyor — ama YALNIZCA
 * `businesses.mesai_bitis_saati` girilmiş işletmelerde. Ayar boşsa eski
 * davranış (ve bu açık) aynen sürer.
 *
 * ÜST SINIR (062): gün girişin duvar saatine göre ikiye bölünür —
 * gündüz [06:00, kapanış), gece [kapanış, 23:59] ∪ [00:00, 06:00).
 * Gece oturumu 6 saatte, önceki günden kalmış bir gündüz oturumu 14 saatte,
 * bugünkü gündüz oturumu ise kapanışta kapanır. En uzunu sonuncusu:
 * kapanış − 06:00, yani en fazla 17 saat (kapanış üst sınırı 23:00).
 * 3 günlük pencere fazlasıyla yeterli.
 */
export function useMesaiAcikOturumlar(businessId: string) {
  return useQuery({
    queryKey: ['mesai-acik', businessId],
    queryFn: async (): Promise<AcikOturum[]> => {
      const since = shiftDaysISO(istanbulTodayISO(), -3)
      const { data, error } = await supabase
        .from('mesai_kayitlari')
        .select(
          'profile_id, tip, created_at, profile:profiles!mesai_kayitlari_profile_id_fkey(full_name)',
        )
        .eq('business_id', businessId)
        .gte('created_at', `${since}T00:00:00+03:00`)
        .order('created_at', { ascending: false })
      if (error) throw error
      const rows = data as unknown as MesaiKayit[]
      const seen = new Set<string>()
      const acik: AcikOturum[] = []
      for (const r of rows) {
        if (seen.has(r.profile_id)) continue // rows are newest-first: first = latest
        seen.add(r.profile_id)
        if (r.tip === 'GIRIS') {
          acik.push({
            profileId: r.profile_id,
            name: r.profile?.full_name || 'İsimsiz',
            since: r.created_at,
          })
        }
      }
      return acik
    },
    enabled: businessId !== '',
  })
}

export interface MesaiKonum {
  konum_lat: number | null
  konum_lng: number | null
  konum_yaricap_m: number
  statik_ipler: string[]
  // 060: kapanış saati ("HH:MM:SS" ya da null). null = otomatik kapatma KAPALI.
  // 062: gece bitiş saati AYARI KALKTI — gece vardiyası artık sabit 6 saat.
  mesai_bitis_saati: string | null
}

export function useMesaiKonum(businessId: string) {
  return useQuery({
    queryKey: ['mesai-konum', businessId],
    queryFn: async (): Promise<MesaiKonum> => {
      const { data, error } = await supabase
        .from('businesses')
        .select('konum_lat, konum_lng, konum_yaricap_m, statik_ipler, mesai_bitis_saati')
        .eq('id', businessId)
        .single()
      if (error) throw error
      return data as MesaiKonum
    },
    enabled: businessId !== '',
  })
}

export function useSaveMesaiKonum() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { businessId: string } & MesaiKonum) => {
      const { error } = await supabase
        .from('businesses')
        .update({
          konum_lat: input.konum_lat,
          konum_lng: input.konum_lng,
          konum_yaricap_m: input.konum_yaricap_m,
          statik_ipler: input.statik_ipler,
          mesai_bitis_saati: input.mesai_bitis_saati,
        })
        .eq('id', input.businessId)
      if (error) throw error
    },
    onSuccess: (_d, { businessId }) => {
      void queryClient.invalidateQueries({ queryKey: ['mesai-konum', businessId] })
    },
  })
}

/** Does the caller's IP alone satisfy the business (office WiFi)? */
export async function checkMesaiIp(businessId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('mesai_ip_uygun', { p_business: businessId })
  if (error) throw error
  return data as boolean
}

/**
 * The caller's public IP as the server sees it (mesai_caller_ip RPC).
 * Used to register the office network with one tap in İşletme Ayarları and
 * to show the device IP when the office-network check fails. Best-effort:
 * returns '' on any error.
 */
export async function mesaiSuAnkiIp(): Promise<string> {
  try {
    const { data, error } = await supabase.rpc('mesai_caller_ip')
    if (error) return ''
    return typeof data === 'string' ? data : ''
  } catch {
    return ''
  }
}

export interface MesaiSonuc {
  kaynak: 'IP' | 'KONUM'
  mesafe_m: number | null
  tip: 'GIRIS' | 'CIKIS'
}

/** Records the giriş/çıkış; server verifies IP/distance and may reject. */
export async function mesaiGirisCikis(
  businessId: string,
  tip: 'GIRIS' | 'CIKIS',
  lat: number | null,
  lng: number | null,
): Promise<MesaiSonuc> {
  const { data, error } = await supabase.rpc('mesai_giris_cikis', {
    p_business: businessId,
    p_tip: tip,
    p_lat: lat,
    p_lng: lng,
  })
  if (error) throw error
  return data as MesaiSonuc
}

export function useInvalidateMesai() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['mesai-mine'] })
    void queryClient.invalidateQueries({ queryKey: ['mesai-all'] })
    void queryClient.invalidateQueries({ queryKey: ['mesai-kisi'] })
    void queryClient.invalidateQueries({ queryKey: ['mesai-acik'] })
  }
}

function useMesaiInvalidateOnSuccess() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['mesai-mine'] })
    void queryClient.invalidateQueries({ queryKey: ['mesai-all'] })
    void queryClient.invalidateQueries({ queryKey: ['mesai-kisi'] })
    void queryClient.invalidateQueries({ queryKey: ['mesai-acik'] })
  }
}

/** Finance-only: add a manual giriş/çıkış record for a staff member. */
export function useMesaiManuelEkle() {
  const invalidate = useMesaiInvalidateOnSuccess()
  return useMutation({
    mutationFn: async (input: {
      businessId: string
      profileId: string
      tip: 'GIRIS' | 'CIKIS'
      zaman: string // timestamptz ISO
    }) => {
      const { error } = await supabase.rpc('mesai_manuel_ekle', {
        p_business: input.businessId,
        p_profile: input.profileId,
        p_tip: input.tip,
        p_zaman: input.zaman,
      })
      if (error) throw error
    },
    onSuccess: invalidate,
  })
}

/** Finance-only: change a record's timestamp. */
export function useMesaiKayitGuncelle() {
  const invalidate = useMesaiInvalidateOnSuccess()
  return useMutation({
    mutationFn: async (input: { kayitId: string; zaman: string }) => {
      const { error } = await supabase.rpc('mesai_kayit_guncelle', {
        p_kayit: input.kayitId,
        p_zaman: input.zaman,
      })
      if (error) throw error
    },
    onSuccess: invalidate,
  })
}

/** Finance-only: delete a record (goes to trash). */
export function useMesaiKayitSil() {
  const invalidate = useMesaiInvalidateOnSuccess()
  return useMutation({
    mutationFn: async (kayitId: string) => {
      const { error } = await supabase.rpc('mesai_kayit_sil', { p_kayit: kayitId })
      if (error) throw error
    },
    onSuccess: invalidate,
  })
}
