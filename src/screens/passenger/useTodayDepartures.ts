import { useState, useCallback } from 'react'
import { useFocusEffect } from '@react-navigation/native'
import { supabase } from '../../services/supabase'
import { withTimeout } from '../../utils/withTimeout'
import { sortByRelevance } from '../../utils/rideRelevance'
import { getTodayBoundsBogota } from '../../utils/todayBoundsBogota'
import type { AvailableRide } from '../../hooks/useAvailableRides'

const SALIDAS_MOSTRADAS = 2
const FETCH_CAP = 20

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Primeras salidas de hoy con cupos libres, filtradas por el municipio de origen si lo hay.
// Antes excluía las rutas donde el pasajero ya tenía una reserva — se quitó esa exclusión
// (2026-11-02) para que se comporte igual que "Viajes ahora" (AvailableRidesScreen), que sí
// deja ver y comprar más cupos en una ruta donde el pasajero ya reservó.
export const useTodayDepartures = (municipality: string | null, currentUserId?: string | null) => {
  const [rides, setRides] = useState<AvailableRide[]>([])
  const [hasMore, setHasMore] = useState(false)

  const load = useCallback(async () => {
    const { start, end } = await getTodayBoundsBogota()

    const consulta = supabase
      .from('available_rides')
      .select('*')
      .gte('departure_time', start)
      .lt('departure_time', end)
      .gt('available_seats', 0)
      .order('departure_time', { ascending: true })
      .limit(FETCH_CAP)

    let data: AvailableRide[] | null = null
    try {
      const queryResult = await withTimeout(Promise.resolve(consulta))
      if (queryResult.error) return
      data = queryResult.data as unknown as AvailableRide[] | null
    } catch {
      // Tardó demasiado (red inestable): se deja la lista como estaba antes, sin romper la pantalla.
      return
    }

    let result = (data as AvailableRide[]) ?? []
    // El servidor bloquea reservar tu propia ruta (reserve_seats) -- un
    // conductor en modo pasajero no debe ver aquí su propia ruta aunque
    // tenga cupos, igual que en AvailableRidesScreen.
    if (currentUserId) {
      result = result.filter((r) => r.driver_id !== currentUserId)
    }
    if (municipality) {
      // Coincidencia por palabra completa, en el teléfono (evita que "Cali" encuentre "Calima"
      // sin depender de la sintaxis de filtros del servidor, que no se puede probar en vivo desde aquí).
      const pattern = new RegExp(`\\b${escapeRegex(municipality)}\\b`, 'i')
      result = result.filter((r) => pattern.test(r.origin) || pattern.test(r.destination))
    }

    result = sortByRelevance(result)
    setRides(result.slice(0, SALIDAS_MOSTRADAS))
    setHasMore(result.length > SALIDAS_MOSTRADAS)
  }, [municipality, currentUserId])

  useFocusEffect(useCallback(() => { load() }, [load]))

  return { rides, reload: load, hasMore }
}
