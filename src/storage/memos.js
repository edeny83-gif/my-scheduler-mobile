// 포스트잇 메모 저장소 — 폰 안(AsyncStorage)이 원본이고, 로그인하면 services/sync.js가 users/{uid}/memos와 맞춘다.
// 로직은 PC와 같은 core/memo-core.js(MemoStore). PC에서는 같은 메모가 바탕화면에 포스트잇으로 붙는다.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MemoStore } from '../core/memo-core';

const KEY = 'myscheduler.memos.v1';

class MobileMemoStore extends MemoStore {
  loaded = false;
  constructor() {
    super({ persist: (json) => AsyncStorage.setItem(KEY, JSON.stringify(json)) });
  }
  async load() {
    let data = null;
    try { const raw = await AsyncStorage.getItem(KEY); data = raw ? JSON.parse(raw) : null; } catch { data = null; }
    this.hydrate(data);
    this.loaded = true;
    return this.list();
  }
  subscribe(fn) { return this.on('change', fn); }
}

export const memos = new MobileMemoStore();
