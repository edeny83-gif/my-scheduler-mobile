// 제안 카드(생활 데이터 브리지 2단계): Worker가 알림을 정리해 만든 users/{uid}/suggestions(status=pending)를 실시간으로 받고,
// 승인하면 기존 일정에 origin:"inbox"로 넣고, 무시하면 표시만 바꾼다. 참고(notes)와 Worker 상태도 함께 읽는다.
import { Platform } from 'react-native';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, db, firestore } from './firebase';
import { store } from '../storage/store';
import { settings } from '../storage/settings';
import { itemToEvent, findDuplicate } from '../core/convert';

const DAY = 86_400_000;
// 웹 미리보기(?collector-demo): 가짜 카드로 화면만 본다
const DEMO = Platform.OS === 'web' && typeof location !== 'undefined' && /collector-demo/.test(location.search);

class Suggestions {
  state = { signedIn: false, pending: [], notes: [], worker: null, error: '' };
  listeners = new Set();
  started = false;
  offs = [];

  subscribe(fn) { this.listeners.add(fn); this.start(); return () => this.listeners.delete(fn); }
  set(patch) { this.state = { ...this.state, ...patch }; this.listeners.forEach((fn) => fn(this.state)); }

  start() {
    if (this.started) return;
    this.started = true;
    if (DEMO) { this.set({ signedIn: true, ...require('./collectorDemo').demoSuggestions() }); return; }
    onAuthStateChanged(auth, (user) => {
      this.offs.forEach((f) => f()); this.offs = [];
      if (!user) { this.set({ signedIn: false, pending: [], notes: [], worker: null }); return; }
      this.set({ signedIn: true, error: '' });
      const col = (name) => firestore.collection(db, 'users', user.uid, name);
      const fail = (e) => this.set({ error: (e && e.message) || String(e) });
      this.offs.push(firestore.onSnapshot(firestore.query(col('suggestions'), firestore.where('status', '==', 'pending')), (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        list.sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || (a.postedAt || 0) - (b.postedAt || 0));
        this.set({ pending: list });
      }, fail));
      this.offs.push(firestore.onSnapshot(firestore.query(col('notes'), firestore.where('createdAt', '>=', Date.now() - 7 * DAY)), (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        this.set({ notes: list });
      }, fail));
      this.offs.push(firestore.onSnapshot(firestore.doc(db, 'users', user.uid, 'bridgeStatus', 'worker'), (d) => this.set({ worker: d.exists() ? d.data() : null }), () => {}));
    });
  }

  /** 카드 → 일정(저장 전 모양). edit: { title, date, time } 사용자가 고친 값 */
  toEvent(s, edit = {}) {
    const title = (edit.title ?? s.title ?? '').trim();
    const date = edit.date ?? s.date;
    const time = edit.time ?? s.time ?? '';
    const memo = [`출처: 알림 수집(${s.source || s.app || '알림'})`, s.kind === 'task' && s.due ? `마감 ${s.due}` : ''].filter(Boolean).join(' · ');
    const ev = itemToEvent({ title, date, time, kind: s.kind === 'task' ? '마감' : '', memo }, { color: settings.value.ai.color, source: 'ai' });
    return { ...ev, origin: 'inbox' };
  }

  /** 이미 비슷한 일정이 있는지(같은 날·비슷한 제목) */
  duplicateOf(s, edit) {
    try { return findDuplicate(this.toEvent(s, edit), store.list()); } catch { return null; }
  }

  async accept(s, edit) {
    const ev = this.toEvent(s, edit); // 날짜가 없거나 틀리면 여기서 오류(화면이 알려 줌)
    const id = await store.add(ev);
    await this.decide(s, { status: 'accepted', eventId: id });
    return id;
  }
  dismiss(s) { return this.decide(s, { status: 'dismissed' }); }

  async decide(s, patch) {
    if (DEMO) { this.set({ pending: this.state.pending.filter((x) => x.id !== s.id) }); return; }
    const u = auth.currentUser;
    if (!u) throw new Error('로그인이 필요합니다');
    // 화면에서는 바로 빼고, 서버 쓰기는 연결되면 저절로 올라간다
    this.set({ pending: this.state.pending.filter((x) => x.id !== s.id) });
    await firestore.updateDoc(firestore.doc(db, 'users', u.uid, 'suggestions', s.id), { ...patch, decidedAt: Date.now() });
  }
}

export const suggestions = new Suggestions();
