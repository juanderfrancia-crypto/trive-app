// Geocodificación (directa e inversa) via LocationIQ -- mismos datos de
// OpenStreetMap que Nominatim, pero con un token propio (plan gratuito real,
// 5.000 peticiones/día, uso comercial permitido) en vez de depender para
// siempre del servidor público compartido de Nominatim, que no está pensado
// para uso comercial sostenido. Decisión y comparación completa en la
// memoria del proyecto (idea de mapas).
//
// El formato de respuesta es igual al de Nominatim (mismos nombres de campo:
// display_name, address.road, address.neighbourhood, etc.) -- verificado en
// vivo antes de conectarlo, no solo leído en la documentación.
//
// El repo de Trive es público en GitHub -- a diferencia de la anon key de
// Supabase (protegida del lado del servidor por RLS, segura de exponer),
// este token sí se puede usar para gastar la cuota gratuita de la cuenta si
// alguien lo encuentra. Se guarda como variable de entorno de EAS
// (EXPO_PUBLIC_LOCATIONIQ_TOKEN, ya configurada en production/preview/
// development vía `eas env:set`) en vez de escribirlo en el código. Para
// desarrollo local hace falta un archivo .env.local (gitignored) con esa
// misma variable -- ver README o preguntar si falta.
export const LOCATIONIQ_TOKEN = process.env.EXPO_PUBLIC_LOCATIONIQ_TOKEN ?? ''

export const LOCATIONIQ_REVERSE_URL = 'https://us1.locationiq.com/v1/reverse'
export const LOCATIONIQ_SEARCH_URL = 'https://us1.locationiq.com/v1/search'
