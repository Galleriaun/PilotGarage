import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { istanbulTodayISO, nextOccurrenceAfterISO } from '../../lib/dates'
import { kurusToNumericString, numericStringToKurus } from '../../lib/money'
import { tumSayfalar } from '../../lib/sayfala'
import { odemeSirasi } from '../../lib/siralama'
import type { OdemeYontemi, Profile, Role } from '../../lib/types'
import type { IslemTur } from '../finans/types'
import type { CariIsletme, Istek, IstekTur, Izin, Member, PersonelOdeme, PrimPaket, TopluFatura } from './types'

async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getSession()
  const uid = data.session?.user.id
  if (!uid) throw new Error('Oturum bulunamadı — yeniden giriş yapın.')
  return uid
}

// ═══ Paketler ═══════════════════════════════════════════════
// (list query lives in features/kayit/api.ts — usePaketler)

export function useCreatePaket() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { businessId: string; name: string; priceKurus: number }) => {
      const { error } = await supabase.from('paketler').insert({
        business_id: input.businessId,
        name: input.name,
        price: kurusToNumericString(input.priceKurus),
      })
      if (error) throw error
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['paketler'] }),
  })
}

export function useUpdatePaket() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { id: string; name: string; priceKurus: number }) => {
      const { error } = await supabase
        .from('paketler')
        .update({ name: input.name, price: kurusToNumericString(input.priceKurus) })
        .eq('id', input.id)
      if (error) throw error
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['paketler'] }),
  })
}

/** Soft delete — kayıt history keeps referencing the paket. */
export function useDeactivatePaket() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      const { error } = await supabase.from('paketler').update({ is_active: false }).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['paketler'] }),
  })
}

// ═══ Prim paketleri (050) ═══════════════════════════════════

export function usePrimPaketleri(businessId: string) {
  return useQuery({
    queryKey: ['prim-paketleri', businessId],
    queryFn: async (): Promise<PrimPaket[]> => {
      const { data, error } = await supabase
        .from('prim_paketleri')
        .select('id, business_id, name, tutar')
        .eq('business_id', businessId)
        .order('created_at', { ascending: true })
      if (error) throw error
      return data as PrimPaket[]
    },
    enabled: businessId !== '',
  })
}

export function useAddPrimPaket() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { businessId: string; name: string; tutarKurus: number }) => {
      const { error } = await supabase.from('prim_paketleri').insert({
        business_id: input.businessId,
        name: input.name,
        tutar: kurusToNumericString(input.tutarKurus),
      })
      if (error) throw error
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['prim-paketleri'] }),
  })
}

export function useUpdatePrimPaket() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { id: string; name: string; tutarKurus: number }) => {
      const { error } = await supabase
        .from('prim_paketleri')
        .update({ name: input.name, tutar: kurusToNumericString(input.tutarKurus) })
        .eq('id', input.id)
      if (error) throw error
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['prim-paketleri'] }),
  })
}

/** Hard delete — hiçbir işlem paketi referanslamaz (tutar/ad işleme kopyalanır). */
export function useDeletePrimPaket() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      const { error } = await supabase.from('prim_paketleri').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['prim-paketleri'] }),
  })
}

// ═══ Personel ═══════════════════════════════════════════════

const MEMBER_SELECT = 'profile_id, business_id, maas, odeme_gunu, odeme_yontemi, profile:profiles(id, full_name, role, status)'

export function useMembers(businessId: string) {
  return useQuery({
    queryKey: ['members', businessId],
    queryFn: async (): Promise<Member[]> => {
      const { data, error } = await supabase
        .from('business_members')
        .select(MEMBER_SELECT)
        .eq('business_id', businessId)
      if (error) throw error
      // Rol önceliğiyle sırala: Yönetici > Muhasebe > Personel, rol içinde ada göre
      const oncelik = (r: Member['profile']['role']) =>
        r === 'YONETICI' ? 0 : r === 'MUHASEBE' ? 1 : r === 'PERSONEL' ? 2 : 3
      return (data as unknown as Member[]).sort(
        (a, b) =>
          oncelik(a.profile.role) - oncelik(b.profile.role) ||
          a.profile.full_name.localeCompare(b.profile.full_name, 'tr-TR'),
      )
    },
    enabled: businessId !== '',
  })
}

export function useMember(profileId: string, businessId: string) {
  return useQuery({
    queryKey: ['member', profileId, businessId],
    queryFn: async (): Promise<Member> => {
      const { data, error } = await supabase
        .from('business_members')
        .select(MEMBER_SELECT)
        .eq('profile_id', profileId)
        .eq('business_id', businessId)
        .single()
      if (error) throw error
      return data as unknown as Member
    },
    enabled: profileId !== '' && businessId !== '',
  })
}

/** All memberships of one person — İşletme Erişimi (Yönetici-only UI). */
export function useMemberBusinessIds(profileId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['member-businesses', profileId],
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase
        .from('business_members')
        .select('business_id')
        .eq('profile_id', profileId)
      if (error) throw error
      return (data as { business_id: string }[]).map((r) => r.business_id)
    },
    enabled: enabled && profileId !== '',
  })
}

/** Pending signups — visible to Yönetici only (RLS enforces regardless). */
export function usePendingProfiles(enabled: boolean) {
  return useQuery({
    queryKey: ['profiles-pending'],
    queryFn: async (): Promise<Profile[]> => {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('status', 'PENDING')
        .order('created_at')
      if (error) throw error
      return data as Profile[]
    },
    enabled,
  })
}

export function usePersonelOdemeler(profileId: string, businessId: string) {
  return useQuery({
    queryKey: ['personel-odemeler', profileId, businessId],
    queryFn: async (): Promise<PersonelOdeme[]> => {
      // Avans borcu (057) bu satırlardan hesaplanır — tek select 1000 satırda
      // sessizce kırpılırdı ve "Kalan (ödenecek)" yanlış çıkardı. Sayfalı.
      const data = await tumSayfalar<PersonelOdeme>((sonId, limit) => {
        let q = supabase
          .from('personel_odemeler')
          // 045: avans/prim Onay'dan geçtiği için durum bağlı işlemden okunur
          .select('*, islem:islemler(durum)')
          .eq('profile_id', profileId)
          .eq('business_id', businessId)
        if (sonId !== null) q = q.gt('id', sonId)
        return q.order('id', { ascending: true }).limit(limit) as unknown as PromiseLike<{
          data: PersonelOdeme[] | null
          error: unknown
        }>
      })
      return odemeSirasi(data)
    },
    enabled: profileId !== '' && businessId !== '',
  })
}

/**
 * Cepten Ödeme borcu (052/053): işletmenin bu yöneticiye kalan borcu
 * ("Verilecek"), integer kuruş.
 *
 *   borç = Σ(CEPTEN GELİR) − Σ(CEPTEN GİDER)
 *
 * GELİR = cepten ödeme (borç doğar), GİDER = geri ödeme (borç azalır) — RPC
 * borçtan fazlasını yazdırmaz, yani sonuç asla eksiye düşmez. Dönem filtresi
 * YOK: borç ödenene kadar durur. Türetilmiş değerdir — bir işlem silinirse
 * toplam kendiliğinden düzelir.
 */
export function useCeptenToplam(profileId: string, businessId: string) {
  return useQuery({
    queryKey: ['cepten-toplam', profileId, businessId],
    queryFn: async (): Promise<number> => {
      type Satir = { id: string; tur: IslemTur; tutar: number | string }
      const data = await tumSayfalar<Satir>((sonId, limit) => {
        let q = supabase
          .from('islemler')
          .select('id, tur, tutar')
          .eq('business_id', businessId)
          .eq('cepten_yonetici_id', profileId)
          .eq('durum', 'ONAYLANDI')
        if (sonId !== null) q = q.gt('id', sonId)
        return q.order('id', { ascending: true }).limit(limit) as unknown as PromiseLike<{
          data: Satir[] | null
          error: unknown
        }>
      })
      return data.reduce(
        (sum, r) =>
          sum + (r.tur === 'GELIR' ? 1 : -1) * numericStringToKurus(String(r.tutar)),
        0,
      )
    },
    enabled: profileId !== '' && businessId !== '',
  })
}

/** Cepten ödeme borcunu geri öde (053, Yönetici-only): kasadan seçilen
 *  yöntemle GİDER çıkar, borç o kadar azalır. RPC borçtan fazlasını reddeder. */
export function useCeptenGeriOde() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      businessId: string
      yoneticiId: string
      kurus: number
      yontem: OdemeYontemi
      aciklama: string
    }) => {
      const { error } = await supabase.rpc('cepten_geri_ode', {
        p_business: input.businessId,
        p_yonetici: input.yoneticiId,
        p_tutar: kurusToNumericString(input.kurus),
        p_yontem: input.yontem,
        p_aciklama: input.aciklama,
      })
      if (error) throw error
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['cepten-toplam'] })
      void queryClient.invalidateQueries({ queryKey: ['islemler'] })
    },
  })
}

// ═══ İstekler (037) ══════════════════════════════════════════

const ISTEK_SELECT = '*, profile:profiles!istekler_profile_id_fkey(full_name, role)'

export function useIstekler(businessId: string) {
  return useQuery({
    queryKey: ['istekler', businessId],
    queryFn: async (): Promise<Istek[]> => {
      const { data, error } = await supabase
        .from('istekler')
        .select(ISTEK_SELECT)
        .eq('business_id', businessId)
        .order('created_at', { ascending: false })
        .limit(200)
      if (error) throw error
      return data as unknown as Istek[]
    },
    enabled: businessId !== '',
  })
}

/** Which türler have a BEKLIYOR istek — drives the red dots. */
export function useBekleyenIstekTurleri(businessId: string) {
  return useQuery({
    queryKey: ['istekler-bekleyen', businessId],
    queryFn: async (): Promise<Set<IstekTur>> => {
      const { data, error } = await supabase
        .from('istekler')
        .select('tur')
        .eq('business_id', businessId)
        .eq('durum', 'BEKLIYOR')
      if (error) throw error
      return new Set((data as { tur: IstekTur }[]).map((r) => r.tur))
    },
    enabled: businessId !== '',
  })
}

function useIstekMutation<TInput>(fn: (input: TInput) => Promise<void>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['istekler'] })
      void queryClient.invalidateQueries({ queryKey: ['istekler-bekleyen'] })
      // approved avans hits the kasa + personel history, exactly like Avans Ver
      void queryClient.invalidateQueries({ queryKey: ['personel-odemeler'] })
      void queryClient.invalidateQueries({ queryKey: ['islemler'] })
    },
  })
}

/** 056: avans isteğini onaylamak da avans OLUŞTURUR → yöntem burada da
 *  zorunlu (sunucu null gelirse Türkçe hata verir). */
export function useApproveAvansIstek() {
  return useIstekMutation(async ({ id, yontem }: { id: string; yontem: OdemeYontemi }) => {
    const { error } = await supabase.rpc('approve_avans_istek', {
      p_id: id,
      p_yontem: yontem,
    })
    if (error) throw error
  })
}

export function useRejectAvansIstek() {
  return useIstekMutation(async ({ id }: { id: string }) => {
    const { error } = await supabase.rpc('reject_avans_istek', { p_id: id })
    if (error) throw error
  })
}

export function useAlindiIstek() {
  return useIstekMutation(async ({ id }: { id: string }) => {
    const { error } = await supabase.rpc('alindi_istek', { p_id: id })
    if (error) throw error
  })
}

function usePersonelMutation<TInput>(fn: (input: TInput) => Promise<void>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['members'] })
      void queryClient.invalidateQueries({ queryKey: ['member'] })
      void queryClient.invalidateQueries({ queryKey: ['member-businesses'] })
      void queryClient.invalidateQueries({ queryKey: ['profiles-pending'] })
      void queryClient.invalidateQueries({ queryKey: ['personel-odemeler'] })
      void queryClient.invalidateQueries({ queryKey: ['maas-odemeleri'] })
      void queryClient.invalidateQueries({ queryKey: ['islemler'] }) // avans/maaş hit the kasa
    },
  })
}

export function useSetRole() {
  return usePersonelMutation(async (input: { profileId: string; role: Role }) => {
    const { error } = await supabase.rpc('set_role', {
      p_profile: input.profileId,
      p_role: input.role,
    })
    if (error) throw error
  })
}

export function useUpdateMemberPay() {
  return usePersonelMutation(
    async (input: {
      profileId: string
      businessId: string
      maasKurus: number
      odemeGunu: number
      // 054: maaşın kasa kovası — elle ödeme ve cron otomatik maaşı buradan okur.
      // 064: zorunlu (sunucu NULL'ı reddeder) — tip de null kabul etmez
      yontem: OdemeYontemi
    }) => {
      const { error } = await supabase.rpc('update_member_pay', {
        p_profile: input.profileId,
        p_business: input.businessId,
        p_maas: kurusToNumericString(input.maasKurus),
        p_odeme_gunu: input.odemeGunu,
        p_yontem: input.yontem,
      })
      if (error) throw error
    },
  )
}

export function useSetBusinessAccess() {
  return usePersonelMutation(async (input: { profileId: string; businessIds: string[] }) => {
    const { error } = await supabase.rpc('set_business_access', {
      p_profile: input.profileId,
      p_business_ids: input.businessIds,
    })
    if (error) throw error
  })
}

// 054: yöntem seçilebilir (null = seçilmedi; avans/prim'de Yönetici Onay'da seçer)
export function useGivePrim() {
  return usePersonelMutation(
    async (input: {
      profileId: string
      businessId: string
      kurus: number
      note: string
      yontem: OdemeYontemi | null
    }) => {
      const { error } = await supabase.rpc('give_prim', {
        p_profile: input.profileId,
        p_business: input.businessId,
        p_tutar: kurusToNumericString(input.kurus),
        p_note: input.note,
        p_yontem: input.yontem,
      })
      if (error) throw error
    },
  )
}

export function useGiveAvans() {
  return usePersonelMutation(
    async (input: {
      profileId: string
      businessId: string
      kurus: number
      note: string
      yontem: OdemeYontemi | null
    }) => {
      const { error } = await supabase.rpc('give_avans', {
        p_profile: input.profileId,
        p_business: input.businessId,
        p_tutar: kurusToNumericString(input.kurus),
        p_note: input.note,
        p_yontem: input.yontem,
      })
      if (error) throw error
    },
  )
}

export function usePayMaas() {
  return usePersonelMutation(
    async (input: { profileId: string; businessId: string; yontem: OdemeYontemi | null }) => {
      const { error } = await supabase.rpc('pay_maas', {
        p_profile: input.profileId,
        p_business: input.businessId,
        p_yontem: input.yontem,
      })
      if (error) throw error
    },
  )
}

export function useApproveSignup() {
  return usePersonelMutation(
    async (input: {
      profileId: string
      role: Role
      businessIds: string[]
      maasKurus: number
      odemeGunu: number
    }) => {
      const { error } = await supabase.rpc('approve_signup', {
        p_profile: input.profileId,
        p_role: input.role,
        p_business_ids: input.businessIds,
        p_maas: kurusToNumericString(input.maasKurus),
        p_odeme_gunu: input.odemeGunu,
      })
      if (error) throw error
    },
  )
}

export function useSetStatus() {
  return usePersonelMutation(async (input: { profileId: string; status: 'ACTIVE' | 'DISABLED' }) => {
    const { error } = await supabase.rpc('set_status', {
      p_profile: input.profileId,
      p_status: input.status,
    })
    if (error) throw error
  })
}

// ═══ İşletmeler (cari hesap) ════════════════════════════════

const CARI_SELECT = '*, hareketler:cari_hareketler(*)'
// Detay: kayıttan doğan borçta marka/model kayıttan okunur (077)
const CARI_DETAY_SELECT =
  '*, hareketler:cari_hareketler(*, kayit:kayitlar!cari_hareketler_kayit_id_fkey(marka, model))'

function sortHareketler(ci: CariIsletme): CariIsletme {
  return {
    ...ci,
    hareketler: [...(ci.hareketler ?? [])].sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    ),
  }
}

export function useCariIsletmeler(businessId: string) {
  return useQuery({
    queryKey: ['cari', businessId],
    queryFn: async (): Promise<CariIsletme[]> => {
      const { data, error } = await supabase
        .from('cari_isletmeler')
        .select(CARI_SELECT)
        .eq('business_id', businessId)
        .order('name')
      if (error) throw error
      return (data as unknown as CariIsletme[]).map(sortHareketler)
    },
    enabled: businessId !== '',
  })
}

export function useCariIsletme(id: string) {
  return useQuery({
    queryKey: ['cari-detail', id],
    queryFn: async (): Promise<CariIsletme> => {
      const { data, error } = await supabase
        .from('cari_isletmeler')
        .select(CARI_DETAY_SELECT)
        .eq('id', id)
        .single()
      if (error) throw error
      return sortHareketler(data as unknown as CariIsletme)
    },
    enabled: id !== '',
  })
}

function useCariMutation<TInput>(fn: (input: TInput) => Promise<void>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['cari'] })
      void queryClient.invalidateQueries({ queryKey: ['cari-detail'] })
      void queryClient.invalidateQueries({ queryKey: ['islemler'] })
      void queryClient.invalidateQueries({ queryKey: ['tekrar-kurallari'] })
    },
  })
}

export function useCreateCari() {
  return useCariMutation(
    async (input: { businessId: string; name: string; note: string; telefon: string }) => {
      const { error } = await supabase.from('cari_isletmeler').insert({
        business_id: input.businessId,
        name: input.name,
        note: input.note,
        telefon: input.telefon,
      })
      if (error) throw error
    },
  )
}

export function useUpdateCari() {
  return useCariMutation(
    async (input: { id: string; name: string; note: string; telefon: string }) => {
      const { error } = await supabase
        .from('cari_isletmeler')
        .update({ name: input.name, note: input.note, telefon: input.telefon })
        .eq('id', input.id)
      if (error) throw error
    },
  )
}

/** 069: carinin ödeme düzeni (vade günü + fatura periyodu). */
export function useUpdateCariDuzen() {
  return useCariMutation(
    async (input: {
      id: string
      vadeGunu: number | null
      periyot: 'HAFTALIK' | 'AYLIK' | null
      /** 072; undefined = kolona dokunma (migration öncesi) */
      birimTutar?: string | null
    }) => {
      const { data, error } = await supabase
        .from('cari_isletmeler')
        .update({
          vade_gunu: input.vadeGunu,
          fatura_periyodu: input.periyot,
          ...(input.birimTutar !== undefined ? { birim_tutar: input.birimTutar } : {}),
        })
        .eq('id', input.id)
        .select('id')
      if (error) throw error
      if (!data || data.length === 0) throw new Error('Kaydedilemedi — yetkiniz yok.')
    },
  )
}

export interface FaturasizKayit {
  id: string
  tarih: string
  durum: string
  fatura_kesildi?: boolean
  tutar: number | string | null
  paket: { price: number | string } | null
}

/** 069: carinin tamamlanmış ve faturası kesilmemiş işleri (haftalık fatura listesi). Sayfalı. */
export function useCariFaturasizKayitlar(cariId: string) {
  return useQuery({
    queryKey: ['cari-faturasiz', cariId],
    queryFn: async (): Promise<FaturasizKayit[]> =>
      tumSayfalar<FaturasizKayit>((sonId, limit) => {
        let q = supabase
          .from('kayitlar')
          .select('id, tarih, durum, fatura_kesildi, tutar, paket:paketler(price)')
          .eq('cari_isletme_id', cariId)
          .eq('durum', 'TAMAMLANDI')
          .eq('fatura_kesildi', false)
        if (sonId !== null) q = q.gt('id', sonId)
        return q.order('id', { ascending: true }).limit(limit) as unknown as PromiseLike<{
          data: FaturasizKayit[] | null
          error: unknown
        }>
      }),
    enabled: cariId !== '',
  })
}

/** 069: carinin kesilmiş toplu faturaları (yeniden eskiye). */
export function useTopluFaturalar(cariId: string) {
  return useQuery({
    queryKey: ['toplu-fatura', cariId],
    queryFn: async (): Promise<TopluFatura[]> => {
      const { data, error } = await supabase
        .from('toplu_faturalar')
        .select('*')
        .eq('cari_isletme_id', cariId)
        .order('donem_bas', { ascending: false })
        .limit(200)
      if (error) throw error
      return data as TopluFatura[]
    },
    enabled: cariId !== '',
  })
}

function useTopluFaturaMutation<TInput>(fn: (input: TInput) => Promise<void>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['toplu-fatura'] })
      void queryClient.invalidateQueries({ queryKey: ['cari-faturasiz'] })
      void queryClient.invalidateQueries({ queryKey: ['kayitlar'] })
      void queryClient.invalidateQueries({ queryKey: ['kdv-aylik'] })
    },
  })
}

export function useTopluFaturaKes() {
  return useTopluFaturaMutation(
    async (input: { cariId: string; bas: string; bit: string; no: string; tarih: string; kdv: number }) => {
      const { error } = await supabase.rpc('toplu_fatura_kes', {
        p_cari: input.cariId,
        p_bas: input.bas,
        p_bit: input.bit,
        p_no: input.no,
        p_tarih: input.tarih,
        p_kdv: input.kdv,
      })
      if (error) throw error
    },
  )
}

export function useTopluFaturaIptal() {
  return useTopluFaturaMutation(async ({ id }: { id: string }) => {
    const { error } = await supabase.rpc('toplu_fatura_iptal', { p_id: id })
    if (error) throw error
  })
}

export function useDeleteCari() {
  return useCariMutation(async ({ id }: { id: string }) => {
    const { error } = await supabase.rpc('delete_cari_isletme', { p_id: id })
    if (error) throw error
  })
}

export function useAddHareket() {
  return useCariMutation(
    async (input: {
      cariIsletmeId: string
      businessId: string
      cariName: string
      tur: IslemTur
      kurus: number
      note: string
      /** 0 = tek sefer; 1–28 = her ay o gün otomatik hareket (AYLIK rule) */
      odemeGunu: number
      /** 077: araç; tekrar eden borçta boş */
      marka: string
      model: string
    }) => {
      const uid = await currentUserId()
      let kuralId: string | null = null

      if (input.odemeGunu > 0) {
        const { data, error } = await supabase
          .from('tekrar_kurallari')
          .insert({
            business_id: input.businessId,
            cari_isletme_id: input.cariIsletmeId,
            tur: input.tur,
            tutar: kurusToNumericString(input.kurus),
            // cari name in the başlık so the rule is recognizable in the
            // Tekrarlanan İşlemler management list
            baslik: `${input.cariName} — ${
              input.note || (input.tur === 'GELIR' ? 'Borç' : 'Ödeme')
            }`,
            siklik: 'AYLIK',
            // today's hareket covers the current period — schedule strictly after
            next_run: nextOccurrenceAfterISO(input.odemeGunu),
            created_by: uid,
          })
          .select('id')
          .single()
        if (error) throw error
        kuralId = (data as { id: string }).id
      }

      const { error } = await supabase.from('cari_hareketler').insert({
        cari_isletme_id: input.cariIsletmeId,
        tur: input.tur,
        tutar: kurusToNumericString(input.kurus),
        note: input.note,
        marka: input.marka || null,
        model: input.model || null,
        kasa_durumu: 'YOK',
        created_by: uid,
        tekrar_kural_id: kuralId,
      })
      if (error) {
        // compensate: never leave an orphaned rule the cron would keep materializing
        if (kuralId) await supabase.from('tekrar_kurallari').delete().eq('id', kuralId)
        throw error
      }
    },
  )
}

/** 077: yalnızca marka/model yazar; tahsil edilmiş harekette de çalışır. */
export function useSetHareketArac() {
  return useCariMutation(async (input: { hareketId: string; marka: string; model: string }) => {
    const { error } = await supabase.rpc('set_cari_hareket_arac', {
      p_hareket_id: input.hareketId,
      p_marka: input.marka,
      p_model: input.model,
    })
    if (error) throw error
  })
}

/** Delete guard lives in RLS: only kasa_durumu = 'YOK' rows are deletable. */
export function useDeleteHareket() {
  return useCariMutation(async ({ id }: { id: string }) => {
    const { error } = await supabase.from('cari_hareketler').delete().eq('id', id)
    if (error) throw error
  })
}

/** Hareket "Ödeme Topla" — atomic RPC: pending kasa geliri + hareket BEKLIYOR. */
/** 055: yöntem TAHSİLAT anında seçilir. null gönderilirse RPC harekette
 *  saklı olana düşer (topla_cari_odeme ile açılmış hareketler bozulmaz). */
export function useYansitHareket() {
  return useCariMutation(
    async (input: { hareketId: string; yontem: OdemeYontemi | null }) => {
      const { error } = await supabase.rpc('yansit_cari_hareket', {
        p_hareket_id: input.hareketId,
        p_yontem: input.yontem,
      })
      if (error) throw error
    },
  )
}

/** Genel "Ödeme Topla" — atomic RPC (032): ödeme hareketi (bakiyeden düşer)
 *  + pending kasa geliri; kasa Onay'a kadar etkilenmez. */
export function useToplaOdeme() {
  return useCariMutation(
    async (input: {
      cariIsletmeId: string
      kurus: number
      note: string
      yontem: OdemeYontemi | null
    }) => {
      const { error } = await supabase.rpc('topla_cari_odeme', {
        p_cari: input.cariIsletmeId,
        p_tutar: kurusToNumericString(input.kurus),
        p_note: input.note,
        p_yontem: input.yontem,
      })
      if (error) throw error
    },
  )
}

// ═══ Sabit Giderler ═════════════════════════════════════════
// (list query lives in features/finans/api.ts — useSabitGiderler)

function useSabitMutation<TInput>(fn: (input: TInput) => Promise<void>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['sabit-giderler'] }),
  })
}

export function useCreateSabitGider() {
  return useSabitMutation(
    async (input: {
      businessId: string
      name: string
      kurus: number
      odemeGunu: number
      kategoriId: string | null
      yontem: OdemeYontemi | null
    }) => {
      const { error } = await supabase.from('sabit_giderler').insert({
        business_id: input.businessId,
        name: input.name,
        tutar: kurusToNumericString(input.kurus),
        odeme_gunu: input.odemeGunu,
        kategori_id: input.kategoriId,
        odeme_yontemi: input.yontem,
      })
      if (error) throw error
    },
  )
}

export function useUpdateSabitGider() {
  return useSabitMutation(
    async (input: {
      id: string
      name: string
      kurus: number
      odemeGunu: number
      kategoriId: string | null
      yontem: OdemeYontemi | null
    }) => {
      const { error } = await supabase
        .from('sabit_giderler')
        .update({
          name: input.name,
          tutar: kurusToNumericString(input.kurus),
          odeme_gunu: input.odemeGunu,
          kategori_id: input.kategoriId,
          odeme_yontemi: input.yontem,
        })
        .eq('id', input.id)
      if (error) throw error
    },
  )
}

export function useDeleteSabitGider() {
  return useSabitMutation(async ({ id }: { id: string }) => {
    const { error } = await supabase.from('sabit_giderler').delete().eq('id', id)
    if (error) throw error
  })
}

// ═══ Tekrarlanan işlemler ═══════════════════════════════════
// (list query lives in features/finans/api.ts — useTekrarKurallari)

/**
 * Soft stop — the rule row stays (its işlemler keep referencing it),
 * the daily materializer only picks is_active rules.
 */
export function useStopTekrarKural() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      const { error } = await supabase
        .from('tekrar_kurallari')
        .update({ is_active: false })
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['tekrar-kurallari'] }),
  })
}

/** Hard delete of a rule; its işlemler survive detached (tekrar_kural_id
 *  set null — the 013 guard fix allows this even on decided rows). */
export function useDeleteTekrarKural() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      const { error } = await supabase.from('tekrar_kurallari').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['tekrar-kurallari'] }),
  })
}

// ═══ İşletme Ayarları ═══════════════════════════════════════

export function useUpdateBusinessName() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { businessId: string; name: string }) => {
      const { error } = await supabase
        .from('businesses')
        .update({ name: input.name })
        .eq('id', input.businessId)
      if (error) throw error
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['businesses'] }),
  })
}

export function useAddKategori() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { businessId: string; tur: IslemTur; label: string }) => {
      const { error } = await supabase.from('kategoriler').insert({
        business_id: input.businessId,
        tur: input.tur,
        label: input.label,
      })
      if (error) throw error
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['kategoriler'] }),
  })
}

/** Soft delete — işlem history keeps referencing the kategori. */
export function useDeactivateKategori() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      const { error } = await supabase.from('kategoriler').update({ is_active: false }).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['kategoriler'] }),
  })
}

// ═══ İzinler (048) ══════════════════════════════════════════

/** One person's leave records, newest range first. */
export function useIzinler(businessId: string, profileId: string) {
  return useQuery({
    queryKey: ['izinler', businessId, profileId],
    queryFn: async (): Promise<Izin[]> => {
      const { data, error } = await supabase
        .from('izinler')
        .select('id, business_id, profile_id, baslangic, bitis, created_at')
        .eq('business_id', businessId)
        .eq('profile_id', profileId)
        .order('baslangic', { ascending: false })
      if (error) throw error
      return data as Izin[]
    },
    enabled: businessId !== '' && profileId !== '',
  })
}

/** Who is on leave today (Istanbul) — profile ids, for the İzinde badges. */
export function useAktifIzinProfilleri(businessId: string) {
  return useQuery({
    queryKey: ['izin-aktif', businessId],
    queryFn: async (): Promise<Set<string>> => {
      const today = istanbulTodayISO()
      const { data, error } = await supabase
        .from('izinler')
        .select('profile_id')
        .eq('business_id', businessId)
        .lte('baslangic', today)
        .gte('bitis', today)
      if (error) throw error
      return new Set((data as { profile_id: string }[]).map((r) => r.profile_id))
    },
    enabled: businessId !== '',
  })
}

function useInvalidateIzinler() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['izinler'] })
    void queryClient.invalidateQueries({ queryKey: ['izin-aktif'] })
  }
}

/** RLS kademeli: Muhasebe yalnızca PERSONEL hedefe, Yönetici herkese (048). */
export function useAddIzin() {
  const invalidate = useInvalidateIzinler()
  return useMutation({
    mutationFn: async (input: {
      businessId: string
      profileId: string
      baslangic: string
      bitis: string
    }) => {
      const { error } = await supabase.from('izinler').insert({
        business_id: input.businessId,
        profile_id: input.profileId,
        baslangic: input.baslangic,
        bitis: input.bitis,
      })
      if (error) throw error
    },
    onSuccess: () => invalidate(),
  })
}

export function useDeleteIzin() {
  const invalidate = useInvalidateIzinler()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('izinler').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => invalidate(),
  })
}
