-- Bug real encontrado el 08-dic-2026: el codigo de suscripcion en tiempo real
-- para ofertas (useAirportNegotiation.ts, loadOffersForRequest/loadDriverFeed)
-- estaba perfectamente escrito, pero airport_offers nunca se agrego a la
-- publicacion de Realtime de Supabase -- sin esto, Postgres nunca manda el
-- evento de INSERT/UPDATE/DELETE a nadie, sin importar que tan bien este
-- escrito el cliente que escucha. Confirmado contra produccion
-- (pg_publication_tables): airport_requests, trip_messages, live_locations
-- etc. si estaban, airport_offers era la unica tabla relevante que faltaba.

ALTER PUBLICATION supabase_realtime ADD TABLE public.airport_offers;
