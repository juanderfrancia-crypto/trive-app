// Calcula un punto (y hacia dónde apunta) sobre la línea YA trazada de una
// ruta, a cierta fracción de la distancia total recorrida -- usado para
// simular "en vivo" el avance del conductor cuando el viaje está en curso,
// SIN rastrear la posición real de nadie (ver nota legal en
// project_plan_mejoras_experiencia_dic2026): el cálculo sale solo de la hora
// de salida/llegada que el conductor ya declaró al publicar, nunca de GPS.
// Es una estimación, no la posición real -- se muestra como tal en la UI.

type LngLat = [number, number]

const toRad = (deg: number) => (deg * Math.PI) / 180
const toDeg = (rad: number) => (rad * 180) / Math.PI

// Distancia aproximada en metros entre dos puntos (haversine) -- suficiente
// para una animación visual, no para navegación real.
function distanceMeters(a: LngLat, b: LngLat): number {
  const R = 6371000
  const [lng1, lat1] = a
  const [lng2, lat2] = b
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

// Ángulo (0-360, 0 = norte) del punto a hacia el punto b.
function bearingDegrees(a: LngLat, b: LngLat): number {
  const lat1 = toRad(a[1])
  const lat2 = toRad(b[1])
  const dLng = toRad(b[0] - a[0])
  const y = Math.sin(dLng) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng)
  return (toDeg(Math.atan2(y, x)) + 360) % 360
}

export interface RoutePoint {
  position: LngLat
  bearing: number
}

/**
 * fraction: 0 = origen, 1 = destino. Devuelve el punto sobre la línea real
 * (no en línea recta) a esa fracción de la distancia TOTAL recorrida, y
 * hacia dónde apunta ahí (para rotar el ícono).
 */
export function pointAlongRoute(coordinates: LngLat[], fraction: number): RoutePoint | null {
  if (coordinates.length < 2) return null
  const clamped = Math.max(0, Math.min(1, fraction))

  const segmentLengths: number[] = []
  let total = 0
  for (let i = 0; i < coordinates.length - 1; i++) {
    const len = distanceMeters(coordinates[i], coordinates[i + 1])
    segmentLengths.push(len)
    total += len
  }
  if (total === 0) return { position: coordinates[0], bearing: 0 }

  const targetDistance = clamped * total
  let covered = 0
  for (let i = 0; i < segmentLengths.length; i++) {
    const segLen = segmentLengths[i]
    const isLast = i === segmentLengths.length - 1
    if (covered + segLen >= targetDistance || isLast) {
      const segFraction = segLen === 0 ? 0 : Math.min(1, (targetDistance - covered) / segLen)
      const [lng1, lat1] = coordinates[i]
      const [lng2, lat2] = coordinates[i + 1]
      const position: LngLat = [lng1 + (lng2 - lng1) * segFraction, lat1 + (lat2 - lat1) * segFraction]
      return { position, bearing: bearingDegrees(coordinates[i], coordinates[i + 1]) }
    }
    covered += segLen
  }
  return { position: coordinates[coordinates.length - 1], bearing: 0 }
}

/**
 * Fracción de avance (0-1) según la hora declarada de salida/llegada, o null
 * si el viaje no está en curso o no se puede calcular (sin hora de llegada
 * válida). `now` se recibe como parámetro para que un intervalo externo
 * controle cada cuánto se recalcula, en vez de que esta función dependa del
 * reloj en cada llamada.
 */
export function tripProgressFraction(
  status: string | undefined,
  departureTime: string | undefined,
  arrivalTime: string | undefined | null,
  now: Date
): number | null {
  if (status !== 'in_progress' || !departureTime || !arrivalTime) return null
  const dep = new Date(departureTime).getTime()
  const arr = new Date(arrivalTime).getTime()
  if (!(arr > dep)) return null
  const fraction = (now.getTime() - dep) / (arr - dep)
  return Math.max(0, Math.min(1, fraction))
}
