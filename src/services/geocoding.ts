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
 * Ubica un lugar de Colombia por texto libre y devuelve su punto aproximado
 * [lng, lat]. Puede ser solo un municipio ("Cali") o un punto más específico
 * dentro de él ("Parque Principal, Puerto Tejada") -- cuanto más específico
 * el texto, más preciso el punto. Usado solo para calcular la línea de ruta
 * al publicar -- no para nada que necesite precisión de dirección exacta
 * de verdad (para eso está LocationPickerScreen, con mapa y pin).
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
  } catch (e) {
    if (__DEV__) console.warn('geocodeMunicipality falló:', name, e)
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
    const url =
      `${LOCATIONIQ_DIRECTIONS_URL}/${origin[0]},${origin[1]};${destination[0]},${destination[1]}` +
      `?key=${LOCATIONIQ_TOKEN}&overview=simplified&geometries=geojson&steps=false&alternatives=false`
    const res = await fetch(url)
    if (!res.ok) return null
    const data = await res.json()
    const geometry = data?.routes?.[0]?.geometry
    if (!geometry || geometry.type !== 'LineString') return null
    return geometry as GeoJSON.LineString
  } catch (e) {
    if (__DEV__) console.warn('getRouteGeometry falló:', e)
    return null
  }
}

/**
 * Atajo: ubica origen y destino por texto (idealmente "punto específico,
 * municipio", ej. "Parque Principal, Puerto Tejada" -- no solo el
 * municipio, que solo ubica el centro del pueblo) y calcula la línea de
 * ruta entre ambos. Devuelve null si cualquier paso falla -- nunca debe
 * bloquear la publicación de una ruta, es puramente aditivo.
 */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function computeRouteGeometryForMunicipalities(
  originName: string,
  destinationName: string
): Promise<GeoJSON.LineString | null> {
  // El plan gratuito de LocationIQ permite max. 2 peticiones/segundo -- estas
  // son 3 peticiones (2 geocodificaciones + 1 de ruta), así que van una por
  // una con una pausa chica entre cada una, nunca en paralelo (confirmado en
  // vivo: mandarlas juntas disparó un 429 "Rate Limited").
  const originPoint = await geocodeMunicipality(originName)
  await sleep(600)
  const destPoint = await geocodeMunicipality(destinationName)
  if (!originPoint || !destPoint) return null
  await sleep(600)
  return getRouteGeometry(originPoint, destPoint)
}
