import React, { useCallback, useMemo, useState } from 'react'
import { View, TouchableOpacity, StyleSheet, RefreshControl } from 'react-native'
import { FlashList } from '@shopify/flash-list'
import { Text } from '../components/AppText'
import { SafeAreaView } from 'react-native-safe-area-context'
import Icon from '../components/Icon'
import { useNavigation, useFocusEffect, useRoute } from '@react-navigation/native'
import { COLORS, SPACING, RADIUS, TYPOGRAPHY } from '../theme/theme'
import Illustration from '../components/illustrations/Illustration'
import { AppAlert } from '../components/AppAlert'
import { useAvailableRides, AvailableRide } from '../hooks/useAvailableRides'
import { SkeletonRideCard } from '../components/Skeleton'
import { useAppStore } from '../store/useAppStore'
import { MunicipalityPickerModal } from '../components/MunicipalityPickerModal'
import { Municipality } from '../data/colombiaMunicipalities'
import { supabase } from '../services/supabase'
import { useFavoriteRoutes } from '../hooks/useFavoriteRoutes'
import { showSuccess } from '../utils/showError'
import { sortByRelevance } from '../utils/rideRelevance'
import { matchesQuery } from '../utils/textMatch'
import FeedPromoCard from '../components/FeedPromoCard'

// Reserva2: elegir conductor. Llega con origen, destino y pasajeros (búsqueda)
// o solo con municipio (Viajes ahora desde Inicio).
type RideParams = {
  municipality?: string
  origin?: string
  destination?: string
  passengers?: number
}

const formatCOP = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

// "2:30 p. m." -> { hour: "2:30", period: "p. m." }
function formatHourParts(iso: string) {
  const full = new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', hour12: true })
  const match = full.match(/^(\S+)\s+(.+)$/)
  return match ? { hour: match[1], period: match[2] } : { hour: full, period: '' }
}

const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString()

type VehicleFilterId = 'all' | 'auto' | 'busetica' | 'buseta'
const VEHICLE_FILTERS: { id: VehicleFilterId; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'auto', label: 'Auto' },
  { id: 'busetica', label: 'Minivan' },
  { id: 'buseta', label: 'Bus' },
]

type RideCardProps = {
  ride: AvailableRide
  passengers: number
  isSearch: boolean
  selected: boolean
  favorite: boolean
  onSelect: (id: string) => void
  onToggleFavorite: (ride: AvailableRide) => void
}

// React.memo + callbacks estables (ver onToggleFavorite más abajo): esta es la pantalla
// de más tráfico de la app ("Viajes ahora") y refetchea seguido (cualquier reserva de
// cualquier pasajero en cualquier ciudad la dispara) -- sin memo, cada refetch
// re-renderizaba TODAS las tarjetas visibles aunque no hubieran cambiado.
const RideCard = React.memo(function RideCard({ ride, passengers, isSearch, selected, favorite, onSelect, onToggleFavorite }: RideCardProps) {
  const seats = ride.seats_available_count ?? 0
  const fits = seats >= passengers
  const isFull = seats === 0
  const { hour, period } = formatHourParts(ride.departure_time)
  const isTomorrow = !isToday(ride.departure_time)

  let status: { text: string; color: string }
  if (isFull) {
    status = {
      text: isSearch
        ? `Sin cupos para ${passengers} ${plural(passengers, 'pasajero', 'pasajeros')}`
        : 'Sin cupos',
      color: COLORS.error,
    }
  } else if (!fits) {
    status = {
      text: `${seats} ${plural(seats, 'cupo libre', 'cupos libres')} · tu grupo no cabe`,
      color: COLORS.warningDark,
    }
  } else {
    status = {
      text: `${seats} ${plural(seats, 'cupo libre', 'cupos libres')}`,
      color: COLORS.success,
    }
  }

  const total = ride.total_seats ?? seats
  const taken = Math.max(total - seats, 0)

  return (
    <TouchableOpacity
      activeOpacity={fits ? 0.85 : 1}
      onPress={() => { if (fits) onSelect(ride.id) }}
      accessibilityState={{ selected, disabled: !fits }}
      style={[styles.ticketShadowWrap, isFull && styles.ticketDimmed]}
    >
      <View style={[styles.ticket, selected && styles.ticketSelected]}>
      <View style={styles.accentBar} />
      <View style={styles.ticketTop}>
        <View style={styles.ticketHead}>
          <View style={styles.timeGroup}>
            <View style={styles.timePill}>
              <Text style={styles.timeText}>{hour} {period}</Text>
            </View>
            {isTomorrow && (
              <View style={styles.tomorrowPill}>
                <Text style={styles.tomorrowText}>Mañana</Text>
              </View>
            )}
          </View>
          <TouchableOpacity
            onPress={() => onToggleFavorite(ride)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={styles.favBtn}
            accessibilityLabel={favorite ? 'Quitar de favoritas' : 'Guardar en favoritas'}
            accessibilityState={{ selected: favorite }}
          >
            <Icon name="Heart" size={18} color={favorite ? COLORS.error : COLORS.textTertiary} />
          </TouchableOpacity>
        </View>

        {/* Ruta + precio: el precio sube a la cabecera, al mismo nivel que la
            ruta -- es la decisión de más peso para elegir entre varias
            tarjetas, no debe quedar hasta abajo (ver project_plan_mejoras_experiencia_dic2026). */}
        <View style={styles.heroRow}>
          <Text style={styles.routeText} numberOfLines={2}>{ride.origin} → {ride.destination}</Text>
          <View style={styles.priceCol}>
            <Text style={styles.price}>{formatCOP(ride.price_per_seat)}</Text>
            <Text style={styles.priceLabel}>por cupo</Text>
          </View>
        </View>

        <View style={styles.ticketInfo}>
          {!!(ride.pickup_point || ride.dropoff_point) && (
            <Text style={styles.routeDetail} numberOfLines={1}>
              {ride.pickup_point ?? ride.origin} → {ride.dropoff_point ?? ride.destination}
            </Text>
          )}
          {!!ride.route_via && (
            <Text style={styles.routeDetail} numberOfLines={1}>
              <Text style={styles.routeViaPrefix}>Voy por </Text>
              <Text style={styles.routeViaName}>{ride.route_via}</Text>
            </Text>
          )}
          <View style={styles.driverRow}>
            <Text style={styles.driverName} numberOfLines={1}>{ride.driver_name}</Text>
            <Icon name="Star" size={12} color={COLORS.warning} />
            <Text style={styles.ratingText}>{ride.driver_rating ? Number(ride.driver_rating).toFixed(1) : 'Nuevo'}</Text>
          </View>
        </View>
      </View>

      <View style={styles.divider} />

      <View style={styles.ticketBottom}>
        <View style={styles.seatsCol}>
          <View style={styles.seatRow}>
            {Array.from({ length: Math.min(total, 10) }).map((_, index) => (
              <View key={index} style={[styles.seatBox, index < taken ? styles.seatTaken : styles.seatFree]} />
            ))}
          </View>
          <Text style={[styles.status, { color: status.color }]} numberOfLines={2}>{status.text}</Text>
        </View>
        {!!(ride.vehicle_make || ride.vehicle_plate || ride.vehicle_color) && (
          <Text style={styles.vehicleCaption} numberOfLines={1}>
            {[ride.vehicle_make, ride.vehicle_color, ride.vehicle_plate].filter(Boolean).join(' · ')}
          </Text>
        )}
      </View>
      </View>
    </TouchableOpacity>
  )
})

export default function AvailableRidesScreen() {
  const navigation = useNavigation()
  const route = useRoute()
  const params = (route.params ?? {}) as RideParams
  const { rides, loading, error, refetch } = useAvailableRides()
  const setSelectedRoute = useAppStore((s) => s.setSelectedRoute)
  const authUser = useAppStore((s) => s.authUser)
  const { isFavorite, addFavorite, removeFavorite } = useFavoriteRoutes(authUser?.id)

  // Referencia estable (useCallback) -- se pasa igual a TODAS las filas de la lista
  // (ver renderItem) para que React.memo en RideCard pueda saltarse el re-render de
  // filas sin cambios en vez de recibir una función nueva por fila en cada pasada.
  const toggleFavorite = useCallback((ride: AvailableRide) => {
    if (isFavorite(ride.id)) {
      removeFavorite(ride.id)
      showSuccess('Ruta quitada de favoritas')
    } else {
      addFavorite({ id: ride.id, origin: ride.origin, destination: ride.destination })
      showSuccess('Ruta guardada en favoritas')
    }
  }, [isFavorite, addFavorite, removeFavorite])
  const user = useAppStore((s) => s.user)
  const [refreshing, setRefreshing] = useState(false)
  const [municipality, setMunicipality] = useState<string | null>(params.municipality ?? null)
  const [showPicker, setShowPicker] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const isSearch = !!(params.origin && params.destination)
  const passengers = isSearch ? (params.passengers ?? 1) : 1
  const [showAllDays, setShowAllDays] = useState(false)
  const [vehicleFilter, setVehicleFilter] = useState<VehicleFilterId>('all')

  useFocusEffect(
    useCallback(() => {
      refetch()
    }, [refetch])
  )

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await refetch()
    setRefreshing(false)
  }, [refetch])

  const handleMunicipalitySelect = async (m: Municipality) => {
    setShowPicker(false)
    setMunicipality(m.name)
    if (user?.id) {
      await supabase.from('profiles').update({ preferred_municipality: m.name }).eq('id', user.id)
    }
  }

  const visibleRides = useMemo(() => {
    const now = Date.now()
    // El servidor ya bloquea reservar tu propia ruta (reserve_seats: "No
    // puedes reservar un cupo en tu propio viaje") -- pero sin esto, un
    // conductor que cambia a modo pasajero la ve en su propia búsqueda,
    // puede entrar hasta elegir asientos, y solo ahí se entera que no puede.
    // Mejor que nunca aparezca.
    const ownRoutesExcluded = user?.id ? rides.filter((r) => r.driver_id !== user.id) : rides
    let filtered: AvailableRide[]
    if (isSearch) {
      filtered = ownRoutesExcluded.filter((r) =>
        (showAllDays || isToday(r.departure_time)) &&
        (vehicleFilter === 'all' || r.vehicle_type === vehicleFilter) &&
        new Date(r.departure_time).getTime() > now &&
        matchesQuery(r.origin, params.origin ?? '') &&
        matchesQuery(r.destination, params.destination ?? '')
      )
    } else if (!municipality) {
      filtered = ownRoutesExcluded
    } else {
      filtered = ownRoutesExcluded.filter((r) => matchesQuery(r.origin, municipality) || matchesQuery(r.destination, municipality))
    }
    return sortByRelevance(filtered)
  }, [rides, isSearch, params.origin, params.destination, municipality, user?.id, showAllDays, vehicleFilter])

  const selectedRide = visibleRides.find((r) => r.id === selectedId) ?? null

  const handleContinue = () => {
    if (!selectedRide) return
    if (!authUser) {
      AppAlert.info({
        title: 'Inicia sesión',
        message: 'Debes iniciar sesión para reservar un viaje.',
        onClose: () => navigation.navigate('Login' as never),
      })
      return
    }
    setSelectedRoute(selectedRide)
    navigation.navigate('SeatSelection' as never)
  }

  const renderEmpty = () => (
    <View style={styles.emptyContainer}>
      <Illustration name="theSearch" width={200} />
      <Text style={styles.emptyTitle}>No hay viajes disponibles</Text>
      <Text style={styles.emptyText}>
        {isSearch ? 'Prueba con diferentes ciudades u horarios' : 'Aún no hay viajes publicados en este municipio'}
      </Text>
      <TouchableOpacity style={styles.secondaryBtn} onPress={onRefresh}>
        <Text style={styles.secondaryBtnText}>Actualizar</Text>
      </TouchableOpacity>
      {isSearch && (
        <View style={styles.discoverNudge}>
          <FeedPromoCard
            variant="info"
            icon="MapPin"
            title="Pide un viaje personalizado"
            subtitle="Publica lo que necesitas y un conductor disponible te hace una propuesta"
            ctaLabel="Crear solicitud"
            onPress={() => navigation.navigate('AirportRequest' as never)}
          />
        </View>
      )}
    </View>
  )

  const renderError = () => (
    <View style={styles.emptyContainer}>
      <Icon name="CircleAlert" size={48} color={COLORS.error} />
      <Text style={[styles.emptyTitle, { color: COLORS.error }]}>Error cargando viajes</Text>
      <Text style={styles.emptyText}>{error}</Text>
      <TouchableOpacity style={styles.secondaryBtn} onPress={onRefresh}>
        <Text style={styles.secondaryBtnText}>Reintentar</Text>
      </TouchableOpacity>
    </View>
  )

  const rideCount = `${visibleRides.length} ${plural(visibleRides.length, 'viaje', 'viajes')}`

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn} accessibilityLabel="Volver">
          <Icon name="ChevronLeft" size={24} color={COLORS.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerContent}>
          {isSearch ? (
            <>
              <Text style={styles.stepLabel}>Paso 2 de 5 · Elige conductor</Text>
              <Text style={styles.title} numberOfLines={1}>{params.origin} → {params.destination}</Text>
              <Text style={styles.subtitle}>
                {passengers} {plural(passengers, 'pasajero', 'pasajeros')} · {rideCount}
              </Text>
              <View style={styles.filterChipRow}>
                <TouchableOpacity
                  style={[styles.filterChip, !showAllDays && styles.filterChipActive]}
                  onPress={() => setShowAllDays(false)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: !showAllDays }}
                >
                  <Text style={[styles.filterChipText, !showAllDays && styles.filterChipTextActive]}>Hoy</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.filterChip, showAllDays && styles.filterChipActive]}
                  onPress={() => setShowAllDays(true)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: showAllDays }}
                >
                  <Text style={[styles.filterChipText, showAllDays && styles.filterChipTextActive]}>Todos los días</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.filterChipRow}>
                {VEHICLE_FILTERS.map((v) => (
                  <TouchableOpacity
                    key={v.id}
                    style={[styles.filterChip, vehicleFilter === v.id && styles.filterChipActive]}
                    onPress={() => setVehicleFilter(v.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: vehicleFilter === v.id }}
                  >
                    <Text style={[styles.filterChipText, vehicleFilter === v.id && styles.filterChipTextActive]}>{v.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          ) : (
            <>
              <Text style={styles.title}>Viajes ahora</Text>
              <TouchableOpacity
                style={styles.municipalityPill}
                onPress={() => setShowPicker(true)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={municipality ? `Municipio: ${municipality}. Toca para cambiarlo` : 'Elige tu municipio'}
              >
                <Icon name="MapPin" size={14} color={COLORS.primary} />
                <Text style={styles.municipalityText} numberOfLines={1}>
                  {municipality ?? 'Elige tu municipio'}
                </Text>
                <Icon name="ChevronDown" size={14} color={COLORS.primary} />
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      {loading && rides.length === 0 ? (
        <View style={styles.listContent}>
          <SkeletonRideCard />
          <SkeletonRideCard />
          <SkeletonRideCard />
        </View>
      ) : error && rides.length === 0 ? (
        renderError()
      ) : visibleRides.length === 0 ? (
        renderEmpty()
      ) : (
        <FlashList
          data={visibleRides}
          renderItem={({ item }) => (
            <RideCard
              ride={item}
              passengers={passengers}
              isSearch={isSearch}
              selected={item.id === selectedId}
              favorite={isFavorite(item.id)}
              onSelect={setSelectedId}
              onToggleFavorite={toggleFavorite}
            />
          )}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          showsVerticalScrollIndicator={false}
        />
      )}

      {visibleRides.length > 0 && (
        <View style={styles.footer}>
          <TouchableOpacity
            style={[styles.cta, !selectedRide && styles.ctaDisabled]}
            onPress={handleContinue}
            disabled={!selectedRide}
            activeOpacity={0.85}
          >
            <Text style={[styles.ctaText, !selectedRide && styles.ctaTextDisabled]}>
              {selectedRide
                ? `Elegir ${formatHourParts(selectedRide.departure_time).hour} ${formatHourParts(selectedRide.departure_time).period}`
                : 'Elige un viaje'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <MunicipalityPickerModal
        visible={showPicker}
        current={municipality}
        onSelect={handleMunicipalitySelect}
        onClose={() => setShowPicker(false)}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  ticketShadowWrap: {
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.white,
    marginBottom: SPACING.sm,
    shadowColor: COLORS.primary,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.18,
    shadowRadius: 8,
    elevation: 3,
  },
  ticket: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  ticketSelected: { borderColor: COLORS.primary, borderWidth: 2 },
  ticketDimmed: { opacity: 0.55 },
  // Firma visual de Trive, repetida en toda tarjeta de viaje (ver
  // project_plan_mejoras_experiencia_dic2026): una sola barra azul, discreta,
  // en vez de teñir todo de color -- se sostiene bien aunque haya 30-50
  // tarjetas seguidas en la lista.
  accentBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: COLORS.primary },
  ticketTop: { paddingHorizontal: SPACING.lg, paddingVertical: SPACING.md, paddingLeft: SPACING.lg + 4, gap: SPACING.xs },
  ticketHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  timeGroup: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xs },
  timePill: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceAlt,
  },
  timeText: { fontSize: 12, fontWeight: '600', color: COLORS.textSecondary },
  tomorrowPill: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.warningLight,
  },
  tomorrowText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.extrabold, color: COLORS.warningDark },
  favBtn: { width: 34, height: 34, borderRadius: RADIUS.md, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.surfaceAlt },
  // Cabecera: la ruta y el precio quedan al mismo nivel, pero el precio pesa
  // casi el doble -- es la decisión de más peso para elegir entre varias
  // tarjetas, ya no se pierde hasta abajo.
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: SPACING.sm, marginTop: 2 },
  ticketInfo: { gap: 4 },
  routeText: { flex: 1, fontSize: 16, fontWeight: '700', color: COLORS.textPrimary, lineHeight: 20 },
  routeDetail: { ...TYPOGRAPHY.caption, color: COLORS.textSecondary, marginTop: 2 },
  routeViaPrefix: { fontWeight: '700', color: COLORS.textSecondary },
  // Antes vinotinto (color de error/alerta en toda la app) -- se quita: esto
  // no es una alerta, es solo información de la ruta. El vinotinto queda
  // reservado para cuando sí hay urgencia real (último cupo).
  routeViaName: { fontWeight: '700', color: COLORS.textPrimary },
  driverRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  driverName: { fontSize: 13, color: COLORS.textSecondary, flexShrink: 1 },
  ratingText: { fontSize: 13, fontWeight: '700', color: COLORS.textSecondary },
  divider: { height: 1, backgroundColor: COLORS.border, marginHorizontal: SPACING.lg },
  ticketBottom: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingLeft: SPACING.lg + 4,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    gap: SPACING.md,
  },
  seatsCol: { flex: 1, gap: 4 },
  seatRow: { flexDirection: 'row', gap: 3 },
  seatBox: { width: 9, height: 9, borderRadius: 3 },
  seatFree: { backgroundColor: COLORS.primary },
  seatTaken: { backgroundColor: COLORS.border },
  status: { fontSize: 12, fontWeight: '600' },
  // Vehículo: antes 3 chips + una ilustración de carro -- bajan a una sola
  // línea discreta (importa cuando ya vas a montarte, no para decidir entre
  // varias tarjetas de un vistazo).
  vehicleCaption: { fontSize: 11, color: COLORS.textTertiary, flexShrink: 1, textAlign: 'right' },
  priceCol: { alignItems: 'flex-end', flexShrink: 0 },
  price: {
    fontSize: 24,
    fontWeight: '800',
    color: COLORS.primary,
    lineHeight: 26,
  },
  priceLabel: { fontSize: 11, fontWeight: '500', color: COLORS.textTertiary, marginTop: 2 },
  safe: { flex: 1, backgroundColor: COLORS.background },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.md,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerContent: { flex: 1 },
  stepLabel: { fontSize: 12, fontWeight: '700', color: COLORS.textSecondary },
  title: { marginTop: 4, fontSize: 22, fontWeight: '800', color: COLORS.textPrimary, letterSpacing: -0.2 },
  subtitle: { marginTop: 2, fontSize: 14, color: COLORS.textSecondary },
  filterChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm, marginTop: SPACING.sm },
  filterChip: {
    paddingHorizontal: SPACING.md, paddingVertical: 6, borderRadius: RADIUS.full,
    backgroundColor: COLORS.backgroundAlt,
  },
  filterChipActive: { backgroundColor: COLORS.primaryTint },
  filterChipText: { fontSize: 13, fontWeight: '700', color: COLORS.textSecondary },
  filterChipTextActive: { color: COLORS.primary },

  listContent: { paddingHorizontal: SPACING.xl, paddingBottom: SPACING.lg },

  card: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 20,
    padding: 16,
    marginBottom: 12,
    backgroundColor: COLORS.white,
  },
  cardSelected: {
    borderColor: COLORS.primary,
    borderWidth: 2,
    shadowColor: COLORS.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 3,
  },
  municipalityPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    marginTop: SPACING.xs,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.full,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primaryTint,
  },
  municipalityText: { fontSize: 13, fontWeight: '700', color: COLORS.primary, maxWidth: 220 },


  emptyContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: SPACING.xl },
  emptyTitle: { marginTop: SPACING.md, fontSize: 17, fontWeight: '700', color: COLORS.textPrimary },
  emptyText: { marginTop: SPACING.sm, fontSize: 14, color: COLORS.textSecondary, textAlign: 'center' },
  secondaryBtn: {
    marginTop: SPACING.lg,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  secondaryBtnText: { fontSize: 14, fontWeight: '700', color: COLORS.primary },
  discoverNudge: { width: '100%', marginTop: SPACING.xl },

  footer: { paddingHorizontal: SPACING.xl, paddingBottom: SPACING.lg, paddingTop: SPACING.sm },
  cta: { height: 54, borderRadius: 16, backgroundColor: COLORS.primary, alignItems: 'center', justifyContent: 'center' },
  ctaDisabled: { backgroundColor: COLORS.surfaceAlt },
  ctaText: { fontSize: 16, fontWeight: '700', color: COLORS.textInverse },
  ctaTextDisabled: { color: COLORS.textTertiary },
})
