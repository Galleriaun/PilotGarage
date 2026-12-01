-- ============================================================
-- PilotGarage — 065: Eski yöntemsiz onaylı işlemler → Kredi Kartı
-- ============================================================
-- Sorun: 054'ten önce beş ödeme yolu (maaş, avans, prim, sabit gider, cari
-- tahsilat) yöntemsiz (NULL) işlem doğuruyordu. Bunlar Toplam Bakiye'yi
-- oynatır ama hiçbir kovaya girmez → Nakit + KK + Havale ≠ Toplam
-- (sahada: Toplam 877.724,63 ₺, kovalar 1.345.124,63 ₺; fark −467.400,00 ₺
-- = 23 PERSONEL −471.400,00 + 1 CARI_HESAP +4.000,00).
--
-- Owner kararı (2026-12-01): hepsi KREDI_KARTI — 064'ün "seçilmemiş = Kredi
-- Kartı" kuralıyla aynı.
--
-- Kapsam: YALNIZCA durum = ONAYLANDI ve odeme_yontemi IS NULL. BEKLIYOR
-- satırlara dokunulmaz (KAYIT gelirinde yöntem Onay'da seçilir), REDDEDILDI
-- satırlar kasayı etkilemez. Tutar/durum/tarih hiçbir alana dokunulmaz;
-- Toplam Bakiye DEĞİŞMEZ, yalnızca fark Kredi Kartı kovasına geçer.
--
-- Değişmezlik: onaylı satırları islemler_immutable_guard korur. Guard
-- fonksiyonuna kalıcı bir istisna AÇILMAZ — trigger yalnızca bu DO bloğunun
-- içinde kapatılıp aynı blokta yeniden açılır. DO bloğu tek bir işlemdir:
-- herhangi bir hata olursa kapatma dâhil her şey geri alınır, trigger kapalı
-- kalamaz. ALTER TABLE commit'e kadar ACCESS EXCLUSIVE kilit tutar → arada
-- başka bir oturum islemler'e yazamaz, pencereden başka satır sızamaz.
--
-- Sıra: 064'ten sonra çalıştırın (smoke test PASS 43 064'ü, PASS 44 bunu
-- sınar). Frontend ile sıra kısıtı yok — şema değişmiyor.
-- ============================================================

do $$
declare
  v_ids uuid[];
  v_ozet jsonb;
begin
  select coalesce(jsonb_object_agg(kaynak, jsonb_build_object('adet', adet, 'net', net)), '{}'::jsonb)
  into v_ozet
  from (
    select kaynak::text as kaynak, count(*) as adet,
           sum(case when tur = 'GELIR' then tutar else -tutar end) as net
    from public.islemler
    where durum = 'ONAYLANDI' and odeme_yontemi is null
    group by kaynak
  ) s;

  execute 'alter table public.islemler disable trigger islemler_immutable';

  with g as (
    update public.islemler
    set odeme_yontemi = 'KREDI_KARTI'
    where durum = 'ONAYLANDI' and odeme_yontemi is null
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_ids from g;

  execute 'alter table public.islemler enable trigger islemler_immutable';

  perform public.log_audit('ISLEM_YONTEMI_VARSAYILAN', 'islemler', 'toplu',
    jsonb_build_object(
      'odeme_yontemi', 'KREDI_KARTI',
      'onceki', 'NULL',
      'guncellenen', coalesce(array_length(v_ids, 1), 0),
      'kaynaga_gore', v_ozet,
      'ids', to_jsonb(v_ids)));

  raise notice '065: % onaylı işlemin ödeme yöntemi Kredi Kartı yapıldı — %',
    coalesce(array_length(v_ids, 1), 0), v_ozet;

  -- doğrulama: trigger açık ve yöntemsiz onaylı satır kalmadı
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.islemler'::regclass
      and tgname = 'islemler_immutable' and tgenabled = 'O'
  ) then
    raise exception '065: islemler_immutable yeniden açılamadı';
  end if;
  if exists (
    select 1 from public.islemler
    where durum = 'ONAYLANDI' and odeme_yontemi is null
  ) then
    raise exception '065: yöntemsiz onaylı işlem kaldı';
  end if;
end $$;
