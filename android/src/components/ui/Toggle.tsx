import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, TouchableWithoutFeedback, View } from 'react-native';
import { Colors } from '../../constants/colors';
import { useAppColors } from '../../hooks/useAppColors';

interface ToggleProps {
  defaultOn?: boolean;
  value?: boolean;
  onValueChange?: (next: boolean) => void;
}

const TRACK_WIDTH = 34, TRACK_HEIGHT = 18, THUMB_SIZE = 12, THUMB_OFF = 2, THUMB_ON = 16;

export default function Toggle({ defaultOn = false, value, onValueChange }: ToggleProps) {
  const { colors } = useAppColors();
  const [inner, setInner] = useState(defaultOn);
  const on = value ?? inner;
  const translateX = useRef(new Animated.Value(on ? THUMB_ON : THUMB_OFF)).current;

  useEffect(() => {
    Animated.timing(translateX, {
      toValue: on ? THUMB_ON : THUMB_OFF, duration: 200, useNativeDriver: true,
    }).start();
  }, [on, translateX]);

  const press = () => {
    const next = !on;
    if (value === undefined) setInner(next);
    onValueChange?.(next);
  };

  return (
    <TouchableWithoutFeedback onPress={press}>
      <View style={[styles.track, {
        backgroundColor: on ? Colors.primary : colors.soft,
        borderColor: on ? Colors.primary : colors.line,
      }]}>
        <Animated.View style={[styles.thumb, {
          transform: [{ translateX }],
          backgroundColor: on ? '#FFFFFF' : colors.muted,
        }]} />
      </View>
    </TouchableWithoutFeedback>
  );
}

const styles = StyleSheet.create({
  track: { width: TRACK_WIDTH, height: TRACK_HEIGHT, borderWidth: 1, borderRadius: TRACK_HEIGHT / 2, justifyContent: 'center' },
  thumb: { width: THUMB_SIZE, height: THUMB_SIZE, borderRadius: THUMB_SIZE / 2 },
});
