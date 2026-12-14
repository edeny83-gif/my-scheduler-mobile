// 알림 수집(생활 데이터 브리지 1단계) 화면: 수집함 · 설정 · 권한 안내
import React, { useEffect, useMemo, useState } from 'react';
import { AppState, Platform, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { Btn, Input, Section } from './common';
import { collector, collectorSupported } from '../services/collector';
import SuggestionCards from './SuggestionCards';
import { keywordsFor, newRooms, passes, roomsFrom } from '../core/collect';

const DAY = 86_400_000;
const when = (ms) => {
  const d = new Date(ms), now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.toDateString() === now.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
};

function useCollector() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((x) => x + 1);
    const off = collector.subscribe(bump);
    collector.load().then(bump);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') bump(); }); // 권한 화면에서 돌아오면 다시 확인
    const iv = setInterval(bump, 10_000); // 화면을 보는 동안 새 알림 반영
    return () => { off(); sub.remove(); clearInterval(iv); };
  }, []);
  return collector;
}

const Row = ({ t, label, hint, children }) => (
  <View style={{ gap: 4 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44 }}>
      <Text style={{ color: t.c.text, fontSize: t.fs(15), flexShrink: 1, fontFamily: t.font }}>{label}</Text>
      {children}
    </View>
    {hint ? <Text style={{ color: t.c.faint, fontSize: t.fs(12), lineHeight: t.fs(17), fontFamily: t.font }}>{hint}</Text> : null}
  </View>
);
const Note = ({ t, children, color }) => <Text style={{ color: color || t.c.muted, fontSize: t.fs(13), lineHeight: t.fs(19), fontFamily: t.font }}>{children}</Text>;
const Banner = ({ t, text, onPress, tone }) => (
  <Pressable onPress={onPress} accessibilityRole="button" style={{ padding: 12, borderRadius: 10, backgroundColor: tone === 'warn' ? 'rgba(255,210,138,0.16)' : t.c.panel2, minHeight: 44, justifyContent: 'center' }}>
    <Text style={{ color: tone === 'warn' ? t.c.warn : t.c.text, fontSize: t.fs(13.5), fontFamily: t.font }}>{text}</Text>
  </Pressable>
);

// ---------------- 수집함 ----------------
function InboxTab({ t, c, goTab }) {
  const cfg = c.config;
  const perm = c.permissions();
  const recs = c.records();
  const recent = recs.filter((r) => r.at >= Date.now() - 3 * DAY).sort((a, b) => b.at - a.at).slice(0, 200);
  const fresh = newRooms(recs, cfg);
  const [msg, setMsg] = useState('');
  const mode = !cfg.enabled ? ['수집 꺼짐', t.c.faint] : cfg.upload ? ['수집 중 · 업로드 켜짐', t.c.ok] : ['수집 중 · 기록만 (폰 안에만 저장)', t.c.accent];
  const uploadNow = async () => { setMsg('올리는 중…'); const r = await c.upload(); setMsg(r.error ? '' : `${r.sent}건 올림`); };
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 60 }}>
      <SuggestionCards t={t} />
      <View style={{ height: 1, backgroundColor: t.c.line, marginVertical: 6 }} />
      <Text style={{ color: mode[1], fontSize: t.fs(14), fontWeight: '600', fontFamily: t.font }}>{mode[0]}</Text>
      {!cfg.enabled && <Banner t={t} text="설정 탭에서 '알림 수집 켜기'를 누르면 고른 앱의 알림을 모으기 시작해요 ›" onPress={() => goTab('settings')} />}
      {!perm.access && <Banner t={t} tone="warn" text="알림 읽기 권한이 꺼져 있어 아무것도 모을 수 없어요. 권한 안내 보기 ›" onPress={() => goTab('guide')} />}
      {fresh.length > 0 && <Banner t={t} tone="warn" text={`새 대화 상대·대화방이 ${fresh.length}개 있어요 (${fresh.slice(0, 3).map((x) => x.name).join(', ')}${fresh.length > 3 ? ' …' : ''}). 모을지 고르기 ›`} onPress={() => goTab('settings')} />}
      {cfg.upload && (
        <View style={{ gap: 6 }}>
          <Note t={t}>{c.status.lastUpload ? `마지막으로 올림 ${when(c.status.lastUpload)} · 지금까지 ${c.status.uploaded}건` : '아직 올린 것이 없어요'}</Note>
          {c.status.error ? <Note t={t} color={t.c.danger}>{c.status.error}</Note> : null}
          <Btn t={t} label="지금 올리기" onPress={uploadNow} style={{ alignSelf: 'flex-start' }} />
          {msg ? <Note t={t}>{msg}</Note> : null}
        </View>
      )}
      <Text style={{ color: t.c.text, fontSize: t.fs(17), fontWeight: '300', marginTop: 6, fontFamily: t.font }}>최근 3일 들어온 알림 {recent.length}건</Text>
      {recent.length === 0 && <Note t={t}>아직 들어온 알림이 없어요. 고른 앱에서 알림이 오면 여기에 보여요. 처음 1주일은 '기록만'으로 두고 어떤 알림이 들어오는지 본 뒤 키워드·대화방을 다듬어 보세요.</Note>}
      {recent.map((r) => {
        const p = passes(r, cfg);
        const sent = cfg.upload && p.ok && r.seq <= cfg.uploadFromSeq;
        const who = r.isGroup && r.room ? `${r.room} · ${r.sender || ''}` : `1:1 · ${r.sender || r.title || ''}`;
        return (
          <View key={r.seq} style={{ padding: 12, borderRadius: 10, backgroundColor: t.c.panel, gap: 4 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
              <Text style={{ color: t.c.muted, fontSize: t.fs(12.5), flexShrink: 1, fontFamily: t.font }} numberOfLines={1}>{r.app} · {who}</Text>
              <Text style={{ color: t.c.faint, fontSize: t.fs(12.5), fontFamily: t.font }}>{when(r.at)}</Text>
            </View>
            <Text style={{ color: t.c.text, fontSize: t.fs(14.5), lineHeight: t.fs(21), fontFamily: t.font }}>{r.text}{(r.len || 0) > String(r.text || '').length ? ' …' : ''}</Text>
            <Text style={{ color: p.ok ? t.c.ok : t.c.faint, fontSize: t.fs(12), fontFamily: t.font }}>{p.ok ? `✓ 통과 (${p.reason})${sent ? ' · 올림' : ''}` : `– ${p.reason}`}</Text>
          </View>
        );
      })}
    </ScrollView>
  );
}

// ---------------- 설정 ----------------
function KeywordInput({ t, app, onSave }) {
  const [v, setV] = useState(app.keywords.join(', '));
  useEffect(() => setV(app.keywords.join(', ')), [app.keywords.join(',')]);
  const save = () => onSave(v.split(/[,，\n]/).map((x) => x.trim()).filter(Boolean));
  return <Input t={t} value={v} onChangeText={setV} onEndEditing={save} onBlur={save} placeholder="키워드를 쉼표로 (비우면 모든 알림)" style={{ fontSize: t.fs(13.5) }} />;
}

function SettingsTab({ t, c }) {
  const cfg = c.config;
  const save = (patch) => c.update(patch);
  const recs = c.records();
  const rooms = useMemo(() => roomsFrom(recs, cfg), [recs.length, cfg]);
  const seen = c.seenApps().filter((a) => !cfg.apps.some((x) => x.pkg === a.pkg));
  const [alias, setAlias] = useState({ from: '', to: '' });
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState('');

  // 이 화면에서 본 대화방은 '처음 보는 대화 상대' 알림에서 뺀다
  useEffect(() => {
    const keys = rooms.map((r) => r.key).filter((k) => !cfg.knownRooms.includes(k));
    if (keys.length) save({ knownRooms: [...cfg.knownRooms, ...keys].slice(-500) });
  }, [rooms.length]);

  const setApp = (pkg, patch) => save({ apps: cfg.apps.map((a) => (a.pkg === pkg ? { ...a, ...patch } : a)) });
  const addApp = (a) => save({ apps: [...cfg.apps, { pkg: a.pkg, label: a.label, on: true, chooseRooms: false, keywords: keywordsFor(a.pkg, a.label) }] });
  const removeApp = (pkg) => save({ apps: cfg.apps.filter((a) => a.pkg !== pkg) });
  const toggleRoom = (key, v) => { const rs = { ...cfg.rooms }; if (v) rs[key] = true; else delete rs[key]; save({ rooms: rs }); };
  const addAlias = () => { if (!alias.from.trim()) return; save({ aliases: [...cfg.aliases.filter((a) => a.from !== alias.from.trim()), { from: alias.from.trim(), to: alias.to.trim() }] }); setAlias({ from: '', to: '' }); };
  const clear = async () => {
    if (!confirm) { setConfirm(true); setMsg('한 번 더 누르면 폰의 수집 기록과 서버에 올린 수집 항목을 모두 지웁니다.'); return; }
    setConfirm(false); setMsg('지우는 중…');
    const r = await c.clearAll();
    setMsg(r.serverError ? `폰 기록은 지웠지만 서버 항목은 지우지 못했습니다: ${r.serverError}` : `모두 지웠습니다${r.server ? ` (서버 ${r.server}건 포함)` : ''}.`);
  };
  const roomList = (group) => rooms.filter((r) => r.isGroup === group);

  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
      <Section t={t} title="수집">
        <Row t={t} label="알림 수집 켜기" hint="끄면 '수집 일시정지' — 새 알림을 전혀 기록하지 않아요. 이미 모은 기록은 아래 '전체 삭제'로 지워요.">
          <Switch value={cfg.enabled} onValueChange={(v) => save({ enabled: v })} />
        </Row>
        <Row t={t} label="업로드 (기본 꺼짐)" hint={cfg.upload
          ? '걸러진 항목만 이름·번호를 가린 뒤 클라우드(내 계정의 inbox)에 올려요. 켠 뒤에 들어온 알림부터 올라가요. 로그인해야 올라가요.'
          : "지금은 '기록만' 모드: 알림의 앞 50자까지만 이 폰 안에 저장하고 어디에도 보내지 않아요."}>
          <Switch value={cfg.upload} onValueChange={(v) => save({ upload: v })} />
        </Row>
      </Section>

      <Section t={t} title="모을 앱">
        <Note t={t}>켠 앱의 알림만 읽어요. 그 밖의 앱은 내용 없이 '알림을 보냈다'는 횟수만 세서 아래에 보여 줘요. 키워드가 하나라도 있어야 업로드 대상이 돼요.</Note>
        {cfg.apps.map((a) => (
          <View key={a.pkg} style={{ gap: 6, padding: 10, borderRadius: 10, backgroundColor: t.c.panel }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.c.text, fontSize: t.fs(15), fontFamily: t.font }}>{a.label}</Text>
                <Text style={{ color: t.c.faint, fontSize: t.fs(11.5) }}>{a.pkg}{a.chooseRooms ? ' · 고른 대화방만' : ''}</Text>
              </View>
              <Switch value={a.on} onValueChange={(v) => setApp(a.pkg, { on: v })} />
            </View>
            <KeywordInput t={t} app={a} onSave={(keywords) => setApp(a.pkg, { keywords })} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn t={t} kind="ghost" label={a.chooseRooms ? '대화방 고르기 끄기' : '대화방 골라서 받기'} onPress={() => setApp(a.pkg, { chooseRooms: !a.chooseRooms })} />
              <Btn t={t} kind="danger" label="목록에서 빼기" onPress={() => removeApp(a.pkg)} />
            </View>
          </View>
        ))}
        {seen.length > 0 && <Text style={{ color: t.c.muted, fontSize: t.fs(13), marginTop: 4, fontFamily: t.font }}>알림을 보낸 다른 앱 (내용은 기록하지 않음)</Text>}
        {seen.slice(0, 20).map((a) => (
          <View key={a.pkg} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.c.text, fontSize: t.fs(14), fontFamily: t.font }}>{a.label} <Text style={{ color: t.c.faint }}>· {a.count}번</Text></Text>
              <Text style={{ color: t.c.faint, fontSize: t.fs(11.5) }}>{a.pkg}</Text>
            </View>
            <Btn t={t} label="추가" onPress={() => addApp(a)} />
          </View>
        ))}
      </Section>

      <Section t={t} title="대화방 고르기">
        <Note t={t}>'고른 대화방만' 앱(카카오톡)은 체크한 방의 알림만 업로드 대상이 돼요. 목록은 실제로 알림이 온 방·사람으로 채워져요. 카카오톡에서 이름이 바뀌면 다시 골라야 해요.</Note>
        {rooms.length === 0 && <Note t={t} color={t.c.faint}>아직 알림이 온 대화방이 없어요.</Note>}
        {[[true, '단체방'], [false, '1:1 대화']].map(([grp, label]) => roomList(grp).length > 0 && (
          <View key={label} style={{ gap: 2 }}>
            <Text style={{ color: t.c.muted, fontSize: t.fs(13), fontFamily: t.font }}>{label}</Text>
            {roomList(grp).map((r) => (
              <Row key={r.key} t={t} label={`${r.name}  ·  ${r.count}건`}>
                <Switch value={!!cfg.rooms[r.key]} onValueChange={(v) => toggleRoom(r.key, v)} />
              </Row>
            ))}
          </View>
        ))}
      </Section>

      <Section t={t} title="별칭 표 (실명 → 별칭)">
        <Note t={t}>올리기 전에 폰 안에서 바꿔요. 방 이름·보낸 사람·본문 속 이름 모두 적용돼요. 별칭이 없는 사람은 '보낸이', 단체방은 '단체방'으로만 올라가요.</Note>
        {cfg.aliases.map((a) => (
          <View key={a.from} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
            <Text style={{ flex: 1, color: t.c.text, fontSize: t.fs(14), fontFamily: t.font }}>{a.from}  →  {a.to || '○○'}</Text>
            <Btn t={t} kind="danger" label="삭제" onPress={() => save({ aliases: cfg.aliases.filter((x) => x.from !== a.from) })} />
          </View>
        ))}
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Input t={t} value={alias.from} onChangeText={(v) => setAlias((x) => ({ ...x, from: v }))} placeholder="실명·방 이름" style={{ flex: 1 }} />
          <Input t={t} value={alias.to} onChangeText={(v) => setAlias((x) => ({ ...x, to: v }))} placeholder="별칭 (예: 동료A)" style={{ flex: 1 }} onSubmitEditing={addAlias} />
          <Btn t={t} label="추가" onPress={addAlias} />
        </View>
      </Section>

      <Section t={t} title="가리기">
        {[['phone', '전화번호'], ['account', '계좌·카드번호, 카드 끝자리, 잔액'], ['address', '주소(○○로 12, 101동 1203호)'], ['names', '호칭 붙은 이름(○○ 선생님, ○○님)']].map(([k, l]) => (
          <Row key={k} t={t} label={l}><Switch value={!!cfg.mask[k]} onValueChange={(v) => save({ mask: { ...cfg.mask, [k]: v } })} /></Row>
        ))}
        <Note t={t} color={t.c.faint}>가린 뒤에도 긴 숫자나 이메일 주소가 남아 있으면 그 알림은 올리지 않아요.</Note>
      </Section>

      <Section t={t} title="수집 데이터 전체 삭제">
        <Btn t={t} kind="danger" label={confirm ? '정말 모두 지우기' : '수집 데이터 전체 삭제'} onPress={clear} style={{ alignSelf: 'flex-start' }} />
        {msg ? <Note t={t}>{msg}</Note> : null}
      </Section>
    </ScrollView>
  );
}

// ---------------- 권한 안내 ----------------
function GuideTab({ t, c }) {
  const perm = c.permissions();
  const Step = ({ n, title, done, body, action, onPress }) => (
    <View style={{ gap: 6, padding: 12, borderRadius: 10, backgroundColor: t.c.panel }}>
      <Text style={{ color: done ? t.c.ok : t.c.text, fontSize: t.fs(15), fontWeight: '600', fontFamily: t.font }}>{n}. {title}{done === true ? '  ✓ 됨' : done === false ? '  — 아직' : ''}</Text>
      <Note t={t}>{body}</Note>
      {action ? <Btn t={t} label={action} onPress={onPress} style={{ alignSelf: 'flex-start' }} /> : null}
    </View>
  );
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 60 }}>
      <Note t={t}>순서대로 한 번만 해 두면 돼요. 설정 화면에서 돌아오면 ✓ 표시가 저절로 바뀌어요.</Note>
      <Step n={1} title="'제한된 설정 허용' (안드로이드 13 이상)" body="APK로 직접 설치한 앱은 알림 읽기 권한이 막혀 있어요. [앱 정보 열기] → 오른쪽 위 ⋮ 메뉴 → '제한된 설정 허용'을 누르고 잠금을 풀어 주세요. 메뉴에 없으면 이미 허용된 거예요(먼저 2번을 눌러 보면 메뉴가 생기기도 해요)."
        action="앱 정보 열기" onPress={() => c.open('app')} />
      <Step n={2} title="알림 읽기 허용" done={perm.access} body="설정 → 알림 → 기기 및 앱 알림(알림 읽기) → '내 캘린더'를 켜 주세요. 이 앱은 '모을 앱'으로 고른 앱의 알림만 읽어요."
        action="알림 읽기 설정 열기" onPress={() => c.open('access')} />
      <Step n={3} title="배터리 절전 예외" done={perm.battery} body="삼성 폰은 오래 안 쓴 앱의 서비스를 끌 수 있어요. 설정 → 배터리 → 백그라운드 사용 제한 → '절전 예외 앱'에 '내 캘린더'를 넣어 주세요. 아래 버튼은 배터리 최적화 목록을 열어요(전체 앱 → 내 캘린더 → 최적화 안 함)."
        action="배터리 설정 열기" onPress={() => c.open('battery')} />
      <Step n={4} title="카카오톡 메시지 미리보기 켜기" body="카카오톡 → 설정 → 알림 → '메시지 미리보기'가 켜져 있어야 알림에 내용이 들어와요. 모을 대화방의 알림도 켜 두세요." />
      <Section t={t} title="알림으로는 모이지 않는 것">
        <Note t={t}>• 알림을 꺼 둔 방{'\n'}• 그 방을 열어 둔 채 받은 메시지{'\n'}• 내가 보낸 메시지{'\n'}• 긴 메시지의 뒷부분, 사진(“사진”으로만 와요){'\n'}• 설치하기 전 대화{'\n'}중요한 내용은 글을 복사하거나 화면을 캡처해 AI 비서에 직접 넣어 주세요.</Note>
      </Section>
      <Note t={t} color={t.c.faint}>처음 1주일은 '기록만'으로 두고 수집함에서 어떤 알림이 들어오는지 본 뒤, 키워드·대화방·별칭을 다듬고 업로드를 켜 주세요. 학교 업무 메시지를 외부 AI로 처리해도 되는지는 학교·교육청 개인정보 지침을 먼저 확인해 주세요.</Note>
    </ScrollView>
  );
}

export default function CollectorScreen({ t, onClose }) {
  const c = useCollector();
  const [tab, setTab] = useState('inbox');
  const tabs = [['inbox', '수집함'], ['settings', '설정'], ['guide', '권한 안내']];
  return (
    <View style={{ flex: 1, backgroundColor: t.c.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 8, gap: 8 }}>
        <Text style={{ flex: 1, color: t.c.text, fontSize: t.fs(20), fontWeight: '300', paddingLeft: 4, fontFamily: t.font }}>알림 수집</Text>
        {onClose && <Btn t={t} kind="ghost" label="닫기" onPress={onClose} />}
      </View>
      {!collectorSupported ? (
        <View style={{ padding: 16, gap: 8 }}>
          <Note t={t}>{Platform.OS === 'android'
            ? '이 기능은 새 설치 파일(APK, 앱 버전 0.5.0 이상)이 필요해요. GitHub Releases의 최신 APK를 지금 앱 위에 설치하면 일정과 설정은 그대로 남아요.'
            : '알림 수집은 안드로이드 앱에서만 동작해요.'}</Note>
        </View>
      ) : (
        <>
          <View style={{ flexDirection: 'row', margin: 12, padding: 4, borderRadius: 12, backgroundColor: t.c.panel }} accessibilityRole="tablist">
            {tabs.map(([k, l]) => (
              <Pressable key={k} onPress={() => setTab(k)} accessibilityRole="tab" accessibilityState={{ selected: tab === k }}
                style={{ flex: 1, paddingVertical: 10, minHeight: 44, justifyContent: 'center', borderRadius: 9, alignItems: 'center', backgroundColor: tab === k ? t.c.panel2 : 'transparent' }}>
                <Text style={{ color: tab === k ? t.c.text : t.c.muted, fontSize: t.fs(14), fontWeight: tab === k ? '600' : '400', fontFamily: t.font }}>{l}</Text>
              </Pressable>
            ))}
          </View>
          <View style={{ flex: 1 }}>
            {tab === 'inbox' && <InboxTab t={t} c={c} goTab={setTab} />}
            {tab === 'settings' && <SettingsTab t={t} c={c} />}
            {tab === 'guide' && <GuideTab t={t} c={c} />}
          </View>
        </>
      )}
    </View>
  );
}

