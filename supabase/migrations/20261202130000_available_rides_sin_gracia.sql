-- Bug real encontrado por el dueño: "Viajes ahora" seguía mostrando (y
-- dejando tocar "Elegir") un viaje hasta 15 minutos DESPUÉS de su hora de
-- salida, porque esta vista tenía ese margen de gracia -- pero reserve_seats
-- corta exactamente en la hora de salida, sin ningún margen. En esos 15
-- minutos, el pasajero veía el viaje como disponible, elegía asientos, y
-- solo al confirmar le salía "Este viaje ya no acepta reservas" (ver esa
-- misma frase en reserve_seats). Se quita el margen: ahora corta en el
-- mismo instante exacto en los dos lados.

CREATE OR REPLACE VIEW public.available_rides AS
SELECT r.id,
    r.driver_id,
    r.origin,
    r.destination,
    r.departure_time,
    r.arrival_time,
    r.price_per_seat,
    r.total_seats,
    r.available_seats,
    r.vehicle_type,
    r.vehicle_color,
    r.vehicle_plate,
    r.status,
    r.description,
    r.available_seats AS seats_available_count,
    p.id AS driver_user_id,
    p.name AS driver_name,
    p.avatar_url AS driver_photo,
    p.rating::numeric AS driver_rating,
    (SELECT count(*) AS count FROM reviews rv WHERE rv.reviewee_id = r.driver_id) AS driver_review_count,
    r.created_at,
    r.updated_at,
    r.pickup_point,
    r.route_via,
    r.dropoff_point,
    p.vehicle_photo_url AS vehicle_photo,
    r.vehicle_make
   FROM routes r
     LEFT JOIN profiles p ON p.id = r.driver_id
  WHERE r.departure_time > now_bogota()
    AND r.departure_time <= (now_bogota() + '24:00:00'::interval)
    AND r.status::text = 'scheduled'::text
    AND r.available_seats > 0;
