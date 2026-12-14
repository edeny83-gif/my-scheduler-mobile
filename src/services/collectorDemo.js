// 웹 미리보기 전용(주소에 ?collector-demo): 알림 수집 화면을 실제 폰 없이 보기 위한 가짜 기록. 실제 앱에서는 쓰이지 않는다.
const now = Date.now();
const m = (min) => now - min * 60_000;
let records = [
  { seq: 1, at: m(200), pkg: 'com.kakao.talk', app: '카카오톡', title: '6학년 학년방', sender: '김민수', room: '6학년 학년방', isGroup: true, text: '내일까지 졸업사정 자료 제출 부탁드립니다. 14:30 협의회', len: 34 },
  { seq: 2, at: m(150), pkg: 'com.kakao.talk', app: '카카오톡', title: '엄마', sender: '엄마', room: '', isGroup: false, text: '토요일 11시 병원 예약했어', len: 15 },
  { seq: 3, at: m(120), pkg: 'com.kakao.talk', app: '카카오톡', title: '우리가족', sender: '아빠', room: '우리가족', isGroup: true, text: 'ㅋㅋ 알았어', len: 6 },
  { seq: 4, at: m(60), pkg: 'com.coupang.mobile', app: '쿠팡', title: '쿠팡', sender: '쿠팡', room: '', isGroup: false, text: '주문하신 상품이 오늘 도착 예정입니다', len: 19 },
  { seq: 5, at: m(10), pkg: 'com.kakao.talk', app: '카카오톡', title: '박선영', sender: '박선영', room: '', isGroup: false, text: '선생님 내일 회의 3시로 변경됐어요', len: 18 },
];
let config = '{}';
export const demoNative = {
  hasAccess: () => true,
  isIgnoringBattery: () => false,
  setConfig: (j) => { config = j; },
  readRecords: () => JSON.stringify(records),
  readSeen: () => JSON.stringify({ 'com.nhn.android.band': { label: '밴드', count: 4, last: m(30) }, 'com.example.hiclass': { label: '하이클래스', count: 2, last: m(90) } }),
  clearRecords: () => { records = []; },
  openAccessSettings: () => true,
  openAppDetails: () => true,
  openBatterySettings: () => true,
  _config: () => config,
};
