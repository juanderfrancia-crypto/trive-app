-- Coordenadas exactas del punto de salida/llegada guardadas en la PLANTILLA
-- de ruta frecuente (route_templates) -- sin esto, cada vez que el
-- conductor publicaba desde una ruta frecuente, perdía la precisión del
-- mapa que ya habia elegido una vez y tenia que confiar de nuevo en
-- adivinar el texto (o de plano no se calculaba ningun mapa, ver abajo).
--
-- Nullable: si la plantilla se creó solo con texto libre (sin usar el
-- selector de mapa), quedan en NULL y el cálculo cae al mismo camino de
-- geocodeBounded de siempre -- nunca bloquea nada.

ALTER TABLE public.route_templates ADD COLUMN IF NOT EXISTS pickup_lat double precision;
ALTER TABLE public.route_templates ADD COLUMN IF NOT EXISTS pickup_lng double precision;
ALTER TABLE public.route_templates ADD COLUMN IF NOT EXISTS dropoff_lat double precision;
ALTER TABLE public.route_templates ADD COLUMN IF NOT EXISTS dropoff_lng double precision;
