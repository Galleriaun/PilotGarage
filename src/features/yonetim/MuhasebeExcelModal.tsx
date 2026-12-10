import { useRef, useState } from 'react'
import { istanbulTodayISO } from '../../lib/dates'
import { formatTL } from '../../lib/money'
import { excelIndir } from '../finans/excelDosya'
import { ayEtiketi } from '../kayit/fatura'
import { ayKaydir, muhasebeDosyaAdi, muhasebeVerisi, oncekiAy, type MuhasebeIslem, type MuhasebeKayit } from './muhasebeExcel'
import { muhasebeDosyasiOlustur } from './muhasebeExcelDosya'
import { FormModal } from './shared'

/**
 * Fatura & KDV → Muhasebe Excel'i: seçilen ayın satış faturaları, alış belgeleri,
 * faturası kesilmemiş işler ve KDV özeti tek dosyada (muhasebeciye gönderilir).
 * Veri ekranın zaten yüklediği kayıt ve onaylı işlem listesinden gelir (ikisi de
 * sayfalı); yeni sorgu yok. İki adım (Oluştur → İndir): iOS'ta share() dokunuşun
 * içinde çağrılmalı, dosya üretimi ise kütüphaneyi yükleyen bir await.
 */
export default function MuhasebeExcelModal({
  open,
  kayitlar,
  islemler,
  hazirMi,
  hataMi,
  isletmeAdi,
  olusturan,
  onClose,
}: {
  open: boolean
  kayitlar: MuhasebeKayit[]
  islemler: MuhasebeIslem[]
  /** kayıtlar ve onaylı işlemler yüklendi mi */
  hazirMi: boolean
  hataMi: boolean
  isletmeAdi: string
  olusturan: string
  onClose: () => void
}) {
  const buAy = istanbulTodayISO().slice(0, 7)
  const [ay, setAy] = useState(() => oncekiAy(istanbulTodayISO()))
  const [dosya, setDosya] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const istekRef = useRef(0)

  const veri = hazirMi ? muhasebeVerisi(kayitlar, islemler, ay) : null

  function ayDegistir(n: number) {
    istekRef.current++
    setDosya(null)
    setBusy(false)
    setError('')
    setAy((a) => ayKaydir(a, n))
  }

  function kapat() {
    istekRef.current++
    setDosya(null)
    setBusy(false)
    setError('')
    setAy(oncekiAy(istanbulTodayISO()))
    onClose()
  }

  async function onConfirm() {
    if (dosya) {
      void excelIndir(dosya) // dokunuşun içinde
      kapat()
      return
    }
    if (hataMi) {
      setError('Veriler yüklenemedi. Ekranı yenileyip tekrar deneyin.')
      return
    }
    if (!veri) {
      setError('Veriler hâlâ yükleniyor, birazdan tekrar deneyin.')
      return
    }
    const istek = ++istekRef.current
    setBusy(true)
    setError('')
    try {
      const file = await muhasebeDosyasiOlustur({
        veri,
        isletmeAdi,
        olusturan,
        dosyaAdi: muhasebeDosyaAdi(isletmeAdi, ay),
      })
      if (istekRef.current !== istek) return
      setDosya(file)
    } catch {
      if (istekRef.current === istek) setError('Excel oluşturulamadı.')
    } finally {
      if (istekRef.current === istek) setBusy(false)
    }
  }

  const o = veri?.ozet
  return (
    <FormModal
      open={open}
      title="Muhasebe Excel'i"
      error={error}
      busy={busy}
      confirmLabel={dosya ? 'İndir' : 'Excel Oluştur'}
      onConfirm={() => void onConfirm()}
      onClose={kapat}
    >
      <div className="flex items-center justify-between rounded-[12px] bg-field px-2 py-[6px]">
        <button
          type="button"
          aria-label="Önceki ay"
          disabled={busy}
          onClick={() => ayDegistir(-1)}
          className="cursor-pointer rounded-[9px] px-3 py-[6px] text-[18px] font-semibold text-ink disabled:opacity-40"
        >
          ‹
        </button>
        <span className="text-[15px] font-bold text-ink">{ayEtiketi(`${ay}-01`)}</span>
        <button
          type="button"
          aria-label="Sonraki ay"
          disabled={busy || ay >= buAy}
          onClick={() => ayDegistir(1)}
          className="cursor-pointer rounded-[9px] px-3 py-[6px] text-[18px] font-semibold text-ink disabled:opacity-40"
        >
          ›
        </button>
      </div>

      {hataMi ? (
        <p className="text-[13px] text-danger">Kayıtlar veya işlemler yüklenemedi.</p>
      ) : !o ? (
        <p className="text-[13px] text-muted">Yükleniyor…</p>
      ) : (
        <div className="flex flex-col gap-[6px] text-[13px]">
          <Satir label={`Satış faturası · ${o.satis.adet}`} deger={formatTL(o.satis.brut, { decimals: 2 })} />
          <Satir label="Hesaplanan KDV" deger={formatTL(o.satis.kdv, { decimals: 2 })} />
          <Satir
            label={`Alış belgesi · ${o.alis.faturaAdet} fatura, ${o.alis.fisAdet} fiş`}
            deger={formatTL(o.alis.brut, { decimals: 2 })}
          />
          <Satir label="İndirilecek KDV" deger={formatTL(o.alis.indirilecekKdv, { decimals: 2 })} />
          <Satir
            label={o.odenecekKdv < 0 ? 'Devreden KDV' : 'Ödenecek KDV'}
            deger={formatTL(Math.abs(o.odenecekKdv), { decimals: 2 })}
            kalin
          />
          {o.kesilmemis.adet > 0 && (
            <p className="mt-1 text-[12.5px]" style={{ color: 'var(--danger-on-soft)' }}>
              Bu ayın {o.kesilmemis.adet} işinin faturası kesilmemiş ({formatTL(o.kesilmemis.brut)}).
            </p>
          )}
          {o.belgesizGiderAdet > 0 && (
            <p className="text-[12.5px] text-muted">{o.belgesizGiderAdet} giderde belge girilmemiş; dosyada Alış'a girmez.</p>
          )}
          <p className="text-[12px] text-faint">Özet, Satış, Alış ve Kesilmemiş sayfaları. KDV tahminidir.</p>
        </div>
      )}
    </FormModal>
  )
}

function Satir({ label, deger, kalin }: { label: string; deger: string; kalin?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${kalin ? 'border-t border-divider pt-[6px] font-bold' : ''}`}>
      <span className={kalin ? 'text-ink' : 'text-muted'}>{label}</span>
      <span className="shrink-0 font-semibold text-ink">{deger}</span>
    </div>
  )
}
