-- Decisión del dueño (02-dic-2026): un margen fijo de 20 min no es
-- equitativo para viajes largos (1h30, 2h o más) -- el margen ahora escala
-- con la duración declarada del viaje (departure_time -> arrival_time,
-- obligatoria desde hoy al publicar):
--   margen = 33% de la duración, con piso de 20 min y techo de 45 min.
-- Ejemplos: 20-60 min de viaje -> 20 min (piso); 1h30 -> ~30 min;
-- 2h -> ~40 min; 3h o más -> 45 min (techo).
-- Rutas viejas sin arrival_time (antes de hoy, cuando era opcional) caen en
-- el piso de 20 min automáticamente (duración tratada como 0).
CREATE OR REPLACE FUNCTION public.close_expired_routes()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  b record;
  v_closed integer := 0;
BEGIN
  FOR r IN SELECT id, driver_id FROM public.routes
           WHERE status = 'scheduled'
             AND departure_time < public.now_bogota() - GREATEST(
               INTERVAL '20 minutes',
               LEAST(
                 COALESCE(arrival_time - departure_time, INTERVAL '0') * 0.33,
                 INTERVAL '45 minutes'
               )
             )
           FOR UPDATE LOOP
    UPDATE public.routes SET status = 'cancelled', updated_at = NOW() WHERE id = r.id;

    FOR b IN SELECT id, passenger_id FROM public.bookings
             WHERE route_id = r.id AND booking_status IN ('pending', 'confirmed') LOOP
      UPDATE public.bookings
      SET booking_status = 'cancelled',
          cancelled_at = NOW(),
          cancellation_reason = 'La ruta no inició',
          updated_at = NOW()
      WHERE id = b.id;

      PERFORM public.notify_user(
        b.passenger_id, 'trip_update', 'Viaje cerrado',
        'El conductor no inició el viaje a tiempo.', jsonb_build_object('route_id', r.id)
      );
    END LOOP;

    v_closed := v_closed + 1;
  END LOOP;

  RETURN v_closed;
END;
$$;
