/**
 * realtimeSubscriptions.ts
 *
 * Suscripción realtime de Supabase para calificaciones de viaje.
 */

import { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from './supabase'

export interface RealtimeSubscriptionHandlers {
  onInsert?: (data: any) => void
  onUpdate?: (data: any) => void
  onDelete?: (data: any) => void
  onError?: (error: Error) => void
}

/**
 * Suscribirse a cambios en calificaciones de un viaje
 */
export function subscribeToTripRatings(
  requestId: string,
  handlers: RealtimeSubscriptionHandlers
): RealtimeChannel {
  const channel = supabase
    .channel(`trip_ratings_${requestId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'trip_ratings',
        filter: `trip_id=eq.${requestId}`,
      },
      (payload) => {
        try {
          if (payload.eventType === 'INSERT') {
            handlers.onInsert?.(payload.new)
          }
        } catch (error: any) {
          handlers.onError?.(error)
        }
      }
    )
    .subscribe()

  return channel
}
