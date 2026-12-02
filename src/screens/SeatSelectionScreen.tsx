import { useState, useEffect, useCallback, useRef } from 'react'
import { View, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator } from 'react-native'
import { Image } from 'expo-image'
import { Text } from '../components/AppText'
import { SafeAreaView } from 'react-native-safe-area-context'
import Icon from '../components/Icon'
import { useNavigation, useFocusEffect } from '@react-navigation/native'
import { COLORS, SPACING, RADIUS, TYPOGRAPHY, SHADOWS } from '../theme/theme'
import { useAppStore } from '../store/useAppStore'
import { useBookings } from '../hooks/useBookings'
import { useRoutes, Route } from '../hooks/useRoutes'
import { supabase } from '../services/supabase'
import { errorHandler, ErrorType, ErrorSeverity } from '../services/errorHandler'
import { useNetworkStatus } from '../hooks/useNetworkStatus'
import RouteLineMap from '../components/RouteLineMap'

const formatCOP = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`

// departure_time se guarda como hora de Bogotá sin zona (ver nota en utils/serverDate.ts),
// por eso se compara con new Date() normal, no con parseServerDate. Una ruta puede seguir
// en status 'scheduled' mucho después de su hora de salida si nadie la marcó "en curso"
// o "completada" -- sin este chequeo, una notificación vieja de "nueva ruta publicada"
// seguía llevando a reservar asientos de un viaje que ya salió.
const hasDeparted = (departureTime: string) => new Date(departureTime).getTime() <= Date.now()

// Reserva3: elegir asientos en vivo. Los asientos ocupados vienen del servidor
// y se recargan cuando la ruta cambia.
export default function SeatSelectionScreen() {
  const navigation = useNavigation()
  const selectedRoute = useAppStore((s) => s.selectedRoute)
  const setBookingData = useAppStore((s) => s.setBookingData)
  const authUser = useAppStore((s) => s.authUser)
  const user = useAppStore((s) => s.user)
  const { getRouteBookings, reservePendingBookings, releasePendingBookings, loading } = useBookings()
  const { getRouteById } = useRoutes()
  const [bookings, setBookings] = useState<any[]>([])
  // selectedRoute (del store global) puede venir de distintas pantallas con distinta forma
  // (ej. la vista available_rides trae driver_photo/vehicle_type, no driver_avatar_url ni
  // vehicle_make/vehicle_photo_url) — routeDetails siempre trae la forma completa real,
  // la misma que ya se pedía aquí para validar la reserva.
  const [routeDetails, setRouteDetails] = useState<Route | null>(null)
  const [selectedSeats, setSelectedSeats] = useState<number[]>([])
  const [initialLoading, setInitialLoading] = useState(true)
  // Cubre la validación previa a reservar (getRouteById/getRouteBookings), que no
  // pasa por el `loading` de useBookings — sin esto, el botón no muestra nada
  // mientras valida y el usuario cree que el toque no registró.
  const [validating, setValidating] = useState(false)
  const { isOnline } = useNetworkStatus()
  const isMountedRef = useRef(true)
  const isFetchingRef = useRef(false)
  const navTimeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([])

  useEffect(() => {
    return () => {
      isMountedRef.current = false
      navTimeoutsRef.current.forEach(clearTimeout)
    }
  }, [])

  const safeNavigate = useCallback((fn: () => void, delay = 0) => {
    if (delay === 0) {
      if (isMountedRef.current) fn()
      return
    }
    const id = setTimeout(() => { if (isMountedRef.current) fn() }, delay)
    navTimeoutsRef.current.push(id)
  }, [])

  const loadBookings = useCallback(async (skipValidation = false) => {
    if (!selectedRoute?.id) return
    if (isFetchingRef.current) return
    if (!authUser) {
      if (!skipValidation) {
        errorHandler.handle(
          'Debes iniciar sesión para ver los asientos disponibles',
          ErrorType.AUTH,
          ErrorSeverity.MEDIUM,
          true,
          { context: 'seat_selection_not_authenticated' }
        )
        safeNavigate(() => navigation.navigate('Login' as never), 800)
      }
      return
    }

    isFetchingRef.current = true
    try {
      setInitialLoading(true)

      const currentRoute = await getRouteById(selectedRoute.id)
      // El usuario puede haberse ido de esta pantalla mientras esta consulta
      // viajaba (por ej. justo cuando la ruta pasó de "scheduled" a "in_progress"
      // a medianoche) -- sin esto, el aviso de "ruta no disponible" aparece igual,
      // aunque ya esté en otra pantalla y ni le importe esa ruta vieja.
      if (!isMountedRef.current) return
      if (!currentRoute) {
        if (!skipValidation) {
          errorHandler.handle(
            'Esta ruta ya no está disponible',
            ErrorType.VALIDATION,
            ErrorSeverity.MEDIUM,
            true,
            { context: 'route_not_found', route_id: selectedRoute.id }
          )
          safeNavigate(() => navigation.goBack(), 800)
        }
        return
      }

      setRouteDetails(currentRoute)

      if (currentRoute.status !== 'scheduled' || hasDeparted(currentRoute.departure_time)) {
        if (!skipValidation) {
          errorHandler.handle(
            'Esta ruta ya no está disponible para reservas. Por favor selecciona otra.',
            ErrorType.VALIDATION,
            ErrorSeverity.MEDIUM,
            true,
            { context: 'route_not_scheduled', route_id: selectedRoute.id, status: currentRoute.status }
          )
          safeNavigate(() => navigation.goBack(), 800)
        }
        return
      }

      const routeBookings = await getRouteBookings(selectedRoute.id)
      if (!isMountedRef.current) return
      const normalizedBookings = routeBookings.map((booking: any) => ({
        ...booking,
        seat_number: Number(booking.seat_number),
      }))
      setBookings(normalizedBookings)
    } catch (error: any) {
      console.error('Error loading bookings:', error)
      if (error.message?.includes('Network') || error.message?.includes('Failed to fetch')) {
        errorHandler.handle(
          'Sin conexión a internet',
          ErrorType.NETWORK,
          ErrorSeverity.HIGH,
          true,
          { context: 'seat_selection_network' }
        )
      } else if (error.code) {
        errorHandler.handleSupabaseError(error, 'load_bookings_seat_selection', { route_id: selectedRoute.id })
      } else {
        errorHandler.handle(
          error,
          ErrorType.DATABASE,
          ErrorSeverity.MEDIUM,
          true,
          { context: 'seat_selection_load_error' }
        )
      }
    } finally {
      setInitialLoading(false)
      isFetchingRef.current = false
    }
  }, [getRouteBookings, getRouteById, selectedRoute?.id, authUser, navigation, safeNavigate])

  useEffect(() => {
    if (!selectedRoute) {
      errorHandler.handle(
        'No hay ruta seleccionada',
        ErrorType.VALIDATION,
        ErrorSeverity.MEDIUM,
        true,
        { context: 'no_route_selected' }
      )
      safeNavigate(() => navigation.goBack(), 800)
      return
    }

    if (!authUser) {
      errorHandler.handle(
        'Debes iniciar sesión',
        ErrorType.AUTH,
        ErrorSeverity.MEDIUM,
        true,
        { context: 'seat_selection_auth' }
      )
      safeNavigate(() => navigation.navigate('Login' as never), 800)
      return
    }

    setSelectedSeats([])
    loadBookings()
  }, [selectedRoute?.id, loadBookings, authUser, navigation, safeNavigate])

  // Cupos en vivo: cuando cambian los cupos de la ruta, se recargan los asientos ocupados.
  useEffect(() => {
    const routeId = selectedRoute?.id
    if (!routeId) return
    const channel = supabase
      .channel(`seats_${routeId}_${Date.now()}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'routes', filter: `id=eq.${routeId}` },
        () => { loadBookings(true) }
      )
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [selectedRoute?.id, loadBookings])

  useFocusEffect(
    useCallback(() => {
      if (!selectedRoute?.id || !authUser) return
      loadBookings(true)
      return () => {}
    }, [loadBookings, selectedRoute?.id, authUser])
  )

  if (!selectedRoute) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      </SafeAreaView>
    )
  }

  // selectedRoute puede venir incompleto (ej. desde la notificación "Nueva ruta publicada",
  // que solo manda id/origin/destination) -- routeDetails es siempre la ruta completa recién
  // pedida a getRouteById, y es la fuente real para todo lo que no sea el id.
  const route = routeDetails ?? selectedRoute

  const occupiedSeats = new Set(bookings.map((b: any) => Number(b.seat_number)))
  const totalSeats = route.total_seats || 4
  const seatNumbers = Array.from({ length: totalSeats }, (_, i) => i + 1)
  const seatRows: number[][] = []
  for (let i = 0; i < seatNumbers.length; i += 2) seatRows.push(seatNumbers.slice(i, i + 2))

  const handleSeatPress = (seatId: number, isOccupied: boolean) => {
    if (isOccupied) {
      errorHandler.handle(
        'Este asiento ya está reservado. Por favor elige otro.',
        ErrorType.VALIDATION,
        ErrorSeverity.MEDIUM,
        true,
        { context: 'seat_unavailable', seat_id: seatId }
      )
      return
    }
    setSelectedSeats((prev) =>
      prev.includes(seatId)
        ? prev.filter((s) => s !== seatId)
        : [...prev, seatId].sort((a, b) => a - b)
    )
  }

  const handleContinue = async () => {
    if (!isOnline) {
      errorHandler.handle(
        'Sin conexión a internet. Verifica tu red antes de reservar.',
        ErrorType.NETWORK,
        ErrorSeverity.HIGH,
        true,
        { context: 'seat_reserve_offline' }
      )
      return
    }

    if (selectedSeats.length === 0) {
      errorHandler.handle(
        'Selecciona al menos un asiento para continuar',
        ErrorType.VALIDATION,
        ErrorSeverity.MEDIUM,
        true,
        { context: 'no_seats_selected' }
      )
      return
    }

    if (!authUser || !user) {
      errorHandler.handle(
        'Debes iniciar sesión correctamente para reservar',
        ErrorType.AUTH,
        ErrorSeverity.MEDIUM,
        true,
        { context: 'seat_continue_auth' }
      )
      return
    }

    try {
      setValidating(true)
      const currentRoute = await getRouteById(selectedRoute.id)
      // Igual que en loadBookings: si el usuario ya se fue de esta pantalla
      // mientras se validaba, no tiene sentido mostrarle un aviso ni, peor,
      // mandarlo a "Reserva confirmada" por una reserva que ya ni está viendo.
      if (!isMountedRef.current) return
      if (!currentRoute) {
        errorHandler.handle(
          'Esta ruta ya no está disponible',
          ErrorType.VALIDATION,
          ErrorSeverity.MEDIUM,
          true,
          { context: 'route_unavailable_continue', route_id: selectedRoute.id }
        )
        safeNavigate(() => navigation.goBack(), 800)
        return
      }

      if (currentRoute.status !== 'scheduled' || hasDeparted(currentRoute.departure_time)) {
        errorHandler.handle(
          'Esta ruta ya no está disponible para reservas',
          ErrorType.VALIDATION,
          ErrorSeverity.MEDIUM,
          true,
          { context: 'route_not_scheduled_continue', route_id: selectedRoute.id }
        )
        safeNavigate(() => navigation.goBack(), 800)
        return
      }

      const latestBookings = await getRouteBookings(selectedRoute.id)
      if (!isMountedRef.current) return
      const latestOccupiedSeats = new Set(latestBookings.map((b: any) => Number(b.seat_number)))
      const invalidSeat = selectedSeats.find((seat) => latestOccupiedSeats.has(seat))

      if (invalidSeat) {
        errorHandler.handle(
          `El asiento ${invalidSeat} ya fue reservado. Por favor vuelve a seleccionar.`,
          ErrorType.VALIDATION,
          ErrorSeverity.MEDIUM,
          true,
          { context: 'seat_conflict', seat_id: invalidSeat }
        )
        await loadBookings()
        return
      }

      const reservedBookings = await reservePendingBookings(selectedRoute.id, selectedSeats)
      if (!isMountedRef.current) {
        // Ya se fue de la pantalla -- no lo mandamos a Booking por una reserva
        // que no está viendo, pero sí hay que soltar los cupos que quedaron
        // apartados en el servidor, o se pierden hasta que expiren solos.
        releasePendingBookings(reservedBookings.map((b) => b.id)).catch(() => {})
        return
      }

      // El total y el código los entrega el servidor en las reservas pendientes.
      const serverTotal = reservedBookings.reduce((sum, b) => sum + (Number(b.price) || 0), 0)
      const reservationCode = reservedBookings.find((b) => b.reservation_code)?.reservation_code ?? null

      setBookingData({
        route_id: selectedRoute.id,
        seat_numbers: selectedSeats,
        total_seats: selectedSeats.length,
        price_per_seat: route.price_per_seat,
        total_price: serverTotal,
        origin: route.origin,
        destination: route.destination,
        departure_time: route.departure_time,
        driver_name: route.driver_name,
        vehicle_info: `${route.vehicle_make} ${route.vehicle_color}`,
        license_plate: route.vehicle_plate,
        pending_booking_ids: reservedBookings.map((booking) => booking.id),
        reservation_code: reservationCode,
      })

      navigation.navigate('Booking' as never)
    } catch (error: any) {
      console.error('Error reservando asientos:', error)
      if (error.code === 'SEAT_ALREADY_RESERVED') {
        errorHandler.handle(
          'Uno o más asientos ya fueron reservados. Por favor vuelve a seleccionar.',
          ErrorType.VALIDATION,
          ErrorSeverity.MEDIUM,
          true,
          { context: 'seat_already_reserved' }
        )
        await loadBookings()
      } else if (error.code === 'TIMEOUT') {
        // reserve_seats pudo completarse en el servidor aunque la respuesta
        // nunca llegó por la señal -- decirlo tal cual evita que el pasajero
        // reserve el mismo asiento dos veces creyendo que no pasó nada.
        errorHandler.handle(
          'No pudimos confirmar si el asiento quedó reservado por una señal inestable. Revisa en "Mis Viajes" antes de intentar de nuevo.',
          ErrorType.NETWORK,
          ErrorSeverity.HIGH,
          true,
          { context: 'seat_reserve_timeout' }
        )
        await loadBookings()
      } else if (error.message?.includes('Network') || error.message?.includes('Failed to fetch')) {
        errorHandler.handle(
          'Sin conexión o respuesta lenta. Verifica tu red e intenta de nuevo.',
          ErrorType.NETWORK,
          ErrorSeverity.HIGH,
          true,
          { context: 'seat_reserve_network' }
        )
      } else if (error.code) {
        errorHandler.handleSupabaseError(error, 'reserve_seats', { route_id: selectedRoute.id, seats: selectedSeats })
      } else {
        errorHandler.handle(
          error,
          ErrorType.DATABASE,
          ErrorSeverity.MEDIUM,
          true,
          { context: 'seat_reserve_error' }
        )
      }
    } finally {
      setValidating(false)
    }
  }

  // route puede venir incompleta (sin departure_time) mientras routeDetails
  // todavía está cargando — sin esto se alcanza a ver "Invalid Date" un instante.
  const departureTime = route.departure_time
    ? new Date(route.departure_time).toLocaleTimeString('es-CO', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      })
    : null
  const seatCount = selectedSeats.length
  const hasSelection = seatCount > 0

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()} accessibilityLabel="Volver">
            <Icon name="ChevronLeft" size={24} color={COLORS.textPrimary} />
          </TouchableOpacity>
          <View style={styles.stepBlock}>
            <View style={styles.stepRow}>
              {[1, 2, 3, 4, 5].map((n) => (
                <View key={n} style={[styles.stepSeg, n <= 3 && styles.stepSegActive]} />
              ))}
            </View>
            <Text style={styles.stepLabel}>Paso 3 de 5 · Asientos</Text>
          </View>
        </View>

        <Text style={styles.title}>Elige tus asientos</Text>
        <Text style={styles.subtitle}>
          {route.driver_name || 'Conductor'}{departureTime ? ` · ${departureTime}` : ''} · Se actualiza en vivo
        </Text>

        {initialLoading ? (
          <View style={styles.loading}>
            <ActivityIndicator size="large" color={COLORS.primary} />
          </View>
        ) : (
          <>
            {/* Ficha del conductor y del vehículo: quién te va a llevar y en qué carro.
                Se usa `route` (routeDetails, la ruta completa recién pedida a getRouteById,
                con fallback a selectedRoute) en vez de selectedRoute directo: selectedRoute
                puede venir de otras pantallas con forma incompleta (ej. available_rides no
                trae vehicle_make ni las fotos; la notificación "Nueva ruta publicada" solo
                manda id/origin/destination).

                Estilo de boleto/ticket (ver project_plan_mejoras_experiencia_dic2026):
                aquí solo hay UNA tarjeta en pantalla, no 30-50 en una lista, así que
                sí vale la pena el detalle distintivo que en "Viajes ahora" se quitó por
                sobrecargar la vista repetida. El talón cierra con el precio y los cupos --
                la decisión final antes de elegir asiento. */}
            <View style={styles.driverCard}>
              <View style={styles.driverRow}>
                {/* Foto del conductor + del vehículo juntas en una sola fila (antes
                    iban en 2 filas separadas por un divisor) -- las dos fotos se ven
                    de un vistazo sin alargar la tarjeta, que ya creció hoy con el
                    talón del boleto debajo. */}
                <View style={styles.photosRow}>
                  {route.driver_avatar_url ? (
                    <Image source={{ uri: route.driver_avatar_url }} style={styles.driverAvatar} />
                  ) : (
                    <View style={styles.driverAvatar}>
                      <Text style={styles.driverInitial}>
                        {(route.driver_name || 'C').charAt(0).toUpperCase()}
                      </Text>
                    </View>
                  )}
                  {route.vehicle_photo_url ? (
                    <Image source={{ uri: route.vehicle_photo_url }} style={styles.vehicleThumbSmall} />
                  ) : (
                    <View style={styles.vehicleThumbSmall}>
                      <Icon name="Car" size={20} color={COLORS.primary} />
                    </View>
                  )}
                </View>
                <View style={styles.driverBody}>
                  <Text style={styles.driverName}>{route.driver_name || 'Conductor'}</Text>
                  <View style={styles.driverStats}>
                    <Icon name="Star" size={13} color={COLORS.accent} />
                    <Text style={styles.driverStatValue}>
                      {route.driver_rating ? Number(route.driver_rating).toFixed(1) : 'Nuevo'}
                    </Text>
                    <Text style={styles.driverStatMuted}>
                      {/* Viajes se muestra siempre (es una señal de experiencia incluso
                          sin reseñas); "0 reseñas" se omite en vez de mostrarse -- decir
                          "cero" desconfía más de lo que ayuda a un conductor nuevo. */}
                      · {Number(route.driver_trips ?? 0)} {Number(route.driver_trips ?? 0) === 1 ? 'viaje' : 'viajes'}
                    </Text>
                    {Number(route.driver_review_count ?? 0) > 0 && (
                      <Text style={styles.driverStatMuted}>
                        · {Number(route.driver_review_count)} {Number(route.driver_review_count) === 1 ? 'reseña' : 'reseñas'}
                      </Text>
                    )}
                  </View>
                  <Text style={styles.vehicleNameCompact} numberOfLines={1}>
                    {[route.vehicle_make, route.vehicle_model, route.vehicle_color].filter(Boolean).join(' ')}
                    {route.vehicle_plate ? ` · ${route.vehicle_plate}` : ''}
                  </Text>
                </View>
              </View>

              {route.route_geometry && (
                <View style={styles.routeLineWrap}>
                  <RouteLineMap
                    geometry={route.route_geometry}
                    height={140}
                    originLabel={route.pickup_point}
                    destinationLabel={route.dropoff_point}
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

              {/* Talón del boleto: precio y cupos, el cierre de la decisión. */}
              <View style={styles.perforation}>
                <View style={[styles.notch, styles.notchLeft]} />
                <View style={styles.perfLine} />
                <View style={[styles.notch, styles.notchRight]} />
              </View>
              <View style={styles.stubWrap}>
                <View style={styles.stub}>
                  <View>
                    <Text style={styles.stubPrice}>{formatCOP(route.price_per_seat)}</Text>
                    <Text style={styles.stubPriceLabel}>por cupo</Text>
                  </View>
                  <View style={styles.stubSeats}>
                    <View style={styles.seatDotsRow}>
                      {Array.from({ length: Math.min(route.total_seats ?? 0, 10) }).map((_, i) => {
                        const takenCount = Math.max((route.total_seats ?? 0) - (route.available_seats ?? 0), 0)
                        return (
                          <View key={i} style={[styles.seatDot, i < takenCount ? styles.seatDotTaken : styles.seatDotFree]} />
                        )
                      })}
                    </View>
                    <Text style={styles.stubSeatsLabel}>{route.available_seats ?? 0} cupos libres</Text>
                  </View>
                </View>
                <Text style={styles.stubBrand}>TRIVE</Text>
              </View>
            </View>

            <View style={styles.mapCard}>
              <View style={styles.mapTop}>
                <View style={styles.wheelPill}>
                  <Text style={styles.wheelText}>Volante</Text>
                </View>
                <Text style={styles.frontText}>Adelante</Text>
              </View>

              <View style={styles.grid}>
                {seatRows.map((row) =>
                  row.map((seatId) => {
                    const isOccupied = occupiedSeats.has(seatId)
                    const isSelected = selectedSeats.includes(seatId)
                    return (
                      <TouchableOpacity
                        key={seatId}
                        style={[
                          styles.seat,
                          isOccupied ? styles.seatOccupied : isSelected ? styles.seatSelected : styles.seatFree,
                        ]}
                        onPress={() => handleSeatPress(seatId, isOccupied)}
                        activeOpacity={0.7}
                        accessibilityLabel={`Asiento ${seatId}`}
                        accessibilityState={{ selected: isSelected, disabled: isOccupied }}
                      >
                        <Text
                          style={[
                            styles.seatText,
                            isOccupied ? styles.seatTextOccupied : isSelected ? styles.seatTextSelected : styles.seatTextFree,
                          ]}
                        >
                          {seatId}
                        </Text>
                      </TouchableOpacity>
                    )
                  })
                )}
              </View>

              <View style={styles.legend}>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, styles.seatFree]} />
                  <Text style={styles.legendText}>Libre</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: COLORS.primary }]} />
                  <Text style={[styles.legendText, { color: COLORS.primary }]}>Tuyo</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: COLORS.surfaceAlt }]} />
                  <Text style={[styles.legendText, { color: COLORS.textTertiary }]}>Ocupado</Text>
                </View>
              </View>
            </View>

            <View style={styles.noteBox}>
              <Text style={styles.noteText}>
                Si alguien reserva el mismo asiento antes que tú, te avisamos y eliges otro.
              </Text>
            </View>
          </>
        )}
      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity
          style={[styles.cta, !hasSelection && styles.ctaDisabled]}
          onPress={handleContinue}
          disabled={!hasSelection || loading || validating}
          activeOpacity={0.85}
        >
          {(loading || validating) ? (
            <ActivityIndicator color={COLORS.textInverse} />
          ) : (
            <>
              <Text style={[styles.ctaText, !hasSelection && styles.ctaTextDisabled]}>
                {hasSelection
                  ? `Continuar · ${seatCount} ${seatCount === 1 ? 'asiento' : 'asientos'}`
                  : 'Selecciona tus asientos'}
              </Text>
              {hasSelection && (
                <Text style={styles.ctaPrice}>{formatCOP(route.price_per_seat)} c/u</Text>
              )}
            </>
          )}
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  )
}

const SEAT_SIZE = 56

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: SPACING.xl, paddingTop: SPACING.md, paddingBottom: SPACING.lg },

  header: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBlock: { flex: 1 },
  stepRow: { flexDirection: 'row', gap: 6 },
  stepSeg: { flex: 1, height: 4, borderRadius: 2, backgroundColor: COLORS.border },
  stepSegActive: { backgroundColor: COLORS.primary },
  stepLabel: { marginTop: 8, fontSize: 12, fontWeight: '700', color: COLORS.textSecondary },

  title: { marginTop: 18, fontSize: 22, fontWeight: '800', color: COLORS.textPrimary, letterSpacing: -0.2 },
  subtitle: { marginTop: 2, fontSize: 14, color: COLORS.textSecondary },

  loading: { paddingVertical: SPACING.xxxl, alignItems: 'center' },

  driverCard: {
    marginTop: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    overflow: 'hidden',
    ...SHADOWS.card,
  },
  driverRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, padding: SPACING.lg },
  routeLineWrap: { marginTop: SPACING.md },
  routeViaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: SPACING.xs },
  routeViaText: { ...TYPOGRAPHY.labelMedium, color: COLORS.textSecondary, flexShrink: 1 },
  routeViaPrefix: { fontWeight: '700', color: COLORS.textSecondary },
  // Antes vinotinto (color de error/alerta) -- se quita, igual que en
  // "Viajes ahora": no es una alerta, es solo información de la ruta.
  routeViaName: { fontWeight: '700', color: COLORS.textPrimary },
  // Las dos fotos (conductor + vehículo) van juntas en una sola fila, ver
  // nota en el JSX -- ya no hay un divisor ni una segunda fila para el carro.
  photosRow: { flexDirection: 'row', alignItems: 'center' },
  driverAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.primaryTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  driverInitial: { ...TYPOGRAPHY.h4, color: COLORS.primary },
  driverBody: { flex: 1 },
  driverName: { ...TYPOGRAPHY.bodyMedium, color: COLORS.textPrimary, fontWeight: '700' },
  driverStats: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACING.xs, marginTop: 2 },
  driverStatValue: { ...TYPOGRAPHY.labelMedium, color: COLORS.textPrimary, fontWeight: '700' },
  driverStatMuted: { ...TYPOGRAPHY.labelMedium, color: COLORS.textSecondary },
  vehicleThumbSmall: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
    marginLeft: -10,
    borderWidth: 2,
    borderColor: COLORS.surface,
  },
  vehicleNameCompact: { ...TYPOGRAPHY.labelMedium, color: COLORS.textSecondary, marginTop: 3 },

  // Talón del boleto (ver project_plan_mejoras_experiencia_dic2026): solo
  // aquí, donde hay UNA sola tarjeta en pantalla, no en listas repetidas.
  perforation: { height: 18, justifyContent: 'center', marginHorizontal: -1 },
  perfLine: { marginHorizontal: SPACING.lg, borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: COLORS.border },
  notch: { position: 'absolute', width: 18, height: 18, borderRadius: 9, backgroundColor: COLORS.background, top: 0 },
  notchLeft: { left: -9 },
  notchRight: { right: -9 },
  stubWrap: {
    backgroundColor: COLORS.surfaceAlt,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.sm,
  },
  stub: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stubPrice: { fontSize: 24, fontWeight: '800', color: COLORS.primary, lineHeight: 26 },
  stubPriceLabel: { ...TYPOGRAPHY.caption, color: COLORS.textSecondary, marginTop: 2 },
  stubSeats: { alignItems: 'flex-end' },
  seatDotsRow: { flexDirection: 'row', gap: 4, justifyContent: 'flex-end' },
  seatDot: { width: 9, height: 9, borderRadius: 3 },
  seatDotFree: { backgroundColor: COLORS.primary },
  seatDotTaken: { backgroundColor: COLORS.border },
  stubSeatsLabel: { ...TYPOGRAPHY.labelMedium, fontWeight: '600', color: COLORS.textPrimary, marginTop: 6 },
  stubBrand: { fontSize: 11, fontWeight: '800', letterSpacing: 2, color: COLORS.primary, alignSelf: 'flex-end', marginTop: SPACING.sm },

  mapCard: {
    marginTop: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 24,
    paddingVertical: 22,
    paddingHorizontal: 26,
  },
  mapTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  wheelPill: {
    width: 40,
    height: 34,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wheelText: { fontSize: 11, fontWeight: '700', color: COLORS.textSecondary },
  frontText: { fontSize: 12, fontWeight: '600', color: COLORS.textSecondary },

  grid: {
    alignSelf: 'center',
    width: SEAT_SIZE * 2 + 24,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 14,
    marginTop: 18,
  },
  seat: {
    width: SEAT_SIZE,
    height: 50,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seatFree: {
    backgroundColor: COLORS.primaryTint,
    borderWidth: 2,
    borderColor: COLORS.primary,
  },
  seatSelected: { backgroundColor: COLORS.primary },
  seatOccupied: { backgroundColor: COLORS.surfaceAlt },
  seatText: { fontSize: 16, fontWeight: '800' },
  seatTextFree: { color: COLORS.primary },
  seatTextSelected: { color: COLORS.textInverse },
  seatTextOccupied: { color: COLORS.textTertiary },

  legend: { flexDirection: 'row', gap: 14, marginTop: 18, justifyContent: 'center' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendText: { fontSize: 12, fontWeight: '600', color: COLORS.textSecondary },

  noteBox: {
    marginTop: 16,
    borderRadius: RADIUS.lg,
    padding: 14,
    backgroundColor: COLORS.surfaceAlt,
  },
  noteText: { fontSize: 13, color: COLORS.textSecondary, lineHeight: 20 },

  footer: { paddingHorizontal: SPACING.xl, paddingBottom: SPACING.xl, paddingTop: SPACING.sm },
  cta: {
    height: 54,
    borderRadius: 16,
    backgroundColor: COLORS.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
  },
  ctaDisabled: { backgroundColor: COLORS.surfaceAlt, justifyContent: 'center' },
  ctaText: { fontSize: 16, fontWeight: '700', color: COLORS.textInverse },
  ctaTextDisabled: { color: COLORS.textTertiary },
  ctaPrice: { fontSize: 14, fontWeight: '700', color: COLORS.textInverse },
})
