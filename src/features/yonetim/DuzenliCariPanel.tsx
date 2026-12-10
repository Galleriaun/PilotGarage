import { useState } from 'react'
import ConfirmDialog from '../../components/ui/ConfirmDialog'
import { formatDateDots, istanbulTodayISO } from '../../lib/dates'
import { rpcErrorText } from '../../lib/errors'
import { formatTL, numericStringToKurus } from '../../lib/money'
import { KDV_ORANLARI, type KdvOrani, ayEtiketi } from '../kayit/fatura'
import {
  useCariFaturasizKayitlar,
  useTopluFaturaIptal,
  useTopluFaturaKes,
  useTopluFaturalar,
  useUpdateCariDuzen,
} from './api'
import { aylikAlacak, faturaDonemleri, type AlacakDurum, type FaturaDonemi } from './cariTakvim'
import { tarifeGirdisi, tarifeTutarInput } from './cariTarife'
import { FormModal, modalFieldLabel, modalInputCls } from './shared'
import type { CariIsletme } from './types'

const sectionLabel = 'mb-2 text-[11px] font-bold tracking-[0.6px] text-faint'

const DURUM_META: Record<AlacakDurum, { label: string; color: string }> = {
  ODENDI: { label: 'Ödendi', color: '#15803D' },
  ONAYDA: { label: 'Tahsilat onayda', color: '#B45309' },
  GECIKTI: { label: 'Gecikti', color: 'var(--danger-on-soft)' },
  ACIK: { label: 'Bekleniyor', color: 'var(--color-muted)' },
}

function donemEtiketi(bas: string, bit: string): string {
  return `${formatDateDots(bas).slice(0, 5)} – ${formatDateDots(bit)}`
}

/**
 * Düzenli cari (069) — Arabam.com gibi haftalık toplu faturalanıp aylık ödeyen
 * cariler: ödeme düzeni, faturalanacak haftalar, kesilen faturalar, aylık
 * alacak/vade takvimi. 069 çalışmadan önce kolonlar yoktur → panel çizilmez.
 */
export default function DuzenliCariPanel({ isletme }: { isletme: CariIsletme }) {
  const bugun = istanbulTodayISO()
  const duzenVar = isletme.vade_gunu != null || isletme.fatura_periyodu != null
  const updateDuzen = useUpdateCariDuzen()
  const faturasizQ = useCariFaturasizKayitlar(duzenVar ? isletme.id : '')
  const faturalarQ = useTopluFaturalar(duzenVar ? isletme.id : '')
  const kes = useTopluFaturaKes()
  const iptal = useTopluFaturaIptal()

  const [duzenModal, setDuzenModal] = useState<{
    open: boolean
    vade: string
    periyot: 'HAFTALIK' | 'AYLIK' | null
    birim: string
  }>({
    open: false,
    vade: '',
    periyot: null,
    birim: '',
  })
  const [duzenError, setDuzenError] = useState('')
  const [kesModal, setKesModal] = useState<{ donem: FaturaDonemi | null; no: string; tarih: string; kdv: KdvOrani }>({
    donem: null,
    no: '',
    tarih: bugun,
    kdv: 20,
  })
  const [kesError, setKesError] = useState('')
  const [iptalId, setIptalId] = useState<string | null>(null)
  const [iptalError, setIptalError] = useState('')

  if (isletme.vade_gunu === undefined) return null // 069 öncesi

  const donemler = faturaDonemleri(
    (faturasizQ.data ?? []).map((k) => ({
      tarih: k.tarih,
      durum: k.durum,
      fatura_kesildi: k.fatura_kesildi,
      kurus:
        k.tutar != null
          ? numericStringToKurus(k.tutar)
          : k.paket?.price != null
            ? numericStringToKurus(k.paket.price)
            : null,
    })),
    bugun,
  )
  const alacak = aylikAlacak(
    isletme.hareketler.map((h) => ({
      tarih: h.tarih,
      tur: h.tur,
      kurus: numericStringToKurus(h.tutar),
      kasa_durumu: h.kasa_durumu,
    })),
    isletme.vade_gunu ?? null,
    bugun,
  ).slice(0, 12)

  function duzenAc() {
    setDuzenError('')
    setDuzenModal({
      open: true,
      vade: isletme.vade_gunu != null ? String(isletme.vade_gunu) : '',
      periyot: isletme.fatura_periyodu ?? null,
      birim: tarifeTutarInput(isletme.birim_tutar) ?? '',
    })
  }

  async function duzenKaydet() {
    const v = duzenModal.vade.trim()
    const vade = v === '' ? null : Number(v)
    if (vade !== null && (!Number.isInteger(vade) || vade < 1 || vade > 28)) {
      setDuzenError('Ödeme günü 1–28 arası olmalı.')
      return
    }
    const tarife = tarifeGirdisi(duzenModal.birim)
    if (!tarife.ok) {
      setDuzenError(tarife.error)
      return
    }
    try {
      await updateDuzen.mutateAsync({
        id: isletme.id,
        vadeGunu: vade,
        periyot: duzenModal.periyot,
        birimTutar: isletme.birim_tutar === undefined ? undefined : tarife.numeric,
      })
      setDuzenModal((m) => ({ ...m, open: false }))
    } catch (e) {
      setDuzenError(rpcErrorText(e, 'Kaydedilemedi.'))
    }
  }

  async function faturaKes() {
    if (!kesModal.donem) return
    if (!kesModal.no.trim()) {
      setKesError('Fatura numarasını girin.')
      return
    }
    try {
      await kes.mutateAsync({
        cariId: isletme.id,
        bas: kesModal.donem.bas,
        bit: kesModal.donem.bit,
        no: kesModal.no.trim(),
        tarih: kesModal.tarih,
        kdv: kesModal.kdv,
      })
      setKesModal((m) => ({ ...m, donem: null }))
    } catch (e) {
      setKesError(rpcErrorText(e, 'Fatura kesilemedi.'))
    }
  }

  async function faturaIptal() {
    if (!iptalId) return
    try {
      await iptal.mutateAsync({ id: iptalId })
      setIptalId(null)
    } catch (e) {
      setIptalError(rpcErrorText(e, 'Fatura iptal edilemedi.'))
    }
  }

  return (
    <div className="mb-5">
      {/* Ödeme düzeni */}
      <button
        type="button"
        onClick={duzenAc}
        className="mb-3 flex w-full items-center justify-between rounded-[14px] bg-card px-4 py-[13px] text-left"
      >
        <div>
          <div className="text-[11px] font-bold tracking-[0.5px] text-faint">ÖDEME DÜZENİ</div>
          <div className="text-[14px] font-semibold text-ink">
            {duzenVar || isletme.birim_tutar != null
              ? [
                  isletme.fatura_periyodu === 'HAFTALIK'
                    ? 'Haftalık fatura'
                    : isletme.fatura_periyodu === 'AYLIK'
                      ? 'Aylık fatura'
                      : null,
                  isletme.vade_gunu != null ? `ödeme sonraki ayın ${isletme.vade_gunu}'si` : null,
                  isletme.birim_tutar != null ? `iş başı ${formatTL(numericStringToKurus(isletme.birim_tutar))}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'Ayarlanmadı — düzenli çalışılan cari için ayarlayın'}
          </div>
        </div>
        <span className="text-[12px] font-semibold text-muted">Düzenle</span>
      </button>

      {duzenVar && (
        <>
          {/* Faturalanacak dönemler */}
          <div className={sectionLabel}>FATURALANACAK DÖNEMLER</div>
          {faturasizQ.isPending ? (
            <div className="mb-3 text-[13px] text-muted">Yükleniyor…</div>
          ) : faturasizQ.isError ? (
            <div className="mb-3 text-[13px] font-semibold" style={{ color: 'var(--danger-on-soft)' }}>
              İşler yüklenemedi.
            </div>
          ) : donemler.length === 0 ? (
            <div className="mb-3 rounded-[14px] bg-card px-4 py-[13px] text-[13px] text-muted">
              Faturası kesilmemiş tamamlanmış iş yok.
            </div>
          ) : (
            <div className="mb-3 flex flex-col gap-2">
              {donemler.map((d) => (
                <div key={d.bas} className="flex items-center gap-3 rounded-[14px] bg-card px-4 py-[12px]">
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-semibold text-ink">{donemEtiketi(d.bas, d.bit)}</div>
                    <div className="text-[12.5px] text-muted">
                      {d.adet} iş · {formatTL(d.tutar)}
                      {d.tamamlandi ? '' : ' · hafta sürüyor'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setKesError('')
                      setKesModal({ donem: d, no: '', tarih: bugun, kdv: 20 })
                    }}
                    className="pressable shrink-0 rounded-[10px] bg-ink px-3 py-[7px] text-[12.5px] font-semibold text-white"
                  >
                    Fatura Kes
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Aylık alacak */}
          <div className={sectionLabel}>AYLIK ALACAK</div>
          {alacak.length === 0 ? (
            <div className="mb-3 rounded-[14px] bg-card px-4 py-[13px] text-[13px] text-muted">Henüz borç yok.</div>
          ) : (
            <div className="mb-3 flex flex-col gap-2">
              {alacak.map((a) => (
                <div key={a.ay} className="rounded-[14px] bg-card px-4 py-[12px]">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[14px] font-semibold text-ink">{ayEtiketi(a.ay)}</span>
                    <span className="text-[12.5px] font-semibold" style={{ color: DURUM_META[a.durum].color }}>
                      {DURUM_META[a.durum].label}
                    </span>
                  </div>
                  <div className="mt-[2px] flex flex-wrap justify-between gap-x-3 text-[12.5px] text-muted">
                    <span>
                      {a.adet} iş · {formatTL(a.tutar)}
                    </span>
                    <span>{a.vade ? `Vade ${formatDateDots(a.vade)}` : 'Vade yok'}</span>
                  </div>
                  {(a.kalan > 0 || a.onayda > 0) && (
                    <div className="mt-[2px] text-[12.5px] text-muted">
                      {a.kalan > 0 ? `Kalan ${formatTL(a.kalan)}` : ''}
                      {a.kalan > 0 && a.onayda > 0 ? ' · ' : ''}
                      {a.onayda > 0 ? `Onayda ${formatTL(a.onayda)}` : ''}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Kesilen faturalar */}
          {(faturalarQ.data ?? []).length > 0 && (
            <>
              <div className={sectionLabel}>KESİLEN FATURALAR</div>
              <div className="mb-3 flex flex-col gap-2">
                {(faturalarQ.data ?? []).map((f) => (
                  <div key={f.id} className="flex items-center gap-3 rounded-[14px] bg-card px-4 py-[12px]">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-semibold text-ink">{f.fatura_no}</div>
                      <div className="text-[12.5px] text-muted">
                        {donemEtiketi(f.donem_bas, f.donem_bit)} · {f.adet} iş ·{' '}
                        {formatTL(numericStringToKurus(f.tutar))} · %{f.kdv_orani}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIptalError('')
                        setIptalId(f.id)
                      }}
                      className="shrink-0 text-[12.5px] font-semibold"
                      style={{ color: 'var(--danger-on-soft)' }}
                    >
                      İptal
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}

      <FormModal
        open={duzenModal.open}
        title="Ödeme düzeni"
        error={duzenError}
        busy={updateDuzen.isPending}
        onConfirm={() => void duzenKaydet()}
        onClose={() => setDuzenModal((m) => ({ ...m, open: false }))}
      >
        <div>
          <div className={modalFieldLabel}>FATURA</div>
          <div className="flex gap-2">
            {(
              [
                [null, 'İş başına'],
                ['HAFTALIK', 'Haftalık'],
                ['AYLIK', 'Aylık'],
              ] as const
            ).map(([v, label]) => (
              <button
                key={label}
                type="button"
                onClick={() => setDuzenModal((m) => ({ ...m, periyot: v }))}
                className="flex-1 rounded-[10px] py-[9px] text-[13px] font-semibold"
                style={{
                  background: duzenModal.periyot === v ? 'var(--seg-on)' : 'var(--seg)',
                  color: duzenModal.periyot === v ? 'var(--seg-fg-on)' : 'var(--seg-fg)',
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className={modalFieldLabel}>ÖDEME GÜNÜ (SONRAKİ AYIN) — BOŞ = YOK</div>
          <input
            type="text"
            inputMode="numeric"
            maxLength={2}
            placeholder="Örn. 17"
            value={duzenModal.vade}
            onChange={(e) => setDuzenModal((m) => ({ ...m, vade: e.target.value.replace(/\D/g, '') }))}
            className={modalInputCls}
          />
        </div>
        {isletme.birim_tutar !== undefined && (
          <div>
            <div className={modalFieldLabel}>İŞ BAŞI ÜCRET (TL) — BOŞ = YOK</div>
            <input
              type="text"
              inputMode="decimal"
              placeholder="Örn. 2.100"
              value={duzenModal.birim}
              onChange={(e) => setDuzenModal((m) => ({ ...m, birim: e.target.value }))}
              className={modalInputCls}
            />
            <p className="mt-[6px] text-xs leading-relaxed text-faint">
              Yeni kayıtta bu cari seçilince tutar olarak gelir; kayıtta değiştirilebilir.
            </p>
          </div>
        )}
      </FormModal>

      <FormModal
        open={kesModal.donem !== null}
        title="Toplu fatura kes"
        error={kesError}
        busy={kes.isPending}
        confirmLabel="Fatura Kes"
        onConfirm={() => void faturaKes()}
        onClose={() => setKesModal((m) => ({ ...m, donem: null }))}
      >
        {kesModal.donem && (
          <p className="text-[13.5px] leading-normal text-muted">
            <b className="text-ink">{donemEtiketi(kesModal.donem.bas, kesModal.donem.bit)}</b> dönemindeki{' '}
            {kesModal.donem.adet} iş ({formatTL(kesModal.donem.tutar)}) bu faturaya işlenecek.
          </p>
        )}
        <div>
          <div className={modalFieldLabel}>FATURA NO</div>
          <input
            type="text"
            value={kesModal.no}
            maxLength={40}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setKesModal((m) => ({ ...m, no: e.target.value }))}
            className={modalInputCls}
          />
        </div>
        <div>
          <div className={modalFieldLabel}>FATURA TARİHİ</div>
          <input
            type="date"
            value={kesModal.tarih}
            max={bugun}
            onChange={(e) => setKesModal((m) => ({ ...m, tarih: e.target.value }))}
            className={modalInputCls}
          />
        </div>
        <div>
          <div className={modalFieldLabel}>KDV ORANI</div>
          <div className="flex gap-2">
            {KDV_ORANLARI.map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => setKesModal((m) => ({ ...m, kdv: o }))}
                className="flex-1 rounded-[10px] py-[9px] text-[13px] font-semibold"
                style={{
                  background: kesModal.kdv === o ? 'var(--seg-on)' : 'var(--seg)',
                  color: kesModal.kdv === o ? 'var(--seg-fg-on)' : 'var(--seg-fg)',
                }}
              >
                %{o}
              </button>
            ))}
          </div>
        </div>
      </FormModal>

      <ConfirmDialog
        open={iptalId !== null}
        title="Faturayı iptal et"
        message="Bu toplu fatura silinecek ve içindeki işler yeniden 'faturası kesilmemiş' olacak. Devam edilsin mi?"
        confirmLabel="İptal Et"
        busy={iptal.isPending}
        error={iptalError}
        onConfirm={() => void faturaIptal()}
        onCancel={() => setIptalId(null)}
      />
    </div>
  )
}
