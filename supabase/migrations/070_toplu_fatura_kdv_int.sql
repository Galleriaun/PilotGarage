-- ============================================================
-- PilotGarage — 070: toplu_fatura_kes KDV parametresi int
-- ============================================================
-- 069'da p_kdv smallint idi; düz sayı (20) integer olarak geldiği için
-- `toplu_fatura_kes(..., 20)` "function does not exist" verdi (smoke test
-- PASS 48(f) yakaladı). Farklı parametre tipi create or replace ile
-- değiştirilemez, yanına aşırı yükleme eklenirdi (033 dersi) → eski imza
-- düşürülür, gövde 069'dan birebir, yalnızca p_kdv int. Doğrulama
-- (0/1/10/20) gövdede zaten var; toplu_faturalar.kdv_orani smallint'e
-- atama sırasında dönüşür.
-- ============================================================

drop function if exists public.toplu_fatura_kes(uuid, date, date, text, date, smallint);

create or replace function public.toplu_fatura_kes(
  p_cari uuid, p_bas date, p_bit date, p_no text, p_tarih date, p_kdv int
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_business uuid;
  v_no text := nullif(btrim(p_no), '');
  v_adet int;
  v_tutar numeric;
  v_id uuid;
begin
  select business_id into v_business from cari_isletmeler where id = p_cari;
  if v_business is null then raise exception 'Cari hesap bulunamadı.'; end if;
  if not otomasyon_ya_da_finans(v_business) then
    raise exception 'Toplu fatura kesme yetkisi yok.';
  end if;
  if v_no is null or length(v_no) > 40 then raise exception 'Fatura numarası girin (en fazla 40 karakter).'; end if;
  if p_bas is null or p_bit is null or p_bit < p_bas then raise exception 'Geçersiz fatura dönemi.'; end if;
  if p_tarih is null or p_tarih > istanbul_today() then raise exception 'Fatura tarihi bugünden ileri olamaz.'; end if;
  if p_kdv not in (0, 1, 10, 20) then raise exception 'Geçersiz KDV oranı.'; end if;

  perform pg_advisory_xact_lock(hashtext('toplu_fatura:' || v_business::text));

  if exists (select 1 from toplu_faturalar where business_id = v_business and lower(fatura_no) = lower(v_no))
     or exists (select 1 from kayitlar where business_id = v_business and lower(fatura_no) = lower(v_no)) then
    raise exception 'Bu fatura numarası bu işletmede zaten kullanılmış.';
  end if;

  select count(*), sum(coalesce(k.tutar, p.price))
  into v_adet, v_tutar
  from kayitlar k left join paketler p on p.id = k.paket_id
  where k.cari_isletme_id = p_cari and k.durum = 'TAMAMLANDI'
    and not k.fatura_kesildi and k.tarih between p_bas and p_bit
    and coalesce(k.tutar, p.price) is not null;
  if v_adet = 0 then
    raise exception 'Bu dönemde faturalanacak tamamlanmış iş yok.';
  end if;

  insert into toplu_faturalar
    (business_id, cari_isletme_id, donem_bas, donem_bit, fatura_no, fatura_tarihi, kdv_orani, adet, tutar, created_by)
  values (v_business, p_cari, p_bas, p_bit, v_no, p_tarih, p_kdv, v_adet, v_tutar, auth.uid())
  returning id into v_id;

  perform set_config('app.harici_aktar', '1', true);
  update kayitlar k
  set fatura_no = v_no, fatura_tarihi = p_tarih, fatura_kesildi = true, kdv_orani = p_kdv,
      toplu_fatura_id = v_id
  from (select k2.id from kayitlar k2 left join paketler p on p.id = k2.paket_id
        where k2.cari_isletme_id = p_cari and k2.durum = 'TAMAMLANDI'
          and not k2.fatura_kesildi and k2.tarih between p_bas and p_bit
          and coalesce(k2.tutar, p.price) is not null) s
  where k.id = s.id;
  perform set_config('app.harici_aktar', '', true);

  perform log_audit('TOPLU_FATURA_KES', 'toplu_faturalar', v_id::text,
    jsonb_build_object('cari', p_cari, 'no', v_no, 'adet', v_adet, 'tutar', v_tutar,
                       'donem', jsonb_build_array(p_bas, p_bit)));
  return v_id;
end;
$$;
revoke all on function public.toplu_fatura_kes(uuid, date, date, text, date, int) from public;
revoke all on function public.toplu_fatura_kes(uuid, date, date, text, date, int) from anon;
grant execute on function public.toplu_fatura_kes(uuid, date, date, text, date, int) to authenticated;

