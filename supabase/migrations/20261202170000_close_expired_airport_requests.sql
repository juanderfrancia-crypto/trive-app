-- Las solicitudes de viaje personalizado (aeropuerto u otro destino) nunca
-- se cerraban solas: close_expired_routes() (corre cada 5 min via cron) solo
-- toca la tabla `routes`, nunca `airport_requests`. Si ningun conductor
-- aceptaba antes de la hora de salida, la solicitud se quedaba "pending"
-- para siempre -- el conductor seguia viendola en "Nuevas" como si fuera
-- valida, y el pasajero en "Mis solicitudes" sin que nadie la cerrara.
--
-- Margen de 30 minutos despues de departure_time (decision del dueño,
-- 02-dic-2026) antes de cancelarla. Solo afecta solicitudes que SIGUEN
-- pending -- una ya aceptada/en curso/completada nunca se toca aqui.
CREATE OR REPLACE FUNCTION public.close_expired_airport_requests()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  v_closed integer := 0;
BEGIN
  FOR r IN SELECT id, passenger_id, origin, destination
           FROM public.airport_requests
           WHERE status = 'pending'
             AND departure_time < public.now_bogota() - INTERVAL '30 minutes'
           FOR UPDATE LOOP
    UPDATE public.airport_requests
    SET status = 'cancelled', updated_at = NOW()
    WHERE id = r.id;

    -- Oferta(s) pendientes de conductores sobre esta solicitud tambien
    -- quedan sin sentido (ver threadStatus en useNegotiationChat.ts: un
    -- conductor con oferta pending aqui debe verse como "rechazada/perdida",
    -- no seguir mostrando "espera" para siempre).
    UPDATE public.airport_offers
    SET status = 'rejected', updated_at = NOW()
    WHERE request_id = r.id AND status = 'pending';

    PERFORM public.notify_user(
      r.passenger_id, 'trip_update', 'Solicitud vencida',
      'Nadie aceptó tu solicitud de ' || r.origin || ' a ' || r.destination || ' a tiempo.',
      jsonb_build_object('request_id', r.id)
    );

    v_closed := v_closed + 1;
  END LOOP;

  RETURN v_closed;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.close_expired_airport_requests() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule('close-expired-airport-requests');
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
    PERFORM cron.schedule('close-expired-airport-requests', '*/5 * * * *', 'select public.close_expired_airport_requests()');
  END IF;
END $$;
