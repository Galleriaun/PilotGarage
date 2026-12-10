import { useMemo, useState } from 'react'
import { useBusiness } from '../../app/providers/BusinessProvider'
import { rpcErrorText } from '../../lib/errors'
import { formatDateDots, istanbulTodayISO } from '../../lib/dates'
import { EmptyState } from '../kayit/components'
import { FormModal, ScreenHeader, modalFieldLabel, modalInputCls } from '../yonetim/shared'
import { useAdayKaydet, useAdaySil, useAdaylar, type Aday, type AdayAlanlari } from './api'
import { DURUMLAR, TURLER, acikMi, adaySirala, durumEtiketi, ozet, takipDurumu, turEtiketi } from './potansiyel'

type Filtre = 'ACIK' | 'KAPALI'

const BOS: AdayAlanlari = {
  ad: '', tur: 'GALERI', yetkili: '', telefon: '', durum: 'YENI',
  son_gorusme: null, sonraki_adim: '', sonraki_tarih: null, notu: '',
}

function HedefIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2A5BD7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1" />
    </svg>
  )
}

/** 076: kurumsal müşteri adayları (galeri, filo, sigorta, banka). Para hareketi yok;
 *  kazanılan aday İşletmeler'den normal cari olarak açılır. Yalnızca finans (RLS). */
export default function PotansiyelCariler() {
  const { activeBusiness } = useBusiness()
  const businessId = activeBusiness?.id ?? ''
  const { data = [], isPending, error } = useAdaylar(businessId)
  const kaydet = useAdayKaydet()
  const sil = useAdaySil()
  const bugun = istanbulTodayISO()

  const [filtre, setFiltre] = useState<Filtre>('ACIK')
  const [duzenlenen, setDuzenlenen] = useState<string | null>(null) // null = kapalı, '' = yeni
  const [form, setForm] = useState<AdayAlanlari>(BOS)
  const [hata, setHata] = useState('')

  const o = ozet(data, bugun)
  const liste = useMemo(
    () => adaySirala(data.filter((a) => (filtre === 'ACIK') === acikMi(a.durum)), bugun),
    [data, filtre, bugun],
  )

  function ac(a: Aday | null) {
    setHata('')
    setForm(a ? {
      ad: a.ad, tur: a.tur, yetkili: a.yetkili, telefon: a.telefon, durum: a.durum,
      son_gorusme: a.son_gorusme, sonraki_adim: a.sonraki_adim, sonraki_tarih: a.sonraki_tarih, notu: a.notu,
    } : BOS)
    setDuzenlenen(a ? a.id : '')
  }

  async function onKaydet() {
    if (!form.ad.trim()) return setHata('Firma adını yazın.')
    try {
      await kaydet.mutateAsync({ id: duzenlenen || null, businessId, alanlar: form })
      setDuzenlenen(null)
    } catch (e) {
      setHata(rpcErrorText(e, 'Kaydedilemedi. Tekrar deneyin.'))
    }
  }

  async function onSil() {
    if (!duzenlenen) return
    try {
      await sil.mutateAsync(duzenlenen)
      setDuzenlenen(null)
    } catch (e) {
      setHata(rpcErrorText(e, 'Silinemedi.'))
    }
  }

  const set = <K extends keyof AdayAlanlari>(k: K, v: AdayAlanlari[K]) => setForm((f) => ({ ...f, [k]: v }))

  return (
    <div className="screen-forward">
      <ScreenHeader title="Potansiyel Cariler" icon={<HedefIcon />} iconBg="#EEF4FF" onAdd={() => ac(null)} />

      <p className="px-6 pb-3 text-[12.5px] leading-snug text-muted">
        Galeri, filo, sigorta ve banka adayları. {o.acik} açık
        {o.takipGerekli > 0 ? `, ${o.takipGerekli} adayın takibi bugün ya da geçti` : ''}
        {o.kazanilan > 0 ? `, ${o.kazanilan} kazanıldı` : ''}. Kazanılan adayı İşletmeler'den cari olarak açın.
      </p>

      <div className="flex gap-2 px-6">
        {([['ACIK', 'Açık'], ['KAPALI', 'Kapanan']] as const).map(([k, l]) => (
          <button
            key={k}
            type="button"
            onClick={() => setFiltre(k)}
            className="shrink-0 cursor-pointer rounded-[20px] px-[14px] py-2 text-[13px] font-semibold"
            style={{
              background: filtre === k ? 'var(--seg-on)' : 'var(--seg)',
              color: filtre === k ? 'var(--seg-fg-on)' : 'var(--seg-fg)',
            }}
          >
            {l}
          </button>
        ))}
      </div>

      {isPending ? (
        <div className="flex justify-center py-14">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-divider border-t-ink" />
        </div>
      ) : error ? (
        <p className="px-6 py-10 text-center text-sm text-danger">Adaylar yüklenemedi. İnternet bağlantınızı kontrol edin.</p>
      ) : liste.length === 0 ? (
        <EmptyState
          title={filtre === 'ACIK' ? 'Açık aday yok' : 'Kapanan aday yok'}
          subtitle="Görüşmek istediğiniz firmaları + ile ekleyin; sıradaki adımı ve tarihini yazın."
        />
      ) : (
        <div className="flex flex-col gap-3 px-6 pt-[14px]">
          {liste.map((a) => {
            const takip = takipDurumu(a, bugun)
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => ac(a)}
                className="pressable w-full cursor-pointer rounded-[16px] bg-card px-4 py-4 text-left"
              >
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold text-ink">{a.ad}</div>
                    <div className="mt-[2px] truncate text-[12px] text-muted">
                      {turEtiketi(a.tur)}
                      {a.yetkili ? ` · ${a.yetkili}` : ''}
                      {a.telefon ? ` · ${a.telefon}` : ''}
                    </div>
                  </div>
                  <span
                    className="shrink-0 rounded-[8px] px-2 py-[3px] text-[11px] font-bold"
                    style={{
                      background: a.durum === 'KAZANILDI' ? '#15803D' : a.durum === 'KAYBEDILDI' ? 'var(--seg)' : '#EEF4FF',
                      color: a.durum === 'KAZANILDI' ? '#fff' : a.durum === 'KAYBEDILDI' ? 'var(--seg-fg)' : '#2A5BD7',
                    }}
                  >
                    {durumEtiketi(a.durum)}
                  </span>
                </div>
                {(a.sonraki_adim || a.sonraki_tarih) && acikMi(a.durum) && (
                  <p className="mt-2 text-[13px] text-ink">
                    Sıradaki: {a.sonraki_adim || '—'}
                    {a.sonraki_tarih && (
                      <span
                        style={{ color: takip ? 'var(--color-danger)' : undefined, fontWeight: takip ? 700 : undefined }}
                      >
                        {' '}· {takip === 'BUGUN' ? 'bugün' : formatDateDots(a.sonraki_tarih)}
                        {takip === 'GECIKTI' ? ' (geçti)' : ''}
                      </span>
                    )}
                  </p>
                )}
                {a.son_gorusme && (
                  <p className="mt-1 text-[12px] text-faint">Son görüşme {formatDateDots(a.son_gorusme)}</p>
                )}
              </button>
            )
          })}
        </div>
      )}
      <div className="h-6" />

      <FormModal
        open={duzenlenen !== null}
        title={duzenlenen ? 'Adayı düzenle' : 'Yeni aday'}
        error={hata}
        busy={kaydet.isPending || sil.isPending}
        confirmLabel="Kaydet"
        onConfirm={() => void onKaydet()}
        onClose={() => setDuzenlenen(null)}
      >
        <div className={modalFieldLabel}>Firma</div>
        <input className={`${modalInputCls} mb-3`} value={form.ad} maxLength={120} onChange={(e) => set('ad', e.target.value)} placeholder="Ör. Otogar Galeri" />
        <div className="mb-3 flex gap-2">
          <div className="flex-1">
            <div className={modalFieldLabel}>Tür</div>
            <select className={modalInputCls} value={form.tur} onChange={(e) => set('tur', e.target.value as AdayAlanlari['tur'])}>
              {TURLER.map((t) => <option key={t.kod} value={t.kod}>{t.etiket}</option>)}
            </select>
          </div>
          <div className="flex-1">
            <div className={modalFieldLabel}>Durum</div>
            <select className={modalInputCls} value={form.durum} onChange={(e) => set('durum', e.target.value as AdayAlanlari['durum'])}>
              {DURUMLAR.map((d) => <option key={d.kod} value={d.kod}>{d.etiket}</option>)}
            </select>
          </div>
        </div>
        <div className="mb-3 flex gap-2">
          <div className="flex-1">
            <div className={modalFieldLabel}>Yetkili</div>
            <input className={modalInputCls} value={form.yetkili} maxLength={80} onChange={(e) => set('yetkili', e.target.value)} />
          </div>
          <div className="flex-1">
            <div className={modalFieldLabel}>Telefon</div>
            <input className={modalInputCls} value={form.telefon} maxLength={20} inputMode="tel" onChange={(e) => set('telefon', e.target.value)} />
          </div>
        </div>
        <div className={modalFieldLabel}>Sıradaki adım</div>
        <input className={`${modalInputCls} mb-3`} value={form.sonraki_adim} maxLength={300} onChange={(e) => set('sonraki_adim', e.target.value)} placeholder="Ör. Fiyat teklifi götür" />
        <div className="mb-3 flex gap-2">
          <div className="flex-1">
            <div className={modalFieldLabel}>Ne zaman</div>
            <input type="date" className={modalInputCls} value={form.sonraki_tarih ?? ''} onChange={(e) => set('sonraki_tarih', e.target.value || null)} />
          </div>
          <div className="flex-1">
            <div className={modalFieldLabel}>Son görüşme</div>
            <input type="date" className={modalInputCls} value={form.son_gorusme ?? ''} onChange={(e) => set('son_gorusme', e.target.value || null)} />
          </div>
        </div>
        <div className={modalFieldLabel}>Not</div>
        <textarea className={`${modalInputCls} min-h-[72px]`} value={form.notu} maxLength={1000} onChange={(e) => set('notu', e.target.value)} placeholder="Ayda kaç araç, kim karar veriyor, teklif edilen fiyat…" />
        {duzenlenen && (
          <button type="button" onClick={() => void onSil()} className="mt-3 cursor-pointer text-[13px] font-semibold text-danger">
            Adayı sil
          </button>
        )}
      </FormModal>
    </div>
  )
}
