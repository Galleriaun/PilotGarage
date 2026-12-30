-- 077: cari hareketinde araç marka/model (owner 2026-12-30).
-- Cari araçları (Has, Galeri Fatih, Borusan…) kayıt değil, elle girilen borç
-- hareketi: plaka `note`ta, marka/model için yer yoktu.
-- NULL bırakılabilir (DEFAULT '' NOT NULL değil): çöpten geri alma satırı
-- jsonb_populate_record ile kurar; 077 öncesi silinenlerde bu alanlar NULL gelir.
alter table public.cari_hareketler
  add column if not exists marka text check (char_length(marka) <= 40),
  add column if not exists model text check (char_length(model) <= 40);

comment on column public.cari_hareketler.marka is
  'Araç markası (077), elle girilen borçta. Kayıttan doğan borçta (kayit_id) boş; ekran kaydınkini gösterir.';
comment on column public.cari_hareketler.model is
  'Araç modeli (077), bkz. marka.';

-- cari_hareketler'de istemci UPDATE policy'si bilerek yok (tutar/kasa_durumu
-- kilidi). Yalnızca iki tanıtım alanını yazan dar bir RPC; tahsil edilmiş
-- harekette de çalışır çünkü para alanlarına dokunmaz.
create or replace function public.set_cari_hareket_arac(p_hareket_id uuid, p_marka text, p_model text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  h record;
begin
  select ch.id, ch.tur, ch.kayit_id, ch.marka, ch.model, ci.business_id
    into h
    from cari_hareketler ch
    join cari_isletmeler ci on ci.id = ch.cari_isletme_id
   where ch.id = p_hareket_id
     for update of ch;
  -- yetkisiz ile bulunamayan aynı hatayı verir (id yoklaması yapılamasın)
  if h.id is null or not coalesce(is_finance(h.business_id), false) then
    raise exception 'Hareket bulunamadı ya da yetkiniz yok';
  end if;
  if h.tur <> 'GELIR' or h.kayit_id is not null then
    raise exception 'Marka/model yalnızca elle girilen borçta düzenlenir';
  end if;

  update cari_hareketler
     set marka = nullif(btrim(p_marka), ''),
         model = nullif(btrim(p_model), '')
   where id = h.id;

  perform log_audit('ARAC_DUZENLE', 'cari_hareketler', h.id::text,
    jsonb_build_object('eski_marka', h.marka, 'eski_model', h.model,
                       'marka', nullif(btrim(p_marka), ''), 'model', nullif(btrim(p_model), '')));
end;
$$;
revoke all on function public.set_cari_hareket_arac(uuid, text, text) from public, anon;
grant execute on function public.set_cari_hareket_arac(uuid, text, text) to authenticated;
