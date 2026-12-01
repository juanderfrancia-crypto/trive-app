import { View, StyleSheet } from 'react-native'
import { Map, Camera, Marker } from '@maplibre/maplibre-react-native'
import { COLORS, RADIUS } from '../theme/theme'

interface Props {
  lat: number
  lng: number
  height?: number
  zoom?: number
}

const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty'

// Mapa pequeño y NO interactivo -- solo para mostrar visualmente un punto de
// recogida ya guardado (coordenadas reales, no el texto). Para ELEGIR un
// punto, esa es LocationPickerScreen, no este componente.
export default function MiniMapPreview({ lat, lng, height = 110, zoom = 15 }: Props) {
  const center: [number, number] = [lng, lat]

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
        <Camera initialViewState={{ center, zoom }} />
        <Marker lngLat={center} anchor="bottom">
          <View style={styles.pin}>
            <View style={styles.pinDot} />
          </View>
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
  pin: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2.5,
    borderColor: '#fff',
  },
  pinDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#fff',
  },
})
