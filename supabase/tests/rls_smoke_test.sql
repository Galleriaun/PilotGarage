-- ============================================================
-- PilotGarage — RLS & invariant smoke test (Sprint 4, §15 pre-launch)
--
-- HOW TO RUN: paste the whole file into the Supabase SQL editor and run.
-- Everything happens inside one transaction that is ROLLED BACK at the
-- end — no test data survives, safe to run on the live project.
--
-- Prerequisite: migrations 001–062 applied. (Checks were written against
-- 001–013; the later migrations keep every asserted behavior — decided-row
-- immutability now has RPC-only escape hatches that this file does not
-- exercise, so all checks still pass unchanged.)
--
-- On success the messages end with:  ALL TESTS PASSED (rolled back)
-- On the first failed check it stops with:  FAIL: <what broke>
--
-- Covers (ARCHITECTURE.md §15):
--   • Pending/NULL-role user gets zero rows on every table
--   • DISABLED cuts access at the next request
--   • Business-scoped user sees zero rows from the other business
--   • Muhasebe cannot change role/status/business access (RPC-level)
--   • No client path writes an ONAYLANDI işlem; decided rows immutable
--   • KAYIT-sourced işlem cannot be approved without ödeme yöntemi
--   • Cari yansıt → reject → re-yansıt → approve round trip (bug fix 008)
--   • Rejected kayıt geliri re-queues on re-complete (bug fix 008)
--   • v_kasa_ozet matches hand-computed totals (checked as a delta,
--     so it works regardless of existing data)
--   • Kayıt silme goes through Onay (013): staff request, finance-only
--     approve, flags RPC-only; deletion removes the pending gelir but
--     decided gelirler survive detached (immutable kasa history)
--   • Bildirim visibility re-checks the current role per type (031)
--   • Onaya Geri Gönder: Yönetici-only, komisyon çocuğu çöpe düşmeden
--     silinip yeniden onayda tekrar doğar, cari hareket BEKLIYOR'a döner (040)
--   • Para transferi: iki bacak birlikte doğar/silinir, ciro ve bakiye
--     değişmez, çöpe düşmez, onaya geri gönderilemez (041)
--   • Transferi geri al: ters aktarım yazılır, kova eski hâline döner,
--     ikinci kez geri alınamaz, geri alınmış aktarım silinemez (042)
--   • Transfer nakit bakiyesini aşamaz; tam bakiye serbest, boş kovadan
--     1 kuruş bile çıkmaz (043)
--   • Onay/red + kayıt silme kararı yalnızca Yönetici; Muhasebe RPC'den de
--     geçemez ve ONAY bildirimi almaz (044)
--   • Avans/prim BEKLIYOR doğar (kasa kıpırdamaz), red personel defterinden
--     de siler, maaş hâlâ born-ONAYLANDI (045)
--   • İstekleri Muhasebe ne görür ne karara bağlar; yalnızca Yönetici (046)
--   • Onaya geri gönder cron born-ONAYLANDI (sabit gider / tekrar) satırları
--     reddeder; normal onaylanmış MANUEL geçer (049)
--   • Prim paketleri: yazma yalnızca Yönetici, okuma finans, Personel görmez;
--     give_prim başlığı açıklamadan/paket adından türer (050)
--
-- NOT covered here (needs the deployed app / dashboard):
--   • Storage policies, PWA, cron firing, UI walkthrough per role.
-- ============================================================

begin;

-- ── Impersonation helpers (temp schema — vanish on rollback) ──

create function pg_temp.login(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

-- 071: anonim ziyaretçi (web sitesi) — PostgREST anon rolü
create function pg_temp.anon() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('role', 'anon', true);
end;
$$;

create function pg_temp.logout() returns void
language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

do $$
declare
  v_servis uuid;
  v_galeri uuid;

  u_pending  uuid := gen_random_uuid();
  u_personel uuid := gen_random_uuid();
  u_muhasebe uuid := gen_random_uuid();
  u_yonetici uuid := gen_random_uuid(); -- 040 Onaya Geri Gönder testleri

  v_paket    uuid;
  v_kayit    uuid;
  v_sikayet  uuid; -- 073
  v_kayit2   uuid; -- second kayıt for the silme-with-pending-gelir case
  v_kayit_g  uuid; -- a GALERI kayıt the SERVIS staff must not see
  v_cari     uuid;
  v_hareket  uuid;
  v_hareket2 uuid;
  v_gelir1   uuid;
  v_gelir2   uuid;
  v_islem_c1 uuid;
  v_islem_c2 uuid;
  v_gider    uuid;
  v_islem_g  uuid; -- a GALERI işlem the SERVIS Muhasebe must not see

  n bigint;
  v_izin uuid;   -- 048 İzinler
  v_izin2 uuid;
  v_mesai_giris timestamptz; -- 060 mesai otomatik kapatma
  v_mesai_cikis timestamptz;
  v_kapanis_ts  timestamptz;
  v_gece_ts     timestamptz; -- 061 gece vardiyası bitiş anı
  v_sabit uuid;  -- 054 sabit gider (yöntem kopyalama)
  v_maas  uuid;  -- 054 born-ONAYLANDI maaş (değişmezlik kontrolü)
  v_trash uuid;  -- 063 çöp geri alma (maaş / Mesai)
  v_mesai uuid;  -- 063 çöpten geri alınan Mesai kaydı
  v_kayit68 uuid; -- 068 vadeli kayıt
  v_cari68  uuid;
  v_cari68g uuid; -- 068 başka işletmenin carisi
  v_islem68 uuid;
  v_cari69   uuid; -- 069 tek cari aktarım + toplu fatura
  v_kayit69  uuid;
  v_fatura69 uuid;
  v_sonuc69  jsonb;
  v_durum text;
  v_randevu71 uuid; -- 071 web randevusu
  v_kayit71   uuid;
  v_sonuc71   jsonb;
  v_sirket73  uuid; -- 074 şirket evrakları
  v_evrak73   uuid;
  v_cari77   uuid; -- 077
  v_har77    uuid;
  v_aday76    uuid; -- 076 potansiyel cari
  gelir_before numeric;
  gider_before numeric;
  gelir_after numeric;
  gider_after numeric;
  nakit_before numeric; -- 042: kova neti geri almadan sonra eski hâline dönmeli
  nakit_after numeric;
begin
  -- ═══ Fixtures (as table owner — bypasses RLS by design) ═══

  select id into v_servis from businesses where code = 'SERVIS';
  select id into v_galeri from businesses where code = 'GALERI';
  if v_servis is null or v_galeri is null then
    raise exception 'FAIL: seed businesses missing — run 005_seed.sql first';
  end if;

  -- three auth users; handle_new_user makes each a PENDING/NULL-role profile
  insert into auth.users
    (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
     raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    ('00000000-0000-0000-0000-000000000000', u_pending,  'authenticated', 'authenticated',
     'rls-test-pending@test.local',  '', now(),
     '{"provider":"email","providers":["email"]}', '{"full_name":"Test Pending"}',  now(), now()),
    ('00000000-0000-0000-0000-000000000000', u_personel, 'authenticated', 'authenticated',
     'rls-test-personel@test.local', '', now(),
     '{"provider":"email","providers":["email"]}', '{"full_name":"Test Personel"}', now(), now()),
    ('00000000-0000-0000-0000-000000000000', u_muhasebe, 'authenticated', 'authenticated',
     'rls-test-muhasebe@test.local', '', now(),
     '{"provider":"email","providers":["email"]}', '{"full_name":"Test Muhasebe"}', now(), now()),
    ('00000000-0000-0000-0000-000000000000', u_yonetici, 'authenticated', 'authenticated',
     'rls-test-yonetici@test.local', '', now(),
     '{"provider":"email","providers":["email"]}', '{"full_name":"Test Yönetici"}', now(), now());

  select count(*) into n from profiles
  where id in (u_pending, u_personel, u_muhasebe) and status = 'PENDING' and role is null;
  if n <> 3 then
    raise exception 'FAIL: handle_new_user should create 3 PENDING/NULL-role profiles, got %', n;
  end if;
  raise notice 'PASS 01: signup trigger -> PENDING profile with NULL role';

  -- personel + muhasebe become ACTIVE members of SERVIS only
  update profiles set role = 'PERSONEL', status = 'ACTIVE' where id = u_personel;
  update profiles set role = 'MUHASEBE', status = 'ACTIVE' where id = u_muhasebe;
  insert into business_members (profile_id, business_id) values
    (u_personel, v_servis), (u_muhasebe, v_servis);
  -- yönetici: rol yeterli (erişim is_yonetici()'den; üyelik satırı gerekmez)
  update profiles set role = 'YONETICI', status = 'ACTIVE' where id = u_yonetici;

  -- SERVIS: paket + kayıt (positive controls), cari işletme + hareket
  insert into paketler (business_id, name, price)
  values (v_servis, 'RLS Test Paketi', 1500.00) returning id into v_paket;

  insert into kayitlar (business_id, plaka, musteri_adi, paket_id, created_by)
  values (v_servis, '34 RLS 001', 'Test Müşteri', v_paket, u_personel)
  returning id into v_kayit;

  insert into cari_isletmeler (business_id, name)
  values (v_servis, 'RLS Test Cari') returning id into v_cari;

  insert into cari_hareketler (cari_isletme_id, tur, tutar, note, created_by)
  values (v_cari, 'GELIR', 250.50, 'Test tahsilat', u_muhasebe)
  returning id into v_hareket;

  insert into sabit_giderler (business_id, name, tutar, odeme_gunu)
  values (v_servis, 'RLS Test Kira', 900.00, 15);

  insert into tekrar_kurallari (business_id, tur, tutar, baslik, siklik, next_run)
  values (v_servis, 'GIDER', 90.00, 'RLS Test Abonelik', 'AYLIK', istanbul_today());

  -- a SERVIS işlem so Muhasebe's visibility check is not vacuous
  insert into islemler (business_id, tur, tutar, baslik, kaynak, durum, created_by)
  values (v_servis, 'GIDER', 10.00, 'Servis test pending', 'MANUEL', 'BEKLIYOR', u_muhasebe);

  -- GALERI rows that SERVIS-scoped staff must never see
  insert into kayitlar (business_id, plaka, musteri_adi)
  values (v_galeri, '34 RLS 002', 'Galeri Müşteri') returning id into v_kayit_g;

  insert into islemler (business_id, tur, tutar, baslik, kaynak, durum)
  values (v_galeri, 'GIDER', 42.00, 'Galeri test gider', 'MANUEL', 'BEKLIYOR')
  returning id into v_islem_g;

  -- ═══ 1) PENDING / NULL-role: zero rows everywhere, own profile only ═══

  perform pg_temp.login(u_pending);

  select count(*) into n from profiles;
  if n <> 1 then raise exception 'FAIL: pending user should see exactly own profile row, got %', n; end if;

  select count(*) into n from businesses;        if n <> 0 then raise exception 'FAIL: pending sees businesses (%)', n; end if;
  select count(*) into n from business_members;  if n <> 0 then raise exception 'FAIL: pending sees business_members (%)', n; end if;
  select count(*) into n from paketler;          if n <> 0 then raise exception 'FAIL: pending sees paketler (%)', n; end if;
  select count(*) into n from kayitlar;          if n <> 0 then raise exception 'FAIL: pending sees kayitlar (%)', n; end if;
  select count(*) into n from kayit_fotograflar; if n <> 0 then raise exception 'FAIL: pending sees kayit_fotograflar (%)', n; end if;
  select count(*) into n from kategoriler;       if n <> 0 then raise exception 'FAIL: pending sees kategoriler (%)', n; end if;
  select count(*) into n from cari_isletmeler;   if n <> 0 then raise exception 'FAIL: pending sees cari_isletmeler (%)', n; end if;
  select count(*) into n from cari_hareketler;   if n <> 0 then raise exception 'FAIL: pending sees cari_hareketler (%)', n; end if;
  select count(*) into n from sabit_giderler;    if n <> 0 then raise exception 'FAIL: pending sees sabit_giderler (%)', n; end if;
  select count(*) into n from tekrar_kurallari;  if n <> 0 then raise exception 'FAIL: pending sees tekrar_kurallari (%)', n; end if;
  select count(*) into n from islemler;          if n <> 0 then raise exception 'FAIL: pending sees islemler (%)', n; end if;
  select count(*) into n from personel_odemeler; if n <> 0 then raise exception 'FAIL: pending sees personel_odemeler (%)', n; end if;
  select count(*) into n from audit_log;         if n <> 0 then raise exception 'FAIL: pending sees audit_log (%)', n; end if;

  begin
    insert into kayitlar (business_id, plaka, created_by)
    values (v_servis, '34 HACK 01', u_pending);
    raise exception 'FAIL: pending user could INSERT a kayıt';
  exception
    when insufficient_privilege or check_violation then null; -- expected: RLS refuses
  end;
  raise notice 'PASS 02: PENDING/NULL-role -> zero rows on all tables, writes refused';

  -- ═══ 2) PERSONEL: own business only, no finance ═══

  perform pg_temp.login(u_personel);

  select count(*) into n from kayitlar where business_id = v_servis;
  if n < 1 then raise exception 'FAIL: personel cannot see own-business kayıt (positive control)'; end if;
  select count(*) into n from kayitlar where business_id = v_galeri;
  if n <> 0 then raise exception 'FAIL: personel sees other-business kayitlar (%)', n; end if;
  select count(*) into n from paketler where business_id = v_galeri;
  if n <> 0 then raise exception 'FAIL: personel sees other-business paketler (%)', n; end if;

  -- finance tables: zero, regardless of business
  select count(*) into n from islemler;          if n <> 0 then raise exception 'FAIL: personel sees islemler (%)', n; end if;
  select count(*) into n from kategoriler;       if n <> 0 then raise exception 'FAIL: personel sees kategoriler (%)', n; end if;
  select count(*) into n from cari_isletmeler;   if n <> 0 then raise exception 'FAIL: personel sees cari_isletmeler (%)', n; end if;
  select count(*) into n from cari_hareketler;   if n <> 0 then raise exception 'FAIL: personel sees cari_hareketler (%)', n; end if;
  select count(*) into n from sabit_giderler;    if n <> 0 then raise exception 'FAIL: personel sees sabit_giderler (%)', n; end if;
  select count(*) into n from tekrar_kurallari;  if n <> 0 then raise exception 'FAIL: personel sees tekrar_kurallari (%)', n; end if;
  select count(*) into n from audit_log;         if n <> 0 then raise exception 'FAIL: personel sees audit_log (%)', n; end if;

  begin
    perform approve_islem(v_islem_g, null);
    raise exception 'FAIL: personel could call approve_islem';
  exception
    when others then
      if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yetkiniz yok / bulunamadı
  end;

  -- 009: colleague names resolve for same-business staff, but a PENDING
  -- user (no membership) stays invisible to non-Yönetici staff
  select count(*) into n from profiles where id in (u_personel, u_muhasebe);
  if n <> 2 then raise exception 'FAIL: personel should see own + same-business colleague profile, got %', n; end if;
  select count(*) into n from profiles where id = u_pending;
  if n <> 0 then raise exception 'FAIL: personel sees a PENDING (membership-less) profile'; end if;
  raise notice 'PASS 03: PERSONEL -> kayıt only, own business only, colleague names only (009), no finance/RPC access';

  -- ═══ 3) DISABLED cuts access at the next request ═══

  perform pg_temp.logout();
  update profiles set status = 'DISABLED' where id = u_personel;
  perform pg_temp.login(u_personel);

  select count(*) into n from kayitlar;
  if n <> 0 then raise exception 'FAIL: DISABLED user still sees kayitlar (%)', n; end if;
  perform pg_temp.logout();
  update profiles set status = 'ACTIVE' where id = u_personel;
  raise notice 'PASS 04: DISABLED -> zero rows immediately';

  -- ═══ 4) MUHASEBE: finance yes, role control no, other business no ═══

  perform pg_temp.login(u_muhasebe);

  select count(*) into n from islemler where business_id = v_servis;
  if n < 1 then raise exception 'FAIL: muhasebe cannot see own-business islemler (positive control)'; end if;
  select count(*) into n from islemler where business_id = v_galeri;
  if n <> 0 then raise exception 'FAIL: muhasebe sees other-business islemler (%)', n; end if;
  select count(*) into n from audit_log;
  if n <> 0 then raise exception 'FAIL: muhasebe sees audit_log — Yönetici-only (%)', n; end if;

  begin
    perform set_role(u_personel, 'MUHASEBE');
    raise exception 'FAIL: muhasebe could call set_role';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  begin
    perform set_status(u_personel, 'DISABLED');
    raise exception 'FAIL: muhasebe could call set_status';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  begin
    perform set_business_access(u_personel, array[v_galeri]);
    raise exception 'FAIL: muhasebe could call set_business_access';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  begin
    perform approve_signup(u_pending, 'PERSONEL', array[v_servis]);
    raise exception 'FAIL: muhasebe could call approve_signup';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  raise notice 'PASS 05: MUHASEBE -> all four role-control RPCs refused';

  -- direct writes to role/status columns must have no client path
  begin
    update profiles set role = 'YONETICI' where id = u_muhasebe;
    raise exception 'FAIL: muhasebe could UPDATE profiles.role';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: permission denied (column grant)
  end;
  raise notice 'PASS 06: profiles.role has no client write path';

  -- ═══ 5) Onay gate: no client path to ONAYLANDI ═══

  begin
    insert into islemler (business_id, tur, tutar, baslik, kaynak, durum, created_by)
    values (v_servis, 'GELIR', 9999.00, 'Hack gelir', 'MANUEL', 'ONAYLANDI', u_muhasebe);
    raise exception 'FAIL: client could INSERT a born-ONAYLANDI işlem';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: RLS with check
  end;

  update islemler set durum = 'ONAYLANDI' where business_id = v_servis;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: client UPDATE flipped % işlem(ler) to ONAYLANDI', n; end if;
  raise notice 'PASS 07: no client insert/update path writes ONAYLANDI';

  -- ═══ 6) Kayıt gelir: yöntem gate, reject, re-queue (008) ═══

  perform pg_temp.logout();
  update kayitlar set durum = 'TAMAMLANDI' where id = v_kayit;
  select id into v_gelir1 from islemler
  where kayit_id = v_kayit and durum = 'BEKLIYOR' and kaynak = 'KAYIT';
  if v_gelir1 is null then raise exception 'FAIL: TAMAMLANDI did not queue a pending KAYIT geliri'; end if;

  -- 044: onay/red yalnızca Yönetici. Bu blok yöntem kuralını sınar, yetkiyi
  -- değil — Muhasebe ile çalıştırılırsa yanlış sebepten patlar ve test sahte
  -- geçer, o yüzden Yönetici olarak koşar. Yetki reddi PASS 27'de.
  perform pg_temp.login(u_yonetici);
  begin
    perform approve_islem(v_gelir1, null);
    raise exception 'FAIL: KAYIT işlemi approved WITHOUT ödeme yöntemi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yöntem seçilmelidir
  end;
  raise notice 'PASS 08: KAYIT işlemi cannot be approved without ödeme yöntemi';

  perform reject_islem(v_gelir1);

  -- revert + re-complete: a REDDEDILDI gelir must not block re-queueing
  perform pg_temp.logout();
  update kayitlar set durum = 'AKTIF' where id = v_kayit;
  update kayitlar set durum = 'TAMAMLANDI' where id = v_kayit;
  select id into v_gelir2 from islemler
  where kayit_id = v_kayit and durum = 'BEKLIYOR' and kaynak = 'KAYIT';
  if v_gelir2 is null then
    raise exception 'FAIL: rejected kayıt geliri blocked re-queue (008 regression)';
  end if;
  raise notice 'PASS 09: rejected kayıt geliri re-queues on re-complete (008)';

  perform pg_temp.login(u_yonetici); -- 044: onay yalnızca Yönetici
  perform approve_islem(v_gelir2, 'NAKIT');
  perform pg_temp.login(u_muhasebe); -- geri kalan finans işleri Muhasebe ile
  select odeme_yontemi::text into v_durum from islemler where id = v_gelir2;
  if v_durum <> 'NAKIT' then raise exception 'FAIL: approved yöntem not stored (%)', v_durum; end if;
  raise notice 'PASS 10: KAYIT geliri approved with yöntem -> ONAYLANDI (+1500.00)';

  -- ═══ 7) Cari: yansıt -> reject -> re-yansıt -> approve (008) ═══

  select yansit_cari_hareket(v_hareket) into v_islem_c1;
  select kasa_durumu::text into v_durum from cari_hareketler where id = v_hareket;
  if v_durum <> 'BEKLIYOR' then raise exception 'FAIL: yansıt should set hareket BEKLIYOR, got %', v_durum; end if;

  perform pg_temp.login(u_yonetici); -- 044
  perform reject_islem(v_islem_c1);
  perform pg_temp.login(u_muhasebe);
  select kasa_durumu::text into v_durum from cari_hareketler where id = v_hareket;
  if v_durum <> 'YOK' then raise exception 'FAIL: reject should reset hareket to YOK, got %', v_durum; end if;

  begin
    select yansit_cari_hareket(v_hareket) into v_islem_c2;
  exception when unique_violation then
    raise exception 'FAIL: re-yansıt after reject hit unique violation (008 regression)';
  end;

  perform pg_temp.login(u_yonetici); -- 044
  perform approve_islem(v_islem_c2, null); -- CARI_HESAP needs no yöntem
  perform pg_temp.login(u_muhasebe);
  select kasa_durumu::text into v_durum from cari_hareketler where id = v_hareket;
  if v_durum <> 'YANSIDI' then raise exception 'FAIL: approve should set hareket YANSIDI, got %', v_durum; end if;
  raise notice 'PASS 11: cari yansıt -> reject -> re-yansıt -> approve round trip (+250.50)';

  -- 012: only YOK hareketler are deletable
  delete from cari_hareketler where id = v_hareket; -- YANSIDI -> policy filters it out
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: a YANSIDI hareket was deleted'; end if;
  insert into cari_hareketler (cari_isletme_id, tur, tutar, note, created_by)
  values (v_cari, 'GIDER', 10.00, 'Silinecek test hareket', u_muhasebe)
  returning id into v_hareket2;
  delete from cari_hareketler where id = v_hareket2;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: a YOK hareket could not be deleted'; end if;
  raise notice 'PASS 11b: hareket silme — YOK deletable, YANSIDI immutable (012)';

  -- ═══ 8) Decided rows are immutable ═══
  -- As table owner: RLS is bypassed, so what refuses the write here is
  -- the immutability trigger itself — the deepest layer of the invariant.
  -- (The client-side path is already covered by PASS 07.)

  perform pg_temp.logout();
  begin
    update islemler set tutar = 1.00 where id = v_gelir2;
    raise exception 'FAIL: approved işlem tutarı was updated';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: trigger raise
  end;
  begin
    delete from islemler where id = v_gelir1; -- the rejected one
    raise exception 'FAIL: rejected işlem was deleted';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  raise notice 'PASS 12: decided işlemler immutable even for the table owner';
  perform pg_temp.login(u_muhasebe);

  -- ═══ 9) v_kasa_ozet delta check ═══
  -- Deltas so far for SERVIS: +1500.00 gelir (kayıt) +250.50 gelir (cari).
  -- Now add a manual gider through the normal client path and approve it.

  select toplam_gelir, toplam_gider into gelir_before, gider_before
  from v_kasa_ozet where business_id = v_servis;

  insert into islemler (business_id, tur, tutar, baslik, kaynak, durum, created_by, odeme_yontemi)
  values (v_servis, 'GIDER', 100.00, 'RLS test gider', 'MANUEL', 'BEKLIYOR', u_muhasebe, 'NAKIT')
  returning id into v_gider;
  perform pg_temp.login(u_yonetici); -- 044
  perform approve_islem(v_gider, null);
  perform pg_temp.login(u_muhasebe);

  select toplam_gelir, toplam_gider into gelir_after, gider_after
  from v_kasa_ozet where business_id = v_servis;

  if gider_after - gider_before <> 100.00 then
    raise exception 'FAIL: v_kasa_ozet gider delta expected 100.00, got %', gider_after - gider_before;
  end if;

  perform pg_temp.logout();
  select toplam_gelir - toplam_gider into gelir_before from (
    select coalesce(sum(tutar) filter (where tur = 'GELIR'), 0) as toplam_gelir,
           coalesce(sum(tutar) filter (where tur = 'GIDER'), 0) as toplam_gider
    from islemler where business_id = v_servis and durum = 'ONAYLANDI'
  ) hand;
  select bakiye into gelir_after from v_kasa_ozet where business_id = v_servis;
  if gelir_before <> gelir_after then
    raise exception 'FAIL: v_kasa_ozet bakiye % != hand-computed %', gelir_after, gelir_before;
  end if;
  raise notice 'PASS 13: v_kasa_ozet equals hand-computed totals (bakiye %)', gelir_after;

  -- ═══ 10) Kayıt silme Onay üzerinden (013) ═══

  perform pg_temp.login(u_personel);
  perform request_kayit_silme(v_kayit);
  begin
    perform approve_kayit_silme(v_kayit);
    raise exception 'FAIL: personel could approve kayıt silme';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yetkiniz yok
  end;
  begin
    update kayitlar set silme_talebi_at = null, silme_talebi_by = null
    where id = v_kayit;
    raise exception 'FAIL: silme flag columns writable from client';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: column grant refuses
  end;
  perform pg_temp.logout();
  select count(*) into n from kayitlar where id = v_kayit and silme_talebi_at is not null;
  if n <> 1 then raise exception 'FAIL: request_kayit_silme did not flag the kayıt'; end if;
  raise notice 'PASS 14: silme isteği — personel requests, cannot approve; flags RPC-only (013)';

  perform pg_temp.login(u_yonetici); -- 044: silme kararı da yalnızca Yönetici
  perform reject_kayit_silme(v_kayit);
  perform pg_temp.logout();
  select count(*) into n from kayitlar where id = v_kayit and silme_talebi_at is null;
  if n <> 1 then raise exception 'FAIL: reject_kayit_silme did not clear the flag'; end if;

  -- second kayıt born TAMAMLANDI: trigger queues a pending gelir that must
  -- die together with the kayıt on approved deletion
  insert into kayitlar (business_id, plaka, musteri_adi, paket_id, durum)
  values (v_servis, '34 RLS 003', 'Silinecek Müşteri', v_paket, 'TAMAMLANDI')
  returning id into v_kayit2;
  select count(*) into n from islemler where kayit_id = v_kayit2 and durum = 'BEKLIYOR';
  if n <> 1 then raise exception 'FAIL: fixture kayıt did not queue a pending gelir'; end if;

  perform pg_temp.login(u_muhasebe);
  perform request_kayit_silme(v_kayit2); -- istek her personelde (Muhasebe dâhil)
  perform request_kayit_silme(v_kayit); -- has ONAYLANDI + REDDEDILDI gelir
  perform pg_temp.login(u_yonetici); -- 044: kararı Yönetici verir
  perform approve_kayit_silme(v_kayit2);
  perform approve_kayit_silme(v_kayit); -- FK detach must pass the guard fix
  perform pg_temp.logout();

  select count(*) into n from kayitlar where id in (v_kayit, v_kayit2);
  if n <> 0 then raise exception 'FAIL: approved silme left kayıt rows (%)', n; end if;
  select count(*) into n from islemler where kayit_id = v_kayit2;
  if n <> 0 then raise exception 'FAIL: pending gelir survived kayıt deletion'; end if;
  select count(*) into n from islemler where id in (v_gelir1, v_gelir2) and kayit_id is null;
  if n <> 2 then
    raise exception 'FAIL: decided gelirler should survive detached, got %', n;
  end if;
  raise notice 'PASS 15: kayıt silme — kayıt + pending gelir deleted, decided gelirler stay as kasa history (013)';

  -- ═══ 11) Bildirim görünürlüğü güncel rolü izler (031) ═══
  -- Rows are targeted at creation, but visibility must re-check the CURRENT
  -- role: a demoted account must not keep seeing finance/Yönetici bildirimler.

  insert into notifications (profile_id, business_id, type, baslik)
  values
    (u_personel, null,     'UYELIK',      'RLS16'), -- Yönetici-only
    (u_personel, v_servis, 'ONAY',        'RLS16'), -- Yönetici-only (044)
    (u_personel, v_servis, 'KAYIT_SILME', 'RLS16'), -- Yönetici-only (044)
    (u_personel, v_servis, 'KAYIT',       'RLS16'), -- own business -> visible
    (u_personel, v_galeri, 'KAYIT',       'RLS16'), -- no membership -> hidden
    (u_muhasebe, v_servis, 'ONAY',        'RLS16'), -- 044: artık Yönetici-only -> Muhasebe'ye gizli
    (u_muhasebe, v_servis, 'KAYIT',       'RLS16'), -- kendi işletmesi -> görünür
    (u_muhasebe, null,     'UYELIK',      'RLS16'); -- not Yönetici -> hidden

  perform pg_temp.login(u_personel);
  select count(*) into n from notifications where baslik = 'RLS16';
  if n <> 1 then
    raise exception 'FAIL: personel should see only the own-business KAYIT bildirim, got %', n;
  end if;
  perform pg_temp.logout();

  perform pg_temp.login(u_muhasebe);
  -- 044: ONAY artık Yönetici-only — Muhasebe yalnızca kendi işletmesinin KAYIT
  -- bildirimini görür (ONAY ve UYELIK gizli).
  select count(*) into n from notifications where baslik = 'RLS16';
  if n <> 1 then
    raise exception 'FAIL: muhasebe should see only the KAYIT bildirim (ONAY now Yönetici-only, 044), got %', n;
  end if;
  select type::text into v_durum from notifications where baslik = 'RLS16';
  if v_durum <> 'KAYIT' then
    raise exception 'FAIL: muhasebe should NOT see the ONAY bildirim after 044, got %', v_durum;
  end if;
  perform pg_temp.logout();
  -- fixture temizliği (owner olarak, RLS bypass): bu manuel bildirimler sonraki
  -- sayımlara sızmamalı — özellikle PASS 27 u_muhasebe'ye ONAY üretilmediğini
  -- baslik'ten bağımsız sayar, buradaki RLS16 ONAY satırı orada 1 gösterirdi.
  delete from notifications where baslik = 'RLS16';
  raise notice 'PASS 16: bildirim görünürlüğü — ONAY/KAYIT_SILME Yönetici-only (044), tip başına güncel rol (031)';

  -- ═══ 12) Cari borç/ödeme modeli (032) ═══
  -- Genel "Ödeme Topla": ödeme hareketi (GIDER, born BEKLIYOR) + pending
  -- kasa GELİR'i atomik; reject YOK'a döndürür; yeniden toplama (yansıt)
  -- her zaman kasa GELİR'i üretir.

  perform pg_temp.login(u_muhasebe);
  select topla_cari_odeme(v_cari, 99.50, 'Test ödeme') into v_islem_c1;
  select tur::text || '/' || durum::text into v_durum from islemler where id = v_islem_c1;
  if v_durum <> 'GELIR/BEKLIYOR' then
    raise exception 'FAIL: topla_cari_odeme işlemi GELIR/BEKLIYOR olmalı, got %', v_durum;
  end if;
  select cari_hareket_id into v_hareket2 from islemler where id = v_islem_c1;
  select tur::text || '/' || kasa_durumu::text into v_durum
  from cari_hareketler where id = v_hareket2;
  if v_durum <> 'GIDER/BEKLIYOR' then
    raise exception 'FAIL: ödeme hareketi GIDER/BEKLIYOR olmalı, got %', v_durum;
  end if;

  perform pg_temp.login(u_yonetici); -- 044
  perform reject_islem(v_islem_c1);
  perform pg_temp.login(u_muhasebe);
  select kasa_durumu::text into v_durum from cari_hareketler where id = v_hareket2;
  if v_durum <> 'YOK' then
    raise exception 'FAIL: reddedilen ödeme YOK''a dönmeli, got %', v_durum;
  end if;

  -- yeniden topla: tahsilat her zaman kasa GELİR'idir (hareket tur'u ne olursa)
  select yansit_cari_hareket(v_hareket2) into v_islem_c2;
  select tur::text into v_durum from islemler where id = v_islem_c2;
  if v_durum <> 'GELIR' then
    raise exception 'FAIL: tahsilat işlemi GELIR olmalı, got %', v_durum;
  end if;
  perform pg_temp.login(u_yonetici); -- 044
  perform approve_islem(v_islem_c2, null);
  select kasa_durumu::text into v_durum from cari_hareketler where id = v_hareket2;
  if v_durum <> 'YANSIDI' then
    raise exception 'FAIL: onaylanan ödeme YANSIDI olmalı, got %', v_durum;
  end if;
  perform pg_temp.logout();
  raise notice 'PASS 17: cari borç/ödeme — topla_cari_odeme + tahsilat her zaman GELİR (032)';

  -- ═══ 13) Kredi kartı komisyonu (033) ═══
  -- KK işlemin saklı komisyonu onayda ayrı bir born-ONAYLANDI gider üretir;
  -- p_komisyon = 0 saklı komisyonu iptal eder.

  perform pg_temp.login(u_muhasebe);
  insert into islemler
    (business_id, tur, tutar, baslik, kaynak, durum, created_by, odeme_yontemi, komisyon)
  values
    (v_servis, 'GELIR', 100.00, 'Komisyon testi', 'MANUEL', 'BEKLIYOR',
     u_muhasebe, 'KREDI_KARTI', 5.00)
  returning id into v_islem_c1;
  perform pg_temp.login(u_yonetici); -- 044
  perform approve_islem(v_islem_c1);
  perform pg_temp.login(u_muhasebe);
  select count(*) into n from islemler
  where business_id = v_servis and tur = 'GIDER' and durum = 'ONAYLANDI'
    and tutar = 5.00 and baslik = 'Komisyon testi — bu işlemin komisyonu'
    and odeme_yontemi = 'KREDI_KARTI';
  if n <> 1 then raise exception 'FAIL: komisyon gideri oluşmadı (%)', n; end if;

  insert into islemler
    (business_id, tur, tutar, baslik, kaynak, durum, created_by, odeme_yontemi, komisyon)
  values
    (v_servis, 'GELIR', 50.00, 'Komisyon iptal testi', 'MANUEL', 'BEKLIYOR',
     u_muhasebe, 'KREDI_KARTI', 2.00)
  returning id into v_islem_c2;
  perform pg_temp.login(u_yonetici); -- 044
  perform approve_islem(v_islem_c2, null, 0);
  select count(*) into n from islemler where baslik like 'Komisyon iptal testi — bu%';
  if n <> 0 then raise exception 'FAIL: p_komisyon = 0 saklı komisyonu iptal etmedi'; end if;
  perform pg_temp.logout();
  raise notice 'PASS 18: KK komisyonu — onayda ayrı gider, 0 ile iptal (033)';

  -- ═══ 14) Kayıt finans alanları yalnızca finans (034) ═══
  -- Strip trigger: personelin INSERT'inde tutar/yöntem/komisyon sıfırlanır;
  -- UPDATE'te eski (finans) değerlere sabitlenir. Gelir override değerlerle doğar.

  perform pg_temp.login(u_personel);
  insert into kayitlar
    (business_id, plaka, musteri_adi, paket_id, durum, created_by, tutar, odeme_yontemi, komisyon)
  values
    (v_servis, '34 RLS 034', 'Strip Testi', v_paket, 'AKTIF', u_personel, 999.99, 'KREDI_KARTI', 10.00)
  returning id into v_kayit;
  perform pg_temp.logout();
  select count(*) into n from kayitlar
  where id = v_kayit and tutar is null and odeme_yontemi is null and komisyon is null;
  if n <> 1 then
    raise exception 'FAIL: personel kaydında finans alanları sıfırlanmadı (034)';
  end if;

  perform pg_temp.login(u_muhasebe);
  update kayitlar
  set tutar = 750.00, odeme_yontemi = 'KREDI_KARTI', komisyon = 15.00
  where id = v_kayit;
  perform pg_temp.logout();

  perform pg_temp.login(u_personel);
  update kayitlar
  set tutar = null, odeme_yontemi = null, komisyon = null, musteri_adi = 'Değişti'
  where id = v_kayit;
  perform pg_temp.logout();
  select count(*) into n from kayitlar
  where id = v_kayit and tutar = 750.00 and odeme_yontemi = 'KREDI_KARTI'
    and komisyon = 15.00 and musteri_adi = 'Değişti';
  if n <> 1 then
    raise exception 'FAIL: personel finans alanlarını değiştirebildi (034)';
  end if;

  perform pg_temp.login(u_muhasebe);
  update kayitlar set durum = 'TAMAMLANDI' where id = v_kayit;
  select count(*) into n from islemler
  where kayit_id = v_kayit and durum = 'BEKLIYOR' and tutar = 750.00
    and odeme_yontemi = 'KREDI_KARTI' and komisyon = 15.00;
  if n <> 1 then
    raise exception 'FAIL: gelir override tutar/yöntem/komisyonla doğmadı (034)';
  end if;
  perform pg_temp.logout();
  raise notice 'PASS 19: kayıt finans alanları — strip trigger + override gelir (034)';

  -- ═══ 15) İstekler (037) ═══
  -- Personel kendi isteğini oluşturur; karar yalnızca finans RPC'leriyle —
  -- client UPDATE yolu yok; onaylanan avans, Avans Ver ile birebir aynı doğar.

  perform pg_temp.login(u_personel);
  insert into istekler (business_id, profile_id, tur, tutar, metin)
  values (v_servis, u_personel, 'AVANS', 500.00, 'Acil ihtiyaç')
  returning id into v_kayit;
  insert into istekler (business_id, profile_id, tur, metin)
  values (v_servis, u_personel, 'SIKAYET', 'Test şikayet')
  returning id into v_kayit2;

  begin
    update istekler set durum = 'ONAYLANDI' where id = v_kayit;
    raise exception 'FAIL: istek durumu client''tan değiştirilebildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: update revoked
  end;
  begin
    perform approve_avans_istek(v_kayit, 'NAKIT');
    raise exception 'FAIL: personel kendi avans isteğini onaylayabildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yetkiniz yok
  end;
  perform pg_temp.logout();

  -- 046: istekler yalnızca Yönetici'nin — Muhasebe ne görebilir ne karar verir
  perform pg_temp.login(u_muhasebe);
  select count(*) into n from istekler where business_id = v_servis;
  if n <> 0 then
    raise exception 'FAIL: Muhasebe istekleri görebiliyor (046: yalnızca Yönetici), % satır', n;
  end if;
  begin
    perform approve_avans_istek(v_kayit, 'NAKIT');
    raise exception 'FAIL: Muhasebe avans isteğini onaylayabildi (046)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yalnızca Yöneticiye aittir
  end;
  begin
    perform alindi_istek(v_kayit2);
    raise exception 'FAIL: Muhasebe şikayeti alındı işaretleyebildi (046)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.logout();

  perform pg_temp.login(u_yonetici);
  select approve_avans_istek(v_kayit, 'NAKIT') into v_islem_c1;
  select durum::text into v_durum from istekler where id = v_kayit;
  if v_durum <> 'ONAYLANDI' then
    raise exception 'FAIL: avans isteği ONAYLANDI olmadı (%)', v_durum;
  end if;
  select tur::text || '/' || durum::text || '/' || kaynak::text into v_durum
  from islemler where id = v_islem_c1;
  -- 045: avans artık Onay'dan geçer — Avans Ver ile aynı şekilde BEKLIYOR doğar
  if v_durum <> 'GIDER/BEKLIYOR/PERSONEL' then
    raise exception 'FAIL: avans gideri Avans Ver ile aynı doğmadı (%)', v_durum;
  end if;
  select count(*) into n from personel_odemeler
  where islem_id = v_islem_c1 and tur = 'AVANS' and profile_id = u_personel;
  if n <> 1 then raise exception 'FAIL: personel_odemeler AVANS satırı yok'; end if;

  begin
    perform alindi_istek(v_kayit); -- avans "alındı" ile kapatılamaz
    raise exception 'FAIL: avans isteği alindi_istek ile kapatıldı';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform alindi_istek(v_kayit2);
  select durum::text into v_durum from istekler where id = v_kayit2;
  if v_durum <> 'ALINDI' then
    raise exception 'FAIL: şikayet ALINDI olmadı (%)', v_durum;
  end if;
  perform pg_temp.logout();
  raise notice 'PASS 20: istekler — personel oluşturur, karar yalnızca Yönetici RPC''leriyle (037/046)';

  -- ═══ 16) Avans isteği maaş sınırı (038) ═══
  -- (PASS 20'deki 500'lük istek maaş 0 iken kabul edildi = sınırsız hal.)

  update business_members set maas = 300.00
  where profile_id = u_personel and business_id = v_servis;

  perform pg_temp.login(u_personel);
  begin
    insert into istekler (business_id, profile_id, tur, tutar)
    values (v_servis, u_personel, 'AVANS', 500.00);
    raise exception 'FAIL: maaştan büyük avans isteği kabul edildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: maaş sınırı
  end;
  insert into istekler (business_id, profile_id, tur, tutar)
  values (v_servis, u_personel, 'AVANS', 200.00);
  perform pg_temp.logout();
  raise notice 'PASS 21: avans isteği maaş sınırı — maaş doluyken tavan, boşken sınırsız (038)';

  -- ═══ 17) Komisyon ana işleme bağlı, birlikte silinir (039) ═══
  -- KK komisyonlu işlem onaylanınca komisyon gideri komisyon_of ile bağlanır;
  -- ana işlem delete_islem ile silinince komisyon da gider (öksüz kalmaz).

  perform pg_temp.login(u_muhasebe);
  insert into islemler
    (business_id, tur, tutar, baslik, kaynak, durum, created_by, odeme_yontemi, komisyon)
  values
    (v_servis, 'GELIR', 400.00, 'Komisyon bağ testi', 'MANUEL', 'BEKLIYOR',
     u_muhasebe, 'KREDI_KARTI', 20.00)
  returning id into v_islem_c1;
  perform pg_temp.login(u_yonetici); -- 044
  perform approve_islem(v_islem_c1);
  perform pg_temp.login(u_muhasebe); -- silme hâlâ Muhasebe'de

  select id into v_islem_c2 from islemler
  where komisyon_of = v_islem_c1 and tur = 'GIDER' and tutar = 20.00;
  if v_islem_c2 is null then
    raise exception 'FAIL: komisyon komisyon_of ile bağlanmadı (039)';
  end if;

  perform delete_islem(v_islem_c1);
  select count(*) into n from islemler where id in (v_islem_c1, v_islem_c2);
  if n <> 0 then
    raise exception 'FAIL: ana işlem silinince komisyon öksüz kaldı (%)', n;
  end if;
  perform pg_temp.logout();
  raise notice 'PASS 22: komisyon ana işleme bağlı, birlikte silinir (039)';

  -- ═══ 18) Onaya Geri Gönder (040) ═══
  -- Yalnızca Yönetici geri gönderebilir; komisyon çocuğu çöpe düşmeden
  -- silinir ve yeniden onayda tekrar doğar; cari hareket YANSIDI →
  -- BEKLIYOR'a döner; komisyon çocuğu ve PERSONEL işlemi geri gönderilemez.

  perform pg_temp.login(u_muhasebe);
  insert into islemler
    (business_id, tur, tutar, baslik, kaynak, durum, created_by, odeme_yontemi, komisyon)
  values
    (v_servis, 'GELIR', 300.00, 'Geri gönder testi', 'MANUEL', 'BEKLIYOR',
     u_muhasebe, 'KREDI_KARTI', 12.00)
  returning id into v_islem_c1;
  perform pg_temp.login(u_yonetici); -- 044
  perform approve_islem(v_islem_c1);
  perform pg_temp.login(u_muhasebe); -- geri-gönder reddi Muhasebe ile sınanır
  begin
    perform islem_onaya_geri_gonder(v_islem_c1);
    raise exception 'FAIL: Muhasebe onaya geri gönderebildi (Yönetici-only olmalı)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yetki yalnızca Yöneticide
  end;
  perform pg_temp.logout();

  perform pg_temp.login(u_yonetici);
  select id into v_islem_c2 from islemler where komisyon_of = v_islem_c1;
  if v_islem_c2 is null then
    raise exception 'FAIL: fixture komisyon çocuğu doğmadı (040 testi kurulamadı)';
  end if;
  begin
    perform islem_onaya_geri_gonder(v_islem_c2);
    raise exception 'FAIL: komisyon çocuğu tek başına geri gönderilebildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: ana işlemi gönderin
  end;

  perform islem_onaya_geri_gonder(v_islem_c1);
  select durum::text into v_durum from islemler where id = v_islem_c1;
  if v_durum <> 'BEKLIYOR' then
    raise exception 'FAIL: geri gönderilen işlem BEKLIYOR olmadı (%)', v_durum;
  end if;
  select count(*) into n from islemler where id = v_islem_c2;
  if n <> 0 then raise exception 'FAIL: komisyon çocuğu ana işlemle geri çekilmedi'; end if;
  select count(*) into n from trash where payload->>'id' = v_islem_c2::text;
  if n <> 0 then
    raise exception 'FAIL: komisyon çocuğu çöpe düştü (geri alınırsa çift komisyon)';
  end if;

  perform approve_islem(v_islem_c1);
  select count(*) into n from islemler
  where komisyon_of = v_islem_c1 and tur = 'GIDER' and tutar = 12.00 and durum = 'ONAYLANDI';
  if n <> 1 then raise exception 'FAIL: yeniden onayda komisyon tekrar doğmadı (%)', n; end if;

  -- cari işlem geri gönderilince hareket YANSIDI → BEKLIYOR (bakiye korunur)
  select id into v_islem_c2 from islemler
  where cari_hareket_id = v_hareket2 and durum = 'ONAYLANDI';
  perform islem_onaya_geri_gonder(v_islem_c2);
  select kasa_durumu::text into v_durum from cari_hareketler where id = v_hareket2;
  if v_durum <> 'BEKLIYOR' then
    raise exception 'FAIL: cari hareket BEKLIYOR''a dönmedi (%)', v_durum;
  end if;
  perform approve_islem(v_islem_c2, null);
  select kasa_durumu::text into v_durum from cari_hareketler where id = v_hareket2;
  if v_durum <> 'YANSIDI' then
    raise exception 'FAIL: yeniden onaylanan cari işlem hareketi YANSIDI yapmadı (%)', v_durum;
  end if;

  -- personel ödemesi (maaş/avans/prim) geri gönderilemez.
  -- 045 sonrası avans/prim BEKLIYOR doğuyor, o yüzden fixture'ı önce onayla
  -- (zaten Yönetici oturumundayız).
  select id into v_islem_c2 from islemler
  where business_id = v_servis and kaynak = 'PERSONEL' and durum = 'BEKLIYOR'
  limit 1;
  if v_islem_c2 is null then
    raise exception 'FAIL: bekleyen PERSONEL işlemi bulunamadı (040 testi kurulamadı)';
  end if;
  perform approve_islem(v_islem_c2, 'NAKIT');
  begin
    perform islem_onaya_geri_gonder(v_islem_c2);
    raise exception 'FAIL: PERSONEL işlemi onaya geri gönderilebildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: personel ödemesi korumalı
  end;
  perform pg_temp.logout();
  raise notice 'PASS 23: onaya geri gönder — Yönetici-only, komisyon çöpsüz yeniden doğar, cari BEKLIYOR''a döner (040)';

  -- ═══ 19) Hesaba Para Aktarımı (041) ═══
  -- İki bacak (nakit gideri + KK geliri) birlikte doğar; kasa bakiyesi ve
  -- ciro/gider toplamları DEĞİŞMEZ (iç aktarım); iki bacak ayrılmaz: hangisi
  -- silinirse ikisi birden gider ve çöpe düşmezler.

  perform pg_temp.login(u_personel);
  begin
    perform para_transferi(v_servis, 100.00);
    raise exception 'FAIL: personel para transferi yapabildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yetkiniz yok
  end;
  perform pg_temp.logout();

  -- 043: transfer artık nakit bakiyesiyle sınırlı. Buradaki (250) ve 25'teki
  -- (400) tutarlar fixture'ın nakit kovasına dayanır: +1500 kayıt geliri
  -- (PASS 10) − 100 manuel gider = 1400. Fixture değişirse testin kafa
  -- karıştırıcı "yeterli bakiye yok" hatasıyla değil, burada patlaması gerekir.
  select coalesce(sum(tutar) filter (where tur = 'GELIR'), 0)
       - coalesce(sum(tutar) filter (where tur = 'GIDER'), 0)
  into nakit_before
  from islemler
  where business_id = v_servis and durum = 'ONAYLANDI' and odeme_yontemi = 'NAKIT';
  if nakit_before < 400.00 then
    raise exception 'FAIL: 24/25 en az 400 nakit bakiyesi bekliyor, got % (fixture değişmiş)',
      nakit_before;
  end if;

  select toplam_gelir, toplam_gider into gelir_before, gider_before
  from v_kasa_ozet where business_id = v_servis;

  perform pg_temp.login(u_muhasebe);
  select para_transferi(v_servis, 250.00) into v_islem_c1;
  perform pg_temp.logout();

  select tur::text || '/' || durum::text || '/' || odeme_yontemi::text into v_durum
  from islemler where id = v_islem_c1;
  if v_durum <> 'GIDER/ONAYLANDI/NAKIT' then
    raise exception 'FAIL: transfer ana bacağı GIDER/ONAYLANDI/NAKIT olmalı, got %', v_durum;
  end if;

  select id into v_islem_c2 from islemler where transfer_of = v_islem_c1;
  if v_islem_c2 is null then
    raise exception 'FAIL: transfer eş bacağı doğmadı';
  end if;
  select tur::text || '/' || durum::text || '/' || odeme_yontemi::text into v_durum
  from islemler where id = v_islem_c2;
  if v_durum <> 'GELIR/ONAYLANDI/KREDI_KARTI' then
    raise exception 'FAIL: transfer eş bacağı GELIR/ONAYLANDI/KREDI_KARTI olmalı, got %', v_durum;
  end if;

  -- EN KRİTİK: iç aktarım ciroyu/gideri şişirmemeli, bakiye sabit kalmalı
  select toplam_gelir, toplam_gider into gelir_after, gider_after
  from v_kasa_ozet where business_id = v_servis;
  if gelir_after <> gelir_before or gider_after <> gider_before then
    raise exception 'FAIL: transfer ciro/gideri değiştirdi (gelir % -> %, gider % -> %)',
      gelir_before, gelir_after, gider_before, gider_after;
  end if;

  perform pg_temp.login(u_yonetici);
  begin
    perform islem_onaya_geri_gonder(v_islem_c1);
    raise exception 'FAIL: transfer onaya geri gönderilebildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: silip yeniden yapın
  end;
  perform pg_temp.logout();

  -- EŞ bacaktan silmek de iki bacağı birden götürmeli (tek bacak kalırsa kasa bozulur)
  perform pg_temp.login(u_muhasebe);
  perform delete_islem(v_islem_c2);
  perform pg_temp.logout();

  select count(*) into n from islemler where id in (v_islem_c1, v_islem_c2);
  if n <> 0 then
    raise exception 'FAIL: transfer bacakları birlikte silinmedi (kalan %)', n;
  end if;
  select count(*) into n from trash
  where payload->>'id' in (v_islem_c1::text, v_islem_c2::text);
  if n <> 0 then
    raise exception 'FAIL: transfer bacağı çöpe düştü — tek bacak geri alınırsa kasa şişer';
  end if;
  raise notice 'PASS 24: para transferi — kovalar kayar, ciro/bakiye sabit, iki bacak ayrılmaz (041)';

  -- ═══ 20) Transferi Geri Al (042) ═══
  -- Geri alma SİLME değil, ters yönde ikinci bir aktarımdır: kovalar eski
  -- hâline döner, ciro/bakiye yine değişmez, iki kez geri alınamaz ve geri
  -- alınmış bir aktarım silinemez.

  select coalesce(sum(tutar) filter (where tur = 'GELIR'), 0)
       - coalesce(sum(tutar) filter (where tur = 'GIDER'), 0)
  into nakit_before
  from islemler
  where business_id = v_servis and durum = 'ONAYLANDI' and odeme_yontemi = 'NAKIT';

  select toplam_gelir, toplam_gider into gelir_before, gider_before
  from v_kasa_ozet where business_id = v_servis;

  perform pg_temp.login(u_muhasebe);
  select para_transferi(v_servis, 400.00) into v_islem_c1;
  begin
    perform transfer_geri_al(v_islem_c1); -- Muhasebe değil, Yönetici işi
    raise exception 'FAIL: Muhasebe transferi geri alabildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yalnızca Yönetici
  end;
  perform pg_temp.logout();

  perform pg_temp.login(u_yonetici);
  select transfer_geri_al(v_islem_c1) into v_islem_c2;

  -- ters ana bacak: KK'dan çıkış, "Transfer Geri Alma"
  select tur::text || '/' || durum::text || '/' || odeme_yontemi::text || '/' || baslik
  into v_durum from islemler where id = v_islem_c2;
  if v_durum <> 'GIDER/ONAYLANDI/KREDI_KARTI/Transfer Geri Alma' then
    raise exception 'FAIL: geri alma ana bacağı beklenen şekilde doğmadı: %', v_durum;
  end if;
  -- ters eş bacak: nakde geri dönüş
  select tur::text || '/' || odeme_yontemi::text into v_durum
  from islemler where transfer_of = v_islem_c2;
  if v_durum <> 'GELIR/NAKIT' then
    raise exception 'FAIL: geri alma eş bacağı GELIR/NAKIT olmalı, got %', v_durum;
  end if;

  -- EN KRİTİK: nakit kovası ve ciro/bakiye transfer öncesi hâline dönmeli
  select coalesce(sum(tutar) filter (where tur = 'GELIR'), 0)
       - coalesce(sum(tutar) filter (where tur = 'GIDER'), 0)
  into nakit_after
  from islemler
  where business_id = v_servis and durum = 'ONAYLANDI' and odeme_yontemi = 'NAKIT';
  if nakit_after <> nakit_before then
    raise exception 'FAIL: geri almadan sonra nakit kovası dönmedi (% -> %)',
      nakit_before, nakit_after;
  end if;
  select toplam_gelir, toplam_gider into gelir_after, gider_after
  from v_kasa_ozet where business_id = v_servis;
  if gelir_after <> gelir_before or gider_after <> gider_before then
    raise exception 'FAIL: transfer + geri alma ciroyu değiştirdi';
  end if;

  -- ikinci kez geri alınamaz; geri alma da geri alınamaz
  begin
    perform transfer_geri_al(v_islem_c1);
    raise exception 'FAIL: aktarım iki kez geri alınabildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: zaten geri alınmış
  end;
  begin
    perform transfer_geri_al(v_islem_c2);
    raise exception 'FAIL: geri alma işlemi tekrar geri alınabildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.logout();

  -- geri alınmış aktarım silinemez (orijinal gidip iade kalsaydı kova ters kayardı)
  perform pg_temp.login(u_muhasebe);
  begin
    perform delete_islem(v_islem_c1);
    raise exception 'FAIL: geri alınmış aktarım silinebildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: önce geri almayı silin
  end;
  -- geri almayı silmek serbest: aktarım yeniden geri alınabilir hâle gelir
  perform delete_islem(v_islem_c2);
  perform pg_temp.logout();
  select count(*) into n from islemler where iade_of = v_islem_c1;
  if n <> 0 then raise exception 'FAIL: geri alma silinmedi'; end if;
  perform pg_temp.login(u_yonetici);
  perform transfer_geri_al(v_islem_c1); -- artık tekrar mümkün
  perform pg_temp.logout();
  raise notice 'PASS 25: transferi geri al — ters aktarım, kova geri döner, çift geri alma engelli (042)';

  -- ═══ 26) 043: transfer nakit bakiyesini aşamaz ═══
  -- İstemci tuş vuruşunu engelliyor; gerçek sınır burada — RPC doğrudan
  -- çağrılsa da geçmemeli. Nakit kovası TRANSFER bacakları DÂHİL hesaplanır,
  -- yoksa arka arkaya iki transfer aynı parayı iki kez harcayabilirdi.

  perform pg_temp.login(u_muhasebe);

  -- test bakiyeyi sıfırlayacağı için önce bilinen bir nakit girişi ekle
  insert into islemler (business_id, tur, tutar, baslik, kaynak, durum, created_by, odeme_yontemi)
  values (v_servis, 'GELIR', 750.00, 'Bakiye sınırı testi', 'MANUEL', 'BEKLIYOR', u_muhasebe, 'NAKIT')
  returning id into v_gelir2;
  perform pg_temp.login(u_yonetici); -- 044
  perform approve_islem(v_gelir2, 'NAKIT');
  perform pg_temp.login(u_muhasebe); -- transfer hâlâ finansın (Muhasebe dâhil)

  select coalesce(sum(tutar) filter (where tur = 'GELIR'), 0)
       - coalesce(sum(tutar) filter (where tur = 'GIDER'), 0)
  into nakit_before
  from islemler
  where business_id = v_servis and durum = 'ONAYLANDI' and odeme_yontemi = 'NAKIT';
  if nakit_before <= 0 then
    raise exception 'FAIL: 26 için pozitif nakit bakiyesi bekleniyordu, got %', nakit_before;
  end if;

  -- bakiyeden 1 kuruş fazlası reddedilir
  begin
    perform para_transferi(v_servis, nakit_before + 0.01);
    raise exception 'FAIL: nakit bakiyesini aşan transfer yapılabildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yeterli bakiye yok
  end;

  -- tam bakiye kadarı serbest — kova tam sıfırlanır
  select para_transferi(v_servis, nakit_before) into v_islem_c1;
  select coalesce(sum(tutar) filter (where tur = 'GELIR'), 0)
       - coalesce(sum(tutar) filter (where tur = 'GIDER'), 0)
  into nakit_after
  from islemler
  where business_id = v_servis and durum = 'ONAYLANDI' and odeme_yontemi = 'NAKIT';
  if nakit_after <> 0 then
    raise exception 'FAIL: tam bakiye transferinden sonra nakit kovası 0 olmalı, got %', nakit_after;
  end if;

  -- kova boşaldı: en küçük transfer bile reddedilir (transfer bacağı sayılmasaydı geçerdi)
  begin
    perform para_transferi(v_servis, 0.01);
    raise exception 'FAIL: boş nakit kovasından transfer yapılabildi';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yeterli bakiye yok
  end;

  perform pg_temp.logout();
  raise notice 'PASS 26: para transferi nakit bakiyesini aşamaz (043)';

  -- ═══ 27) 044: Onay yalnızca Yönetici ═══
  -- Ekranı gizlemek yetmez — Muhasebe RPC'yi doğrudan çağırırsa da geçmemeli.
  -- Muhasebe'nin diğer finans yetkileri (işlem ekleme/silme) DURUYOR.

  perform pg_temp.login(u_muhasebe);
  insert into islemler (business_id, tur, tutar, baslik, kaynak, durum, created_by, odeme_yontemi)
  values (v_servis, 'GELIR', 60.00, 'Onay yetki testi', 'MANUEL', 'BEKLIYOR', u_muhasebe, 'NAKIT')
  returning id into v_islem_c1;

  begin
    perform approve_islem(v_islem_c1, 'NAKIT');
    raise exception 'FAIL: Muhasebe işlem onaylayabildi (044: yalnızca Yönetici)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yalnızca Yöneticidedir
  end;
  begin
    perform reject_islem(v_islem_c1);
    raise exception 'FAIL: Muhasebe işlem reddedebildi (044: yalnızca Yönetici)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  -- kayıt silme kararı da Yöneticinin
  insert into kayitlar (business_id, plaka, musteri_adi, durum, created_by)
  values (v_servis, '34 RLS 044', 'Onay Yetki', 'AKTIF', u_muhasebe)
  returning id into v_kayit;
  perform request_kayit_silme(v_kayit); -- istek Muhasebe'de serbest
  begin
    perform approve_kayit_silme(v_kayit);
    raise exception 'FAIL: Muhasebe kayıt silmeyi onaylayabildi (044)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  begin
    perform reject_kayit_silme(v_kayit);
    raise exception 'FAIL: Muhasebe kayıt silmeyi reddedebildi (044)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  -- işlem hâlâ BEKLIYOR: hiçbir reddedilen çağrı kasayı kıpırdatmamış olmalı
  select durum::text into v_durum from islemler where id = v_islem_c1;
  if v_durum <> 'BEKLIYOR' then
    raise exception 'FAIL: reddedilen onay çağrısı işlemin durumunu değiştirdi (%)', v_durum;
  end if;

  perform pg_temp.logout();

  -- ONAY bildirimi Muhasebe'ye HİÇ ÜRETİLMEMELİ (açamayacağı ekran için).
  -- Tablo sahibi olarak sorgulanır: oturum içinde sorsaydık politika zaten
  -- gizlerdi ve üretimi değil görünürlüğü test etmiş olurduk.
  select count(*) into n from notifications
  where profile_id = u_muhasebe and type = 'ONAY' and business_id = v_servis;
  if n <> 0 then
    raise exception 'FAIL: Muhasebe''ye ONAY bildirimi üretildi (%)', n;
  end if;

  -- Yönetici aynı işlemi sorunsuz sonuçlandırır + bildirimini görür
  perform pg_temp.login(u_yonetici);
  perform approve_islem(v_islem_c1, 'NAKIT');
  select durum::text into v_durum from islemler where id = v_islem_c1;
  if v_durum <> 'ONAYLANDI' then
    raise exception 'FAIL: Yönetici onaylayamadı (%)', v_durum;
  end if;
  perform approve_kayit_silme(v_kayit);
  perform pg_temp.logout();
  raise notice 'PASS 27: onay/red + kayıt silme kararı yalnızca Yönetici (044)';

  -- ═══ 28) 045: avans/prim Onay'dan geçer, maaş geçmez ═══
  -- EN KRİTİK: BEKLIYOR bir avans kasaya HİÇ dokunmamalı; reddedilince
  -- personel defterinden de silinmeli; maaş ise eskisi gibi anında işlemeli.

  select bakiye into gelir_before from v_kasa_ozet where business_id = v_servis;

  perform pg_temp.login(u_muhasebe); -- avans/prim vermek hâlâ finansın
  select give_avans(u_personel, v_servis, 120.00, 'Onay testi avans', 'NAKIT') into v_islem_c1;
  select tur::text || '/' || durum::text || '/' || kaynak::text into v_durum
  from islemler where id = v_islem_c1;
  if v_durum <> 'GIDER/BEKLIYOR/PERSONEL' then
    raise exception 'FAIL: avans BEKLIYOR doğmadı (%)', v_durum;
  end if;
  select give_prim(u_personel, v_servis, 80.00, 'Onay testi prim', 'NAKIT') into v_islem_c2;
  select durum::text into v_durum from islemler where id = v_islem_c2;
  if v_durum <> 'BEKLIYOR' then
    raise exception 'FAIL: prim BEKLIYOR doğmadı (%)', v_durum;
  end if;

  -- bekleyen avans/prim kasayı kıpırdatmamalı
  select bakiye into gelir_after from v_kasa_ozet where business_id = v_servis;
  if gelir_after <> gelir_before then
    raise exception 'FAIL: bekleyen avans/prim kasayı değiştirdi (% -> %)',
      gelir_before, gelir_after;
  end if;
  -- ama personel defterine yazılmış olmalı (rozetle gösterilecek)
  select count(*) into n from personel_odemeler
  where islem_id in (v_islem_c1, v_islem_c2);
  if n <> 2 then raise exception 'FAIL: avans/prim personel_odemeler satırı yok (%)', n; end if;
  perform pg_temp.logout();

  perform pg_temp.login(u_yonetici);
  -- red: personel defterinden de silinir (verilmemiş avans orada durmamalı)
  perform reject_islem(v_islem_c2);
  select count(*) into n from personel_odemeler where islem_id = v_islem_c2;
  if n <> 0 then raise exception 'FAIL: reddedilen prim personel defterinde kaldı'; end if;

  -- onay: kasaya tam olarak avans tutarı kadar gider işler
  perform approve_islem(v_islem_c1, 'NAKIT');
  select bakiye into gelir_after from v_kasa_ozet where business_id = v_servis;
  if gelir_after <> gelir_before - 120.00 then
    raise exception 'FAIL: onaylanan avans kasaya 120.00 gider olarak işlemedi (% -> %)',
      gelir_before, gelir_after;
  end if;
  perform pg_temp.logout();

  -- maaş DEĞİŞMEDİ: born-ONAYLANDI, Onay'a hiç düşmez
  update business_members set maas = 500.00
  where profile_id = u_personel and business_id = v_servis;
  perform pg_temp.login(u_yonetici); -- 063: maaş yalnızca Yönetici
  select pay_maas(u_personel, v_servis) into v_islem_c2; -- maaşı üyelikten okur
  perform pg_temp.logout();
  select durum::text into v_durum from islemler where id = v_islem_c2;
  if v_durum <> 'ONAYLANDI' then
    raise exception 'FAIL: maaş born-ONAYLANDI olmalı (045 maaşı değiştirmemeli), got %', v_durum;
  end if;

  -- silme: bağlı personel_odemeler satırı öksüz kalmamalı (045 düzeltmesi)
  perform pg_temp.login(u_muhasebe);
  perform delete_islem(v_islem_c1);
  perform pg_temp.logout();
  select count(*) into n from personel_odemeler where islem_id = v_islem_c1;
  if n <> 0 then
    raise exception 'FAIL: silinen avansın personel_odemeler satırı öksüz kaldı';
  end if;
  raise notice 'PASS 28: avans/prim Onay''dan geçer, maaş anında işler (045)';

  -- ═══ 29) 047: İşletme Ayarları yazmaları yalnızca Yönetici ═══
  -- Muhasebe businesses'ı güncelleyemez (UPDATE 0 satır etkiler — using
  -- filtresi sessizce süzer) ve kategori ekleyemez/pasifleştiremez.
  -- Okumalar durur: kategori seçici Muhasebe'de çalışmaya devam etmeli.

  perform pg_temp.login(u_muhasebe);

  update businesses set name = 'RLS 047 Gasp' where id = v_servis;
  select count(*) into n from businesses where id = v_servis and name = 'RLS 047 Gasp';
  if n <> 0 then
    raise exception 'FAIL: Muhasebe işletme adını değiştirebildi (047)';
  end if;

  update businesses set konum_yaricap_m = 99999 where id = v_servis;
  select count(*) into n from businesses where id = v_servis and konum_yaricap_m = 99999;
  if n <> 0 then
    raise exception 'FAIL: Muhasebe mesai konumunu değiştirebildi (047)';
  end if;

  begin
    insert into kategoriler (business_id, tur, label)
    values (v_servis, 'GIDER', 'RLS 047 Kategori');
    raise exception 'FAIL: Muhasebe kategori ekleyebildi (047)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: RLS with check
  end;

  -- pasifleştirme (soft delete) de UPDATE'tir: 0 satır etkilemeli
  update kategoriler set is_active = false
  where business_id = v_servis and label = 'Servis Ücreti';
  select count(*) into n from kategoriler
  where business_id = v_servis and label = 'Servis Ücreti' and not is_active;
  if n <> 0 then
    raise exception 'FAIL: Muhasebe kategori pasifleştirebildi (047)';
  end if;

  -- okuma durur: Muhasebe kategori seçicisi boş kalmamalı
  select count(*) into n from kategoriler where business_id = v_servis and is_active;
  if n = 0 then
    raise exception 'FAIL: Muhasebe kategorileri okuyamıyor (047 select''e dokunmamalıydı)';
  end if;

  perform pg_temp.logout();

  -- Yönetici aynı yazmaları sorunsuz yapar (ve geri alır)
  perform pg_temp.login(u_yonetici);
  update businesses set name = 'RLS 047 Yönetici' where id = v_servis;
  select count(*) into n from businesses where id = v_servis and name = 'RLS 047 Yönetici';
  if n <> 1 then
    raise exception 'FAIL: Yönetici işletme adını değiştiremedi (047)';
  end if;
  insert into kategoriler (business_id, tur, label)
  values (v_servis, 'GIDER', 'RLS 047 Yönetici Kategori');
  perform pg_temp.logout();
  raise notice 'PASS 29: İşletme Ayarları yazmaları yalnızca Yönetici (047)';

  -- ═══ 30) 048: İzinler — kademeli yetki + çakışma ═══
  -- Muhasebe yalnızca PERSONEL hedefin iznini yönetir; Yönetici herkesinkini.
  -- Personel izinleri hiç okuyamaz/yazamaz; çakışan aralık reddedilir.

  perform pg_temp.login(u_muhasebe);

  -- Muhasebe → Personel: serbest
  insert into izinler (business_id, profile_id, baslangic, bitis)
  values (v_servis, u_personel, istanbul_today(), istanbul_today() + 2)
  returning id into v_izin;

  -- Muhasebe → Muhasebe hedef (kendisi; üyelik var, rol katmanı reddetmeli)
  begin
    insert into izinler (business_id, profile_id, baslangic, bitis)
    values (v_servis, u_muhasebe, istanbul_today(), istanbul_today() + 1);
    raise exception 'FAIL: Muhasebe kendi rolündeki hedefe izin ekleyebildi (048)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: RLS with check
  end;

  -- çakışan aralık (uçlar dâhil) trigger'dan döner
  begin
    insert into izinler (business_id, profile_id, baslangic, bitis)
    values (v_servis, u_personel, istanbul_today() + 1, istanbul_today() + 5);
    raise exception 'FAIL: çakışan izin eklendi (048)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: çakışıyor
  end;

  perform pg_temp.logout();

  -- Personel: izinleri hiç görmez, kendine de ekleyemez
  perform pg_temp.login(u_personel);
  select count(*) into n from izinler;
  if n <> 0 then
    raise exception 'FAIL: Personel izin satırı görüyor (%) (048)', n;
  end if;
  begin
    insert into izinler (business_id, profile_id, baslangic, bitis)
    values (v_servis, u_personel, istanbul_today() + 10, istanbul_today() + 12);
    raise exception 'FAIL: Personel kendine izin ekleyebildi (048)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.logout();

  -- Yönetici → Muhasebe hedef: serbest
  perform pg_temp.login(u_yonetici);
  insert into izinler (business_id, profile_id, baslangic, bitis)
  values (v_servis, u_muhasebe, istanbul_today(), istanbul_today() + 1)
  returning id into v_izin2;
  perform pg_temp.logout();

  -- Muhasebe, Muhasebe-hedefli izni SİLEMEZ (using süzer, 0 satır)…
  perform pg_temp.login(u_muhasebe);
  delete from izinler where id = v_izin2;
  select count(*) into n from izinler where id = v_izin2;
  if n <> 1 then
    raise exception 'FAIL: Muhasebe kendi rolündeki hedefin iznini silebildi (048)';
  end if;
  -- …Personel-hedefli izni silebilir
  delete from izinler where id = v_izin;
  select count(*) into n from izinler where id = v_izin;
  if n <> 0 then
    raise exception 'FAIL: Muhasebe personel iznini silemedi (048)';
  end if;
  perform pg_temp.logout();
  raise notice 'PASS 30: İzinler kademeli yetki + çakışma koruması (048)';

  -- ═══ 31) 049: onaya geri gönder yalnızca Onay'dan geçmiş işlemlere ═══
  -- Cron'un born-ONAYLANDI ürettiği sabit gider (SABIT_GIDER) ve tekrar
  -- (MANUEL + tekrar_kural_id) satırları Onay'a HİÇ düşmez → geri gönderilemez.
  -- Normal onaylanmış MANUEL ise geri gönderilebilir. Born-ONAYLANDI satırları
  -- owner olarak yazıyoruz (RLS WITH CHECK client'a yalnızca BEKLIYOR verir).

  perform pg_temp.logout();
  insert into sabit_giderler (business_id, name, tutar, odeme_gunu)
  values (v_servis, 'Onaya-geri sabit test', 900.00, 15) returning id into v_kayit;
  insert into islemler
    (business_id, tur, tutar, baslik, kaynak, durum, islem_tarihi, onaylanma_tarihi, sabit_gider_id)
  values
    (v_servis, 'GIDER', 900.00, 'Sabit gider onaya-geri', 'SABIT_GIDER', 'ONAYLANDI',
     istanbul_today(), now(), v_kayit)
  returning id into v_islem_c1;

  insert into tekrar_kurallari (business_id, tur, tutar, baslik, siklik, next_run)
  values (v_servis, 'GIDER', 90.00, 'Onaya-geri tekrar test', 'AYLIK', istanbul_today())
  returning id into v_kayit2;
  insert into islemler
    (business_id, tur, tutar, baslik, kaynak, durum, islem_tarihi, onaylanma_tarihi, tekrar_kural_id)
  values
    (v_servis, 'GIDER', 90.00, 'Tekrar onaya-geri', 'MANUEL', 'ONAYLANDI',
     istanbul_today(), now(), v_kayit2)
  returning id into v_islem_c2;

  perform pg_temp.login(u_yonetici);
  begin
    perform islem_onaya_geri_gonder(v_islem_c1);
    raise exception 'FAIL: sabit gider işlemi onaya geri gönderilebildi (049)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: Onay'dan geçmezler
  end;
  begin
    perform islem_onaya_geri_gonder(v_islem_c2);
    raise exception 'FAIL: tekrar işlemi onaya geri gönderilebildi (049)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: Onay'dan geçmezler
  end;

  -- kontrol: normal onaylanmış MANUEL hâlâ geri gönderilebilir (gerileme kontrolü)
  perform pg_temp.logout();
  insert into islemler (business_id, tur, tutar, baslik, kaynak, durum, created_by, odeme_yontemi)
  values (v_servis, 'GIDER', 30.00, 'Normal onaya-geri', 'MANUEL', 'BEKLIYOR', u_muhasebe, 'NAKIT')
  returning id into v_islem_c1;
  perform pg_temp.login(u_yonetici);
  perform approve_islem(v_islem_c1, 'NAKIT');
  perform islem_onaya_geri_gonder(v_islem_c1);
  select durum::text into v_durum from islemler where id = v_islem_c1;
  if v_durum <> 'BEKLIYOR' then
    raise exception 'FAIL: normal onaylanmış MANUEL onaya geri gönderilemedi (%)', v_durum;
  end if;
  perform pg_temp.logout();
  raise notice 'PASS 31: onaya geri gönder — sabit gider/tekrar reddedilir, normal MANUEL geçer (049)';

  -- ═══ 32) 050: prim paketleri — yazma Yönetici, okuma finans; give_prim baslik ═══
  -- Yönetici ekler/günceller/siler; Muhasebe okur ama yazamaz (insert RAISE,
  -- update/delete sessizce 0 satır); Personel hiç göremez. give_prim baslik'i
  -- p_note'tan türetir (paket adları veya açıklama; boşsa "Prim").

  perform pg_temp.login(u_yonetici);
  insert into prim_paketleri (business_id, name, tutar)
  values (v_servis, 'Bayram Primi', 500.00) returning id into v_kayit;
  perform pg_temp.logout();

  perform pg_temp.login(u_muhasebe);
  select count(*) into n from prim_paketleri where id = v_kayit;
  if n <> 1 then raise exception 'FAIL: Muhasebe prim paketini okuyamadı (050)'; end if;
  begin
    insert into prim_paketleri (business_id, name, tutar) values (v_servis, 'Yetkisiz', 1.00);
    raise exception 'FAIL: Muhasebe prim paketi ekleyebildi (050)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: WITH CHECK reddi
  end;
  -- update/delete RLS'te USING false → sessizce 0 satır (hata atmaz)
  update prim_paketleri set tutar = 999.00 where id = v_kayit;
  delete from prim_paketleri where id = v_kayit;
  perform pg_temp.logout();
  select count(*) into n from prim_paketleri where id = v_kayit and tutar = 500.00;
  if n <> 1 then
    raise exception 'FAIL: Muhasebe prim paketini değiştirebildi/silebildi (050)';
  end if;

  perform pg_temp.login(u_personel);
  select count(*) into n from prim_paketleri where business_id = v_servis;
  if n <> 0 then raise exception 'FAIL: Personel prim paketlerini görebiliyor (050)'; end if;
  perform pg_temp.logout();

  perform pg_temp.login(u_yonetici);
  update prim_paketleri set name = 'Bayram Primi 2', tutar = 600.00 where id = v_kayit;
  select count(*) into n from prim_paketleri
  where id = v_kayit and tutar = 600.00 and name = 'Bayram Primi 2';
  if n <> 1 then raise exception 'FAIL: Yönetici prim paketini güncelleyemedi (050)'; end if;

  -- give_prim baslik: açıklamadan türer, boşsa "Prim"e düşer
  select give_prim(u_personel, v_servis, 600.00, 'Bayram Primi 2', 'NAKIT') into v_islem_c1;
  select baslik into v_durum from islemler where id = v_islem_c1;
  if v_durum not like '%Bayram Primi 2' then
    raise exception 'FAIL: give_prim baslik açıklamadan türemedi (050): %', v_durum;
  end if;
  select give_prim(u_personel, v_servis, 100.00, '', 'NAKIT') into v_islem_c2;
  select baslik into v_durum from islemler where id = v_islem_c2;
  if v_durum not like '%Prim' then
    raise exception 'FAIL: give_prim boş notta "Prim"e düşmedi (050): %', v_durum;
  end if;

  delete from prim_paketleri where id = v_kayit;
  select count(*) into n from prim_paketleri where id = v_kayit;
  if n <> 0 then raise exception 'FAIL: Yönetici prim paketini silemedi (050)'; end if;
  perform pg_temp.logout();
  raise notice 'PASS 32: prim paketleri — yazma Yönetici / okuma finans / Personel görmez; give_prim baslik (050)';

  -- ═══ 33) 051: Kaydı elle tekrar Onay'a gönder — çift gelir YASAK ═══
  -- Yönetici-only; BEKLIYOR gelir varken NO-OP (yeni satır açılmaz); reddedilen
  -- gelir sonrası yeni BEKLIYOR açılır; onaylanmış gelir varken RED. Doğan gelir
  -- otomatik yolla (034) birebir aynı.

  perform pg_temp.login(u_muhasebe); -- kayıt oluşturmak finansın; tutar finansta korunur
  insert into kayitlar (business_id, plaka, musteri_adi, durum, tutar, created_by)
  values (v_servis, '34 TEKRAR', 'Tekrar Onay', 'TAMAMLANDI', 300.00, u_muhasebe)
  returning id into v_kayit;
  perform pg_temp.logout();

  -- TAMAMLANDI insert otomatik BEKLIYOR gelir doğurur (034 trigger)
  select count(*) into n from islemler where kayit_id = v_kayit;
  if n <> 1 then raise exception 'FAIL: TAMAMLANDI kayıt otomatik 1 gelir doğurmalı, got %', n; end if;
  select id into v_islem_c1 from islemler where kayit_id = v_kayit;
  select durum::text into v_durum from islemler where id = v_islem_c1;
  if v_durum <> 'BEKLIYOR' then raise exception 'FAIL: otomatik gelir BEKLIYOR olmalı, got %', v_durum; end if;

  -- yetki: Muhasebe çağıramaz (Onay Yönetici-only, 044/051)
  perform pg_temp.login(u_muhasebe);
  begin
    perform kayit_tekrar_onaya_gonder(v_kayit);
    raise exception 'FAIL: Muhasebe kaydı tekrar onaya gönderebildi (051)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yalnızca Yönetici
  end;
  perform pg_temp.logout();

  perform pg_temp.login(u_yonetici);
  -- BEKLIYOR gelir varken NO-OP: yeni satır AÇILMAZ (çift gelir yok)
  perform kayit_tekrar_onaya_gonder(v_kayit);
  select count(*) into n from islemler where kayit_id = v_kayit;
  if n <> 1 then
    raise exception 'FAIL: BEKLIYOR gelir varken tekrar gönderme çift satır açtı, got %', n;
  end if;

  -- reddet → aktif gelir kalmaz → tekrar gönderme yeni BEKLIYOR açar
  perform reject_islem(v_islem_c1);
  perform kayit_tekrar_onaya_gonder(v_kayit);
  select count(*) into n from islemler where kayit_id = v_kayit and durum = 'BEKLIYOR';
  if n <> 1 then
    raise exception 'FAIL: reddedilen gelir sonrası tam 1 BEKLIYOR olmalı, got %', n;
  end if;
  select count(*) into n from islemler where kayit_id = v_kayit; -- 1 REDDEDILDI + 1 yeni
  if n <> 2 then
    raise exception 'FAIL: kayıt gelir geçmişi 2 satır olmalı (1 red + 1 yeni), got %', n;
  end if;
  select id into v_islem_c2 from islemler where kayit_id = v_kayit and durum = 'BEKLIYOR';
  select tutar::text into v_durum from islemler where id = v_islem_c2;
  if v_durum <> '300.00' then
    raise exception 'FAIL: yeni gelir tutarı 300.00 olmalı (034 ile aynı), got %', v_durum;
  end if;

  -- onayla → onaylanmış gelir varken tekrar gönderme REDDEDİLİR (çift sayım yok)
  perform approve_islem(v_islem_c2, 'NAKIT');
  begin
    perform kayit_tekrar_onaya_gonder(v_kayit);
    raise exception 'FAIL: onaylanmış gelir varken tekrar onaya gönderilebildi (051)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: Onaya Geri Gönder kullanılmalı
  end;
  select count(*) into n from islemler where kayit_id = v_kayit and durum = 'BEKLIYOR';
  if n <> 0 then
    raise exception 'FAIL: onaylanmış gelir varken yeni BEKLIYOR açıldı, got %', n;
  end if;
  perform pg_temp.logout();
  raise notice 'PASS 33: kaydı tekrar onaya gönder — Yönetici-only, BEKLIYOR NO-OP, red→yeni, onaylı→red (051)';

  -- ═══ 34) 052: Cepten Ödeme — Yönetici-only, nakit GELİR, borç izlenir ═══
  -- Yöneticinin cebinden ödediği gider telafi edilir: born-ONAYLANDI NAKİT
  -- GELİR (kasa bakiyesi + nakit kovası yükselir), hedef mutlaka Yönetici,
  -- Muhasebe çağıramaz, Onay'a düşmez ve onaya geri gönderilemez.
  --
  -- Fixture notu: bu dosyada u_yonetici'ye bilerek business_members satırı
  -- verilmemişti (erişim is_yonetici()'den geliyor). ÜRETİMDE 010 Yöneticiye
  -- her iki işletmede üyelik satırı açar ve cepten_odeme (give_avans/give_prim
  -- ile aynı desen) üyelik arar — "Verilecek" zaten Personel Detay'da görünür,
  -- o ekran da üyelik satırına dayanır. Satırı BURADA açıyoruz: PASS 34 en son
  -- test olduğu için önceki hiçbir sayımı etkilemez.
  insert into business_members (profile_id, business_id)
  values (u_yonetici, v_servis)
  on conflict do nothing;

  select bakiye into gelir_before from v_kasa_ozet where business_id = v_servis;

  -- Muhasebe çağıramaz (Onay gate'i Muhasebe için delinmesin)
  perform pg_temp.login(u_muhasebe);
  begin
    perform cepten_odeme(v_servis, u_yonetici, 100.00, 'Yetkisiz');
    raise exception 'FAIL: Muhasebe cepten ödeme yapabildi (052)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yalnızca Yönetici
  end;
  perform pg_temp.logout();

  perform pg_temp.login(u_yonetici);
  -- hedef Yönetici olmalı: personel hedefe yazılamaz
  begin
    perform cepten_odeme(v_servis, u_personel, 100.00, 'Personel hedef');
    raise exception 'FAIL: cepten ödeme personel adına kaydedilebildi (052)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yalnızca yönetici adına
  end;

  select cepten_odeme(v_servis, u_yonetici, 1150.00, 'Yedek parça') into v_islem_c1;
  select tur::text || '/' || durum::text || '/' || kaynak::text || '/' || odeme_yontemi::text
    into v_durum from islemler where id = v_islem_c1;
  if v_durum <> 'GELIR/ONAYLANDI/CEPTEN/NAKIT' then
    raise exception 'FAIL: cepten ödeme GELIR/ONAYLANDI/CEPTEN/NAKIT olmalı, got %', v_durum;
  end if;
  -- açıklama işleme yazılır (baslik'ten türer)
  select baslik into v_durum from islemler where id = v_islem_c1;
  if v_durum not like '%Yedek parça' then
    raise exception 'FAIL: cepten ödeme açıklaması başlıkta yok (052): %', v_durum;
  end if;
  -- borç doğru yöneticiye bağlanır ("Verilecek" bundan türer)
  select count(*) into n from islemler
  where id = v_islem_c1 and cepten_yonetici_id = u_yonetici;
  if n <> 1 then raise exception 'FAIL: cepten ödeme yöneticiye bağlanmadı (052)'; end if;

  -- kasa: TRANSFER gibi DIŞLANMAZ — bakiye tam tutar kadar yükselmeli
  select bakiye into gelir_after from v_kasa_ozet where business_id = v_servis;
  if gelir_after <> gelir_before + 1150.00 then
    raise exception 'FAIL: cepten ödeme kasayı 1150.00 yükseltmeliydi (% -> %)',
      gelir_before, gelir_after;
  end if;

  -- Onay kuyruğuna düşmez
  select count(*) into n from islemler
  where id = v_islem_c1 and durum = 'BEKLIYOR';
  if n <> 0 then raise exception 'FAIL: cepten ödeme Onay kuyruğuna düştü (052)'; end if;

  -- onaya geri gönderilemez (Onay'dan hiç geçmedi — 049/052)
  begin
    perform islem_onaya_geri_gonder(v_islem_c1);
    raise exception 'FAIL: cepten ödeme onaya geri gönderilebildi (052)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: Onay'dan geçmez
  end;
  perform pg_temp.logout();
  raise notice 'PASS 34: cepten ödeme — Yönetici-only, nakit GELİR, kasaya işler, onaya geri gönderilemez (052)';

  -- ═══ 35) 053: Cepten borcunu geri öde — borçtan fazlası ödenemez ═══
  -- Geri ödeme kasadan seçilen yöntemle GİDER çıkarır ve borcu azaltır:
  --   borç = Σ(CEPTEN GELİR) − Σ(CEPTEN GİDER)
  -- PASS 34'ten devir: u_yonetici'ye 1150.00 borç, kasa = gelir_before + 1150.

  perform pg_temp.login(u_muhasebe);
  begin
    perform cepten_geri_ode(v_servis, u_yonetici, 100.00, 'NAKIT', 'Yetkisiz');
    raise exception 'FAIL: Muhasebe cepten borcunu geri ödeyebildi (053)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yalnızca Yönetici
  end;
  perform pg_temp.logout();

  perform pg_temp.login(u_yonetici);
  -- borçtan fazlası reddedilir (borç 1150)
  begin
    perform cepten_geri_ode(v_servis, u_yonetici, 2000.00, 'NAKIT', 'Fazla');
    raise exception 'FAIL: borçtan fazlası ödenebildi (053)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: borç aşılamaz
  end;

  -- kısmi geri ödeme 400 → GİDER; kasa düşer, borç 750'ye iner
  select cepten_geri_ode(v_servis, u_yonetici, 400.00, 'NAKIT', 'Kısmi iade')
    into v_islem_c2;
  select tur::text || '/' || durum::text || '/' || kaynak::text || '/' || odeme_yontemi::text
    into v_durum from islemler where id = v_islem_c2;
  if v_durum <> 'GIDER/ONAYLANDI/CEPTEN/NAKIT' then
    raise exception 'FAIL: geri ödeme GIDER/ONAYLANDI/CEPTEN/NAKIT olmalı, got %', v_durum;
  end if;
  select bakiye into gelir_after from v_kasa_ozet where business_id = v_servis;
  if gelir_after <> gelir_before + 750.00 then
    raise exception 'FAIL: geri ödeme sonrası kasa gelir_before+750 olmalı (% -> %)',
      gelir_before, gelir_after;
  end if;

  select coalesce(sum(case when tur = 'GELIR' then tutar else -tutar end), 0)
    into gider_before
  from islemler
  where business_id = v_servis and cepten_yonetici_id = u_yonetici
    and durum = 'ONAYLANDI' and kaynak::text = 'CEPTEN';
  if gider_before <> 750.00 then
    raise exception 'FAIL: kalan borç 750.00 olmalı, got %', gider_before;
  end if;

  -- kalanı 1 kuruş bile aşan tutar da reddedilir
  begin
    perform cepten_geri_ode(v_servis, u_yonetici, 751.00, 'HAVALE', 'Fazla');
    raise exception 'FAIL: kalan borcu aşan tutar ödenebildi (053)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  -- kalanın tamamı → borç kapanır, kasa başlangıca döner (net = gerçek masraf)
  perform cepten_geri_ode(v_servis, u_yonetici, 750.00, 'HAVALE', 'Kalan iade');
  select coalesce(sum(case when tur = 'GELIR' then tutar else -tutar end), 0)
    into gider_before
  from islemler
  where business_id = v_servis and cepten_yonetici_id = u_yonetici
    and durum = 'ONAYLANDI' and kaynak::text = 'CEPTEN';
  if gider_before <> 0 then
    raise exception 'FAIL: borç kapanmalıydı, kalan %', gider_before;
  end if;
  select bakiye into gelir_after from v_kasa_ozet where business_id = v_servis;
  if gelir_after <> gelir_before then
    raise exception 'FAIL: borç kapanınca kasa başlangıca dönmeliydi (% -> %)',
      gelir_before, gelir_after;
  end if;

  -- borç yokken geri ödeme reddedilir (borç eksiye düşemez)
  begin
    perform cepten_geri_ode(v_servis, u_yonetici, 10.00, 'NAKIT', 'Borç yok');
    raise exception 'FAIL: borç yokken geri ödeme yapılabildi (053)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.logout();
  raise notice 'PASS 35: cepten borcu geri ödeme — GİDER, borçtan fazlası red, borç kapanır (053)';


  -- ═══ 36) 054: ödeme yöntemi her ödeme yolunda ═══
  -- Kural: yöntem TANIMIN üstünde durur (kişi / sabit gider / hareket) ve
  -- oradan işleme kopyalanır. Onaylanmış işlemin yöntemini değiştiren bir
  -- yol YOKTUR — değişmezlik korunur.

  perform pg_temp.login(u_muhasebe);

  -- (a) avans/prim seçilen yöntemle doğar (045: BEKLIYOR)
  select give_avans(u_personel, v_servis, 50.00, 'Yöntemli avans', 'HAVALE')
    into v_islem_c1;
  select durum::text || '/' || coalesce(odeme_yontemi::text, 'NULL')
    into v_durum from islemler where id = v_islem_c1;
  if v_durum <> 'BEKLIYOR/HAVALE' then
    raise exception 'FAIL: avans BEKLIYOR/HAVALE olmalı (054), got %', v_durum;
  end if;

  -- 056: yöntemsiz avans/prim artık REDDEDİLİR (054'te NULL doğardı)
  begin
    perform give_prim(u_personel, v_servis, 25.00, 'Yöntemsiz prim');
    raise exception 'FAIL: yöntemsiz prim oluşturulabildi (056)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: yöntem zorunlu
  end;
  begin
    perform give_avans(u_personel, v_servis, 25.00, 'Yöntemsiz avans');
    raise exception 'FAIL: yöntemsiz avans oluşturulabildi (056)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  -- (b) maaş kovası KİŞİDEN okunur: update_member_pay yazar, pay_maas kopyalar.
  -- odeme_gunu = 0 (elle ödeme) → aşağıdaki materializer bu kişiye maaş açmaz.
  -- 063: maaş tanımı ve ödemesi yalnızca Yönetici — (c) için Muhasebe'ye dönülür.
  perform pg_temp.logout();
  perform pg_temp.login(u_yonetici);
  perform update_member_pay(u_personel, v_servis, 3000.00, 0, 'KREDI_KARTI');
  if (select odeme_yontemi from business_members
      where profile_id = u_personel and business_id = v_servis) <> 'KREDI_KARTI' then
    raise exception 'FAIL: business_members.odeme_yontemi yazılmadı (054)';
  end if;
  select pay_maas(u_personel, v_servis) into v_maas;
  select durum::text || '/' || coalesce(odeme_yontemi::text, 'NULL')
    into v_durum from islemler where id = v_maas;
  if v_durum <> 'ONAYLANDI/KREDI_KARTI' then
    raise exception 'FAIL: maaş üyelikteki kovaya düşmedi (054), got %', v_durum;
  end if;

  -- 064: maaş yöntemi zorunlu — seçimi kaldırmak (NULL) reddedilir, kayıtlı yöntem durur
  begin
    perform update_member_pay(u_personel, v_servis, 3000.00, 0, null);
    raise exception 'FAIL: maaş yöntemi NULL yapılabildi (064)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    if sqlerrm not like '%ödeme yöntemi seçilmeli%' then
      raise exception 'FAIL: update_member_pay yanlış sebeple reddedildi: % (064)', sqlerrm;
    end if;
  end;
  if (select odeme_yontemi from business_members
      where profile_id = u_personel and business_id = v_servis) is distinct from 'KREDI_KARTI' then
    raise exception 'FAIL: reddedilen çağrı maaş yöntemini değiştirdi (064)';
  end if;
  perform pg_temp.logout();
  perform pg_temp.login(u_muhasebe);

  -- (c) cari: yöntem harekette saklanır ve işleme kopyalanır
  select topla_cari_odeme(v_cari, 40.00, 'Yöntemli tahsilat', 'NAKIT') into v_islem_c2;
  if (select odeme_yontemi from islemler where id = v_islem_c2) <> 'NAKIT' then
    raise exception 'FAIL: cari tahsilat işlemi NAKIT olmalı (054)';
  end if;
  if (select odeme_yontemi from cari_hareketler
      where id = (select cari_hareket_id from islemler where id = v_islem_c2)) <> 'NAKIT' then
    raise exception 'FAIL: cari hareket NAKIT saklamalı (054)';
  end if;

  -- yansıtma hareketin KENDİ yöntemini taşır → "Tümünü Topla" kovalara ayrışır
  insert into cari_hareketler
    (cari_isletme_id, tur, tutar, note, kasa_durumu, odeme_yontemi, created_by)
  values (v_cari, 'GELIR', 60.00, 'Ayrışma testi', 'YOK', 'HAVALE', u_muhasebe)
  returning id into v_hareket2;
  select yansit_cari_hareket(v_hareket2) into v_islem_c1;
  if (select odeme_yontemi from islemler where id = v_islem_c1) <> 'HAVALE' then
    raise exception 'FAIL: yansıtma hareketin yöntemini taşımadı (054)';
  end if;
  perform pg_temp.logout();

  -- (d) sabit gider: cron ürettiği işleme kuralın yöntemini kopyalar.
  -- odeme_gunu 1–28 ile SINIRLI (001) ve materializer bugünün gününü eşler —
  -- ayın 29/30/31'inde hiçbir sabit gider zaten tetiklenemez, o günlerde bu
  -- adım atlanır (üretimde de aynı davranış).
  -- NOT: run_daily_materializer canlı veriyi de işler (bugünü gelen maaş/tekrar
  -- satırları); hepsi bu transaction'da kalır ve sonunda geri alınır.
  if extract(day from istanbul_today())::int <= 28 then
    insert into sabit_giderler (business_id, name, tutar, odeme_gunu, odeme_yontemi)
    values (v_servis, 'Yöntem testi gideri', 77.00,
            extract(day from istanbul_today())::int, 'HAVALE')
    returning id into v_sabit;
    perform run_daily_materializer();
    select coalesce(odeme_yontemi::text, 'NULL') || '/' || durum::text into v_durum
    from islemler where sabit_gider_id = v_sabit;
    if v_durum is distinct from 'HAVALE/ONAYLANDI' then
      raise exception 'FAIL: sabit gider işlemi HAVALE/ONAYLANDI olmalı (054), got %',
        coalesce(v_durum, 'işlem üretilmedi');
    end if;
  else
    raise notice '  (36d atlandı: ayın 29+ — sabit gider ödeme günü 1-28 ile sınırlı)';
  end if;

  -- (e) DEĞİŞMEZLİK KORUNDU: onaylanmış işlemin yöntemi (tablo sahibi olarak
  -- bile) değiştirilemez — 054 guard'a HİÇBİR istisna eklemedi. (b)'deki
  -- born-ONAYLANDI maaş satırı üzerinden sınanır, güne bağlı değildir.
  begin
    update islemler set odeme_yontemi = 'NAKIT' where id = v_maas;
    raise exception 'FAIL: onaylanmış işlemin ödeme yöntemi değiştirilebildi (054)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: immutability trigger
  end;

  raise notice 'PASS 36: ödeme yöntemi — avans/prim seçimi, maaş üyelikten, cari ayrışma, sabit gider kopyası, değişmezlik korunur (054)';


  -- ═══ 37) 055: cari tahsilat yöntemi TOPLAMA anında seçilir ═══
  -- "Borç Ekle" yöntemsiz hareket açar (o an nasıl tahsil edileceği bilinmez);
  -- yöntem yansıtırken verilir ve HEM işleme HEM harekete yazılır.

  perform pg_temp.login(u_muhasebe);

  -- (a) yöntemsiz borç + toplama anında seçim → işlem o kovaya düşer
  insert into cari_hareketler
    (cari_isletme_id, tur, tutar, note, kasa_durumu, created_by)
  values (v_cari, 'GELIR', 90.00, '055 borç', 'YOK', u_muhasebe)
  returning id into v_hareket2;
  if (select odeme_yontemi from cari_hareketler where id = v_hareket2) is not null then
    raise exception 'FAIL: borç hareketi yöntemsiz açılmalıydı (055)';
  end if;

  select yansit_cari_hareket(v_hareket2, 'NAKIT') into v_islem_c1;
  if (select odeme_yontemi from islemler where id = v_islem_c1) <> 'NAKIT' then
    raise exception 'FAIL: toplama anındaki yöntem işleme yazılmadı (055)';
  end if;
  -- hareket de "nasıl tahsil edildi"yi taşır
  if (select odeme_yontemi from cari_hareketler where id = v_hareket2) <> 'NAKIT' then
    raise exception 'FAIL: seçilen yöntem harekete yazılmadı (055)';
  end if;

  -- (b) yöntem verilmezse harekette saklı olana düşülür (054 uyumu korunur)
  insert into cari_hareketler
    (cari_isletme_id, tur, tutar, note, kasa_durumu, odeme_yontemi, created_by)
  values (v_cari, 'GELIR', 30.00, '055 saklı yöntem', 'YOK', 'HAVALE', u_muhasebe)
  returning id into v_hareket2;
  select yansit_cari_hareket(v_hareket2) into v_islem_c2;
  if (select odeme_yontemi from islemler where id = v_islem_c2) <> 'HAVALE' then
    raise exception 'FAIL: yöntemsiz çağrı harekette saklı yönteme düşmedi (055)';
  end if;

  -- (c) kasa/Onay davranışı değişmedi: born-BEKLIYOR GELİR + hareket BEKLIYOR
  select durum::text || '/' || tur::text into v_durum from islemler where id = v_islem_c2;
  if v_durum <> 'BEKLIYOR/GELIR' then
    raise exception 'FAIL: yansıtma BEKLIYOR/GELIR üretmeli (055), got %', v_durum;
  end if;
  if (select kasa_durumu from cari_hareketler where id = v_hareket2) <> 'BEKLIYOR' then
    raise exception 'FAIL: hareket BEKLIYOR olmalıydı (055)';
  end if;

  -- (d) iki kez toplanamaz (032 guard'ı korundu)
  begin
    perform yansit_cari_hareket(v_hareket2, 'NAKIT');
    raise exception 'FAIL: aynı hareket iki kez toplanabildi (055)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: kasa_durumu <> YOK
  end;
  perform pg_temp.logout();
  raise notice 'PASS 37: cari tahsilat yöntemi toplama anında seçilir, harekete de yazılır (055)';


  -- ═══ 38) 057: avans borcu — maaştan düşme ve sonraki döneme devir ═══
  -- Hedef u_muhasebe: avans/maaş testlerinin hiçbiri bu kişiye dokunmadı,
  -- dolayısıyla borç deterministik olarak 0'dan başlar (u_personel PASS
  -- 20/23/28/36'dan avans taşıyor, oradan ölçüm yapılamaz).

  perform pg_temp.logout();
  select avans_borcu(u_muhasebe, v_servis) into gider_before;
  if gider_before <> 0 then
    raise exception 'FAIL: fixture borcu 0 olmalıydı, got % (057)', gider_before;
  end if;
  select bakiye into gelir_before from v_kasa_ozet where business_id = v_servis;

  -- (a) helper istemciye kapalı: borç yalnızca sunucu içi hesaplanır
  perform pg_temp.login(u_muhasebe);
  begin
    perform avans_borcu(u_muhasebe, v_servis);
    raise exception 'FAIL: avans_borcu authenticated rolünden çağrılabildi (057)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: permission denied
  end;

  -- (b) maaşın ALTINDA avans → maaş NET öder, borç kapanır
  -- 063: maaş tanımı ve ödemesi yalnızca Yönetici (u_muhasebe yalnızca HEDEF kişi)
  perform pg_temp.logout();
  perform pg_temp.login(u_yonetici);
  perform update_member_pay(u_muhasebe, v_servis, 1000.00, 0, 'NAKIT');
  perform pg_temp.logout();
  perform pg_temp.login(u_muhasebe);
  select give_avans(u_muhasebe, v_servis, 400.00, '057 avans', 'NAKIT') into v_islem_c1;
  perform pg_temp.logout();
  -- Onay bekleyen avans borcu ETKİLEMEZ (kasadan henüz çıkmadı)
  if avans_borcu(u_muhasebe, v_servis) <> 0 then
    raise exception 'FAIL: BEKLIYOR avans borca sayıldı (057)';
  end if;
  perform pg_temp.login(u_yonetici);
  perform approve_islem(v_islem_c1, null);
  perform pg_temp.logout();
  if avans_borcu(u_muhasebe, v_servis) <> 400.00 then
    raise exception 'FAIL: onaylı avans borcu 400 olmalı (057)';
  end if;

  perform pg_temp.login(u_yonetici); -- 063: maaş yalnızca Yönetici
  select pay_maas(u_muhasebe, v_servis) into v_maas;
  perform pg_temp.logout();
  select tutar into gider_after from islemler where id = v_maas;
  if gider_after <> 600.00 then
    raise exception 'FAIL: net maaş 600 olmalı (1000-400), got % (057)', gider_after;
  end if;
  -- defterde TAM maaş durur, ne kadarının borca sayıldığı ayrı kolonda
  select tutar::text || '/' || avans_dusulen::text into v_durum
  from personel_odemeler where islem_id = v_maas;
  if v_durum <> '1000.00/400.00' then
    raise exception 'FAIL: defter 1000.00/400.00 olmalı, got % (057)', v_durum;
  end if;
  if avans_borcu(u_muhasebe, v_servis) <> 0 then
    raise exception 'FAIL: maaş sonrası borç kapanmalıydı (057)';
  end if;

  -- (c) maaşı AŞAN avans → 0 tutarlı kasa işlemi, kalan DEVREDER
  perform pg_temp.login(u_muhasebe);
  select give_avans(u_muhasebe, v_servis, 1500.00, '057 aşan avans', 'NAKIT')
    into v_islem_c2;
  perform pg_temp.logout();
  perform pg_temp.login(u_yonetici);
  perform approve_islem(v_islem_c2, null);
  perform pg_temp.logout();

  perform pg_temp.login(u_yonetici); -- 063: maaş yalnızca Yönetici
  select pay_maas(u_muhasebe, v_servis) into v_maas;
  perform pg_temp.logout();
  select tutar into gider_after from islemler where id = v_maas;
  if gider_after <> 0 then
    raise exception 'FAIL: borç maaşı aşınca işlem 0 tutarlı olmalı, got % (057)', gider_after;
  end if;
  if avans_borcu(u_muhasebe, v_servis) <> 500.00 then
    raise exception 'FAIL: kalan 500 devretmeliydi (1500-1000), got % (057)',
      avans_borcu(u_muhasebe, v_servis);
  end if;

  -- (d) sonraki dönem devreden borcu düşer
  perform pg_temp.login(u_yonetici); -- 063: maaş yalnızca Yönetici
  select pay_maas(u_muhasebe, v_servis) into v_maas;
  perform pg_temp.logout();
  select tutar into gider_after from islemler where id = v_maas;
  if gider_after <> 500.00 then
    raise exception 'FAIL: devreden borç düşmeliydi (1000-500), got % (057)', gider_after;
  end if;
  if avans_borcu(u_muhasebe, v_servis) <> 0 then
    raise exception 'FAIL: devreden borç kapanmalıydı (057)';
  end if;

  -- (e) ÇİFTE ÖDEME YOK: kasadan çıkan = 3 dönem × 1000 tam maaş
  --     (400+600) + (1500+0) + 500 = 3000
  select bakiye into gelir_after from v_kasa_ozet where business_id = v_servis;
  if gelir_after <> gelir_before - 3000.00 then
    raise exception 'FAIL: kasa 3000 düşmeliydi (avans+net maaş = tam maaş), % -> % (057)',
      gelir_before, gelir_after;
  end if;

  -- (f) silinen avans borcu geri düşürür — delete_islem bağlı defter satırını
  -- da siler (045), yani borç kendiliğinden düzelir, ayrı temizlik gerekmez
  perform pg_temp.login(u_muhasebe);
  select give_avans(u_muhasebe, v_servis, 250.00, '057 silinecek avans', 'NAKIT')
    into v_islem_c1;
  perform pg_temp.logout();
  perform pg_temp.login(u_yonetici);
  perform approve_islem(v_islem_c1, null);
  perform pg_temp.logout();
  if avans_borcu(u_muhasebe, v_servis) <> 250.00 then
    raise exception 'FAIL: yeni avans borcu 250 olmalıydı (057)';
  end if;
  perform pg_temp.login(u_muhasebe);
  perform delete_islem(v_islem_c1);
  perform pg_temp.logout();
  if avans_borcu(u_muhasebe, v_servis) <> 0 then
    raise exception 'FAIL: silinen avans borçtan düşmeliydi, kalan % (057)',
      avans_borcu(u_muhasebe, v_servis);
  end if;

  -- (g) 0 tutar izni BİLEREK DAR: yalnızca PERSONEL. Tablo sahibi olarak
  -- denenir → RLS değil, CHECK kısıtı reddetmeli.
  begin
    insert into islemler (business_id, tur, tutar, baslik, kaynak, durum, islem_tarihi)
    values (v_servis, 'GIDER', 0, 'Sıfır manuel', 'MANUEL', 'BEKLIYOR', istanbul_today());
    raise exception 'FAIL: MANUEL işlem 0 tutarla eklenebildi (057 kısıtı dar olmalı)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if; -- expected: islemler_tutar_check
  end;

  raise notice 'PASS 38: avans borcu — net maaş, 0 tutarlı işlem, devir, çifte ödeme yok (057)';

  -- ── PASS 39: maaş borç düşümü kilidi + cron fonksiyonlarının kapalılığı (059) ──
  -- NE SINANIR: 059'un GERÇEKTEN UYGULANDIĞI ve ileride birinin eski 057'yi
  -- tekrar çalıştırıp kilidi sessizce düşürmediği. NE SINANMAZ: eşzamanlılığın
  -- kendisi — gerçek yarış iki ayrı oturum ister, bu dosya ise tek işlem içinde
  -- koşup rollback ediyor. Yani bu, "kilit var mı" kontrolüdür, "kilit işe
  -- yarıyor mu" kontrolü değil; ikincisi ancak elle iki SQL oturumuyla denenir.

  if to_regprocedure('public.pay_maas(uuid,uuid,public.odeme_yontemi)') is null then
    raise exception 'FAIL: pay_maas(uuid,uuid,odeme_yontemi) imzası yok — 054/057 eksik olabilir';
  end if;
  if to_regprocedure('public.run_daily_materializer()') is null then
    raise exception 'FAIL: run_daily_materializer() bulunamadı';
  end if;

  -- (a) her iki maaş yolunda da kilit duruyor mu
  if pg_get_functiondef(to_regprocedure('public.pay_maas(uuid,uuid,public.odeme_yontemi)'))
     not like '%pg_advisory_xact_lock%' then
    raise exception 'FAIL: pay_maas advisory kilidi taşımıyor (059 uygulanmamış ya da ezilmiş)';
  end if;
  if pg_get_functiondef(to_regprocedure('public.run_daily_materializer()'))
     not like '%pg_advisory_xact_lock%' then
    raise exception 'FAIL: run_daily_materializer advisory kilidi taşımıyor (059 uygulanmamış ya da ezilmiş)';
  end if;

  -- (b) İKİSİ AYNI ANAHTARI kullanmalı. Anahtar bir yerde 'maas:' diğerinde
  -- başka bir şey olsaydı kilit hiç çakışmaz, düzeltme sessizce ölürdü —
  -- kaynakta görünmeyen, çalışırken de hata vermeyen bir hata sınıfı.
  if pg_get_functiondef(to_regprocedure('public.pay_maas(uuid,uuid,public.odeme_yontemi)'))
     not like '%hashtext(''maas:''%' then
    raise exception 'FAIL: pay_maas kilit anahtarı ''maas:'' önekini taşımıyor (059)';
  end if;
  if pg_get_functiondef(to_regprocedure('public.run_daily_materializer()'))
     not like '%hashtext(''maas:''%' then
    raise exception 'FAIL: cron maaş kilidi ''maas:'' önekini taşımıyor — elle ödemeyle çakışmaz (059)';
  end if;

  -- (c) cron fonksiyonları istemciye kapalı (058 dersi: `from public` şart).
  -- İkisinde de is_finance guard'ı yok/olamaz, tek koruma grant.
  if has_function_privilege('authenticated', 'public.run_daily_materializer()', 'execute') then
    raise exception 'FAIL: run_daily_materializer authenticated rolünden çağrılabiliyor (059)';
  end if;
  if has_function_privilege('authenticated', 'public.run_saat_transitions()', 'execute') then
    raise exception 'FAIL: run_saat_transitions authenticated rolünden çağrılabiliyor (059)';
  end if;

  raise notice 'PASS 39: maaş borç kilidi yerinde, cron fonksiyonları istemciye kapalı (059)';

  -- ── PASS 40: mesai otomatik kapatma + kapanış hatırlatması (060) ──
  -- NOT: mesai_otomatik_kapat() CANLI veriyi de işler (gerçek personelin açık
  -- oturumları da kapanır) — PASS 36(d)'deki materializer çağrısıyla aynı
  -- durum; hepsi bu transaction'da kalır ve sonunda geri alınır. Test
  -- kullanıcıları bu transaction'da doğduğu için hiç mesai satırları yok,
  -- dolayısıyla tüm sayımlar kişiye dar tutulunca deterministiktir.
  perform pg_temp.logout();

  -- Kapanış 00:30 seçildi: "kapanış + 5 dk geçti" koşulu günün 23,5 saatinde
  -- doğrudur, yani test neredeyse her an koşabilir. Yalnızca gece 00:00–00:40
  -- arasında Kural 1 sınanamaz (aşağıdaki atlama), çünkü henüz kapanış+5
  -- geçmemiştir. (d)'nin emniyet dalı (14 saat) saatten bağımsızdır, her zaman koşar.
  update businesses set mesai_bitis_saati = '00:30' where id = v_servis;
  update businesses set mesai_bitis_saati = null    where id = v_galeri;

  if (now() at time zone 'Europe/Istanbul')::time >= '00:40' then
    v_mesai_giris := ((now() at time zone 'Europe/Istanbul')::date + time '00:10')
                     at time zone 'Europe/Istanbul';
    v_kapanis_ts  := ((now() at time zone 'Europe/Istanbul')::date + time '00:30')
                     at time zone 'Europe/Istanbul';
    insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
    values (u_personel, v_servis, 'GIRIS', 'KONUM', '', v_mesai_giris);

    -- (a) hatırlatma: kapanıştan önce başlamış açık oturum → tek bildirim
    perform mesai_hatirlatma();
    select count(*) into n from notifications
    where profile_id = u_personel and business_id = v_servis and type = 'MESAI';
    if n <> 1 then
      raise exception 'FAIL: kapanış hatırlatması tam 1 olmalıydı, got % (060)', n;
    end if;
    -- aynı gün ikinci kez gönderilmemeli (cron 5 dk'da bir koşuyor)
    perform mesai_hatirlatma();
    select count(*) into n from notifications
    where profile_id = u_personel and business_id = v_servis and type = 'MESAI';
    if n <> 1 then
      raise exception 'FAIL: hatırlatma günde bir kez olmalıydı, got % (060)', n;
    end if;

    -- (b) KURAL 1: çıkış tam olarak kapanış saatinde, kaynak OTOMATIK
    perform mesai_otomatik_kapat();
    select count(*), min(created_at), min(kaynak::text)
      into n, v_mesai_cikis, v_durum
    from mesai_kayitlari
    where profile_id = u_personel and business_id = v_servis and tip = 'CIKIS';
    if n <> 1 then
      raise exception 'FAIL: Kural 1 tam 1 çıkış üretmeliydi, got % (060)', n;
    end if;
    if v_durum <> 'OTOMATIK' then
      raise exception 'FAIL: otomatik çıkışın kaynağı OTOMATIK olmalı, got % (060)', v_durum;
    end if;
    if v_mesai_cikis <> v_kapanis_ts then
      raise exception 'FAIL: Kural 1 çıkışı kapanış saatinde olmalıydı (% beklendi), got % (060)',
        v_kapanis_ts, v_mesai_cikis;
    end if;

    -- (c) idempotence: ikinci koşu yeni satır üretmez (son satır artık CIKIS)
    perform mesai_otomatik_kapat();
    select count(*) into n from mesai_kayitlari
    where profile_id = u_personel and business_id = v_servis and tip = 'CIKIS';
    if n <> 1 then
      raise exception 'FAIL: ikinci koşu ikinci çıkış üretti, got % (060)', n;
    end if;
  else
    raise notice '  (40a-c atlandı: Istanbul saati 00:40''tan erken — kapanış+5 henüz geçmedi)';
  end if;

  -- (d) EMNİYET DALI (14 saat): ÖNCEKİ GÜNDEN kalmış bir GÜNDÜZ oturumu.
  -- Kural 1 buna dokunamaz ("giriş bugün" koşulu), gece penceresinde de
  -- değildir → tek sahibi 14 saatlik tavandır. Saatten bağımsız, her zaman
  -- koşar (dün 00:10 + 14 saat = dün 14:10, her koşulda geçmişte).
  --
  -- FIXTURE 062 İÇİN DEĞİŞTİ: eskiden `now() - 23 hours` idi ve 060 altında
  -- doğruydu. 062 gece dalını duvar saatine bağlayınca bu giriş (duvar saati
  -- ~now, kapanış 00:30) GECE sayılıp 6 saatte kapanmaya başladı — test günün
  -- her saatinde patlıyordu. Kapanış 00:30 olduğu için gündüz penceresi
  -- [00:00, 00:30); dün 00:10 o pencerededir.
  v_mesai_giris := (((now() at time zone 'Europe/Istanbul')::date - 1) + time '00:10')
                   at time zone 'Europe/Istanbul';
  insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
  values (u_muhasebe, v_servis, 'GIRIS', 'KONUM', '', v_mesai_giris);

  perform mesai_otomatik_kapat();
  select count(*), min(created_at), min(kaynak::text)
    into n, v_mesai_cikis, v_durum
  from mesai_kayitlari
  where profile_id = u_muhasebe and business_id = v_servis and tip = 'CIKIS';
  if n <> 1 then
    raise exception 'FAIL: dünden kalan oturum tam 1 çıkışla kapanmalıydı, got % (060)', n;
  end if;
  if v_durum <> 'OTOMATIK' then
    raise exception 'FAIL: emniyet çıkışının kaynağı OTOMATIK olmalı, got % (060)', v_durum;
  end if;
  if v_mesai_cikis <> v_mesai_giris + interval '14 hours' then
    raise exception 'FAIL: emniyet çıkışı giriş+14s olmalıydı, got % (060)', v_mesai_cikis;
  end if;
  -- ASIL KORUMA: ilk taslak burada 0 dakikalık oturum üretiyordu ve gece
  -- vardiyası haftalık olduğu için bir gecelik emek DÜZENLİ olarak siliniyordu.
  if v_mesai_cikis <= v_mesai_giris then
    raise exception 'FAIL: otomatik çıkış girişten sonra olmalı (0 dakikalık oturum yasak) (060)';
  end if;

  -- (e) 2 dakikalık yeni oturum erken kapatılmaz — saate göre gündüz de gece
  -- de sayılabilir, iki durumda da açık kalmalı.
  -- OFSET BİLEREK KÜÇÜK (2 dk): test kapanışı 00:30 olduğu için daha büyük bir
  -- ofset sabahın erken saatlerinde girişi 00:00–00:30 aralığına düşürüp Kural
  -- 1'i tetikleyebilirdi (ör. 2 saat ofsetle saat 02:15'te). 2 dk'da böyle bir
  -- pencere yok: Kural 1 ayrıca `now >= kapanış + 5dk` istiyor.
  insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
  values (u_yonetici, v_servis, 'GIRIS', 'KONUM', '', now() - interval '2 minutes');
  perform mesai_otomatik_kapat();
  if exists (
    select 1 from mesai_kayitlari
    where profile_id = u_yonetici and business_id = v_servis and tip = 'CIKIS'
  ) then
    raise exception 'FAIL: 2 dakikalık yeni oturum erken kapatıldı (060)';
  end if;

  -- (f) kapanış saati GİRİLMEMİŞ işletmede hiçbir kural çalışmaz (Kural 2 dahil)
  insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
  values (u_personel, v_galeri, 'GIRIS', 'KONUM', '', now() - interval '23 hours');
  perform mesai_otomatik_kapat();
  if exists (
    select 1 from mesai_kayitlari
    where profile_id = u_personel and business_id = v_galeri and tip = 'CIKIS'
  ) then
    raise exception 'FAIL: mesai_bitis_saati NULL iken oturum kapatıldı (060)';
  end if;

  -- (g) üst üste binen koşulara karşı kilit duruyor mu. Kilit düşerse iki
  -- eşzamanlı tik aynı oturuma İKİ çıkış yazar / aynı push'u İKİ kez atar.
  -- (Aynı transaction'da tekrar tekrar çağırmak sorun değil: advisory kilit
  -- aynı oturum için re-entrant'tır, yukarıdaki idempotence testi bu yüzden
  -- erken dönüşle değil GERÇEK sebeple geçiyor.)
  if pg_get_functiondef(to_regprocedure('public.mesai_otomatik_kapat()'))
     not like '%pg_try_advisory_xact_lock%' then
    raise exception 'FAIL: mesai_otomatik_kapat çakışma kilidini taşımıyor (060)';
  end if;
  if pg_get_functiondef(to_regprocedure('public.mesai_hatirlatma()'))
     not like '%pg_try_advisory_xact_lock%' then
    raise exception 'FAIL: mesai_hatirlatma çakışma kilidini taşımıyor (060)';
  end if;

  -- (h) iki fonksiyon da istemciye kapalı — is_finance guard'ı YOK, tek koruma
  -- grant. Açık kalsaydı personel mesaisini istediği saatte bitirebilirdi.
  if has_function_privilege('authenticated', 'public.mesai_otomatik_kapat()', 'execute') then
    raise exception 'FAIL: mesai_otomatik_kapat authenticated rolünden çağrılabiliyor (060)';
  end if;
  if has_function_privilege('authenticated', 'public.mesai_hatirlatma()', 'execute') then
    raise exception 'FAIL: mesai_hatirlatma authenticated rolünden çağrılabiliyor (060)';
  end if;

  raise notice 'PASS 40: mesai otomatik kapatma (kapanış + maks süre), hatırlatma, yetki (060)';

  -- ── PASS 41: gece vardiyası = sabit 6 saat, ayar kalktı (062) ──
  -- PASS 40'ın bıraktığı satırlar SİLİNİR: 41 farklı kapanış saatleriyle
  -- çalışıyor ve 40'tan kalan AÇIK oturumlar yeni ayarda beklenmedik biçimde
  -- kapanıp sayımları bozardı. Satırlar bu transaction'da doğdu, silmek
  -- güvenli (zaten sonunda rollback var). (PASS 40'tan beri logged out.)
  delete from mesai_kayitlari
  where profile_id in (u_personel, u_muhasebe, u_yonetici);
  delete from notifications
  where profile_id in (u_personel, u_muhasebe, u_yonetici) and type = 'MESAI';

  -- (a) 061'in ayarı GERÇEKTEN kalkmış olmalı. Kolon dursaydı 062 yarım
  -- uygulanmış demektir ve istemci artık onu yazmadığı için sessizce eskimiş
  -- bir değer taşırdı.
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'businesses'
               and column_name = 'mesai_gece_bitis_saati') then
    raise exception 'FAIL: mesai_gece_bitis_saati kolonu hâlâ duruyor (062)';
  end if;

  update businesses set mesai_bitis_saati = '18:00' where id = v_servis;
  update businesses set mesai_bitis_saati = null    where id = v_galeri;

  -- (b)(c)(c2) ÜÇ SINIF, ÜÇÜ DE GEÇMİŞ TARİHLİ → saatten bağımsız, her an
  -- koşar. Kural 1 hiçbirine dokunamaz ("giriş bugün" koşulu), yani ölçülen şey
  -- GÜNDÜZ/GECE penceresi ayrımıdır. Kapanış 18:00 → gündüz = [06:00, 18:00).
  --   (b)  GECE (akşam)      : (bugün−3) 20:00 → +6 saat  → (bugün−2) 02:00
  --   (c)  GECE (gece yarısı): (bugün−3) 02:00 → +6 saat  → (bugün−3) 08:00
  --   (c2) EMNİYET           : (bugün−3) 09:00 → +14 saat → (bugün−3) 23:00
  --
  -- (c) OWNER İSTEĞİ 2026-08-10: gece penceresinin [00:00, 06:00) yarısı tam
  -- bunun için var. 062'nin ilk hâlinde gece dalı yalnızca `duvar saati >=
  -- kapanış` diyordu; 02:00 < 18:00 olduğu için gece yarısından sonra başlayan
  -- oturum gece SAYILMIYOR, girişi bugünse Kural 1'e düşüp AKŞAMKİ kapanışa
  -- taşınıyordu (~17,5 saatlik sahte oturum). Somut senaryo (g)'de.
  --
  -- (c2) Kural 3'ün gerçek ve TEK sahibi: önceki günden kalmış GÜNDÜZ oturumu.
  -- Kural 1 "giriş bugün" istediği için dokunamaz, gece penceresinde de
  -- değildir. Bu dal olmasa böyle bir oturum sonsuza dek açık kalırdı.
  v_mesai_giris := ((((now() at time zone 'Europe/Istanbul')::date) - 3) + time '20:00')
                   at time zone 'Europe/Istanbul';
  insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
  values (u_personel, v_servis, 'GIRIS', 'KONUM', '', v_mesai_giris);

  insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
  values (u_muhasebe, v_servis, 'GIRIS', 'KONUM', '',
          ((((now() at time zone 'Europe/Istanbul')::date) - 3) + time '02:00')
          at time zone 'Europe/Istanbul');

  insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
  values (u_yonetici, v_servis, 'GIRIS', 'KONUM', '',
          ((((now() at time zone 'Europe/Istanbul')::date) - 3) + time '09:00')
          at time zone 'Europe/Istanbul');

  perform mesai_otomatik_kapat();

  -- (b) gece → giriş + 6 saat, kaynak OTOMATIK
  select count(*), min(created_at), min(kaynak::text)
    into n, v_mesai_cikis, v_durum
  from mesai_kayitlari
  where profile_id = u_personel and business_id = v_servis and tip = 'CIKIS';
  if n <> 1 then
    raise exception 'FAIL: gece oturumu tam 1 çıkışla kapanmalıydı, got % (062)', n;
  end if;
  if v_mesai_cikis <> v_mesai_giris + interval '6 hours' then
    raise exception 'FAIL: gece oturumu giriş+6s ile kapanmalıydı (% beklendi), got % (062)',
      v_mesai_giris + interval '6 hours', v_mesai_cikis;
  end if;
  if v_durum <> 'OTOMATIK' then
    raise exception 'FAIL: gece çıkışının kaynağı OTOMATIK olmalı, got % (062)', v_durum;
  end if;

  -- (c) gece yarısı sonrası da GECE → giriş + 6 saat (14 DEĞİL, kapanış DEĞİL)
  v_gece_ts := ((((now() at time zone 'Europe/Istanbul')::date) - 3) + time '08:00')
               at time zone 'Europe/Istanbul';
  select count(*), min(created_at) into n, v_mesai_cikis
  from mesai_kayitlari
  where profile_id = u_muhasebe and business_id = v_servis and tip = 'CIKIS';
  if n <> 1 or v_mesai_cikis <> v_gece_ts then
    raise exception 'FAIL: gece yarısı sonrası oturum giriş+6s ile kapanmalıydı (% beklendi), got % / n=% (062)',
      v_gece_ts, v_mesai_cikis, n;
  end if;

  -- (c2) önceki günden kalan GÜNDÜZ oturumu → emniyet dalı, giriş + 14 saat
  v_gece_ts := ((((now() at time zone 'Europe/Istanbul')::date) - 3) + time '23:00')
               at time zone 'Europe/Istanbul';
  select count(*), min(created_at) into n, v_mesai_cikis
  from mesai_kayitlari
  where profile_id = u_yonetici and business_id = v_servis and tip = 'CIKIS';
  if n <> 1 or v_mesai_cikis <> v_gece_ts then
    raise exception 'FAIL: önceki günden kalan gündüz oturumu giriş+14s ile kapanmalıydı (% beklendi), got % / n=% (062)',
      v_gece_ts, v_mesai_cikis, n;
  end if;

  -- (d) 6 SAATİ DOLMAMIŞ gece oturumu ERKEN KAPATILMAZ. Kapanış "şimdi−10 dk"
  -- yapılır ki giriş ("şimdi−5 dk") her koşulda kapanıştan SONRA kalsın; böylece
  -- test saatten bağımsız olur.
  delete from mesai_kayitlari
  where profile_id in (u_personel, u_muhasebe, u_yonetici);
  update businesses
     set mesai_bitis_saati = ((now() at time zone 'Europe/Istanbul')::time
                              - interval '10 minutes')::time
   where id = v_servis;
  insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
  values (u_personel, v_servis, 'GIRIS', 'KONUM', '', now() - interval '5 minutes');
  perform mesai_otomatik_kapat();
  if exists (
    select 1 from mesai_kayitlari
    where profile_id = u_personel and business_id = v_servis and tip = 'CIKIS'
  ) then
    raise exception 'FAIL: 6 saati dolmamış gece oturumu erken kapatıldı (062)';
  end if;

  -- (e) KURAL 1 BOZULMADI (asıl risk buydu: global 6 saat gündüz vardiyasını
  -- öldürüyordu) + hatırlatma yalnızca gündüz penceresine gider.
  -- PASS 40'takiyle aynı 00:30 kapanış hilesi: koşul günün 23,5 saatinde doğru.
  delete from mesai_kayitlari
  where profile_id in (u_personel, u_muhasebe, u_yonetici);
  delete from notifications
  where profile_id in (u_personel, u_muhasebe, u_yonetici) and type = 'MESAI';
  update businesses set mesai_bitis_saati = '00:30' where id = v_servis;

  if (now() at time zone 'Europe/Istanbul')::time >= '00:40' then
    -- "0 bildirim" testinin DOĞRU sebepten geçtiğinden emin ol: DISABLED bir
    -- hesap da 0 üretirdi ve gündüz/gece ayrımı hiç sınanmamış olurdu.
    if exists (select 1 from profiles
               where id in (u_personel, u_muhasebe) and status <> 'ACTIVE') then
      raise exception 'FAIL: 41e öncesi test kullanıcıları ACTIVE değil (062)';
    end if;

    v_kapanis_ts := ((now() at time zone 'Europe/Istanbul')::date + time '00:30')
                    at time zone 'Europe/Istanbul';
    -- gündüz (00:20, pencere [00:00, 00:30)) / kapanış sonrası gece (şimdi).
    --
    -- GECE FİXTURE'I `now()` — SABİT 00:35 DEĞİL. 00:35 sabiti "6 saati dolmadı,
    -- açık kalmalı" iddiasını saate bağımlı yapıyordu: test 06:35'ten sonra
    -- koşarsa oturum haklı olarak kapanır ve iddia patlardı (günün büyük
    -- kısmı). `now()` hem kapanıştan sonradır (dış guard: saat >= 00:40) hem de
    -- 0 dakikalıktır, yani her koşulda açık kalmalıdır.
    insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
    values (u_personel, v_servis, 'GIRIS', 'KONUM', '',
            ((now() at time zone 'Europe/Istanbul')::date + time '00:20')
            at time zone 'Europe/Istanbul');
    insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
    values (u_muhasebe, v_servis, 'GIRIS', 'KONUM', '', now());

    -- hatırlatma ÖNCE koşar (kapatma oturumları kapatmadan)
    perform mesai_hatirlatma();
    select count(*) into n from notifications
    where profile_id = u_personel and business_id = v_servis and type = 'MESAI';
    if n <> 1 then
      raise exception 'FAIL: gündüz oturumuna hatırlatma tam 1 olmalıydı, got % (062)', n;
    end if;
    select count(*) into n from notifications
    where profile_id = u_muhasebe and business_id = v_servis and type = 'MESAI';
    if n <> 0 then
      raise exception 'FAIL: kapanış sonrası gece oturumuna hatırlatma gitti (%) (062)', n;
    end if;

    perform mesai_otomatik_kapat();
    -- gündüz → KAPANIŞ saatinde (6 saat DEĞİL: 00:20 girişi 06:20'de değil
    -- 00:30'da kapanmalı — global 6 saat olsaydı bu eşitlik tutmazdı)
    select count(*), min(created_at) into n, v_mesai_cikis
    from mesai_kayitlari
    where profile_id = u_personel and business_id = v_servis and tip = 'CIKIS';
    if n <> 1 or v_mesai_cikis <> v_kapanis_ts then
      raise exception 'FAIL: gündüz oturumu kapanış saatinde kapanmalıydı (% beklendi), got % / n=% (062)',
        v_kapanis_ts, v_mesai_cikis, n;
    end if;
    -- kapanış sonrası gece oturumu → 6 saati dolmadı, AÇIK kalmalı
    if exists (select 1 from mesai_kayitlari
               where profile_id = u_muhasebe and business_id = v_servis and tip = 'CIKIS') then
      raise exception 'FAIL: vakti gelmemiş gece oturumu erken kapatıldı (062)';
    end if;

    -- otomatik kapatma HİÇBİR bildirim üretmez (owner kararı, 060'tan beri)
    select count(*) into n from notifications
    where profile_id in (u_personel, u_muhasebe, u_yonetici)
      and business_id = v_servis and type = 'MESAI';
    if n <> 1 then
      raise exception 'FAIL: otomatik kapatma bildirim üretti (toplam % olmalıydı 1) (062)', n;
    end if;
  else
    raise notice '  (41e atlandı: Istanbul saati 00:40''tan erken — kapanış+5 henüz geçmedi)';
  end if;

  -- (f) kapanış saati GİRİLMEMİŞ işletmede hiçbir kural çalışmaz
  insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
  values (u_personel, v_galeri, 'GIRIS', 'KONUM', '', now() - interval '23 hours');
  perform mesai_otomatik_kapat();
  if exists (
    select 1 from mesai_kayitlari
    where profile_id = u_personel and business_id = v_galeri and tip = 'CIKIS'
  ) then
    raise exception 'FAIL: mesai_bitis_saati NULL iken oturum kapatıldı (062)';
  end if;

  -- (g) OWNER SENARYOSU (2026-08-10), UÇTAN UCA: gece vardiyası 6 saatte
  -- otomatik kapanır; personel hâlâ çalışıyorsa TEKRAR Giriş yapar ve o İKİNCİ
  -- oturum da GECE'dir — gece yarısından sonra başlasa bile — yani yine 6
  -- saatte kapanır. 062'nin ilk hâlinde ikinci oturum (duvar saati 00:45 <
  -- kapanış 18:00) Kural 1'e düşüyor ve o akşamki kapanışa taşınıyordu.
  delete from mesai_kayitlari
  where profile_id in (u_personel, u_muhasebe, u_yonetici);
  update businesses set mesai_bitis_saati = '18:00' where id = v_servis;

  v_mesai_giris := ((((now() at time zone 'Europe/Istanbul')::date) - 3) + time '18:40')
                   at time zone 'Europe/Istanbul';
  insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
  values (u_yonetici, v_servis, 'GIRIS', 'KONUM', '', v_mesai_giris);
  perform mesai_otomatik_kapat();

  select count(*), min(created_at) into n, v_mesai_cikis
  from mesai_kayitlari
  where profile_id = u_yonetici and business_id = v_servis and tip = 'CIKIS';
  if n <> 1 or v_mesai_cikis <> v_mesai_giris + interval '6 hours' then
    raise exception 'FAIL: (g) ilk gece oturumu giriş+6s ile kapanmalıydı (% beklendi), got % / n=% (062)',
      v_mesai_giris + interval '6 hours', v_mesai_cikis, n;
  end if;

  -- kapandığını görüp 5 dk sonra tekrar Giriş: duvar saati 00:45.
  v_gece_ts := v_mesai_cikis + interval '5 minutes';
  insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
  values (u_yonetici, v_servis, 'GIRIS', 'KONUM', '', v_gece_ts);
  perform mesai_otomatik_kapat();

  select count(*), max(created_at) into n, v_mesai_cikis
  from mesai_kayitlari
  where profile_id = u_yonetici and business_id = v_servis and tip = 'CIKIS';
  if n <> 2 then
    raise exception 'FAIL: (g) ikinci gece oturumu kapanmadı, çıkış sayısı % (062)', n;
  end if;
  if v_mesai_cikis <> v_gece_ts + interval '6 hours' then
    raise exception 'FAIL: (g) devam oturumu da giriş+6s ile kapanmalıydı (% beklendi), got % (062)',
      v_gece_ts + interval '6 hours', v_mesai_cikis;
  end if;

  -- (h) 062 `create or replace` yaptı — 060'ın kilitleri ve revoke'ları
  -- YERİNDE KALMALI (ACL create-or-replace'te korunur; 062 yine de revoke eder).
  if pg_get_functiondef(to_regprocedure('public.mesai_otomatik_kapat()'))
     not like '%pg_try_advisory_xact_lock%' then
    raise exception 'FAIL: mesai_otomatik_kapat çakışma kilidini kaybetti (062)';
  end if;
  if pg_get_functiondef(to_regprocedure('public.mesai_hatirlatma()'))
     not like '%pg_try_advisory_xact_lock%' then
    raise exception 'FAIL: mesai_hatirlatma çakışma kilidini kaybetti (062)';
  end if;
  if has_function_privilege('authenticated', 'public.mesai_otomatik_kapat()', 'execute') then
    raise exception 'FAIL: mesai_otomatik_kapat authenticated rolünden çağrılabiliyor (062)';
  end if;
  if has_function_privilege('authenticated', 'public.mesai_hatirlatma()', 'execute') then
    raise exception 'FAIL: mesai_hatirlatma authenticated rolünden çağrılabiliyor (062)';
  end if;

  raise notice 'PASS 41: gece = sabit 6 saat (gece yarısı sonrası + devam oturumu dahil), gündüz kapanışta, ayar kaldırıldı (062)';


  -- ═══ 42) 063: maaş yalnızca Yönetici + çöpten Mesai geri alma ═══
  -- Retler mesajıyla doğrulanır: başka bir sebeple patlayan çağrı (ör. maaş 0)
  -- guard eksikken de "reddedildi" görünüp sahte geçerdi.

  -- (a) Muhasebe maaş tanımını değiştiremez, maaş ödeyemez
  select maas::text || '/' || odeme_gunu::text || '/' || coalesce(odeme_yontemi::text, 'NULL')
    into v_durum from business_members
  where profile_id = u_personel and business_id = v_servis;
  perform pg_temp.login(u_muhasebe);
  begin
    perform update_member_pay(u_personel, v_servis, 1.00, 5, 'NAKIT');
    raise exception 'FAIL: Muhasebe maaş tanımını değiştirebildi (063)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    if sqlerrm not like '%yalnızca Yöneticidedir%' then
      raise exception 'FAIL: update_member_pay yanlış sebeple reddedildi: % (063)', sqlerrm;
    end if;
  end;
  begin
    perform pay_maas(u_personel, v_servis);
    raise exception 'FAIL: Muhasebe maaş ödeyebildi (063)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    if sqlerrm not like '%yalnızca Yöneticidedir%' then
      raise exception 'FAIL: pay_maas yanlış sebeple reddedildi: % (063)', sqlerrm;
    end if;
  end;
  perform pg_temp.logout();
  if (select maas::text || '/' || odeme_gunu::text || '/' || coalesce(odeme_yontemi::text, 'NULL')
      from business_members
      where profile_id = u_personel and business_id = v_servis) <> v_durum then
    raise exception 'FAIL: reddedilen update_member_pay üyeliği değiştirdi (063)';
  end if;

  -- (b) Yönetici öder; Muhasebe o maaş işlemini SİLEMEZ (avans/prim silmesi
  -- PASS 28 ve 38(f)'de hâlâ Muhasebe ile sınanıyor)
  perform pg_temp.login(u_yonetici);
  select pay_maas(u_personel, v_servis) into v_maas;
  perform pg_temp.logout();
  perform pg_temp.login(u_muhasebe);
  begin
    perform delete_islem(v_maas);
    raise exception 'FAIL: Muhasebe maaş işlemini silebildi (063)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    if sqlerrm not like '%yalnızca Yöneticidedir%' then
      raise exception 'FAIL: delete_islem yanlış sebeple reddedildi: % (063)', sqlerrm;
    end if;
  end;
  perform pg_temp.logout();
  if not exists (select 1 from islemler where id = v_maas)
     or not exists (select 1 from personel_odemeler where islem_id = v_maas and tur = 'MAAS') then
    raise exception 'FAIL: reddedilen silme maaş işlemini ya da defter satırını götürdü (063)';
  end if;

  -- (c) Yönetici siler → çöp; Muhasebe geri ALAMAZ, Yönetici alır
  -- trash_cap işletme başına en yeni 50'yi deleted_at'e göre tutar; bu testin
  -- ürettiği çöp satırlarının HEPSİ aynı now()'a sahip. 50'yi aşarlarsa eşitlik
  -- keyfi bozulur ve aşağıdaki taze satır eklenir eklenmez budanabilirdi.
  -- Yalnızca bu transaction'ın satırları silinir (canlı satırlar daha eski).
  delete from trash where business_id = v_servis and deleted_at = now();
  perform pg_temp.login(u_yonetici);
  perform delete_islem(v_maas);
  perform pg_temp.logout();
  select id into v_trash from trash
  where item_type = 'ISLEM' and payload->>'id' = v_maas::text;
  if v_trash is null then
    raise exception 'FAIL: silinen maaş işlemi çöpe düşmedi (063)';
  end if;
  perform pg_temp.login(u_muhasebe);
  begin
    perform restore_trash(v_trash);
    raise exception 'FAIL: Muhasebe silinmiş maaş işlemini geri alabildi (063)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    if sqlerrm not like '%yalnızca Yöneticidedir%' then
      raise exception 'FAIL: restore_trash yanlış sebeple reddedildi: % (063)', sqlerrm;
    end if;
  end;
  perform pg_temp.logout();
  perform pg_temp.login(u_yonetici);
  perform restore_trash(v_trash);
  perform pg_temp.logout();
  if not exists (select 1 from islemler where id = v_maas) then
    raise exception 'FAIL: Yönetici silinmiş maaş işlemini geri alamadı (063)';
  end if;

  -- (d) 039 restore_trash'ten MESAI dalını düşürmüştü — 063 geri koydu
  insert into mesai_kayitlari (profile_id, business_id, tip, kaynak, ip, created_at)
  values (u_personel, v_servis, 'GIRIS', 'KONUM', '', now() - interval '1 hour')
  returning id into v_mesai;
  perform pg_temp.login(u_muhasebe);
  perform mesai_kayit_sil(v_mesai);
  perform pg_temp.logout();
  select id into v_trash from trash
  where item_type = 'MESAI' and payload->>'id' = v_mesai::text;
  if v_trash is null then
    raise exception 'FAIL: silinen Mesai kaydı çöpe düşmedi (030)';
  end if;
  perform pg_temp.login(u_muhasebe);
  perform restore_trash(v_trash);
  perform pg_temp.logout();
  if not exists (select 1 from mesai_kayitlari where id = v_mesai) then
    raise exception 'FAIL: çöpten Mesai kaydı geri alınamadı (063)';
  end if;

  raise notice 'PASS 42: maaş yalnızca Yönetici — öde / düzenle / sil / geri al; çöpten Mesai geri alma (063)';


  -- ═══ 43) 064: maaş ödeme yöntemi zorunlu (seçilmemiş = Kredi Kartı) ═══

  -- (a) şema: NOT NULL + KREDI_KARTI varsayılanı; kolon yoksa da yakalanır
  select is_nullable || '/' || coalesce(column_default, 'NULL') into v_durum
  from information_schema.columns
  where table_schema = 'public' and table_name = 'business_members'
    and column_name = 'odeme_yontemi';
  if v_durum is null or v_durum not like 'NO/%KREDI_KARTI%' then
    raise exception 'FAIL: business_members.odeme_yontemi NOT NULL + KREDI_KARTI varsayılanı olmalı (064), got %',
      coalesce(v_durum, 'kolon yok');
  end if;
  if exists (select 1 from business_members where odeme_yontemi is null) then
    raise exception 'FAIL: yöntemi boş üyelik kaldı (064)';
  end if;

  -- (b) tablo sahibi olarak bile doğrudan NULL yazılamaz
  begin
    update business_members set odeme_yontemi = null
    where profile_id = u_muhasebe and business_id = v_servis;
    raise exception 'FAIL: üyelik yöntemi doğrudan NULL yapılabildi (064)';
  exception
    when not_null_violation then null; -- expected
  end;

  -- (c) yöntem VERMEDEN açılan üyelik (set_business_access) Kredi Kartı doğar
  perform pg_temp.login(u_yonetici);
  perform set_business_access(u_personel, array[v_servis, v_galeri]);
  perform pg_temp.logout();
  if (select odeme_yontemi from business_members
      where profile_id = u_personel and business_id = v_galeri) is distinct from 'KREDI_KARTI' then
    raise exception 'FAIL: yöntem vermeden açılan üyelik Kredi Kartı doğmadı (064)';
  end if;

  -- (d) o üyelikten ödenen maaş Kredi Kartı kovasına düşer (yöntemsiz maaş doğamaz)
  update business_members set maas = 250.00
  where profile_id = u_personel and business_id = v_galeri;
  perform pg_temp.login(u_yonetici);
  select pay_maas(u_personel, v_galeri) into v_maas;
  perform pg_temp.logout();
  select durum::text || '/' || coalesce(odeme_yontemi::text, 'NULL') into v_durum
  from islemler where id = v_maas;
  if v_durum is distinct from 'ONAYLANDI/KREDI_KARTI' then
    raise exception 'FAIL: varsayılan üyelikten ödenen maaş Kredi Kartı kovasına düşmedi (064), got %',
      coalesce(v_durum, 'işlem yok');
  end if;

  -- (e) yetki kontrolü yöntem kontrolünden ÖNCE: Muhasebe 063 mesajını alır
  perform pg_temp.login(u_muhasebe);
  begin
    perform update_member_pay(u_personel, v_servis, 1.00, 0, null);
    raise exception 'FAIL: Muhasebe update_member_pay çağırabildi (063/064)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    if sqlerrm not like '%yalnızca Yöneticidedir%' then
      raise exception 'FAIL: yetki kontrolü yöntem kontrolünden önce gelmeli, got: % (064)', sqlerrm;
    end if;
  end;
  perform pg_temp.logout();

  raise notice 'PASS 43: maaş ödeme yöntemi zorunlu — NOT NULL + Kredi Kartı varsayılanı, boş üyelik yok, NULL reddedilir, yeni üyelik ve maaşı Kredi Kartı (064)';

  -- ── PASS 44: eski yöntemsiz onaylı işlemler Kredi Kartı yapıldı (065) ──
  -- Yalnızca bu test koşusundan ÖNCE var olan satırlara bakılır: now() işlem
  -- boyunca sabittir, test fixture'ları created_at = now() ile doğar.
  -- (a) canlı veride yöntemsiz ONAYLANDI işlem kalmadı
  select count(*) into n from islemler
  where durum = 'ONAYLANDI' and odeme_yontemi is null and created_at < now();
  if n <> 0 then
    raise exception 'FAIL: % yöntemsiz onaylı eski işlem kaldı (065 çalıştırılmadı mı?)', n;
  end if;

  -- (b) değişmezlik guard'ı yeniden açık: trigger etkin
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.islemler'::regclass
      and tgname = 'islemler_immutable' and tgenabled = 'O'
  ) then
    raise exception 'FAIL: islemler_immutable trigger''ı etkin değil (065 sonrası açık kalmalı)';
  end if;

  -- (c) ve gerçekten engelliyor: onaylı işlemin yöntemi değiştirilemez
  begin
    update islemler set odeme_yontemi = 'NAKIT' where id = v_maas;
    raise exception 'FAIL: onaylı işlemin yöntemi değiştirilebildi (065 kalıcı yol açmamalı)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    if sqlerrm not like '%değiştirilemez%' then
      raise exception 'FAIL: beklenmeyen hata: % (065)', sqlerrm;
    end if;
  end;

  -- (d) düzeltme denetim kaydına yazıldı
  if not exists (select 1 from audit_log where action = 'ISLEM_YONTEMI_VARSAYILAN') then
    raise exception 'FAIL: 065 audit_log kaydı yok';
  end if;

  raise notice 'PASS 44: eski yöntemsiz onaylı işlemler Kredi Kartı, guard açık ve hâlâ engelliyor, audit kaydı var (065)';

  -- ── PASS 45: kayıt fatura alanları + aylık KDV özeti (066) ──
  -- (a) personel fatura alanlarını yazamaz: INSERT'te varsayılana döner
  perform pg_temp.login(u_personel);
  insert into kayitlar
    (business_id, plaka, musteri_adi, durum, created_by,
     fatura_no, fatura_tarihi, fatura_kesildi, kdv_orani)
  values
    (v_servis, '34 RLS 066', 'Fatura Testi', 'AKTIF', u_personel,
     'SAHTE-1', '2026-01-15', true, 10)
  returning id into v_kayit;
  perform pg_temp.logout();
  select count(*) into n from kayitlar
  where id = v_kayit and fatura_no is null and fatura_tarihi is null
    and fatura_kesildi = false and kdv_orani = 20;
  if n <> 1 then
    raise exception 'FAIL: personel kaydında fatura alanları varsayılana dönmedi (066)';
  end if;

  -- (b) finans faturayı işler
  perform pg_temp.login(u_muhasebe);
  update kayitlar
  set tutar = 1200.00, durum = 'TAMAMLANDI',
      fatura_no = 'RLS-066-1', fatura_tarihi = '2026-01-15', fatura_kesildi = true, kdv_orani = 20
  where id = v_kayit;
  perform pg_temp.logout();
  select count(*) into n from kayitlar
  where id = v_kayit and fatura_no = 'RLS-066-1' and fatura_tarihi = '2026-01-15'
    and fatura_kesildi and kdv_orani = 20;
  if n <> 1 then
    raise exception 'FAIL: finans fatura alanlarını yazamadı (066)';
  end if;

  -- (c) personel UPDATE'i fatura alanlarını değiştiremez (eskiye sabitlenir)
  perform pg_temp.login(u_personel);
  update kayitlar
  set fatura_no = null, fatura_tarihi = null, fatura_kesildi = false, kdv_orani = 0,
      musteri_adi = 'Fatura Değişti'
  where id = v_kayit;
  perform pg_temp.logout();
  select count(*) into n from kayitlar
  where id = v_kayit and fatura_no = 'RLS-066-1' and fatura_kesildi and kdv_orani = 20
    and musteri_adi = 'Fatura Değişti';
  if n <> 1 then
    raise exception 'FAIL: personel fatura alanlarını değiştirebildi (066)';
  end if;

  -- (d)–(f) finans olarak: sahip (auth.uid() null) strip trigger'ına takılır,
  -- değişikliği eskiye sabitlenir ve kısıtlar hiç sınanmamış olurdu
  perform pg_temp.login(u_muhasebe);

  -- (d) kesildi = true için fatura no + tarih zorunlu
  begin
    update kayitlar set fatura_no = null where id = v_kayit;
    raise exception 'FAIL: fatura no olmadan kesildi kaydı kabul edildi (066)';
  exception when check_violation then null;
  end;
  begin
    update kayitlar set fatura_tarihi = null where id = v_kayit;
    raise exception 'FAIL: fatura tarihi olmadan kesildi kaydı kabul edildi (066)';
  exception when check_violation then null;
  end;

  -- (e) geçersiz KDV oranı reddedilir
  begin
    update kayitlar set kdv_orani = 18 where id = v_kayit;
    raise exception 'FAIL: geçersiz KDV oranı kabul edildi (066)';
  exception when check_violation then null;
  end;

  -- (f) aynı işletmede fatura no tekil (baştaki/sondaki boşluk ve harf büyüklüğü fark etmez)
  begin
    insert into kayitlar
      (business_id, plaka, created_by, fatura_no, fatura_tarihi, fatura_kesildi)
    values (v_servis, '34 RLS 066B', u_muhasebe, ' rls-066-1 ', '2026-01-16', true);
    raise exception 'FAIL: aynı fatura no ikinci kez kabul edildi (066)';
  exception when unique_violation then null;
  end;

  -- (g) aylık KDV özeti = kesilmiş faturaların satır bazında yuvarlanmış toplamı;
  -- test kaydı 1.200 ₺ brüt %20 → KDV 200,00 / matrah 1.000,00 katkı yapar
  select count(*) into n from v_kdv_aylik v
  join lateral (
    select count(*) as adet,
           sum(coalesce(k.tutar, p.price)) as brut,
           sum(round(coalesce(k.tutar, p.price) * k.kdv_orani / (100 + k.kdv_orani), 2)) as kdv
    from kayitlar k left join paketler p on p.id = k.paket_id
    where k.business_id = v_servis and k.fatura_kesildi and k.kdv_orani = 20
      and coalesce(k.tutar, p.price) is not null
      and k.fatura_tarihi >= '2026-01-01' and k.fatura_tarihi < '2026-02-01'
  ) d on true
  where v.business_id = v_servis and v.ay = '2026-01-01' and v.kdv_orani = 20
    and v.fatura_adet = d.adet and v.brut = d.brut and v.kdv = d.kdv
    and v.matrah = d.brut - d.kdv and d.brut >= 1200.00;
  if n <> 1 then
    raise exception 'FAIL: v_kdv_aylik Ocak 2026 / %%20 satırı kesilmiş faturalarla tutmuyor (066)';
  end if;
  if (select kdv from v_kdv_aylik where business_id = v_servis and ay = '2026-01-01' and kdv_orani = 20)
     - coalesce((select sum(round(coalesce(k.tutar, p.price) * 20 / 120, 2)) from kayitlar k
                 left join paketler p on p.id = k.paket_id
                 where k.business_id = v_servis and k.fatura_kesildi and k.kdv_orani = 20
                   and k.fatura_tarihi >= '2026-01-01' and k.fatura_tarihi < '2026-02-01'
                   and k.id <> v_kayit), 0) <> 200.00 then
    raise exception 'FAIL: 1.200 ₺ %%20 faturanın KDV katkısı 200,00 değil (066)';
  end if;
  -- kesilmemiş fatura özete girmez
  update kayitlar set fatura_kesildi = false, fatura_no = null, fatura_tarihi = null
  where id = v_kayit;
  select count(*) into n from v_kdv_aylik v
  where v.business_id = v_servis and v.ay = '2026-01-01' and v.kdv_orani = 20
    and v.brut >= 1200.00 and not exists (
      select 1 from kayitlar k where k.business_id = v_servis and k.fatura_kesildi
        and k.fatura_tarihi >= '2026-01-01' and k.fatura_tarihi < '2026-02-01' and k.kdv_orani = 20);
  if n <> 0 then
    raise exception 'FAIL: kesilmemiş fatura KDV özetine girdi (066)';
  end if;
  perform pg_temp.logout();

  -- (h) Personel KDV özetini göremez
  perform pg_temp.login(u_personel);
  select count(*) into n from v_kdv_aylik;
  perform pg_temp.logout();
  if n <> 0 then
    raise exception 'FAIL: personel KDV özetini görüyor (% satır) (066)', n;
  end if;

  raise notice 'PASS 45: fatura alanları finans-only, kesildi ⇒ no+tarih, KDV oranı 0/1/10/20, fatura no tekil, aylık KDV özeti finans-only (066)';

  -- ── PASS 46: müşteri tipi + gider KDV/belge + ödenecek KDV özeti (067) ──
  -- (a) müşteri tipi: personel de yazar (finans alanı değil), geçersiz değer reddedilir
  perform pg_temp.login(u_personel);
  insert into kayitlar (business_id, plaka, musteri_adi, created_by, musteri_tipi)
  values (v_servis, '34 RLS 067', 'Tip Testi', u_personel, 'GALERI')
  returning id into v_kayit;
  perform pg_temp.logout();
  if (select musteri_tipi from kayitlar where id = v_kayit) is distinct from 'GALERI' then
    raise exception 'FAIL: personel müşteri tipini yazamadı (067)';
  end if;
  begin
    update kayitlar set musteri_tipi = 'UZAYLI' where id = v_kayit;
    raise exception 'FAIL: geçersiz müşteri tipi kabul edildi (067)';
  exception when check_violation then null;
  end;

  -- (b) gider KDV/belge: finans manuel gider girer; belge yalnızca GİDER'de, oran 0/1/10/20
  perform pg_temp.login(u_muhasebe);
  insert into islemler
    (business_id, tur, tutar, baslik, kaynak, durum, created_by, odeme_yontemi,
     kdv_orani, belge_turu, belge_no, islem_tarihi)
  values
    (v_servis, 'GIDER', 600.00, 'RLS 067 gider', 'MANUEL', 'BEKLIYOR', u_muhasebe, 'NAKIT',
     20, 'FATURA', 'TED-067-1', '2026-01-20')
  returning id into v_gider;
  begin
    insert into islemler
      (business_id, tur, tutar, baslik, kaynak, durum, created_by, belge_turu)
    values (v_servis, 'GELIR', 10.00, 'RLS 067 gelir belge', 'MANUEL', 'BEKLIYOR', u_muhasebe, 'FATURA');
    raise exception 'FAIL: gelir işlemine belge türü yazılabildi (067)';
  exception when check_violation then null;
  end;
  perform pg_temp.logout();
  -- islemler'de istemci UPDATE politikası yok: kısıtlar sahip olarak sınanır
  -- (BEKLIYOR satır, değişmezlik guard'ı izin verir)
  begin
    update islemler set kdv_orani = 18 where id = v_gider;
    raise exception 'FAIL: işlemde geçersiz KDV oranı kabul edildi (067)';
  exception when check_violation then null;
  end;
  begin
    update islemler set belge_turu = 'MAKBUZ' where id = v_gider;
    raise exception 'FAIL: geçersiz belge türü kabul edildi (067)';
  exception when check_violation then null;
  end;

  -- (c) onaylanınca indirilecek KDV özete girer: 600 ₺ %20 → 100,00
  perform pg_temp.login(u_yonetici);
  perform approve_islem(v_gider, 'NAKIT');
  perform pg_temp.logout();

  -- (d) onaylanmış işlemin KDV/belge alanı değiştirilemez (değişmezlik guard'ı)
  begin
    update islemler set belge_turu = 'FIS' where id = v_gider;
    raise exception 'FAIL: onaylı işlemin belge türü değiştirilebildi (067)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  perform pg_temp.login(u_muhasebe);
  select count(*) into n from v_kdv_ozet_aylik v
  where v.business_id = v_servis and v.ay = '2026-01-01'
    and v.indirilecek_kdv = (
      select sum(round(i.tutar * i.kdv_orani / (100 + i.kdv_orani), 2)) from islemler i
      where i.business_id = v_servis and i.durum = 'ONAYLANDI' and i.tur = 'GIDER'
        and i.belge_turu = 'FATURA' and i.kdv_orani is not null
        and i.kaynak::text not in ('TRANSFER', 'CEPTEN')
        and i.islem_tarihi >= '2026-01-01' and i.islem_tarihi < '2026-02-01')
    and v.indirilecek_kdv >= 100.00
    and v.odenecek_kdv = v.hesaplanan_kdv - v.indirilecek_kdv;
  if n <> 1 then
    raise exception 'FAIL: v_kdv_ozet_aylik indirilecek KDV / ödenecek KDV tutmuyor (067)';
  end if;
  perform pg_temp.logout();

  -- (e) Personel ödenecek KDV özetini göremez
  perform pg_temp.login(u_personel);
  select count(*) into n from v_kdv_ozet_aylik;
  perform pg_temp.logout();
  if n <> 0 then
    raise exception 'FAIL: personel ödenecek KDV özetini görüyor (% satır) (067)', n;
  end if;

  raise notice 'PASS 46: müşteri tipi, gider KDV/belge kısıtları, onaylı satır değişmez, ödenecek KDV = hesaplanan − indirilecek, finans-only (067)';

  -- ── PASS 47: Cari (Vadeli) kayıt — gelir kasaya tahsilatta girer (068) ──
  insert into cari_isletmeler (business_id, name) values (v_servis, 'RLS 068 Cari') returning id into v_cari68;
  insert into cari_isletmeler (business_id, name) values (v_galeri, 'RLS 068 Galeri Cari') returning id into v_cari68g;

  -- (a) personel cari seçemez (finans alanı — strip trigger)
  perform pg_temp.login(u_personel);
  insert into kayitlar (business_id, plaka, created_by, cari_isletme_id)
  values (v_servis, '34 RLS 068P', u_personel, v_cari68)
  returning id into v_kayit68;
  perform pg_temp.logout();
  if (select cari_isletme_id from kayitlar where id = v_kayit68) is not null then
    raise exception 'FAIL: personel kayda cari bağlayabildi (068)';
  end if;

  -- (b) finans vadeli kayıt açar
  perform pg_temp.login(u_muhasebe);
  insert into kayitlar (business_id, plaka, musteri_adi, created_by, tutar, cari_isletme_id, durum)
  values (v_servis, '34 RLS 068', 'Vadeli Testi', u_muhasebe, 900.00, v_cari68, 'AKTIF')
  returning id into v_kayit68;

  -- (c) vadeli + ödeme yöntemi birlikte olamaz (yöntem tahsilatta seçilir)
  begin
    update kayitlar set odeme_yontemi = 'NAKIT' where id = v_kayit68;
    raise exception 'FAIL: vadeli kayda ödeme yöntemi yazılabildi (068)';
  exception when check_violation then null;
  end;

  -- (d) başka işletmenin carisi bağlanamaz
  begin
    update kayitlar set cari_isletme_id = v_cari68g where id = v_kayit68;
    raise exception 'FAIL: başka işletmenin carisi kayda bağlandı (068)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  -- (e) tamamlanınca kasa geliri DOĞMAZ, cariye borç (GELIR-tur, YOK) yazılır
  update kayitlar set durum = 'TAMAMLANDI' where id = v_kayit68;
  perform pg_temp.logout();
  select count(*) into n from islemler where kayit_id = v_kayit68;
  if n <> 0 then
    raise exception 'FAIL: vadeli kayıt tamamlanınca kasa geliri doğdu (068)';
  end if;
  select count(*) into n from cari_hareketler
  where kayit_id = v_kayit68 and cari_isletme_id = v_cari68 and tur = 'GELIR'
    and tutar = 900.00 and kasa_durumu = 'YOK';
  if n <> 1 then
    raise exception 'FAIL: vadeli kayıt cariye borç yazmadı (068)';
  end if;

  -- (f) tamamlandı'dan çıkınca tahsil edilmemiş borç silinir, geri dönünce tekrar doğar (çift yok)
  perform pg_temp.login(u_muhasebe);
  update kayitlar set durum = 'AKTIF' where id = v_kayit68;
  perform pg_temp.logout();
  if exists (select 1 from cari_hareketler where kayit_id = v_kayit68) then
    raise exception 'FAIL: tamamlandıdan çıkınca tahsil edilmemiş borç kalmadı mı? (068)';
  end if;
  perform pg_temp.login(u_muhasebe);
  update kayitlar set durum = 'TAMAMLANDI' where id = v_kayit68;
  update kayitlar set notlar = 'x' where id = v_kayit68; -- ilgisiz güncelleme ikinci borç açmaz
  perform pg_temp.logout();
  select count(*) into n from cari_hareketler where kayit_id = v_kayit68;
  if n <> 1 then
    raise exception 'FAIL: vadeli borç % kez yazıldı, 1 olmalı (068)', n;
  end if;

  -- (g) "Tekrar Onaya Gönder" vadeli kayıtta reddedilir (kasa geliri doğurmaz)
  perform pg_temp.login(u_yonetici);
  begin
    perform kayit_tekrar_onaya_gonder(v_kayit68);
    raise exception 'FAIL: vadeli kayıt tekrar onaya gönderilebildi (068)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    if sqlerrm not like '%cari%' then raise exception 'FAIL: beklenmeyen hata: % (068)', sqlerrm; end if;
  end;
  perform pg_temp.logout();

  -- (h) tahsilat: Ödeme Topla → BEKLIYOR kasa geliri → Onay → kasaya girer
  select id into v_hareket2 from cari_hareketler where kayit_id = v_kayit68;
  perform pg_temp.login(u_muhasebe);
  select yansit_cari_hareket(v_hareket2, 'HAVALE') into v_islem68;
  perform pg_temp.logout();
  perform pg_temp.login(u_yonetici);
  perform approve_islem(v_islem68, 'HAVALE');
  perform pg_temp.logout();
  if (select durum::text || '/' || tutar::text || '/' || odeme_yontemi::text from islemler where id = v_islem68)
     is distinct from 'ONAYLANDI/900.00/HAVALE' then
    raise exception 'FAIL: vadeli tahsilat kasaya 900 ₺ HAVALE olarak girmedi (068)';
  end if;

  -- (i) tahsil edilmiş borç, kayıt tamamlandı'dan çıksa da SİLİNMEZ
  perform pg_temp.login(u_muhasebe);
  update kayitlar set durum = 'AKTIF' where id = v_kayit68;
  perform pg_temp.logout();
  if not exists (select 1 from cari_hareketler where id = v_hareket2) then
    raise exception 'FAIL: tahsil edilmiş vadeli borç silindi (068)';
  end if;

  -- (j) kayıt silinince tahsil edilmemiş borcu da gider
  perform pg_temp.login(u_muhasebe);
  insert into kayitlar (business_id, plaka, created_by, tutar, cari_isletme_id, durum)
  values (v_servis, '34 RLS 068B', u_muhasebe, 250.00, v_cari68, 'TAMAMLANDI')
  returning id into v_kayit68;
  perform pg_temp.logout();
  if not exists (select 1 from cari_hareketler where kayit_id = v_kayit68 and kasa_durumu = 'YOK') then
    raise exception 'FAIL: tamamlandı doğan vadeli kayıt borç yazmadı (068)';
  end if;
  delete from kayitlar where id = v_kayit68;
  if exists (select 1 from cari_hareketler h join cari_isletmeler c on c.id = h.cari_isletme_id
             where c.id = v_cari68 and h.tutar = 250.00) then
    raise exception 'FAIL: silinen kaydın tahsil edilmemiş borcu caride kaldı (068)';
  end if;

  raise notice 'PASS 47: vadeli kayıt — finans-only, yöntemsiz, aynı işletmenin carisi, tamamlanınca cariye borç (kasa değil), tek borç, tekrar-onaya red, tahsilat→Onay→kasa, tahsil edilen borç kalır, silinen kaydın borcu gider (068)';

  -- ── PASS 48: harici (eksper.mobi) aktarım + haftalık toplu fatura + vade (069) ──
  insert into cari_isletmeler (business_id, name, vade_gunu, fatura_periyodu)
  values (v_galeri, 'RLS 069 Arabam', 17, 'HAFTALIK') returning id into v_cari69;

  -- (a) vade günü 1–28, periyot HAFTALIK/AYLIK
  begin
    update cari_isletmeler set vade_gunu = 31 where id = v_cari69;
    raise exception 'FAIL: geçersiz vade günü kabul edildi (069)';
  exception when check_violation then null;
  end;

  -- (b) personel aktaramaz
  perform pg_temp.login(u_personel);
  begin
    perform harici_is_emri_aktar(v_galeri, v_cari69, 'EKSPER', '[]'::jsonb);
    raise exception 'FAIL: personel harici aktarım yapabildi (069)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.logout();

  -- (c) sahip (SQL editörü / otomasyon) aktarır: vadeli TAMAMLANDI kayıt + cariye borç, kasa geliri yok
  select harici_is_emri_aktar(v_galeri, v_cari69, 'EKSPER', jsonb_build_array(
    jsonb_build_object('id','RLS-1','tarih','2026-01-05','plaka','35 RLS 691','arac','OPEL ASTRA',
                       'musteri','ARABAM.COM TRİNK SAT','tutar','2210.00','not','RID 1'),
    jsonb_build_object('id','RLS-2','tarih','2026-01-07','plaka','35 RLS 692','arac','RENAULT MEGANE',
                       'musteri','ARABAM.COM TEDARİK','tutar','1500.00','not','Mobil — Karşıyaka'),
    jsonb_build_object('id','RLS-3','tarih','2026-01-13','plaka','35 RLS 693','arac','FIAT EGEA',
                       'musteri','ARABAM.COM TRİNK SAT','tutar','2210.00','not','')
  )) into v_sonuc69;
  if (v_sonuc69->>'eklenen')::int <> 3 or (v_sonuc69->>'atlanan')::int <> 0 then
    raise exception 'FAIL: aktarım sonucu beklenmedik: % (069)', v_sonuc69;
  end if;
  select count(*) into n from kayitlar
  where business_id = v_galeri and harici_kaynak = 'EKSPER' and harici_id in ('RLS-1','RLS-2','RLS-3')
    and durum = 'TAMAMLANDI' and cari_isletme_id = v_cari69 and tutar is not null
    and musteri_tipi = 'ARABAM' and created_by is null;
  if n <> 3 then
    raise exception 'FAIL: aktarılan kayıtlar vadeli/tutarlı/Otomatik doğmadı (% / 3) (069)', n;
  end if;
  select count(*) into n from cari_hareketler h join kayitlar k on k.id = h.kayit_id
  where k.harici_id in ('RLS-1','RLS-2','RLS-3') and h.cari_isletme_id = v_cari69 and h.kasa_durumu = 'YOK';
  if n <> 3 then raise exception 'FAIL: aktarılan işler cariye borç yazmadı (069)'; end if;
  if exists (select 1 from cari_hareketler h join kayitlar k on k.id = h.kayit_id
             where k.harici_id in ('RLS-1','RLS-2','RLS-3') and h.tarih <> k.tarih) then
    raise exception 'FAIL: vadeli borç işin tarihini taşımıyor (069)';
  end if;
  if exists (select 1 from islemler i join kayitlar k on k.id = i.kayit_id where k.harici_id like 'RLS-%') then
    raise exception 'FAIL: aktarılan iş kasa geliri doğurdu (069)';
  end if;
  if exists (select 1 from notifications nt join kayitlar k on nt.link = '/kayit/' || k.id where k.harici_id like 'RLS-%') then
    raise exception 'FAIL: toplu aktarım "yeni kayıt" bildirimi üretti (069)';
  end if;

  -- (d) aynı iş emri ikinci kez aktarılamaz (tekrar çalıştırma güvenli)
  select harici_is_emri_aktar(v_galeri, v_cari69, 'EKSPER', jsonb_build_array(
    jsonb_build_object('id','RLS-1','tarih','2026-01-05','plaka','35 RLS 691','arac','X','musteri','Y','tutar','9999.00','not','')
  )) into v_sonuc69;
  if (v_sonuc69->>'eklenen')::int <> 0 or (v_sonuc69->>'atlanan')::int <> 1 then
    raise exception 'FAIL: tekrar aktarım çift kayıt açtı: % (069)', v_sonuc69;
  end if;

  -- (e) harici kimlik istemciden değiştirilemez
  perform pg_temp.login(u_yonetici);
  begin
    update kayitlar set harici_id = 'SAHTE' where business_id = v_galeri and harici_id = 'RLS-1';
    raise exception 'FAIL: harici_id istemciden değiştirilebildi (069)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  -- (f) haftalık toplu fatura: 5–11 Ocak'taki 2 iş tek faturada, 13 Ocak'taki dışarıda
  select toplu_fatura_kes(v_cari69, '2026-01-05', '2026-01-11', 'RLS-FTR-1', '2026-01-12', 20) into v_fatura69;
  perform pg_temp.logout();
  select count(*) into n from kayitlar
  where toplu_fatura_id = v_fatura69 and fatura_kesildi and fatura_no = 'RLS-FTR-1'
    and fatura_tarihi = '2026-01-12' and kdv_orani = 20;
  if n <> 2 then raise exception 'FAIL: toplu fatura % kayda işlendi, 2 olmalı (069)', n; end if;
  if (select fatura_kesildi from kayitlar where harici_id = 'RLS-3' and business_id = v_galeri) then
    raise exception 'FAIL: dönem dışı iş faturaya girdi (069)';
  end if;
  if (select tutar from toplu_faturalar where id = v_fatura69) is distinct from 3710.00
     or (select adet from toplu_faturalar where id = v_fatura69) is distinct from 2 then
    raise exception 'FAIL: toplu fatura tutar/adet yanlış (069)';
  end if;

  -- (g) aynı dönemde faturalanacak iş kalmadıysa ikinci fatura reddedilir; aynı numara reddedilir
  perform pg_temp.login(u_muhasebe);
  begin
    perform toplu_fatura_kes(v_cari69, '2026-01-05', '2026-01-11', 'RLS-FTR-2', '2026-01-12', 20);
    raise exception 'FAIL: boş dönem için fatura kesildi (069)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.logout();
  perform pg_temp.login(u_yonetici);
  begin
    perform toplu_fatura_kes(v_cari69, '2026-01-12', '2026-01-18', 'rls-ftr-1', '2026-01-19', 20);
    raise exception 'FAIL: aynı fatura numarası ikinci kez kullanıldı (069)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  -- (h) toplu fatura iptali kayıtları faturasız hâle döndürür
  perform toplu_fatura_iptal(v_fatura69);
  perform pg_temp.logout();
  if exists (select 1 from kayitlar where toplu_fatura_id = v_fatura69 or fatura_no = 'RLS-FTR-1') then
    raise exception 'FAIL: toplu fatura iptali kayıtları temizlemedi (069)';
  end if;
  if exists (select 1 from toplu_faturalar where id = v_fatura69) then
    raise exception 'FAIL: iptal edilen toplu fatura duruyor (069)';
  end if;

  -- (i) Personel toplu faturaları göremez, kesemez
  perform pg_temp.login(u_personel);
  select count(*) into n from toplu_faturalar;
  if n <> 0 then raise exception 'FAIL: personel toplu faturaları görüyor (069)'; end if;
  begin
    perform toplu_fatura_kes(v_cari69, '2026-01-12', '2026-01-18', 'RLS-FTR-3', '2026-01-19', 20);
    raise exception 'FAIL: personel toplu fatura kesebildi (069)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.logout();

  raise notice 'PASS 48: harici aktarım (finans/otomasyon, vadeli, borçlu, bildirimsiz, tekrar güvenli, kimlik değişmez) + haftalık toplu fatura (dönem, tutar, tekil no, iptal) + vade günü (069)';

  -- ── PASS 49: web randevusu — anonim yalnızca sınırlı INSERT RPC'si, okuma yok, para yok (071) ──
  -- Site sunucusunun anahtarı (test değeri; canlı anahtar işlem geri alınınca geri gelir)
  delete from web_randevu_anahtar;
  insert into web_randevu_anahtar (anahtar_hash)
  values (encode(sha256(convert_to('rls-test-anahtar-071', 'UTF8')), 'hex'));

  -- (a) yetkiler: anon yalnızca oluşturma RPC'sini çağırabilir; tabloyu okuyamaz, diğer RPC'leri çağıramaz
  if has_table_privilege('anon', 'public.web_randevular', 'select')
     or has_table_privilege('anon', 'public.web_randevular', 'insert')
     or has_table_privilege('anon', 'public.web_randevu_anahtar', 'select')
     or has_table_privilege('authenticated', 'public.web_randevu_anahtar', 'select') then
    raise exception 'FAIL: anon/authenticated web randevu tablolarına doğrudan erişebiliyor (071)';
  end if;
  if not has_function_privilege('anon', 'public.web_randevu_olustur(text,text,text,text,text,text,text,date,text,text,boolean,text,jsonb)', 'execute') then
    raise exception 'FAIL: anon web randevusu oluşturamıyor (071)';
  end if;
  if has_function_privilege('anon', 'public.web_randevu_durum(uuid,text)', 'execute')
     or has_function_privilege('anon', 'public.web_randevu_kayda_donustur(uuid,text,uuid)', 'execute') then
    raise exception 'FAIL: anon randevu durumunu/dönüşümünü çağırabiliyor (071)';
  end if;

  -- (b) yanlış anahtar reddedilir (anon key tek başına yetmez — yalnızca site sunucusu yazar)
  perform pg_temp.anon();
  begin
    perform web_randevu_olustur(p_anahtar => 'yanlis', p_ip => '198.51.100.1', p_ad => 'Test Ziyaretçi',
      p_telefon => '0542 000 71 01', p_kvkk => true);
    raise exception 'FAIL: yanlış anahtarla randevu oluşturuldu (071)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  -- (c) KVKK onayı ve geçerli telefon şart
  begin
    perform web_randevu_olustur(p_anahtar => 'rls-test-anahtar-071', p_ip => '198.51.100.1', p_ad => 'Test Ziyaretçi',
      p_telefon => '0542 000 71 01', p_kvkk => false);
    raise exception 'FAIL: KVKK onayı olmadan randevu oluşturuldu (071)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  begin
    perform web_randevu_olustur(p_anahtar => 'rls-test-anahtar-071', p_ip => '198.51.100.1', p_ad => 'Test Ziyaretçi',
      p_telefon => '12345', p_kvkk => true);
    raise exception 'FAIL: geçersiz telefonla randevu oluşturuldu (071)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  -- (d) geçerli çağrı: SERVIS'e YENI randevu, telefon 5XXXXXXXXX biçiminde, kaynak süzülmüş
  select web_randevu_olustur(p_anahtar => 'rls-test-anahtar-071', p_ip => '198.51.100.1',
    p_ad => '  Test Ziyaretçi  ', p_telefon => '+90 (542) 000 71 01', p_plaka => '35 rls 071',
    p_arac => 'Fiat Egea 2019', p_paket => 'FIRST CLASS', p_tarih => istanbul_today() + 1, p_saat => '10:30',
    p_not => 'Öğleden önce', p_kvkk => true,
    p_kaynak => '{"gclid":"TEST-GCLID","utm_source":"google","kotu_alan":"x"}'::jsonb) into v_sonuc71;
  perform pg_temp.logout();
  if coalesce((v_sonuc71->>'ok')::boolean, false) is not true then
    raise exception 'FAIL: web randevusu sonucu beklenmedik: % (071)', v_sonuc71;
  end if;
  if v_sonuc71 ? 'id' then
    raise exception 'FAIL: anonim çağrıya kayıt kimliği döndü (071)';
  end if;
  select id into v_randevu71 from web_randevular
  where telefon = '5420007101' and business_id = v_servis and durum = 'YENI'
    and ad_soyad = 'Test Ziyaretçi' and plaka = '35 RLS 071' and kayit_id is null and kvkk_onay_at is not null;
  if v_randevu71 is null then raise exception 'FAIL: web randevusu SERVIS''e YENI olarak düşmedi (071)'; end if;
  if (select kaynak from web_randevular where id = v_randevu71) <> '{"gclid":"TEST-GCLID","utm_source":"google"}'::jsonb then
    raise exception 'FAIL: randevu kaynağı süzülmedi (071)';
  end if;
  if (select ip_hash from web_randevular where id = v_randevu71) is null
     or (select ip_hash from web_randevular where id = v_randevu71) like '%198.51%' then
    raise exception 'FAIL: IP ham saklandı ya da hiç saklanmadı (071)';
  end if;
  if not exists (select 1 from notifications where profile_id = u_personel and type = 'KAYIT' and link = '/randevular') then
    raise exception 'FAIL: SERVIS personeline web randevusu bildirimi gitmedi (071)';
  end if;

  -- (e) bal tuzağı dolu → bot "başarılı" görür, kayıt açılmaz
  perform pg_temp.anon();
  select web_randevu_olustur(p_anahtar => 'rls-test-anahtar-071', p_ip => '198.51.100.2', p_ad => 'Bot',
    p_telefon => '0542 000 71 02', p_kvkk => true, p_tuzak => 'http://spam') into v_sonuc71;
  perform pg_temp.logout();
  if coalesce((v_sonuc71->>'ok')::boolean, false) is not true
     or exists (select 1 from web_randevular where telefon = '5420007102') then
    raise exception 'FAIL: bal tuzağı çalışmadı (071)';
  end if;

  -- (f) hız sınırı: aynı telefon 24 saatte en fazla 2; aynı IP saatte en fazla 5
  perform pg_temp.anon();
  perform web_randevu_olustur(p_anahtar => 'rls-test-anahtar-071', p_ip => '198.51.100.3', p_ad => 'Test Ziyaretçi',
    p_telefon => '05420007101', p_kvkk => true);
  begin
    perform web_randevu_olustur(p_anahtar => 'rls-test-anahtar-071', p_ip => '198.51.100.4', p_ad => 'Test Ziyaretçi',
      p_telefon => '5420007101', p_kvkk => true);
    raise exception 'FAIL: aynı telefondan 3. randevu kabul edildi (071)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  for i in 1..5 loop
    perform web_randevu_olustur(p_anahtar => 'rls-test-anahtar-071', p_ip => '198.51.100.9', p_ad => 'IP Test',
      p_telefon => '054200072' || lpad(i::text, 2, '0'), p_kvkk => true);
  end loop;
  begin
    perform web_randevu_olustur(p_anahtar => 'rls-test-anahtar-071', p_ip => '198.51.100.9', p_ad => 'IP Test',
      p_telefon => '05420007299', p_kvkk => true);
    raise exception 'FAIL: aynı IP''den saatte 6. randevu kabul edildi (071)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.logout();

  -- (g) genel sınır: son bir saatte 30 randevu varsa yenisi reddedilir
  insert into web_randevular (business_id, ad_soyad, telefon, kvkk_onay_at, ip_hash)
  select v_servis, 'Toplu ' || g, '54200073' || lpad(g::text, 2, '0'), now(), 'test'
  from generate_series(1, 30) g;
  perform pg_temp.anon();
  begin
    perform web_randevu_olustur(p_anahtar => 'rls-test-anahtar-071', p_ip => '198.51.100.50', p_ad => 'Genel Test',
      p_telefon => '05420007400', p_kvkk => true);
    raise exception 'FAIL: genel saatlik sınır aşıldığında randevu kabul edildi (071)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  -- anon tabloyu okuyamaz
  begin
    select count(*) into n from web_randevular;
    raise exception 'FAIL: anon web randevularını okudu (071)';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.logout();
  delete from web_randevular where ip_hash = 'test';

  -- (h) görünürlük: SERVIS personeli görür; bekleyen kullanıcı görmez; doğrudan yazamaz
  perform pg_temp.login(u_pending);
  select count(*) into n from web_randevular;
  if n <> 0 then raise exception 'FAIL: bekleyen kullanıcı web randevularını görüyor (071)'; end if;
  perform pg_temp.logout();
  perform pg_temp.login(u_personel);
  select count(*) into n from web_randevular where id = v_randevu71;
  if n <> 1 then raise exception 'FAIL: SERVIS personeli web randevusunu görmüyor (071)'; end if;
  begin
    update web_randevular set durum = 'IPTAL' where id = v_randevu71;
    raise exception 'FAIL: personel randevuyu doğrudan güncelledi (071)';
  exception when insufficient_privilege then null;
  end;

  -- (i) durum RPC'si: ARANDI geçer, geçersiz durum ve GELDI elle verilemez
  perform web_randevu_durum(v_randevu71, 'ARANDI');
  begin
    perform web_randevu_durum(v_randevu71, 'GELDI');
    raise exception 'FAIL: GELDI durumu dönüşümsüz verildi (071)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  -- (j) kayda dönüştür: AKTIF kayıt (personelin), randevu GELDI + bağlı; ikinci kez dönüşmez; para yok
  select web_randevu_kayda_donustur(v_randevu71, '35 RLS 071', v_paket) into v_kayit71;
  begin
    perform web_randevu_kayda_donustur(v_randevu71, '35 RLS 071', v_paket);
    raise exception 'FAIL: randevu ikinci kez kayda dönüştü (071)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.logout();
  if not exists (select 1 from kayitlar where id = v_kayit71 and business_id = v_servis and durum = 'AKTIF'
                 and created_by = u_personel and plaka = '35 RLS 071' and musteri_adi = 'Test Ziyaretçi'
                 and musteri_tel = '5420007101' and paket_id = v_paket and tutar is null) then
    raise exception 'FAIL: dönüştürülen kayıt beklenen alanlarla doğmadı (071)';
  end if;
  if not exists (select 1 from web_randevular where id = v_randevu71 and durum = 'GELDI' and kayit_id = v_kayit71) then
    raise exception 'FAIL: randevu GELDI/bağlı olmadı (071)';
  end if;
  if exists (select 1 from islemler where kayit_id = v_kayit71)
     or exists (select 1 from cari_hareketler where kayit_id = v_kayit71) then
    raise exception 'FAIL: web randevusu/dönüşüm para kaydı doğurdu (071)';
  end if;

  -- (k) başka işletmenin paketi kullanılamaz; GALERI'ye erişimi olmayan dönüştüremez
  perform pg_temp.anon();
  perform web_randevu_olustur(p_anahtar => 'rls-test-anahtar-071', p_ip => '198.51.100.60', p_ad => 'İkinci Ziyaretçi',
    p_telefon => '05420007501', p_kvkk => true);
  perform pg_temp.logout();
  select id into v_randevu71 from web_randevular where telefon = '5420007501';
  perform pg_temp.login(u_pending);
  begin
    perform web_randevu_kayda_donustur(v_randevu71, '35 RLS 072', null);
    raise exception 'FAIL: bekleyen kullanıcı randevuyu dönüştürdü (071)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  begin
    perform web_randevu_durum(v_randevu71, 'IPTAL');
    raise exception 'FAIL: bekleyen kullanıcı randevu durumunu değiştirdi (071)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.logout();

  raise notice 'PASS 49: web randevusu — anon yalnızca anahtarlı oluşturma RPC''si, okuma yok; KVKK/telefon doğrulama, bal tuzağı, telefon/IP/genel hız sınırı; personel görür, durum ve kayda dönüştürme RPC''de, para kaydı yok (071)';

  -- ── PASS 50: cari iş başı ücreti (072) — finans yazar, personel yazamaz, ≤0 reddedilir ──
  update cari_isletmeler set birim_tutar = 2100.00 where id = v_cari69;
  if (select birim_tutar from cari_isletmeler where id = v_cari69) <> 2100.00 then
    raise exception 'FAIL: birim_tutar yazılamadı (072)';
  end if;
  begin
    update cari_isletmeler set birim_tutar = 0 where id = v_cari69;
    raise exception 'FAIL: sıfır birim_tutar kabul edildi (072)';
  exception when check_violation then null;
  end;
  perform pg_temp.login(u_personel);
  update cari_isletmeler set birim_tutar = 1.00 where id = v_cari69;
  perform pg_temp.logout();
  if (select birim_tutar from cari_isletmeler where id = v_cari69) <> 2100.00 then
    raise exception 'FAIL: personel birim_tutar değiştirebildi (072)';
  end if;
  update cari_isletmeler set birim_tutar = null where id = v_cari69;

  raise notice 'PASS 50: cari iş başı ücreti — yazılır/silinir, ≤0 reddedilir, personel değiştiremez (072)';

  -- ── PASS 51: şikayet / itiraz kaydı (073) — personel açar, yalnızca finans kapatır, süre 3 gün ──
  -- (c) bölümü personele GALERI erişimi verdi; kapsam testi için geri al
  delete from business_members where profile_id = u_personel and business_id = v_galeri;
  perform pg_temp.login(u_personel);
  insert into sikayetler (business_id, kayit_id, kanal, konu)
  values (v_servis, v_kayit, 'TELEFON', 'Dyno testi yapılmadı diyor') returning id into v_sikayet;
  if (select durum from sikayetler where id = v_sikayet) <> 'ACIK'
     or (select son_tarih from sikayetler where id = v_sikayet) <> public.istanbul_today() + 3
     or (select created_by from sikayetler where id = v_sikayet) <> u_personel then
    raise exception 'FAIL: şikayet varsayılanları yanlış (073)';
  end if;
  -- personel kapatamaz (RLS: güncelleme yalnızca finans)
  update sikayetler set durum = 'COZULDU', cozum = 'x' where id = v_sikayet;
  if (select durum from sikayetler where id = v_sikayet) <> 'ACIK' then
    raise exception 'FAIL: personel şikayeti kapatabildi (073)';
  end if;
  -- erişemediği işletmeye açamaz
  begin
    insert into sikayetler (business_id, kanal, konu) values (v_galeri, 'TELEFON', 'x');
    raise exception 'FAIL: personel erişemediği işletmeye şikayet açtı (073)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  -- boş konu reddedilir
  begin
    insert into sikayetler (business_id, kanal, konu) values (v_servis, 'TELEFON', '   ');
    raise exception 'FAIL: boş konulu şikayet kabul edildi (073)';
  exception when check_violation then null;
  end;
  perform pg_temp.logout();

  -- muhasebe kapatır; çözüm notu zorunlu, kapanış zamanı damgalanır
  perform pg_temp.login(u_muhasebe);
  begin
    update sikayetler set durum = 'COZULDU' where id = v_sikayet;
    raise exception 'FAIL: çözüm notu olmadan kapatıldı (073)';
  exception when check_violation then null;
  end;
  update sikayetler set durum = 'COZULDU', cozum = 'Dyno çıktısı müşteriye gönderildi' where id = v_sikayet;
  if (select cozuldu_at from sikayetler where id = v_sikayet) is null then
    raise exception 'FAIL: kapanış zamanı damgalanmadı (073)';
  end if;
  perform pg_temp.logout();

  -- anon hiçbir şey göremez
  if has_table_privilege('anon', 'public.sikayetler', 'select') then
    raise exception 'FAIL: anon şikayetleri okuyabiliyor (073)';
  end if;

  raise notice 'PASS 51: şikayet kaydı — personel açar, finans kapatır (çözüm notu zorunlu), 3 gün süre, işletme kapsamı, anon yok (073)';
  -- ── PASS 52: şirket evrakları (074) — yalnızca finans görür/ekler, Yönetici siler, bucket özel ──
  select count(*) into n from sirketler where kod in ('PGA', 'ILME', 'PLT');
  if n <> 3 then
    raise exception 'FAIL: PGA/ILME/PLT şirketleri yok (074), bulunan %', n;
  end if;
  select id into v_sirket73 from sirketler where kod = 'PGA';
  if not exists (select 1 from storage.buckets where id = 'sirket-evraklari' and public = false) then
    raise exception 'FAIL: sirket-evraklari bucket''ı yok ya da herkese açık (074)';
  end if;

  -- Yönetici ekler
  perform pg_temp.login(u_yonetici);
  insert into sirket_evraklari (sirket_id, tur, baslik, storage_path, dosya_adi, mime_type, boyut)
  values (v_sirket73, 'VEKALETNAME', 'RLS Test Vekâlet', v_sirket73::text || '/rls-test-073.pdf',
          'vekalet.pdf', 'application/pdf', 1000)
  returning id into v_evrak73;
  if (select created_by from sirket_evraklari where id = v_evrak73) <> u_yonetici then
    raise exception 'FAIL: created_by oturum sahibi değil (074)';
  end if;
  -- tür ve yol kısıtları
  begin
    insert into sirket_evraklari (sirket_id, tur, baslik, storage_path, dosya_adi, mime_type, boyut)
    values (v_sirket73, 'UYDURMA', 'x', v_sirket73::text || '/rls-x1.pdf', 'x.pdf', 'application/pdf', 10);
    raise exception 'FAIL: geçersiz evrak türü kabul edildi (074)';
  exception when check_violation then null;
  end;
  begin
    insert into sirket_evraklari (sirket_id, tur, baslik, storage_path, dosya_adi, mime_type, boyut)
    values (v_sirket73, 'DIGER', 'x', 'baska-klasor/rls-x2.pdf', 'x.pdf', 'application/pdf', 10);
    raise exception 'FAIL: şirket klasörü dışındaki yol kabul edildi (074)';
  exception when check_violation then null;
  end;
  begin
    insert into sirket_evraklari (sirket_id, tur, baslik, storage_path, dosya_adi, mime_type, boyut)
    values (v_sirket73, 'DIGER', 'x', v_sirket73::text || '/rls-x3.exe', 'x.exe', 'application/x-msdownload', 10);
    raise exception 'FAIL: PDF/JPG/PNG dışı dosya türü kabul edildi (074)';
  exception when check_violation then null;
  end;
  update sirketler set unvan = 'PGA RLS Test Unvan' where id = v_sirket73;
  if (select unvan from sirketler where id = v_sirket73) <> 'PGA RLS Test Unvan' then
    raise exception 'FAIL: Yönetici şirket unvanını değiştiremedi (074)';
  end if;
  perform pg_temp.logout();

  -- Muhasebe (işletmeden bağımsız) görür ve ekler, silemez, unvan değiştiremez
  perform pg_temp.login(u_muhasebe);
  if (select count(*) from sirketler) < 3 or not exists (select 1 from sirket_evraklari where id = v_evrak73) then
    raise exception 'FAIL: Muhasebe şirket evraklarını göremedi (074)';
  end if;
  insert into sirket_evraklari (sirket_id, tur, baslik, storage_path, dosya_adi, mime_type, boyut)
  values (v_sirket73, 'VERGI_LEVHASI', 'RLS Test Levha', v_sirket73::text || '/rls-test-073b.pdf',
          'levha.pdf', 'application/pdf', 500);
  delete from sirket_evraklari where id = v_evrak73;
  update sirketler set unvan = 'Muhasebe Değiştirdi' where id = v_sirket73;
  perform pg_temp.logout();
  if not exists (select 1 from sirket_evraklari where id = v_evrak73) then
    raise exception 'FAIL: Muhasebe evrak silebildi (074)';
  end if;
  if (select unvan from sirketler where id = v_sirket73) <> 'PGA RLS Test Unvan' then
    raise exception 'FAIL: Muhasebe şirket unvanını değiştirebildi (074)';
  end if;

  -- Personel ve bekleyen kullanıcı hiçbir şey görmez, ekleyemez
  perform pg_temp.login(u_personel);
  if exists (select 1 from sirketler) or exists (select 1 from sirket_evraklari) then
    raise exception 'FAIL: Personel şirket/evrak görebildi (074)';
  end if;
  begin
    insert into sirket_evraklari (sirket_id, tur, baslik, storage_path, dosya_adi, mime_type, boyut)
    values (v_sirket73, 'DIGER', 'x', v_sirket73::text || '/rls-x4.pdf', 'x.pdf', 'application/pdf', 10);
    raise exception 'FAIL: Personel evrak ekleyebildi (074)';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.logout();
  perform pg_temp.login(u_pending);
  if exists (select 1 from sirketler) or exists (select 1 from sirket_evraklari) then
    raise exception 'FAIL: bekleyen kullanıcı şirket/evrak görebildi (074)';
  end if;
  perform pg_temp.logout();

  -- Depolama: dosyayı yalnızca finans görür; anon/personel göremez, personel yükleyemez
  insert into storage.objects (bucket_id, name) values ('sirket-evraklari', v_sirket73::text || '/rls-test-073.pdf');
  perform pg_temp.login(u_personel);
  if exists (select 1 from storage.objects where bucket_id = 'sirket-evraklari') then
    raise exception 'FAIL: Personel evrak dosyasını görebildi (074)';
  end if;
  begin
    insert into storage.objects (bucket_id, name) values ('sirket-evraklari', v_sirket73::text || '/rls-x5.pdf');
    raise exception 'FAIL: Personel evrak dosyası yükleyebildi (074)';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.logout();
  perform pg_temp.anon();
  if exists (select 1 from storage.objects where bucket_id = 'sirket-evraklari') then
    raise exception 'FAIL: anonim kullanıcı evrak dosyasını görebildi (074)';
  end if;
  perform pg_temp.logout();
  perform pg_temp.login(u_muhasebe);
  if not exists (select 1 from storage.objects where bucket_id = 'sirket-evraklari'
                 and name = v_sirket73::text || '/rls-test-073.pdf') then
    raise exception 'FAIL: Muhasebe evrak dosyasını göremedi (074)';
  end if;
  begin
    insert into storage.objects (bucket_id, name) values ('sirket-evraklari', 'olmayan-sirket/rls-x6.pdf');
    raise exception 'FAIL: şirket klasörü dışına dosya yüklenebildi (074)';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.logout();

  -- Yönetici siler
  perform pg_temp.login(u_yonetici);
  delete from sirket_evraklari where id = v_evrak73;
  perform pg_temp.logout();
  if exists (select 1 from sirket_evraklari where id = v_evrak73) then
    raise exception 'FAIL: Yönetici evrak silemedi (074)';
  end if;

  raise notice 'PASS 52: şirket evrakları — PGA/ILME/PLT, finans görür/ekler, yalnızca Yönetici siler ve unvan değiştirir, personel/bekleyen/anon hiçbir şey görmez, tür/yol/dosya türü kısıtlı, bucket özel (074)';


  -- ── PASS 53: belge takibi (075) — TSE, sigorta, yetki belgesi türleri; geçerlilik bitişi tarih sırası ──
  perform pg_temp.login(u_muhasebe);
  insert into sirket_evraklari (sirket_id, tur, baslik, belge_tarihi, gecerlilik_bitis, storage_path, dosya_adi, mime_type, boyut)
  values (v_sirket73, 'TSE_HYB', 'RLS TSE HYB', '2026-01-01', '2027-01-01', v_sirket73::text || '/rls-test-075a.pdf', 'tse.pdf', 'application/pdf', 100),
         (v_sirket73, 'SIGORTA', 'RLS Mesleki Sorumluluk', '2026-01-01', '2027-01-01', v_sirket73::text || '/rls-test-075b.pdf', 'sigorta.pdf', 'application/pdf', 100),
         (v_sirket73, 'YETKI_BELGESI', 'RLS Yetki Belgesi', null, null, v_sirket73::text || '/rls-test-075c.pdf', 'yetki.pdf', 'application/pdf', 100);
  if (select count(*) from sirket_evraklari where baslik like 'RLS %' and tur in ('TSE_HYB', 'SIGORTA', 'YETKI_BELGESI')) <> 3 then
    raise exception 'FAIL: yeni belge türleri eklenemedi (075)';
  end if;
  -- bitiş, belge tarihinden önce olamaz
  begin
    insert into sirket_evraklari (sirket_id, tur, baslik, belge_tarihi, gecerlilik_bitis, storage_path, dosya_adi, mime_type, boyut)
    values (v_sirket73, 'SIGORTA', 'x', '2026-06-01', '2026-05-01', v_sirket73::text || '/rls-x75.pdf', 'x.pdf', 'application/pdf', 10);
    raise exception 'FAIL: belge tarihinden önceki bitiş kabul edildi (075)';
  exception when check_violation then null;
  end;
  perform pg_temp.logout();
  -- personel yine hiçbirini görmez
  perform pg_temp.login(u_personel);
  if exists (select 1 from sirket_evraklari where tur in ('TSE_HYB', 'SIGORTA', 'YETKI_BELGESI')) then
    raise exception 'FAIL: personel belge takibi evrakını görebildi (075)';
  end if;
  perform pg_temp.logout();

  raise notice 'PASS 53: belge takibi — TSE/sigorta/yetki belgesi türleri, bitiş ≥ belge tarihi, personel görmez (075)';


  -- ── PASS 54: potansiyel cari (076) — yalnızca finans görür/yazar, personel/anon hiçbir şey ──
  perform pg_temp.login(u_muhasebe);
  insert into potansiyel_cariler (business_id, ad, tur, yetkili, telefon, sonraki_adim, sonraki_tarih)
  values (v_servis, 'RLS Test Galeri', 'GALERI', 'Ali Bey', '05320000000', 'Fiyat teklifi götür', public.istanbul_today() + 2)
  returning id into v_aday76;
  if (select durum from potansiyel_cariler where id = v_aday76) <> 'YENI'
     or (select created_by from potansiyel_cariler where id = v_aday76) <> u_muhasebe then
    raise exception 'FAIL: potansiyel cari varsayılanları yanlış (076)';
  end if;
  update potansiyel_cariler set durum = 'TEKLIF', son_gorusme = public.istanbul_today() where id = v_aday76;
  if (select durum from potansiyel_cariler where id = v_aday76) <> 'TEKLIF'
     or (select updated_at from potansiyel_cariler where id = v_aday76) is null then
    raise exception 'FAIL: muhasebe potansiyel cariyi güncelleyemedi (076)';
  end if;
  begin
    insert into potansiyel_cariler (business_id, ad, tur) values (v_servis, 'x', 'UYDURMA');
    raise exception 'FAIL: geçersiz tür kabul edildi (076)';
  exception when check_violation then null;
  end;
  begin
    insert into potansiyel_cariler (business_id, ad, tur) values (v_servis, '  ', 'FILO');
    raise exception 'FAIL: boş ad kabul edildi (076)';
  exception when check_violation then null;
  end;
  perform pg_temp.logout();

  perform pg_temp.login(u_personel);
  if exists (select 1 from potansiyel_cariler) then
    raise exception 'FAIL: personel potansiyel carileri görebildi (076)';
  end if;
  begin
    insert into potansiyel_cariler (business_id, ad, tur) values (v_servis, 'Personel', 'FILO');
    raise exception 'FAIL: personel potansiyel cari ekleyebildi (076)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.logout();
  if has_table_privilege('anon', 'public.potansiyel_cariler', 'select') then
    raise exception 'FAIL: anon potansiyel carileri okuyabiliyor (076)';
  end if;

  perform pg_temp.login(u_muhasebe);
  delete from potansiyel_cariler where id = v_aday76;
  perform pg_temp.logout();
  if exists (select 1 from potansiyel_cariler where id = v_aday76) then
    raise exception 'FAIL: finans potansiyel cariyi silemedi (076)';
  end if;

  raise notice 'PASS 54: potansiyel cari — finans ekler/günceller/siler, tür/ad kısıtlı, personel ve anon görmez (076)';

  -- ── PASS 55: cari hareketinde araç marka/model (077) — finans düzeltir, para alanları kıpırdamaz ──
  perform pg_temp.login(u_muhasebe);
  insert into cari_isletmeler (business_id, name) values (v_servis, 'RLS Araç Cari 077') returning id into v_cari77;
  insert into cari_hareketler (cari_isletme_id, tur, tutar, note, created_by, marka, model)
  values (v_cari77, 'GELIR', 4000, '35RLS077', u_muhasebe, 'Honda', 'Civic') returning id into v_har77;
  perform set_cari_hareket_arac(v_har77, '  Fiat ', 'Egea');
  if not exists (select 1 from cari_hareketler where id = v_har77 and marka = 'Fiat' and model = 'Egea'
                 and tutar = 4000 and note = '35RLS077' and tur = 'GELIR' and kasa_durumu = 'YOK') then
    raise exception 'FAIL: cari hareket marka/model güncellenmedi ya da başka alan değişti (077)';
  end if;
  -- boş gönderilirse alan temizlenir
  perform set_cari_hareket_arac(v_har77, '', null);
  if not exists (select 1 from cari_hareketler where id = v_har77 and marka is null and model is null) then
    raise exception 'FAIL: marka/model temizlenemedi (077)';
  end if;
  begin
    perform set_cari_hareket_arac(v_har77, repeat('x', 41), '');
    raise exception 'FAIL: 40 karakterden uzun marka kabul edildi (077)';
  exception when check_violation then null;
  end;
  -- istemci hâlâ doğrudan güncelleyemez (tutar/durum kilidi)
  update cari_hareketler set tutar = 1 where id = v_har77;
  if (select tutar from cari_hareketler where id = v_har77) <> 4000 then
    raise exception 'FAIL: cari hareket doğrudan güncellenebildi (077)';
  end if;
  perform pg_temp.logout();
  perform pg_temp.login(u_personel);
  begin
    perform set_cari_hareket_arac(v_har77, 'Personel', '');
    raise exception 'FAIL: personel cari aracını düzenleyebildi (077)';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.logout();
  if has_function_privilege('anon', 'public.set_cari_hareket_arac(uuid, text, text)', 'execute') then
    raise exception 'FAIL: anon set_cari_hareket_arac çağırabiliyor (077)';
  end if;

  raise notice 'PASS 55: cari hareketi marka/model — finans yazar/temizler, para alanları sabit, personel ve anon yazamaz (077)';

  raise notice '';
  raise notice '=== ALL TESTS PASSED (rolling back — no test data persists) ===';
end;
$$;

rollback;
