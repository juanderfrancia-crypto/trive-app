import React, { useState, useCallback } from 'react'
import { View, TextInput, TouchableOpacity, ScrollView, StyleSheet, ActivityIndicator } from 'react-native'
import { Text } from './AppText'
import { COLORS, TYPOGRAPHY, SPACING, RADIUS } from '../theme/theme'
import Icon from './Icon'

interface QuickMessageInputProps {
  onSendMessage: (message: string) => Promise<void>
  disabled?: boolean
  placeholder?: string
  /** Frases de un toque, pensadas para quien va manejando y no puede escribir. */
  isDriver?: boolean
}

const DRIVER_QUICK_PHRASES = [
  'Ya salgo 🚗',
  'Estoy a 5 min',
  'Llegué, te espero',
  'Hay tráfico, un poco más',
  'Avísame cuando estés listo',
]

const PASSENGER_QUICK_PHRASES = [
  'Ya estoy en el punto',
  '¿Cuánto falta?',
  'Voy llegando',
  'Un momento, por favor',
  'Gracias',
]

/**
 * Input simple para enviar mensajes rápidos
 * Solo texto, sin attachments ni botones extras
 */
export const QuickMessageInput = React.memo(
  ({ onSendMessage, disabled = false, placeholder = 'Escribe un mensaje...', isDriver = false }: QuickMessageInputProps) => {
    const [message, setMessage] = useState('')
    const [sending, setSending] = useState(false)

    const sendText = useCallback(async (text: string) => {
      if (!text.trim() || sending || disabled) return

      try {
        setSending(true)
        await onSendMessage(text.trim())
        setMessage('')
      } catch (err) {
        console.error('Error sending message:', err)
        // El error se maneja en el componente padre
      } finally {
        setSending(false)
      }
    }, [sending, disabled, onSendMessage])

    const handleSend = useCallback(() => sendText(message), [sendText, message])

    const canSend = message.trim().length > 0 && !sending && !disabled
    const quickPhrases = isDriver ? DRIVER_QUICK_PHRASES : PASSENGER_QUICK_PHRASES

    return (
      <View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.quickPhrasesRow}
          contentContainerStyle={styles.quickPhrasesContent}
          keyboardShouldPersistTaps="handled"
        >
          {quickPhrases.map((phrase) => (
            <TouchableOpacity
              key={phrase}
              style={[styles.quickPhraseChip, (disabled || sending) && styles.quickPhraseChipDisabled]}
              onPress={() => sendText(phrase)}
              disabled={disabled || sending}
              activeOpacity={0.7}
            >
              <Text style={styles.quickPhraseText}>{phrase}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <View style={styles.container}>
          <TextInput
            style={[
              styles.input,
              disabled && styles.inputDisabled,
            ]}
            placeholder={placeholder}
            placeholderTextColor={COLORS.textTertiary}
            value={message}
            onChangeText={setMessage}
            multiline
            maxLength={500}
            editable={!disabled && !sending}
            blurOnSubmit={false}
          />

          <TouchableOpacity
            style={[
              styles.sendButton,
              !canSend && styles.sendButtonDisabled,
            ]}
            onPress={handleSend}
            disabled={!canSend}
            activeOpacity={0.7}
          >
            {sending ? (
              <ActivityIndicator size="small" color={COLORS.white} />
            ) : (
              <Icon name="Send" size={18} color={canSend ? COLORS.white : COLORS.textTertiary} />
            )}
          </TouchableOpacity>
        </View>
      </View>
    )
  }
)

QuickMessageInput.displayName = 'QuickMessageInput'

const styles = StyleSheet.create({
  quickPhrasesRow: {
    backgroundColor: COLORS.background,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  quickPhrasesContent: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    gap: SPACING.sm,
  },
  quickPhraseChip: {
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.full,
    paddingHorizontal: SPACING.md,
    paddingVertical: 7,
  },
  quickPhraseChipDisabled: {
    opacity: 0.5,
  },
  quickPhraseText: {
    fontSize: 13,
    fontWeight: '600' as const,
    color: COLORS.textPrimary,
  },
  container: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    gap: SPACING.sm,
    backgroundColor: COLORS.background,
  },
  input: {
    flex: 1,
    ...TYPOGRAPHY.body,
    color: COLORS.textPrimary,
    backgroundColor: COLORS.surfaceAlt,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    maxHeight: 100,
    minHeight: 40,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  inputDisabled: {
    backgroundColor: COLORS.borderLight,
    color: COLORS.textTertiary,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.full,
    backgroundColor: COLORS.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendButtonDisabled: {
    backgroundColor: COLORS.borderLight,
  },
})
