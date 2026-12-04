-- Decisión de negocio (03-dic-2026): el techo de $20.000 en la comisión de
-- publicar ruta deja plata sobre la mesa en rutas largas/de alto valor (ej.
-- Puerto Tejada -> Bogotá) y vuelve el modelo regresivo (un viaje chico paga
-- un % efectivo mayor que uno grande). Se quita el techo: la tasa de
-- 7,8125% corre sin límite hacia arriba. El piso de $2.500 se queda igual,
-- protege los trayectos cortos/baratos donde el % no alcanza a cubrir nada.
-- calculate_trip_accept_fee (viajes personalizados/aeropuerto) no se toca,
-- no fue parte de esta decisión.

CREATE OR REPLACE FUNCTION public.calculate_route_fee(p_price_per_seat numeric, p_total_seats integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT GREATEST(2500, ROUND(p_price_per_seat * p_total_seats * 0.078125))::integer;
$$;
