// 알림 수집(생활 데이터 브리지 1단계) — 설정 보관, 네이티브 기록 읽기, 업로드(켠 경우만), 전체 삭제.
// 설정은 이 폰에만 보관(AsyncStorage, 동기화 안 함). 원문 기록은 네이티브가 앱 전용 폴더에만 둔다.
// 업로드는 '업로드' 스위치를 켜고 로그인했을 때만, 걸러 내고 가린 글을 users/{uid}/inbox/{id}에 올린다.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { normalizeConfig, nativeConfig, planUpload } from '../core/collect';

const KEY = 'myscheduler.collector.v1';
const STATUS_KEY = 'myscheduler.collector.status.v1';

/** 네이티브 모듈(안드로이드, 0.5.0 이후 설치본). 웹은 ?collector-demo로 화면만 미리 본다 */
function loadNative() {
  if (Platform.OS === 'android') {
    try { return require('../../modules/notification-collector').default || null; } catch { return null; }
  }
  if (Platform.OS === 'web' && typeof location !== 'undefined' && /collector-demo/.test(location.search)) return require('./collectorDemo').demoNative;
  return null;
}
const native = loadNative();
export const collectorSupported = !!native;

class Collector {
  config = normalizeConfig({});
  status = { lastUpload: 0, uploaded: 0, error: '' };
  loaded = false;
  listeners = new Set();
  busy = null;

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { this.listeners.forEach((fn) => fn()); }

  async load() {
    if (this.loaded) return this.config;
    try { this.config = normalizeConfig(JSON.parse((await AsyncStorage.getItem(KEY)) || '{}')); } catch { this.config = normalizeConfig({}); }
    try { this.status = { ...this.status, ...JSON.parse((await AsyncStorage.getItem(STATUS_KEY)) || '{}') }; } catch { /* 처음 */ }
    this.loaded = true;
    this.pushNative();
    this.emit();
    return this.config;
  }

  pushNative() {
    if (!native) return;
    try { native.setConfig(JSON.stringify(nativeConfig(this.config))); } catch (e) { console.warn('알림 수집 설정 전달 실패', e && e.message); }
  }

  async update(patch) {
    await this.load();
    const prev = this.config;
    let next = normalizeConfig({ ...prev, ...patch });
    // 업로드를 켜는 순간: 그 전에 '기록만'으로 모은 것(앞 50자)은 올리지 않고, 앞으로 오는 것만 올린다
    if (next.upload && !prev.upload) next = { ...next, uploadFromSeq: this.maxSeq() };
    this.config = next;
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
    this.pushNative();
    this.emit();
    if (next.upload) this.uploadSoon();
    return next;
  }

  /** 폰 안의 기록(오래된 → 최근). 최근 1000개까지 */
  records() {
    if (!native) return [];
    try { return JSON.parse(native.readRecords(0) || '[]'); } catch { return []; }
  }
  maxSeq() { return this.records().reduce((m, r) => Math.max(m, r.seq || 0), this.config.uploadFromSeq); }
  /** 허용 목록에 없는 앱이 알림을 보낸 횟수(내용 없음) → 앱 고르기 */
  seenApps() {
    if (!native) return [];
    try {
      const o = JSON.parse(native.readSeen() || '{}');
      return Object.entries(o).map(([pkg, v]) => ({ pkg, label: v.label || pkg, count: v.count || 0, last: v.last || 0 })).sort((a, b) => b.last - a.last);
    } catch { return []; }
  }

  permissions() {
    if (!native) return { access: false, battery: false };
    let access = false, battery = false;
    try { access = !!native.hasAccess(); } catch { /* */ }
    try { battery = !!native.isIgnoringBattery(); } catch { /* */ }
    return { access, battery };
  }
  open(which) {
    if (!native) return false;
    const f = { access: 'openAccessSettings', app: 'openAppDetails', battery: 'openBatterySettings' }[which];
    try { return native[f](); } catch { return false; }
  }

  async setStatus(patch) {
    this.status = { ...this.status, ...patch };
    await AsyncStorage.setItem(STATUS_KEY, JSON.stringify(this.status));
    this.emit();
  }

  uploadSoon() { setTimeout(() => this.upload().catch(() => {}), 500); }

  /** 업로드를 켠 경우: 새 기록 중 걸러진 것만 가려서 올린다. 못 올리면 다음에 다시(기록은 폰에 남아 있음) */
  upload() {
    if (this.busy) return this.busy;
    this.busy = (async () => {
      try {
        await this.load();
        const cfg = this.config;
        if (!native || !cfg.enabled || !cfg.upload) return { sent: 0 };
        const { auth, db, firestore } = require('./firebase');
        await auth.authStateReady();
        const user = auth.currentUser;
        if (!user) { await this.setStatus({ error: '로그인하지 않아 올리지 못했습니다(기록은 폰에 남아 있음)' }); return { sent: 0 }; }
        const recs = this.records();
        const top = recs.reduce((m, r) => Math.max(m, r.seq || 0), cfg.uploadFromSeq);
        const plan = planUpload(recs, cfg);
        for (let i = 0; i < plan.length; i += 400) {
          const b = firestore.writeBatch(db);
          for (const x of plan.slice(i, i + 400)) b.set(firestore.doc(db, 'users', user.uid, 'inbox', x.id), x.doc);
          await b.commit();
        }
        if (top > cfg.uploadFromSeq) {
          this.config = { ...this.config, uploadFromSeq: top };
          await AsyncStorage.setItem(KEY, JSON.stringify(this.config));
        }
        await this.setStatus({ lastUpload: Date.now(), uploaded: (this.status.uploaded || 0) + plan.length, error: '' });
        return { sent: plan.length };
      } catch (e) {
        await this.setStatus({ error: `올리지 못했습니다: ${(e && e.message) || e}` });
        return { sent: 0, error: e };
      } finally { this.busy = null; }
    })();
    return this.busy;
  }

  /** 수집 데이터 전체 삭제: 폰 안의 기록 + (로그인했다면) 서버 inbox 문서 */
  async clearAll() {
    let server = 0, serverError = '';
    if (native) { try { native.clearRecords(); } catch { /* */ } }
    try {
      const { auth, db, firestore } = require('./firebase');
      const user = auth.currentUser;
      if (user) {
        const snap = await firestore.getDocs(firestore.collection(db, 'users', user.uid, 'inbox'));
        const refs = []; snap.forEach((d) => refs.push(d.ref));
        for (let i = 0; i < refs.length; i += 400) {
          const b = firestore.writeBatch(db);
          refs.slice(i, i + 400).forEach((r) => b.delete(r));
          await b.commit();
        }
        server = refs.length;
      }
    } catch (e) { serverError = (e && e.message) || String(e); }
    await this.update({ knownRooms: [], rooms: this.config.rooms });
    await this.setStatus({ uploaded: 0, lastUpload: 0, error: '' });
    return { server, serverError };
  }
}

export const collector = new Collector();
