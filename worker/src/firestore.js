// Firestore REST API (서비스 계정). Firebase 무료 요금제라 Cloud Functions 대신 이 Worker가 서버 역할을 한다.
// 서비스 계정은 보안 규칙의 영향을 받지 않으므로, 이 코드는 USER_UID 한 사람의 데이터만 다룬다.

const b64url = (bytes) => {
  let s = '';
  const a = bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(bytes);
  for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

function pemToDer(pem) {
  const body = String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 서비스 계정 JSON(문자열) → { clientEmail, privateKey, projectId } */
export function readServiceAccount(json) {
  let sa;
  try { sa = typeof json === 'string' ? JSON.parse(json) : json; } catch { throw new Error('FIREBASE_SERVICE_ACCOUNT가 JSON 형식이 아닙니다'); }
  if (!sa || !sa.client_email || !sa.private_key || !sa.project_id) throw new Error('FIREBASE_SERVICE_ACCOUNT에 client_email·private_key·project_id가 없습니다');
  return { clientEmail: sa.client_email, privateKey: sa.private_key.replace(/\\n/g, '\n'), projectId: sa.project_id };
}

/** 서비스 계정으로 Google 접근 토큰 받기(1시간 유효) */
export async function getAccessToken(sa, { fetch: f = fetch, now = Date.now() } = {}) {
  const iat = Math.floor(now / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.clientEmail, scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600,
  }));
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.privateKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`)));
  const res = await f('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${header}.${claims}.${b64url(sig)}`,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`Google 로그인 실패(${res.status}): ${j.error_description || j.error || ''}`.trim());
  return j.access_token;
}

// ---------- 값 변환 (Firestore REST ↔ JS) ----------
export function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  if (typeof v === 'object') return { mapValue: { fields: toFields(v) } };
  return { stringValue: String(v) };
}
export const toFields = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toValue(v)]));

export function fromValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return !!v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return Date.parse(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
  return null;
}
export const fromFields = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, fromValue(v)]));

/** users/{uid} 아래만 다루는 작은 Firestore 클라이언트 */
export class Firestore {
  constructor({ projectId, uid, token, fetch: f = fetch }) {
    if (!/^[A-Za-z0-9_-]{6,128}$/.test(String(uid || ''))) throw new Error('USER_UID가 올바르지 않습니다');
    this.root = `projects/${projectId}/databases/(default)/documents`;
    this.user = `${this.root}/users/${uid}`;
    this.base = 'https://firestore.googleapis.com/v1';
    this.token = token;
    this.f = f;
    this.reads = 0;
    this.writes = 0;
  }

  async call(path, body) {
    const res = await this.f(`${this.base}/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Firestore 오류(${res.status}): ${(j.error && j.error.message) || ''}`.trim());
    return j;
  }

  /**
   * users/{uid}/{collection} 조회. filters: [[필드, 'EQUAL'|'LESS_THAN'|'GREATER_THAN_OR_EQUAL'…, 값]]
   * → [{ id, name, data }]
   */
  async query(collection, filters = [], { limit } = {}) {
    const f = filters.map(([field, op, value]) => ({ fieldFilter: { field: { fieldPath: field }, op, value: toValue(value) } }));
    const structuredQuery = { from: [{ collectionId: collection }] };
    if (f.length === 1) structuredQuery.where = f[0];
    else if (f.length > 1) structuredQuery.where = { compositeFilter: { op: 'AND', filters: f } };
    if (limit) structuredQuery.limit = limit;
    const rows = await this.call(`${this.user}:runQuery`, { structuredQuery });
    const out = [];
    for (const r of Array.isArray(rows) ? rows : []) {
      if (!r.document) continue;
      const name = r.document.name;
      out.push({ id: name.split('/').pop(), name, data: fromFields(r.document.fields) });
    }
    this.reads += Math.max(1, out.length); // 결과가 없어도 1건으로 센다(요금 계산 방식)
    return out;
  }

  docName(collection, id) { return `${this.user}/${collection}/${id}`; }

  /** 쓰기 여러 개를 한 번에(최대 500). ops: { set:[col,id,data] } | { patch:[col,id,data] } | { del:[col,id] } */
  async commit(ops) {
    for (let i = 0; i < ops.length; i += 450) {
      const writes = ops.slice(i, i + 450).map((op) => {
        if (op.del) return { delete: this.docName(...op.del) };
        const [col, id, data] = op.set || op.patch;
        const w = { update: { name: this.docName(col, id), fields: toFields(data) } };
        if (op.patch) { w.updateMask = { fieldPaths: Object.keys(data) }; w.currentDocument = { exists: true }; }
        return w;
      });
      await this.call(`${this.root}:commit`, { writes });
      this.writes += writes.length;
    }
  }
}
