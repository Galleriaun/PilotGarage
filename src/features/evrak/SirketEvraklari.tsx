import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../../app/providers/AuthProvider'
import ConfirmDialog from '../../components/ui/ConfirmDialog'
import { formatDateDots, istanbulTodayISO } from '../../lib/dates'
import { rpcErrorText } from '../../lib/errors'
import { FolderIcon, FormModal, ScreenHeader, TrashIcon, modalFieldLabel, modalInputCls } from '../yonetim/shared'
import { useEvrakEkle, useEvrakSil, useEvrakUrls, useSirketEvraklari, useSirketler, type SirketEvrak } from './api'
import { EVRAK_TURLERI, dosyaKontrol, gecerlilik, turaGoreGrupla, type EvrakTur } from './evrak'

function DosyaIcon({ pdf }: { pdf: boolean }) {
  return (
    <div
      className="flex h-[40px] w-[34px] shrink-0 items-center justify-center rounded-[8px] text-[10px] font-bold text-white"
      style={{ background: pdf ? '#E30613' : '#2A5BD7' }}
    >
      {pdf ? 'PDF' : 'IMG'}
    </div>
  )
}

const ROZET: Record<'GECERLI' | 'YAKINDA' | 'DOLDU', { metin: string; bg: string; fg: string }> = {
  GECERLI: { metin: 'Geçerli', bg: '#F0FDF4', fg: '#15803D' },
  YAKINDA: { metin: 'Süresi yaklaşıyor', bg: '#FFF7ED', fg: '#B45309' },
  DOLDU: { metin: 'Süresi doldu', bg: '#FEF3F2', fg: '#C62828' },
}

interface Form {
  open: boolean
  tur: EvrakTur
  baslik: string
  belgeTarihi: string
  bitis: string
  aciklama: string
  dosya: File | null
}

const KAPALI: Form = { open: false, tur: 'VEKALETNAME', baslik: '', belgeTarihi: '', bitis: '', aciklama: '', dosya: null }

export default function SirketEvraklari() {
  const { profile } = useAuth()
  const isYonetici = profile?.role === 'YONETICI'
  const sirketlerQ = useSirketler()
  const sirketler = sirketlerQ.data ?? []
  const [secili, setSecili] = useState('')
  useEffect(() => {
    if (!secili && sirketler.length > 0) setSecili(sirketler[0].id)
  }, [secili, sirketler])

  const evraklarQ = useSirketEvraklari(secili)
  const evraklar = useMemo(() => evraklarQ.data ?? [], [evraklarQ.data])
  const gruplar = useMemo(() => turaGoreGrupla(evraklar), [evraklar])
  const paths = useMemo(() => evraklar.map((e) => e.storage_path), [evraklar])
  const urlsQ = useEvrakUrls(paths)
  const urls = urlsQ.data ?? {}
  const bugun = istanbulTodayISO()

  const ekle = useEvrakEkle()
  const sil = useEvrakSil()
  const [form, setForm] = useState<Form>(KAPALI)
  const [hata, setHata] = useState('')
  const [silinecek, setSilinecek] = useState<SirketEvrak | null>(null)
  const [silHata, setSilHata] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const seciliSirket = sirketler.find((s) => s.id === secili)

  async function kaydet() {
    setHata('')
    if (!form.dosya) return setHata('Dosya seçin.')
    const k = dosyaKontrol(form.dosya)
    if (!k.ok) return setHata(k.hata)
    if (form.bitis && form.belgeTarihi && form.bitis < form.belgeTarihi) {
      return setHata('Geçerlilik bitişi belge tarihinden önce olamaz.')
    }
    const baslik = form.baslik.trim() || EVRAK_TURLERI.find((t) => t.kod === form.tur)!.etiket
    try {
      await ekle.mutateAsync({
        sirketId: secili,
        tur: form.tur,
        baslik,
        belgeTarihi: form.belgeTarihi || null,
        gecerlilikBitis: form.bitis || null,
        aciklama: form.aciklama.trim() || null,
        dosya: form.dosya,
      })
      setForm(KAPALI)
    } catch (e) {
      setHata(rpcErrorText(e, 'Yüklenemedi. Tekrar deneyin.'))
    }
  }

  async function onSil() {
    if (!silinecek) return
    setSilHata('')
    try {
      await sil.mutateAsync(silinecek)
      setSilinecek(null)
    } catch (e) {
      setSilHata(rpcErrorText(e, 'Silinemedi.'))
    }
  }

  return (
    <div className="screen-forward">
      <ScreenHeader
        title="Şirket Evrakları"
        icon={<FolderIcon />}
        iconBg="#F5F3FF"
        backTo="/yonetim"
        onAdd={
          secili
            ? () => {
                setHata('')
                setForm({ ...KAPALI, open: true })
              }
            : undefined
        }
      />

      {sirketlerQ.isError ? (
        <p className="px-6 py-10 text-center text-sm text-danger">Şirketler yüklenemedi. Sayfayı yenileyin.</p>
      ) : (
        <>
        <div className="flex gap-2 px-6 pb-2">
          {sirketler.map((s) => {
            const on = s.id === secili
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSecili(s.id)}
                className="flex-1 cursor-pointer rounded-[12px] border-[1.5px] py-[11px] text-center text-[14px] font-bold"
                style={{
                  background: on ? 'var(--seg-on)' : 'var(--seg)',
                  borderColor: on ? 'var(--seg-on)' : 'var(--seg)',
                  color: on ? 'var(--seg-fg-on)' : 'var(--seg-fg)',
                }}
              >
                {s.kisa_ad}
              </button>
            )
          })}
        </div>
        <div className="px-6 pb-4 text-[12px] text-muted">{seciliSirket?.unvan ?? ''}</div>
        </>
      )}

      {evraklarQ.isError ? (
        <p className="px-6 py-10 text-center text-sm text-danger">Evraklar yüklenemedi. Sayfayı yenileyin.</p>
      ) : evraklarQ.isPending && secili ? (
        <div className="flex justify-center py-14">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-divider border-t-ink" />
        </div>
      ) : gruplar.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-12 text-center">
          <div className="mb-[14px] flex h-[52px] w-[52px] items-center justify-center rounded-[16px] bg-field">
            <FolderIcon color="#ADADAD" size={24} />
          </div>
          <div className="mb-1 text-[15px] font-bold text-ink">{seciliSirket?.kisa_ad ?? ''} için evrak yok</div>
          <div className="text-[13px] text-muted">Sağ üstteki &quot;Ekle&quot; ile vekâletname, imza sirküleri gibi evrakları yükleyin.</div>
        </div>
      ) : (
        <div className="flex flex-col gap-5 px-6">
          {gruplar.map((g) => (
            <div key={g.tur}>
              <div className={modalFieldLabel}>
                {g.etiket} ({g.evraklar.length})
              </div>
              <div className="flex flex-col gap-[8px]">
                {g.evraklar.map((e) => {
                  const url = urls[e.storage_path]
                  const durum = gecerlilik(e.gecerlilik_bitis, bugun)
                  const alt = [
                    e.belge_tarihi ? formatDateDots(e.belge_tarihi) : null,
                    e.gecerlilik_bitis ? `bitiş ${formatDateDots(e.gecerlilik_bitis)}` : null,
                  ].filter(Boolean).join(' · ')
                  return (
                    <div key={e.id} className="flex items-center gap-3 rounded-[16px] bg-card p-3">
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-disabled={!url}
                        onClick={(ev) => {
                          if (!url) ev.preventDefault()
                        }}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3"
                      >
                        <DosyaIcon pdf={e.mime_type === 'application/pdf'} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[15px] font-bold text-ink">{e.baslik}</div>
                          {alt && <div className="mt-[2px] truncate text-[12px] text-muted">{alt}</div>}
                          {e.aciklama && <div className="mt-[2px] line-clamp-2 text-[12px] text-muted">{e.aciklama}</div>}
                          {durum && (
                            <span
                              className="mt-[4px] inline-block rounded-[6px] px-[6px] py-[2px] text-[11px] font-semibold"
                              style={{ background: ROZET[durum].bg, color: ROZET[durum].fg }}
                            >
                              {ROZET[durum].metin}
                            </span>
                          )}
                        </div>
                        <span className="shrink-0 text-[13px] font-semibold text-muted">{url ? 'Aç' : '…'}</span>
                      </a>
                      {isYonetici && (
                        <button
                          type="button"
                          onClick={() => {
                            setSilHata('')
                            setSilinecek(e)
                          }}
                          aria-label="Sil"
                          className="flex h-[34px] w-[34px] shrink-0 cursor-pointer items-center justify-center rounded-[10px] bg-danger-soft"
                        >
                          <TrashIcon />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
          {urlsQ.isError && <p className="text-center text-sm text-danger">Dosya bağlantıları alınamadı. Sayfayı yenileyin.</p>}
        </div>
      )}
      <div className="h-10" />

      <FormModal
        open={form.open}
        title={`${seciliSirket?.kisa_ad ?? ''} — evrak ekle`}
        error={hata}
        busy={ekle.isPending}
        confirmLabel="Yükle"
        onConfirm={() => void kaydet()}
        onClose={() => setForm(KAPALI)}
      >
        <div>
          <div className={modalFieldLabel}>TÜR</div>
          <select
            className={modalInputCls}
            value={form.tur}
            onChange={(e) => setForm((f) => ({ ...f, tur: e.target.value as EvrakTur }))}
          >
            {EVRAK_TURLERI.map((t) => (
              <option key={t.kod} value={t.kod}>{t.etiket}</option>
            ))}
          </select>
        </div>
        <div>
          <div className={modalFieldLabel}>BAŞLIK (İSTEĞE BAĞLI)</div>
          <input
            type="text"
            placeholder={EVRAK_TURLERI.find((t) => t.kod === form.tur)?.etiket}
            value={form.baslik}
            onChange={(e) => setForm((f) => ({ ...f, baslik: e.target.value }))}
            className={modalInputCls}
          />
        </div>
        <div>
          <div className={modalFieldLabel}>BELGE TARİHİ</div>
          <input
            type="date"
            value={form.belgeTarihi}
            onChange={(e) => setForm((f) => ({ ...f, belgeTarihi: e.target.value }))}
            className={modalInputCls}
          />
        </div>
        <div>
          <div className={modalFieldLabel}>GEÇERLİLİK BİTİŞİ (VARSA)</div>
          <input
            type="date"
            value={form.bitis}
            onChange={(e) => setForm((f) => ({ ...f, bitis: e.target.value }))}
            className={modalInputCls}
          />
        </div>
        <div>
          <div className={modalFieldLabel}>NOT</div>
          <input
            type="text"
            value={form.aciklama}
            onChange={(e) => setForm((f) => ({ ...f, aciklama: e.target.value }))}
            className={modalInputCls}
          />
        </div>
        <div>
          <div className={modalFieldLabel}>DOSYA (PDF, JPG, PNG — EN ÇOK 20 MB)</div>
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null
              setForm((s) => ({ ...s, dosya: f }))
              e.target.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className={`${modalInputCls} cursor-pointer truncate text-left`}
            style={{ color: form.dosya ? undefined : '#ADADAD' }}
          >
            {form.dosya ? form.dosya.name : 'Dosya seç'}
          </button>
        </div>
      </FormModal>

      <ConfirmDialog
        open={silinecek !== null}
        title={`"${silinecek?.baslik ?? ''}" silinsin mi?`}
        message="Dosya da kalıcı olarak silinir. Bu işlem geri alınamaz."
        confirmLabel="Sil"
        danger
        busy={sil.isPending}
        error={silHata}
        onConfirm={() => void onSil()}
        onCancel={() => setSilinecek(null)}
      />
    </div>
  )
}
