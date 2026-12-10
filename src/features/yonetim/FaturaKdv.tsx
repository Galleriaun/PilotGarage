import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '../../app/providers/AuthProvider'
import { useBusiness } from '../../app/providers/BusinessProvider'
import { formatDateDots } from '../../lib/dates'
import { formatTL, numericStringToKurus } from '../../lib/money'
import { useKayitlar, useKdvAylik, useOdenecekKdv } from '../kayit/api'
import { ayEtiketi, aylikKdvOzeti, faturaKesilmemisler, odenecekKdvOzeti } from '../kayit/fatura'
import type { Kayit } from '../kayit/types'
import { FaturaIcon } from './FaturaIcon'
import { ScreenHeader } from './shared'
import { useApprovedIslemler } from '../finans/api'
import { aylikOzet } from '../finans/aylikOzet'
import { ExcelIcon } from '../finans/ExcelExportModal'
import MuhasebeExcelModal from './MuhasebeExcelModal'

type Sekme = 'kesilmemis' | 'kdv' | 'odenecek' | 'ozet'


function Spinner() {
  return (
    <div className="flex justify-center py-14">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-divider border-t-ink" />
    </div>
  )
}

function Hata({ metin }: { metin: string }) {
  return (
    <div className="px-6 py-12 text-center text-sm font-semibold" style={{ color: 'var(--danger-on-soft)' }}>
      {metin}
    </div>
  )
}

function Bos({ baslik, alt }: { baslik: string; alt: string }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <div className="mb-[14px] flex h-[52px] w-[52px] items-center justify-center rounded-[16px] bg-field">
        <FaturaIcon color="#ADADAD" size={24} />
      </div>
      <div className="mb-1 text-[15px] font-bold text-ink">{baslik}</div>
      <div className="text-[13px] text-muted">{alt}</div>
    </div>
  )
}

function brutKurus(k: Kayit): number | null {
  if (k.tutar != null) return numericStringToKurus(k.tutar)
  if (k.paket?.price != null) return numericStringToKurus(k.paket.price)
  return null
}

/** Fatura & KDV (066): faturası kesilmemiş tamamlanmış kayıtlar + aylık KDV özeti. Finans-only. */
export default function FaturaKdv() {
  const navigate = useNavigate()
  const { activeBusiness } = useBusiness()
  const businessId = activeBusiness?.id ?? ''
  const [sekme, setSekme] = useState<Sekme>('kesilmemis')
  const [excelAcik, setExcelAcik] = useState(false)
  const { profile } = useAuth()

  const kayitlarQ = useKayitlar(businessId)
  const kdvQ = useKdvAylik(businessId)
  const odenecekQ = useOdenecekKdv(businessId)

  const kayitlar = kayitlarQ.data ?? []
  // 066 çalışmadan önce kolon yoktur: alan undefined gelir
  const kolonYok = kayitlar.length > 0 && kayitlar[0].fatura_kesildi === undefined
  const kesilmemis = faturaKesilmemisler(kayitlar)
  const toplamKesilmemis = kesilmemis.reduce((t, k) => t + (brutKurus(k) ?? 0), 0)
  const aylar = aylikKdvOzeti(kdvQ.data ?? [])
  const odenecek = odenecekKdvOzeti(odenecekQ.data ?? [])
  // Aylık Özet: Finans ana ekranıyla aynı (sayfalı) onaylı işlem sorgusu
  const onayliQ = useApprovedIslemler(businessId)
  const ozet = aylikOzet(
    onayliQ.data ?? [],
    kayitlar,
    odenecek.map((o) => ({ ay: o.ay, odenecek: o.odenecek })),
  )

  return (
    <div className="screen-forward">
      <ScreenHeader title="Fatura & KDV" icon={<FaturaIcon />} iconBg="#F5F3FF" backTo="/yonetim" />

      {/* Muhasebe Excel'i: ayın satış/alış faturaları + kesilmemişler + KDV özeti (muhasebeciye) */}
      <div className="px-6 pb-3">
        <button
          type="button"
          onClick={() => setExcelAcik(true)}
          className="pressable flex w-full cursor-pointer items-center gap-3 rounded-[14px] bg-card px-4 py-[12px] text-left"
        >
          <ExcelIcon />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold text-ink">Muhasebe Excel'i</div>
            <div className="truncate text-xs text-muted">Ayın faturaları, gider belgeleri ve KDV özeti</div>
          </div>
        </button>
      </div>

      <div className="mx-6 mb-4 flex gap-1 rounded-[12px] p-1" style={{ background: 'var(--seg)' }}>
        {(
          [
            ['kesilmemis', 'Kesilmemiş'],
            ['kdv', 'Satış KDV'],
            ['odenecek', 'Ödenecek'],
            ['ozet', 'Özet'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSekme(key)}
            className="min-w-0 flex-1 truncate whitespace-nowrap rounded-[9px] px-1 py-[9px] text-[13px] font-semibold"
            style={{
              background: sekme === key ? 'var(--seg-on)' : 'transparent',
              color: sekme === key ? 'var(--seg-fg-on)' : 'var(--seg-fg)',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {sekme === 'kesilmemis' ? (
        kayitlarQ.isPending ? (
          <Spinner />
        ) : kayitlarQ.isError ? (
          <Hata metin="Kayıtlar yüklenemedi." />
        ) : kolonYok ? (
          <Hata metin="Fatura alanları veritabanında yok — 066 migration'ı çalıştırılmalı." />
        ) : kesilmemis.length === 0 ? (
          <Bos baslik="Faturası kesilmemiş kayıt yok" alt="Tamamlanan ve faturası kesilmeyen kayıtlar burada görünür." />
        ) : (
          <div className="flex flex-col gap-[10px] px-6">
            <div className="flex items-baseline justify-between px-1 text-[12.5px] text-muted">
              <span>{kesilmemis.length} kayıt · en uzun bekleyen üstte</span>
              <span className="font-semibold text-ink">{formatTL(toplamKesilmemis)}</span>
            </div>
            {kesilmemis.map((k) => {
              const brut = brutKurus(k)
              return (
                <button
                  key={k.id}
                  type="button"
                  onClick={() => void navigate(`/kayit/${k.id}`)}
                  className="flex w-full items-center gap-3 rounded-[14px] bg-card px-4 py-[13px] text-left"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-semibold text-ink">
                      {k.plaka}
                      {k.musteri_adi ? ` — ${k.musteri_adi}` : ''}
                    </div>
                    <div className="mt-[2px] truncate text-[12.5px] text-muted">
                      {formatDateDots(k.tarih)}
                      {k.paket ? ` · ${k.paket.name}` : ''}
                    </div>
                  </div>
                  <div className="shrink-0 text-[15px] font-semibold text-ink">
                    {brut !== null ? formatTL(brut) : '—'}
                  </div>
                </button>
              )
            })}
          </div>
        )
      ) : sekme === 'ozet' ? (
        onayliQ.isPending || kayitlarQ.isPending || odenecekQ.isPending ? (
          <Spinner />
        ) : onayliQ.isError || kayitlarQ.isError || odenecekQ.isError ? (
          <Hata metin="Aylık özet yüklenemedi." />
        ) : ozet.length === 0 ? (
          <Bos baslik="Henüz özet yok" alt="Onaylı işlemler ve tamamlanan kayıtlar ay ay burada özetlenir." />
        ) : (
          <div className="flex flex-col gap-[10px] px-6">
            <div className="px-1 text-[12.5px] text-muted">
              {activeBusiness?.name ?? 'Bu işletme'} · onaylı işlemler (kasa aktarımı ve cepten ödeme hariç).
              Ödenecek KDV tahmindir.
            </div>
            {ozet.map((a) => (
              <div key={a.ay} className="rounded-[14px] bg-card px-4 py-[14px]">
                <div className="mb-2 flex items-baseline justify-between">
                  <span className="text-[15px] font-bold text-ink">{ayEtiketi(a.ay)}</span>
                  <span className="text-[12.5px] text-muted">{a.aracSayisi} araç</span>
                </div>
                {(
                  [
                    ['Ciro', a.ciro, '#15803D'],
                    ['Gider', -a.gider, '#C62828'],
                    ['Net kâr', a.net, undefined],
                    ['Ödenecek KDV', a.odenecekKdv > 0 ? -a.odenecekKdv : 0, undefined],
                  ] as const
                ).map(([label, v, renk]) => (
                  <div key={label} className="flex justify-between py-[3px] text-[13px]">
                    <span className="text-muted">
                      {label}
                      {label === 'Ödenecek KDV' && a.odenecekKdv < 0
                        ? ` (devreden ${formatTL(-a.odenecekKdv, { decimals: 2 })})`
                        : ''}
                    </span>
                    <span className="font-semibold text-ink" style={{ color: renk }}>
                      {formatTL(v, { decimals: 2 })}
                    </span>
                  </div>
                ))}
                <div className="mt-1 flex justify-between border-t border-divider pt-[6px] text-[14px]">
                  <span className="font-semibold text-ink">KDV sonrası net</span>
                  <span className="font-bold text-ink">{formatTL(a.kdvSonrasiNet, { decimals: 2 })}</span>
                </div>
                {a.aracBasiCiro !== null && a.aracBasiGider !== null && (
                  <div className="mt-[6px] flex justify-between text-[12.5px] text-muted">
                    <span>Araç başı (tahsil edilene göre)</span>
                    <span>
                      ciro {formatTL(a.aracBasiCiro)} · gider {formatTL(a.aracBasiGider)}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      ) : sekme === 'odenecek' ? (
        odenecekQ.isPending ? (
          <Spinner />
        ) : odenecekQ.isError ? (
          <Hata metin="Ödenecek KDV yüklenemedi — 067 migration'ı çalıştırıldı mı?" />
        ) : odenecek.length === 0 ? (
          <Bos
            baslik="Henüz hesaplanacak KDV yok"
            alt="Kesilen satış faturaları ve faturalı onaylı giderler ay ay burada karşılaştırılır."
          />
        ) : (
          <div className="flex flex-col gap-[10px] px-6">
            <div className="px-1 text-[12.5px] text-muted">
              Tahmindir — beyannamenin yerini tutmaz. Hesaplanan: kesilen satış faturaları.
              İndirilecek: faturalı, onaylı giderler (Gider Ekle → Belge: Fatura).
            </div>
            {odenecek.map((a) => (
              <div key={a.ay} className="rounded-[14px] bg-card px-4 py-[14px]">
                <div className="mb-2 flex items-baseline justify-between">
                  <span className="text-[15px] font-bold text-ink">{ayEtiketi(a.ay)}</span>
                  <span
                    className="text-[16px] font-bold"
                    style={{ color: a.odenecek < 0 ? 'var(--color-success, #15803D)' : undefined }}
                  >
                    {a.odenecek < 0
                      ? `Devreden ${formatTL(-a.odenecek, { decimals: 2 })}`
                      : formatTL(a.odenecek, { decimals: 2 })}
                  </span>
                </div>
                <div className="flex justify-between py-[3px] text-[12.5px] text-muted">
                  <span>Hesaplanan KDV · {a.satisAdet} satış faturası</span>
                  <span>{formatTL(a.hesaplanan, { decimals: 2 })}</span>
                </div>
                <div className="flex justify-between py-[3px] text-[12.5px] text-muted">
                  <span>İndirilecek KDV · {a.alisAdet} gider faturası</span>
                  <span>−{formatTL(a.indirilecek, { decimals: 2 })}</span>
                </div>
              </div>
            ))}
          </div>
        )
      ) : kdvQ.isPending ? (
        <Spinner />
      ) : kdvQ.isError ? (
        <Hata metin="KDV özeti yüklenemedi — 066 migration'ı çalıştırıldı mı?" />
      ) : aylar.length === 0 ? (
        <Bos baslik="Henüz kesilmiş fatura yok" alt="Faturası kesilen kayıtlar fatura tarihinin ayına göre burada toplanır." />
      ) : (
        <div className="flex flex-col gap-[10px] px-6">
          <div className="px-1 text-[12.5px] text-muted">
            Tutarlar KDV dâhil; KDV fatura bazında yuvarlanır. Ay = fatura tarihi.
          </div>
          {aylar.map((a) => (
            <div key={a.ay} className="rounded-[14px] bg-card px-4 py-[14px]">
              <div className="mb-2 flex items-baseline justify-between">
                <span className="text-[15px] font-bold text-ink">{ayEtiketi(a.ay)}</span>
                <span className="text-[12.5px] text-muted">{a.toplam.adet} fatura</span>
              </div>
              <div className="mb-2 grid grid-cols-3 gap-2">
                {(
                  [
                    ['BRÜT', a.toplam.brut],
                    ['MATRAH', a.toplam.matrah],
                    ['KDV', a.toplam.kdv],
                  ] as const
                ).map(([label, v]) => (
                  <div key={label} className="rounded-[10px] bg-field px-3 py-[9px]">
                    <div className="text-[10.5px] font-bold tracking-[0.5px] text-faint">{label}</div>
                    <div className="text-[14px] font-semibold text-ink">{formatTL(v, { decimals: 2 })}</div>
                  </div>
                ))}
              </div>
              {a.oranlar.length > 1 &&
                a.oranlar.map((o) => (
                  <div key={o.kdv_orani} className="flex justify-between py-[3px] text-[12.5px] text-muted">
                    <span>
                      %{o.kdv_orani} · {o.adet} fatura
                    </span>
                    <span>
                      Matrah {formatTL(o.matrah, { decimals: 2 })} · KDV {formatTL(o.kdv, { decimals: 2 })}
                    </span>
                  </div>
                ))}
            </div>
          ))}
        </div>
      )}
      <div className="h-10" />

      <MuhasebeExcelModal
        open={excelAcik}
        kayitlar={kayitlar}
        islemler={onayliQ.data ?? []}
        hazirMi={kayitlarQ.isSuccess && onayliQ.isSuccess}
        hataMi={kayitlarQ.isError || onayliQ.isError}
        isletmeAdi={activeBusiness?.name ?? ''}
        olusturan={profile?.full_name ?? ''}
        onClose={() => setExcelAcik(false)}
      />
    </div>
  )
}
