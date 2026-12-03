import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { View, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, RefreshControl, Share, StatusBar, Linking } from 'react-native'
import { Text } from '../components/AppText'
import { LinearGradient } from 'expo-linear-gradient'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useFocusEffect, useIsFocused } from '@react-navigation/native'
import { useNavigation } from '@react-navigation/native'
import { COLORS, TYPOGRAPHY, SPACING, RADIUS, SHADOWS } from '../theme/theme'
import Illustration from '../components/illustrations/Illustration'
import { useAppStore } from '../store/useAppStore'
import { supabase } from '../services/supabase'
import { useCreateRouteGate } from '../hooks/useCreateRouteGate'
import { TripMessagesModal } from '../components/TripMessagesModal'
import { getTripUnreadCountFrom, subscribeTripMessages } from '../services/trip_messages'
import { withTimeout } from '../utils/withTimeout'
import Icon, { type IconName } from '../components/Icon'
import PublishSheet from '../components/driver/PublishSheet'
import { showError, showSuccess } from '../utils/showError'
import { AppAlert } from '../components/AppAlert'
import { formatCountdown } from '../hooks/useUpcomingTrip'
import MiniMapPreview from '../components/MiniMapPreview'
import RouteLineMap from '../components/RouteLineMap'
import { tripProgressFraction } from '../utils/routeProgress'

interface Passenger {
  booking_id: string
  passenger_id: string
  payment_method?: string
  name: string
  email: string
  phone: string
  seat_number: number
  booking_status: string
  created_at: string
  dropoff_point?: string
  dropoff_point_custom?: boolean
  pickup_point?: string
  pickup_point_custom?: boolean
  pickup_lat?: number
  pickup_lng?: number
}

interface DriverRoute {
  id: string
  origin: string
  destination: string
  departure_time: string
  arrival_time: string
  price_per_seat: number
  total_seats: number
  available_seats: number
  vehicle_make: string
  vehicle_plate: string
  vehicle_color: string
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled'
  created_at: string
  passengers?: Passenger[]
  route_geometry?: GeoJSON.LineString | null
  pickup_point?: string
  dropoff_point?: string
  route_via?: string
}

export default function DriverPanelScreen() {
  const insets = useSafeAreaInsets()
  const navigation = useNavigation()
  const isFocused = useIsFocused()
  const user = useAppStore(s => s.user)
  const [routes, setRoutes] = useState<DriverRoute[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [updatingRouteId, setUpdatingRouteId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const { approvalStatus, checkingApproval, goToCreateRoute } = useCreateRouteGate(user?.id)
  const [showPublishSheet, setShowPublishSheet] = useState(false)
  const pollingIntervalRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isFetchingRef = useRef(false)
  const failureCountRef = useRef(0)
  const [selectedChat, setSelectedChat] = useState<{
    tripId: string
    otherUserId: string
    otherUserName: string
    origin: string
    destination: string
    departureTime: string
  } | null>(null)
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({})
  const msgChannelsRef = useRef<Map<string, () => void>>(new Map())
  // Checklist local (no persistido) de paradas de recogida ya hechas durante
  // el viaje en curso -- solo ayuda visual al conductor, se reinicia si cierra la app.
  const [pickedUpIds, setPickedUpIds] = useState<Set<string>>(new Set())
  const togglePickedUp = (bookingId: string) => {
    setPickedUpIds((prev) => {
      const next = new Set(prev)
      if (next.has(bookingId)) next.delete(bookingId)
      else next.add(bookingId)
      return next
    })
  }

  // Con varias rutas programadas, mostrar el detalle completo de todas apiladas
  // obligaba a un scroll enorme. Ahora solo se ve el detalle de UNA a la vez,
  // elegida con las pastillas de arriba (por hora de salida) -- ver render más abajo.
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null)
  useEffect(() => {
    if (routes.length === 0) { setSelectedRouteId(null); return }
    if (!selectedRouteId || !routes.some((r) => r.id === selectedRouteId)) {
      setSelectedRouteId(routes[0].id)
    }
  }, [routes, selectedRouteId])
  const visibleRoute = routes.find((r) => r.id === selectedRouteId) ?? routes[0] ?? null

  const handleCallPassenger = (phone?: string) => {
    if (phone) {
      Linking.openURL(`tel:${phone}`)
    } else {
      showError('No tenemos el número de este pasajero en este momento. Puedes escribirle por el chat.')
    }
  }

  const loadUnreadCounts = useCallback(async (loadedRoutes: DriverRoute[]) => {
    if (!user?.id) return
    const counts: Record<string, number> = {}
    for (const route of loadedRoutes) {
      for (const p of route.passengers || []) {
        const key = `${route.id}-${p.passenger_id}`
        counts[key] = await getTripUnreadCountFrom(route.id, user.id, p.passenger_id)
      }
    }
    setUnreadCounts(counts)
  }, [user?.id])

  const fetchDriverRoutes = useCallback(async () => {
    if (!user?.id) return
    if (isFetchingRef.current) return
    isFetchingRef.current = true
    try {
      // 🔧 FIX: Usar JOIN en lugar de queries O(n²)
      // Obtener rutas CON bookings y perfiles en 1 sola query
      const { data, error } = await withTimeout(
        Promise.resolve(
          supabase
            .from('routes')
            .select(`
              *,
              bookings(
                id,
                passenger_id,
                seat_number,
                booking_status,
                payment_method,
                created_at,
                dropoff_point,
                dropoff_point_custom,
                pickup_point,
                pickup_point_custom,
                pickup_lat,
                pickup_lng,
                passenger:profiles!passenger_id(id, name, email)
              )
            `)
            .eq('driver_id', user.id)
            .in('status', ['scheduled', 'in_progress'])
            .order('departure_time', { ascending: true })
        )
      )

      if (error) throw error

      // Teléfonos de pasajeros confirmados: la base solo los libera al conductor de cada ruta.
      // Una sola llamada con todos los IDs de ruta, en vez de una llamada por ruta.
      const routeIds = (data || []).map((route: any) => route.id)
      const phonesByRoute = new Map<string, Map<string, string>>()
      if (routeIds.length > 0) {
        const { data: phoneRows } = await withTimeout(
          Promise.resolve(supabase.rpc('get_route_passenger_phones_batch', { p_route_ids: routeIds }))
        )
        for (const row of (phoneRows as any[]) || []) {
          if (!phonesByRoute.has(row.route_id)) phonesByRoute.set(row.route_id, new Map())
          phonesByRoute.get(row.route_id)!.set(row.passenger_id, row.phone)
        }
      }

      const routesWithPassengers = (data || []).map((route: any) => {
        const routePhones = phonesByRoute.get(route.id) ?? new Map()
        const activeBookings = (route.bookings || []).filter((b: any) =>
          ['confirmed', 'awaiting_confirmation', 'completed', 'disputed'].includes(b.booking_status)
        )
        const passengers: Passenger[] = activeBookings.map((b: any) => ({
          booking_id: b.id,
          passenger_id: b.passenger_id,
          name: b.passenger?.name || `Pasajero ${b.seat_number}`,
          email: b.passenger?.email || '',
          phone: routePhones.get(b.passenger_id) || '',
          seat_number: b.seat_number,
          booking_status: b.booking_status,
          payment_method: b.payment_method || 'cash',
          created_at: b.created_at,
          dropoff_point: b.dropoff_point || route.destination,
          dropoff_point_custom: b.dropoff_point_custom || false,
          pickup_point: b.pickup_point || route.pickup_point || route.origin,
          pickup_point_custom: b.pickup_point_custom || false,
          pickup_lat: b.pickup_lat ?? undefined,
          pickup_lng: b.pickup_lng ?? undefined,
        }))
        return { ...route, passengers }
      })

      failureCountRef.current = 0
      setRoutes(routesWithPassengers)
      loadUnreadCounts(routesWithPassengers)

      // 🔧 FIX: Limpiar listeners de rutas que ya no existen (memory leak prevention)
      const currentRouteIds = new Set(routesWithPassengers.map(r => r.id))
      const staleRoutes = Array.from(msgChannelsRef.current.keys()).filter(routeId => !currentRouteIds.has(routeId))
      for (const staleRouteId of staleRoutes) {
        const unsub = msgChannelsRef.current.get(staleRouteId)
        if (unsub) {
          unsub()  // Ejecutar cleanup
          msgChannelsRef.current.delete(staleRouteId)
          console.log(`✅ Listener limpiado para ruta eliminada: ${staleRouteId}`)
        }
      }

      // Suscribir canales de mensajes para cada ruta nueva
      for (const route of routesWithPassengers) {
        if (!msgChannelsRef.current.has(route.id)) {
          const unsub = subscribeTripMessages(route.id, user!.id, null, (msg) => {
            const key = `${route.id}-${msg.from_user_id}`
            setUnreadCounts((prev) => ({
              ...prev,
              [key]: (prev[key] ?? 0) + 1,
            }))
          })
          msgChannelsRef.current.set(route.id, unsub)
        }
      }
    } catch (err: any) {
      failureCountRef.current += 1
      if (__DEV__) console.error('Error fetching routes:', err)
    } finally {
      isFetchingRef.current = false
      setLoading(false)
      setRefreshing(false)
    }
  }, [user?.id, loadUnreadCounts])

  useEffect(() => {
    fetchDriverRoutes()
  }, [fetchDriverRoutes])


  // Realtime: detecta nuevas reservas y cambios de estado en tiempo real
  useFocusEffect(
    useCallback(() => {
      if (!user?.id) return
      failureCountRef.current = 0
      fetchDriverRoutes()

      // Suscripción 1: cambios en rutas del conductor (cancelaciones, estado)
      const routesChannel = supabase
        .channel(`driver-routes:${user.id}:${Date.now()}`)
        .on('postgres_changes',
          { event: '*', schema: 'public', table: 'routes', filter: `driver_id=eq.${user.id}` },
          () => { fetchDriverRoutes() }
        )
        .subscribe()

      // Suscripción 2: nuevas reservas o cambios en bookings
      // No se puede filtrar por driver_id directamente en bookings, se verifica en el callback
      const bookingsChannel = supabase
        .channel(`driver-bookings:${user.id}:${Date.now()}`)
        .on('postgres_changes',
          { event: '*', schema: 'public', table: 'bookings' },
          () => { fetchDriverRoutes() }
        )
        .subscribe()

      // Polling de respaldo cada 60s (por si Realtime falla) - CON EXPONENTIAL BACKOFF
      const maxRetries = 5
      const baseDelay = 60000  // 60 segundos
      
      const scheduleNext = (retryCount = 0) => {
        if (retryCount >= maxRetries) {
          console.warn('⚠️ Polling pausado tras', maxRetries, 'fallos. Presiona refresh para reintentar.')
          return  // STOP: No schedule siguiente
        }

        const delay = baseDelay * Math.pow(1.5, retryCount)  // 60s → 90s → 135s → 202s → 303s
        
        pollingIntervalRef.current = setTimeout(async () => {
          try {
            await fetchDriverRoutes()
            failureCountRef.current = 0  // Reset en éxito
            scheduleNext(0)  // Volver a reintentar con delay base
          } catch (err) {
            failureCountRef.current += 1
            console.error(`❌ Polling fallo ${failureCountRef.current}/${maxRetries}:`, err)
            scheduleNext(failureCountRef.current)  // Reintentar con backoff
          }
        }, delay)
      }
      scheduleNext()

      return () => {
        if (pollingIntervalRef.current) {
          clearTimeout(pollingIntervalRef.current)
          pollingIntervalRef.current = null
        }
        supabase.removeChannel(routesChannel)
        supabase.removeChannel(bookingsChannel)
        msgChannelsRef.current.forEach((unsub) => unsub())
        msgChannelsRef.current.clear()
      }
    }, [fetchDriverRoutes, user?.id])
  )

  const onRefresh = () => {
    setRefreshing(true)
    fetchDriverRoutes()
  }

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])

  const cancelRoute = async (routeId: string) => {
    try {
      setUpdatingRouteId(routeId)
      const { data, error } = await supabase.rpc('driver_cancel_route', { p_route_id: routeId })
      if (error) throw error
      const result = data as { refunded: boolean; message: string }
      setRoutes((prevRoutes) => prevRoutes.filter((route) => route.id !== routeId))
      showSuccess(result.message)
    } catch (err: any) {
      showError(err.message || 'No se pudo cancelar el viaje')
    } finally {
      setUpdatingRouteId(null)
    }
  }

  const updateRouteStatus = async (routeId: string, newStatus: string) => {
    try {
      setUpdatingRouteId(routeId)
      
      // El servidor valida la transición, cambia reservas y notifica a los pasajeros
      const { error } = await supabase.rpc('driver_set_route_status', {
        p_route_id: routeId,
        p_status: newStatus,
      })

      if (error) throw error

      // Actualizar estado local inmediatamente para que no desaparezcan los pasajeros
      setRoutes((prevRoutes) =>
        prevRoutes.map((route) =>
          route.id === routeId ? { ...route, status: newStatus as any } : route
        )
      )

      // driver_set_route_status ya notifica a cada pasajero confirmado en el
      // servidor (tipo 'trip_started'); no se duplica aquí desde el cliente.

      showSuccess(
        newStatus === 'in_progress'
          ? '¡Viaje iniciado! Los pasajeros han sido notificados.'
          : newStatus === 'completed'
          ? 'Viaje completado. ¡Buen trabajo!'
          : 'Viaje cancelado.'
      )

      // Refetch en background para sincronizar
      setTimeout(() => {
        fetchDriverRoutes()
      }, 1000)
    } catch (err: any) {
      // Los mensajes de negocio (RAISE EXCEPTION en driver_set_route_status, código
      // P0001) sí son para el usuario ("No puedes completar un viaje antes de su hora
      // de salida"). Cualquier otro error (de Postgres, de red, etc.) es técnico y no
      // debe mostrarse tal cual — solo queda en consola para depurar.
      const isBusinessMessage = err?.code === 'P0001' && !!err.message
      if (__DEV__ && !isBusinessMessage) console.error('updateRouteStatus error:', err)
      showError(isBusinessMessage ? err.message : 'No se pudo actualizar el viaje. Intenta de nuevo.')
    } finally {
      setUpdatingRouteId(null)
    }
  }

  const formatTime = (dateString: string) => {
    const date = new Date(dateString)
    return date.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })
  }

  const countdownLabel = (dateString: string, nowMs: number) => {
    const minutes = Math.ceil((new Date(dateString).getTime() - nowMs) / 60000)
    if (minutes <= 0) return 'Hora de salida: sal ahora o cancela'
    return `Sale en ${formatCountdown(minutes)}`
  }

  const formatDate = (dateString: string) => {
    const date = new Date(dateString)
    return date.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })
  }

  const shareRoute = async (route: DriverRoute) => {
    const date = formatDate(route.departure_time)
    const time = formatTime(route.departure_time)
    const seats = route.available_seats
    const price = route.price_per_seat.toLocaleString('es-CO')
    const message =
      `🚗 *Viaje disponible — Trive*\n\n` +
      `📍 ${route.origin} → ${route.destination}\n` +
      `🗓 ${date}  🕐 ${time}\n` +
      `💺 ${seats} cupo${seats !== 1 ? 's' : ''} disponible${seats !== 1 ? 's' : ''}\n` +
      `💵 $${price} por persona\n` +
      `🚘 ${route.vehicle_color} · ${route.vehicle_make} · ${route.vehicle_plate}\n\n` +
      `Reserva tu cupo en la app *Trive* 👇`
    try {
      await Share.share({ message })
    } catch (_e) {}
  }

  const getSeatsFilled = (route: DriverRoute) => {
    // Contar directamente los pasajeros confirmados en lugar de confiar en available_seats
    return route.passengers ? route.passengers.length : 0
  }

  const getStatusInfo = (status: string): { label: string; color: string; icon: IconName } => {
    switch (status) {
      case 'scheduled':
        return { label: 'Programado', color: COLORS.info, icon: 'Clock' }
      case 'in_progress':
        return { label: 'En curso', color: COLORS.warning, icon: 'Car' }
      case 'completed':
        return { label: 'Completado', color: COLORS.primary, icon: 'CircleCheck' }
      case 'cancelled':
        return { label: 'Cancelado', color: COLORS.error, icon: 'CircleX' }
      default:
        return { label: status, color: COLORS.textSecondary, icon: 'CircleHelp' }
    }
  }

  // 📍 Agrupar pasajeros por parada de desembarque
  const groupPassengersByDropoff = (passengers: Passenger[]) => {
    const grouped: { [key: string]: { passengers: Passenger[]; count: number; isCustom: boolean } } = {}

    passengers.forEach((passenger) => {
      const dropoff = passenger.dropoff_point || 'Destino final'
      if (!grouped[dropoff]) {
        grouped[dropoff] = {
          passengers: [],
          count: 0,
          isCustom: passenger.dropoff_point_custom || false,
        }
      }
      grouped[dropoff].passengers.push(passenger)
      grouped[dropoff].count += 1
    })

    return Object.entries(grouped)
      .map(([dropoff, data]) => ({
        dropoff,
        ...data,
      }))
      .sort((a, b) => b.count - a.count)
  }

  // Antes se llamaba directo en el JSX (línea del .map() de pasajeros), recalculando
  // el agrupamiento + sort en cada render de la pantalla aunque no cambiaran los
  // pasajeros. Ahora se precalcula una sola vez por ruta y solo se recalcula cuando
  // cambia `routes`.
  const passengersByDropoffByRoute = useMemo(() => {
    const map = new Map<string, ReturnType<typeof groupPassengersByDropoff>>()
    for (const route of routes) {
      map.set(route.id, groupPassengersByDropoff(route.passengers ?? []))
    }
    return map
  }, [routes])

  // 🚩 Paradas de recogida fuera del origen (ej. "Ciudad del Sur" en el camino
  // a Cali) -- antes esto solo era una notita bajo el nombre del pasajero,
  // fácil de pasar por alto. Ahora se destaca en su propia sección.
  const groupPassengersByPickup = (passengers: Passenger[]) => {
    const grouped: { [key: string]: Passenger[] } = {}
    passengers.forEach((passenger) => {
      if (!passenger.pickup_point_custom) return
      const pickup = passenger.pickup_point || 'Punto personalizado'
      if (!grouped[pickup]) grouped[pickup] = []
      grouped[pickup].push(passenger)
    })
    return Object.entries(grouped).map(([pickup, stopPassengers]) => {
      // Si alguno de este grupo tiene coordenadas reales (eligió el punto en
      // el mapa), se usan para el mini-mapa del grupo. Si nadie las tiene
      // (todos escribieron el texto a mano), simplemente no hay mini-mapa.
      const withCoords = stopPassengers.find((p) => p.pickup_lat != null && p.pickup_lng != null)
      return {
        pickup,
        passengers: stopPassengers,
        lat: withCoords?.pickup_lat,
        lng: withCoords?.pickup_lng,
      }
    })
  }

  const pickupStopsByRoute = useMemo(() => {
    const map = new Map<string, ReturnType<typeof groupPassengersByPickup>>()
    for (const route of routes) {
      map.set(route.id, groupPassengersByPickup(route.passengers ?? []))
    }
    return map
  }, [routes])

  // Antes de iniciar el viaje, si hay paradas de recogida fuera del origen,
  // se le recuerda al conductor para que no se le olviden al salir.
  const handleStartTrip = (route: DriverRoute) => {
    const pickupStops = pickupStopsByRoute.get(route.id) ?? []
    if (pickupStops.length === 0) {
      updateRouteStatus(route.id, 'in_progress')
      return
    }
    const totalPassengers = pickupStops.reduce((sum, s) => sum + s.passengers.length, 0)
    const places = pickupStops.map((s) => s.pickup).join(', ')
    AppAlert.confirm({
      title: 'Tienes paradas antes de salir',
      message: `Recuerda recoger a ${totalPassengers} pasajero${totalPassengers !== 1 ? 's' : ''} en: ${places}.`,
      confirmText: 'Listo, salir ahora',
      cancelText: 'Esperar',
      onConfirm: () => updateRouteStatus(route.id, 'in_progress'),
    })
  }

  if (loading) {
    return (
      <View style={[styles.safeContainer, styles.centered]}>
        <ActivityIndicator size="large" color={COLORS.primary} />
        <Text style={styles.loadingText}>Cargando tus rutas...</Text>
      </View>
    )
  }

  return (
    <View style={styles.safeContainer}>
      {/* Solo mientras esta pantalla está enfocada: al navegar a otra (ej. Crear
          nueva ruta) este componente se desmonta y RN devuelve el control a la
          StatusBar global de App.tsx (estilo oscuro) -- antes quedaba montada
          de fondo en el stack y su "light-content" se filtraba a la pantalla
          siguiente, donde se veía invisible sobre fondo claro (24-nov-2026). */}
      {isFocused && <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />}
      {/* Header */}
      <LinearGradient
        colors={[COLORS.primaryDark, COLORS.primary, COLORS.primaryLight]}
        start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={[styles.header, { paddingTop: insets.top + 8 }]}
      >
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
        >
          <Icon name="ChevronLeft" size={24} color="#fff" />
        </TouchableOpacity>
        <View style={styles.headerContent}>
          <Text style={styles.title}>Panel del Conductor</Text>
          <Text style={styles.subtitle}>
            {routes.length > 0
              ? `${routes.length} viaje${routes.length !== 1 ? 's' : ''} activo${routes.length !== 1 ? 's' : ''}`
              : 'Sin viajes activos'}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.addBtn}
          onPress={() => setShowPublishSheet(true)}
          activeOpacity={0.8}
        >
          <Icon name="Plus" size={24} color="#fff" />
        </TouchableOpacity>
      </LinearGradient>

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[COLORS.primary]} />
        }
      >
        {routes.length === 0 ? (
          <View style={styles.emptyState}>
            <Illustration name="noData" width={170} />
            <Text style={styles.emptyTitle}>No tienes viajes activos</Text>
            <Text style={styles.emptyText}>
              Crea una ruta para empezar a recibir pasajeros
            </Text>
            {checkingApproval ? (
              <ActivityIndicator size="large" color={COLORS.primary} style={{ marginTop: SPACING.lg }} />
            ) : (
              <>
                <TouchableOpacity
                  style={[
                    styles.createRouteBtn,
                    !approvalStatus?.canCreateRoutes && styles.createRouteBtnDisabled,
                  ]}
                  onPress={goToCreateRoute}
                  disabled={!approvalStatus?.canCreateRoutes}
                >
                  <Icon name="CirclePlus" size={20} color={!approvalStatus?.canCreateRoutes ? COLORS.textTertiary : COLORS.textInverse} />
                  <Text style={[styles.createRouteBtnText, !approvalStatus?.canCreateRoutes && styles.createRouteBtnTextDisabled]}>
                    Crear nueva ruta
                  </Text>
                </TouchableOpacity>
                {!approvalStatus?.canCreateRoutes && approvalStatus && (
                  <Text style={styles.documentsPendingText}>
                    {approvalStatus.pendingDocuments.length > 0
                      ? `Doctos. pendientes: ${approvalStatus.pendingDocuments.join(', ')}`
                      : 'Verifica tu estado'}
                  </Text>
                )}
              </>
            )}
          </View>
        ) : (
          <>
            {routes.length > 1 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.routeTabsRow}
              >
                {routes.map((r) => {
                  const active = r.id === visibleRoute?.id
                  return (
                    <TouchableOpacity
                      key={r.id}
                      style={[styles.routeTab, active && styles.routeTabActive]}
                      onPress={() => setSelectedRouteId(r.id)}
                      activeOpacity={0.8}
                    >
                      {r.status === 'in_progress' && <View style={styles.routeTabLiveDot} />}
                      <Text style={[styles.routeTabText, active && styles.routeTabTextActive]}>
                        {formatTime(r.departure_time)}
                      </Text>
                    </TouchableOpacity>
                  )
                })}
              </ScrollView>
            )}
            {visibleRoute && (() => {
            const route = visibleRoute
            const seatsFilled = getSeatsFilled(route)
            const isFull = route.available_seats === 0
            const statusInfo = getStatusInfo(route.status)
            const isUpdating = updatingRouteId === route.id

            const isInProgress = route.status === 'in_progress'

            return (
              <View key={route.id} style={[styles.routeCard, isInProgress && styles.routeCardActive]}>

                {/* Banner EN CURSO */}
                {isInProgress && (
                  <View style={styles.inProgressBanner}>
                    <View style={styles.liveDot}>
                      <View style={styles.liveDotInner} />
                    </View>
                    <Text style={styles.inProgressLabel}>VIAJE EN CURSO</Text>
                    <Text style={styles.inProgressTime}>Salida {formatTime(route.departure_time)}</Text>
                  </View>
                )}

                {/* Route Header */}
                <View style={styles.routeHeader}>
                  <View style={styles.routeTrackWrap}>
                    <View style={styles.routeTrackDot} />
                    <View style={styles.routeTrackLine} />
                    <View style={[styles.routeTrackDot, styles.routeTrackDotEnd]} />
                  </View>
                  <View style={styles.routeInfo}>
                    <Text style={styles.originText} numberOfLines={1}>{route.origin}</Text>
                    <Text style={styles.destText} numberOfLines={1}>{route.destination}</Text>
                    <Text style={styles.routeDateTime}>
                      {formatDate(route.departure_time)} · {formatTime(route.departure_time)}
                    </Text>
                    {route.status === 'scheduled' && (
                      <Text style={styles.countdown}>{countdownLabel(route.departure_time, now)}</Text>
                    )}
                  </View>
                  <View style={[styles.statusBadge, { backgroundColor: statusInfo.color + '20' }]}>
                    <Icon name={statusInfo.icon} size={13} color={statusInfo.color} />
                    <Text style={[styles.statusText, { color: statusInfo.color }]}>
                      {statusInfo.label}
                    </Text>
                  </View>
                </View>

                {/* Vehicle Info */}
                <View style={styles.vehicleRow}>
                  {route.vehicle_make ? (
                    <View style={styles.vehiclePill}>
                      <Icon name="Car" size={12} color={COLORS.primary} />
                      <Text style={styles.vehiclePillText}>{route.vehicle_make}</Text>
                    </View>
                  ) : null}
                  {route.vehicle_color ? (
                    <View style={styles.vehiclePill}>
                      <Icon name="Palette" size={12} color={COLORS.primary} />
                      <Text style={styles.vehiclePillText}>{route.vehicle_color}</Text>
                    </View>
                  ) : null}
                  {route.vehicle_plate ? (
                    <View style={[styles.vehiclePill, styles.vehiclePlatePill]}>
                      <Icon name="CreditCard" size={12} color={COLORS.primaryDark} />
                      <Text style={styles.vehiclePlateText}>{route.vehicle_plate}</Text>
                    </View>
                  ) : null}
                </View>

                {route.route_geometry && (
                  <View style={styles.routeLineWrap}>
                    <RouteLineMap
                      geometry={route.route_geometry}
                      height={180}
                      originLabel={route.pickup_point}
                      destinationLabel={route.dropoff_point}
                      progress={tripProgressFraction(route.status, route.departure_time, route.arrival_time, new Date(now))}
                    />
                    {!!route.route_via && (
                      <View style={styles.routeViaRow}>
                        <Icon name="Route" size={13} color={COLORS.primary} />
                        <Text style={styles.routeViaText} numberOfLines={1}>
                          <Text style={styles.routeViaPrefix}>Voy por </Text>
                          <Text style={styles.routeViaName}>{route.route_via}</Text>
                        </Text>
                      </View>
                    )}
                  </View>
                )}

                <View style={styles.sectionDivider} />

                {/* Seats Status */}
                <View style={styles.seatsSection}>
                  <View style={styles.seatsHeader}>
                    <Text style={styles.seatsTitle}>Asientos</Text>
                    <Text style={styles.seatsCount}>
                      {seatsFilled}/{route.total_seats} ocupados
                    </Text>
                  </View>
                  <View style={styles.seatsBar}>
                    {Array.from({ length: Math.min(route.total_seats, 10) }).map((_, index) => (
                      <View
                        key={index}
                        style={[styles.seatDot, index < seatsFilled ? styles.seatFilled : styles.seatEmpty]}
                      >
                        <Icon
                          name={index < seatsFilled ? 'User' : 'User'}
                          size={13}
                          color={index < seatsFilled ? '#fff' : COLORS.textTertiary}
                        />
                      </View>
                    ))}
                    {route.total_seats > 10 && (
                      <View style={styles.seatsMore}>
                        <Text style={styles.seatsMoreText}>+{route.total_seats - 10}</Text>
                      </View>
                    )}
                  </View>
                  {isFull && (
                    <View style={styles.fullBadge}>
                      <Icon name="CircleCheck" size={16} color={COLORS.success} />
                      <Text style={styles.fullText}>Cupo lleno</Text>
                    </View>
                  )}
                </View>

                {/* Paradas de recogida fuera del origen (ej. "Ciudad del Sur") */}
                {(pickupStopsByRoute.get(route.id)?.length ?? 0) > 0 && (
                  <>
                    <View style={styles.sectionDivider} />
                    <View style={styles.pickupStopsSection}>
                      <View style={styles.sectionTitleRow}>
                        <Icon name="Flag" size={14} color={COLORS.warningDark} />
                        <Text style={styles.sectionTitle}>Paradas en el camino</Text>
                      </View>
                      {(pickupStopsByRoute.get(route.id) ?? []).map((stop, idx) => (
                        <View key={idx} style={styles.pickupStopItem}>
                          {stop.lat != null && stop.lng != null && (
                            <View style={styles.pickupStopMapWrap}>
                              <MiniMapPreview lat={stop.lat} lng={stop.lng} height={100} />
                            </View>
                          )}
                          <View style={styles.pickupStopHeader}>
                            <Text style={styles.pickupStopLocation} numberOfLines={1}>{stop.pickup}</Text>
                            <Text style={styles.pickupStopCount}>
                              {stop.passengers.length} pasajero{stop.passengers.length !== 1 ? 's' : ''}
                            </Text>
                          </View>
                          {stop.passengers.map((p) => {
                            const done = pickedUpIds.has(p.booking_id)
                            return (
                              <View key={p.booking_id} style={styles.pickupStopPassengerRow}>
                                <Text style={[styles.pickupStopPassengerName, done && styles.pickupStopPassengerNameDone]}>
                                  {p.name}
                                </Text>
                                {route.status === 'in_progress' && (
                                  <TouchableOpacity
                                    style={styles.pickedUpToggle}
                                    onPress={() => togglePickedUp(p.booking_id)}
                                    activeOpacity={0.7}
                                  >
                                    <Icon name={done ? 'CircleCheck' : 'Circle'} size={14} color={done ? COLORS.success : COLORS.textTertiary} />
                                    <Text style={[styles.pickedUpToggleText, done && styles.pickedUpToggleTextDone]}>
                                      {done ? 'Recogido' : 'Marcar recogido'}
                                    </Text>
                                  </TouchableOpacity>
                                )}
                              </View>
                            )
                          })}
                        </View>
                      ))}
                    </View>
                  </>
                )}

                {/* Passengers List - Grouped by Dropoff Point */}
                {route.passengers && route.passengers.length > 0 && (
                  <>
                    <View style={styles.sectionDivider} />
                    <View style={styles.passengersSection}>
                      <View style={styles.sectionTitleRow}>
                        <Icon name="Users" size={14} color={COLORS.primary} />
                        <Text style={styles.sectionTitle}>Pasajeros</Text>
                        <View style={styles.passengerCountPill}>
                          <Text style={styles.passengerCountText}>{route.passengers.length}</Text>
                        </View>
                      </View>
                      {(passengersByDropoffByRoute.get(route.id) ?? []).map((dropoffGroup, idx) => (
                        <View key={idx} style={styles.dropoffGroupItem}>
                          <View style={styles.dropoffHeader}>
                            <View style={styles.dropoffIconContainer}>
                              <Icon
                                name={dropoffGroup.isCustom ? 'Flag' : 'MapPin'}
                                size={14}
                                color={COLORS.primary}
                              />
                            </View>
                            <View style={styles.dropoffInfo}>
                              <Text style={styles.dropoffLocation} numberOfLines={1}>{dropoffGroup.dropoff}</Text>
                              <Text style={styles.dropoffCount}>{dropoffGroup.count} pasajero{dropoffGroup.count !== 1 ? 's' : ''}</Text>
                            </View>
                            {dropoffGroup.isCustom && (
                              <View style={styles.customBadge}>
                                <Text style={styles.customBadgeText}>Personalizada</Text>
                              </View>
                            )}
                          </View>
                          <View style={styles.passengersInGroup}>
                            {dropoffGroup.passengers.map((passenger, pIdx) => (
                              <View
                                key={passenger.booking_id}
                                style={[styles.passengerItem, pIdx < dropoffGroup.passengers.length - 1 && styles.passengerItemBorder]}
                              >
                                <LinearGradient
                                  colors={[COLORS.primaryDark, COLORS.primary]}
                                  style={styles.passengerAvatar}
                                >
                                  <Text style={styles.passengerInitials}>
                                    {passenger.name.charAt(0).toUpperCase()}
                                  </Text>
                                </LinearGradient>
                                <View style={styles.passengerInfo}>
                                  <Text style={styles.passengerName}>{passenger.name}</Text>
                                  {passenger.pickup_point_custom && (
                                    <View style={styles.pickupHint}>
                                      <Icon name="Flag" size={10} color={COLORS.primary} />
                                      <Text style={styles.pickupHintText}>
                                        Recoger en: {passenger.pickup_point}
                                      </Text>
                                    </View>
                                  )}
                                  <View style={styles.passengerMeta}>
                                    <View style={styles.seatPill}>
                                      <Icon name="User" size={10} color={COLORS.textTertiary} />
                                      <Text style={styles.seatPillText}>Asiento {passenger.seat_number}</Text>
                                    </View>
                                    <View style={[
                                      styles.paymentPill,
                                      passenger.payment_method === 'digital' ? styles.paymentPillDigital : styles.paymentPillCash,
                                    ]}>
                                      <Icon
                                        name={passenger.payment_method === 'digital' ? 'Smartphone' : 'Banknote'}
                                        size={10}
                                        color={passenger.payment_method === 'digital' ? COLORS.primary : COLORS.success}
                                      />
                                      <Text style={[
                                        styles.paymentPillText,
                                        { color: passenger.payment_method === 'digital' ? COLORS.primary : COLORS.success },
                                      ]}>
                                        {passenger.payment_method === 'digital' ? 'Digital' : 'Efectivo'}
                                      </Text>
                                    </View>
                                  </View>
                                </View>
                                <View style={styles.passengerActions}>
                                  <TouchableOpacity
                                    style={styles.callBtn}
                                    onPress={() => handleCallPassenger(passenger.phone)}
                                  >
                                    <Icon name="Phone" size={17} color={COLORS.primary} />
                                  </TouchableOpacity>
                                  <TouchableOpacity
                                    style={styles.chatBtn}
                                    onPress={() => {
                                      const key = `${route.id}-${passenger.passenger_id}`
                                      setUnreadCounts((prev) => ({ ...prev, [key]: 0 }))
                                      setSelectedChat({
                                        tripId: route.id,
                                        otherUserId: passenger.passenger_id,
                                        otherUserName: passenger.name,
                                        origin: route.origin,
                                        destination: route.destination,
                                        departureTime: route.departure_time,
                                      })
                                    }}
                                  >
                                    <Icon name="MessageCircle" size={17} color={COLORS.primary} />
                                    {(unreadCounts[`${route.id}-${passenger.passenger_id}`] ?? 0) > 0 && (
                                      <View style={styles.chatBadge}>
                                        <Text style={styles.chatBadgeText}>
                                          {unreadCounts[`${route.id}-${passenger.passenger_id}`] > 9
                                            ? '9+'
                                            : unreadCounts[`${route.id}-${passenger.passenger_id}`]}
                                        </Text>
                                      </View>
                                    )}
                                  </TouchableOpacity>
                                </View>
                              </View>
                            ))}
                          </View>
                        </View>
                      ))}
                    </View>
                  </>
                )}

                {/* Earnings */}
                <View style={styles.sectionDivider} />
                <View style={styles.earningsSection}>
                  <View style={styles.earningsLeft}>
                    <View style={styles.earningsIconWrap}>
                      <Icon name="Wallet" size={16} color={COLORS.success} />
                    </View>
                    <View>
                      <Text style={styles.earningsLabel}>Ingresos estimados</Text>
                      <Text style={styles.earningsDetail}>
                        {seatsFilled} asiento{seatsFilled !== 1 ? 's' : ''} × ${route.price_per_seat.toLocaleString('es-CO')}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.earningsValue}>
                    ${(seatsFilled * route.price_per_seat).toLocaleString('es-CO')}
                  </Text>
                </View>

                {/* Warning sin pasajeros */}
                {seatsFilled === 0 && route.status === 'scheduled' && (
                  <View style={styles.noPassengersWarning}>
                    <View style={styles.warningIconWrap}>
                      <Icon name="Megaphone" size={16} color={COLORS.warningDark} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.warningTitle}>Sin pasajeros aún</Text>
                      <Text style={styles.warningText}>Comparte tu ruta para conseguir pasajeros más rápido.</Text>
                    </View>
                  </View>
                )}

                {/* Actions */}
                {route.status === 'scheduled' && (
                  <View style={styles.actionsSection}>
                    {/* CTA principal */}
                    <TouchableOpacity
                      onPress={() => handleStartTrip(route)}
                      disabled={isUpdating || seatsFilled === 0}
                      activeOpacity={0.85}
                    >
                      {isUpdating || seatsFilled === 0 ? (
                        <View style={[styles.primaryActionBtn, styles.primaryActionBtnDisabled]}>
                          {isUpdating ? (
                            <ActivityIndicator size="small" color={COLORS.primary} />
                          ) : (
                            <>
                              <Icon name="CirclePlay" size={20} color={COLORS.textTertiary} />
                              <Text style={[styles.primaryActionText, styles.primaryActionTextDisabled]}>Salir ahora</Text>
                            </>
                          )}
                        </View>
                      ) : (
                      <LinearGradient
                        colors={[COLORS.primaryDark, COLORS.primary, COLORS.primaryLight]}
                        start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
                        style={styles.primaryActionBtn}
                      >
                        {isUpdating ? (
                          <ActivityIndicator size="small" color="#fff" />
                        ) : (
                          <>
                            <Icon name="CirclePlay" size={20} color="#fff" />
                            <Text style={styles.primaryActionText}>Salir ahora</Text>
                          </>
                        )}
                      </LinearGradient>
                      )}
                    </TouchableOpacity>
                    {seatsFilled === 0 && (
                      <Text style={styles.startHint}>Podrás salir cuando haya al menos un pasajero reservado.</Text>
                    )}

                    {/* Acciones secundarias */}
                    <View style={styles.secondaryActionsRow}>
                      <TouchableOpacity
                        style={styles.secondaryActionBtn}
                        onPress={() => shareRoute(route)}
                        activeOpacity={0.8}
                      >
                        <Icon name="MessageCircle" size={15} color="#25D366" />
                        <Text style={[styles.secondaryActionText, { color: '#25D366' }]}>Compartir ruta</Text>
                      </TouchableOpacity>

                      <View style={styles.secondaryActionSep} />

                      <TouchableOpacity
                        style={styles.secondaryActionBtn}
                        onPress={() => AppAlert.confirm({
                          title: 'Cancelar viaje',
                          message: '¿Cancelar este viaje? Se notificará a los pasajeros.',
                          confirmText: 'Sí, cancelar',
                          cancelText: 'No',
                          destructive: true,
                          onConfirm: () => cancelRoute(route.id),
                        })}
                        disabled={isUpdating}
                        activeOpacity={0.8}
                      >
                        <Icon name="CircleX" size={15} color={COLORS.danger} />
                        <Text style={[styles.secondaryActionText, { color: COLORS.danger }]}>Cancelar viaje</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}

                {route.status === 'in_progress' && (
                  <View style={styles.actionsSection}>
                    <TouchableOpacity
                      onPress={() => updateRouteStatus(route.id, 'completed')}
                      disabled={isUpdating}
                      activeOpacity={0.85}
                    >
                      <LinearGradient
                        colors={[COLORS.success, COLORS.success]}
                        start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
                        style={styles.primaryActionBtn}
                      >
                        {isUpdating ? (
                          <ActivityIndicator size="small" color="#fff" />
                        ) : (
                          <>
                            <Icon name="CircleCheckBig" size={20} color="#fff" />
                            <Text style={styles.primaryActionText}>Completar Viaje</Text>
                          </>
                        )}
                      </LinearGradient>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            )
            })()}
          </>
        )}
      </ScrollView>

      <PublishSheet
        visible={showPublishSheet}
        onClose={() => setShowPublishSheet(false)}
        onCreateRoute={goToCreateRoute}
        onRecurringRoutes={() => navigation.navigate('RecurringRoutes' as never)}
      />

      {selectedChat && user?.id && (
        <TripMessagesModal
          visible={!!selectedChat}
          tripId={selectedChat.tripId}
          userId={user.id}
          otherUserId={selectedChat.otherUserId}
          otherUserName={selectedChat.otherUserName}
          origin={selectedChat.origin}
          destination={selectedChat.destination}
          departureTime={selectedChat.departureTime}
          isDriver
          onClose={() => setSelectedChat(null)}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  centered: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.xxxl,
  },
  loadingText: {
    ...TYPOGRAPHY.body,
    color: COLORS.textSecondary,
    marginTop: SPACING.md,
  },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.lg,
    gap: SPACING.md,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.lg,
    backgroundColor: 'rgba(255,255,255,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerContent: {
    flex: 1,
  },
  title: {
    ...TYPOGRAPHY.h3,
    color: '#fff',
    textShadowColor: 'rgba(8, 45, 102, 0.35)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 6,
  },
  subtitle: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.75)',
    marginTop: 2,
    fontWeight: '500',
  },
  addBtn: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.lg,
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    justifyContent: 'center',
    alignItems: 'center',
  },

  // Empty State
  emptyState: {
    alignItems: 'center',
    paddingVertical: SPACING.xxxl,
  },
  emptyTitle: {
    ...TYPOGRAPHY.h4,
    color: COLORS.textPrimary,
    marginBottom: SPACING.xs,
  },
  emptyText: {
    ...TYPOGRAPHY.body,
    color: COLORS.textSecondary,
    textAlign: 'center',
    marginBottom: SPACING.xl,
  },
  createRouteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.md,
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
    ...SHADOWS.xs,
    shadowColor: COLORS.primary,
    shadowOpacity: 0.3,
  },
  createRouteBtnText: {
    ...TYPOGRAPHY.bodyMedium,
    color: COLORS.textInverse,
    fontWeight: '600',
  },
  createRouteBtnDisabled: {
    backgroundColor: COLORS.surfaceAlt,
    opacity: 0.6,
  },
  createRouteBtnTextDisabled: {
    color: COLORS.textTertiary,
  },
  documentsPendingText: {
    ...TYPOGRAPHY.labelMedium,
    color: COLORS.warning,
    textAlign: 'center',
    marginTop: SPACING.md,
  },

  // Pastillas para elegir qué ruta ver cuando hay más de una programada.
  routeTabsRow: { flexDirection: 'row', gap: SPACING.sm, paddingBottom: SPACING.sm },
  routeTab: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm,
    borderRadius: RADIUS.full, borderWidth: 1, borderColor: COLORS.border,
    backgroundColor: COLORS.white,
  },
  routeTabActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  routeTabText: { fontSize: 13, fontWeight: '700', color: COLORS.textSecondary },
  routeTabTextActive: { color: COLORS.white },
  routeTabLiveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.success },

  // Route "card": sin fondo/sombra/esquinas, sangra hasta el borde (cancela el
  // padding de scrollContent) y se separa de la siguiente con una línea, en
  // vez de verse como una card suelta flotando.
  routeCard: {
    marginHorizontal: -SPACING.lg,
    padding: SPACING.lg,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderLight,
  },
  routeCardActive: {
    borderLeftWidth: 4,
    borderLeftColor: COLORS.success,
  },
  inProgressBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: COLORS.success,
    marginHorizontal: -SPACING.lg,
    marginTop: -SPACING.lg,
    marginBottom: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 9,
  },
  liveDot: {
    width: 14, height: 14, borderRadius: 7,
    backgroundColor: 'rgba(255,255,255,0.3)',
    justifyContent: 'center', alignItems: 'center',
  },
  liveDotInner: {
    width: 7, height: 7, borderRadius: 4,
    backgroundColor: '#fff',
  },
  inProgressLabel: {
    flex: 1, fontSize: 11, fontWeight: '800',
    color: '#fff', letterSpacing: 1.2,
  },
  inProgressTime: {
    fontSize: 13, fontWeight: '600', color: 'rgba(255,255,255,0.85)',
  },
  routeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: SPACING.md,
    gap: 10,
  },
  routeTrackWrap: {
    alignItems: 'center',
    gap: 3,
    paddingTop: 2,
    flexShrink: 0,
  },
  routeTrackDot: {
    width: 8, height: 8, borderRadius: 4,
    backgroundColor: COLORS.primary,
    borderWidth: 1.5, borderColor: '#fff',
    shadowColor: COLORS.primary, shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.4, shadowRadius: 2, elevation: 2,
  },
  routeTrackLine: {
    width: 1.5, height: 12, backgroundColor: COLORS.border,
  },
  routeTrackDotEnd: {
    backgroundColor: '#fff',
    borderColor: COLORS.primary,
    borderWidth: 2,
  },
  routeInfo: {
    flex: 1,
    gap: 2,
  },
  originText: {
    fontSize: 15, fontWeight: '800', color: COLORS.textPrimary, letterSpacing: -0.3,
  },
  destText: {
    fontSize: 14, fontWeight: '600', color: COLORS.textPrimary,
  },
  countdown: { fontSize: 13, fontWeight: '800', color: COLORS.primary, marginTop: 2 },
  routeDateTime: {
    fontSize: 13, color: COLORS.textTertiary, fontWeight: '500', marginTop: 2,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    gap: 4,
    flexShrink: 0,
  },
  statusText: {
    fontSize: 11, fontWeight: '700', letterSpacing: 0.2,
  },

  // Vehicle Info
  routeLineWrap: {
    marginBottom: SPACING.md,
  },
  routeViaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: SPACING.xs },
  routeViaText: { ...TYPOGRAPHY.labelMedium, color: COLORS.textSecondary, flexShrink: 1 },
  routeViaPrefix: { fontWeight: '700', color: COLORS.textSecondary },
  // Antes vinotinto (color de error/alerta) -- se quita, igual que en
  // "Viajes ahora": no es una alerta, es solo información de la ruta.
  routeViaName: { fontWeight: '700', color: COLORS.textPrimary },
  vehicleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: SPACING.md,
  },
  vehiclePill: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: COLORS.primaryTint, borderWidth: 1, borderColor: COLORS.primaryTint,
    borderRadius: RADIUS.full, paddingHorizontal: 10, paddingVertical: 5,
  },
  vehiclePillText: {
    fontSize: 13, fontWeight: '500', color: COLORS.textPrimary,
  },
  vehiclePlatePill: {
    backgroundColor: COLORS.primaryTint, borderColor: COLORS.primaryTint,
  },
  vehiclePlateText: {
    fontSize: 13, fontWeight: '700', color: COLORS.primaryDark, letterSpacing: 0.5,
  },

  sectionDivider: {
    height: 1, backgroundColor: COLORS.surfaceAlt, marginVertical: SPACING.md,
  },

  // Seats Section
  seatsSection: {
    marginBottom: SPACING.lg,
  },
  seatsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.sm,
  },
  seatsTitle: {
    ...TYPOGRAPHY.bodyMedium,
    color: COLORS.textPrimary,
    fontWeight: '600',
  },
  seatsCount: {
    ...TYPOGRAPHY.labelMedium,
    color: COLORS.textSecondary,
  },
  seatsBar: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  seatDot: {
    width: 30, height: 30,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  seatFilled: {
    backgroundColor: COLORS.primary,
  },
  seatEmpty: {
    backgroundColor: COLORS.primaryTint,
    borderWidth: 1,
    borderColor: COLORS.primaryTint,
  },
  seatsMore: {
    width: 30, height: 30, borderRadius: 8,
    backgroundColor: COLORS.primaryTint, borderWidth: 1, borderColor: COLORS.primaryTint,
    justifyContent: 'center', alignItems: 'center',
  },
  seatsMoreText: {
    fontSize: 11, fontWeight: '700', color: COLORS.primary,
  },
  fullBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    backgroundColor: COLORS.success + '15',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.full,
    alignSelf: 'flex-start',
  },
  fullText: {
    ...TYPOGRAPHY.label,
    color: COLORS.success,
    fontWeight: '600',
  },

  // Passengers Section
  passengersSection: {
    marginBottom: SPACING.sm,
  },
  sectionTitleRow: {
    flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: SPACING.md,
  },
  sectionTitle: {
    fontSize: 13, fontWeight: '700', color: COLORS.textPrimary, flex: 1,
  },
  passengerCountPill: {
    backgroundColor: COLORS.primary, borderRadius: RADIUS.full,
    paddingHorizontal: 8, paddingVertical: 2,
  },
  passengerCountText: {
    fontSize: 11, fontWeight: '700', color: '#fff',
  },
  passengerItem: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 10,
  },
  passengerItemBorder: {
    borderBottomWidth: 1, borderBottomColor: COLORS.surfaceAlt,
  },
  passengerAvatar: {
    width: 38, height: 38, borderRadius: 19,
    justifyContent: 'center', alignItems: 'center',
    marginRight: SPACING.md, flexShrink: 0,
  },
  passengerInitials: {
    fontSize: 15, fontWeight: '800', color: '#fff',
  },
  passengerInfo: {
    flex: 1, gap: 4,
  },
  passengerName: {
    fontSize: 13, fontWeight: '700', color: COLORS.textPrimary,
  },
  passengerMeta: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
  },
  pickupHint: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 4, marginTop: 2, marginBottom: 2,
  },
  pickupHintText: {
    fontSize: 11, color: COLORS.primary, fontWeight: '600', flexShrink: 1,
  },
  seatPill: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    backgroundColor: COLORS.surfaceAlt, borderRadius: RADIUS.full,
    paddingHorizontal: 7, paddingVertical: 2,
  },
  seatPillText: {
    fontSize: 11, color: COLORS.textSecondary, fontWeight: '500',
  },
  paymentPill: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    borderRadius: RADIUS.full, paddingHorizontal: 7, paddingVertical: 2,
  },
  paymentPillDigital: { backgroundColor: COLORS.primaryTint },
  paymentPillCash:    { backgroundColor: COLORS.successLight },
  paymentPillText: {
    fontSize: 11, fontWeight: '600',
  },
  confirmedBadge: {
    width: 24, height: 24, borderRadius: RADIUS.full,
    backgroundColor: COLORS.primary + '20',
    justifyContent: 'center', alignItems: 'center',
  },
  passengerActions: { flexDirection: 'row', gap: SPACING.xs },
  callBtn: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.full,
    backgroundColor: COLORS.primary + '15',
    justifyContent: 'center',
    alignItems: 'center',
  },
  chatBtn: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.full,
    backgroundColor: COLORS.primary + '15',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'visible',
  },
  chatBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: COLORS.textPrimary,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 3,
  },
  chatBadgeText: {
    color: COLORS.white,
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 12,
  },

  // Earnings Section
  earningsSection: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: COLORS.successLight, borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md, paddingVertical: 12,
    marginBottom: SPACING.lg,
    borderWidth: 1, borderColor: COLORS.successLight,
  },
  earningsLeft: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  earningsIconWrap: {
    width: 34, height: 34, borderRadius: 10,
    backgroundColor: COLORS.successLight, justifyContent: 'center', alignItems: 'center',
  },
  earningsLabel: {
    fontSize: 13, fontWeight: '600', color: COLORS.success,
  },
  earningsDetail: {
    fontSize: 11, color: COLORS.success, fontWeight: '500', marginTop: 2,
  },
  earningsValue: {
    fontSize: 18, fontWeight: '800', color: COLORS.success, letterSpacing: -0.5,
  },

  // Actions Section
  actionsSection: {
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  primaryActionBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, borderRadius: RADIUS.md, paddingVertical: 14, overflow: 'hidden',
  },
  primaryActionBtnDisabled: {
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  primaryActionText: {
    fontSize: 15, fontWeight: '700', color: '#fff', letterSpacing: -0.2,
  },
  primaryActionTextDisabled: {
    color: COLORS.textTertiary,
  },
  startHint: {
    ...TYPOGRAPHY.caption,
    color: COLORS.textSecondary,
    textAlign: 'center',
    marginTop: SPACING.sm,
  },
  secondaryActionsRow: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: COLORS.surfaceAlt, borderRadius: RADIUS.md,
    borderWidth: 1, borderColor: COLORS.primaryTint,
    overflow: 'hidden',
  },
  secondaryActionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 6, paddingVertical: 12,
  },
  secondaryActionSep: {
    width: 1, height: 20, backgroundColor: COLORS.primaryTint,
  },
  secondaryActionText: {
    fontSize: 13, fontWeight: '600',
  },

  // Warning
  noPassengersWarning: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: COLORS.warningLight,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
    borderWidth: 1, borderColor: COLORS.warningLight,
  },
  warningIconWrap: {
    width: 34, height: 34, borderRadius: 10,
    backgroundColor: COLORS.warningLight,
    justifyContent: 'center', alignItems: 'center',
    flexShrink: 0,
  },
  warningTitle: {
    fontSize: 13, fontWeight: '700', color: COLORS.warningDark, marginBottom: 2,
  },
  warningText: {
    fontSize: 13, color: COLORS.warningDark, lineHeight: 16,
  },

  // Dropoff Groups
  dropoffGroupItem: {
    backgroundColor: COLORS.background,
    borderRadius: RADIUS.md,
    marginBottom: SPACING.sm,
    borderWidth: 1,
    borderColor: COLORS.primaryTint,
    overflow: 'hidden',
  },
  dropoffHeader: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: SPACING.md, paddingVertical: 10,
    backgroundColor: COLORS.primaryTint,
    gap: 8,
  },
  dropoffIconContainer: {
    width: 28, height: 28, borderRadius: 8,
    backgroundColor: `${COLORS.primary}20`,
    justifyContent: 'center', alignItems: 'center',
    flexShrink: 0,
  },
  dropoffInfo: { flex: 1 },
  dropoffLocation: {
    fontSize: 13, fontWeight: '700', color: COLORS.textPrimary,
  },
  dropoffCount: {
    fontSize: 11, color: COLORS.textSecondary, marginTop: 1,
  },
  customBadge: {
    backgroundColor: COLORS.primaryTint, borderRadius: RADIUS.full,
    paddingHorizontal: 8, paddingVertical: 3,
  },
  customBadgeText: {
    fontSize: 11, fontWeight: '700', color: COLORS.primary,
  },
  passengersInGroup: {
    paddingHorizontal: SPACING.md,
    paddingBottom: 4,
    backgroundColor: '#fff',
  },

  // Paradas de recogida fuera del origen
  pickupStopsSection: {
    marginBottom: SPACING.sm,
  },
  pickupStopItem: {
    backgroundColor: COLORS.warningLight,
    borderRadius: RADIUS.md,
    marginBottom: SPACING.sm,
    borderWidth: 1,
    borderColor: COLORS.warningLight,
    padding: SPACING.md,
    overflow: 'hidden',
  },
  pickupStopMapWrap: {
    marginBottom: SPACING.sm,
    marginTop: -SPACING.md,
    marginHorizontal: -SPACING.md,
  },
  pickupStopHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
  },
  pickupStopLocation: {
    fontSize: 13, fontWeight: '700', color: COLORS.warningDark, flex: 1,
  },
  pickupStopCount: {
    fontSize: 11, color: COLORS.warningDark, fontWeight: '600',
  },
  pickupStopPassengerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginTop: SPACING.sm, gap: 8,
  },
  pickupStopPassengerName: {
    fontSize: 13, fontWeight: '600', color: COLORS.textPrimary, flex: 1,
  },
  pickupStopPassengerNameDone: {
    color: COLORS.textTertiary,
    textDecorationLine: 'line-through',
  },
  pickedUpToggle: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#fff', borderRadius: RADIUS.full,
    paddingHorizontal: 10, paddingVertical: 5,
    borderWidth: 1, borderColor: COLORS.border,
  },
  pickedUpToggleText: {
    fontSize: 11, fontWeight: '600', color: COLORS.textTertiary,
  },
  pickedUpToggleTextDone: {
    color: COLORS.success,
  },
})
