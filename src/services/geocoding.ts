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
export const LOCATIONIQ_DIRECTIONS_URL = 'https://us1.locationiq.com/v1/directions/driving'

/**
 * Ubica un municipio de Colombia por nombre (ej. "Puerto Tejada") y devuelve
 * su punto aproximado [lng, lat]. Usado solo para calcular la línea de ruta
 * al publicar -- no para nada que necesite precisión de dirección exacta
 * (para eso está LocationPickerScreen).
 */
export async function geocodeMunicipality(name: string): Promise<[number, number] | null> {
  try {
    const res = await fetch(
      `${LOCATIONIQ_SEARCH_URL}?key=${LOCATIONIQ_TOKEN}&format=json&q=${encodeURIComponent(name + ', Colombia')}&countrycodes=co&limit=1`
    )
    if (!res.ok) return null
    const data = await res.json()
    const first = Array.isArray(data) ? data[0] : null
    if (!first) return null
    const lng = parseFloat(first.lon)
    const lat = parseFloat(first.lat)
    if (isNaN(lng) || isNaN(lat)) return null
    return [lng, lat]
  } catch {
    return null
  }
}

/**
 * Calcula la ruta real por carretera entre dos puntos y devuelve su
 * geometría (GeoJSON LineString), para dibujarla como ayuda visual -- NO es
 * una ruta exacta calle por calle de cada conductor (el motor de rutas no
 * siempre ofrece alternativas reales, verificado en vivo), es una
 * aproximación del trayecto.
 */
export async function getRouteGeometry(
  origin: [number, number],
  destination: [number, number]
): Promise<GeoJSON.LineString | null> {
  try {
    const res = await fetch(
      `${LOCATIONIQ_DIRECTIONS_URL}/${origin[0]},${origin[1]};${destination[0]},${destination[1]}` +
        `?key=${LOCATIONIQ_TOKEN}&overview=simplified&geometries=geojson&steps=false&alternatives=false`
    )
    if (!res.ok) return null
    const data = await res.json()
    const geometry = data?.routes?.[0]?.geometry
    if (!geometry || geometry.type !== 'LineString') return null
    return geometry as GeoJSON.LineString
  } catch {
    return null
  }
}

/**
 * Atajo: ubica origen y destino por nombre de municipio y calcula la línea
 * de ruta entre ambos. Devuelve null si cualquier paso falla -- nunca debe
 * bloquear la publicación de una ruta, es puramente aditivo.
 */
export async function computeRouteGeometryForMunicipalities(
  originName: string,
  destinationName: string
): Promise<GeoJSON.LineString | null> {
  const [originPoint, destPoint] = await Promise.all([
    geocodeMunicipality(originName),
    geocodeMunicipality(destinationName),
  ])
  if (!originPoint || !destPoint) return null
  return getRouteGeometry(originPoint, destPoint)
}
