-- ============================================================
-- PilotGarage — 068: Cari (Vadeli) kayıt — gelir kasaya TAHSİLATTA girer
-- ============================================================
-- Owner kararı 2026-12-01: "Cari (Vadeli)" ödemeli bir araç kaydında gelir
-- kasaya kayıt tamamlanınca DEĞİL, tahsilat yapılınca girer.
--
-- Model (032'nin borç/ödeme modelini aynen kullanır, yeni para yolu yok):
--   kayitlar.cari_isletme_id  dolu ⇒ kayıt vadelidir.
--   Kayıt TAMAMLANDI olunca kasa geliri DOĞMAZ (kayit_tamamlandi_islem atlar);
--   onun yerine o cariye bir BORÇ hareketi yazılır (tur GELIR, kasa_durumu YOK,
--   cari_hareketler.kayit_id = kayıt). Tahsilat carinin mevcut "Ödeme Topla"
--   akışıdır: yansit_cari_hareket → BEKLIYOR kasa geliri (yöntem o an seçilir,
--   055) → Yönetici Onay'ı → kasaya girer. Kasa, Onay ve bakiye kuralları
--   değişmez.
--
-- Kurallar:
--   • Finans-only (034 deseni): personelin INSERT'inde NULL'a, UPDATE'inde eski
--     değere sabitlenir.
--   • Cari aynı işletmenin carisi olmalı.
--   • Vadeli kayıtta odeme_yontemi / komisyon YOK (CHECK) — yöntem tahsilatta.
--   • Tamamlanmış kaydın carisi değiştirilemez (önce durumu değiştir). İstisna:
--     cari silinince FK'nın SET NULL'ı (cari artık yok).
--   • TAMAMLANDI'dan çıkınca TAHSİL EDİLMEMİŞ (YOK) borç silinir; tahsil
--     edilmiş/onay bekleyen borç kalır (karar verilmiş para, 008/013 deseni).
--   • Kayıt başına en fazla bir borç (kısmî unique index; tekrar tamamlanınca
--     ON CONFLICT DO NOTHING — tahsil edilmiş borç varken çift borç doğmaz).
--   • Kayıt silinince tahsil edilmemiş borcu da silinir.
--   • "Tekrar Onaya Gönder" (051) vadeli kayıtta reddedilir — kasa geliri
--     doğurmamalı.
--
-- Frontend sırası: istemci kayıtları `cari:cari_isletmeler(...)` embed'iyle
-- okur → bu migration frontend'den ÖNCE çalışmalı (kolon/FK yokken PostgREST
-- tüm kayıt sorgusunu 400 ile reddeder). Smoke test PASS 47.
-- ============================================================

alter table public.kayitlar
  add column cari_isletme_id uuid references public.cari_isletmeler (id) on delete set null;

alter table public.kayitlar
  add constraint kayitlar_vadeli_yontemsiz_chk check (
    cari_isletme_id is null or (odeme_yontemi is null and komisyon is null)
  );

create index kayitlar_cari_idx on public.kayitlar (cari_isletme_id) where cari_isletme_id is not null;

grant insert (cari_isletme_id) on public.kayitlar to authenticated;
grant update (cari_isletme_id) on public.kayitlar to authenticated;

comment on column public.kayitlar.cari_isletme_id is
  'Cari (Vadeli) kayıt (068): tamamlanınca bu cariye borç yazılır, kasa geliri tahsilatta doğar. Finans-only.';

alter table public.cari_hareketler
  add column kayit_id uuid references public.kayitlar (id) on delete set null;

create unique index cari_hareketler_kayit_ux
  on public.cari_hareketler (kayit_id) where kayit_id is not null;

comment on column public.cari_hareketler.kayit_id is
  'Vadeli kayıttan doğan borç (068). Kayıt başına en fazla bir.';

-- ── BEFORE: finans-only + doğrulama ──

create or replace function public.kayit_cari_alani()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_cari_business uuid;
begin
  if not public.is_finance(new.business_id) then
    if tg_op = 'UPDATE' then
      -- istisna: cari silindiğinde FK'nın SET NULL'ı (cari artık yok)
      if not (old.cari_isletme_id is not null and new.cari_isletme_id is null
              and not exists (select 1 from cari_isletmeler where id = old.cari_isletme_id)) then
        new.cari_isletme_id := old.cari_isletme_id;
      end if;
    else
      new.cari_isletme_id := null;
    end if;
  end if;

  if new.cari_isletme_id is not null then
    select business_id into v_cari_business from cari_isletmeler where id = new.cari_isletme_id;
    if v_cari_business is distinct from new.business_id then
      raise exception 'Seçilen cari hesap bu işletmeye ait değil.';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.durum = 'TAMAMLANDI'
     and new.cari_isletme_id is distinct from old.cari_isletme_id
     and not (new.cari_isletme_id is null and old.cari_isletme_id is not null
              and not exists (select 1 from cari_isletmeler where id = old.cari_isletme_id)) then
    raise exception 'Tamamlanmış kaydın cari (vadeli) bilgisi değiştirilemez — önce durumu değiştirin.';
  end if;
  return new;
end;
$$;

drop trigger if exists kayit_cari_alani_bi on public.kayitlar;
create trigger kayit_cari_alani_bi
before insert or update on public.kayitlar
for each row execute function public.kayit_cari_alani();

-- ── AFTER: tamamlanınca cariye borç, çıkınca tahsil edilmemiş borcu sil ──

create or replace function public.kayit_vadeli_borc()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_was_tamamlandi boolean;
  v_paket_name text;
  v_paket_price numeric;
  v_tutar numeric;
begin
  if current_setting('app.geri_al', true) = '1' then
    return new; -- çöpten geri alma: borç zaten var ya da karar verildi
  end if;
  v_was_tamamlandi := tg_op = 'UPDATE' and old.durum = 'TAMAMLANDI';

  if new.cari_isletme_id is not null and new.durum = 'TAMAMLANDI' and not v_was_tamamlandi then
    if new.paket_id is not null then
      select name, price into v_paket_name, v_paket_price from paketler where id = new.paket_id;
    end if;
    v_tutar := coalesce(new.tutar, v_paket_price);
    if v_tutar is not null and v_tutar > 0 then
      insert into cari_hareketler
        (cari_isletme_id, tur, tutar, note, tarih, created_by, kayit_id)
      values
        (new.cari_isletme_id, 'GELIR', v_tutar,
         new.plaka || ' — ' || coalesce(v_paket_name, 'Servis'),
         istanbul_today(), auth.uid(), new.id)
      on conflict (kayit_id) where kayit_id is not null do nothing;
    end if;
  elsif v_was_tamamlandi and new.durum <> 'TAMAMLANDI' then
    delete from cari_hareketler where kayit_id = new.id and kasa_durumu = 'YOK';
  end if;
  return new;
end;
$$;

drop trigger if exists kayit_vadeli_borc_ai on public.kayitlar;
create trigger kayit_vadeli_borc_ai
after insert or update on public.kayitlar
for each row execute function public.kayit_vadeli_borc();

-- ── BEFORE DELETE: silinen kaydın tahsil edilmemiş borcu da gider ──

create or replace function public.kayit_vadeli_borc_sil()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  delete from cari_hareketler where kayit_id = old.id and kasa_durumu = 'YOK';
  return old;
end;
$$;

drop trigger if exists kayit_vadeli_borc_bd on public.kayitlar;
create trigger kayit_vadeli_borc_bd
before delete on public.kayitlar
for each row execute function public.kayit_vadeli_borc_sil();

-- ── kayit_tamamlandi_islem: 034 gövdesi birebir + vadeli kayıtta kasa geliri yok ──

create or replace function public.kayit_tamamlandi_islem()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_paket_name text;
  v_paket_price numeric;
  v_tutar numeric;
  v_komisyon numeric;
  v_kategori uuid;
  v_was_tamamlandi boolean;
begin
  if current_setting('app.geri_al', true) = '1' then
    return new; -- restore: geliri zaten var (ya da karar verildi)
  end if;
  -- 068: vadeli kayıt kasa geliri doğurmaz — borç cariye yazılır (kayit_vadeli_borc)
  if new.cari_isletme_id is not null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    v_was_tamamlandi := false;
  else
    v_was_tamamlandi := (old.durum = 'TAMAMLANDI');
  end if;

  if new.durum = 'TAMAMLANDI' and not v_was_tamamlandi then
    if new.paket_id is not null then
      select name, price into v_paket_name, v_paket_price
      from paketler where id = new.paket_id;
    end if;
    -- finans özel tutar girmişse onu, yoksa paket fiyatını kullan
    v_tutar := coalesce(new.tutar, v_paket_price);
    if v_tutar is not null and v_tutar > 0
       and not exists (select 1 from islemler
                       where kayit_id = new.id and durum <> 'REDDEDILDI') then
      select id into v_kategori
      from kategoriler
      where business_id = new.business_id and tur = 'GELIR'
        and label = 'Servis Ücreti' and is_active
      limit 1;
      -- komisyon yalnızca KK + geçerli (tutardan küçük) ise taşınır
      v_komisyon := case
        when new.odeme_yontemi = 'KREDI_KARTI' and new.komisyon is not null
             and new.komisyon < v_tutar then new.komisyon
        else null end;
      insert into islemler
        (business_id, tur, tutar, baslik, kategori_id, kaynak, durum,
         islem_tarihi, created_by, kayit_id, odeme_yontemi, komisyon)
      values
        (new.business_id, 'GELIR', v_tutar,
         new.plaka || ' — ' || coalesce(v_paket_name, 'Servis'),
         v_kategori, 'KAYIT', 'BEKLIYOR', istanbul_today(), auth.uid(), new.id,
         new.odeme_yontemi, v_komisyon);
    end if;
  elsif v_was_tamamlandi and new.durum <> 'TAMAMLANDI' then
    delete from islemler where kayit_id = new.id and durum = 'BEKLIYOR';
  end if;
  return new;
end;
$$;

-- ── kayit_tekrar_onaya_gonder: 051 gövdesi birebir + vadeli kayıtta red ──

create or replace function public.kayit_tekrar_onaya_gonder(p_kayit_id uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  k record;
  v_paket_name text;
  v_paket_price numeric;
  v_tutar numeric;
  v_komisyon numeric;
  v_kategori uuid;
  v_islem uuid;
begin
  select * into k from kayitlar where id = p_kayit_id for update;
  if not found then
    raise exception 'Kayıt bulunamadı.';
  end if;
  if not (is_yonetici() and can_access_business(k.business_id)) then
    raise exception 'Kaydı onaya gönderme yetkisi yalnızca Yöneticidedir.';
  end if;
  -- 068
  if k.cari_isletme_id is not null then
    raise exception 'Bu kayıt cari hesaba (vadeli) yazılı — tahsilat cari hesabın "Ödeme Topla" adımıyla yapılır.';
  end if;

  if exists (select 1 from islemler
             where kayit_id = p_kayit_id and durum = 'BEKLIYOR') then
    return null;
  end if;
  if exists (select 1 from islemler
             where kayit_id = p_kayit_id and durum = 'ONAYLANDI') then
    raise exception 'Bu kaydın geliri zaten onaylanmış ve kasaya işlenmiş. Tekrar onaya göndermek için ilgili işlemi "Onaya Geri Gönder" ile geri alın.';
  end if;
  if k.durum <> 'TAMAMLANDI' then
    raise exception 'Yalnızca tamamlanan kayıtların geliri onaya gönderilebilir.';
  end if;

  if k.paket_id is not null then
    select name, price into v_paket_name, v_paket_price from paketler where id = k.paket_id;
  end if;
  v_tutar := coalesce(k.tutar, v_paket_price);
  if v_tutar is null or v_tutar <= 0 then
    raise exception 'Bu kayıt için bir gelir tutarı yok (paket veya tutar girilmemiş).';
  end if;

  select id into v_kategori
  from kategoriler
  where business_id = k.business_id and tur = 'GELIR'
    and label = 'Servis Ücreti' and is_active
  limit 1;

  v_komisyon := case
    when k.odeme_yontemi = 'KREDI_KARTI' and k.komisyon is not null
         and k.komisyon < v_tutar then k.komisyon
    else null end;

  insert into islemler
    (business_id, tur, tutar, baslik, kategori_id, kaynak, durum,
     islem_tarihi, created_by, kayit_id, odeme_yontemi, komisyon)
  values
    (k.business_id, 'GELIR', v_tutar,
     k.plaka || ' — ' || coalesce(v_paket_name, 'Servis'),
     v_kategori, 'KAYIT', 'BEKLIYOR', istanbul_today(), auth.uid(), k.id,
     k.odeme_yontemi, v_komisyon)
  returning id into v_islem;

  perform log_audit('KAYIT_TEKRAR_ONAYA', 'kayitlar', p_kayit_id::text,
    jsonb_build_object('islem_id', v_islem, 'tutar', v_tutar,
                       'odeme_yontemi', k.odeme_yontemi));
  return v_islem;
end;
$$;
