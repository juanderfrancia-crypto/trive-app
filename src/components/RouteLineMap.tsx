import { View, StyleSheet } from 'react-native'
import { Map, Camera, GeoJSONSource, Layer, Marker, type LngLatBounds } from '@maplibre/maplibre-react-native'
import { COLORS, RADIUS } from '../theme/theme'

interface Props {
  geometry: GeoJSON.LineString
  height?: number
}

const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty'

// Mapa pequeño y NO interactivo que dibuja la línea de una ruta ya calculada
// (ayuda visual aproximada -- ver computeRouteGeometryForMunicipalities en
// services/geocoding.ts). No elige ni recalcula nada, solo muestra.
export default function RouteLineMap({ geometry, height = 160 }: Props) {
  const coords = geometry.coordinates as [number, number][]
  if (coords.length < 2) return null

  const lngs = coords.map((c) => c[0])
  const lats = coords.map((c) => c[1])
  const bounds: LngLatBounds = [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)]
  const origin = coords[0]
  const destination = coords[coords.length - 1]

  return (
    <View style={[styles.container, { height }]}>
      <Map
        style={StyleSheet.absoluteFillObject as any}
        mapStyle={MAP_STYLE}
        dragPan={false}
        touchZoom={false}
        doubleTapZoom={false}
        doubleTapHoldZoom={false}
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
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
    backgroundColor: COLORS.surfaceAlt,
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
