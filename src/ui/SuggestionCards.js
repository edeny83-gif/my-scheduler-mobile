// 제안 카드(2단계): Worker가 알림을 정리해 만든 일정·할 일 후보. 한 번 눌러 넣거나, 고쳐서 넣거나, 무시한다.
import React, { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { Btn, DateField, Input, TimeField } from './common';
import { suggestions } from '../services/suggestions';
import { DOW, atTime, hm, parseHm, parseYmd, sod, ymd } from '../core/dates';

export function useSuggestions() {
  const [st, setSt] = useState(suggestions.state);
  useEffect(() => suggestions.subscribe(setSt), []);
  return st;
}

const dateText = (s) => {
  const d = parseYmd(s);
  if (d == null) return '';
  const x = new Date(d);
  return `${x.getMonth() + 1}/${x.getDate()}(${DOW[x.getDay()]})`;
};
const stamp = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()} ${hm(ms)}`; };

function Card({ t, s }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(s.title || '');
  const [day, setDay] = useState(() => parseYmd(s.date) ?? sod(Date.now()));
  const [withTime, setWithTime] = useState(!!s.time);
  const [time, setTime] = useState(() => { const p = parseHm(s.time); return atTime(parseYmd(s.date) ?? sod(Date.now()), p || [9, 0]); });
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const edit = editing ? { title, date: ymd(day), time: withTime ? hm(time) : '' } : undefined;
  const dup = suggestions.duplicateOf(s, edit);
  const noDate = !s.date;

  const run = async (fn) => {
    setBusy(true); setMsg('');
    try { await fn(); } catch (e) { setMsg(e.message || String(e)); setBusy(false); }
  };
  const kind = s.kind === 'task' ? ['✅ 할 일', t.c.ok] : ['📅 일정', t.c.accent];
  return (
    <View style={{ padding: 12, borderRadius: 12, backgroundColor: t.c.panel, gap: 6, borderWidth: s.needsCheck ? 1 : 0, borderColor: t.c.warn }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
        <Text style={{ color: kind[1], fontSize: t.fs(12.5), fontWeight: '700', fontFamily: t.font }}>{kind[0]}{s.needsCheck ? <Text style={{ color: t.c.warn }}>  · 확인 필요</Text> : null}</Text>
        <Text style={{ color: t.c.faint, fontSize: t.fs(12), flexShrink: 1, fontFamily: t.font }} numberOfLines={1}>{s.source || s.app}{s.postedAt ? ` · ${stamp(s.postedAt)}` : ''}</Text>
      </View>
      {!editing ? (
        <>
          <Text style={{ color: t.c.text, fontSize: t.fs(16), fontWeight: '600', fontFamily: t.font }}>{s.title}</Text>
          <Text style={{ color: noDate ? t.c.warn : t.c.muted, fontSize: t.fs(13.5), fontFamily: t.font }}>
            {noDate ? '날짜를 모르겠어요 — 고쳐서 넣어 주세요' : `${dateText(s.date)}${s.time ? ` ${s.time}` : ' 종일'}`}{s.kind === 'task' && s.due ? ` · 마감 ${dateText(s.due)}` : ''}
          </Text>
        </>
      ) : (
        <View style={{ gap: 8 }}>
          <Input t={t} value={title} onChangeText={setTitle} placeholder="제목" />
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <DateField t={t} value={day} onChange={(ms) => setDay(sod(ms))} />
            <Text style={{ color: t.c.muted, fontSize: t.fs(13) }}>시간</Text>
            <Switch value={withTime} onValueChange={setWithTime} />
            {withTime && <TimeField t={t} value={time} onChange={setTime} />}
          </View>
        </View>
      )}
      {s.excerpt ? <Text style={{ color: t.c.faint, fontSize: t.fs(12.5), lineHeight: t.fs(18), fontFamily: t.font }} numberOfLines={3}>“{s.excerpt}{s.truncated ? ' …' : ''}”</Text> : null}
      {dup ? <Text style={{ color: t.c.warn, fontSize: t.fs(12.5), fontFamily: t.font }}>이미 비슷한 일정이 있어요: {dup.title}</Text> : null}
      {msg ? <Text style={{ color: t.c.danger, fontSize: t.fs(12.5), fontFamily: t.font }}>{msg}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {editing ? (
          <>
            <Btn t={t} kind="primary" label="이대로 넣기" disabled={busy || !title.trim()} onPress={() => run(() => suggestions.accept(s, edit))} />
            <Btn t={t} kind="ghost" label="취소" onPress={() => setEditing(false)} />
          </>
        ) : (
          <>
            <Btn t={t} kind="primary" label="일정에 넣기" disabled={busy} onPress={() => (noDate ? setEditing(true) : run(() => suggestions.accept(s)))} />
            <Btn t={t} label="고치기" onPress={() => setEditing(true)} />
            <Btn t={t} kind="ghost" label="무시" disabled={busy} onPress={() => run(() => suggestions.dismiss(s))} />
          </>
        )}
      </View>
    </View>
  );
}

export default function SuggestionCards({ t }) {
  const st = useSuggestions();
  if (!st.signedIn) {
    return <Text style={{ color: t.c.faint, fontSize: t.fs(13), lineHeight: t.fs(19), fontFamily: t.font }}>제안 카드는 로그인하면 보여요(설정 → 클라우드 동기화).</Text>;
  }
  const w = st.worker;
  const workerLine = !w ? ['정리 서버가 아직 한 번도 돌지 않았어요. 업로드를 켜고 Worker 설정을 마치면 30분마다 정리해요.', t.c.faint]
    : w.ok ? [`정리 서버: 마지막 정리 ${stamp(w.lastRun)} · 새 카드 ${w.suggestions || 0}개`, t.c.faint]
    : [`정리 서버 오류(${stamp(w.lastRun)}): ${w.error}`, t.c.danger];
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: t.c.text, fontSize: t.fs(17), fontWeight: '300', fontFamily: t.font }}>제안 카드 {st.pending.length}개</Text>
      <Text style={{ color: workerLine[1], fontSize: t.fs(12.5), lineHeight: t.fs(18), fontFamily: t.font }}>{workerLine[0]}</Text>
      {st.error ? <Text style={{ color: t.c.danger, fontSize: t.fs(12.5), fontFamily: t.font }}>카드를 불러오지 못했어요: {st.error}</Text> : null}
      {st.pending.length === 0 && <Text style={{ color: t.c.muted, fontSize: t.fs(13.5), fontFamily: t.font }}>지금 확인할 카드가 없어요.</Text>}
      {st.pending.map((s) => <Card key={s.id} t={t} s={s} />)}
      {st.notes.length > 0 && (
        <View style={{ gap: 4, marginTop: 4 }}>
          <Text style={{ color: t.c.muted, fontSize: t.fs(13.5), fontFamily: t.font }}>참고 (최근 7일)</Text>
          {st.notes.slice(0, 10).map((n) => (
            <Text key={n.id} style={{ color: t.c.text, fontSize: t.fs(13.5), lineHeight: t.fs(20), fontFamily: t.font }}>• {n.text} <Text style={{ color: t.c.faint }}>· {n.source}{n.date ? ` · ${dateText(n.date)}` : ''}</Text></Text>
          ))}
        </View>
      )}
    </View>
  );
}
