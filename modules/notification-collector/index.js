// 알림 수집 네이티브 모듈(안드로이드 전용). 웹 미리보기나 예전 설치본(모듈 없음)에서는 null.
import { requireOptionalNativeModule } from 'expo';

export default requireOptionalNativeModule('NotificationCollector');
