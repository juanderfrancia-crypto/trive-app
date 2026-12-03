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
    if (!res.ok) {
      if (__DEV__) console.warn('geocodeMunicipality: respuesta no-ok', name, res.status, await res.text().catch(() => ''))
      return null
    }
    const data = await res.json()
    const first = Array.isArray(data) ? data[0] : null
    if (!first) {
      if (__DEV__) console.warn('geocodeMunicipality: sin resultados', name)
      return null
    }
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
 * Calcula la ruta real por carretera entre dos o más puntos (el primero es
 * el origen, el último el destino; cualquiera en el medio es un punto de
 * paso obligatorio) y devuelve su geometría (GeoJSON LineString), para
 * dibujarla como ayuda visual -- NO es una ruta exacta calle por calle de
 * cada conductor, es una aproximación del trayecto. Pasar un punto de paso
 * (ver computeRouteGeometryForMunicipalities) es la forma de resolver el
 * caso real de "dos caminos válidos al mismo destino": el motor de rutas no
 * siempre ofrece alternativas por sí solo (verificado en vivo), pero si se
 * le obliga a pasar por un punto específico, sí calcula el camino que pasa
 * por ahí en vez de su "óptimo" por defecto.
 */
export async function getRouteGeometry(points: [number, number][]): Promise<GeoJSON.LineString | null> {
  if (points.length < 2) return null
  try {
    const coordsStr = points.map(([lng, lat]) => `${lng},${lat}`).join(';')
    const url =
      `${LOCATIONIQ_DIRECTIONS_URL}/${coordsStr}` +
      `?key=${LOCATIONIQ_TOKEN}&overview=simplified&geometries=geojson&steps=false&alternatives=false`
    const res = await fetch(url)
    if (!res.ok) {
      if (__DEV__) console.warn('getRouteGeometry: respuesta no-ok', res.status, await res.text().catch(() => ''))
      return null
    }
    const data = await res.json()
    const geometry = data?.routes?.[0]?.geometry
    if (!geometry || geometry.type !== 'LineString') {
      if (__DEV__) console.warn('getRouteGeometry: sin geometria valida', JSON.stringify(data).slice(0, 300))
      return null
    }
    return geometry as GeoJSON.LineString
  } catch (e) {
    if (__DEV__) console.warn('getRouteGeometry falló:', e)
    return null
  }
}

/**
 * Ubica un punto específico (ej. "El cai", un paradero informal) dentro de
 * un municipio ya conocido (`center`, su centro geocodificado aparte) --
 * restringe la búsqueda a una caja de ~15km alrededor de ese centro
 * (`viewbox` + `bounded=1`) para que el buscador no pueda "escaparse" a un
 * lugar con el mismo nombre en otra ciudad lejana.
 *
 * Bug real encontrado en producción: "El cai, Puerto Tejada, Colombia" (un
 * paradero local) resolvía a "El Caimo, Armenia, Quindío" -- a 150km de
 * distancia -- porque sin acotar, el nombre del municipio es solo una pista
 * de texto más, no una restricción real; el resultado con más "importancia"
 * en todo el país ganaba. Confirmado en vivo contra la API real antes de
 * este fix.
 *
 * Si el texto específico no se encuentra dentro de la caja, se usa el
 * centro del municipio como resultado -- menos preciso, pero nunca
 * equivocado a otra ciudad.
 *
 * La caja de ~15km no es la frontera real del municipio -- puede alcanzar a
 * tocar un municipio vecino en el borde (confirmado en vivo: para "El cai",
 * un nombre que no existe tal cual en el mapa, cayó en "Candelaria", vecino
 * de Puerto Tejada). Por eso el resultado se verifica con geocodificación
 * inversa antes de aceptarlo (ver isWithinMunicipality) -- si el punto no
 * cae administrativamente en el municipio esperado, se descarta y se usa el
 * centro, igual que si no se hubiera encontrado nada.
 */
export async function geocodeBounded(
  pointText: string,
  municipalityName: string,
  center: [number, number]
): Promise<[number, number] | null> {
  const [lng, lat] = center
  const delta = 0.15 // ~15km -- cubre el municipio y sus veredas/corregimientos cercanos
  const viewbox = `${lng - delta},${lat + delta},${lng + delta},${lat - delta}`
  try {
    const res = await fetch(
      `${LOCATIONIQ_SEARCH_URL}?key=${LOCATIONIQ_TOKEN}&format=json&q=${encodeURIComponent(
        `${pointText}, ${municipalityName}, Colombia`
      )}&countrycodes=co&viewbox=${viewbox}&bounded=1&limit=1`
    )
    if (!res.ok) {
      if (__DEV__) console.warn('geocodeBounded: respuesta no-ok', pointText, res.status, await res.text().catch(() => ''))
      return null
    }
    const data = await res.json()
    const first = Array.isArray(data) ? data[0] : null
    if (!first) {
      if (__DEV__) console.warn('geocodeBounded: sin resultados dentro del municipio', pointText, municipalityName)
      return null
    }
    const resLng = parseFloat(first.lon)
    const resLat = parseFloat(first.lat)
    if (isNaN(resLng) || isNaN(resLat)) return null

    await sleep(600)
    const confirmed = await isWithinMunicipality([resLng, resLat], municipalityName)
    if (!confirmed) {
      if (__DEV__) console.warn('geocodeBounded: resultado cae en otro municipio, se descarta', pointText, municipalityName)
      return null
    }
    return [resLng, resLat]
  } catch (e) {
    if (__DEV__) console.warn('geocodeBounded falló:', pointText, e)
    return null
  }
}

/**
 * Ubica un punto de recogida/llegada personalizado (texto libre, ej. "Ciudad
 * del Sur") dentro de un municipio ya conocido (el origen/destino de la
 * ruta) -- para que el conductor vea un pin aproximado en su mini-mapa
 * incluso si el pasajero no usó "Elegir en el mapa" al reservar. Nunca
 * bloquea la reserva: null si falla cualquier paso (sin señal, texto no
 * encontrado, etc.) y la reserva sigue solo con el texto, como ya pasaba
 * antes de esto.
 */
export async function resolveCustomPointCoords(
  pointText: string,
  municipalityName: string
): Promise<{ lat: number; lng: number } | null> {
  try {
    const center = await geocodeMunicipality(municipalityName)
    if (!center) return null
    const point = await geocodeBounded(pointText, municipalityName, center)
    if (!point) return null
    const [lng, lat] = point
    return { lat, lng }
  } catch {
    return null
  }
}

const normalizeText = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()

/**
 * Geocodificación inversa simple: dado un punto GPS, devuelve el nombre del
 * municipio/ciudad donde cae (sin acentos/forma normalizada, tal cual lo
 * devuelve LocationIQ) -- null si falla o no hay nada útil. Usado para
 * SUGERIR el municipio del usuario la primera vez que hace falta elegirlo
 * (MunicipalityPickerModal), nunca para fijarlo solo -- el usuario siempre
 * confirma antes de guardarlo.
 */
export async function reverseGeocodeMunicipalityName(lat: number, lng: number): Promise<string | null> {
  try {
    const res = await fetch(`${LOCATIONIQ_REVERSE_URL}?key=${LOCATIONIQ_TOKEN}&format=json&lat=${lat}&lon=${lng}`)
    if (!res.ok) return null
    const data = await res.json()
    const addr = data?.address || {}
    return addr.city || addr.town || addr.village || addr.municipality || addr.county || null
  } catch {
    return null
  }
}

/**
 * Confirma, con geocodificación inversa, que un punto cae administrativamente
 * dentro del municipio esperado (no solo "cerca" en línea recta). Si la
 * verificación misma falla (sin señal, 429), no descarta el punto por eso --
 * es mejor un resultado sin verificar que ninguno.
 */
async function isWithinMunicipality(point: [number, number], municipalityName: string): Promise<boolean> {
  const [lng, lat] = point
  try {
    const res = await fetch(`${LOCATIONIQ_REVERSE_URL}?key=${LOCATIONIQ_TOKEN}&format=json&lat=${lat}&lon=${lng}`)
    if (!res.ok) return true
    const data = await res.json()
    const addr = data?.address || {}
    const expected = normalizeText(municipalityName)
    const candidates = [addr.city, addr.town, addr.village, addr.municipality, addr.county]
      .filter(Boolean)
      .map((c: string) => normalizeText(c))
    return candidates.some((c) => c.includes(expected) || expected.includes(c))
  } catch {
    return true
  }
}

/**
 * Atajo: ubica punto de salida y de llegada (ej. "El cai" dentro de
 * "Puerto Tejada") y calcula la línea de ruta entre ambos. Devuelve null si
 * cualquier paso falla -- nunca debe bloquear la publicación de una ruta,
 * es puramente aditivo.
 *
 * `exactPickup`/`exactDropoff` son las coordenadas exactas cuando el
 * conductor eligió el punto en el mapa (LocationPickerScreen) en vez de
 * solo escribirlo -- en ese caso NO se adivina nada por texto para ese
 * lado: se usan tal cual, sin geocodeBounded ni geocodeMunicipality, cero
 * riesgo de que un nombre informal resuelva al lugar equivocado (el bug
 * real que motivó geocodeBounded en primer lugar). Si el conductor no usó
 * el mapa, quedan en null/undefined y se sigue el camino de texto de
 * siempre.
 *
 * `viaText` es el texto libre de "Por dónde va" (route_via) que el
 * conductor ya escribe HOY cuando toma una vía distinta a la directa (su
 * propio texto de ayuda dice "Solo si tomas una vía distinta a la
 * directa") -- si viene lleno, se ubica ese lugar y se obliga al motor de
 * rutas a pasar por ahí, en vez de dejarlo calcular su "óptimo" por
 * defecto (que puede no ser el camino real de ese conductor). Si viene
 * vacío, el conductor está confirmando que sí toma la vía directa, y se
 * calcula esa ruta normal sin punto de paso.
 */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function computeRouteGeometryForMunicipalities(
  pickupPoint: string,
  originName: string,
  dropoffPoint: string,
  destinationName: string,
  viaText?: string,
  exactPickup?: [number, number] | null,
  exactDropoff?: [number, number] | null
): Promise<GeoJSON.LineString | null> {
  // El plan gratuito de LocationIQ permite max. 2 peticiones/segundo -- las
  // llamadas que sí se necesitan van una por una con una pausa chica entre
  // cada una, nunca en paralelo (confirmado en vivo: mandarlas juntas
  // disparó un 429 "Rate Limited"). `pause()` solo espera antes de una
  // llamada real -- si el pin exacto del mapa se salta varias llamadas, no
  // se inventan pausas de más.
  let madeACall = false
  const pause = async () => {
    if (madeACall) await sleep(600)
    madeACall = true
  }

  let originPoint: [number, number] | null
  let originCenterForVia: [number, number] | null = exactPickup ?? null
  if (exactPickup) {
    originPoint = exactPickup
  } else {
    await pause()
    const originCenter = await geocodeMunicipality(originName)
    if (!originCenter) return null
    originCenterForVia = originCenter
    await pause()
    originPoint = (await geocodeBounded(pickupPoint, originName, originCenter)) ?? originCenter
  }

  let destPoint: [number, number] | null
  if (exactDropoff) {
    destPoint = exactDropoff
  } else {
    await pause()
    const destCenter = await geocodeMunicipality(destinationName)
    if (!destCenter) return null
    await pause()
    destPoint = (await geocodeBounded(dropoffPoint, destinationName, destCenter)) ?? destCenter
  }

  let viaPoint: [number, number] | null = null
  if (viaText && viaText.trim()) {
    if (!originCenterForVia) {
      await pause()
      originCenterForVia = await geocodeMunicipality(originName)
    }
    if (originCenterForVia) {
      await pause()
      viaPoint = await geocodeBounded(viaText.trim(), originName, originCenterForVia)
    }
  }

  await pause()
  const points = viaPoint ? [originPoint, viaPoint, destPoint] : [originPoint, destPoint]
  return getRouteGeometry(points)
}
