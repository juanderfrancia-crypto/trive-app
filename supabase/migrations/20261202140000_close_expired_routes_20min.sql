-- Decisión del dueño (02-dic-2026): 60 minutos de gracia era demasiado para
-- las rutas que maneja Trive (muchas de 20-45 min, incluso 1h) -- esperar
-- una hora completa después de la salida para cerrar un viaje que nunca
-- inició era más que el viaje mismo. Se baja a 20 minutos: cubre un retraso
-- normal de tráfico/recogida sin ser desproporcionado. El cron sigue
-- corriendo cada 5 min, así que en la práctica cierra entre los 20 y 25 min.
--
-- Mismo cuerpo vigente (20261008130000_route_fee_refunds.sql), solo cambia
-- el intervalo.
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
             AND departure_time < public.now_bogota() - INTERVAL '20 minutes'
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
