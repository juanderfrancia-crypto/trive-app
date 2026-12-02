-- Coordenadas exactas del punto de salida/llegada de la RUTA (declarado por
-- el conductor al publicar, elegido en el mapa) -- distinto de
-- bookings.pickup_lat/lng (20261201100000_pickup_coords.sql), que es el
-- punto de recogida del PASAJERO dentro de una reserva.
--
-- Con esto, cuando el conductor elige el punto en el mapa en vez de solo
-- escribirlo, el cálculo de route_geometry usa esa coordenada exacta
-- directamente -- sin adivinar texto contra LocationIQ, sin riesgo de que
-- un nombre informal ("El cai") resuelva a la ciudad equivocada. Si el
-- conductor no usa el mapa (sigue escribiendo texto libre como siempre),
-- quedan en NULL y el cálculo sigue el camino de geocodeBounded de siempre.

ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS pickup_lat double precision;
ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS pickup_lng double precision;
ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS dropoff_lat double precision;
ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS dropoff_lng double precision;

-- publish_route: mismo cuerpo vigente (20261202100000_route_geometry.sql),
-- se agregan las 4 columnas nuevas a la inserción. La firma NO cambia (sigue
-- siendo un solo parámetro jsonb), así que no hace falta DROP FUNCTION.
CREATE OR REPLACE FUNCTION public.publish_route(p_route jsonb)
RETURNS public.routes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_vehicle public.vehicles%ROWTYPE;
  v_route public.routes;
  v_price_per_seat numeric := (p_route->>'price_per_seat')::numeric;
  v_total_seats integer := (p_route->>'total_seats')::integer;
  v_fee integer;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_uid AND role = 'driver' AND driver_verified = true
  ) THEN
    RAISE EXCEPTION 'Tus documentos deben estar aprobados para publicar viajes';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.drivers WHERE id = v_uid AND national_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Registra tu número de cédula para publicar viajes';
  END IF;

  SELECT * INTO v_vehicle FROM public.vehicles
  WHERE driver_id = v_uid AND is_active AND status = 'verified';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tu vehículo debe estar aprobado para publicar viajes';
  END IF;

  v_fee := public.calculate_route_fee(v_price_per_seat, v_total_seats);

  INSERT INTO public.routes (
    driver_id, vehicle_id, origin, destination, departure_time, arrival_time,
    price_per_seat, total_seats, available_seats, status, description,
    pickup_point, pickup_point_custom, vehicle_type,
    vehicle_plate, vehicle_make, vehicle_year, vehicle_color,
    route_via, dropoff_point, route_geometry,
    pickup_lat, pickup_lng, dropoff_lat, dropoff_lng
  )
  VALUES (
    v_uid, v_vehicle.id,
    p_route->>'origin',
    p_route->>'destination',
    (p_route->>'departure_time')::timestamp,
    NULLIF(p_route->>'arrival_time', '')::timestamp,
    v_price_per_seat,
    v_total_seats,
    v_total_seats,
    'scheduled',
    NULLIF(p_route->>'description', ''),
    NULLIF(p_route->>'pickup_point', ''),
    COALESCE((p_route->>'pickup_point_custom')::boolean, false),
    NULLIF(p_route->>'vehicle_type', ''),
    v_vehicle.plate,
    v_vehicle.make,
    v_vehicle.year,
    v_vehicle.color,
    NULLIF(p_route->>'route_via', ''),
    NULLIF(p_route->>'dropoff_point', ''),
    p_route->'route_geometry',
    (p_route->>'pickup_lat')::double precision,
    (p_route->>'pickup_lng')::double precision,
    (p_route->>'dropoff_lat')::double precision,
    (p_route->>'dropoff_lng')::double precision
  )
  RETURNING * INTO v_route;

  UPDATE public.profiles SET balance = balance - v_fee WHERE id = v_uid AND balance >= v_fee;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Necesitas $% de saldo para publicar este viaje', replace(to_char(v_fee, 'FM999,999'), ',', '.');
  END IF;

  INSERT INTO public.wallet_transactions (user_id, amount, type, status, route_id)
  VALUES (v_uid, -v_fee, 'route_fee', 'approved', v_route.id);

  RETURN v_route;
END;
$$;
