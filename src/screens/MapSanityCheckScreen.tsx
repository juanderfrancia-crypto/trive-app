import { View, StyleSheet } from 'react-native'
import { Map, Camera, Marker } from '@maplibre/maplibre-react-native'
import { COLORS } from '../theme/theme'

// Pantalla temporal, SOLO para validar que MapLibre compila y renderiza en
// un build real (dev client) antes de integrarlo a cualquier pantalla de
// producción. No esta registrada en ningun flujo real del usuario -- se
// elimina o reemplaza por LocationPickerScreen una vez confirmado que
// funciona. Coordenadas: Puerto Tejada, Cauca.
const PUERTO_TEJADA: [number, number] = [-76.4106, 3.2322]

export default function MapSanityCheckScreen() {
  return (
    <View style={styles.container}>
      <Map style={styles.map} mapStyle="https://tiles.openfreemap.org/styles/liberty">
        <Camera initialViewState={{ center: PUERTO_TEJADA, zoom: 14 }} />
        <Marker lngLat={PUERTO_TEJADA} anchor="bottom">
          <View style={styles.pin}>
            <View style={styles.pinDot} />
          </View>
        </Marker>
      </Map>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  map: { flex: 1 },
  pin: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.primary,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 3,
    borderColor: '#fff',
  },
  pinDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#fff',
  },
})
