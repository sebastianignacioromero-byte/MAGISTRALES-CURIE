-- Al eliminar una receta web desde la plataforma, la app borra también sus archivos del bucket
-- privado cotizaciones-web (son fotos de recetas: datos de salud que no deben quedar sin uso).
-- Ejecutar una vez en Supabase > SQL Editor (después de 20261216000000_cotizacion_web.sql).
drop policy if exists "borrar adjuntos cotizaciones web" on storage.objects;
create policy "borrar adjuntos cotizaciones web" on storage.objects
  for delete to authenticated using (bucket_id = 'cotizaciones-web');
