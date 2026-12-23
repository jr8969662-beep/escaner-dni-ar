-- =====================================================================
--  REGISTRO DNI · base de datos con usuarios (Supabase)
--  Pegar TODO esto en Supabase → SQL Editor → Run. Se hace una sola vez.
-- =====================================================================

-- 1) Personal: un perfil por cada usuario que ingresa
create table if not exists public.perfiles (
  id      uuid primary key references auth.users(id) on delete cascade,
  usuario text unique not null,
  nombre  text not null default '',
  rol     text not null default 'agente' check (rol in ('agente','admin')),
  activo  boolean not null default true,
  creado  timestamptz not null default now()
);

-- 2) Lecturas: cada DNI escaneado, con el usuario que lo escaneó
create table if not exists public.lecturas (
  usuario_id   uuid not null default auth.uid() references public.perfiles(id),
  id           text not null,
  fecha        timestamptz not null,
  aparato      text,
  dni          text,
  datos        jsonb not null default '{}'::jsonb,
  foto_frente  text,
  foto_reverso text,
  creado       timestamptz not null default now(),
  primary key (usuario_id, id)
);
create index if not exists lecturas_fecha_idx on public.lecturas (fecha desc);
create index if not exists lecturas_dni_idx   on public.lecturas (dni);

-- 3) Funciones de ayuda para los permisos
create or replace function public.es_activo() returns boolean
language sql security definer stable set search_path = public as
$$ select exists (select 1 from perfiles where id = auth.uid() and activo) $$;

create or replace function public.es_admin() returns boolean
language sql security definer stable set search_path = public as
$$ select exists (select 1 from perfiles where id = auth.uid() and activo and rol = 'admin') $$;

-- 4) Cuando el jefe crea un usuario, se crea solo su perfil
create or replace function public.nuevo_usuario() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  insert into perfiles (id, usuario, nombre)
  values (new.id, split_part(new.email, '@', 1),
          coalesce(nullif(new.raw_user_meta_data->>'nombre',''), split_part(new.email, '@', 1)));
  return new;
end $$;
drop trigger if exists al_crear_usuario on auth.users;
create trigger al_crear_usuario after insert on auth.users
  for each row execute function public.nuevo_usuario();

-- 5) PERMISOS: cada uno ve solo lo suyo; el jefe (admin) ve todo
alter table public.perfiles enable row level security;
alter table public.lecturas enable row level security;

drop policy if exists perfiles_ver    on public.perfiles;
drop policy if exists perfiles_editar on public.perfiles;
create policy perfiles_ver    on public.perfiles for select to authenticated using (id = auth.uid() or public.es_admin());
create policy perfiles_editar on public.perfiles for update to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists lecturas_ver     on public.lecturas;
drop policy if exists lecturas_cargar  on public.lecturas;
drop policy if exists lecturas_editar  on public.lecturas;
drop policy if exists lecturas_borrar  on public.lecturas;
create policy lecturas_ver    on public.lecturas for select to authenticated using (public.es_activo() and (usuario_id = auth.uid() or public.es_admin()));
create policy lecturas_cargar on public.lecturas for insert to authenticated with check (public.es_activo() and usuario_id = auth.uid());
create policy lecturas_editar on public.lecturas for update to authenticated using (public.es_activo() and usuario_id = auth.uid()) with check (usuario_id = auth.uid());
create policy lecturas_borrar on public.lecturas for delete to authenticated using (public.es_activo() and (usuario_id = auth.uid() or public.es_admin()));

-- 6) Fotos: carpeta privada, una subcarpeta por usuario
insert into storage.buckets (id, name, public) values ('fotos', 'fotos', false) on conflict (id) do nothing;

drop policy if exists fotos_subir  on storage.objects;
drop policy if exists fotos_ver    on storage.objects;
drop policy if exists fotos_editar on storage.objects;
drop policy if exists fotos_borrar on storage.objects;
create policy fotos_subir  on storage.objects for insert to authenticated with check (bucket_id = 'fotos' and public.es_activo() and (storage.foldername(name))[1] = auth.uid()::text);
create policy fotos_editar on storage.objects for update to authenticated using (bucket_id = 'fotos' and public.es_activo() and (storage.foldername(name))[1] = auth.uid()::text);
create policy fotos_ver    on storage.objects for select to authenticated using (bucket_id = 'fotos' and public.es_activo() and ((storage.foldername(name))[1] = auth.uid()::text or public.es_admin()));
create policy fotos_borrar on storage.objects for delete to authenticated using (bucket_id = 'fotos' and public.es_activo() and ((storage.foldername(name))[1] = auth.uid()::text or public.es_admin()));

-- =====================================================================
--  DESPUÉS de crear tu usuario de jefe (Authentication → Users → Add user),
--  ejecutá esto cambiando 'jefe' por el nombre de usuario que creaste:
--
--    update public.perfiles set rol = 'admin' where usuario = 'jefe';
-- =====================================================================
