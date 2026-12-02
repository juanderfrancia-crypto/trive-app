import { useState } from 'react'
import { View, TouchableOpacity, Modal, StyleSheet } from 'react-native'
import { Text } from './AppText'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Map, Camera, GeoJSONSource, Layer, Marker, type LngLatBounds } from '@maplibre/maplibre-react-native'
import Icon from './Icon'
import { COLORS, RADIUS, SPACING, TYPOGRAPHY } from '../theme/theme'
import { pointAlongRoute } from '../utils/routeProgress'

interface Props {
  geometry: GeoJSON.LineString
  height?: number
  /** Nombre amigable del punto (ej. "El plátano"), el mismo texto que el
   * conductor escribió al publicar -- la gente reconoce esto, no una
   * dirección formal de mapa. Sin esto, solo se ve un punto sin nombre. */
  originLabel?: string
  destinationLabel?: string
  /** 0 a 1 = qué tan avanzado se ve el viaje sobre la línea (null/undefined =
   * no se muestra). Es una ESTIMACIÓN calculada de la hora de salida/llegada
   * declaradas, no la posición real -- ver tripProgressFraction en
   * utils/routeProgress.ts y la etiqueta "Estimado" junto al ícono. */
  progress?: number | null
}

const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty'

function RouteMapContent({
  geometry,
  interactive,
  originLabel,
  destinationLabel,
  progress,
}: {
  geometry: GeoJSON.LineString
  interactive: boolean
  originLabel?: string
  destinationLabel?: string
  progress?: number | null
}) {
  const coords = geometry.coordinates as [number, number][]
  const lngs = coords.map((c) => c[0])
  const lats = coords.map((c) => c[1])
  const bounds: LngLatBounds = [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)]
  const origin = coords[0]
  const destination = coords[coords.length - 1]
  const progressPoint = progress != null ? pointAlongRoute(coords, progress) : null

  return (
    <Map
      style={StyleSheet.absoluteFillObject as any}
      mapStyle={MAP_STYLE}
      dragPan={interactive}
      touchZoom={interactive}
      doubleTapZoom={interactive}
      doubleTapHoldZoom={interactive}
      touchRotate={false}
      touchPitch={false}
      compass={false}
      scaleBar={false}
      logo={false}
      attributionPosition={{ bottom: 4, right: 4 }}
    >
      <Camera initialViewState={{ bounds, padding: { top: 30, bottom: 30, left: 30, right: 30 } }} />

      <GeoJSONSource id="routeLine" data={geometry}>
        <Layer
          id="routeLineLayer"
          type="line"
          layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          paint={{ 'line-color': COLORS.primary, 'line-width': 4 }}
        />
      </GeoJSONSource>

      <Marker lngLat={origin} anchor="left" offset={[-8, 0]}>
        <View style={styles.markerStack}>
          <View style={[styles.dot, styles.dotOrigin]} />
          {originLabel && (
            <View style={styles.labelBubble}>
              <Text style={styles.labelText} numberOfLines={1}>{originLabel}</Text>
            </View>
          )}
        </View>
      </Marker>
      <Marker lngLat={destination} anchor="left" offset={[-8, 0]}>
        <View style={styles.markerStack}>
          <View style={[styles.dot, styles.dotDestination]} />
          {destinationLabel && (
            <View style={styles.labelBubble}>
              <Text style={styles.labelText} numberOfLines={1}>{destinationLabel}</Text>
            </View>
          )}
        </View>
      </Marker>

      {progressPoint && (
        <Marker lngLat={progressPoint.position} anchor="center">
          <View style={styles.progressBadge}>
            <Icon name="Navigation" size={14} color="#fff" style={{ transform: [{ rotate: `${progressPoint.bearing}deg` }] }} />
          </View>
        </Marker>
      )}
    </Map>
  )
}

// Mapa pequeño y fijo que dibuja la línea de una ruta ya calculada (ayuda
// visual aproximada -- ver computeRouteGeometryForMunicipalities en
// services/geocoding.ts). Fijo a propósito dentro de la tarjeta para no
// competir con el gesto de scroll de la pantalla (mismo patrón que
// MiniMapPreview) -- tocarlo abre una versión grande con zoom/arrastre
// libres, igual al patrón que usa BlaBlaCar en el detalle de un viaje.
export default function RouteLineMap({ geometry, height = 160, originLabel, destinationLabel, progress }: Props) {
  const insets = useSafeAreaInsets()
  const [expanded, setExpanded] = useState(false)
  const coords = geometry.coordinates as [number, number][]
  if (coords.length < 2) return null

  return (
    <>
      <TouchableOpacity
        style={[styles.container, { height }]}
        activeOpacity={0.85}
        onPress={() => setExpanded(true)}
      >
        <RouteMapContent
          geometry={geometry}
          interactive={false}
          originLabel={originLabel}
          destinationLabel={destinationLabel}
          progress={progress}
        />
        {progress != null && (
          <View style={styles.estimatedTag}>
            <Text style={styles.estimatedTagText}>Estimado · en camino</Text>
          </View>
        )}
        <View style={styles.expandHint}>
          <Icon name="ExternalLink" size={13} color="#fff" />
        </View>
      </TouchableOpacity>

      <Modal visible={expanded} animationType="slide" onRequestClose={() => setExpanded(false)}>
        <View style={styles.fullScreen}>
          <RouteMapContent
            geometry={geometry}
            interactive
            originLabel={originLabel}
            destinationLabel={destinationLabel}
            progress={progress}
          />
          <TouchableOpacity
            style={[styles.closeBtn, { top: insets.top + 10 }]}
            onPress={() => setExpanded(false)}
            activeOpacity={0.8}
          >
            <Icon name="X" size={20} color={COLORS.textPrimary} />
          </TouchableOpacity>
        </View>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
    backgroundColor: COLORS.surfaceAlt,
  },
  expandHint: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(15,26,46,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullScreen: {
    flex: 1,
    backgroundColor: COLORS.surfaceAlt,
  },
  closeBtn: {
    position: 'absolute',
    left: SPACING.lg,
    width: 40,
    height: 40,
    borderRadius: RADIUS.full,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0F1A2E',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 10,
    elevation: 4,
  },
  markerStack: { flexDirection: 'row', alignItems: 'center' },
  labelBubble: {
    maxWidth: 140,
    backgroundColor: '#fff',
    paddingHorizontal: SPACING.sm,
    paddingVertical: 3,
    borderRadius: RADIUS.sm,
    marginLeft: 4,
    shadowColor: '#0F1A2E',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.15,
    shadowRadius: 3,
    elevation: 2,
  },
  labelText: { ...TYPOGRAPHY.caption, fontWeight: TYPOGRAPHY.weight.bold, color: COLORS.textPrimary },
  dot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 3,
    borderColor: '#fff',
  },
  // Azul (origen) y naranja (destino): la pareja de colores que de verdad se
  // distingue de un vistazo (incluso para daltonismo), no dos azules
  // oscuros casi iguales como antes (primary vs. textPrimary).
  dotOrigin: { backgroundColor: COLORS.primary },
  dotDestination: { backgroundColor: COLORS.warning },
  // Ícono del avance estimado (ver pointAlongRoute/tripProgressFraction en
  // utils/routeProgress.ts) -- NUNCA se vende como ubicación real, por eso
  // la etiqueta "Estimado" siempre lo acompaña.
  progressBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: COLORS.primary,
    borderWidth: 2,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0F1A2E',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 4,
  },
  estimatedTag: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    backgroundColor: 'rgba(15,26,46,0.65)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
  },
  estimatedTagText: { fontSize: 10, fontWeight: '700', color: '#fff' },
})
