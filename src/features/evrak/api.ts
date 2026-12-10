import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { dosyaKontrol, evrakYolu, mimeOf, type EvrakTur } from './evrak'

const BUCKET = 'sirket-evraklari'

export interface Sirket {
  id: string
  kod: string
  kisa_ad: string
  unvan: string
  sira: number
}

export interface SirketEvrak {
  id: string
  sirket_id: string
  tur: string
  baslik: string
  belge_tarihi: string | null
  gecerlilik_bitis: string | null
  aciklama: string | null
  kaynak: string | null
  storage_path: string
  dosya_adi: string
  mime_type: string
  boyut: number
  created_at: string
}

export function useSirketler() {
  return useQuery({
    queryKey: ['sirketler'],
    queryFn: async (): Promise<Sirket[]> => {
      const { data, error } = await supabase
        .from('sirketler')
        .select('id, kod, kisa_ad, unvan, sira')
        .order('sira')
      if (error) throw error
      return data as Sirket[]
    },
  })
}

/** Bir şirketin evrakları — şirket başına birkaç düzine, 1000 sınırından çok uzak. */
export function useSirketEvraklari(sirketId: string) {
  return useQuery({
    queryKey: ['sirket-evraklari', sirketId],
    queryFn: async (): Promise<SirketEvrak[]> => {
      const { data, error } = await supabase
        .from('sirket_evraklari')
        .select('id, sirket_id, tur, baslik, belge_tarihi, gecerlilik_bitis, aciklama, kaynak, storage_path, dosya_adi, mime_type, boyut, created_at')
        .eq('sirket_id', sirketId)
        .order('created_at', { ascending: false })
      if (error) throw error
      return data as SirketEvrak[]
    },
    enabled: sirketId !== '',
  })
}

/**
 * Özel bucket → süreli imzalı URL'ler (60 dk, 45 dk'da yenilenir). Önceden
 * üretilir ki dokunuş doğrudan <a href> açsın: iOS, await sonrası
 * window.open'ı engeller.
 */
/** Belge takibi (075): tüm şirketlerin bitiş tarihli evrakları (birkaç düzine). */
export function useBitisliEvraklar() {
  return useQuery({
    queryKey: ['sirket-evraklari', 'bitisli'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sirket_evraklari')
        .select('id, sirket_id, tur, baslik, belge_tarihi, gecerlilik_bitis, created_at, sirket:sirketler(kisa_ad)')
        .not('gecerlilik_bitis', 'is', null)
      if (error) throw error
      return data as unknown as (Pick<SirketEvrak, 'id' | 'sirket_id' | 'tur' | 'baslik' | 'belge_tarihi' | 'gecerlilik_bitis' | 'created_at'> & {
        sirket: { kisa_ad: string } | null
      })[]
    },
    staleTime: 10 * 60_000,
  })
}

export function useEvrakUrls(paths: string[]) {
  return useQuery({
    queryKey: ['evrak-urls', ...paths],
    queryFn: async (): Promise<Record<string, string>> => {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 3600)
      if (error) throw error
      const map: Record<string, string> = {}
      for (const item of data) {
        if (item.path && item.signedUrl) map[item.path] = item.signedUrl
      }
      return map
    },
    enabled: paths.length > 0,
    staleTime: 45 * 60_000,
  })
}

export interface EvrakEkleInput {
  sirketId: string
  tur: EvrakTur
  baslik: string
  belgeTarihi: string | null
  gecerlilikBitis: string | null
  aciklama: string | null
  dosya: File
}

export function useEvrakEkle() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: EvrakEkleInput) => {
      const kontrol = dosyaKontrol(input.dosya)
      if (!kontrol.ok) throw new Error(kontrol.hata)
      const path = evrakYolu(input.sirketId, crypto.randomUUID(), kontrol.uzanti)
      const mime = mimeOf(kontrol.uzanti)
      const { error: upErr } = await supabase.storage
        .from(BUCKET)
        .upload(path, input.dosya, { contentType: mime, upsert: false })
      if (upErr) throw upErr
      const { error } = await supabase.from('sirket_evraklari').insert({
        sirket_id: input.sirketId,
        tur: input.tur,
        baslik: input.baslik,
        belge_tarihi: input.belgeTarihi,
        gecerlilik_bitis: input.gecerlilikBitis,
        aciklama: input.aciklama,
        storage_path: path,
        dosya_adi: input.dosya.name.slice(0, 255) || `evrak.${kontrol.uzanti}`,
        mime_type: mime,
        boyut: input.dosya.size,
      })
      // Satır yazılamazsa dosya yetim kalır ama kimse göremez/listelemez;
      // Muhasebe dosya silemediği için temizlik denemesi yapılmaz.
      if (error) throw error
    },
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ['sirket-evraklari'] }),
  })
}

/** Yalnızca Yönetici (RLS). Önce satır, sonra dosya. */
export function useEvrakSil() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (e: Pick<SirketEvrak, 'id' | 'storage_path' | 'sirket_id'>) => {
      const { data, error } = await supabase.from('sirket_evraklari').delete().eq('id', e.id).select('id')
      if (error) throw error
      if (!data || data.length === 0) throw new Error('Evrakı yalnızca Yönetici silebilir.')
      await supabase.storage.from(BUCKET).remove([e.storage_path])
    },
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ['sirket-evraklari'] }),
  })
}
