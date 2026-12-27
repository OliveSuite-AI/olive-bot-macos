import React, {useEffect, useRef, useState} from 'react';
import {View, Switch} from 'react-native';
import {observer} from 'mobx-react-lite';
import {store, platform} from './DesktopStore';
import {mithiLanguages} from './policy.cjs';
import {useTheme, Copy, Button as BaseButton, Field, Panel, Page, Columns, Status, ProgressBar, Disclosure, Confirm, OliveMark, layout, fonts, prettyName, size, palThemes, palColors, foregroundFor, mutedForegroundFor, palTheme} from './ui';

const Button = props => <BaseButton onError={store.report} {...props}/>;
const audioBusy = () => store.recordingStarting || store.recording || store.transcribing;
const busy = () => !!store.busy || store.generating || audioBusy();
function Toggle({title, detail, value, onChange, disabled}) {
  const c = useTheme();
  return <View style={layout.spread}><View style={layout.fill}><Copy>{title}</Copy>{detail && <Copy muted style={{fontSize: 12}}>{detail}</Copy>}</View><Switch accessibilityLabel={title} disabled={disabled} value={value} onValueChange={onChange} trackColor={{false: c.border, true: c.primary}}/></View>;
}

const studySubjects = [
  {id: 'mathematics', label: 'Maths', description: 'Algebra, geometry, and problem solving.'},
  {id: 'science', label: 'Science', description: 'Physics, chemistry, and biology.'},
];
const studyState = () => ({subject: store.studyPalSubject, subjects: store.studyPalKnowledge || {}});
const studySubjectState = subject => studyState().subjects?.[subject] || {};
const studyMethodReady = method => typeof store[method] === 'function';
const studyStatus = value => ({idle: 'Not imported', ready: 'Ready', importing: 'Importing', indexing: 'Indexing', rebuilding: 'Rebuilding', removing: 'Removing', error: 'Error', failed: 'Failed', complete: 'Ready'}[value] || value || 'Not imported');

export const StudyPal = observer(() => {
  const c = useTheme();
  const [subject, setSubject] = useState(studyState().subject || 'mathematics');
  useEffect(() => {
    const next = studyState().subject;
    if (studySubjects.some(option => option.id === next) && next !== subject) setSubject(next);
  }, [subject, store.studyPalSubject]);
  const current = studySubjectState(subject);
  const operation = String(store.busy || '').toLowerCase();
  const status = operation.includes('import') ? 'importing' : operation.includes('rebuild') ? 'rebuilding' : operation.includes('remov') ? 'removing' : (current.status || 'idle');
  const progress = store.busyProgress?.percent ?? current.progress;
  const citations = current.citations || studyState().citations || [];
  const hasKnowledge = current.status === 'ready' || Number(current.chunkCount) > 0 || current.ready || current.hasKnowledge || current.documentName || current.pdfName;
  const working = busy() || ['importing', 'indexing', 'rebuilding', 'removing'].includes(status);
  const hasMethod = studyMethodReady('importStudyBook');

  const selectSubject = next => {
    setSubject(next);
    if (studyMethodReady('selectStudyPalSubject')) store.selectStudyPalSubject(next).catch(store.report);
  };
  const importPdf = () => store.importStudyBook(subject);
  const rebuild = () => store.rebuildStudyBook(subject);
  const remove = () => store.removeStudyBook(subject);
  const openChat = () => store.openStudyPalChat(subject);

  return <Page title="StudyPal, ready to learn." subtitle="A protected local tutor for the subjects you choose.">
    <Panel tint accessibilityLiveRegion="polite" style={{gap: 12}}>
      <View style={layout.spread}><View style={{flex: 1, gap: 5}}><Copy title>Built-in StudyPal</Copy><Copy muted>StudyPal is protected and cannot be edited or deleted from your Pals.</Copy></View><Status state="ready" label="Protected Pal"/></View>
      <Copy>Import your own textbook PDF for Maths or Science. StudyPal keeps answers grounded in the indexed document and shows citations when available.</Copy>
      {!hasMethod && <Copy style={{color: c.warning}}>StudyPal indexing is not available in this build yet.</Copy>}
      <Button primary disabled={!studyMethodReady('openStudyPalChat') || working} onPress={openChat}>Open StudyPal chat ↗</Button>
    </Panel>

    <View style={layout.row} accessibilityRole="tablist" accessibilityLabel="StudyPal subjects">
      {studySubjects.map(option => <Button key={option.id} selected={subject === option.id} accessibilityRole="tab" accessibilityState={{selected: subject === option.id}} disabled={working} onPress={() => selectSubject(option.id)}>{option.label}</Button>)}
    </View>

    <Panel>
      <View style={layout.spread}><View style={{flex: 1, gap: 4}}><Copy title>{studySubjects.find(option => option.id === subject)?.label} library</Copy><Copy muted>{studySubjects.find(option => option.id === subject)?.description}</Copy></View><Status state={status} label={studyStatus(status)}/></View>
      <Copy muted>Choose a PDF from this Mac to build or refresh the local study index. Original files stay where they are.</Copy>
      <View style={layout.row}>
        <Button primary disabled={!hasMethod || working} accessibilityLabel={`Import ${subject} PDF`} onPress={importPdf}>Import PDF</Button>
        <Button disabled={!hasKnowledge || !studyMethodReady('rebuildStudyBook') || working} onPress={rebuild}>Rebuild index</Button>
        <Button quiet danger disabled={!hasKnowledge || !studyMethodReady('removeStudyBook') || working} onPress={remove}>Remove index</Button>
      </View>
      {(current.documentName || current.pdfName) && <Copy muted mono style={{fontSize: 11}}>Source: {current.documentName || current.pdfName}</Copy>}
      {(progress != null || (working && status !== 'ready')) && <ProgressBar value={progress == null ? 0 : Number(progress) > 1 ? Number(progress) / 100 : Number(progress)} indeterminate={progress == null} status={status === 'failed' || status === 'error' ? 'failed' : undefined} label={`${studySubjects.find(option => option.id === subject)?.label} indexing`} showValue/>}
      {!!(current.message || current.warnings?.length || store.error) && <Copy accessibilityRole="alert" style={{color: status === 'error' || status === 'failed' ? c.error : c.muted}}>{current.message || (current.warnings?.length ? `${current.warnings.length} page${current.warnings.length === 1 ? '' : 's'} had limited text extraction.` : store.error)}</Copy>}
    </Panel>

    <Panel>
      <View style={layout.spread}><Copy title>Citations</Copy><Status state={citations.length ? 'complete' : 'stopped'} label={citations.length ? `${citations.length} available` : 'Shown in chat'}/></View>
      {citations.length ? citations.map((citation, index) => <Copy key={citation.id || citation.chunkId || index} selectable muted style={{fontSize: 12}}>[{index + 1}] {citation.title || citation.sourceLabel || citation.name || 'StudyPal source'}{citation.page != null ? ` · page ${citation.page}` : ''}</Copy>) : <Copy muted>StudyPal will show document and page citations here after indexing, and include them in chat answers when available.</Copy>}
    </Panel>
  </Page>;
});

const SpeechEngineSetup = observer(({engine}) => {
  const [showSetup, setShowSetup] = useState(false);
  useEffect(() => { store.checkSpeechEngines().catch(store.report); }, [engine]);
  return <View style={{gap: 8}}>
    <Copy muted>{store.speechEnginesInstalled[engine] ? 'Installed on this Mac' : 'Optional engine needs setup'}</Copy>
    <View style={layout.row}><Button quiet onPress={() => setShowSetup(!showSetup)}>Setup command</Button><Button quiet onPress={store.checkSpeechEngines}>Check installation</Button></View>
    {showSetup && <Copy selectable mono>bash scripts/speech/setup.sh {engine}</Copy>}
  </View>;
});

export const Models = observer(() => {
  const c = useTheme(); const [url, setUrl] = useState(''); const [name, setName] = useState('model.gguf'); const [confirm, setConfirm] = useState(null); const [ssid, setSsid] = useState(store.esp32Ssid); const [password, setPassword] = useState(''); const [search, setSearch] = useState(''); const [reveal, setReveal] = useState(false);
  const running = store.llmServerRunning || store.ttsRunning || store.whisperRunning;
  const modelLocked = store.modelMutationLocked;
  const chatModel = store.llmServerRunning ? store.llmServerModel : store.loadedModel;
  const filteredModels = store.models.filter(model => prettyName(model.name).toLowerCase().includes(search.toLowerCase()));
  const setupStatus = store.busy ? `Working · ${store.busy}` : store.error ? 'Something needs your attention' : '';
  return <Page title="Intelligence, at home." subtitle="Everything your Mac needs to think, listen, and speak." action={<Button primary disabled={busy()} onPress={running ? store.stopAI : store.startAI}>{running ? 'Stop local AI' : 'Start local AI'}</Button>}>
    <Columns><Panel tint style={{flex: 1.3, gap: 22}}><View style={layout.spread}><View style={{gap: 5, flex: 1}}><Copy title>Your private AI workspace</Copy><Copy muted>Download once. Make yourself at home.</Copy></View><OliveMark small/></View><Copy style={{fontFamily: fonts.editorial, fontSize: 28, lineHeight: 35}}>Small models.{'\n'}Room for big ideas.</Copy><Copy muted>Start local AI prepares TinyOlive for chat and your selected speech engine. After setup, both work without internet.</Copy><Button quiet onPress={() => store.navigate('Chat')}>Open a conversation ↗</Button></Panel>
      <Panel style={{flex: 1}}><Copy title>On this Mac</Copy>{[['Chat', store.llmState, chatModel ? prettyName(chatModel) : 'TinyOlive · 0.8B'], ['Speech', store.ttsState, store.preferences.ttsEngine === 'mithi' ? 'Mithi v1 Flash' : 'OmniVoice'], ['Listening', store.whisperState, store.preferences.asrEngine === 'tinyasr' ? 'TinyASR' : store.preferences.whisperModel ? prettyName(store.preferences.whisperModel) : 'Whisper · model needed']].map(([title, state, detail]) => <View key={title} style={{paddingBottom: 12, borderBottomWidth: 1, borderColor: c.border, gap: 5}}><View style={layout.spread}><Copy>{title}</Copy><Status state={state}/></View><Copy muted numberOfLines={2} style={{fontSize: 11}}>{detail}</Copy></View>)}</Panel></Columns>
    {!!setupStatus && <Panel tint accessibilityLiveRegion="polite" style={{gap: 10, borderColor: store.error ? c.error : c.border}}><View style={layout.spread}><View style={layout.fill}><Copy title>{setupStatus}</Copy><Copy muted>{store.error || 'Olive is preparing your local services. You can keep this window open.'}</Copy></View><Status state={store.error ? 'error' : 'starting'} label={store.error ? 'Error' : 'In progress'}/></View>{store.busy && <ProgressBar indeterminate status="starting" accessibilityLabel={store.busy} accessibilityValue={{text: store.busy}}/>}</Panel>}
    <View style={layout.spread}><View><Copy title>Model library</Copy><Copy muted>Local files, ready for your next conversation.</Copy></View><Button disabled={busy()} onPress={store.importModel}>+ Import model</Button></View>
    {!!store.models.length && <Field label="Find a model" value={search} onChangeText={setSearch} placeholder="Search your local files…"/>}
    {!store.models.length && <Panel><Copy title>A fresh start.</Copy><Copy muted>Start local AI to download the recommended models, or import your own GGUF file.</Copy></Panel>}
    {filteredModels.map(model => <Panel key={model.path} tint={store.loadedModel === model.path || store.preferences.whisperModel === model.path} style={{padding: 18, borderColor: store.loadedModel === model.path || store.preferences.whisperModel === model.path ? c.primary : c.border}}><View style={[layout.spread, {flexWrap: 'wrap'}]}><View style={{flex: 1, minWidth: 200, gap: 6}}><View style={layout.spread}><Copy style={{fontWeight: '600'}}>{prettyName(model.name)}</Copy>{(store.loadedModel === model.path || store.preferences.whisperModel === model.path) && <Status state="ready" label="Selected"/>}</View><Copy muted mono style={{fontSize: 10}}>{size(model.size)}{store.loadedModel === model.path ? ' · Loaded for chat' : ''}{store.llmServerModel === model.path ? ' · Running in chat server' : ''}{store.preferences.whisperModel === model.path ? ' · Selected for listening' : ''}</Copy></View>
      <View style={layout.row}>{model.name.toLowerCase().endsWith('.bin') ? <Button selected={store.preferences.whisperModel === model.path} disabled={busy()} onPress={() => store.selectWhisperModel(model)}>Use for listening</Button> : <Button disabled={busy() || store.llmServerRunning || store.loadedModel === model.path || !model.name.toLowerCase().endsWith('.gguf')} onPress={() => store.loadModel(model)}>{store.loadedModel === model.path ? 'Loaded' : store.llmServerModel === model.path ? 'Running' : 'Load for chat'}</Button>}<Button quiet danger disabled={modelLocked} onPress={() => setConfirm(model)}>Delete</Button></View></View></Panel>)}
    {!!store.models.length && !filteredModels.length && <Panel><Copy title>No models found</Copy><Copy muted>Try a different search, or import a GGUF or Whisper model from this Mac.</Copy></Panel>}
    {!!store.loadedModel && <Button quiet disabled={busy() || store.llmServerRunning} onPress={store.unloadModel}>Unload chat model</Button>}
    <Disclosure title="Downloads" subtitle="Bring your own model. Keep every file on this Mac." initial={store.downloads.some(item => item.status === 'downloading')}>
      <Field label="HTTPS download URL" value={url} onChangeText={setUrl} placeholder="https://huggingface.co/…/resolve/<revision>/model.gguf"/><Field label="Filename" value={name} onChangeText={setName}/><Button primary disabled={!url.trim() || !name.trim()} onPress={async () => {await platform.startDownload(url.trim(), name.trim(), ''); await store.refresh();}}>Download model</Button>
      {store.downloads.map(item => <Panel key={item.id} tint style={{padding: 16}}><View style={layout.spread}><Copy style={{flex: 1}}>{prettyName(item.name)}</Copy><Status state={item.status}/></View><Copy muted mono style={{fontSize: 10}}>{size(item.received)}{item.total > 0 ? ` of ${size(item.total)}` : ' downloaded'}</Copy>
        <ProgressBar value={item.total > 0 ? Math.min(1, Math.max(0, item.received / item.total)) : 0} indeterminate={item.total <= 0 && item.status === 'downloading'} status={item.status} accessibilityLabel={`Download ${prettyName(item.name)}`} accessibilityValue={item.total > 0 ? {min: 0, max: 100, now: Math.min(100, Math.round(item.received / item.total * 100)), text: `${Math.round(item.received / item.total * 100)}%`} : {text: item.status}}/>
        {!!item.error && <Copy style={{color: c.error}}>{item.error}</Copy>}<View style={layout.row}>{item.status === 'downloading' && <Button onPress={() => platform.downloadAction(item.id, 'pause')}>Pause</Button>}{['paused', 'failed'].includes(item.status) && <Button onPress={() => platform.downloadAction(item.id, 'resume')}>Resume</Button>}{['failed', 'cancelled'].includes(item.status) && <Button onPress={() => platform.downloadAction(item.id, 'retry')}>Retry</Button>}{['downloading', 'paused', 'failed'].includes(item.status) && <Button quiet onPress={() => platform.downloadAction(item.id, 'cancel')}>Cancel download</Button>}</View>
      </Panel>)}
    </Disclosure>
    <Disclosure title="Listening & speech" subtitle="Dictate a thought. Hear an answer in your language.">
      <View style={layout.spread}><Copy title>Listening engine</Copy><Status state={store.whisperState}/></View>
      <View style={layout.row}>{[['whisper', 'Whisper'], ['tinyasr', 'TinyASR']].map(([id, title]) => <Button key={id} disabled={busy()} selected={store.preferences.asrEngine === id} onPress={() => store.selectSpeechEngine('asr', id)}>{title}</Button>)}</View>
      {store.preferences.asrEngine === 'tinyasr' ? <View>
        <SpeechEngineSetup engine="tinyasr"/>
        <View style={layout.row}>{['or', 'en', 'hi'].map(language => <Button key={language} disabled={busy()} selected={store.preferences.tinyLanguage === language} onPress={() => store.savePreferences({...store.preferences, tinyLanguage: language})}>{mithiLanguages[language]}</Button>)}</View>
      </View> : <View>
        <Button disabled={busy()} onPress={store.importWhisperModel}>Import Whisper .bin</Button>
        {!!store.preferences.whisperModel && <Copy muted>{prettyName(store.preferences.whisperModel)}</Copy>}
      </View>}
      <Button disabled={busy() || (!store.whisperRunning && (store.preferences.asrEngine === 'tinyasr' ? !store.speechEnginesInstalled.tinyasr : !store.preferences.whisperModel))} onPress={store.whisperRunning ? store.stopWhisper : store.startWhisper}>{store.whisperRunning ? 'Stop listening server' : 'Start listening server'}</Button>
      <View style={layout.spread}><Copy title>Speech engine</Copy><Status state={store.ttsState}/></View>
      <View style={layout.row}>{[['omnivoice', 'OmniVoice'], ['mithi', 'Mithi v1 Flash']].map(([id, title]) => <Button key={id} disabled={busy()} selected={store.preferences.ttsEngine === id} onPress={() => store.selectSpeechEngine('tts', id)}>{title}</Button>)}</View>
      {store.preferences.ttsEngine === 'mithi' && <SpeechEngineSetup engine="mithi"/>}
      <View style={layout.row}><Button disabled={busy() || (!store.ttsRunning && store.preferences.ttsEngine === 'mithi' && !store.speechEnginesInstalled.mithi)} onPress={store.ttsRunning ? store.stopTTS : store.startTTS}>{store.ttsRunning ? 'Stop speech server' : 'Start speech server'}</Button><Button quiet onPress={() => {store.route = 'Settings';}}>Voice preferences ↗</Button></View>
    </Disclosure>
    <Disclosure title="Devices & local network" subtitle="Connect an ESP32 companion to your local AI.">
      <Toggle title="Advertise on LAN" detail="Make the local chat service reachable on your network." value={store.lanEnabled} disabled={busy()} onChange={value => store.setLanEnabled(value).catch(store.report)}/>
      {store.lanEnabled && <Panel tint><Copy selectable mono style={{fontSize: 11}}>{store.lanUrl || 'Starting local network service…'}</Copy><View style={layout.row}><Button quiet onPress={() => setReveal(!reveal)}>{reveal ? 'Hide access token' : 'Reveal access token'}</Button><Button quiet disabled={!store.lanToken} onPress={() => platform.copyText(store.lanToken)}>Copy token</Button></View>{reveal && <Copy selectable mono style={{fontSize: 11}}>{store.lanToken || 'Not available'}</Copy>}</Panel>}
      <View style={layout.spread}><Copy title>ESP32 companion</Copy><Status state={store.esp32State}/></View><Field label="Wi-Fi network" value={ssid} onChangeText={value => {setSsid(value); store.esp32Ssid = value;}} placeholder="Network name"/><Field label="Wi-Fi password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="off"/>
      <View style={layout.row}><Button primary disabled={store.esp32Busy || !store.lanEnabled || !ssid.trim() || !password} onPress={async () => {store.esp32Ssid = ssid.trim(); await store.provisionESP32(password); setPassword('');}}>{store.esp32Busy ? 'Connecting…' : 'Connect companion'}</Button><Button disabled={store.esp32Busy || !store.esp32LastKnownHost} onPress={store.connectESP32}>Find / reconnect</Button></View>{!store.lanEnabled && <Copy muted>Enable LAN access before connecting a companion.</Copy>}{!!store.esp32Error && <Copy style={{color: c.error}}>{store.esp32Error}</Copy>}
      <Copy muted mono style={{fontSize: 10}}>Chat 127.0.0.1:8090 · Speech :8091 · Listening :8092</Copy>
    </Disclosure>
    {confirm && <Confirm title={`Delete ${prettyName(confirm.name)}?`} action={() => store.removeModel(confirm)} close={() => setConfirm(null)} onError={store.report}/>}
  </Page>;
});

export const Pals = observer(() => {
  const c = useTheme(); const nameRef = useRef(null); const focusNameAfterOpen = useRef(false); const [editor, setEditor] = useState({id: '', name: '', prompt: '', color: palThemes[0].colors}); const [original, setOriginal] = useState({id: '', name: '', prompt: '', color: palThemes[0].colors}); const [query, setQuery] = useState(''); const [confirm, setConfirm] = useState(null); const [pending, setPending] = useState(null); const [saved, setSaved] = useState(false);
  const dirty = editor.name !== original.name || editor.prompt !== original.prompt || JSON.stringify(editor.color) !== JSON.stringify(original.color);
  useEffect(() => { store.setRouteDirty(dirty, 'Your Pal edits have not been saved.'); return () => store.setRouteDirty(false); }, [dirty]);
  const open = (next, focusName = false) => {const parsed = palColors(next.color); const color = parsed ? [parsed.background, parsed.accent] : palThemes[0].colors; const value = {...next, color}; focusNameAfterOpen.current = focusName; setEditor(value); setOriginal(value); setSaved(false);};
  const request = next => {const fresh = !next.id && !next.name && !next.prompt; if (dirty) setPending(next); else open(next, fresh);};
  useEffect(() => {if (focusNameAfterOpen.current) {focusNameAfterOpen.current = false; nameRef.current?.focus();}}, [editor]);
  return <Page title="A Pal for every idea." subtitle="Your favorite ways of thinking, ready whenever you are.">
    <Columns><View style={{flex: 1, gap: 16}}><Field label="Find a Pal" value={query} onChangeText={setQuery} placeholder="Search by name…"/><Button onPress={() => request({id: '', name: '', prompt: ''})}>+ Create a Pal</Button>
      {!!store.error && <Panel tint accessibilityLiveRegion="polite" style={{gap: 8, borderColor: c.error}}><View style={layout.spread}><Copy title>Something needs your attention</Copy><Status state="error" label="Error"/></View><Copy muted>{store.error}</Copy></Panel>}
      {!store.pals.length && <Panel tint><OliveMark small/><Copy title>A point of view of your own.</Copy><Copy muted>Create a writing partner, a patient tutor, or a thoughtful second opinion. Give your Pal a name and a few instructions.</Copy></Panel>}
      {store.pals.filter(pal => pal.name.toLowerCase().includes(query.toLowerCase())).map(pal => {const theme = palTheme(pal, c); const selected = editor.id === pal.id; const background = selected ? (theme?.background || c.inset) : c.surface; const accent = theme?.accent || c.primary; const foreground = foregroundFor(background); const mutedForeground = mutedForegroundFor(background); return <Panel key={pal.id} tint={selected} accessibilityState={{selected}} style={{backgroundColor: selected ? background : undefined, borderColor: selected ? accent : undefined}}><View style={layout.spread}><View style={{flex: 1, gap: 6}}><View style={layout.row}><View accessibilityElementsHidden style={{width: 12, height: 12, borderRadius: 6, backgroundColor: accent}}/><Copy title style={{color: foreground}}>{pal.name}</Copy></View></View>{selected && <Status state="ready" label="Editing"/>}</View><Copy numberOfLines={3} style={{color: mutedForeground}}>{pal.systemPrompt}</Copy><View style={layout.row}><Button selected={selected} foregroundColor={selected ? foregroundFor(c.accent) : undefined} onPress={() => request({id: pal.id, name: pal.name, prompt: pal.systemPrompt, color: pal.color})}>Edit Pal</Button><Button quiet foregroundColor={foreground} disabled={busy()} onPress={() => {store.selectedPal = pal.id; store.navigate('Chat');}}>Chat ↗</Button><Button quiet danger foregroundColor={foreground} disabled={busy()} onPress={() => setConfirm(pal)}>Delete</Button></View></Panel>})}
      {!!store.pals.length && !store.pals.some(pal => pal.name.toLowerCase().includes(query.toLowerCase())) && <Panel><Copy title>No Pals found</Copy><Copy muted>Try a different search, or create a new Pal for this kind of thinking.</Copy></Panel>}
    </View><Panel style={{flex: 1.4, alignSelf: 'flex-start', width: '100%'}}><View style={layout.spread}><Copy title>{editor.id ? 'Shape your Pal' : 'Meet your next Pal'}</Copy><Copy muted style={{fontSize: 11}}>{dirty ? 'Unsaved changes' : saved ? 'Saved on this Mac' : 'Make it personal'}</Copy></View>
      <Field label="Name" inputRef={nameRef} value={editor.name} onChangeText={name => {setEditor({...editor, name}); setSaved(false);}} placeholder="The thoughtful editor"/>
      <Field label="What should your Pal know?" value={editor.prompt} onChangeText={prompt => {setEditor({...editor, prompt}); setSaved(false);}} multiline style={{minHeight: 200}} placeholder="You are a thoughtful editor. Help me make my writing clearer, while keeping my voice…"/>
      <Copy muted>Describe its role, tone, and how you would like it to respond. These instructions guide every new reply with this Pal.</Copy>
      <View style={{gap: 9}}><Copy style={{fontSize: 12, fontWeight: '500'}}>Theme</Copy><Copy muted style={{fontSize: 11}}>Choose a calm identity for this Pal. It stays readable in light and dark mode.</Copy><View style={layout.row}>{palThemes.map(theme => {const selected = JSON.stringify(editor.color) === JSON.stringify(theme.colors); const background = selected ? theme.colors[1] : theme.colors[0]; const foreground = foregroundFor(background); return <Button key={theme.name} compact selected={selected} icon={<View accessibilityElementsHidden style={{width: 10, height: 10, borderRadius: 5, backgroundColor: selected ? theme.colors[0] : theme.colors[1]}}/>} accessibilityLabel={`${theme.name} Pal theme`} foregroundColor={foreground} onPress={() => {setEditor({...editor, color: theme.colors}); setSaved(false);}} style={{backgroundColor: background, borderColor: selected ? theme.colors[1] : c.border}}>{theme.name}</Button>;})}</View></View>
      {!!editor.id && <Panel tint>
        <Copy title>Knowledge</Copy>
        <Copy muted>Import prepared JSON chunks to answer from this Pal’s documents. The embedding model downloads on first use (329 MB).</Copy>
        {store.knowledge[editor.id] && <Copy muted>{store.knowledge[editor.id].name} · {store.knowledge[editor.id].chunkCount} records indexed on this Mac</Copy>}
        {store.knowledge[editor.id]?.synthetic && <Copy style={{color: c.warning}}>Synthetic test data — not a real weather bulletin.</Copy>}
        <View style={[layout.row, {flexWrap: 'wrap'}]}>
          <Button disabled={busy() || store.sending} onPress={() => store.importKnowledge(editor.id)}>Import chunks JSON</Button>
          {!!store.knowledge[editor.id] && <Button disabled={busy() || store.sending} onPress={() => store.rebuildKnowledge(editor.id)}>Rebuild</Button>}
          {!!store.knowledge[editor.id] && <Button quiet danger disabled={busy() || store.sending} onPress={() => setPending({removeKnowledge: editor.id})}>Remove knowledge</Button>}
        </View>
        {!!store.busy && store.busyProgressPalId === editor.id && (() => {
          const progress = store.busyProgress;
          const phase = progress?.phase;
          const label = phase === 'embedding' && progress.total
            ? `Embedding knowledge · ${progress.completed}/${progress.total} chunks · ${progress.percent}%`
            : phase === 'model' ? 'Preparing embedding model…'
              : phase === 'persisting' ? 'Saving knowledge…'
                : phase === 'building-index' ? 'Building TurboVec index…'
                  : phase === 'finalizing' ? 'Finalizing knowledge…'
                    : phase === 'preparing' ? 'Preparing knowledge…' : `${store.busy}…`;
          const determinate = phase === 'embedding' && progress.total;
          return <>
            <Copy muted>{label}</Copy>
            {progress && <ProgressBar value={determinate ? Math.min(1, Math.max(0, progress.percent / 100)) : 0} indeterminate={!determinate} status={phase} accessibilityLabel={label} accessibilityValue={determinate ? {min: 0, max: progress.total, now: progress.completed, text: `${progress.percent}%`} : {text: phase === 'building-index' ? 'Building TurboVec index' : phase}}/>}
          </>;
        })()}
      </Panel>}
      <View style={layout.row}><Button primary disabled={!editor.name.trim() || !editor.prompt.trim() || busy() || store.sending} onPress={async () => {await store.savePal(editor.id, editor.name.trim(), editor.prompt.trim(), editor.color); open({id: '', name: '', prompt: '', color: palThemes[0].colors}); setSaved(true);}}>Save Pal</Button><Button quiet onPress={() => request({id: '', name: '', prompt: '', color: palThemes[0].colors})}>Clear</Button></View>
      {dirty && <Copy style={{color: c.warning, fontSize: 11}}>Save before leaving this page to keep your changes.</Copy>}
    </Panel></Columns>
    {confirm && <Confirm title={`Delete ${confirm.name}?`} action={async () => {await store.deletePal(confirm); if (editor.id === confirm.id) open({id: '', name: '', prompt: ''});}} close={() => setConfirm(null)} onError={store.report}/>}
    {pending && <Confirm title={pending.removeKnowledge ? 'Remove this knowledge base?' : 'Discard your edits?'} description={pending.removeKnowledge ? 'The imported copy and search index will be removed. Your original JSON file and previous chats are kept.' : 'The changes to this Pal have not been saved.'} actionLabel={pending.removeKnowledge ? 'Remove' : 'Discard edits'} action={async () => {if (pending.removeKnowledge) await store.removeKnowledge(pending.removeKnowledge); else open(pending, !pending.id && !pending.name && !pending.prompt); setPending(null);}} close={() => setPending(null)} onError={store.report}/>}
  </Page>;
});

const savedVoiceSamples = {
  or: 'ନମସ୍କାର, ଆପଣ କେମିତି ଅଛନ୍ତି?', en: 'Hello, welcome to Olive on your Mac.',
  hi: 'नमस्ते, आप कैसे हैं?', bn: 'নমস্কার, আপনি কেমন আছেন?', gu: 'નમસ્તે, તમે કેમ છો?',
  kn: 'ನಮಸ್ಕಾರ, ನೀವು ಹೇಗಿದ್ದೀರಿ?', ml: 'നമസ്കാരം, സുഖമാണോ?', mr: 'नमस्कार, तुम्ही कसे आहात?',
  pa: 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ, ਤੁਸੀਂ ਕਿਵੇਂ ਹੋ?', ta: 'வணக்கம், எப்படி இருக்கிறீர்கள்?', te: 'నమస్కారం, మీరు ఎలా ఉన్నారు?',
};

export const Settings = observer(() => {
  const c = useTheme(); const [draft, setDraft] = useState({...store.preferences}); const baseline = useRef({...store.preferences}); const [saved, setSaved] = useState(false);
  const set = (key, value) => {setDraft(prev => ({...prev, [key]: value})); setSaved(false);};
  const dirty = Object.keys(draft).some(key => draft[key] !== baseline.current[key]);
  useEffect(() => { store.setRouteDirty(dirty, 'Your preference changes have not been saved.'); return () => store.setRouteDirty(false); }, [dirty]);
  const save = async () => {const next = {...store.preferences}; for (const key of Object.keys(draft)) if (draft[key] !== baseline.current[key]) next[key] = draft[key]; for (const key of ['temperature', 'contextSize', 'maxTokens', 'threads', 'steps']) next[key] = Number(next[key]); await store.savePreferences(next); baseline.current = {...store.preferences}; setDraft({...store.preferences}); setSaved(true);};
  return <Page title="Make yourself comfortable." subtitle="A few thoughtful defaults. Plenty of room to make them yours." action={<Button primary disabled={busy() || !dirty} onPress={save}>Save preferences</Button>}>
    {dirty && <Copy style={{color: c.warning}}>You have unsaved changes. Save before leaving this page.</Copy>}{saved && <Copy accessibilityRole="alert" style={{color: c.success}}>Preferences saved on this Mac.</Copy>}
    <Panel><Copy title>Appearance</Copy><Copy muted>Follow your Mac, or choose the light you work best in.</Copy><View style={layout.row}>{[['system', 'Follow system'], ['light', 'Parchment'], ['dark', 'After hours']].map(([value, label]) => <Button key={value} selected={draft.theme === value} onPress={() => set('theme', value)}>{label}</Button>)}</View></Panel>
    <Columns><Panel style={{flex: 1}}><Copy title>Conversation</Copy><Copy muted>Inference changes apply when you next load a model.</Copy>{[['temperature', 'Temperature (0–2)'], ['contextSize', 'Context size (512–32768)'], ['maxTokens', 'Response token limit'], ['threads', 'CPU threads (0 = automatic)']].map(([key, label]) => <Field key={key} label={label} value={draft[key]} onChangeText={value => set(key, value)}/>)}</Panel>
      <Panel style={{flex: 1}}><Copy title>Your voice</Copy><Copy muted>Choose the speaker and language for local read-aloud.</Copy>{draft.ttsEngine === 'mithi' ? <View><View style={layout.row}>{[['satvik', 'Satvik'], ['charvi', 'Charvi']].map(([id, label]) => <Button key={id} selected={draft.mithiVoice === id} onPress={() => set('mithiVoice', id)}>{label}</Button>)}</View><View style={{...layout.row, flexWrap: 'wrap'}}>{Object.entries(mithiLanguages).map(([id, label]) => <Button key={id} selected={draft.mithiLanguage === id} onPress={() => set('mithiLanguage', id)}>{label}</Button>)}</View></View> : <View style={layout.row}>{[['male', 'Male · Olive'], ['female', 'Female · Laxmi']].map(([value, label]) => <Button key={value} selected={draft.voice === value} onPress={() => set('voice', value)}>{label}</Button>)}</View>}<View style={layout.row}>{[['auto', 'Automatic'], ['en', 'English'], ['or', 'Odia']].map(([value, label]) => <Button key={value} selected={draft.language === value} onPress={() => set('language', value)}>{label}</Button>)}</View>
        <Toggle title="Read replies aloud" detail="Hear each completed response automatically." value={draft.autoSpeak} onChange={value => set('autoSpeak', value)}/>{draft.ttsEngine === 'omnivoice' && <View><Field label="Speech steps (1–100)" value={draft.steps} onChangeText={value => set('steps', value)}/><Copy muted>More steps can improve speech quality, with a longer wait.</Copy></View>}
        <View style={layout.row}><Button disabled={busy() || store.speaking} onPress={() => store.speak(savedVoiceSamples[store.preferences.ttsEngine === 'mithi' ? store.preferences.mithiLanguage : store.preferences.language] || savedVoiceSamples.en)}>Test saved voice</Button>{store.speaking && <Button onPress={store.stopSpeech}>Stop speech</Button>}</View>
      </Panel></Columns>
    <Disclosure title="Speech model files" subtitle="Choose the OmniVoice model and its audio codec.">
      {['speechModel', 'codec'].map(key => <View key={key} style={{gap: 10}}><Copy title>{key === 'codec' ? 'Audio codec' : 'OmniVoice model'}</Copy><Button selected={!draft[key]} onPress={() => set(key, '')}>None</Button>{store.models.map(model => <Button key={model.path} selected={draft[key] === model.path} onPress={() => set(key, model.path)}>{prettyName(model.name)}</Button>)}</View>)}
      {!store.models.length && <Copy muted>Import your model and codec from Local AI first.</Copy>}
    </Disclosure>
    <Panel tint><Copy title>Yours to keep.</Copy><Copy muted>Your conversations and model files stay on this Mac. Internet is needed to download new models; local chat and speech run offline after setup.</Copy><Copy selectable mono style={{fontSize: 10}}>{platform.dataPath}</Copy></Panel>
  </Page>;
});

const metric = value => Number.isFinite(Number(value)) && value !== null && value !== undefined ? Number(value).toFixed(1) : '—';
export const Benchmarks = observer(() => {
  const latest = store.benchmarks[0];
  const canBenchmark = store.localModelReady && !store.llmServerRunning && !store.sending;
  return <Page title="Know your Mac's rhythm." subtitle="Real measurements from the model running on your hardware." action={<Button primary disabled={!canBenchmark || busy()} onPress={store.benchmark}>Run benchmark</Button>}>
    <Panel tint><Copy title>{store.loadedModel ? prettyName(store.loadedModel) : 'Load a model to get started'}</Copy><Copy muted>A short, repeatable test: 128 prompt tokens, 32 generated tokens, one repetition.</Copy><Copy muted mono style={{fontSize: 11}}>{store.hardware?.gpu || 'Apple Silicon'}{store.hardware ? ` · ${size(store.hardware.memory)} unified memory` : ''}</Copy>{!store.loadedModel && <Button onPress={() => {store.route = 'Models';}}>Choose a model ↗</Button>}</Panel>
    {latest ? <><Columns>{[['Prompt processing', latest.result?.speedPp, 'tokens / second'], ['Text generation', latest.result?.speedTg, 'tokens / second']].map(([title, value, unit]) => <Panel key={title} style={{flex: 1}}><Copy muted>{title}</Copy><Copy style={{fontFamily: fonts.editorial, fontSize: 48, lineHeight: 58}}>{metric(value)}</Copy><Copy muted>{unit}</Copy></Panel>)}</Columns><View style={layout.spread}><Copy title>Previous runs</Copy><Button onPress={() => platform.exportText(JSON.stringify(store.benchmarks, null, 2), 'OliveAI-benchmarks.json')}>Export results ↗</Button></View>
      {store.benchmarks.map((entry, index) => <Disclosure key={`${entry.date}-${index}`} title={prettyName(entry.model)} subtitle={`${new Date(entry.date).toLocaleString()} · Generation ${metric(entry.result?.speedTg)} tokens/s`}><Copy muted>{entry.hardware?.gpu || 'Apple Silicon'} · {size(entry.hardware?.memory)} RAM</Copy><Copy selectable mono style={{fontSize: 11, lineHeight: 19}}>{JSON.stringify(entry.result, null, 2)}</Copy></Disclosure>)}
    </> : <Panel><Copy title>Good things take a little measurement.</Copy><Copy muted>Run your first benchmark to see prompt processing and generation speed. Results stay here so you can compare models over time.</Copy></Panel>}
  </Page>;
});
