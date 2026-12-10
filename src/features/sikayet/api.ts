import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { tumSayfalar } from '../../lib/sayfala'
import type { Sikayet, SikayetKanal } from './sikayet'

export type SikayetSatir = Sikayet & { kayit: { plaka: string; musteri_adi: string } | null }

// 073: herkes kendi işletmesinde açar ve görür; kapatma (UPDATE) yalnızca finans (RLS).
const SELECT =
  'id,business_id,kayit_id,kanal,konu,durum,cozum,son_tarih,created_by,created_at,cozuldu_at,kayit:kayitlar(plaka,musteri_adi)'

export function useSikayetler(businessId: string) {
  return useQuery({
    queryKey: ['sikayetler', businessId],
    queryFn: () =>
      tumSayfalar<SikayetSatir>((sonId, limit) => {
        let q = supabase.from('sikayetler').select(SELECT).eq('business_id', businessId)
        if (sonId !== null) q = q.gt('id', sonId)
        return q.order('id', { ascending: true }).limit(limit) as unknown as PromiseLike<{
          data: SikayetSatir[] | null
          error: unknown
        }>
      }),
    enabled: businessId !== '',
  })
}

export function useSikayetEkle() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { businessId: string; kayitId: string | null; kanal: SikayetKanal; konu: string }) => {
      const { error } = await supabase.from('sikayetler').insert({
        business_id: v.businessId,
        kayit_id: v.kayitId,
        kanal: v.kanal,
        konu: v.konu.trim(),
      })
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['sikayetler'] }),
  })
}

export function useSikayetKapat() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, cozum }: { id: string; cozum: string }) => {
      const { data, error } = await supabase
        .from('sikayetler')
        .update({ durum: 'COZULDU', cozum: cozum.trim() })
        .eq('id', id)
        .select('id')
      if (error) throw error
      // RLS sessizce 0 satır güncelleyebilir: yetki yoksa açıkça söyle
      if (!data || data.length === 0) throw new Error('Bu şikayeti kapatma yetkiniz yok.')
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['sikayetler'] }),
  })
}
