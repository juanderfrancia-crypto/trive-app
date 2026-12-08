import { useState, useCallback, useEffect } from 'react'
import { supabase } from '../services/supabase'

// IDs de conductores con los que este pasajero ya completó un viaje (ruta
// programada o viaje personalizado) -- para avisar "ya viajaste con él" en
// negociaciones nuevas, sin inventar un sistema de ranking/preferencia.
export const usePastDriverIds = (passengerId?: string) => {
  const [driverIds, setDriverIds] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    if (!passengerId) { setDriverIds(new Set()); return }

    try {
      const [bookingsRes, airportRes] = await Promise.all([
        supabase
          .from('bookings')
          .select('routes(driver_id)')
          .eq('passenger_id', passengerId)
          .eq('booking_status', 'completed'),
        supabase
          .from('airport_requests')
          .select('driver_id')
          .eq('passenger_id', passengerId)
          .eq('status', 'completed')
          .not('driver_id', 'is', null),
      ])

      const ids = new Set<string>()
      for (const b of bookingsRes.data ?? []) {
        const driverId = (b as any)?.routes?.driver_id
        if (driverId) ids.add(driverId)
      }
      for (const r of airportRes.data ?? []) {
        if (r.driver_id) ids.add(r.driver_id)
      }
      setDriverIds(ids)
    } catch {
      setDriverIds(new Set())
    }
  }, [passengerId])

  useEffect(() => { load() }, [load])

  return driverIds
}
