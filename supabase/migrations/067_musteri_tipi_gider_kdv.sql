-- ============================================================
-- PilotGarage — 067: Müşteri tipi + gider KDV/belge + ödenecek KDV özeti
-- ============================================================
-- Owner 2026-12-01 ("Oto Ekspertiz Ön Muhasebe Takip" tablosu): araç kaydında
-- müşteri tipi; giderde KDV oranı, belge türü (Fatura/Fiş/Belgesiz) ve belge
-- no; ayda "ödenecek KDV (tahmini)" = satış faturalarının KDV'si − gider
-- faturalarının KDV'si.
--
-- kayitlar.musteri_tipi  text NULL: BIREYSEL | ARABAM | KURUMSAL | GALERI | SIGORTA.
--   Finans alanı DEĞİL — personel de seçer (kayıt bilgisidir, para değil).
--   028'in kolon bazlı INSERT grant'ine eklenir (UPDATE grant'i tablo geneli).
--
-- islemler.kdv_orani  smallint NULL (0/1/10/20) — NULL = belirtilmedi.
-- islemler.belge_turu text NULL: FATURA | FIS | BELGESIZ — yalnızca GİDER'de.
-- islemler.belge_no   text NULL, ≤ 40.
--   Oluştururken yazılır (Gelir/Gider Ekle). Onaylanınca değişmez: değişmezlik
--   guard'ı `to_jsonb(new) - detachable` ile TÜM kolonları karşılaştırır, yeni
--   kolonlar kendiliğinden korunur — guard'a dokunulmadı.
--
-- v_kdv_ozet_aylik (security_invoker + is_finance): işletme × ay
--   hesaplanan_kdv  = v_kdv_aylik'in KDV'si (kesilmiş kayıt faturaları, 066)
--   indirilecek_kdv = Σ round(tutar × oran / (100+oran), 2) — ONAYLANDI GİDER,
--                     belge_turu = FATURA, kdv_orani dolu, kaynak TRANSFER/CEPTEN
--                     değil (bunlar gerçek alış değil), ay = islem_tarihi
--   odenecek_kdv    = hesaplanan − indirilecek (eksi = devreden KDV)
-- TAHMİNDİR: muhasebecinin beyannamesinin yerini tutmaz (ekranda yazar).
--
-- Kasa/Onay davranışı değişmez. Frontend ile sıra: istemci islemler'i `*` ile
-- okur (yeni kolonlar yoksa undefined gelir) ama Gelir/Gider Ekle yeni
-- kolonları INSERT eder → bu migration frontend'den ÖNCE çalışmalı.
-- Smoke test PASS 46.
-- ============================================================

alter table public.kayitlar
  add column musteri_tipi text
  check (musteri_tipi is null or musteri_tipi in ('BIREYSEL', 'ARABAM', 'KURUMSAL', 'GALERI', 'SIGORTA'));

grant insert (musteri_tipi) on public.kayitlar to authenticated;
grant update (musteri_tipi) on public.kayitlar to authenticated;

comment on column public.kayitlar.musteri_tipi is
  'Müşteri tipi (067): BIREYSEL/ARABAM/KURUMSAL/GALERI/SIGORTA, NULL = seçilmedi. Herkes yazar.';

alter table public.islemler
  add column kdv_orani smallint check (kdv_orani is null or kdv_orani in (0, 1, 10, 20)),
  add column belge_turu text check (belge_turu is null or belge_turu in ('FATURA', 'FIS', 'BELGESIZ')),
  add column belge_no text check (belge_no is null or length(belge_no) between 1 and 40);

alter table public.islemler
  add constraint islemler_belge_gider_chk check (belge_turu is null or tur = 'GIDER');

comment on column public.islemler.kdv_orani is 'KDV oranı % (067), tutar KDV dâhil. NULL = belirtilmedi.';
comment on column public.islemler.belge_turu is 'Gider belgesi (067): FATURA/FIS/BELGESIZ. Yalnızca GİDER.';
comment on column public.islemler.belge_no is 'Gider belge numarası (067).';

create or replace view public.v_kdv_ozet_aylik with (security_invoker = true) as
with satis as (
  select business_id, ay, sum(kdv) as kdv, sum(fatura_adet)::int as adet
  from public.v_kdv_aylik
  group by business_id, ay
),
alis as (
  select i.business_id,
         date_trunc('month', i.islem_tarihi)::date as ay,
         sum(round(i.tutar * i.kdv_orani / (100 + i.kdv_orani), 2)) as kdv,
         count(*)::int as adet
  from public.islemler i
  where i.durum = 'ONAYLANDI'
    and i.tur = 'GIDER'
    and i.belge_turu = 'FATURA'
    and i.kdv_orani is not null
    and i.kaynak::text not in ('TRANSFER', 'CEPTEN')
    and public.is_finance(i.business_id)
  group by i.business_id, date_trunc('month', i.islem_tarihi)::date
)
select
  coalesce(s.business_id, a.business_id) as business_id,
  coalesce(s.ay, a.ay) as ay,
  coalesce(s.kdv, 0) as hesaplanan_kdv,
  coalesce(s.adet, 0) as satis_fatura_adet,
  coalesce(a.kdv, 0) as indirilecek_kdv,
  coalesce(a.adet, 0) as alis_fatura_adet,
  coalesce(s.kdv, 0) - coalesce(a.kdv, 0) as odenecek_kdv
from satis s
full outer join alis a on a.business_id = s.business_id and a.ay = s.ay;

revoke all on public.v_kdv_ozet_aylik from anon;
grant select on public.v_kdv_ozet_aylik to authenticated;

comment on view public.v_kdv_ozet_aylik is
  'Ödenecek KDV tahmini (067): hesaplanan (kayıt faturaları, 066) − indirilecek (onaylı gider faturaları). Finans-only.';
