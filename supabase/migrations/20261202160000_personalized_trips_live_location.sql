-- Rediseño de viajes personalizados/aeropuerto (02-dic-2026), decisión explícita
-- del dueño: a diferencia de las rutas programadas (donde el avance ESTIMADO por
-- hora declarada ya es suficiente), en un viaje personalizado el pasajero necesita
-- saber literalmente dónde viene su conductor -- no hay horario fijo ni ruta fija
-- que lo haga predecible. Aquí sí hace falta ubicación REAL, pero acotada:
--   - Solo mientras el viaje está 'accepted' o 'in_progress' (nunca antes, nunca
--     "siempre encendido").
--   - Solo la ve el pasajero y el conductor de ESE viaje (RLS por par).
--   - Una sola fila por viaje (upsert), no un historial -- no hay rastro que guardar.
--   - Se borra sola al completarse/cancelarse (trigger abajo) -- cero retención.

-- 1) Coordenadas exactas de origen/destino (el selector de mapa ya existía en
--    CreateAirportRequestScreen.tsx, pero las coordenadas se descartaban -- solo
--    se guardaba el texto). Mismo patrón que routes/route_templates.
ALTER TABLE public.airport_requests
  ADD COLUMN IF NOT EXISTS pickup_lat double precision,
  ADD COLUMN IF NOT EXISTS pickup_lng double precision,
  ADD COLUMN IF NOT EXISTS dropoff_lat double precision,
  ADD COLUMN IF NOT EXISTS dropoff_lng double precision,
  ADD COLUMN IF NOT EXISTS route_geometry jsonb;

-- 2) Ubicación en vivo del conductor para un viaje personalizado puntual.
CREATE TABLE IF NOT EXISTS public.live_locations (
  request_id uuid PRIMARY KEY REFERENCES public.airport_requests(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

ALTER TABLE public.live_locations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_locations FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.live_locations TO authenticated;

CREATE OR REPLACE FUNCTION public.can_share_live_location(p_request_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.airport_requests
    WHERE id = p_request_id
      AND driver_id = auth.uid()
      AND status IN ('accepted', 'in_progress')
  );
$$;
REVOKE EXECUTE ON FUNCTION public.can_share_live_location(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_share_live_location(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_view_live_location(p_request_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.airport_requests
    WHERE id = p_request_id
      AND (driver_id = auth.uid() OR passenger_id = auth.uid())
  );
$$;
REVOKE EXECUTE ON FUNCTION public.can_view_live_location(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_live_location(uuid) TO authenticated;

DROP POLICY IF EXISTS live_locations_select ON public.live_locations;
CREATE POLICY live_locations_select ON public.live_locations
  FOR SELECT TO authenticated
  USING (public.can_view_live_location(request_id));

DROP POLICY IF EXISTS live_locations_insert ON public.live_locations;
CREATE POLICY live_locations_insert ON public.live_locations
  FOR INSERT TO authenticated
  WITH CHECK (driver_id = auth.uid() AND public.can_share_live_location(request_id));

DROP POLICY IF EXISTS live_locations_update ON public.live_locations;
CREATE POLICY live_locations_update ON public.live_locations
  FOR UPDATE TO authenticated
  USING (driver_id = auth.uid())
  WITH CHECK (driver_id = auth.uid() AND public.can_share_live_location(request_id));

ALTER PUBLICATION supabase_realtime ADD TABLE public.live_locations;

-- Hueco real encontrado al revisar este flujo: has_accepted_trip_between()
-- (usada por get_counterpart_phone, botón "Llamar" del chat) solo miraba
-- bookings/routes -- un conductor y pasajero con un viaje personalizado
-- aceptado nunca podían llamarse por este botón, aunque sí pudieran chatear.
CREATE OR REPLACE FUNCTION public.has_accepted_trip_between(p_a uuid, p_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bookings b JOIN public.routes r ON r.id = b.route_id
    WHERE b.booking_status IN ('confirmed', 'awaiting_confirmation', 'completed', 'disputed')
      AND ((b.passenger_id = p_a AND r.driver_id = p_b) OR (b.passenger_id = p_b AND r.driver_id = p_a))
  ) OR EXISTS (
    SELECT 1 FROM public.airport_requests ar
    WHERE ar.status IN ('accepted', 'in_progress', 'completed')
      AND ((ar.passenger_id = p_a AND ar.driver_id = p_b) OR (ar.passenger_id = p_b AND ar.driver_id = p_a))
  );
$$;

-- 3) Cero retención: al completarse o cancelarse, la ubicación compartida deja
--    de tener sentido (y de tener consentimiento activo) -- se borra sola.
CREATE OR REPLACE FUNCTION public.clear_live_location_on_trip_end()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('completed', 'cancelled') AND OLD.status NOT IN ('completed', 'cancelled') THEN
    DELETE FROM public.live_locations WHERE request_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clear_live_location_on_trip_end ON public.airport_requests;
CREATE TRIGGER trg_clear_live_location_on_trip_end
  AFTER UPDATE OF status ON public.airport_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.clear_live_location_on_trip_end();
