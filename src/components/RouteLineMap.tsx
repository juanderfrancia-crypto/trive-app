import { useState } from 'react'
import { View, TouchableOpacity, Modal, StyleSheet } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Map, Camera, GeoJSONSource, Layer, Marker, type LngLatBounds } from '@maplibre/maplibre-react-native'
import Icon from './Icon'
import { COLORS, RADIUS, SPACING } from '../theme/theme'

interface Props {
  geometry: GeoJSON.LineString
  height?: number
}

const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty'

function RouteMapContent({ geometry, interactive }: { geometry: GeoJSON.LineString; interactive: boolean }) {
  const coords = geometry.coordinates as [number, number][]
  const lngs = coords.map((c) => c[0])
  const lats = coords.map((c) => c[1])
  const bounds: LngLatBounds = [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)]
  const origin = coords[0]
  const destination = coords[coords.length - 1]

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

      <Marker lngLat={origin} anchor="center">
        <View style={[styles.dot, styles.dotOrigin]} />
      </Marker>
      <Marker lngLat={destination} anchor="center">
        <View style={[styles.dot, styles.dotDestination]} />
      </Marker>
    </Map>
  )
}

// Mapa pequeño y fijo que dibuja la línea de una ruta ya calculada (ayuda
// visual aproximada -- ver computeRouteGeometryForMunicipalities en
// services/geocoding.ts). Fijo a propósito dentro de la tarjeta para no
// competir con el gesto de scroll de la pantalla (mismo patrón que
// MiniMapPreview) -- tocarlo abre una versión grande con zoom/arrastre
// libres, igual al patrón que usa BlaBlaCar en el detalle de un viaje.
export default function RouteLineMap({ geometry, height = 160 }: Props) {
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
        <RouteMapContent geometry={geometry} interactive={false} />
        <View style={styles.expandHint}>
          <Icon name="ExternalLink" size={13} color="#fff" />
        </View>
      </TouchableOpacity>

      <Modal visible={expanded} animationType="slide" onRequestClose={() => setExpanded(false)}>
        <View style={styles.fullScreen}>
          <RouteMapContent geometry={geometry} interactive />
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
  dot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 3,
    borderColor: '#fff',
  },
  dotOrigin: { backgroundColor: COLORS.primary },
  dotDestination: { backgroundColor: COLORS.textPrimary },
})
