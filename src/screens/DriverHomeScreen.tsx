import React, { useState, useCallback } from 'react'
import { View, TouchableOpacity, StyleSheet, ScrollView, RefreshControl } from 'react-native'
import { Text } from '../components/AppText'
import { useNavigation, useFocusEffect } from '@react-navigation/native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { LinearGradient } from 'expo-linear-gradient'
import Icon from '../components/Icon'
import { COLORS, SPACING, RADIUS, TYPOGRAPHY, SHADOWS } from '../theme/theme'
import Illustration from '../components/illustrations/Illustration'
import { useAppStore } from '../store/useAppStore'
import { useProfile } from '../hooks/useProfile'
import { supabase } from '../services/supabase'
import { useDriverPayments } from './payments/useDriverPayments'
import { useDriverTodayRoutes } from './driver/useDriverTodayRoutes'
import { formatHoraPartes } from './passenger/passengerFormat'
import PublishSheet from '../components/driver/PublishSheet'
import { useCreateRouteGate } from '../hooks/useCreateRouteGate'
import FeedPromoCard from '../components/FeedPromoCard'
import { ROUTE_FEE_MIN } from '../utils/platformFees'

type HomeNudge = 'verification' | 'recharge' | 'referral' | null

// Mismos 5 documentos requeridos que driverApproval.ts (antecedentes se quitó
// como requisito el 2026-11-19). No se reusa hasAllDocumentsApproved() aquí
// a propósito: esa función trata 'verifying' (ya subido, esperando revisión
// del admin) igual que "pendiente", y mostraría "sube tu documento" a un
// conductor que YA lo subió -- copy falsa y confusa. El nudge solo debe
// disparar si de verdad falta subir algo (nunca se subió) o fue rechazado.
const REQUIRED_DRIVER_DOCS = ['cedula', 'licencia', 'tarjeta_propiedad', 'soat', 'tecnomecanica']

const getGreeting = () => {
  const h = new Date().getHours()
  if (h < 12) return 'Buenos días'
  if (h < 18) return 'Buenas tardes'
  return 'Buenas noches'
}

export default function DriverHomeScreen() {
  const navigation = useNavigation<any>()
  const user = useAppStore((s) => s.user)
  const setViewingAsPassenger = useAppStore((s) => s.setViewingAsPassenger)
  const { profile, fetchProfile } = useProfile(user?.id)
  const { goToCreateRoute } = useCreateRouteGate(user?.id)
  const [pendingAirportCount, setPendingAirportCount] = useState(0)
  const [showPublishMenu, setShowPublishMenu] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [nudge, setNudge] = useState<HomeNudge>(null)
  const { payments: pendingPayments, reload: reloadPayments } = useDriverPayments(user?.id)
  const { routes: todayRoutes, reload: reloadTodayRoutes } = useDriverTodayRoutes(user?.id)
  const pendingPaymentsCount = pendingPayments.length

  // Mismo filtro que usa la lista real (loadDriverFeed en useAirportNegotiation):
  // por municipio del conductor (si lo tiene) y excluyendo las que ya descartó.
  // Sin esto, el badge cuenta solicitudes que el conductor nunca va a ver en la lista.
  // El filtro y el conteo se hacen en la base (get_pending_airport_request_count)
  // en vez de traer todas las solicitudes pendientes del país al teléfono.
  const loadAirportCount = useCallback(async () => {
    const driverId = user?.id
    if (!driverId) {
      setPendingAirportCount(0)
      return
    }

    const { data, error } = await supabase.rpc('get_pending_airport_request_count', { p_driver_id: driverId })
    setPendingAirportCount(error ? 0 : (data ?? 0))
  }, [user?.id])

  // Una sola tarjeta de nudge a la vez (nunca 3 apiladas) -- la que más urge
  // primero: sin documentos al día bloquea publicar en cualquier momento, sin
  // saldo bloquea la próxima ruta concreta, referidos es solo informativo.
  // Ver artifact de diseño aprobado: https://claude.ai/artifact/GMFa2fXN2fmeAMB4UTRkL6
  const loadNudge = useCallback(async () => {
    if (!user?.id) {
      setNudge(null)
      return
    }

    const { data: docs } = await supabase
      .from('driver_documents')
      .select('document_type, status')
      .eq('driver_id', user.id)
    const statusByType = new Map((docs ?? []).map((d) => [d.document_type, d.status]))
    const needsDocumentAction = REQUIRED_DRIVER_DOCS.some((type) => {
      const status = statusByType.get(type)
      return !status || status === 'rejected'
    })
    if (needsDocumentAction) {
      setNudge('verification')
      return
    }

    if ((user.balance ?? 0) < ROUTE_FEE_MIN) {
      setNudge('recharge')
      return
    }

    const { data: referrals } = await supabase.rpc('get_my_referrals')
    setNudge(!referrals || referrals.length === 0 ? 'referral' : null)
  }, [user?.id, user?.balance])

  useFocusEffect(
    useCallback(() => {
      loadAirportCount()
      reloadPayments()
      loadNudge()
      if (user?.id) fetchProfile(user.id)
    }, [loadAirportCount, reloadPayments, loadNudge, fetchProfile, user?.id])
  )

  const handleRefresh = async () => {
    setRefreshing(true)
    await Promise.all([
      loadAirportCount(),
      reloadPayments(),
      reloadTodayRoutes(),
      loadNudge(),
      user?.id ? fetchProfile(user.id) : Promise.resolve(),
    ])
    setRefreshing(false)
  }

  const fullName = user?.name ?? 'Conductor'
  const balance = (user?.balance ?? 0).toLocaleString('es-CO')

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={COLORS.primary} />}
      >
        <View style={styles.header}>
          <Text style={styles.greeting}>{getGreeting()}</Text>
          <Text style={styles.name} numberOfLines={1}>{fullName}</Text>
        </View>

        <View style={styles.modeRow}>
          <View style={styles.modePill}>
            <Icon name="Car" size={13} color={COLORS.primary} />
            <Text style={styles.modeText}>Conductor</Text>
          </View>
          <TouchableOpacity style={styles.switchModePill} onPress={() => setViewingAsPassenger(true)} activeOpacity={0.85}>
            <Icon name="User" size={13} color={COLORS.white} />
            <Text style={styles.switchModeText}>Usar como pasajero</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={styles.primaryCta} onPress={() => setShowPublishMenu(true)} activeOpacity={0.88}>
          <View style={styles.primaryCtaIcon}>
            <Icon name="Plus" size={22} color={COLORS.primary} />
          </View>
          <View style={styles.primaryCtaText}>
            <Text style={styles.primaryCtaTitle}>Publicar ruta</Text>
            <Text style={styles.primaryCtaSub}>Publica cupos para hoy o para después</Text>
          </View>
          <Icon name="ChevronRight" size={18} color={COLORS.white} />
        </TouchableOpacity>

        <Text style={styles.sectionTitle}>Tus rutas de hoy</Text>
        {todayRoutes.length === 0 ? (
          <View style={styles.emptyToday}>
            <Illustration name="todayRoutes" width={102} />
            <Text style={styles.emptyTodayText}>No tienes rutas programadas para hoy</Text>
          </View>
        ) : (
          <View style={styles.ridesList}>
            {todayRoutes.map((route) => {
              const hora = formatHoraPartes(route.departure_time)
              const reservados = route.total_seats - route.available_seats
              return (
                <TouchableOpacity
                  key={route.id}
                  style={styles.rideRow}
                  onPress={() => navigation.navigate('DriverPanel' as never)}
                  activeOpacity={0.85}
                >
                  <View style={styles.rideTime}>
                    <Text style={styles.rideHour}>{hora.hora}</Text>
                    <Text style={styles.ridePeriod}>{hora.periodo}</Text>
                    <LinearGradient
                      colors={['rgba(0,0,0,0.28)', 'rgba(0,0,0,0)']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={styles.rideTimeShadow}
                    />
                  </View>
                  <View style={styles.rideMiddle}>
                    <Text style={styles.rideRoute} numberOfLines={1}>{route.origin} → {route.destination}</Text>
                    <Text style={styles.rideSeats}>
                      {reservados} de {route.total_seats} cupos reservados
                      {route.status === 'in_progress' ? ' · En curso' : ''}
                    </Text>
                  </View>
                  <Icon name="ChevronRight" size={16} color={COLORS.textTertiary} style={styles.rideChevron} />
                </TouchableOpacity>
              )
            })}
          </View>
        )}

        {nudge === 'verification' && (
          <View style={styles.nudgeWrap}>
            <FeedPromoCard
              variant="action"
              icon="FileText"
              title="Te falta un documento por subir"
              subtitle="Complétalos para que nada te bloquee al publicar"
              ctaLabel="Subir documento"
              onPress={() => navigation.navigate('DriverDocuments' as never)}
            />
          </View>
        )}
        {nudge === 'recharge' && (
          <View style={styles.nudgeWrap}>
            <FeedPromoCard
              variant="action"
              icon="Wallet"
              title="Te falta saldo para publicar"
              subtitle={`Necesitas al menos $${ROUTE_FEE_MIN.toLocaleString('es-CO')} para tu próxima ruta`}
              ctaLabel="Recargar ahora"
              onPress={() => navigation.navigate('Wallet' as never)}
            >
              <View style={styles.nudgeChipsRow}>
                <View style={styles.nudgeChip}>
                  <Text style={styles.nudgeChipValue}>$20.000</Text>
                  <Text style={styles.nudgeChipTag}>Para tu día</Text>
                </View>
                <View style={styles.nudgeChip}>
                  <Text style={styles.nudgeChipValue}>$40.000</Text>
                  <Text style={styles.nudgeChipTag}>Recomendado</Text>
                </View>
              </View>
            </FeedPromoCard>
          </View>
        )}
        {nudge === 'referral' && (
          <View style={styles.nudgeWrap}>
            <FeedPromoCard
              variant="info"
              icon="Users"
              title="Invita a un conductor y gana $2.500"
              subtitle="Tu código ya está listo para compartir"
              ctaLabel="Compartir código"
              onPress={() => navigation.navigate('Referral' as never)}
            />
          </View>
        )}

        <View style={styles.walletCard}>
          <Text style={styles.walletLabel}>Saldo para publicar</Text>
          <Text style={styles.walletValue}>${balance}</Text>
          <Text style={styles.walletHint}>Cada ruta que publicas cuesta el 7,8% de su valor, con un mínimo de $2.500.</Text>
          <TouchableOpacity
            style={styles.walletBtn}
            onPress={() => navigation.navigate('Wallet' as never)}
            activeOpacity={0.85}
          >
            <Text style={styles.walletBtnText}>Ver billetera</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <View style={styles.statText}>
              <Text style={styles.statValue}>{profile?.total_trips ?? 0}</Text>
              <Text style={styles.statLabel}>Viajes</Text>
            </View>
            <Illustration name="driverTrips" width={60} />
          </View>
          <View style={styles.stat}>
            <View style={styles.statText}>
              <Text style={styles.statValue}>★ {user?.rating ? Number(user.rating).toFixed(1) : '--'}</Text>
              <Text style={styles.statLabel}>Calificación</Text>
            </View>
            <Illustration name="driverRating" width={34} />
          </View>
        </View>

        <View style={styles.list}>
          <TouchableOpacity
            style={styles.listRow}
            onPress={() => navigation.navigate('Main' as never, { screen: 'Requests' } as never)}
            activeOpacity={0.7}
          >
            <View style={styles.cardIcon}>
              <Icon name="Plane" size={20} color={COLORS.primary} />
            </View>
            <View style={styles.cardText}>
              <Text style={styles.cardTitle}>Solicitudes de viaje</Text>
              <Text style={styles.cardSub}>
                {pendingAirportCount > 0 ? `${pendingAirportCount} solicitudes esperando respuesta` : 'Sin solicitudes pendientes'}
              </Text>
            </View>
            {pendingAirportCount > 0 && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{pendingAirportCount > 99 ? '99+' : pendingAirportCount}</Text>
              </View>
            )}
            <Icon name="ChevronRight" size={16} color={COLORS.textTertiary} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.listRow}
            onPress={() => navigation.navigate('DriverPayments' as never)}
            activeOpacity={0.7}
          >
            <View style={styles.cardIcon}>
              <Icon name="Banknote" size={20} color={COLORS.primary} />
            </View>
            <View style={styles.cardText}>
              <Text style={styles.cardTitle}>Pagos por confirmar</Text>
              <Text style={styles.cardSub}>
                {pendingPaymentsCount > 0
                  ? `${pendingPaymentsCount} ${pendingPaymentsCount === 1 ? 'pago esperando' : 'pagos esperando'} tu confirmación`
                  : 'Sin pagos pendientes de confirmar'}
              </Text>
            </View>
            {pendingPaymentsCount > 0 && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{pendingPaymentsCount > 99 ? '99+' : pendingPaymentsCount}</Text>
              </View>
            )}
            <Icon name="ChevronRight" size={16} color={COLORS.textTertiary} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.listRow}
            onPress={() => navigation.navigate('DriverPanel' as never)}
            activeOpacity={0.7}
          >
            <View style={styles.cardIcon}>
              <Icon name="LayoutDashboard" size={20} color={COLORS.primary} />
            </View>
            <View style={styles.cardText}>
              <Text style={styles.cardTitle}>Mi panel</Text>
              <Text style={styles.cardSub}>Reservas, pasajeros y estado de tus rutas</Text>
            </View>
            <Icon name="ChevronRight" size={16} color={COLORS.textTertiary} />
          </TouchableOpacity>
        </View>
      </ScrollView>

      <PublishSheet
        visible={showPublishMenu}
        onClose={() => setShowPublishMenu(false)}
        onCreateRoute={goToCreateRoute}
        onRecurringRoutes={() => navigation.navigate('RecurringRoutes' as never)}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xxxl },

  header: {},
  greeting: { ...TYPOGRAPHY.body2, color: COLORS.textSecondary },
  name: { fontSize: 19, fontWeight: '800', color: COLORS.textPrimary, letterSpacing: -0.3, marginTop: 6 },

  modeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: SPACING.md },
  modePill: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.xs,
    backgroundColor: COLORS.primaryTint, paddingHorizontal: SPACING.md, paddingVertical: SPACING.xs + 2, borderRadius: RADIUS.full,
  },
  modeText: { fontSize: 13, fontWeight: '700', color: COLORS.primary },
  switchModePill: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.xs,
    backgroundColor: COLORS.primary, paddingHorizontal: SPACING.md, paddingVertical: SPACING.xs + 2, borderRadius: RADIUS.full,
  },
  switchModeText: { fontSize: 13, fontWeight: '700', color: COLORS.white },

  sectionTitle: { fontSize: 18, fontWeight: '800', color: COLORS.textPrimary, marginTop: SPACING.xl },
  emptyToday: { alignItems: 'center', marginTop: 0, paddingVertical: SPACING.xs },
  emptyTodayText: { fontSize: 13, color: COLORS.textSecondary, marginTop: SPACING.sm },
  ridesList: { marginTop: SPACING.sm + 2, gap: SPACING.sm + 2 },
  rideRow: {
    flexDirection: 'row', alignItems: 'stretch',
    borderRadius: RADIUS.lg, borderWidth: 1, borderColor: COLORS.textPrimary,
    overflow: 'hidden',
  },
  rideTime: {
    minWidth: 72,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.textPrimary,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.sm,
  },
  rideTimeShadow: { position: 'absolute', top: 0, right: -10, bottom: 0, width: 10 },
  rideHour: { fontSize: 17, fontWeight: '800', color: COLORS.white },
  ridePeriod: { fontSize: 11, fontWeight: '600', color: 'rgba(255,255,255,0.75)' },
  rideMiddle: { flex: 1, justifyContent: 'center', paddingVertical: SPACING.sm, paddingHorizontal: SPACING.lg },
  rideRoute: { fontSize: 15, fontWeight: '700', color: COLORS.textPrimary },
  rideSeats: { fontSize: 13, color: COLORS.textSecondary, marginTop: 2 },
  rideChevron: { alignSelf: 'center', marginRight: SPACING.md },

  nudgeWrap: { marginTop: SPACING.lg },
  nudgeChipsRow: { flexDirection: 'row', gap: SPACING.sm },
  nudgeChip: { flex: 1, backgroundColor: COLORS.white, borderRadius: RADIUS.md, padding: SPACING.sm + 2, alignItems: 'center' },
  nudgeChipValue: { fontSize: 15, fontWeight: '800', color: COLORS.textPrimary },
  nudgeChipTag: { fontSize: 11, color: COLORS.textSecondary, marginTop: 2 },

  walletCard: {
    shadowColor: COLORS.primary,
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.48,
    shadowRadius: 26,
    elevation: 14,
    marginTop: SPACING.xl, borderRadius: RADIUS.lg, padding: SPACING.xl, backgroundColor: COLORS.primary,
  },
  walletLabel: {
    fontSize: 13, fontWeight: '600', color: COLORS.white, opacity: 0.85,
    textShadowColor: 'rgba(8, 45, 102, 0.35)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 6,
  },
  walletValue: {
    fontSize: 32, fontWeight: '800', color: COLORS.white, marginTop: SPACING.xs, letterSpacing: -0.5,
    textShadowColor: 'rgba(8, 45, 102, 0.35)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 6,
  },
  walletHint: {
    fontSize: 13, color: COLORS.white, opacity: 0.85, marginTop: SPACING.xs, lineHeight: 19,
    textShadowColor: 'rgba(8, 45, 102, 0.35)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 6,
  },
  walletBtn: {
    // Shadow azul (igual al fondo de la tarjeta) no se nota -- igual que
    // primaryCtaIcon, se usa negro bien opaco para que el botón blanco sí se
    // vea elevado sobre este fondo de color.
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.4,
    shadowRadius: 6,
    elevation: 6,
    marginTop: SPACING.lg, height: 46, borderRadius: RADIUS.md, backgroundColor: COLORS.white,
    alignItems: 'center', justifyContent: 'center',
  },
  walletBtnText: { fontSize: 15, fontWeight: '700', color: COLORS.primary },

  statsRow: { flexDirection: 'row', gap: SPACING.md, marginTop: SPACING.md },
  stat: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACING.sm,
    backgroundColor: COLORS.white, borderRadius: RADIUS.lg, padding: SPACING.lg, borderWidth: 1, borderColor: COLORS.border,
    overflow: 'hidden',
  },
  statText: { flexShrink: 1 },
  statValue: { fontSize: 18, fontWeight: '800', color: COLORS.textPrimary },
  statLabel: { fontSize: 13, color: COLORS.textSecondary, marginTop: SPACING.xs },

  primaryCta: {
    shadowColor: COLORS.textPrimary,
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.4,
    shadowRadius: 26,
    elevation: 14,
    marginTop: SPACING.lg, flexDirection: 'row', alignItems: 'center', gap: SPACING.md,
    backgroundColor: COLORS.textPrimary, borderRadius: RADIUS.lg, padding: SPACING.lg,
  },
  primaryCtaIcon: {
    width: 44, height: 44, borderRadius: RADIUS.md, backgroundColor: COLORS.white,
    alignItems: 'center', justifyContent: 'center',
    // La sombra estándar (SHADOWS.sm) es negra casi transparente, pensada para
    // fondos claros -- sobre este fondo ya oscuro (primaryCta) no se nota nada.
    // Esta va mucho más opaca a propósito, para que sí se vea como un botón
    // elevado sobre la tarjeta oscura.
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.45,
    shadowRadius: 6,
    elevation: 6,
  },
  primaryCtaText: { flex: 1 },
  primaryCtaTitle: {
    fontSize: 16, fontWeight: '700', color: COLORS.white,
    textShadowColor: 'rgba(8, 45, 102, 0.35)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 6,
  },
  primaryCtaSub: {
    fontSize: 13, color: COLORS.white, opacity: 0.75, marginTop: 2,
    textShadowColor: 'rgba(8, 45, 102, 0.35)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 6,
  },

  // Lista unificada (Solicitudes de viaje / Pagos por confirmar / Mi panel):
  // sangra hasta el borde de la pantalla cancelando el padding de `content`,
  // igual que las listas de DriverProfileView.tsx -- se ve integrada, no como
  // tres cards sueltas con espacio a los lados.
  list: {
    marginTop: SPACING.md, marginHorizontal: -SPACING.lg,
    backgroundColor: COLORS.white, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: COLORS.border, overflow: 'hidden',
  },
  listRow: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.md,
    paddingHorizontal: SPACING.lg, paddingVertical: SPACING.lg,
    borderTopWidth: 1, borderTopColor: COLORS.borderLight,
  },
  cardIcon: { width: 44, height: 44, borderRadius: RADIUS.md, backgroundColor: COLORS.primaryTint, alignItems: 'center', justifyContent: 'center' },
  cardText: { flex: 1 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: COLORS.textPrimary },
  cardSub: { fontSize: 13, color: COLORS.textSecondary, marginTop: 2 },
  badge: {
    minWidth: 22, height: 22, borderRadius: 11, backgroundColor: COLORS.notificationBadge,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6,
  },
  badgeText: { fontSize: 11, fontWeight: '800', color: COLORS.white },

})
