import { useState, useCallback, useEffect } from 'react'
import { supabase } from '../services/supabase'

export interface RecentAirportRequest {
  trip_type: 'airport' | 'custom'
  origin: string
  destination: string
  offered_price: number
  vehicle_type: string
  passengers: number
}

// Mismo criterio que useRecentRoutes (rutas programadas): solicitudes propias
// ya aceptadas/completadas, deduplicadas por origen+destino, las 3 más
// recientes -- para rellenar el formulario de un toque en lugar de escribir
// todo a mano cada vez (ej. alguien que va y viene del aeropuerto seguido).
export const useRecentAirportRequests = (passengerId?: string) => {
  const [requests, setRequests] = useState<RecentAirportRequest[]>([])

  const load = useCallback(async () => {
    if (!passengerId) { setRequests([]); return }

    try {
      const { data } = await supabase
        .from('airport_requests')
        .select('trip_type, origin, destination, offered_price, vehicle_type, passengers')
        .eq('passenger_id', passengerId)
        .in('status', ['accepted', 'completed'])
        .in('trip_type', ['airport', 'custom'])
        .order('created_at', { ascending: false })
        .limit(20)

      if (!data?.length) { setRequests([]); return }

      const seen = new Set<string>()
      const unique: RecentAirportRequest[] = []

      for (const r of data) {
        const key = `${r.trip_type}|${r.origin}|${r.destination}`
        if (!seen.has(key)) {
          seen.add(key)
          unique.push(r as RecentAirportRequest)
          if (unique.length === 3) break
        }
      }

      setRequests(unique)
    } catch {
      setRequests([])
    }
  }, [passengerId])

  useEffect(() => { load() }, [load])

  return { requests }
}
