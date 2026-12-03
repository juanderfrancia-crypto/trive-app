import { useState, useMemo, useEffect, useRef } from 'react'
import { View, TextInput, TouchableOpacity, FlatList, StyleSheet, Modal } from 'react-native'
import * as Location from 'expo-location'
import { Text } from './AppText'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { COLORS, SPACING, RADIUS } from '../theme/theme'
import { COLOMBIA_MUNICIPALITIES, Municipality } from '../data/colombiaMunicipalities'
import { reverseGeocodeMunicipalityName } from '../services/geocoding'
import Icon from './Icon'

interface Props {
  visible: boolean
  current?: string | null
  onSelect: (municipality: Municipality) => void
  onClose: () => void
}

// Función para normalizar strings: remover acentos y espacios extra
const normalizeString = (str: string): string => {
  return str
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

export function MunicipalityPickerModal({ visible, current, onSelect, onClose }: Props) {
  const insets = useSafeAreaInsets()
  const [query, setQuery] = useState('')
  const [suggested, setSuggested] = useState<Municipality | null>(null)
  const [suggestionDismissed, setSuggestionDismissed] = useState(false)
  const triedRef = useRef(false)

  // Sugerir el municipio por GPS SOLO cuando el usuario todavía no tiene uno
  // guardado (nunca lo reemplaza si ya eligió uno) -- un intento por
  // apertura del selector, nunca en bucle. Si el permiso no está concedido,
  // falla la geocodificación, o no hay coincidencia en la lista oficial, se
  // queda en silencio con la búsqueda manual de siempre -- jamás bloquea.
  useEffect(() => {
    if (!visible || current || triedRef.current) return
    triedRef.current = true
    setSuggestionDismissed(false)
    ;(async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync()
        if (status !== 'granted') return
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low })
        const name = await reverseGeocodeMunicipalityName(pos.coords.latitude, pos.coords.longitude)
        if (!name) return
        const normalized = normalizeString(name)
        const match = COLOMBIA_MUNICIPALITIES.find((m) => normalizeString(m.name) === normalized)
        if (match) setSuggested(match)
      } catch {
        // Silencioso -- queda la búsqueda manual.
      }
    })()
  }, [visible, current])

  useEffect(() => {
    if (!visible) {
      triedRef.current = false
      setSuggested(null)
    }
  }, [visible])

  const filtered = useMemo(() => {
    const q = normalizeString(query)
    if (!q) return COLOMBIA_MUNICIPALITIES
    return COLOMBIA_MUNICIPALITIES.filter(
      (m) =>
        normalizeString(m.name).includes(q) ||
        normalizeString(m.department).includes(q)
    )
  }, [query])

  const handleSelect = (item: Municipality) => {
    onSelect(item)
    setQuery('')
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.container, { paddingTop: insets.top }]}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
            <Icon name="ChevronLeft" size={24} color={COLORS.textPrimary} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Elige tu municipio</Text>
            <Text style={styles.sub}>Filtra los viajes disponibles en tu zona</Text>
          </View>
        </View>

        {suggested && !current && !suggestionDismissed && (
          <View style={styles.suggestCard}>
            <View style={styles.suggestTopRow}>
              <Icon name="MapPin" size={20} color={COLORS.primary} />
              <View style={styles.suggestTexts}>
                <Text style={styles.suggestTitle}>¿Tu municipio es {suggested.name}?</Text>
                <Text style={styles.suggestSub}>Lo calculamos por tu ubicación actual</Text>
              </View>
            </View>
            <View style={styles.suggestActions}>
              <TouchableOpacity style={styles.suggestNoBtn} onPress={() => setSuggestionDismissed(true)} activeOpacity={0.7}>
                <Text style={styles.suggestNoBtnText}>No, buscar otro</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.suggestYesBtn} onPress={() => handleSelect(suggested)} activeOpacity={0.8}>
                <Text style={styles.suggestYesBtnText}>Sí, es este</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Search */}
        <View style={styles.searchWrap}>
          <Icon name="Search" size={18} color={COLORS.textSecondary} style={styles.searchIcon} />
          <TextInput
            style={styles.searchInput}
            placeholder="Buscar municipio o departamento..."
            placeholderTextColor={COLORS.textTertiary}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            clearButtonMode="while-editing"
          />
        </View>

        {/* List */}
        <FlatList
          data={filtered}
          keyExtractor={(item) => `${item.department}-${item.name}`}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
          renderItem={({ item }) => {
            const isSelected = item.name === current
            return (
              <TouchableOpacity
                style={[styles.item, isSelected && styles.itemSelected]}
                onPress={() => handleSelect(item)}
                activeOpacity={0.7}
              >
                <View style={styles.itemLeft}>
                  <Text style={[styles.itemName, isSelected && styles.itemNameSelected]}>
                    {item.name}
                  </Text>
                  <Text style={styles.itemDept}>{item.department}</Text>
                </View>
                {isSelected && (
                  <Icon name="CircleCheck" size={20} color={COLORS.primary} />
                )}
              </TouchableOpacity>
            )
          }}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Icon name="Search" size={36} color={COLORS.textTertiary} />
              <Text style={styles.emptyText}>Sin resultados para "{query}"</Text>
            </View>
          }
        />
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.sm,
    paddingHorizontal: SPACING.lg, paddingVertical: SPACING.md,
    borderBottomWidth: 1, borderBottomColor: COLORS.surfaceAlt,
  },
  closeBtn: {
    width: 36, height: 36, borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceAlt, justifyContent: 'center', alignItems: 'center',
  },
  title: { fontSize: 16, fontWeight: '700', color: COLORS.textPrimary },
  sub: { fontSize: 12, color: COLORS.textSecondary, marginTop: 1 },
  suggestCard: {
    marginHorizontal: SPACING.lg, marginTop: SPACING.md,
    padding: SPACING.md, borderRadius: RADIUS.md,
    backgroundColor: COLORS.primaryTint,
  },
  suggestTopRow: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACING.sm },
  suggestTexts: { flex: 1, gap: 2 },
  suggestTitle: { fontSize: 14, fontWeight: '700', color: COLORS.textPrimary },
  suggestSub: { fontSize: 12, color: COLORS.textSecondary },
  suggestActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: SPACING.sm, marginTop: SPACING.sm },
  suggestNoBtn: {
    paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border,
  },
  suggestNoBtnText: { fontSize: 12, fontWeight: '600', color: COLORS.textSecondary },
  suggestYesBtn: {
    paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md, backgroundColor: COLORS.primary,
  },
  suggestYesBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.white },
  searchWrap: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: COLORS.surfaceAlt, borderRadius: RADIUS.md,
    marginHorizontal: SPACING.lg, marginVertical: SPACING.md,
    paddingHorizontal: SPACING.md, gap: SPACING.sm,
  },
  searchIcon: { flexShrink: 0 },
  searchInput: { flex: 1, fontSize: 15, color: COLORS.textPrimary, paddingVertical: 11 },
  item: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: SPACING.lg, paddingVertical: 13,
    borderBottomWidth: 1, borderBottomColor: COLORS.surfaceAlt,
  },
  itemSelected: { backgroundColor: COLORS.primaryTint },
  itemLeft: { flex: 1 },
  itemName: { fontSize: 15, fontWeight: '500', color: COLORS.textPrimary },
  itemNameSelected: { fontWeight: '700', color: COLORS.primary },
  itemDept: { fontSize: 12, color: COLORS.textSecondary, marginTop: 2 },
  empty: { alignItems: 'center', paddingTop: 48, gap: 8 },
  emptyText: { fontSize: 14, color: COLORS.textSecondary },
})
