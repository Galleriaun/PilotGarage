import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import type { AdayDurum, AdayTur } from './potansiyel'

// 076: yalnızca finans görür/yazar (RLS). Aday sayısı onlarla sınırlı; 1000 sınırına uzak.
export interface Aday {
  id: string
  business_id: string
  ad: string
  tur: AdayTur
  yetkili: string
  telefon: string
  durum: AdayDurum
  son_gorusme: string | null
  sonraki_adim: string
  sonraki_tarih: string | null
  notu: string
  created_at: string
  updated_at: string
}

const SELECT = 'id,business_id,ad,tur,yetkili,telefon,durum,son_gorusme,sonraki_adim,sonraki_tarih,notu,created_at,updated_at'

export function useAdaylar(businessId: string) {
  return useQuery({
    queryKey: ['potansiyel-cariler', businessId],
    queryFn: async (): Promise<Aday[]> => {
      const { data, error } = await supabase.from('potansiyel_cariler').select(SELECT).eq('business_id', businessId)
      if (error) throw error
      return data as Aday[]
    },
    enabled: businessId !== '',
  })
}

export type AdayAlanlari = Pick<Aday, 'ad' | 'tur' | 'yetkili' | 'telefon' | 'durum' | 'son_gorusme' | 'sonraki_adim' | 'sonraki_tarih' | 'notu'>

export function useAdayKaydet() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { id: string | null; businessId: string; alanlar: AdayAlanlari }) => {
      const satir = {
        ...v.alanlar,
        ad: v.alanlar.ad.trim(),
        yetkili: v.alanlar.yetkili.trim(),
        telefon: v.alanlar.telefon.trim(),
        sonraki_adim: v.alanlar.sonraki_adim.trim(),
        notu: v.alanlar.notu.trim(),
      }
      if (v.id) {
        const { data, error } = await supabase.from('potansiyel_cariler').update(satir).eq('id', v.id).select('id')
        if (error) throw error
        if (!data || data.length === 0) throw new Error('Kaydedilemedi: yetkiniz yok.')
      } else {
        const { error } = await supabase.from('potansiyel_cariler').insert({ ...satir, business_id: v.businessId })
        if (error) throw error
      }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['potansiyel-cariler'] }),
  })
}

export function useAdaySil() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.from('potansiyel_cariler').delete().eq('id', id).select('id')
      if (error) throw error
      if (!data || data.length === 0) throw new Error('Silinemedi: yetkiniz yok.')
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['potansiyel-cariler'] }),
  })
}
