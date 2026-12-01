-- ============================================================
-- PilotGarage — 066: Kayıt fatura bilgisi + aylık KDV özeti
-- ============================================================
-- Owner request 2026-12-01: kayda fatura no / fatura tarihi / fatura kesildi,
-- "faturası kesilmemişler" listesi ve aylık KDV özeti.
--
-- Kolonlar (kayitlar):
--   fatura_no      text, NULL = yok. Baştaki/sondaki boşluk kırpılır, boş → NULL.
--                  İşletme içinde TEKİL (harf büyüklüğü/boşluk farkı aynı sayılır).
--   fatura_tarihi  date, NULL = yok. KDV özeti bu tarihin AYINA göre gruplanır.
--   fatura_kesildi boolean, varsayılan false. true ⇒ no + tarih zorunlu (CHECK).
--   kdv_orani      smallint, varsayılan 20 (genel oran). Yalnızca 0/1/10/20.
--
-- Tutar: kaydın gelir tutarı = coalesce(kayit.tutar, paket fiyatı) — gelirin
-- doğduğu tutarla aynı kural (034). Tutarlar KDV DÂHİL kabul edilir:
--   KDV    = round(brüt × oran / (100 + oran), 2)   — fatura (satır) bazında
--   matrah = brüt − KDV
-- Tutarı olmayan (paket de tutar da yok) kayıt özete girmez.
--
-- Yetki: fatura alanları FİNANS-ONLY (Yönetici + Muhasebe) — 034'ün tutar/yöntem
-- deseninin aynısı: strip trigger finans dışı için INSERT'te varsayılana döndürür,
-- UPDATE'te ESKİ değere sabitler (personel kaydı düzenlerken faturayı silemez).
-- Kolon grant'leri 028'in kolon bazlı INSERT/UPDATE grant'lerine eklenir.
-- v_kdv_aylik security_invoker + is_finance → Personel 0 satır görür.
--
-- Kasa/Onay davranışı DEĞİŞMEZ: fatura bilgisi kayda aittir, işleme kopyalanmaz.
-- Frontend sırası: bu migration ÖNCE çalışmalı — istemci yeni kolonları select
-- eder, kolon yokken PostgREST tüm kayıt sorgusunu 400 ile reddeder (2026-08-09 dersi).
-- Smoke test PASS 45.
-- ============================================================

alter table public.kayitlar
  add column fatura_no text,
  add column fatura_tarihi date,
  add column fatura_kesildi boolean not null default false,
  add column kdv_orani smallint not null default 20;

alter table public.kayitlar
  add constraint kayitlar_kdv_orani_chk check (kdv_orani in (0, 1, 10, 20)),
  add constraint kayitlar_fatura_no_chk check (fatura_no is null or length(fatura_no) between 1 and 40),
  add constraint kayitlar_fatura_kesildi_chk check (
    not fatura_kesildi or (fatura_no is not null and fatura_tarihi is not null)
  );

create unique index kayitlar_fatura_no_ux
  on public.kayitlar (business_id, lower(fatura_no))
  where fatura_no is not null;

create index kayitlar_fatura_bekleyen_idx
  on public.kayitlar (business_id)
  where durum = 'TAMAMLANDI' and not fatura_kesildi;

grant insert (fatura_no, fatura_tarihi, fatura_kesildi, kdv_orani) on public.kayitlar to authenticated;
grant update (fatura_no, fatura_tarihi, fatura_kesildi, kdv_orani) on public.kayitlar to authenticated;

comment on column public.kayitlar.fatura_no is 'Fatura numarası (066). Finans-only; işletme içinde tekil.';
comment on column public.kayitlar.fatura_tarihi is 'Fatura tarihi (066). Aylık KDV özeti bu tarihin ayına göre.';
comment on column public.kayitlar.fatura_kesildi is 'Fatura kesildi mi (066). true ⇒ no + tarih zorunlu.';
comment on column public.kayitlar.kdv_orani is 'KDV oranı % (066): 0/1/10/20, varsayılan 20. Tutar KDV dâhil.';

-- ── Strip trigger: fatura alanları yalnızca finans ──

create or replace function public.kayit_fatura_alanlari()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_finance(new.business_id) then
    if tg_op = 'UPDATE' then
      new.fatura_no := old.fatura_no;
      new.fatura_tarihi := old.fatura_tarihi;
      new.fatura_kesildi := old.fatura_kesildi;
      new.kdv_orani := old.kdv_orani;
    else
      new.fatura_no := null;
      new.fatura_tarihi := null;
      new.fatura_kesildi := false;
      new.kdv_orani := 20;
    end if;
  end if;
  -- normalleştirme: boşluk kırp, boş → NULL (tekillik ve CHECK buna göre çalışır)
  new.fatura_no := nullif(btrim(new.fatura_no), '');
  return new;
end;
$$;

drop trigger if exists kayit_fatura_alanlari_bi on public.kayitlar;
create trigger kayit_fatura_alanlari_bi
before insert or update on public.kayitlar
for each row execute function public.kayit_fatura_alanlari();

-- ── Aylık KDV özeti ──

create or replace view public.v_kdv_aylik with (security_invoker = true) as
select
  k.business_id,
  date_trunc('month', k.fatura_tarihi)::date as ay,
  k.kdv_orani,
  count(*)::int as fatura_adet,
  sum(b.brut) as brut,
  sum(b.kdv) as kdv,
  sum(b.brut - b.kdv) as matrah
from public.kayitlar k
left join public.paketler p on p.id = k.paket_id
cross join lateral (
  select coalesce(k.tutar, p.price) as brut,
         round(coalesce(k.tutar, p.price) * k.kdv_orani / (100 + k.kdv_orani), 2) as kdv
) b
where k.fatura_kesildi
  and b.brut is not null
  and public.is_finance(k.business_id)
group by k.business_id, date_trunc('month', k.fatura_tarihi)::date, k.kdv_orani;

revoke all on public.v_kdv_aylik from anon;
grant select on public.v_kdv_aylik to authenticated;

comment on view public.v_kdv_aylik is
  'Aylık KDV özeti (066): kesilmiş faturalar, fatura_tarihi ayı × KDV oranı. Tutar KDV dâhil, KDV satır bazında yuvarlanır. Finans-only.';
