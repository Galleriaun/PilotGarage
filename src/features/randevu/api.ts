import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { tumSayfalar } from '../../lib/sayfala'
import type { WebRandevu, WebRandevuDurum } from './randevu'

// 071: tabloya yalnızca SELECT; her yazma RPC'den (durum, kayda dönüştür).
const SELECT =
  'id,business_id,ad_soyad,telefon,plaka,arac,paket,tercih_tarih,tercih_saat,notu,kaynak,durum,kayit_id,created_at,updated_at'

export function useWebRandevular(businessId: string) {
  return useQuery({
    queryKey: ['web_randevular', businessId],
    queryFn: () =>
      tumSayfalar<WebRandevu>((sonId, limit) => {
        let q = supabase.from('web_randevular').select(SELECT).eq('business_id', businessId)
        if (sonId !== null) q = q.gt('id', sonId)
        return q.order('id', { ascending: true }).limit(limit) as unknown as PromiseLike<{
          data: WebRandevu[] | null
          error: unknown
        }>
      }),
    enabled: businessId !== '',
    refetchInterval: 60_000,
  })
}

export function useRandevuDurum() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, durum }: { id: string; durum: Exclude<WebRandevuDurum, 'GELDI'> }) => {
      const { error } = await supabase.rpc('web_randevu_durum', { p_id: id, p_durum: durum })
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['web_randevular'] }),
  })
}

export function useRandevuKaydaDonustur() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, plaka, paketId }: { id: string; plaka: string; paketId: string | null }) => {
      const { data, error } = await supabase.rpc('web_randevu_kayda_donustur', {
        p_id: id,
        p_plaka: plaka,
        p_paket_id: paketId,
      })
      if (error) throw error
      return data as string
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['web_randevular'] })
      void qc.invalidateQueries({ queryKey: ['kayitlar'] })
    },
  })
}
