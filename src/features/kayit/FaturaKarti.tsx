import { useState } from 'react'
import { formatDateDots, istanbulTodayISO } from '../../lib/dates'
import { formatTL } from '../../lib/money'
import { FormModal, modalFieldLabel, modalInputCls } from '../yonetim/shared'
import { useUpdateKayitFatura } from './api'
import {
  FATURA_NO_MAX,
  KDV_ORANLARI,
  faturaDogrula,
  kdvKurus,
  type KdvOrani,
} from './fatura'
import type { Kayit } from './types'

/**
 * Kayıt Detay'daki FATURA kartı + düzenleme modalı (066). Finans-only —
 * çağıran `isFinance` ile sarar; asıl sınır DB strip trigger'ında.
 * `brutKurus` = gelirin doğduğu tutar (elle tutar ?? paket fiyatı, 034).
 */
export default function FaturaKarti({ kayit, brutKurus }: { kayit: Kayit; brutKurus: number | null }) {
  const update = useUpdateKayitFatura()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [no, setNo] = useState('')
  const [tarih, setTarih] = useState('')
  const [kesildi, setKesildi] = useState(false)
  const [oran, setOran] = useState<KdvOrani>(20)

  // 066 çalışmadan önce kolon yok → kartı hiç çizme (sahte "kesilmedi" demesin)
  if (kayit.fatura_kesildi === undefined) return null

  const kayitliOran = (KDV_ORANLARI as readonly number[]).includes(kayit.kdv_orani ?? 20)
    ? ((kayit.kdv_orani ?? 20) as KdvOrani)
    : 20

  function ac() {
    setNo(kayit.fatura_no ?? '')
    setTarih(kayit.fatura_tarihi ?? '')
    setKesildi(kayit.fatura_kesildi ?? false)
    setOran(kayitliOran)
    setError('')
    setOpen(true)
  }

  function kesildiDegis(v: boolean) {
    setKesildi(v)
    // kesildi işaretlenince tarih boşsa bugünle doldur (en sık durum)
    if (v && tarih === '') setTarih(istanbulTodayISO())
  }

  async function kaydet() {
    const sonuc = faturaDogrula({ no, tarih, kesildi, oran }, istanbulTodayISO())
    if (!sonuc.ok) {
      setError(sonuc.hata)
      return
    }
    setError('')
    try {
      await update.mutateAsync({ id: kayit.id, alanlar: sonuc.alanlar })
      setOpen(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Fatura kaydedilemedi.')
    }
  }

  const kdv = brutKurus !== null ? kdvKurus(brutKurus, kayitliOran) : null

  return (
    <>
      <button
        type="button"
        onClick={ac}
        className="mb-3 block w-full rounded-[14px] bg-card px-4 py-[14px] text-left"
      >
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[11px] font-bold tracking-[0.5px] text-faint">FATURA</span>
          <span className="text-[12px] font-semibold text-muted">Düzenle</span>
        </div>
        {kayit.fatura_kesildi ? (
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-[2px]">
            <span className="text-[15px] font-semibold text-ink">{kayit.fatura_no}</span>
            <span className="text-[12.5px] font-medium text-muted">
              {kayit.fatura_tarihi ? formatDateDots(kayit.fatura_tarihi) : ''}
              {kdv !== null ? ` · KDV %${kayitliOran} ${formatTL(kdv)}` : ` · KDV %${kayitliOran}`}
            </span>
          </div>
        ) : (
          <div className="text-[15px] font-semibold" style={{ color: 'var(--danger-on-soft)' }}>
            Fatura kesilmedi
            {kayit.fatura_no ? (
              <span className="ml-2 text-[12.5px] font-medium text-muted">No: {kayit.fatura_no}</span>
            ) : null}
          </div>
        )}
      </button>

      <FormModal
        open={open}
        title="Fatura Bilgisi"
        error={error}
        busy={update.isPending}
        onConfirm={() => void kaydet()}
        onClose={() => setOpen(false)}
      >
        <label className="mb-4 flex items-center justify-between rounded-[12px] bg-field px-[14px] py-[12px]">
          <span className="text-[15px] font-semibold text-ink">Fatura kesildi</span>
          <input
            type="checkbox"
            checked={kesildi}
            onChange={(e) => kesildiDegis(e.target.checked)}
            className="h-5 w-5 accent-[#111]"
          />
        </label>

        <div className={modalFieldLabel}>Fatura No</div>
        <input
          value={no}
          onChange={(e) => setNo(e.target.value)}
          maxLength={FATURA_NO_MAX}
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          placeholder="Ör. PG2026000123"
          className={`${modalInputCls} mb-4`}
        />

        <div className={modalFieldLabel}>Fatura Tarihi</div>
        <input
          type="date"
          value={tarih}
          max={istanbulTodayISO()}
          onChange={(e) => setTarih(e.target.value)}
          className={`${modalInputCls} mb-4`}
        />

        <div className={modalFieldLabel}>KDV Oranı</div>
        <div className="flex gap-2">
          {KDV_ORANLARI.map((o) => (
            <button
              key={o}
              type="button"
              onClick={() => setOran(o)}
              className="flex-1 rounded-[10px] py-[9px] text-[14px] font-semibold"
              style={{
                background: oran === o ? 'var(--seg-on)' : 'var(--seg)',
                color: oran === o ? 'var(--seg-fg-on)' : 'var(--seg-fg)',
              }}
            >
              %{o}
            </button>
          ))}
        </div>
        {brutKurus !== null && (
          <div className="mt-3 text-[12.5px] text-muted">
            Tutar KDV dâhil {formatTL(brutKurus)} → KDV {formatTL(kdvKurus(brutKurus, oran))}, matrah{' '}
            {formatTL(brutKurus - kdvKurus(brutKurus, oran))}
          </div>
        )}
      </FormModal>
    </>
  )
}
