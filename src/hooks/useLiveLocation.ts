import { useEffect, useRef, useState } from 'react'
import * as Location from 'expo-location'
import { supabase } from '../services/supabase'

export interface LivePoint {
  lat: number
  lng: number
  updatedAt: string
}

/**
 * Lado del conductor: comparte su posición real mientras `active` es true
 * (el llamador solo debe pasar `active=true` cuando el viaje está 'accepted'
 * o 'in_progress' -- ver can_share_live_location en la migración). Solo
 * permiso de ubicación en primer plano -- nunca en segundo plano, nunca
 * "siempre encendido": se detiene al desmontar la pantalla o al bajar
 * `active`, no sigue corriendo si el usuario sale del viaje.
 */
export function useShareLiveLocation(requestId: string | null, driverId: string | null, active: boolean) {
  const [permissionDenied, setPermissionDenied] = useState(false)
  const subRef = useRef<Location.LocationSubscription | null>(null)

  useEffect(() => {
    if (!requestId || !driverId || !active) return
    let cancelled = false

    const start = async () => {
      const { status } = await Location.requestForegroundPermissionsAsync()
      if (cancelled) return
      if (status !== 'granted') {
        setPermissionDenied(true)
        return
      }
      setPermissionDenied(false)

      subRef.current = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.Balanced, timeInterval: 12000, distanceInterval: 25 },
        (pos) => {
          // `as any` -- tabla nueva (migración 20261202160000), los tipos
          // generados de Supabase aún no la conocen.
          ;(supabase.from as any)('live_locations')
            .upsert(
              {
                request_id: requestId,
                driver_id: driverId,
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                updated_at: new Date().toISOString(),
              } as any,
              { onConflict: 'request_id' }
            )
            .then(({ error }: { error: unknown }) => {
              if (error && __DEV__) console.warn('useShareLiveLocation: upsert falló', error)
            })
        }
      )
    }
    start()

    return () => {
      cancelled = true
      subRef.current?.remove()
      subRef.current = null
    }
  }, [requestId, driverId, active])

  return { permissionDenied }
}

/**
 * Lado del pasajero (o del conductor viendo su propio estado): escucha la
 * posición en vivo que comparte el conductor para este viaje puntual. Null
 * mientras el conductor todavía no ha compartido ninguna -- la pantalla debe
 * mostrar "esperando ubicación" en ese caso, nunca inventar un punto.
 */
export function useWatchLiveLocation(requestId: string | null): LivePoint | null {
  const [point, setPoint] = useState<LivePoint | null>(null)

  useEffect(() => {
    setPoint(null)
    if (!requestId) return

    ;(supabase.from as any)('live_locations')
      .select('lat, lng, updated_at')
      .eq('request_id', requestId)
      .maybeSingle()
      .then(({ data }: { data: any }) => {
        if (data) setPoint({ lat: (data as any).lat, lng: (data as any).lng, updatedAt: (data as any).updated_at })
      })

    const channel = supabase
      .channel(`live-location:${requestId}:${Date.now()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'live_locations', filter: `request_id=eq.${requestId}` },
        (payload) => {
          const row = payload.new as any
          if (payload.eventType === 'DELETE' || !row) {
            setPoint(null)
            return
          }
          setPoint({ lat: row.lat, lng: row.lng, updatedAt: row.updated_at })
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [requestId])

  return point
}
