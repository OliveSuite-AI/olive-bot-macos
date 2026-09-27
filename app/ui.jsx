import React, {createContext, forwardRef, useContext, useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Animated, Image, View, Text, Pressable, TextInput, ScrollView, Modal, StyleSheet, useWindowDimensions} from 'react-native';

export const palettes = {
  light: {bg: '#F6F5EE', surface: '#FFFEF9', inset: '#ECEDE2', border: '#DADCCE', text: '#252C20', muted: '#68705E', primary: '#435337', onPrimary: '#FFFFFF', accent: '#DCE5B7', success: '#496237', error: '#A13F34', warning: '#8A5B27'},
  dark: {bg: '#1B211B', surface: '#242C23', inset: '#30392B', border: '#414C39', text: '#F0F1E5', muted: '#B0BAA3', primary: '#CDDAA9', onPrimary: '#222C1B', accent: '#37482C', success: '#BCD49D', error: '#F2A69A', warning: '#E0C18B'},
};
export const Theme = createContext(palettes.light);
export const useTheme = () => useContext(Theme);
export const fonts = {body: 'Inter-Regular', editorial: 'Fraunces-Regular', mono: 'JetBrainsMono-Regular'};
const turtleIcon = require('../PocketPal/Assets/PocketPal-Turtle.png');
export const palThemes = [
  {name: 'Meadow', colors: ['#E7F0D8', '#6F8F4B']},
  {name: 'Clay', colors: ['#F2E3D5', '#B96D4C']},
  {name: 'Ocean', colors: ['#DCECF0', '#3D7F92']},
  {name: 'Lavender', colors: ['#EAE4F4', '#8068A8']},
  {name: 'Ember', colors: ['#F4DFD1', '#B04D3D']},
  {name: 'Midnight', colors: ['#253449', '#8FB8D8']},
];
const hex = value => /^#[0-9a-f]{6}$/i.test(value || '') ? value : null;
export const palColors = value => {
  let colors = value;
  if (typeof colors === 'string') { try { colors = JSON.parse(colors); } catch { colors = null; } }
  if (!Array.isArray(colors) || colors.length < 2 || !hex(colors[0]) || !hex(colors[1])) return null;
  return {background: colors[0], accent: colors[1]};
};
const channel = value => { const n = parseInt(value, 16) / 255; return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; };
const rgb = value => { const normalized = hex(value)?.slice(1); return normalized ? [0, 2, 4].map(index => parseInt(normalized.slice(index, index + 2), 16)) : null; };
const mix = (first, second, amount) => {
  const a = rgb(first); const b = rgb(second); if (!a || !b) return first;
  return `#${a.map((value, index) => Math.round(value * (1 - amount) + b[index] * amount).toString(16).padStart(2, '0')).join('')}`;
};
export const foregroundFor = color => {
  const value = hex(color)?.slice(1); if (!value) return '#252C20';
  const luminance = 0.2126 * channel(value.slice(0, 2)) + 0.7152 * channel(value.slice(2, 4)) + 0.0722 * channel(value.slice(4, 6));
  const contrast = foreground => { const foregroundRgb = rgb(foreground); const foregroundLuminance = 0.2126 * channel(foregroundRgb[0].toString(16).padStart(2, '0')) + 0.7152 * channel(foregroundRgb[1].toString(16).padStart(2, '0')) + 0.0722 * channel(foregroundRgb[2].toString(16).padStart(2, '0')); const lighter = Math.max(luminance, foregroundLuminance); const darker = Math.min(luminance, foregroundLuminance); return (lighter + 0.05) / (darker + 0.05); };
  return contrast('#FFFFFF') >= contrast('#252C20') ? '#FFFFFF' : '#252C20';
};
// Keep themed secondary/source text at the same guaranteed contrast threshold;
// callers can still size it down to convey hierarchy without reducing legibility.
export const mutedForegroundFor = color => foregroundFor(color);
export const palTheme = (pal, palette = palettes.light) => {
  const colors = palColors(pal?.color); if (!colors) return null;
  const dark = palette?.bg === palettes.dark.bg;
  return dark ? {background: mix(colors.background, palette.surface, 0.76), accent: mix(colors.accent, palette.surface, 0.35)} : colors;
};
export const prettyName = (name = '') => name.split('/').pop().replace(/^[a-f0-9-]{36}-/i, '');
export const size = bytes => `${((Number(bytes) || 0) / 1024 ** 3).toFixed(2)} GB`;
export const layout = StyleSheet.create({
  fill: {flex: 1, minWidth: 0, minHeight: 0}, row: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10},
  spread: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16},
  stack: {gap: 16}, columns: {flexDirection: 'row', alignItems: 'stretch', gap: 18},
});

export function Copy({children, muted, title, large, mono, style, ...props}) {
  const c = useTheme();
  return <Text {...props} style={[{fontFamily: mono ? fonts.mono : fonts.body, fontSize: large ? 34 : title ? 19 : 13, lineHeight: large ? 42 : title ? 26 : 20, fontWeight: title ? '600' : '400', color: muted ? c.muted : c.text}, style]}>{children}</Text>;
}
export function Icon({name, color, dimension = 16}) {
  const c = useTheme(); const tone = color || c.text; const stroke = Math.max(1, dimension / 8);
  if (name === 'pause') return <View style={{width: dimension, height: dimension, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Math.max(2, dimension / 5)}}><View style={{width: stroke * 2, height: dimension * 0.62, borderRadius: stroke, backgroundColor: tone}}/><View style={{width: stroke * 2, height: dimension * 0.62, borderRadius: stroke, backgroundColor: tone}}/></View>;
  if (name === 'play') return <View style={{width: 0, height: 0, marginLeft: dimension * 0.12, borderTopWidth: dimension * 0.36, borderBottomWidth: dimension * 0.36, borderLeftWidth: dimension * 0.58, borderTopColor: 'transparent', borderBottomColor: 'transparent', borderLeftColor: tone}}/>;
  if (name === 'stop') return <View style={{width: dimension * 0.52, height: dimension * 0.52, borderRadius: stroke, backgroundColor: tone}}/>;
  if (name === 'send') return <View style={{width: 0, height: 0, borderTopWidth: dimension * 0.35, borderBottomWidth: dimension * 0.35, borderLeftWidth: dimension * 0.72, borderTopColor: 'transparent', borderBottomColor: 'transparent', borderLeftColor: tone}}/>;
  if (name === 'copy') return <View style={{width: dimension * 0.66, height: dimension * 0.72, borderWidth: stroke, borderColor: tone, borderRadius: stroke * 1.5, marginLeft: dimension * 0.16, marginTop: dimension * 0.14}}><View style={{position: 'absolute', left: -dimension * 0.2, top: -dimension * 0.2, width: dimension * 0.66, height: dimension * 0.72, borderWidth: stroke, borderColor: tone, borderRadius: stroke * 1.5, backgroundColor: 'transparent'}}/></View>;
  if (name === 'mic') return <View style={{width: dimension * 0.54, height: dimension * 0.72, borderWidth: stroke, borderColor: tone, borderRadius: dimension * 0.28, alignItems: 'center', justifyContent: 'flex-end', marginBottom: dimension * 0.18}}><View style={{position: 'absolute', bottom: -dimension * 0.28, width: dimension * 0.72, height: dimension * 0.4, borderBottomWidth: stroke, borderLeftWidth: stroke, borderRightWidth: stroke, borderColor: tone, borderBottomLeftRadius: dimension * 0.36, borderBottomRightRadius: dimension * 0.36}}/><View style={{position: 'absolute', bottom: -dimension * 0.47, width: stroke, height: dimension * 0.2, backgroundColor: tone}}/></View>;
  return <View style={{width: dimension, height: dimension}}/>;
}
export function Button({children, icon, iconOnly = false, compact = false, onPress, disabled = false, selected = false, primary = false, danger = false, quiet = false, style, accessibilityLabel, accessibilityRole = 'button', accessibilityState, accessibilityHint, onError, rethrow = false, foregroundColor}) {
  const c = useTheme(); const [focused, focus] = useState(false); const [hovered, hover] = useState(false); const [working, work] = useState(false);
  const blocked = disabled || working;
  const label = accessibilityLabel || (iconOnly ? 'Button' : String(children));
  const renderedBackground = style?.backgroundColor || (primary ? c.primary : selected ? c.accent : c.surface);
  const textColor = foregroundColor || (primary ? c.onPrimary : selected ? foregroundFor(renderedBackground) : danger ? c.error : c.text);
  return <Pressable accessibilityRole={accessibilityRole} accessibilityLabel={label} accessibilityHint={accessibilityHint} accessibilityState={{disabled: blocked, selected, busy: working, ...accessibilityState}}
    focusable={!blocked} disabled={blocked} onFocus={() => focus(true)} onBlur={() => focus(false)} onHoverIn={() => hover(true)} onHoverOut={() => hover(false)}
    onPress={async () => { if (working) return; work(true); try { await onPress?.(); } catch (error) { onError?.(error); if (rethrow) throw error; } finally { work(false); } }}
    style={({pressed}) => [{minHeight: compact ? 32 : 40, minWidth: iconOnly ? (compact ? 32 : 40) : undefined, paddingVertical: compact ? 5 : 9, paddingHorizontal: iconOnly ? 0 : compact ? 10 : 13, borderRadius: compact ? 8 : 9, borderWidth: 1, justifyContent: 'center', backgroundColor: primary ? c.primary : selected ? c.accent : pressed || hovered ? c.inset : quiet ? 'transparent' : c.surface, borderColor: focused ? c.primary : danger && !quiet ? c.error : primary || selected || quiet ? 'transparent' : c.border, opacity: blocked ? 0.45 : 1}, style]}>
    <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: icon && !iconOnly ? 8 : 0}}>{icon}{!iconOnly && <Copy style={{color: textColor, fontSize: compact ? 11 : 12, fontWeight: selected || primary ? '600' : '500'}}>{children}</Copy>}</View>
  </Pressable>;
}
export const Field = forwardRef(function Field({label, value, multiline = false, style, inputRef, ...props}, ref) {
  const c = useTheme(); const [focused, focus] = useState(false);
  return <View style={{gap: 7, flexShrink: 1}}><Copy style={{fontSize: 12, fontWeight: '500'}}>{label}</Copy>
    <TextInput {...props} ref={inputRef || ref} accessibilityLabel={label} value={String(value ?? '')} multiline={multiline} onFocus={() => focus(true)} onBlur={() => focus(false)} placeholderTextColor={c.muted}
      style={[{fontFamily: fonts.body, fontSize: 14, lineHeight: 22, minHeight: multiline ? 125 : 40, padding: 12, borderWidth: 1, borderRadius: 9, color: c.text, backgroundColor: c.bg, borderColor: focused ? c.primary : c.border}, style]}/>
  </View>;
});
export function Panel({children, style, tint = false, ...props}) { const c = useTheme(); return <View {...props} style={[{padding: 22, gap: 16, borderRadius: 16, borderWidth: 1, borderColor: c.border, backgroundColor: tint ? c.inset : c.surface}, style]}>{children}</View>; }
export function Page({children, title, subtitle, action}) {
  return <ScrollView style={layout.fill} contentContainerStyle={{padding: 28, paddingBottom: 40, gap: 24, width: '100%', maxWidth: 1180, alignSelf: 'center'}}>
    <View style={[layout.spread, {flexWrap: 'wrap'}]}><View style={{flex: 1, minWidth: 220, gap: 4}}><Copy large>{title}</Copy><Copy muted>{subtitle}</Copy></View>{action}</View>{children}
  </ScrollView>;
}
export function Columns({children}) { const {width} = useWindowDimensions(); return <View style={[layout.columns, width < 1080 && {flexDirection: 'column'}]}>{children}</View>; }
export function Status({state, label}) {
  const c = useTheme(); const active = ['ready', 'connected', 'complete'].includes(state); const failure = ['error', 'failed'].includes(state); const tone = failure ? c.error : active ? c.success : ['downloading', 'starting', 'paused'].includes(state) ? c.warning : c.muted;
  const displayLabel = label || ({not_configured: 'Not configured', downloading: 'Downloading', starting: 'Starting', ready: 'Ready', stopped: 'Stopped', connected: 'Connected', complete: 'Complete', failed: 'Failed', paused: 'Paused'}[state] || state);
  return <View accessibilityRole="text" accessibilityLabel={`${displayLabel} status`} style={{alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 4, paddingHorizontal: 8, borderRadius: 999, borderWidth: 1, borderColor: failure ? c.error : c.border, backgroundColor: active ? c.accent : c.inset}}><View style={{width: 7, height: 7, borderRadius: 4, backgroundColor: tone}}/><Copy style={{fontSize: 11, lineHeight: 16, fontWeight: '500', color: failure ? c.error : c.text}}>{displayLabel}</Copy></View>;
}
export function ProgressBar({value = 0, progress, state = 'determinate', indeterminate = false, status, label = 'Progress', showValue = false, accessibilityLabel, accessibilityValue, style}) {
  const c = useTheme(); const resolvedState = state !== 'determinate' ? state : status === 'complete' ? 'complete' : status === 'failed' ? 'failed' : indeterminate ? 'indeterminate' : state;
  const failed = resolvedState === 'failed'; const complete = resolvedState === 'complete'; const isIndeterminate = resolvedState === 'indeterminate';
  const amount = Math.max(0, Math.min(1, Number(progress ?? value) || 0)); const width = complete ? 1 : amount; const tone = failed ? c.error : complete ? c.success : c.primary;
  const valueLabel = isIndeterminate ? 'In progress' : failed ? 'Failed' : complete ? 'Complete' : `${Math.round(amount * 100)}%`;
  const defaultAccessibilityValue = isIndeterminate ? {text: valueLabel} : {min: 0, max: 1, now: width, text: valueLabel};
  return <View accessibilityRole="progressbar" accessibilityLabel={accessibilityLabel || label} accessibilityValue={accessibilityValue || defaultAccessibilityValue} style={[{gap: 6}, style]}>
    <View style={{height: 7, borderRadius: 4, overflow: 'hidden', backgroundColor: c.inset, borderWidth: 1, borderColor: c.border}}>
      {isIndeterminate ? <View style={{height: '100%', width: '36%', alignSelf: 'center', borderRadius: 3, backgroundColor: tone}}/> : <View style={{height: '100%', width: `${Math.round(width * 100)}%`, borderRadius: 3, backgroundColor: tone}}/>}
    </View>
    {showValue && <View style={layout.spread}><Copy muted style={{fontSize: 11}}>{label}</Copy><Copy style={{fontSize: 11, color: tone, fontWeight: '600'}}>{valueLabel}</Copy></View>}
  </View>;
}
export function useReducedMotion() {
  const [reduced, set] = useState(true);
  useEffect(() => { let alive = true; AccessibilityInfo.isReduceMotionEnabled().then(value => {if (alive) set(value);}).catch(() => {}); const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', set); return () => {alive = false; sub.remove();}; }, []);
  return reduced;
}
export function Entrance({children, identity, style}) {
  const value = useRef(new Animated.Value(1)).current; const reduced = useReducedMotion();
  useEffect(() => { value.setValue(reduced ? 1 : 0); const animation = Animated.timing(value, {toValue: 1, duration: reduced ? 0 : 200, useNativeDriver: true}); animation.start(); return () => animation.stop(); }, [identity, reduced, value]);
  return <Animated.View style={[style, {opacity: value, transform: [{translateY: value.interpolate({inputRange: [0, 1], outputRange: [6, 0]})}]}]}>{children}</Animated.View>;
}
export function Disclosure({title, subtitle, children, initial = false}) {
  const [open, set] = useState(initial); const [focused, focus] = useState(false); const c = useTheme();
  return <View style={{borderWidth: 1, borderColor: c.border, borderRadius: 14, overflow: 'hidden', backgroundColor: c.surface}}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded: open}} accessibilityLabel={title} focusable onFocus={() => focus(true)} onBlur={() => focus(false)} onPress={() => set(!open)} style={({pressed}) => ({padding: 20, backgroundColor: pressed ? c.inset : c.surface, borderWidth: focused ? 2 : 0, borderColor: focused ? c.primary : 'transparent'})}>
      <View style={layout.spread}><View style={{flex: 1, gap: 3}}><Copy title>{title}</Copy>{subtitle && <Copy muted>{subtitle}</Copy>}</View><Copy title>{open ? '−' : '+'}</Copy></View>
    </Pressable>{open && <Entrance identity={title} style={{padding: 20, paddingTop: 0, gap: 16}}>{children}</Entrance>}
  </View>;
}
export function Confirm({title, description = 'This permanently removes the selected item from this Mac.', action, close, onError, actionLabel = 'Delete'}) {
  const c = useTheme(); const [working, set] = useState(false); const [error, setError] = useState('');
  return <Modal transparent visible onRequestClose={() => {if (!working) close();}}><View style={{flex: 1, padding: 28, backgroundColor: '#10190EB3', alignItems: 'center', justifyContent: 'center'}}><Panel style={{width: '100%', maxWidth: 440}}>
    <Copy title>{title}</Copy><Copy muted>{description}</Copy>{!!error && <Copy accessibilityRole="alert" style={{color: c.error}}>{error}</Copy>}<View style={[layout.row, {justifyContent: 'flex-end'}]}><Button disabled={working} onPress={close}>Cancel</Button><Button danger disabled={working} onPress={async () => {set(true); setError(''); try {await action(); close();} catch (reason) {const message = reason?.message || String(reason); setError(message); onError?.(reason);} finally {set(false);}}}>{working ? `${actionLabel}…` : actionLabel}</Button></View>
  </Panel></View></Modal>;
}

export function OliveMark({small = false}) {
  const dimension = small ? 34 : 108;
  return <Image accessibilityIgnoresInvertColors accessibilityLabel="Olive turtle logo" source={turtleIcon} style={{width: dimension, height: dimension, borderRadius: small ? 10 : 26}} resizeMode="cover"/>;
}
