-- Decisión de negocio (04-dic-2026): mismo criterio que
-- 20261203180000_remove_route_fee_cap.sql pero para viajes personalizados
-- (aeropuerto/particulares). El techo de $25.000 en calculate_trip_accept_fee
-- volvía regresivo el cobro en viajes de alto valor (ej. un viaje acordado en
-- $500.000 solo pagaba 5% efectivo en vez del 10% nominal). Se quita el techo:
-- la tasa de 10% corre sin límite hacia arriba. El piso de $3.000 se queda
-- igual, protege los viajes personalizados baratos.

CREATE OR REPLACE FUNCTION public.calculate_trip_accept_fee(p_trip_value numeric)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT GREATEST(3000, ROUND(p_trip_value * 0.10))::integer;
$$;
