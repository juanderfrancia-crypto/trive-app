import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { View, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, Linking } from 'react-native'
import { Image } from 'expo-image'
import { Text } from '../components/AppText'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useNavigation, useRoute } from '@react-navigation/native'
import { COLORS, TYPOGRAPHY, SPACING, RADIUS } from '../theme/theme'
import Icon from '../components/Icon'
import RouteLineMap from '../components/RouteLineMap'
import { useAppStore } from '../store/useAppStore'
import { supabase } from '../services/supabase'
import { useAirportNegotiation } from '../hooks/useAirportNegotiation'
import { useShareLiveLocation, useWatchLiveLocation } from '../hooks/useLiveLocation'
import { getCounterpartPhone } from '../services/profileColumns'
import { showError, showSuccess } from '../utils/showError'
import { AppAlert } from '../components/AppAlert'

// Margen para considerar la última posición "vieja" -- el conductor comparte
// cada ~12s (ver useShareLiveLocation); pasado esto perdió señal, bloqueó el
// teléfono o salió de la app (el permiso es solo primer plano, a propósito).
const STALE_MS = 2 * 60 * 1000

interface RequestRow {
  id: string
  passenger_id: string
  driver_id: string | null
  origin: string
  destination: string
  offered_price: number
  status: 'pending' | 'accepted' | 'in_progress' | 'completed' | 'cancelled'
  route_geometry: GeoJSON.LineString | null
}

export default function AirportTripStatusScreen() {
  const navigation = useNavigation<any>()
  const route = useRoute<any>()
  const {
    requestId,
    otherUserName: paramOtherUserName,
    otherUserAvatar: paramOtherUserAvatar,
    otherUserId: paramOtherUserId,
  } = route.params || {}
  const user = useAppStore((s) => s.user)
  const { startTrip, completeTrip } = useAirportNegotiation()

  const [request, setRequest] = useState<RequestRow | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  // Si se entra sin estos 3 (ej. desde una notificación, que solo trae
  // requestId), se derivan del viaje real y se completan con una consulta --
  // sin esto la pantalla quedaba en blanco para la otra persona.
  const [fetchedOther, setFetchedOther] = useState<{ name: string; avatarUrl: string | null } | null>(null)

  const isDriver = !!request && request.driver_id === user?.id
  const otherUserId = paramOtherUserId ?? (request ? (isDriver ? request.passenger_id : request.driver_id) : undefined)
  const otherUserName = paramOtherUserName ?? fetchedOther?.name
  const otherUserAvatar = paramOtherUserAvatar ?? fetchedOther?.avatarUrl ?? undefined

  useEffect(() => {
    if (paramOtherUserName || !otherUserId) return
    supabase
      .from('profiles')
      .select('name, avatar_url')
      .eq('id', otherUserId)
      .maybeSingle()
      .then(({ data }) => {
        if (data) setFetchedOther({ name: data.name, avatarUrl: data.avatar_url ?? null })
      })
  }, [paramOtherUserName, otherUserId])

  const loadRequest = useCallback(async () => {
    if (!requestId) return
    const { data } = await supabase
      .from('airport_requests')
      .select('id, passenger_id, driver_id, origin, destination, offered_price, status, route_geometry')
      .eq('id', requestId)
      .maybeSingle()
    if (data) setRequest(data as unknown as RequestRow)
    setLoading(false)
  }, [requestId])

  useEffect(() => { loadRequest() }, [loadRequest])

  // Mantiene el estado fresco si la otra persona inicia/completa el viaje
  // mientras esta pantalla está abierta (ej. el conductor toca "Iniciar viaje"
  // y el pasajero lo ve cambiar sin tener que salir y volver a entrar).
  useEffect(() => {
    if (!requestId) return
    const channel = supabase
      .channel(`airport-trip-status:${requestId}:${Date.now()}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'airport_requests', filter: `id=eq.${requestId}` },
        (payload) => setRequest(payload.new as unknown as RequestRow)
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [requestId])

  // No tiene sentido encender el GPS del conductor para un viaje que de
  // verdad no tiene mapa (geocodificación falló para ambos lados) -- nadie
  // podría verlo de todas formas, sería solo gasto de batería y datos.
  const isSharing = !!request && !!request.route_geometry && (request.status === 'accepted' || request.status === 'in_progress')
  const { permissionDenied } = useShareLiveLocation(
    isDriver ? requestId : null,
    isDriver ? (user?.id ?? null) : null,
    isDriver && isSharing
  )
  const liveLocation = useWatchLiveLocation(isSharing ? requestId : null)

  // La posición no cambia de "vieja" por sí sola -- nada más la actualiza, así
  // que se necesita un reloj propio para que el tag pase de "En vivo" a
  // "Última ubicación hace X" sin esperar un nuevo punto que puede no llegar.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!liveLocation) return
    const id = setInterval(() => setNow(Date.now()), 15000)
    return () => clearInterval(id)
  }, [liveLocation])

  const liveAgeMs = liveLocation ? now - new Date(liveLocation.updatedAt).getTime() : 0
  const liveStale = !!liveLocation && liveAgeMs > STALE_MS
  const liveLabel = useMemo(() => {
    if (!liveStale) return 'En vivo'
    const minutes = Math.max(1, Math.round(liveAgeMs / 60000))
    return `Última ubicación hace ${minutes} min`
  }, [liveStale, liveAgeMs])

  const handleStart = async () => {
    if (!request) return
    setBusy(true)
    try {
      await startTrip(request.id)
      setRequest((prev) => (prev ? { ...prev, status: 'in_progress' } : prev))
    } catch (err: any) {
      showError(err.message || 'No se pudo iniciar el viaje')
    } finally {
      setBusy(false)
    }
  }

  const handleComplete = () => {
    if (!request) return
    AppAlert.confirm({
      title: 'Marcar como completado',
      message: `¿Confirmas que el viaje con ${otherUserName || 'el pasajero'} ya se realizó?`,
      confirmText: 'Confirmar',
      onConfirm: async () => {
        setBusy(true)
        try {
          await completeTrip(request.id)
          showSuccess('Viaje completado.')
          navigation.goBack()
        } catch (err: any) {
          showError(err.message || 'No se pudo marcar como completado')
        } finally {
          setBusy(false)
        }
      },
    })
  }

  const handleCall = async () => {
    if (!otherUserId) return
    const phone = await getCounterpartPhone(otherUserId)
    if (phone) {
      Linking.openURL(`tel:${phone}`)
    } else {
      showError('No tenemos el número de este contacto en este momento. Puedes escribirle por el chat.')
    }
  }

  const statusLabel = request?.status === 'in_progress' ? 'Viaje en curso' : 'Viaje aceptado'

  if (loading) {
    return (
      <SafeAreaView style={s.safe}>
        <View style={s.center}><ActivityIndicator size="large" color={COLORS.primary} /></View>
      </SafeAreaView>
    )
  }

  if (!request) {
    return (
      <SafeAreaView style={s.safe}>
        <View style={s.header}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={s.backBtn} activeOpacity={0.7}>
            <Icon name="ChevronLeft" size={24} color={COLORS.textPrimary} />
          </TouchableOpacity>
        </View>
        <View style={s.center}>
          <Text style={s.emptyText}>Este viaje ya no está disponible.</Text>
        </View>
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={s.backBtn} activeOpacity={0.7}>
          <Icon name="ChevronLeft" size={24} color={COLORS.textPrimary} />
        </TouchableOpacity>
        <View style={s.headerHero}>
          <Text style={s.headerTitle}>{statusLabel}</Text>
          <Text style={s.headerSub} numberOfLines={1}>{request.origin} → {request.destination}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
        <View style={s.otherRow}>
          {otherUserAvatar ? (
            <Image source={{ uri: otherUserAvatar }} style={s.avatar} />
          ) : (
            <View style={[s.avatar, s.avatarFallback]}>
              <Icon name="User" size={18} color={COLORS.primary} />
            </View>
          )}
          <View style={s.otherInfo}>
            <Text style={s.otherName} numberOfLines={1}>{otherUserName || (isDriver ? 'Pasajero' : 'Conductor')}</Text>
            <Text style={s.otherSub}>{isDriver ? 'Tu pasajero' : 'Tu conductor'} · {request.offered_price.toLocaleString('es-CO')}</Text>
          </View>
          <TouchableOpacity style={s.callBtn} onPress={handleCall} activeOpacity={0.8}>
            <Icon name="Phone" size={18} color={COLORS.primary} />
          </TouchableOpacity>
          <TouchableOpacity
            style={s.chatBtn}
            onPress={() => navigation.navigate('NegotiationChat', {
              requestId: request.id,
              driverId: isDriver ? (user?.id ?? '') : (request.driver_id ?? ''),
              driverName: otherUserName || 'Conductor',
              otherUserId: otherUserId ?? (isDriver ? request.passenger_id : request.driver_id),
            })}
            activeOpacity={0.8}
          >
            <Icon name="MessageCircle" size={18} color={COLORS.primary} />
          </TouchableOpacity>
        </View>

        {request.route_geometry ? (
          <View style={s.mapWrap}>
            <RouteLineMap
              geometry={request.route_geometry}
              height={220}
              originLabel={request.origin}
              destinationLabel={request.destination}
              liveMarker={liveLocation}
              liveStale={liveStale}
              liveLabel={liveLabel}
            />
            {!liveLocation && (
              <Text style={s.mapHint}>
                {isDriver
                  ? (permissionDenied
                      ? 'Activa el permiso de ubicación para que tu pasajero vea por dónde vienes.'
                      : 'Compartiendo tu ubicación con el pasajero…')
                  : 'Esperando la ubicación del conductor…'}
              </Text>
            )}
            {liveStale && (
              <Text style={s.mapHint}>
                {isDriver
                  ? 'Tu ubicación no se está actualizando. Revisa tu señal o que la app esté abierta.'
                  : 'El conductor no ha actualizado su ubicación recientemente.'}
              </Text>
            )}
          </View>
        ) : (
          <View style={s.noMapWrap}>
            <Icon name="MapPin" size={28} color={COLORS.textTertiary} />
            <Text style={s.mapHint}>Este viaje no tiene mapa (se publicó sin elegir los puntos exactos).</Text>
          </View>
        )}

        {isDriver && request.status === 'accepted' && (
          <TouchableOpacity style={s.primaryBtn} onPress={handleStart} disabled={busy} activeOpacity={0.85}>
            {busy ? <ActivityIndicator color={COLORS.white} /> : <Text style={s.primaryBtnText}>Iniciar viaje</Text>}
          </TouchableOpacity>
        )}
        {isDriver && request.status === 'in_progress' && (
          <TouchableOpacity style={s.primaryBtn} onPress={handleComplete} disabled={busy} activeOpacity={0.85}>
            {busy ? <ActivityIndicator color={COLORS.white} /> : <Text style={s.primaryBtnText}>Completar viaje</Text>}
          </TouchableOpacity>
        )}
      </ScrollView>
    </SafeAreaView>
  )
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: SPACING.xl },
  emptyText: { ...TYPOGRAPHY.body, color: COLORS.textSecondary, textAlign: 'center' },

  header: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, paddingHorizontal: SPACING.lg, paddingVertical: SPACING.md },
  backBtn: { width: 40, height: 40, justifyContent: 'center' },
  headerHero: { flex: 1, gap: 2 },
  headerTitle: { ...TYPOGRAPHY.h4, color: COLORS.textPrimary, fontWeight: TYPOGRAPHY.weight.extrabold },
  headerSub: { ...TYPOGRAPHY.caption, color: COLORS.textSecondary },

  scroll: { padding: SPACING.lg, gap: SPACING.lg, paddingBottom: SPACING.xxl },

  otherRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  avatar: { width: 44, height: 44, borderRadius: 22 },
  avatarFallback: { backgroundColor: COLORS.primaryTint, alignItems: 'center', justifyContent: 'center' },
  otherInfo: { flex: 1, gap: 2, minWidth: 0 },
  otherName: { ...TYPOGRAPHY.bodyMedium, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.textPrimary },
  otherSub: { ...TYPOGRAPHY.caption, color: COLORS.textSecondary },
  callBtn: {
    width: 40, height: 40, borderRadius: RADIUS.full, backgroundColor: COLORS.primaryTint,
    alignItems: 'center', justifyContent: 'center',
  },
  chatBtn: {
    width: 40, height: 40, borderRadius: RADIUS.full, backgroundColor: COLORS.primaryTint,
    alignItems: 'center', justifyContent: 'center',
  },

  mapWrap: { gap: SPACING.sm },
  mapHint: { ...TYPOGRAPHY.caption, color: COLORS.textTertiary, textAlign: 'center' },
  noMapWrap: { alignItems: 'center', gap: SPACING.sm, paddingVertical: SPACING.xl },

  primaryBtn: {
    height: 52, borderRadius: RADIUS.lg, backgroundColor: COLORS.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  primaryBtnText: { ...TYPOGRAPHY.button, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.white },
})
