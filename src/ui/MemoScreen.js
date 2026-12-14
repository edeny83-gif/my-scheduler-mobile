// 📝 메모: 포스트잇처럼 급한 메모를 적어 두고, 다 했거나 필요 없어지면 ✓ 마무리.
// 같은 메모가 PC 바탕화면에 포스트잇으로 붙는다(로그인해서 동기화할 때). 마무리한 메모는 아래에서 되살리거나 지운다.
import React, { useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { memos as memoStore } from '../storage/memos';
import { MEMO_COLORS } from '../core/memo-core';
import { Btn } from './common';

const INK = '#2b2b2b';
const pad = (n) => String(n).padStart(2, '0');
const when = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const nextColor = (c) => MEMO_COLORS[(MEMO_COLORS.indexOf(c) + 1) % MEMO_COLORS.length];

function confirmThen(title, msg, ok, onOk) {
  if (Platform.OS === 'web') { if (globalThis.confirm?.(`${title}\n${msg}`) ?? true) onOk(); return; }
  Alert.alert(title, msg, [{ text: '취소', style: 'cancel' }, { text: ok, style: 'destructive', onPress: onOk }]);
}

export function useMemos() {
  const read = () => ({ active: memoStore.list(), done: memoStore.doneList() });
  const [state, setState] = useState(read);
  useEffect(() => { setState(read()); return memoStore.subscribe(() => setState(read())); }, []);
  return state;
}

/** 포스트잇 한 장: 글을 누르면 바로 고치고(다른 곳을 누르면 저장), ● 색 바꾸기, ✓ 마무리 */
function Note({ t, m, width }) {
  const [text, setText] = useState(m.text);
  const [h, setH] = useState(80); // 글 길이에 맞춰 늘어나게(웹 미리보기에서는 저절로 안 늘어남)
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setText(m.text); }, [m.text]);
  const save = () => {
    editing.current = false;
    if (text === m.text) return;
    if (!text.trim()) confirmThen('빈 메모', '글을 모두 지웠어요. 이 메모를 뗄까요?', '떼기', () => memoStore.remove([m.id]));
    else memoStore.update(m.id, { text });
  };
  return (
    <View style={{ width, minHeight: 150, backgroundColor: m.color, borderRadius: 4, padding: 10, paddingTop: 4,
      shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable onPress={() => memoStore.update(m.id, { color: nextColor(m.color) })} accessibilityRole="button" accessibilityLabel="색 바꾸기" hitSlop={4}
          style={{ width: 44, height: 44, justifyContent: 'center' }}>
          <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: nextColor(m.color), borderWidth: 1, borderColor: 'rgba(0,0,0,.25)' }} />
        </Pressable>
        <Pressable onPress={() => memoStore.setDone(m.id, true)} accessibilityRole="button" accessibilityLabel="마무리" hitSlop={4}
          style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 10, borderRadius: 8, flexDirection: 'row', alignItems: 'center', backgroundColor: pressed ? 'rgba(0,0,0,.12)' : 'rgba(0,0,0,.06)' })}>
          <Text style={{ color: '#2e7d32', fontSize: t.fs(16), fontWeight: '700' }}>✓</Text>
          <Text style={{ color: '#2e7d32', fontSize: t.fs(13), fontWeight: '700', marginLeft: 4, fontFamily: t.font }}>마무리</Text>
        </Pressable>
      </View>
      <TextInput value={text} onChangeText={(v) => { editing.current = true; setText(v); }} onBlur={save} multiline
        onContentSizeChange={(e) => setH(Math.max(80, Math.ceil(e.nativeEvent.contentSize.height)))}
        accessibilityLabel="메모 내용" placeholder="메모" placeholderTextColor="rgba(0,0,0,.35)"
        style={{ color: INK, fontSize: t.fs(15.5), lineHeight: t.fs(22), textAlignVertical: 'top', padding: 0, height: h, fontFamily: t.font, outlineStyle: 'none' }} />
      <Text style={{ color: 'rgba(0,0,0,.4)', fontSize: t.fs(11), marginTop: 4, fontFamily: t.font }}>{when(m.createdAt)}</Text>
    </View>
  );
}

export default function MemoScreen({ t, autoFocus = 0 }) {
  const { active, done } = useMemos();
  const { width } = useWindowDimensions();
  const [draft, setDraft] = useState('');
  const [color, setColor] = useState(MEMO_COLORS[0]);
  const [showDone, setShowDone] = useState(false);
  const [box, setBox] = useState(0);
  const input = useRef(null);
  useEffect(() => { if (autoFocus) setTimeout(() => input.current?.focus(), 80); }, [autoFocus]);

  const add = () => {
    if (!draft.trim()) return input.current?.focus();
    memoStore.add({ text: draft.trim(), color });
    setDraft('');
  };
  const inner = (box || width) - 28;
  const cols = inner >= 620 ? 3 : 2;
  const noteW = Math.floor((inner - 12 * (cols - 1)) / cols);

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 14, paddingBottom: 40 }} keyboardShouldPersistTaps="handled"
      onLayout={(e) => setBox(e.nativeEvent.layout.width)}>
      <Text style={{ color: t.c.muted, fontSize: t.fs(12.5), marginBottom: 10, lineHeight: t.fs(18), fontFamily: t.font }}>
        급한 일을 포스트잇처럼 적어 두세요. 로그인해 두면 PC 바탕화면에도 똑같이 붙어요. 다 했거나 필요 없어지면 ✓ 마무리.
      </Text>

      <View style={{ backgroundColor: color, borderRadius: 6, padding: 10, marginBottom: 16 }}>
        <TextInput ref={input} value={draft} onChangeText={setDraft} multiline placeholder="📝 새 메모를 적고 ‘붙이기’" placeholderTextColor="rgba(0,0,0,.4)"
          accessibilityLabel="새 메모"
          style={{ color: INK, fontSize: t.fs(16), minHeight: 64, textAlignVertical: 'top', padding: 0, fontFamily: t.font, outlineStyle: 'none' }} />
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
          {MEMO_COLORS.map((c) => (
            <Pressable key={c} onPress={() => setColor(c)} accessibilityRole="button" accessibilityLabel="메모 색" accessibilityState={{ selected: c === color }}
              style={{ width: 36, height: 44, justifyContent: 'center' }}>
              <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: c, borderWidth: c === color ? 2.5 : 1, borderColor: c === color ? '#333' : 'rgba(0,0,0,.25)' }} />
            </Pressable>
          ))}
          <View style={{ flex: 1 }} />
          <Pressable onPress={add} accessibilityRole="button" accessibilityLabel="메모 붙이기"
            style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 18, borderRadius: 10, justifyContent: 'center', backgroundColor: pressed ? '#1f2a37' : '#2b3a4c', opacity: draft.trim() ? 1 : 0.5 })}>
            <Text style={{ color: '#fff', fontSize: t.fs(15), fontWeight: '700', fontFamily: t.font }}>붙이기</Text>
          </Pressable>
        </View>
      </View>

      <Text style={{ color: t.c.accent, fontSize: t.fs(15), fontWeight: '700', marginBottom: 10, fontFamily: t.font }}>
        붙어 있는 메모 <Text style={{ color: t.c.muted, fontWeight: '400' }}>({active.length})</Text>
      </Text>
      {active.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {active.map((m) => <Note key={m.id} t={t} m={m} width={noteW} />)}
        </View>
      ) : (
        <Text style={{ color: t.c.faint, fontSize: t.fs(14), paddingVertical: 12, fontFamily: t.font }}>붙어 있는 메모가 없어요.</Text>
      )}

      <Pressable onPress={() => setShowDone(!showDone)} accessibilityRole="button" accessibilityState={{ expanded: showDone }}
        style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, marginTop: 22 }}>
        <Text style={{ color: t.c.text, fontSize: t.fs(15), fontWeight: '600', flex: 1, fontFamily: t.font }}>
          {showDone ? '▾' : '▸'} 마무리한 메모 <Text style={{ color: t.c.muted, fontWeight: '400' }}>({done.length})</Text>
        </Text>
        {showDone && done.length > 0 && (
          <Btn t={t} small label="모두 지우기" kind="danger"
            onPress={() => confirmThen('마무리한 메모 지우기', '마무리한 메모를 모두 지울까요? PC에서도 지워져요.', '지우기', () => memoStore.remove(done.map((m) => m.id)))} />
        )}
      </Pressable>
      {showDone && (done.length ? done.map((m) => (
        <View key={m.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderColor: t.c.line }}>
          <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: m.color }} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.c.muted, fontSize: t.fs(14), textDecorationLine: 'line-through', fontFamily: t.font }} numberOfLines={2}>{m.text.trim() || '(빈 메모)'}</Text>
            <Text style={{ color: t.c.faint, fontSize: t.fs(11.5), fontFamily: t.font }}>{when(m.doneAt || m.updatedAt)}에 마무리</Text>
          </View>
          <Btn t={t} small style={{ minHeight: 44 }} label="되살리기" onPress={() => memoStore.setDone(m.id, false)} />
          <Btn t={t} small style={{ minHeight: 44 }} label="지우기" kind="danger" onPress={() => confirmThen('메모 지우기', '이 메모를 완전히 지울까요?', '지우기', () => memoStore.remove([m.id]))} />
        </View>
      )) : <Text style={{ color: t.c.faint, fontSize: t.fs(13.5), paddingVertical: 8, fontFamily: t.font }}>아직 없어요.</Text>)}
    </ScrollView>
  );
}
