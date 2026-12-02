import { useCallback, useEffect, useRef, useState } from 'react'
import { View, TouchableOpacity, TextInput, StyleSheet, Keyboard, ActivityIndicator, type NativeSyntheticEvent } from 'react-native'
import { Text } from '../components/AppText'
import { useNavigation, useRoute } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Path, Circle } from 'react-native-svg'
import { Map, Camera, type CameraRef, type ViewStateChangeEvent } from '@maplibre/maplibre-react-native'
import * as Location from 'expo-location'
import Icon from '../components/Icon'
import KeyboardAvoidingScreen from '../components/KeyboardAvoidingScreen'
import { COLORS, SPACING, RADIUS } from '../theme/theme'
import { withTimeout } from '../utils/withTimeout'
import { showSuccess } from '../utils/showError'
import { LOCATIONIQ_TOKEN, LOCATIONIQ_REVERSE_URL, LOCATIONIQ_SEARCH_URL } from '../services/geocoding'

type RouteParams = {
  initialCenter?: [number, number]
  /** Nombre de la pantalla a la que volver con el resultado (ej. "Booking").
   * Sin esto, se comporta en modo de prueba aislado: solo muestra un toast
   * y vuelve atrás, sin entregarle nada a nadie. */
  returnTo?: string
  /** Pasa de largo sin tocarse -- le sirve a la pantalla de destino para
   * saber a cuál de sus campos aplicar el resultado, cuando tiene más de
   * uno (ej. "origin" vs "destination" en CreateAirportRequestScreen). */
  returnField?: string
}

// Puerto Tejada, Cauca -- mismo punto de partida que MapSanityCheckScreen.
const FALLBACK_CENTER: [number, number] = [-76.4106, 3.2322]

const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty'

interface Suggestion {
  label: string
  lat: number
  lng: number
}

// Selector visual de punto de encuentro (Fase 2, idea guardada en
// project_idea_modulo_mapas_geolocalizacion.md). Reemplaza a
// MapSanityCheckScreen como la pantalla real de esta pieza.
//
// Integrado desde BookingScreen.tsx vía route.params.returnTo="Booking" --
// sin ese param, queda en modo de prueba aislado (toast + goBack).
export default function LocationPickerScreen() {
  const navigation = useNavigation<any>()
  const route = useRoute<any>()
  const { initialCenter, returnTo, returnField } = (route.params ?? {}) as RouteParams
  const insets = useSafeAreaInsets()
  const cameraRef = useRef<CameraRef>(null)

  const [center, setCenter] = useState<[number, number]>(initialCenter ?? FALLBACK_CENTER)
  const [address, setAddress] = useState('Ubicando...')
  const [subtitle, setSubtitle] = useState('')
  const [loadingAddress, setLoadingAddress] = useState(false)
  const [referencePoint, setReferencePoint] = useState('')
  const [locatingGps, setLocatingGps] = useState(false)

  const [searchQuery, setSearchQuery] = useState('')
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [searching, setSearching] = useState(false)
  const searchRequestId = useRef(0)
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const reverseGeocode = useCallback(async ([lng, lat]: [number, number]) => {
    setLoadingAddress(true)
    try {
      const res = await withTimeout(
        fetch(
          `${LOCATIONIQ_REVERSE_URL}?key=${LOCATIONIQ_TOKEN}&format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`
        ),
        8000
      )
      const data = await res.json()
      const a = data?.address ?? {}
      const street = [a.road, a.house_number].filter(Boolean).join(' ')
      const neighbourhood = a.neighbourhood || a.suburb || a.village || ''
      const town = a.town || a.city || a.municipality || ''
      setAddress(street || data?.name || 'Punto seleccionado')
      setSubtitle([neighbourhood, town].filter(Boolean).join(', ') || 'Direccion aproximada')
    } catch {
      setAddress('Punto seleccionado')
      setSubtitle('No se pudo detectar la direccion exacta, pero puedes confirmar igual')
    } finally {
      setLoadingAddress(false)
    }
  }, [])

  useEffect(() => {
    reverseGeocode(center)
    // Solo al montar: los cambios posteriores los dispara onRegionDidChange.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Limpia el debounce pendiente si la pantalla se desmonta antes de que dispare.
  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    }
  }, [])

  // Autocompletado de direcciones -- limitado a Colombia (countrycodes=co)
  // ya que Trive solo opera aquí. `searchRequestId` descarta respuestas
  // viejas si el usuario sigue escribiendo mientras una petición anterior
  // todavía no responde (evita que una respuesta lenta pise a una más
  // reciente y muestre resultados de otra búsqueda).
  const searchAddress = useCallback(async (query: string) => {
    const myRequestId = ++searchRequestId.current
    setSearching(true)
    try {
      const res = await withTimeout(
        fetch(
          `${LOCATIONIQ_SEARCH_URL}?key=${LOCATIONIQ_TOKEN}&format=json&q=${encodeURIComponent(query)}&countrycodes=co&limit=5&addressdetails=1`
        ),
        8000
      )
      const data = await res.json()
      if (myRequestId !== searchRequestId.current) return
      setSuggestions(
        Array.isArray(data)
          ? data
              .map((d: any) => ({ label: d.display_name as string, lat: parseFloat(d.lat), lng: parseFloat(d.lon) }))
              .filter((s: Suggestion) => !isNaN(s.lat) && !isNaN(s.lng))
          : []
      )
    } catch {
      if (myRequestId === searchRequestId.current) setSuggestions([])
    } finally {
      if (myRequestId === searchRequestId.current) setSearching(false)
    }
  }, [])

  const handleSearchChange = (text: string) => {
    setSearchQuery(text)
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    const trimmed = text.trim()
    if (trimmed.length < 3) {
      setSuggestions([])
      return
    }
    searchDebounceRef.current = setTimeout(() => searchAddress(trimmed), 450)
  }

  const handlePickSuggestion = (s: Suggestion) => {
    setSuggestions([])
    setSearchQuery(s.label)
    Keyboard.dismiss()
    cameraRef.current?.flyTo({ center: [s.lng, s.lat], zoom: 16, duration: 700 })
  }

  const centerOnGps = useCallback(async () => {
    setLocatingGps(true)
    try {
      const { status } = await Location.requestForegroundPermissionsAsync()
      if (status === 'granted') {
        const pos = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), 8000)
        cameraRef.current?.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 16, duration: 700 })
      }
    } catch {
      // Silencioso: el usuario puede seguir moviendo el mapa manualmente.
    } finally {
      setLocatingGps(false)
    }
  }, [])

  const handleRegionDidChange = useCallback(
    (event: NativeSyntheticEvent<ViewStateChangeEvent>) => {
      const next = event.nativeEvent.center
      setCenter(next)
      reverseGeocode(next)
    },
    [reverseGeocode]
  )

  const handleConfirm = () => {
    const fullAddress = [address, subtitle].filter(Boolean).join(', ')
    const finalText = referencePoint.trim() ? `${fullAddress} — ${referencePoint.trim()}` : fullAddress

    if (returnTo) {
      // popTo (no navigate): navigate() en esta version de React Navigation
      // puede crear una instancia NUEVA de la pantalla de destino en vez de
      // reutilizar la que ya estaba en el historial -- eso reiniciaba todo
      // su estado local (confirmado con un diagnostico real: se veia
      // "MONTADA" de nuevo y la pestaña volvia a su valor inicial). popTo
      // SÍ vuelve a la instancia existente y le fusiona los params.
      navigation.popTo(
        returnTo,
        {
          pickedPickupPoint: finalText,
          pickedPickupLat: center[1],
          pickedPickupLng: center[0],
          returnField,
        },
        { merge: true }
      )
    } else {
      showSuccess(`Punto de recogida guardado: ${finalText}`)
      navigation.goBack()
    }
  }

  return (
    <KeyboardAvoidingScreen>
      <View style={styles.root}>
        <View style={styles.mapArea}>
          <Map style={StyleSheet.absoluteFillObject as any} mapStyle={MAP_STYLE} onRegionDidChange={handleRegionDidChange}>
            <Camera ref={cameraRef} initialViewState={{ center, zoom: 15 }} />
          </Map>

          <View pointerEvents="none" style={[styles.topScrim, { height: insets.top + 90 }]} />

          <View style={[styles.topBar, { top: insets.top + 10 }]}>
            <TouchableOpacity style={styles.roundBtn} onPress={() => navigation.goBack()} activeOpacity={0.8}>
              <Icon name="ChevronLeft" size={20} color={COLORS.textPrimary} />
            </TouchableOpacity>
            <View style={styles.searchPill}>
              <Icon name="Search" size={16} color={COLORS.textTertiary} />
              <TextInput
                style={styles.searchInput}
                placeholder="Buscar direccion"
                placeholderTextColor={COLORS.textTertiary}
                value={searchQuery}
                onChangeText={handleSearchChange}
                returnKeyType="search"
              />
              {searching && <ActivityIndicator size="small" color={COLORS.primary} />}
            </View>
          </View>

          {suggestions.length > 0 && (
            <View style={[styles.suggestionsBox, { top: insets.top + 60 }]}>
              {suggestions.map((s, idx) => (
                <TouchableOpacity
                  key={`${s.lat}-${s.lng}-${idx}`}
                  style={[styles.suggestionItem, idx < suggestions.length - 1 && styles.suggestionItemBorder]}
                  onPress={() => handlePickSuggestion(s)}
                  activeOpacity={0.7}
                >
                  <Icon name="MapPin" size={14} color={COLORS.textTertiary} />
                  <Text style={styles.suggestionText} numberOfLines={2}>{s.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          <View pointerEvents="none" style={styles.pinWrap}>
            <Svg width={36} height={44} viewBox="0 0 38 46">
              <Path d="M19 2C10.2 2 3 9.2 3 18c0 11.5 16 25 16 25s16-13.5 16-25C35 9.2 27.8 2 19 2Z" fill={COLORS.primary} />
              <Circle cx={19} cy={18} r={7} fill="#fff" />
            </Svg>
            <View style={styles.pinShadow} />
          </View>

          <TouchableOpacity style={styles.gpsBtn} onPress={centerOnGps} activeOpacity={0.8} disabled={locatingGps}>
            <Icon name="Navigation" size={18} color={COLORS.primary} />
          </TouchableOpacity>
        </View>

        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, SPACING.xl) }]}>
          <View style={styles.dragHandle} />

          <View style={styles.addressRow}>
            <View style={styles.addressIconWrap}>
              <Icon name="MapPin" size={15} color={COLORS.primary} />
            </View>
            <View style={styles.addressTextWrap}>
              <Text style={styles.addressTitle} numberOfLines={1}>
                {loadingAddress ? 'Buscando direccion...' : address}
              </Text>
              <Text style={styles.addressSubtitle} numberOfLines={1}>{subtitle}</Text>
            </View>
          </View>

          <Text style={styles.fieldLabel}>Punto de referencia (opcional)</Text>
          <TextInput
            style={styles.input}
            placeholder="Ej: porteria principal, esquina..."
            placeholderTextColor={COLORS.textTertiary}
            value={referencePoint}
            onChangeText={setReferencePoint}
          />

          <TouchableOpacity style={styles.confirmBtn} onPress={handleConfirm} activeOpacity={0.85}>
            <Icon name="Check" size={18} color="#fff" />
            <Text style={styles.confirmText}>Confirmar punto de recogida</Text>
          </TouchableOpacity>
        </View>
      </View>
    </KeyboardAvoidingScreen>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.background },
  mapArea: { flex: 1, position: 'relative', overflow: 'hidden' },

  topScrim: {
    position: 'absolute', top: 0, left: 0, right: 0,
  },
  topBar: {
    position: 'absolute', left: SPACING.lg, right: SPACING.lg,
    flexDirection: 'row', alignItems: 'center', gap: SPACING.sm,
  },
  roundBtn: {
    width: 40, height: 40, borderRadius: RADIUS.full, backgroundColor: '#fff',
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#0F1A2E', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.18, shadowRadius: 10, elevation: 4,
  },
  searchPill: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACING.sm,
    backgroundColor: '#fff', borderRadius: RADIUS.full, paddingHorizontal: SPACING.md, paddingVertical: 10,
    shadowColor: '#0F1A2E', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.18, shadowRadius: 10, elevation: 4,
  },
  searchInput: { flex: 1, fontSize: 13, color: COLORS.textPrimary, fontWeight: '500', padding: 0 },

  suggestionsBox: {
    position: 'absolute', left: SPACING.lg + 48, right: SPACING.lg,
    backgroundColor: '#fff', borderRadius: RADIUS.md, overflow: 'hidden',
    shadowColor: '#0F1A2E', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.18, shadowRadius: 10, elevation: 4,
  },
  suggestionItem: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.sm,
    paddingHorizontal: SPACING.md, paddingVertical: 12,
  },
  suggestionItemBorder: { borderBottomWidth: 1, borderBottomColor: COLORS.surfaceAlt },
  suggestionText: { flex: 1, fontSize: 13, color: COLORS.textPrimary },

  pinWrap: {
    position: 'absolute', top: '50%', left: '50%',
    marginLeft: -18, marginTop: -44, alignItems: 'center',
  },
  pinShadow: {
    width: 16, height: 5, borderRadius: RADIUS.full, backgroundColor: 'rgba(15,26,46,0.25)', marginTop: -4,
  },

  gpsBtn: {
    position: 'absolute', right: SPACING.lg, bottom: SPACING.lg,
    width: 44, height: 44, borderRadius: RADIUS.full, backgroundColor: '#fff',
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#0F1A2E', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.18, shadowRadius: 10, elevation: 4,
  },

  sheet: {
    backgroundColor: '#fff', borderTopLeftRadius: RADIUS.lg, borderTopRightRadius: RADIUS.lg,
    paddingHorizontal: SPACING.xl, paddingTop: SPACING.md, paddingBottom: SPACING.xl,
    shadowColor: '#0F1A2E', shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.1, shadowRadius: 16, elevation: 8,
  },
  dragHandle: {
    width: 36, height: 4, borderRadius: RADIUS.full, backgroundColor: COLORS.border,
    alignSelf: 'center', marginBottom: SPACING.md,
  },
  addressRow: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACING.sm, marginBottom: SPACING.md },
  addressIconWrap: {
    width: 30, height: 30, borderRadius: RADIUS.full, backgroundColor: COLORS.primaryTint,
    alignItems: 'center', justifyContent: 'center', marginTop: 2,
  },
  addressTextWrap: { flex: 1 },
  addressTitle: { fontSize: 15, fontWeight: '800', color: COLORS.textPrimary },
  addressSubtitle: { fontSize: 12.5, color: COLORS.textSecondary, marginTop: 2 },

  fieldLabel: { fontSize: 12, fontWeight: '600', color: COLORS.textSecondary, marginBottom: SPACING.xs },
  input: {
    borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md, paddingVertical: 11, fontSize: 13, color: COLORS.textPrimary,
    backgroundColor: COLORS.background, marginBottom: SPACING.lg,
  },
  confirmBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: SPACING.sm,
    backgroundColor: COLORS.primary, borderRadius: RADIUS.sm, paddingVertical: 14,
  },
  confirmText: { fontSize: 15, fontWeight: '700', color: '#fff' },
})
