import { useState, useCallback, useEffect } from 'react'
import { View, TouchableOpacity, StyleSheet, ScrollView, TextInput, ActivityIndicator, Modal } from 'react-native'
import { Text } from '../components/AppText'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useNavigation, useRoute, useFocusEffect } from '@react-navigation/native'
import Icon from '../components/Icon'
import { COLORS, SPACING, RADIUS, TYPOGRAPHY, SHADOWS } from '../theme/theme'
import Illustration from '../components/illustrations/Illustration'
import DepthCard from '../components/DepthCard'
import { useRoutes } from '../hooks/useRoutes'
import { useAppStore } from '../store/useAppStore'
import { supabase } from '../services/supabase'
import KeyboardAvoidingScreen from '../components/KeyboardAvoidingScreen'
import TimeInput12h from '../components/TimeInput12h'
import DurationInput from '../components/DurationInput'
import { insertNotificationForUser } from '../services/notificationInsert'
import { showSuccess, showError } from '../utils/showError'
import { AppAlert } from '../components/AppAlert'
import { useNetworkStatus } from '../hooks/useNetworkStatus'
import {
  VEHICLE_TYPES,
  VehicleTypeId,
  fmtMoney,
  toLocalISO,
} from './driver/PublishRouteFlow'
import { calculateRouteFee, ROUTE_FEE_MIN } from '../utils/platformFees'
import { computeRouteGeometryForMunicipalities } from '../services/geocoding'
import { withTimeout } from '../utils/withTimeout'

const TYPE_ICON: Record<VehicleTypeId, 'Car' | 'Bus'> = {
  auto: 'Car',
  busetica: 'Bus',
  buseta: 'Bus',
}

const parseHHMM = (texto: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(texto.trim())
  if (!m) return null
  const horas = Number(m[1]), minutos = Number(m[2])
  if (horas > 23 || minutos > 59) return null
  return horas * 60 + minutos
}

interface RouteTemplate {
  id: string
  name: string
  origin: string
  destination: string
  price_per_seat: number
  total_seats: number
  vehicle_type: string
  description: string | null
  pickup_point: string | null
  route_via: string | null
  dropoff_point: string | null
  pickup_lat: number | null
  pickup_lng: number | null
  dropoff_lat: number | null
  dropoff_lng: number | null
  last_duration_minutes: number | null
  created_at: string
}

export default function RecurringRoutesScreen() {
  const insets = useSafeAreaInsets()
  const navigation = useNavigation<any>()
  const route = useRoute<any>()
  const user = useAppStore((s) => s.user)
  const setBalance = useAppStore((s) => s.setBalance)
  const { createRoute } = useRoutes()
  const { isOnline } = useNetworkStatus()

  // ── Plantillas ─────────────────────────────────────────────────────────────
  const [templates, setTemplates] = useState<RouteTemplate[]>([])
  const [tmplLoading, setTmplLoading] = useState(true)

  // ── Modal crear/editar plantilla ───────────────────────────────────────────
  const [showCreate, setShowCreate] = useState(false)
  const [editTarget, setEditTarget] = useState<RouteTemplate | null>(null)
  const [fName, setFName] = useState('')
  const [fOrigin, setFOrigin] = useState('')
  const [fDest, setFDest] = useState('')
  const [fPrice, setFPrice] = useState('')
  const [fSeats, setFSeats] = useState('')
  const [fVehicle, setFVehicle] = useState<VehicleTypeId>('auto')
  const [fVia, setFVia] = useState('')
  const [fPickup, setFPickup] = useState('')
  const [fPickupLat, setFPickupLat] = useState<number | null>(null)
  const [fPickupLng, setFPickupLng] = useState<number | null>(null)
  const [fDropoff, setFDropoff] = useState('')
  const [fDropoffLat, setFDropoffLat] = useState<number | null>(null)
  const [fDropoffLng, setFDropoffLng] = useState<number | null>(null)

  // ── Modal publicar desde plantilla ─────────────────────────────────────────
  const [publishTarget, setPublishTarget] = useState<RouteTemplate | null>(null)
  const [departureTime, setDepartureTime] = useState('')
  const [quickPick, setQuickPick] = useState<number | null>(0) // minutos desde ahora; null = hora escrita a mano
  const [durationMinutes, setDurationMinutes] = useState(180) // 3 horas por defecto
  const [pubVia, setPubVia] = useState('')
  const [publishing, setPublishing] = useState(false)

  const QUICK_DEPARTURES = [
    { label: 'Ahora', minutes: 0 },
    { label: 'En 15 min', minutes: 15 },
    { label: 'En 30 min', minutes: 30 },
    { label: 'En 1 h', minutes: 60 },
  ]
  const quickDepartureClock = (minutes: number) => {
    const d = new Date(Date.now() + minutes * 60000)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  const pickQuickDeparture = (minutes: number) => {
    setQuickPick(minutes)
    setDepartureTime(minutes === 0 ? '' : quickDepartureClock(minutes))
  }
  const closePublishModal = () => {
    setPublishTarget(null)
    setDepartureTime('')
    setQuickPick(0)
    setDurationMinutes(180)
    setPubVia('')
  }

  const loadTemplates = useCallback(async () => {
    if (!user?.id) return
    try {
      const { data, error } = await supabase
        .from('route_templates')
        .select('*')
        .eq('driver_id', user.id)
        .order('created_at', { ascending: false })
      // `as unknown as` -- los tipos generados de Supabase aún no conocen las
      // columnas pickup_lat/pickup_lng/dropoff_lat/dropoff_lng (migración
      // 20261202120000, pendiente de aplicar/regenerar tipos); en tiempo de
      // ejecución la fila real sí las trae.
      if (!error && data) setTemplates(data as unknown as RouteTemplate[])
    } catch {}
    setTmplLoading(false)
  }, [user?.id])

  useFocusEffect(useCallback(() => { loadTemplates() }, [loadTemplates]))

  const resetForm = () => {
    setFName(''); setFOrigin(''); setFDest(''); setFPrice('')
    setFSeats(''); setFVehicle('auto'); setFVia('')
    setFPickup(''); setFPickupLat(null); setFPickupLng(null)
    setFDropoff(''); setFDropoffLat(null); setFDropoffLng(null)
    setEditTarget(null)
  }

  const openEdit = (tpl: RouteTemplate) => {
    setFName(tpl.name)
    setFOrigin(tpl.origin)
    setFDest(tpl.destination)
    setFPrice(String(tpl.price_per_seat))
    setFSeats(String(tpl.total_seats))
    setFVehicle(tpl.vehicle_type as VehicleTypeId)
    setFVia(tpl.route_via ?? '')
    setFPickup(tpl.pickup_point ?? '')
    setFPickupLat(tpl.pickup_lat ?? null)
    setFPickupLng(tpl.pickup_lng ?? null)
    setFDropoff(tpl.dropoff_point ?? '')
    setFDropoffLat(tpl.dropoff_lat ?? null)
    setFDropoffLng(tpl.dropoff_lng ?? null)
    setEditTarget(tpl)
    setShowCreate(true)
  }

  // Resultado del selector de mapa (LocationPickerScreen) -- mismo patrón que
  // PublishRouteFlow.tsx: solo agrega las coordenadas, respeta el texto si ya
  // existía (el conductor reconoce su propio nombre, no una dirección formal).
  useEffect(() => {
    const picked = route.params?.pickedPickupPoint
    if (!picked) return
    const lat = route.params?.pickedPickupLat
    const lng = route.params?.pickedPickupLng
    if (route.params?.returnField === 'dropoff') {
      setFDropoff((prev) => (prev.trim() ? prev : picked))
      setFDropoffLat(lat ?? null)
      setFDropoffLng(lng ?? null)
    } else {
      setFPickup((prev) => (prev.trim() ? prev : picked))
      setFPickupLat(lat ?? null)
      setFPickupLng(lng ?? null)
    }
    navigation.setParams({ pickedPickupPoint: undefined, pickedPickupLat: undefined, pickedPickupLng: undefined, returnField: undefined })
  }, [route.params?.pickedPickupPoint])

  const openLocationPicker = (field: 'pickup' | 'dropoff') => {
    const initialCenter: [number, number] | undefined =
      field === 'pickup' && fPickupLat != null && fPickupLng != null
        ? [fPickupLng, fPickupLat]
        : field === 'dropoff' && fDropoffLat != null && fDropoffLng != null
          ? [fDropoffLng, fDropoffLat]
          : undefined
    navigation.navigate('LocationPicker', { returnTo: 'RecurringRoutes', returnField: field, initialCenter })
  }

  const handleSaveTemplate = async () => {
    if (!fOrigin.trim() || !fDest.trim() || !fPickup.trim() || !fDropoff.trim()) {
      showError('Completa origen, destino, punto de salida y punto de llegada.')
      return
    }
    const price = parseFloat(fPrice)
    const seats = parseInt(fSeats, 10)
    if (!price || price < 1000) {
      showError('El precio mínimo es $1.000.')
      return
    }
    const vt = VEHICLE_TYPES.find((v) => v.id === fVehicle)
    if (!seats || seats < 1 || seats > (vt?.maxSeats ?? 70)) {
      showError(`Asientos inválidos: ingresa entre 1 y ${vt?.maxSeats} asientos para ${vt?.name}.`)
      return
    }
    if (!user?.id) return
    const autoName = `${fOrigin.trim().split(' - ')[0]} → ${fDest.trim().split(' - ')[0]}`
    const payload = {
      name: fName.trim() || autoName,
      origin: fOrigin.trim(),
      destination: fDest.trim(),
      price_per_seat: price,
      total_seats: seats,
      vehicle_type: fVehicle,
      pickup_point: fPickup.trim(),
      pickup_lat: fPickupLat,
      pickup_lng: fPickupLng,
      dropoff_point: fDropoff.trim(),
      dropoff_lat: fDropoffLat,
      dropoff_lng: fDropoffLng,
      route_via: fVia.trim() || null,
    }

    // `as any` -- mismo motivo que en loadTemplates: tipos generados aún no
    // conocen las columnas de coordenadas nuevas (migración 20261202120000).
    try {
      if (editTarget) {
        const { error } = await supabase
          .from('route_templates')
          .update(payload as any)
          .eq('id', editTarget.id)
          .eq('driver_id', user.id)
        if (error) throw error
      } else {
        const { error } = await supabase
          .from('route_templates')
          .insert({ ...payload, driver_id: user.id } as any)
        if (error) throw error
      }
      await loadTemplates()
      setShowCreate(false)
      resetForm()
    } catch (err: any) {
      showError(err.message || 'No se pudo guardar la plantilla.')
    }
  }

  const handleDelete = (id: string) => {
    AppAlert.confirm({
      title: 'Eliminar plantilla',
      message: '¿Eliminar esta ruta frecuente?',
      confirmText: 'Eliminar',
      destructive: true,
      onConfirm: async () => {
        await supabase.from('route_templates').delete().eq('id', id)
        setTemplates((prev) => prev.filter((t) => t.id !== id))
      },
    })
  }

  // Publicar desde plantilla: el servidor valida requisitos y cobra; su mensaje llega tal cual.
  const handlePublish = async () => {
    if (!publishTarget || !user?.id) return
    if (!isOnline) { showError('Sin conexión a internet. Verifica tu red antes de publicar.'); return }
    let delay = 0
    if (departureTime.trim()) {
      const salida = parseHHMM(departureTime)
      if (salida === null) { showError('Escribe la hora de salida en formato HH:MM.'); return }
      const ahora = new Date()
      const dep = new Date(ahora)
      dep.setHours(Math.floor(salida / 60), salida % 60, 0, 0)
      delay = Math.round((dep.getTime() - ahora.getTime()) / 60000)
      if (delay < 0) { showError('La hora de salida ya pasó.'); return }
    }
    const duration = durationMinutes
    if (!duration) { showError('Elige la duración del viaje.'); return }

    setPublishing(true)
    try {
      const depDt = new Date(Date.now() + delay * 60000)
      const arrDt = new Date(depDt.getTime() + duration * 60000)

      // Línea de ruta: igual que en PublishRouteFlow.tsx, nunca debe bloquear
      // ni retrasar mucho la publicación. Si la plantilla ya tiene
      // coordenadas exactas (se eligieron en el mapa al crearla), se
      // reutilizan directamente -- cero geocodificación de texto, cero
      // espera, publicar desde una ruta frecuente queda igual de preciso
      // que la primera vez, sin tener que volver a buscar nada en el mapa.
      const exactPickup: [number, number] | null =
        publishTarget.pickup_lat != null && publishTarget.pickup_lng != null
          ? [publishTarget.pickup_lng, publishTarget.pickup_lat]
          : null
      const exactDropoff: [number, number] | null =
        publishTarget.dropoff_lat != null && publishTarget.dropoff_lng != null
          ? [publishTarget.dropoff_lng, publishTarget.dropoff_lat]
          : null

      let routeGeometry: any = null
      try {
        routeGeometry = await withTimeout(
          computeRouteGeometryForMunicipalities(
            publishTarget.pickup_point ?? '',
            publishTarget.origin,
            publishTarget.dropoff_point ?? '',
            publishTarget.destination,
            pubVia.trim() || undefined,
            exactPickup,
            exactDropoff
          ),
          15000
        )
      } catch {
        routeGeometry = null
      }

      const newRoute = await createRoute({
        origin: publishTarget.origin,
        destination: publishTarget.destination,
        departure_time: toLocalISO(depDt),
        arrival_time: toLocalISO(arrDt),
        price_per_seat: publishTarget.price_per_seat,
        total_seats: publishTarget.total_seats,
        vehicle_type: publishTarget.vehicle_type as VehicleTypeId,
        description: publishTarget.description ?? undefined,
        route_via: pubVia.trim() || undefined,
        pickup_point: publishTarget.pickup_point ?? undefined,
        pickup_point_custom: !!publishTarget.pickup_point,
        dropoff_point: publishTarget.dropoff_point ?? undefined,
        route_geometry: routeGeometry,
        pickup_lat: publishTarget.pickup_lat ?? undefined,
        pickup_lng: publishTarget.pickup_lng ?? undefined,
        dropoff_lat: publishTarget.dropoff_lat ?? undefined,
        dropoff_lng: publishTarget.dropoff_lng ?? undefined,
      })

      const { data: prof } = await supabase
        .from('profiles').select('balance').eq('id', user.id).single()
      if (prof?.balance !== undefined) setBalance(prof.balance ?? 0)

      // Guarda la duración real usada para que la próxima vez el estimado por
      // defecto nazca de la experiencia del conductor en esta ruta, no de un
      // número genérico igual para rutas cortas y largas.
      if (duration !== publishTarget.last_duration_minutes) {
        supabase.from('route_templates').update({ last_duration_minutes: duration }).eq('id', publishTarget.id)
          .then(({ error }) => {
            if (!error) setTemplates((prev) => prev.map((t) => t.id === publishTarget.id ? { ...t, last_duration_minutes: duration } : t))
          })
      }

      // Autoconfirmación: el conductor ya ve "¡Viaje publicado!" en pantalla,
      // así que queda en su centro de notificaciones sin disparar push.
      insertNotificationForUser(user.id, {
        user_id: user.id,
        type: 'trip_update',
        title: 'Ruta publicada',
        message: `Tu ruta ${publishTarget.origin} → ${publishTarget.destination} está activa.`,
        data: { route_id: newRoute?.id },
        is_read: false,
        send_push: false,
      }).catch(() => {})

      closePublishModal()
      showSuccess('¡Viaje publicado! Los pasajeros ya pueden reservar.')
    } catch (err: any) {
      showError(
        err?.code === 'TIMEOUT'
          ? 'No pudimos confirmar si tu viaje se publicó por una señal inestable. Revisa en "Viajes" antes de intentar de nuevo.'
          : err.message || 'No se pudo publicar la ruta.'
      )
    } finally {
      setPublishing(false)
    }
  }

  if (tmplLoading) {
    return (
      <View style={[styles.safe, styles.center, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    )
  }

  return (
    <View style={[styles.safe, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()} activeOpacity={0.7}>
          <Icon name="ChevronLeft" size={24} color={COLORS.textPrimary} />
        </TouchableOpacity>
        <View style={styles.flex}>
          <Text style={styles.headerTitle}>Rutas frecuentes</Text>
          <Text style={styles.headerSub}>Publica tus rutas habituales en segundos</Text>
        </View>
        <TouchableOpacity
          style={styles.addBtn}
          onPress={() => { resetForm(); setShowCreate(true) }}
          activeOpacity={0.85}
        >
          <Icon name="Plus" size={22} color={COLORS.white} />
        </TouchableOpacity>
      </View>

      <View style={styles.balanceStrip}>
        <Icon name="Wallet" size={16} color={COLORS.primary} />
        <Text style={styles.balanceText}>
          Saldo: <Text style={styles.balanceStrong}>{fmtMoney(user?.balance ?? 0)}</Text>
        </Text>
        <View style={styles.costPill}>
          <Text style={styles.costPillText}>Publicar desde {fmtMoney(ROUTE_FEE_MIN)}</Text>
        </View>
      </View>

      <ScrollView style={styles.flex} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {templates.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Illustration name="schedule" width={170} />
            <Text style={styles.emptyTitle}>Sin rutas frecuentes</Text>
            <Text style={styles.emptySub}>Guarda tus rutas habituales y publícalas en un toque.</Text>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => { resetForm(); setShowCreate(true) }}
              activeOpacity={0.85}
            >
              <Text style={styles.primaryBtnText}>Crear mi primera plantilla</Text>
            </TouchableOpacity>
          </View>
        ) : (
          templates.map((tpl) => (
            <DepthCard key={tpl.id} style={styles.cardWrap} contentStyle={styles.card}>
              <View style={styles.cardHeader}>
                <View style={styles.cardIcon}>
                  <Icon
                    name={TYPE_ICON[tpl.vehicle_type as VehicleTypeId] ?? 'Car'}
                    size={20}
                    color={COLORS.primary}
                  />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.cardName} numberOfLines={1}>{tpl.name}</Text>
                  <Text style={styles.cardRoute} numberOfLines={1}>{tpl.origin} → {tpl.destination}</Text>
                </View>
                <TouchableOpacity style={styles.iconBtn} onPress={() => openEdit(tpl)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Icon name="Pencil" size={16} color={COLORS.primary} />
                </TouchableOpacity>
                <TouchableOpacity style={styles.iconBtn} onPress={() => handleDelete(tpl.id)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Icon name="Trash2" size={16} color={COLORS.danger} />
                </TouchableOpacity>
              </View>

              <View style={styles.cardMeta}>
                <View style={styles.metaChip}>
                  <Icon name="Banknote" size={13} color={COLORS.primary} />
                  <Text style={styles.metaText}>{fmtMoney(tpl.price_per_seat)} / asiento</Text>
                </View>
                <View style={styles.metaChip}>
                  <Icon name="Users" size={13} color={COLORS.primary} />
                  <Text style={styles.metaText}>{tpl.total_seats} cupos</Text>
                </View>
                {!!tpl.route_via && (
                  <View style={styles.metaChip}>
                    <Icon name="Route" size={13} color={COLORS.primary} />
                    <Text style={styles.metaText} numberOfLines={1}>{tpl.route_via}</Text>
                  </View>
                )}
              </View>

              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => { setPublishTarget(tpl); setPubVia(tpl.route_via ?? ''); setDepartureTime(''); setQuickPick(0); setDurationMinutes(tpl.last_duration_minutes ?? 180) }}
                activeOpacity={0.85}
              >
                <Text style={styles.primaryBtnText}>Publicar ahora</Text>
              </TouchableOpacity>
            </DepthCard>
          ))
        )}
      </ScrollView>

      {/* ── Modal crear/editar plantilla ── */}
      <Modal visible={showCreate} animationType="slide" transparent onRequestClose={() => setShowCreate(false)}>
        <KeyboardAvoidingScreen style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.handle} />
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{editTarget ? 'Editar plantilla' : 'Nueva plantilla'}</Text>
              <TouchableOpacity onPress={() => { setShowCreate(false); resetForm() }} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Icon name="X" size={22} color={COLORS.textPrimary} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <FormField label="Nombre (opcional)" placeholder='Ej: "Armenia → Cali mañana"' value={fName} onChangeText={setFName} />
              <FormField label="Origen *" placeholder="Ej: Armenia" value={fOrigin} onChangeText={setFOrigin} />
              <FormField label="Destino *" placeholder="Ej: Cali" value={fDest} onChangeText={setFDest} />
              <FormField
                label="Punto de salida *"
                placeholder="Ej: Parque principal de Armenia"
                value={fPickup}
                onChangeText={(t) => { setFPickup(t); setFPickupLat(null); setFPickupLng(null) }}
              />
              <TouchableOpacity style={styles.mapPickerLink} onPress={() => openLocationPicker('pickup')} activeOpacity={0.7}>
                <Icon name="MapPin" size={13} color={COLORS.primary} />
                <Text style={styles.mapPickerLinkText}>Elegir en el mapa</Text>
              </TouchableOpacity>
              <FormField
                label="Punto de llegada *"
                placeholder="Ej: Terminal de Cali"
                value={fDropoff}
                onChangeText={(t) => { setFDropoff(t); setFDropoffLat(null); setFDropoffLng(null) }}
              />
              <TouchableOpacity style={styles.mapPickerLink} onPress={() => openLocationPicker('dropoff')} activeOpacity={0.7}>
                <Icon name="MapPin" size={13} color={COLORS.primary} />
                <Text style={styles.mapPickerLinkText}>Elegir en el mapa</Text>
              </TouchableOpacity>
              <FormField label="Vía / parada (opcional)" placeholder="Ej: La Paila" value={fVia} onChangeText={setFVia} />
              <FormField label="Precio por cupo *" placeholder="Ej: 25000" value={fPrice} onChangeText={setFPrice} keyboardType="numeric" />
              <FormField label="Cupos *" placeholder="Ej: 4" value={fSeats} onChangeText={setFSeats} keyboardType="numeric" />

              <Text style={styles.formLabel}>Tipo de vehículo *</Text>
              <View style={styles.chipRow}>
                {VEHICLE_TYPES.map((v) => {
                  const active = fVehicle === v.id
                  return (
                    <TouchableOpacity key={v.id} style={[styles.chip, active && styles.chipActive]} onPress={() => setFVehicle(v.id)} activeOpacity={0.85}>
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{v.name}</Text>
                    </TouchableOpacity>
                  )
                })}
              </View>

              <TouchableOpacity style={styles.primaryBtn} onPress={handleSaveTemplate} activeOpacity={0.85}>
                <Text style={styles.primaryBtnText}>{editTarget ? 'Actualizar plantilla' : 'Guardar plantilla'}</Text>
              </TouchableOpacity>
              <View style={{ height: SPACING.xxl }} />
            </ScrollView>
          </View>
        </KeyboardAvoidingScreen>
      </Modal>

      {/* ── Modal publicar desde plantilla ── */}
      {publishTarget && (
        <Modal visible animationType="slide" transparent onRequestClose={closePublishModal}>
          <View style={styles.modalOverlay}>
            <View style={[styles.modalSheet, { paddingBottom: insets.bottom + SPACING.lg }]}>
              <View style={styles.handle} />
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Publicar viaje</Text>
                <TouchableOpacity onPress={closePublishModal} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Icon name="X" size={22} color={COLORS.textPrimary} />
                </TouchableOpacity>
              </View>

              <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                <View style={styles.pubSummary}>
                  <View style={styles.pubPoint}>
                    <Icon name="CircleDot" size={16} color={COLORS.primary} />
                    <Text style={styles.pubRoute}>{publishTarget.pickup_point || publishTarget.origin}</Text>
                  </View>
                  <View style={styles.pubPoint}>
                    <Icon name="MapPin" size={16} color={COLORS.textPrimary} />
                    <Text style={styles.pubRoute}>{publishTarget.dropoff_point || publishTarget.destination}</Text>
                  </View>
                  <View style={styles.pubChips}>
                    <View style={styles.metaChip}>
                      <Icon name="Banknote" size={13} color={COLORS.primary} />
                      <Text style={styles.metaText}>{fmtMoney(publishTarget.price_per_seat)} / asiento</Text>
                    </View>
                    <View style={styles.metaChip}>
                      <Icon name="Users" size={13} color={COLORS.primary} />
                      <Text style={styles.metaText}>{publishTarget.total_seats} cupos</Text>
                    </View>
                  </View>
                </View>

                <Text style={[styles.formLabel, styles.marginTopSm]}>¿Cuándo sales?</Text>
                <View style={[styles.chipRow, styles.marginTopXs]}>
                  {QUICK_DEPARTURES.map((q) => {
                    const active = quickPick === q.minutes
                    return (
                      <TouchableOpacity
                        key={q.minutes}
                        style={[styles.chip, active && styles.chipActive]}
                        onPress={() => pickQuickDeparture(q.minutes)}
                        activeOpacity={0.85}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>{q.label}</Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
                {quickPick === 0 && (
                  <Text style={styles.quickHint}>"Ahora" publica en el momento en que confirmes abajo, no en el momento en que tocaste el chip.</Text>
                )}
                <TimeInput12h
                  label="Hora exacta"
                  value={departureTime}
                  onChangeText={(t) => { setDepartureTime(t); setQuickPick(null) }}
                  placeholder="02:30"
                  style={styles.marginTopSm}
                />
                <DurationInput label="Duración del viaje" valueMinutes={durationMinutes} onChangeMinutes={setDurationMinutes} style={styles.marginTopSm} />

                <FormField label="Por donde voy (opcional)" placeholder="Ej: La Paila, autopista sur" value={pubVia} onChangeText={setPubVia} />

                <View style={styles.costNote}>
                  <TouchableOpacity
                    onPress={() => AppAlert.info({
                      title: '¿Cómo se calcula?',
                      message: 'Es el 7,8% del valor total de tu ruta (precio por cupo × cupos), con un mínimo de $2.500 y un máximo de $20.000. Se cobra una sola vez al publicar, sin importar cuántos pasajeros reserven.',
                    })}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Icon name="Info" size={16} color={COLORS.primary} />
                  </TouchableOpacity>
                  <Text style={styles.costNoteText}>
                    Se descontarán {fmtMoney(calculateRouteFee(publishTarget.price_per_seat, publishTarget.total_seats))} de tu saldo. Saldo disponible: {fmtMoney(user?.balance ?? 0)}.
                  </Text>
                </View>

              </ScrollView>
              <View style={styles.modalFooter}>
                <TouchableOpacity style={[styles.primaryBtn, publishing && styles.btnDisabled]} onPress={handlePublish} disabled={publishing} activeOpacity={0.85}>
                  {publishing ? (
                    <ActivityIndicator color={COLORS.white} />
                  ) : (
                    <Text style={styles.primaryBtnText}>Confirmar y publicar</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </View>
  )
}

function FormField({ label, placeholder, value, onChangeText, keyboardType }: {
  label: string; placeholder: string; value: string
  onChangeText: (t: string) => void; keyboardType?: any
}) {
  return (
    <View style={styles.formField}>
      <Text style={styles.formLabel}>{label}</Text>
      <TextInput
        style={styles.formInput}
        placeholder={placeholder}
        placeholderTextColor={COLORS.textTertiary}
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType ?? 'default'}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  center: { justifyContent: 'center', alignItems: 'center' },
  flex: { flex: 1 },
  scrollContent: { paddingHorizontal: SPACING.xl, paddingBottom: SPACING.xxl, paddingTop: SPACING.sm, gap: SPACING.md },

  header: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, paddingHorizontal: SPACING.xl, paddingVertical: SPACING.md },
  backBtn: { width: 36, height: 36, justifyContent: 'center', marginLeft: -SPACING.sm },
  headerTitle: { ...TYPOGRAPHY.h4, color: COLORS.textPrimary, fontWeight: '800' },
  headerSub: { ...TYPOGRAPHY.caption, color: COLORS.textSecondary, marginTop: SPACING.xs },
  addBtn: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: COLORS.primary,
    alignItems: 'center', justifyContent: 'center',
  },

  balanceStrip: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.sm,
    marginHorizontal: SPACING.xl, marginBottom: SPACING.md,
    paddingHorizontal: SPACING.md, paddingVertical: SPACING.md,
    borderRadius: RADIUS.lg, backgroundColor: COLORS.primaryTint,
  },
  balanceText: { ...TYPOGRAPHY.bodySmall, color: COLORS.textSecondary, flex: 1 },
  balanceStrong: { fontWeight: '700', color: COLORS.primary },
  costPill: { paddingHorizontal: SPACING.sm, paddingVertical: SPACING.xs, borderRadius: RADIUS.full, backgroundColor: COLORS.white },
  costPillText: { ...TYPOGRAPHY.caption, fontWeight: '700', color: COLORS.textSecondary },

  emptyWrap: { alignItems: 'center', paddingTop: SPACING.xl, gap: SPACING.sm },
  emptyTitle: { ...TYPOGRAPHY.h4, color: COLORS.textPrimary, fontWeight: '700' },
  emptySub: { ...TYPOGRAPHY.bodySmall, color: COLORS.textSecondary, textAlign: 'center', marginBottom: SPACING.md },

  cardWrap: { marginBottom: SPACING.md },
  card: { gap: SPACING.md },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  cardIcon: {
    width: 40, height: 40, borderRadius: RADIUS.md, backgroundColor: COLORS.primaryTint,
    alignItems: 'center', justifyContent: 'center',
  },
  cardName: { ...TYPOGRAPHY.bodyMedium, fontWeight: '700', color: COLORS.textPrimary },
  cardRoute: { ...TYPOGRAPHY.caption, color: COLORS.textSecondary, marginTop: SPACING.xs },
  iconBtn: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  cardMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  metaChip: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xs, paddingHorizontal: SPACING.sm, paddingVertical: SPACING.xs, borderRadius: RADIUS.full, backgroundColor: COLORS.surfaceAlt },
  metaText: { ...TYPOGRAPHY.caption, color: COLORS.textSecondary },

  primaryBtn: {
    height: 50, borderRadius: RADIUS.md, backgroundColor: COLORS.primary,
    alignItems: 'center', justifyContent: 'center', marginTop: SPACING.sm,
  },
  primaryBtnText: { ...TYPOGRAPHY.button, fontWeight: '700', color: COLORS.white },
  btnDisabled: { opacity: 0.6 },

  modalOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: COLORS.textPrimary + '66' },
  modalSheet: {
    backgroundColor: COLORS.white, borderTopLeftRadius: RADIUS.lg, borderTopRightRadius: RADIUS.lg,
    padding: SPACING.xl, maxHeight: '90%',
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: COLORS.border, marginBottom: SPACING.md },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: SPACING.md },
  modalTitle: { ...TYPOGRAPHY.h4, color: COLORS.textPrimary, fontWeight: '800' },

  pubSummary: { gap: SPACING.sm, marginBottom: SPACING.lg },
  pubPoint: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  pubChips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm, marginTop: SPACING.xs },
  pubRoute: { ...TYPOGRAPHY.subtitle2, fontWeight: '800', color: COLORS.textPrimary },

  marginTopSm: { marginTop: SPACING.sm },
  marginTopXs: { marginTop: SPACING.xs },
  quickHint: { ...TYPOGRAPHY.caption, color: COLORS.textTertiary, marginTop: SPACING.xs },
  formField: {
    borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.lg,
    paddingHorizontal: SPACING.md, paddingVertical: SPACING.md,
    backgroundColor: COLORS.white, marginTop: SPACING.sm,
  },
  formLabel: { ...TYPOGRAPHY.caption, fontWeight: TYPOGRAPHY.weight.semibold, color: COLORS.textSecondary },
  formInput: {
    ...TYPOGRAPHY.bodyMedium, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.textPrimary,
    padding: 0, marginTop: SPACING.xs,
  },
  mapPickerLink: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: SPACING.xs, alignSelf: 'flex-start' },
  mapPickerLinkText: { ...TYPOGRAPHY.caption, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.primary },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  chipCell: { width: '23%', alignItems: 'center' },
  sectionLabel: { ...TYPOGRAPHY.labelMedium, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.textPrimary, marginTop: SPACING.lg, marginBottom: SPACING.sm },
  modalFooter: { paddingTop: SPACING.md },
  chip: {
    paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm, borderRadius: RADIUS.full,
    borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.white,
  },
  chipActive: { borderColor: COLORS.primary, backgroundColor: COLORS.primaryTint },
  chipText: { ...TYPOGRAPHY.bodySmall, fontWeight: '600', color: COLORS.textSecondary },
  chipTextActive: { color: COLORS.primary },
  customRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, marginTop: SPACING.sm },
  customInput: {
    width: 72, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.lg,
    paddingHorizontal: SPACING.sm, paddingVertical: SPACING.sm,
    ...TYPOGRAPHY.bodyMedium, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.textPrimary, textAlign: 'center',
  },

  costNote: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, marginTop: SPACING.lg,
    padding: SPACING.md, borderRadius: RADIUS.md, backgroundColor: COLORS.surfaceAlt,
  },
  costNoteText: { ...TYPOGRAPHY.bodySmall, color: COLORS.textSecondary, flex: 1 },
})
