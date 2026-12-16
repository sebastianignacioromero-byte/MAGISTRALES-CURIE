-- Solicitudes de cotización que llegan desde el formulario de farmaciascurie.cl
-- (función recibir-cotizacion-web). Ejecutar una vez en Supabase > SQL Editor.

-- 1) Datos extra en la receta: RUT, correo, origen y archivos adjuntos (rutas en Storage).
alter table public.recetas
  add column if not exists rut text,
  add column if not exists correo text,
  add column if not exists origen text,      -- 'web' cuando viene del formulario de la tienda
  add column if not exists adjuntos jsonb,   -- [{ruta, nombre, tipo, tamano}]
  add column if not exists ip_hash text;     -- huella (SHA-256 con sal secreta) de la IP, solo para el límite anti-spam

-- 2) Bucket PRIVADO para los adjuntos (son datos de salud: nunca público).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'cotizaciones-web', 'cotizaciones-web', false, 8388608,
  array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf']
)
on conflict (id) do nothing;

-- 3) La función sube con la service role (no pasa por RLS). Los usuarios con sesión en la
--    plataforma solo pueden leer los archivos (la app pide enlaces firmados de 10 minutos).
drop policy if exists "leer adjuntos cotizaciones web" on storage.objects;
create policy "leer adjuntos cotizaciones web" on storage.objects
  for select to authenticated using (bucket_id = 'cotizaciones-web');

-- 4) Para el límite de solicitudes por correo/teléfono (anti-spam) de la función.
create index if not exists recetas_origen_web_reciente
  on public.recetas (created_at desc) where origen = 'web';
create index if not exists recetas_origen_web_ip
  on public.recetas (ip_hash, created_at desc) where origen = 'web';
