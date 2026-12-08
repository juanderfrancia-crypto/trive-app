import React, { useState, useEffect, useRef } from 'react'
import { View, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Animated } from 'react-native'
import { Image } from 'expo-image'
import { Text } from '../components/AppText'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRoute, useNavigation } from '@react-navigation/native'
import { COLORS, TYPOGRAPHY, SPACING, RADIUS } from '../theme/theme'
import { useAirportNegotiation } from '../hooks/useAirportNegotiation'
import { usePastDriverIds } from '../hooks/usePastDriverIds'
import { useAppStore } from '../store/useAppStore'
import { showSuccess, showError } from '../utils/showError'
import { AppAlert } from '../components/AppAlert'
import Icon from '../components/Icon'
import { VEHICLE_TYPES } from './driver/PublishRouteFlow'
import { parseServerDate } from '../utils/serverDate'

const vehicleName = (id?: string | null) => VEHICLE_TYPES.find((v) => v.id === id)?.name ?? 'Auto'
import Illustration from '../components/illustrations/Illustration'

// "Publicada hace X" -- mismo criterio de redondeo que AirportTripStatusScreen
// usa para "Última ubicación hace X min".
function timeAgoLabel(iso: string, nowMs: number): string {
  const minutes = Math.round((nowMs - parseServerDate(iso).getTime()) / 60000)
  if (minutes < 1) return 'Publicada hace instantes'
  if (minutes < 60) return `Publicada hace ${minutes} min`
  const hours = Math.round(minutes / 60)
  return `Publicada hace ${hours} ${hours === 1 ? 'hora' : 'horas'}`
}

export default function AirportRequestDetailsScreen() {
  const navigation = useNavigation<any>()
  const route = useRoute<any>()
  const { requestId } = route.params || {}

  const {
    requests,
    offers,
    loading,
    error,
    loadOffersForRequest,
    loadSingleRequest,
    acceptPassengerOffer,
    rejectOffer,
    cancelRequest,
  } = useAirportNegotiation()

  const [loadingRequest, setLoadingRequest] = useState(!requests.find(r => r.id === requestId))
  const user = useAppStore((s) => s.user)
  const pastDriverIds = usePastDriverIds(user?.id)

  const request = requests.find(r => r.id === requestId)

  // Reloj propio para que "Publicada hace X min" avance solo, sin esperar a
  // que llegue algo nuevo por realtime -- mismo patrón que el "En vivo"/
  // "hace X min" de AirportTripStatusScreen.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(id)
  }, [])

  const pulseAnim = useRef(new Animated.Value(1)).current
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 0.35, duration: 800, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
      ])
    )
    loop.start()
    return () => loop.stop()
  }, [pulseAnim])

  useEffect(() => {
    if (requestId && !request && loadingRequest) {
      loadSingleRequest(requestId).then(() => {
        setLoadingRequest(false)
      })
    } else if (request) {
      setLoadingRequest(false)
    }
  }, [requestId, request, loadSingleRequest, loadingRequest])

  useEffect(() => {
    if (requestId && request) {
      loadOffersForRequest(requestId)
    }
  }, [requestId, request, loadOffersForRequest])

  const handleRejectOffer = async (offerId: string) => {
    try {
      await rejectOffer(offerId)
      await loadOffersForRequest(requestId)
      showSuccess('Propuesta rechazada')
    } catch (err: any) {
      showError(err?.message || 'No se pudo rechazar la propuesta')
    }
  }

  const handleAcceptOffer = async (offerId: string) => {
    AppAlert.confirm({
      title: 'Confirmar aceptación',
      message: '¿Aceptas esta oferta?',
      confirmText: 'Aceptar',
      onConfirm: async () => {
        try {
          const offer = offers.find((o) => o.id === offerId)
          await acceptPassengerOffer(offerId, requestId)
          showSuccess('¡Viaje confirmado!')
          // Directo al mapa en vivo, no de vuelta a "Mis solicitudes" -- ahí
          // este viaje ya ni aparece (cambió de estado), obligando a buscarlo
          // a mano en "Aceptadas". Mismo criterio del lado del conductor en
          // AvailableOffersTab.handleAccept.
          navigation.replace('AirportTripStatus', {
            requestId,
            otherUserName: offer?.driver_name,
            otherUserAvatar: offer?.driver_avatar_url,
            otherUserId: offer?.driver_id,
          })
        } catch (err: any) {
          showError(err.message)
        }
      },
    })
  }

  const handleCancel = () => {
    AppAlert.confirm({
      title: 'Cancelar solicitud',
      message: '¿Estás seguro que quieres cancelar? Todos los conductores dejarán de verla.',
      confirmText: 'Sí, cancelar',
      cancelText: 'No',
      destructive: true,
      onConfirm: async () => {
        try {
          await cancelRequest(requestId, request?.passenger_id!)
          showSuccess('Solicitud cancelada')
          navigation.goBack()
        } catch (err: any) {
          showError(err.message)
        }
      },
    })
  }

  if (loadingRequest) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      </SafeAreaView>
    )
  }

  // Una notificación de "Ver solicitud" puede apuntar a un requestId que ya no
  // existe (nunca se borra de verdad, pero esto cubre cualquier caso raro: id
  // inválido, error de red persistente, etc.) -- antes, si loadSingleRequest
  // terminaba sin encontrarla, esta pantalla se quedaba con el spinner girando
  // para siempre (loadingRequest ya en false, pero request seguía undefined).
  if (!request) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn} activeOpacity={0.7}>
            <Icon name="ChevronLeft" size={24} color={COLORS.textPrimary} />
          </TouchableOpacity>
        </View>
        <View style={styles.center}>
          <Illustration name="theSearch" width={130} />
          <Text style={styles.emptyTitle}>Esta solicitud ya no está disponible</Text>
        </View>
      </SafeAreaView>
    )
  }

  const pendingOffers = offers
    .filter(o => o.status === 'pending')
    .sort((a, b) => (a.proposed_price || request.offered_price) - (b.proposed_price || request.offered_price))
  const acceptedOffer = offers.find(o => o.status === 'accepted')
  // Una notificación vieja ("Ver solicitud") puede seguir apuntando aquí
  // después de cancelarla -- sin esto, la pantalla mostraba los botones de
  // gestión (subir oferta, aceptar, cancelar) como si siguiera activa.
  const isCancelled = request.status === 'cancelled'

  const renderAvatar = (name?: string | null, url?: string | null) =>
    url ? (
      <Image source={{ uri: url }} style={styles.avatar} />
    ) : (
      <View style={[styles.avatar, styles.avatarFallback]}>
        <Text style={styles.avatarInitial}>{name?.charAt(0).toUpperCase() || 'C'}</Text>
      </View>
    )

  const renderRating = (rating?: number | null) => (
    <View style={styles.ratingRow}>
      <Icon name="Star" size={13} color={COLORS.warning} />
      <Text style={styles.ratingText}>{rating ? rating.toFixed(1) : 'Nuevo'}</Text>
    </View>
  )

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn} activeOpacity={0.7}>
          <Icon name="ChevronLeft" size={24} color={COLORS.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerHero}>
          <Text style={styles.headerTitle}>Detalle de la solicitud</Text>
          <Text style={styles.headerSub}>Revisa las ofertas de los conductores</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false} bounces={false}>
        {!isCancelled && !acceptedOffer && (
          <View style={styles.activityRow}>
            <Animated.View style={[styles.activityDot, { opacity: pulseAnim }]} />
            <Text style={styles.activityText}>
              <Text style={styles.activityTextBold}>{timeAgoLabel(request.created_at, now)}</Text>
              {' '}· buscando conductores en tu zona
            </Text>
          </View>
        )}

        <View style={[styles.flatCard, styles.section, styles.cardContent]}>
          <View style={styles.routeRows}>
            <View style={styles.routeRow}>
              <View style={styles.routeIconChip}>
                <Icon name="CircleDot" size={14} color={COLORS.primary} />
              </View>
              <View style={styles.routeTexts}>
                <Text style={styles.routeLabel}>ORIGEN</Text>
                <Text style={styles.routeValue}>{request.origin}</Text>
              </View>
            </View>
            <View style={styles.routeRow}>
              <View style={[styles.routeIconChip, styles.routeIconChipDark]}>
                <Icon name="MapPin" size={14} color={COLORS.white} />
              </View>
              <View style={styles.routeTexts}>
                <Text style={styles.routeLabel}>DESTINO</Text>
                <Text style={styles.routeValue}>{request.destination}</Text>
              </View>
            </View>
          </View>

          <View style={styles.divider} />

          <View style={styles.metaRow}>
            <View style={styles.metaCell}>
              <Text style={styles.routeLabel}>PASAJEROS</Text>
              <Text style={styles.metaValue}>
                {request.passengers === 1 ? 'Solo 1 (exclusivo)' : `Grupo de ${request.passengers}`}
              </Text>
            </View>
            <View style={styles.metaCell}>
              <Text style={styles.routeLabel}>VEHÍCULO</Text>
              <Text style={styles.metaValue}>{vehicleName(request.vehicle_type)}</Text>
            </View>
            <View style={styles.metaCell}>
              <Text style={styles.routeLabel}>SALIDA</Text>
              <Text style={styles.metaValue}>{new Date(request.departure_time).toLocaleString('es-CO')}</Text>
            </View>
          </View>
        </View>

        {isCancelled && (
          <View style={styles.cancelledBanner}>
            <Icon name="CircleX" size={18} color={COLORS.error} />
            <Text style={styles.cancelledBannerText}>Esta solicitud fue cancelada.</Text>
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Precio ofrecido</Text>
          <View style={[styles.flatCard, styles.cardContent]}>
            <View style={styles.priceContent}>
              <View style={styles.priceInfo}>
                <Text style={styles.priceLabel}>Precio actual</Text>
                <Text style={styles.priceValue}>${request.offered_price.toLocaleString('es-CO')}</Text>
                <Text style={styles.priceHint}>Publicado: ${request.initial_price.toLocaleString('es-CO')}</Text>
              </View>
              {!acceptedOffer && !isCancelled && (
                <TouchableOpacity
                  style={styles.priceEditBtn}
                  onPress={() => navigation.navigate('SetTripPrice', {
                    requestId,
                    mode: 'update',
                    currentPrice: request.offered_price,
                  })}
                  activeOpacity={0.7}
                >
                  <Icon name="SquarePen" size={16} color={COLORS.primary} />
                  <Text style={styles.priceEditBtnText}>Subir oferta</Text>
                </TouchableOpacity>
              )}
            </View>
            {!acceptedOffer && !isCancelled && (
              <>
                <View style={styles.divider} />
                <View style={styles.priceHintRow}>
                  <Icon name="CircleHelp" size={14} color={COLORS.textTertiary} />
                  <Text style={styles.priceHintText}>Una oferta más alta suele conseguir conductor más rápido.</Text>
                </View>
              </>
            )}
          </View>
        </View>

        <View style={styles.middleArea}>
          {isCancelled ? null : acceptedOffer ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Viaje confirmado</Text>
              <View style={[styles.flatCard, styles.cardContent, { borderColor: COLORS.primary }]}>
                <View style={styles.driverRow}>
                  {renderAvatar(acceptedOffer.driver_name, acceptedOffer.driver_avatar_url)}
                  <View style={styles.driverInfo}>
                    <Text style={styles.driverName} numberOfLines={1}>{acceptedOffer.driver_name}</Text>
                    {renderRating(acceptedOffer.driver_rating)}
                  </View>
                </View>
                <View style={styles.divider} />
                <View style={styles.acceptedPrice}>
                  <Text style={styles.priceLabel}>Precio acordado</Text>
                  <Text style={[styles.priceValue, styles.successText]}>
                    ${(acceptedOffer.proposed_price || request.offered_price).toLocaleString('es-CO')}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.mapLiveBtn}
                  onPress={() => navigation.navigate('AirportTripStatus', {
                    requestId: request.id,
                    otherUserName: acceptedOffer.driver_name,
                    otherUserAvatar: acceptedOffer.driver_avatar_url,
                    otherUserId: acceptedOffer.driver_id,
                  })}
                  activeOpacity={0.85}
                >
                  <Icon name="MapPin" size={16} color={COLORS.white} />
                  <Text style={styles.mapLiveBtnText}>Ver mapa en vivo</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : pendingOffers.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Propuestas de conductores ({pendingOffers.length})</Text>
              {pendingOffers.map((offer, index) => (
                <View key={offer.id} style={[styles.flatCard, styles.cardContent, styles.offerWrap]}>
                  <View style={styles.offerTop}>
                    <View style={styles.driverRow}>
                      {renderAvatar(offer.driver_name, offer.driver_avatar_url)}
                      <View style={styles.driverInfo}>
                        <Text style={styles.driverName} numberOfLines={1}>{offer.driver_name}</Text>
                        {renderRating(offer.driver_rating)}
                        {pastDriverIds.has(offer.driver_id) && (
                          <View style={styles.pastDriverTag}>
                            <Icon name="Repeat" size={11} color={COLORS.primary} />
                            <Text style={styles.pastDriverTagText}>Ya viajaste con él</Text>
                          </View>
                        )}
                      </View>
                    </View>
                    <View style={styles.offerPrice}>
                      <Text style={styles.offerPriceLabel}>{offer.proposed_price ? 'Propone' : 'Acepta precio'}</Text>
                      <Text style={styles.offerPriceValue}>
                        ${(offer.proposed_price || request.offered_price).toLocaleString('es-CO')}
                      </Text>
                      {index === 0 && pendingOffers.length > 1 && (
                        <View style={styles.cheapestTag}>
                          <Text style={styles.cheapestTagText}>Más barata</Text>
                        </View>
                      )}
                    </View>
                  </View>

                  <TouchableOpacity style={styles.acceptBtn} onPress={() => handleAcceptOffer(offer.id)} activeOpacity={0.85}>
                    <Icon name="CircleCheck" size={18} color={COLORS.white} />
                    <Text style={styles.acceptBtnText}>Aceptar esta oferta</Text>
                  </TouchableOpacity>

                  {/* Sin botón de chat aquí a propósito: el chat solo se abre al
                      aceptar esta oferta (antifraude, ver useNegotiationChat.ts) --
                      mostrarlo antes solo llevaba a una pantalla bloqueada. */}
                  <View style={styles.offerActions}>
                    <TouchableOpacity style={styles.rejectBtn} onPress={() => handleRejectOffer(offer.id)} activeOpacity={0.75}>
                      <Text style={styles.rejectBtnText}>Rechazar</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <View style={styles.emptyState}>
              <View style={styles.emptyIconWrap}>
                <Icon name="Search" size={24} color={COLORS.primary} />
              </View>
              <Text style={styles.emptyTitle}>Sin propuestas aún</Text>
              <Text style={styles.emptyText}>Te avisamos apenas un conductor haga una oferta</Text>
            </View>
          )}
        </View>

        {!acceptedOffer && !isCancelled && (
          <TouchableOpacity style={styles.cancelBtn} onPress={handleCancel} activeOpacity={0.7}>
            <Icon name="CircleX" size={18} color={COLORS.error} />
            <Text style={styles.cancelBtnText}>Cancelar solicitud</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  backBtn: { width: 40, height: 40, justifyContent: 'center' },
  headerHero: { flex: 1, gap: 2 },
  headerTitle: {
    ...TYPOGRAPHY.h4,
    color: COLORS.textPrimary,
    fontWeight: TYPOGRAPHY.weight.extrabold,
    textShadowColor: COLORS.shadowBlue,
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 5,
  },
  headerSub: { ...TYPOGRAPHY.caption, color: COLORS.textSecondary },

  // flexGrow (no flex) en el contentContainer: si el contenido cabe en la
  // pantalla, se comporta como una vista fija (nada que arrastrar, el estado
  // vacío se centra en el espacio sobrante) -- pero si no cabe (texto largo,
  // varias propuestas, una pantalla chica), sí deja hacer scroll en vez de
  // montar el contenido encima del botón de cancelar.
  body: { flexGrow: 1, padding: SPACING.lg, paddingBottom: SPACING.lg },
  middleArea: { flex: 1, minHeight: 80 },
  section: { marginBottom: SPACING.md },

  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    marginBottom: SPACING.md,
  },
  activityDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: COLORS.primary },
  activityText: { ...TYPOGRAPHY.bodySmall, color: COLORS.textPrimary, flex: 1 },
  activityTextBold: { fontWeight: TYPOGRAPHY.weight.bold },

  routeIconChip: {
    width: 30, height: 30, borderRadius: 10,
    backgroundColor: COLORS.primaryTint,
    alignItems: 'center', justifyContent: 'center',
  },
  routeIconChipDark: { backgroundColor: COLORS.textPrimary },

  priceHintRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  priceHintText: { ...TYPOGRAPHY.caption, color: COLORS.textTertiary, flex: 1, lineHeight: 17 },

  emptyIconWrap: {
    width: 52, height: 52, borderRadius: 26,
    backgroundColor: COLORS.primaryTint,
    alignItems: 'center', justifyContent: 'center',
    marginBottom: SPACING.xs,
  },
  sectionTitle: { ...TYPOGRAPHY.h4, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.textPrimary, marginBottom: SPACING.sm },
  flatCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
  },
  cardContent: { padding: SPACING.md },
  divider: { height: 1, backgroundColor: COLORS.border, marginVertical: SPACING.sm },

  routeRows: { gap: SPACING.md },
  routeRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  routeTexts: { flex: 1 },
  routeLabel: { ...TYPOGRAPHY.labelSmall, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.textTertiary, letterSpacing: 1 },
  routeValue: { ...TYPOGRAPHY.body, fontWeight: TYPOGRAPHY.weight.semibold, color: COLORS.textPrimary, marginTop: 2 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', rowGap: SPACING.md },
  metaCell: { gap: 4 },
  metaValue: { ...TYPOGRAPHY.bodySmall, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.textPrimary },

  priceContent: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: SPACING.md },
  priceInfo: { flex: 1, gap: 2 },
  priceLabel: { ...TYPOGRAPHY.caption, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.textSecondary },
  priceValue: {
    ...TYPOGRAPHY.h1,
    fontWeight: TYPOGRAPHY.weight.extrabold,
    color: COLORS.primary,
    textShadowColor: COLORS.shadowBlue,
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 6,
  },
  priceHint: { ...TYPOGRAPHY.caption, color: COLORS.textTertiary },
  priceEditBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  priceEditBtnText: { ...TYPOGRAPHY.caption, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.primary },

  driverRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, flex: 1, minWidth: 0 },
  driverInfo: { flex: 1, gap: 2, minWidth: 0 },
  avatar: { width: 44, height: 44, borderRadius: 22 },
  avatarFallback: { backgroundColor: COLORS.primary, justifyContent: 'center', alignItems: 'center' },
  avatarInitial: { ...TYPOGRAPHY.body, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.white },
  driverName: { ...TYPOGRAPHY.bodyMedium, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.textPrimary },
  ratingRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  ratingText: { ...TYPOGRAPHY.caption, fontWeight: TYPOGRAPHY.weight.semibold, color: COLORS.textSecondary },

  acceptedPrice: { alignItems: 'center', gap: 2 },
  successText: { color: COLORS.primary },
  mapLiveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    height: 48,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.primary,
    marginTop: SPACING.sm,
  },
  mapLiveBtnText: { ...TYPOGRAPHY.bodySmall, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.white },

  offerWrap: { marginBottom: SPACING.md },
  offerTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: SPACING.md, marginBottom: SPACING.md },
  offerPrice: { alignItems: 'flex-end', flexShrink: 0 },
  offerPriceLabel: { ...TYPOGRAPHY.caption, color: COLORS.textTertiary },
  offerPriceValue: { ...TYPOGRAPHY.h4, fontWeight: TYPOGRAPHY.weight.extrabold, color: COLORS.primary },
  pastDriverTag: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  pastDriverTagText: { fontSize: 11, fontWeight: '700', color: COLORS.primary },
  cheapestTag: {
    marginTop: 2, paddingHorizontal: SPACING.sm, paddingVertical: 2,
    borderRadius: RADIUS.full, backgroundColor: COLORS.successLight,
  },
  cheapestTagText: { fontSize: 11, fontWeight: '700', color: COLORS.success },
  acceptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    height: 48,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.primary,
  },
  acceptBtnText: { ...TYPOGRAPHY.bodySmall, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.white },
  offerActions: { flexDirection: 'row', gap: SPACING.sm, marginTop: SPACING.sm },
  rejectBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: 44,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  rejectBtnText: { ...TYPOGRAPHY.caption, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.textSecondary },

  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: SPACING.sm, gap: SPACING.xs, marginBottom: SPACING.md },
  emptyTitle: { ...TYPOGRAPHY.h4, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.textPrimary, marginTop: SPACING.sm },
  emptyText: { ...TYPOGRAPHY.bodySmall, color: COLORS.textTertiary, textAlign: 'center', maxWidth: 260 },

  cancelBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    height: 52,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.danger,
  },
  cancelBtnText: { ...TYPOGRAPHY.bodySmall, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.danger },

  cancelledBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.errorLight,
  },
  cancelledBannerText: { ...TYPOGRAPHY.bodySmall, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.error },
})
