-- Coordenadas reales del punto de recogida personalizado, para poder mostrar
-- un mini-mapa (pin) en la confirmación del pasajero y en el Panel del
-- Conductor -- antes solo se guardaba el texto libre (pickup_point).
-- Nullable y opcional: si el pasajero escribe el texto a mano (sin usar el
-- selector de mapa) o el mapa falla por algo, simplemente quedan en NULL y
-- la app sigue mostrando solo el texto, como siempre.

-- ============================================================
-- 1. Columnas nuevas en bookings.
-- ============================================================
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS pickup_lat double precision;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS pickup_lng double precision;

-- ============================================================
-- 2. reserve_seats: acepta las coordenadas al crear la reserva.
--    Mismo cuerpo que la version vigente (20261120060000_notify_driver_on_confirm_not_pending.sql),
--    solo se agregan los 2 parametros nuevos y su insercion.
--    CREATE OR REPLACE no permite agregar parametros a una funcion ya
--    existente (cambia su firma, quedaria como una sobrecarga aparte) -> se elimina primero.
-- ============================================================
DROP FUNCTION IF EXISTS public.reserve_seats(uuid, integer[], text, text, boolean, text, boolean);

CREATE OR REPLACE FUNCTION public.reserve_seats(
  p_route_id uuid,
  p_seat_numbers integer[],
  p_payment_method text DEFAULT 'cash'::text,
  p_dropoff_point text DEFAULT NULL::text,
  p_dropoff_custom boolean DEFAULT false,
  p_pickup_point text DEFAULT NULL::text,
  p_pickup_custom boolean DEFAULT false,
  p_pickup_lat double precision DEFAULT NULL,
  p_pickup_lng double precision DEFAULT NULL
)
RETURNS SETOF bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  r public.routes%ROWTYPE;
  v_seat integer;
  v_code text := NULL;
  v_candidate text;
  v_try integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;

  IF p_seat_numbers IS NULL OR cardinality(p_seat_numbers) = 0 THEN
    RAISE EXCEPTION 'Selecciona al menos un asiento';
  END IF;

  IF p_payment_method NOT IN ('cash', 'transfer') THEN
    RAISE EXCEPTION 'Método de pago no válido';
  END IF;

  SELECT * INTO r FROM public.routes WHERE id = p_route_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Viaje no encontrado';
  END IF;

  IF r.driver_id = v_uid THEN
    RAISE EXCEPTION 'No puedes reservar un cupo en tu propio viaje';
  END IF;

  IF r.status <> 'scheduled' OR r.departure_time <= public.now_bogota() THEN
    RAISE EXCEPTION 'Este viaje ya no acepta reservas';
  END IF;

  FOREACH v_seat IN ARRAY p_seat_numbers LOOP
    IF v_seat < 1 OR v_seat > r.total_seats THEN
      RAISE EXCEPTION 'El asiento % no existe en este viaje', v_seat;
    END IF;
  END LOOP;

  UPDATE public.bookings
  SET booking_status = 'cancelled',
      cancelled_at = NOW(),
      cancellation_reason = 'Reserva vencida sin confirmar'
  WHERE route_id = p_route_id
    AND booking_status = 'pending'
    AND created_at < NOW() - INTERVAL '5 minutes';

  IF r.available_seats < cardinality(p_seat_numbers) THEN
    RAISE EXCEPTION 'No hay suficientes cupos disponibles';
  END IF;

  -- Código de la compra: un intento por candidato, reintenta si ya existe.
  FOR v_try IN 1..10 LOOP
    v_candidate := public.generate_reservation_code();
    IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE reservation_code = v_candidate) THEN
      v_code := v_candidate;
      EXIT;
    END IF;
  END LOOP;

  IF v_code IS NULL THEN
    RAISE EXCEPTION 'No pudimos generar un código de reserva. Intenta de nuevo.';
  END IF;

  BEGIN
    INSERT INTO public.bookings (
      route_id, passenger_id, seat_number, price,
      payment_method, payment_status, booking_status,
      dropoff_point, dropoff_point_custom,
      pickup_point, pickup_point_custom, pickup_lat, pickup_lng, reservation_code
    )
    SELECT
      p_route_id, v_uid, seat, r.price_per_seat,
      p_payment_method, 'pending', 'pending',
      p_dropoff_point, COALESCE(p_dropoff_custom, false),
      p_pickup_point, COALESCE(p_pickup_custom, false), p_pickup_lat, p_pickup_lng, v_code
    FROM unnest(p_seat_numbers) AS seat;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'Uno o más asientos ya fueron reservados. Vuelve a seleccionar.'
      USING ERRCODE = '23505';
  END;

  -- El aviso al conductor no se manda aquí -- ver finalize_bookings_atomic.
  RETURN QUERY SELECT * FROM public.bookings WHERE reservation_code = v_code;
END;
$function$;

-- ============================================================
-- 3. set_booking_pickup: para reservas que ya existen como 'pending'.
--    Mismo motivo de DROP que arriba -- se le agregan 2 parametros.
-- ============================================================
DROP FUNCTION IF EXISTS public.set_booking_pickup(uuid[], text, boolean);

CREATE OR REPLACE FUNCTION public.set_booking_pickup(
  p_booking_ids uuid[],
  p_pickup_point text,
  p_pickup_custom boolean DEFAULT false,
  p_pickup_lat double precision DEFAULT NULL,
  p_pickup_lng double precision DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.bookings
    WHERE id = ANY(p_booking_ids)
      AND (passenger_id IS DISTINCT FROM auth.uid() OR booking_status <> 'pending')
  ) THEN
    RAISE EXCEPTION 'No autorizado o reserva no pendiente';
  END IF;

  UPDATE public.bookings
  SET pickup_point = p_pickup_point,
      pickup_point_custom = COALESCE(p_pickup_custom, false),
      pickup_lat = p_pickup_lat,
      pickup_lng = p_pickup_lng,
      updated_at = NOW()
  WHERE id = ANY(p_booking_ids);

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
