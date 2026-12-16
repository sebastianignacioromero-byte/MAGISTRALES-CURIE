-- La app carga la lista de recetas SIN la columna `foto` (las fotos/PDF guardadas dentro de la
-- tabla pesan ~19 MB y se descargaban enteras en cada carga). Esta columna, calculada por la
-- base, dice si la receta tiene foto, para mostrar el 📎 sin descargarla; la foto se pide solo al
-- abrir la receta. Ejecutar una vez en Supabase > SQL Editor.
alter table public.recetas
  add column if not exists tiene_foto boolean generated always as (foto is not null) stored;
