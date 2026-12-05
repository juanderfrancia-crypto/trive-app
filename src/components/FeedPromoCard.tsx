import React from 'react'
import { View, TouchableOpacity, StyleSheet } from 'react-native'
import { Text } from './AppText'
import Icon, { type IconName } from './Icon'
import { COLORS, SPACING, RADIUS, TYPOGRAPHY } from '../theme/theme'

type FeedPromoCardVariant = 'info' | 'action'

type FeedPromoCardProps = {
  variant: FeedPromoCardVariant
  icon: IconName
  title: string
  subtitle: string
  ctaLabel: string
  onPress: () => void
  children?: React.ReactNode
}

// Tarjeta inline insertada en un feed que el usuario ya está mirando (Inicio
// del conductor, búsqueda del pasajero) -- dirige comportamiento dentro del
// producto (referidos, verificación, saldo, descubrimiento), nunca ofertas:
// Trive no vende ni da descuentos. Dos acentos nada más, reusando la paleta
// semántica que ya existe en toda la app, nunca un color nuevo por tarjeta:
// 'info' (azul de marca, buena noticia o alternativa sin presión) y 'action'
// (ámbar, algo necesita tu atención ahora). Ver artifact de diseño aprobado:
// https://claude.ai/artifact/GMFa2fXN2fmeAMB4UTRkL6
export default function FeedPromoCard({ variant, icon, title, subtitle, ctaLabel, onPress, children }: FeedPromoCardProps) {
  const tint = variant === 'action' ? COLORS.warningLight : COLORS.primaryTint
  const accent = variant === 'action' ? COLORS.warningDark : COLORS.primary

  return (
    <View style={[styles.card, { backgroundColor: tint }]}>
      <View style={styles.row}>
        <View style={styles.iconWrap}>
          <Icon name={icon} size={20} color={accent} />
        </View>
        <View style={styles.texts}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>{subtitle}</Text>
        </View>
      </View>
      {children}
      <TouchableOpacity onPress={onPress} activeOpacity={0.7} style={styles.ctaBtn}>
        <Text style={[styles.cta, { color: accent }]}>{ctaLabel} ›</Text>
      </TouchableOpacity>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: RADIUS.lg, padding: SPACING.lg, gap: SPACING.md },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACING.md },
  iconWrap: { width: 40, height: 40, borderRadius: RADIUS.md, backgroundColor: COLORS.white, alignItems: 'center', justifyContent: 'center' },
  texts: { flex: 1, minWidth: 0 },
  title: { ...TYPOGRAPHY.bodyMedium, fontWeight: TYPOGRAPHY.weight.extrabold, color: COLORS.textPrimary },
  subtitle: { ...TYPOGRAPHY.bodySmall, color: COLORS.textSecondary, marginTop: 3, lineHeight: 18 },
  ctaBtn: { alignSelf: 'flex-start' },
  cta: { ...TYPOGRAPHY.bodySmall, fontWeight: TYPOGRAPHY.weight.bold },
})
