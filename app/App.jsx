import React, {useEffect, useRef, useState} from 'react';
import {Animated, View, ScrollView, TextInput, ActivityIndicator, Pressable, useColorScheme, useWindowDimensions} from 'react-native';
import {observer} from 'mobx-react-lite';
import {store, platform} from './DesktopStore';
import {Theme, palettes, useTheme, Copy, Button as BaseButton, Icon, Panel, Status, Entrance, OliveMark, Confirm, fonts, layout, size, useReducedMotion, palTheme, foregroundFor, mutedForegroundFor} from './ui';
import {Models, Pals, StudyPal, Settings, Benchmarks} from './screens';

const Button = props => <BaseButton onError={store.report} {...props}/>;
function Sources({metadata, color}) {
  const c = useTheme();
  let rag;
  try { rag = (typeof metadata === 'string' ? JSON.parse(metadata) : metadata)?.rag; } catch { return null; }
  if (!rag) return null;
  const outcome = rag.outcome || (rag.matches?.length ? 'matched' : rag.candidateCount === 0 ? 'abstained' : null);
  const outcomeLabel = outcome === 'abstained' ? 'No matching evidence — Olive did not generate an answer.'
    : outcome === 'unavailable' ? 'Knowledge is not ready — add or rebuild this Pal’s knowledge before asking.'
      : outcome === 'error' ? 'Knowledge search failed — no answer was generated.' : null;
  return <View style={{gap: 5}}>
    {outcomeLabel && <Copy accessibilityRole="text" style={{fontSize: 12, fontWeight: '600', color: mutedForegroundFor(color)}}>{outcomeLabel}</Copy>}
    {rag.synthetic && <Copy style={{fontSize: 11, color: mutedForegroundFor(color)}}>Synthetic test data — not a real weather bulletin.</Copy>}
    {(rag.matches || []).map((source, index) => <View key={source.chunkId || index} style={{gap: 4, padding: 10, borderRadius: 9, borderWidth: 1, borderColor: c.border}}>
      <Copy selectable style={{fontSize: 11, fontWeight: '600', color: mutedForegroundFor(color)}}>[{index + 1}] {source.sourceLabel || source.sourceName || source.chunkId}{source.page != null ? ` · page ${source.page}` : ''}{source.date_range ? ` · ${source.date_range}` : ''}</Copy>
      {!!(source.text || source.excerpt) && <Copy selectable style={{fontSize: 12, lineHeight: 18, color: mutedForegroundFor(color)}}>{String(source.excerpt || source.text).slice(0, 600)}{String(source.excerpt || source.text).length > 600 ? '…' : ''}</Copy>}
    </View>)}
  </View>;
}
const locked = () => store.sending || store.generating || store.recordingStarting || store.recording || store.transcribing;
const messageMetadata = value => {
  if (value && typeof value === 'object') return value;
  try { return typeof value === 'string' ? JSON.parse(value) : {}; } catch { return {}; }
};

function TrashIcon({color, dimension = 16}) {
  const stroke = Math.max(1, dimension / 8);
  return <View accessibilityElementsHidden style={{width: dimension, height: dimension, alignItems: 'center', justifyContent: 'center', gap: 2}}>
    <View style={{width: dimension * 0.62, height: stroke, borderRadius: stroke, backgroundColor: color}}/>
    <View style={{width: dimension * 0.48, height: dimension * 0.58, borderWidth: stroke, borderTopWidth: 0, borderColor: color, borderBottomLeftRadius: stroke, borderBottomRightRadius: stroke}}/>
  </View>;
}

function SessionRow({session, onDelete}) {
  const c = useTheme(); const [hovered, hover] = useState(false); const [focused, focus] = useState(false); const active = store.activeSession?.id === session.id; const showDelete = active || hovered || focused;
  return <View onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)} style={{minHeight: 40, flexDirection: 'row', alignItems: 'stretch', gap: 3}}>
    <View style={{flex: 1, minWidth: 0}}><Button quiet disabled={locked()} selected={active} onPress={() => store.selectSession(session)} accessibilityLabel={`Open conversation ${session.title}`} style={{minHeight: 40, justifyContent: 'flex-start'}}>{session.title}</Button></View>
    <Pressable accessibilityRole="button" accessibilityLabel={`Delete conversation ${session.title}`} accessibilityHint="Asks for confirmation before permanently deleting this conversation" accessibilityState={{disabled: !!locked()}} focusable={!locked()} disabled={locked()} onFocus={() => focus(true)} onBlur={() => focus(false)} onPress={() => onDelete(session)} style={({pressed}) => ({width: 40, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 9, borderWidth: 1, borderColor: focused ? c.primary : c.error, backgroundColor: pressed ? c.error : hovered ? c.surface : 'transparent', opacity: pressed ? 0.7 : showDelete ? 1 : 0})}>
      {({pressed}) => <TrashIcon color={pressed ? c.onPrimary : c.error}/>}
    </Pressable>
  </View>;
}

const waveformHeights = [9, 16, 25, 13, 31, 20, 38, 17, 28, 45, 22, 34, 15, 27, 39, 18, 30, 12, 24, 17, 10];
const formatTime = value => { const seconds = Math.max(0, Math.round(Number(value) || 0)); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; };

function AudioWaveform({playing, paused, meter}) {
  const c = useTheme(); const reduced = useReducedMotion(); const values = useRef(waveformHeights.map(() => new Animated.Value(paused ? 0.42 : 0.22))).current;
  useEffect(() => {
    const animations = values.map((value, index) => {
      value.stopAnimation();
      if (reduced || !playing) { value.setValue(paused ? 0.42 : 0.22); return null; }
      const variation = 0.76 + ((index * 17) % 7) / 20;
      const animation = Animated.loop(Animated.sequence([
        Animated.timing(value, {toValue: Math.min(1, variation), duration: 240 + (index % 4) * 65, useNativeDriver: true}),
        Animated.timing(value, {toValue: 0.2 + (index % 3) * 0.08, duration: 280 + (index % 5) * 55, useNativeDriver: true}),
      ]));
      animation.start(); return animation;
    });
    return () => animations.forEach(animation => animation?.stop());
  }, [paused, playing, reduced, values]);
  const meterOpacity = typeof meter === 'number' ? Math.max(0.55, Math.min(1, (meter + 64) / 64)) : 0.82;
  return <View accessibilityLabel={playing ? 'Audio waveform is active' : paused ? 'Audio waveform is paused' : 'Audio waveform'} style={{height: 48, flex: 1, minWidth: 150, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3}}>
    {waveformHeights.map((height, index) => <Animated.View key={`${height}-${index}`} style={{width: 3, height, borderRadius: 3, backgroundColor: c.primary, opacity: playing ? meterOpacity : 0.45, transform: [{scaleY: values[index]}]}}/>)}
  </View>;
}

const SpeakingCard = observer(() => {
  const c = useTheme(); const phase = store.speechPhase || (store.speaking ? 'playing' : 'idle'); const playing = phase === 'playing'; const paused = phase === 'paused'; const preparing = phase === 'preparing' || phase === 'segmentComplete';
  const duration = Number(store.speechDuration) || 0; const current = Math.min(Number(store.speechCurrentTime) || 0, duration || Number.MAX_SAFE_INTEGER); const progress = duration > 0 ? Math.max(0, Math.min(1, current / duration)) : 0;
  const segment = store.speechSegment || {}; const segmentLabel = segment.index != null && segment.count ? `Part ${Number(segment.index) + 1} of ${segment.count}` : preparing ? 'Preparing local voice' : 'Local voice · Olive';
  return <View accessibilityRole="progressbar" accessibilityLabel="Olive voice playback" accessibilityValue={duration > 0 ? {min: 0, max: duration, now: current} : undefined} style={{width: '100%', maxWidth: 800, alignSelf: 'center', padding: 18, borderRadius: 18, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, gap: 14}}>
    <View style={[layout.spread, {alignItems: 'center'}]}>
      <View style={[layout.row, {flex: 1, flexWrap: 'nowrap'}]}>
        <Button primary iconOnly accessibilityLabel={paused ? 'Resume speaking' : store.speechPauseSupported ? 'Pause speaking' : 'Pause unavailable'} disabled={preparing || !store.speechPauseSupported} onPress={paused ? store.resumeSpeech : store.pauseSpeech} style={{width: 42, height: 42, minHeight: 42, padding: 0, borderRadius: 21}} icon={<Icon name={paused ? 'play' : 'pause'} color={c.onPrimary} dimension={17}/>}/>
        <AudioWaveform playing={playing} paused={paused} meter={store.speechMeter}/>
        <View style={{minWidth: 132, gap: 2}}><Copy style={{fontWeight: '600'}}>{paused ? 'Voice paused' : preparing ? 'Preparing Olive' : 'Speaking with Olive'}</Copy><Copy muted style={{fontSize: 11}}>{segmentLabel}</Copy></View>
      </View>
      <Copy mono muted style={{fontSize: 11}}>{duration > 0 ? `${formatTime(current)} / ${formatTime(duration)}` : '— / —'}</Copy>
    </View>
    <View style={[layout.spread, {gap: 12}]}><View accessibilityElementsHidden style={{height: 4, flex: 1, borderRadius: 2, overflow: 'hidden', backgroundColor: c.inset}}><View style={{height: '100%', width: `${Math.round(progress * 100)}%`, backgroundColor: c.primary}}/></View><Button quiet icon={<Icon name="stop" color={c.error} dimension={15}/>} accessibilityLabel="Stop speaking" onPress={store.stopSpeech}>Stop</Button></View>
  </View>;
});

const Sidebar = observer(() => {
  const c = useTheme(); const [query, setQuery] = useState(''); const [confirm, setConfirm] = useState(null);
  return <View style={{width: 224, padding: 18, backgroundColor: c.inset, borderRightWidth: 1, borderColor: c.border, gap: 20}}>
    <View style={[layout.row, {paddingVertical: 10}]}><OliveMark small/><View><Copy title style={{fontSize: 18}}>Olive</Copy><Copy muted style={{fontSize: 10}}>A little closer to your ideas.</Copy></View></View>
    <Button primary disabled={locked()} onPress={store.newChat}>+  New conversation</Button>
    <View style={{gap: 5}}>{[['Chat', 'Conversations'], ['Models', 'Local AI'], ['Pals', 'Your Pals'], ['StudyPal', 'StudyPal']].map(([route, label]) => <Button key={route} quiet selected={store.route === route} disabled={locked()} onPress={() => store.navigate(route)} style={{minHeight: 39}}>{label}</Button>)}</View>
    <View style={[layout.fill, {gap: 10}]}><Copy muted style={{fontSize: 11, fontWeight: '600'}}>Recent conversations</Copy>
      {!!store.sessions.length && <TextInput accessibilityLabel="Search conversations" placeholder="Search conversations…" placeholderTextColor={c.muted} value={query} onChangeText={setQuery} style={{fontFamily: fonts.body, fontSize: 12, padding: 9, color: c.text, backgroundColor: c.surface, borderRadius: 7}}/>}
      <ScrollView style={layout.fill} contentContainerStyle={{gap: 5}}>
        {store.sessions.filter(session => session.title.toLowerCase().includes(query.toLowerCase())).map(session => <SessionRow key={session.id} session={session} onDelete={setConfirm}/>)}
        {!store.sessions.length && <Copy muted style={{fontSize: 12, paddingTop: 2}}>Your next good idea starts here.</Copy>}
        {!!store.sessions.length && !store.sessions.some(session => session.title.toLowerCase().includes(query.toLowerCase())) && <Copy muted>No matching conversations.</Copy>}
      </ScrollView>
    </View>
    <View style={{gap: 5}}>{['Benchmarks', 'Settings'].map(route => <Button key={route} quiet selected={store.route === route} disabled={locked()} onPress={() => store.navigate(route)}>{route}</Button>)}</View>
    <View style={{borderTopWidth: 1, borderColor: c.border, paddingTop: 16, gap: 6}}><Status state={store.llmState} label={store.llmServerRunning ? 'Local intelligence is ready' : 'Your Mac. Your intelligence.'}/><Copy muted mono style={{fontSize: 9}}>{store.hardware?.gpu || 'Apple Silicon'}{store.hardware ? ` · ${size(store.hardware.memory)}` : ''}</Copy></View>
    {confirm && <Confirm title="Delete this conversation?" action={() => store.deleteSession(confirm)} close={() => setConfirm(null)} onError={store.report}/>}
  </View>;
});

const Welcome = observer(({onboard = false}) => {
  const {width} = useWindowDimensions();
  return <View style={{width: '100%', maxWidth: 870, alignSelf: 'center', gap: 30, paddingVertical: 28}}>
    <View style={[layout.spread, {alignItems: 'flex-start'}]}><View style={{flex: 1, gap: 18}}><Copy muted style={{fontSize: 12}}>A quieter kind of intelligence.</Copy>
      <Copy style={{fontFamily: fonts.editorial, fontSize: width < 1000 ? 36 : 49, lineHeight: width < 1000 ? 44 : 58, letterSpacing: -1.4}}>Big ideas.{'\n'}Right here, on your Mac.</Copy>
      <Copy muted style={{maxWidth: 420, fontSize: 14, lineHeight: 23}}>Space to think, write, and explore. Local AI that keeps your conversations close, in the language you call home.</Copy>
      <View style={layout.row}><Button primary disabled={!!store.busy} onPress={onboard ? () => store.savePreferences({...store.preferences, onboarded: true}) : store.startAI}>{onboard ? 'Make yourself at home' : store.llmServerRunning ? 'Enable local voice' : 'Set up local AI'}</Button><Button quiet onPress={async () => {if (onboard) await store.savePreferences({...store.preferences, onboarded: true}); store.navigate('Models');}}>Explore your models ↗</Button></View>
    </View>{width >= 1080 && <View style={{paddingTop: 30, paddingRight: 12}}><OliveMark/></View>}</View>
    <View style={{flexDirection: width < 950 ? 'column' : 'row', gap: 12}}>
      {[['Think freely', 'Chat with a model that lives on your Mac.', 'Models', store.llmState], ['Speak naturally', 'English, Odia, and your own voice.', 'Settings', store.ttsState], ['Make it yours', 'Give a Pal a purpose and a point of view.', 'Pals', null]].map(([title, description, route, state]) => <Panel key={title} style={{flex: 1, padding: 18, gap: 9}}><Copy title style={{fontSize: 15}}>{title}</Copy><Copy muted style={{fontSize: 12}}>{description}</Copy>{state && <Status state={state}/>}<Button quiet onPress={async () => {if (onboard) await store.savePreferences({...store.preferences, onboarded: true}); store.navigate(route);}}>{route === 'Models' ? 'Model library ↗' : route === 'Settings' ? 'Voice settings ↗' : 'Meet your Pals ↗'}</Button></Panel>)}
    </View>
  </View>;
});

const Chat = observer(() => {
  const c = useTheme(); const [draft, setDraft] = useState(''); const [sending, setSending] = useState(false); const [focused, setFocused] = useState(false); const scroll = useRef(null); const follow = useRef(true); const [showLatest, setShowLatest] = useState(false);
  const inputLocked = sending || locked();
  const selectedPal = store.pals.find(pal => pal.id === store.selectedPal);
  const isStudyPal = !!selectedPal && (() => {let capabilities = selectedPal.capabilities; if (typeof capabilities === 'string') {try {capabilities = JSON.parse(capabilities);} catch {capabilities = null;}} return !!(capabilities?.studyPal || capabilities?.study_pal || capabilities?.builtin === 'studypal');})();
  const selectedKnowledge = isStudyPal ? store.studyPalManifests[store.studyPalSubject] : store.knowledge[store.selectedPal];
  const send = async () => {if (!draft.trim() || inputLocked || store.busy) return; setSending(true); const text = draft; try {await store.send(text); setDraft('');} finally {setSending(false);}};
  const record = async () => {if (store.recording) {const text = await store.stopRecording(); if (text) setDraft(current => current ? `${current} ${text}` : text);} else await store.startRecording();};
  useEffect(() => {follow.current = true; setShowLatest(false);}, [store.activeSession?.id]);
  const stateLabel = store.speechPhase === 'paused' ? 'Voice paused. Resume whenever you are ready.' : store.speaking ? 'Speaking with Olive…' : store.transcribing ? 'Transcribing on your Mac…' : store.recordingStarting ? 'Opening microphone…' : store.recording ? 'Listening. Stop when you are ready.' : store.generating ? 'Thinking locally…' : sending ? 'Preparing your conversation…' : store.selectedPal && !selectedKnowledge ? 'Knowledge is not ready for this Pal. Add its knowledge before asking grounded questions.' : store.llmServerRunning ? 'Ready when you are.' : 'Your first message starts the local model.';
  return <View style={layout.fill}>
    <View style={{padding: 24, paddingBottom: 16, borderBottomWidth: 1, borderColor: c.border, gap: 12, backgroundColor: c.bg}}><View style={layout.spread}><View style={layout.fill}><Copy title numberOfLines={1}>{store.activeSession?.title || 'A fresh thought'}</Copy><Copy muted style={{fontSize: 11}}>Private by design. Powered by your Mac.</Copy></View><Button quiet accessibilityLabel="Export conversation" disabled={!store.messages.length} onPress={store.exportChat}>Export ↗</Button></View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={layout.row}><Copy muted style={{fontSize: 11}}>Thinking with</Copy><Button selected={!store.selectedPal} quiet foregroundColor={foregroundFor(c.accent)} disabled={inputLocked} onPress={() => {store.selectedPal = '';}}>Olive</Button>{store.pals.map(pal => {const theme = palTheme(pal, c); const selected = store.selectedPal === pal.id; return <Button key={pal.id} quiet selected={selected} foregroundColor={theme && selected ? foregroundFor(theme.accent) : undefined} disabled={inputLocked} onPress={() => {store.selectedPal = pal.id;}} style={theme && selected ? {backgroundColor: theme.accent, borderColor: theme.accent} : undefined}>{pal.name}</Button>;})}</ScrollView>
    </View>
    <ScrollView ref={scroll} style={layout.fill} accessibilityLabel="Conversation" scrollEventThrottle={100} onScroll={({nativeEvent: e}) => {follow.current = e.contentOffset.y + e.layoutMeasurement.height >= e.contentSize.height - 80; setShowLatest(!follow.current);}} onContentSizeChange={() => {if (follow.current && store.messages.length) scroll.current?.scrollToEnd({animated: false});}} contentContainerStyle={{paddingHorizontal: 26, paddingTop: 30, paddingBottom: 18, gap: 26, flexGrow: 1}}>
      {!store.messages.length ? <Welcome/> : store.messages.map((message, index) => {const metadata = messageMetadata(message.metadata); const messagePal = store.pals.find(pal => pal.id === (metadata.rag?.palId || metadata.palId || store.selectedPal)); const theme = palTheme(messagePal, c); const cardColor = theme?.background || c.surface; const foreground = foregroundFor(cardColor); const accent = theme?.accent || c.primary; return <View key={message.id || `message-${index}`} style={{width: '100%', maxWidth: 800, alignSelf: 'center', gap: 9}}>
        {message.author === 'user' ? <View style={{alignItems: 'flex-end', gap: 7}}><Copy muted style={{fontSize: 11, fontWeight: '600'}}>You</Copy><View style={{maxWidth: '82%', backgroundColor: c.inset, paddingVertical: 12, paddingHorizontal: 17, borderRadius: 18, borderBottomRightRadius: 5}}><Copy selectable style={{fontSize: 14, lineHeight: 22}}>{message.text}</Copy></View></View> : <View style={{gap: 9}}><View style={layout.row}><View accessibilityElementsHidden style={{width: 10, height: 10, borderRadius: 5, backgroundColor: accent}}/><Copy muted style={{fontSize: 11, fontWeight: '600'}}>{messagePal?.name || 'Olive'}</Copy></View><View style={{backgroundColor: cardColor, borderWidth: 1, borderColor: theme ? accent : c.border, padding: 22, borderRadius: 17, borderTopLeftRadius: 7, gap: 14}}>
          <Copy selectable style={{fontSize: 15, lineHeight: 25, color: foreground}}>{message.text || (store.generating ? 'Thinking locally…' : 'No response yet. Try sending your message again.')}</Copy>
          <Sources metadata={message.metadata} color={cardColor}/>
          {!!message.text && <View style={layout.row}><Button quiet foregroundColor={foreground} onPress={() => platform.copyText(message.text)}>Copy</Button>{message.author !== 'user' && <Button quiet foregroundColor={foreground} disabled={store.generating || !!store.busy} onPress={() => store.speak(message.text)}>Read aloud</Button>}</View>}
        </View></View>}
      </View>;})}
      {store.speaking && <SpeakingCard/>}
    </ScrollView>
    {showLatest && <Button quiet onPress={() => {follow.current = true; scroll.current?.scrollToEnd({animated: false}); setShowLatest(false);}}>Jump to latest ↓</Button>}
    <View style={{paddingHorizontal: 22, paddingTop: 8, paddingBottom: 18, gap: 9, backgroundColor: c.bg}}><View style={{maxWidth: 870, width: '100%', alignSelf: 'center', borderRadius: 18, borderWidth: 1, borderColor: focused ? c.primary : c.border, backgroundColor: c.surface, padding: 16, gap: 11}}>
      <TextInput accessibilityLabel="Message" placeholder="What is on your mind?" placeholderTextColor={c.muted} value={draft} onChangeText={setDraft} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} multiline editable={!inputLocked} style={{fontFamily: fonts.body, color: c.text, fontSize: 15, lineHeight: 23, minHeight: 65, maxHeight: 150, padding: 4}}/>
      <View style={[layout.spread, {flexWrap: 'wrap', alignItems: 'center'}]}><Copy muted style={{fontSize: 11, flexShrink: 1}}>{stateLabel}</Copy><View style={layout.row}>
        {!store.generating && <Button quiet icon={<Icon name="mic" color={store.recording ? c.error : c.text} dimension={16}/>} selected={store.recording} accessibilityLabel={store.recording ? 'Stop recording' : 'Record voice message'} disabled={sending || store.recordingStarting || !!store.busy || store.transcribing} onPress={record}>{store.recording ? 'Stop recording' : 'Record'}</Button>}
        {store.generating ? <Button primary onPress={store.stopGeneration}>Stop response</Button> : <Button primary icon={<Icon name="send" color={c.onPrimary} dimension={15}/>} accessibilityLabel="Send message" disabled={!draft.trim() || inputLocked || !!store.busy} onPress={send}>Send</Button>}
      </View></View>
    </View><Copy muted style={{fontSize: 10, textAlign: 'center'}}>Local conversations. No account required. AI can make mistakes.</Copy></View>
  </View>;
});

const App = observer(() => {
  const system = useColorScheme(); const mode = store.preferences.theme === 'system' ? system : store.preferences.theme; const c = palettes[mode === 'dark' ? 'dark' : 'light'];
  useEffect(() => {store.init();}, []);
  return <Theme.Provider value={c}><View style={[layout.fill, {backgroundColor: c.bg}]}>
    {!store.ready ? <View style={[layout.fill, {alignItems: 'center', justifyContent: 'center', padding: 28}]}><Panel style={{width: '100%', maxWidth: 460, alignItems: 'center', paddingVertical: 32, backgroundColor: c.surface}}><OliveMark small/><Copy title>{store.error ? 'Olive could not open' : 'A little space for your thoughts.'}</Copy>{store.error ? <><Copy muted style={{color: c.error, textAlign: 'center'}}>{store.error}</Copy><Button quiet onPress={() => store.init()}>Try again</Button></> : <><Copy muted style={{textAlign: 'center'}}>Preparing your private workspace on this Mac.</Copy><ActivityIndicator color={c.primary}/></>}</Panel></View> :
      !store.preferences.onboarded ? <ScrollView contentContainerStyle={{padding: 48, flexGrow: 1, justifyContent: 'center'}}><Welcome onboard/>{!!store.error && <Copy style={{color: c.error}}>{store.error}</Copy>}</ScrollView> :
        <View style={[layout.fill, {flexDirection: 'row'}]}><Sidebar/><View style={layout.fill}>
            {!!store.error && <View accessibilityRole="alert" style={{margin: 14, padding: 14, borderRadius: 12, backgroundColor: c.surface, borderWidth: 1, borderColor: c.error, flexDirection: 'row', alignItems: 'center', gap: 14}}><View style={{flex: 1, gap: 2}}><Copy style={{color: c.error, fontWeight: '600'}}>Something needs your attention</Copy><Copy muted>{store.error}</Copy></View><Button quiet accessibilityLabel="Dismiss error" onPress={() => {store.error = '';}}>Dismiss</Button></View>}
            {!!store.routeRequest && <Confirm title="Discard unsaved changes?" description={store.routeDirtyMessage || 'Your edits have not been saved yet.'} actionLabel="Discard edits" action={store.confirmRouteChange} close={store.cancelRouteChange} onError={store.report}/>}
          {!!store.busy && <View accessibilityRole="progressbar" style={{paddingHorizontal: 24, paddingVertical: 10, backgroundColor: c.accent, flexDirection: 'row', gap: 10, alignItems: 'center'}}><ActivityIndicator size="small" color={c.primary}/><Copy>{store.busy}…</Copy></View>}
          <Entrance identity={store.route} style={layout.fill}>
            {store.route === 'Chat' ? <Chat/> : store.route === 'Models' ? <Models/> : store.route === 'Pals' ? <Pals/> : store.route === 'StudyPal' ? <StudyPal/> : store.route === 'Settings' ? <Settings/> : <Benchmarks/>}
          </Entrance>
        </View></View>}
  </View></Theme.Provider>;
});
export default App;
