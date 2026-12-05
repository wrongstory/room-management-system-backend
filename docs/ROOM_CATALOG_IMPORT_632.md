# 객실 타입·호실 Excel 일괄 등록 (#632)

이 문서는 백엔드 개발 후보의 계약이다. 운영 반영 여부는 해당 릴리스 및 운영 Swagger에서 확인한다. 개발자는 빈 양식을 받아 카탈로그를 검토한 뒤 확정한다. 청소 기준은 업무 관리자가 별도로 작성·게시한다. [백엔드 이슈](https://github.com/wrongstory/room-management-system-backend/issues/632) · [프런트 작업](https://github.com/makee-ham/room-management-system/issues/362)

## 개발자 API

세 경로는 모두 비밀번호 변경을 완료한 활성 개발자 세션 전용이며 응답은 `Cache-Control: no-store`다.

| 작업 | 요청 | 결과 |
|---|---|---|
| 빈 양식 다운로드 | `GET /v1/developer/room-catalog/import/template` | `room-catalog-template.xlsx`. ‘객실 타입’과 ‘객실’ 두 시트. 데이터가 없는 빈 양식 |
| 미리보기 | `POST /v1/developer/room-catalog/import/preview`에 두 시트를 읽은 JSON | `preview.rows`에 시트, 원본 행 번호, `new/unchanged/error`, 오류 사유. `counts`는 신규 타입·호실, 동일 행, 오류 수. 오류가 없으면 5분 유효한 `impactFingerprint`와 `expiresAt` |
| 일괄 등록 | `POST /v1/developer/room-catalog/import/apply`에 `{...미리보기요청, impactFingerprint: 미리보기응답.preview.impactFingerprint}`, 헤더 `Idempotency-Key` | `result.createdTypes`, `createdRooms`, `skippedRows`. 같은 본문·키 재전송은 확정 결과를 재사용 |

프런트는 XLSX를 파싱해 원본 시트의 실제 행 번호(헤더 다음 2행부터)를 보낸다. 파일명·전체 파일·수식·다른 열·PIN·예약 자료는 보내지 않는다. 한 시트 최대 500행, 두 시트 중 하나 이상에 데이터가 필요하며 미리보기 본문은 최대 256 KiB, 확정 본문은 확인값을 포함해 최대 262,272바이트다. 등록되지 않은 타입을 참조하거나 호실 타입이 다르면 행 오류가 발생한다. 같은 파일 안의 중복도 행별로 표시한다. 오류가 한 건이라도 있으면 확인값을 발급하지 않는다.

| 시트 | 열 → JSON 필드 |
|---|---|
| 객실 타입 (`roomTypes`) | 타입 코드 → `code`, 타입명 → `name`, 기준 인원 → `baseOccupancy`, 최대 인원 → `maxOccupancy`, 기본 청소 시간(분) → `defaultDurationMinutes`, 기본 청소 단가(원) → `baseCleaningFee` |
| 객실 (`rooms`) | 호실 → `roomNumber`, 타입 코드 → `roomTypeCode` |

호실 번호는 ASCII 숫자로 구성된 1~4자리 **문자열**이다. ‘1’, ‘001’, ‘0001’은 서로 다른 객실이다. ‘1234’는 등록할 수 있고 ‘12345’는 행 오류로 표시한다. Excel에서 호실을 숫자로 입력해 자리수가 손실되면 원래 값을 추측하지 말고 텍스트 입력을 안내한다. 양식의 해당 열은 텍스트 서식이다. 신규 타입의 단가와 기본 시간은 입력값을 사용하며, 기존 타입의 단가·시간·정원 변경은 전용 관리 절차를 사용한다. 기존과 다른 내용은 충돌로 표시한다.

```json
{
  "roomTypes": [
    {"rowNumber":2,"code":"testSuite","name":"합성 스위트","baseOccupancy":2,"maxOccupancy":4,"defaultDurationMinutes":45,"baseCleaningFee":12000}
  ],
  "rooms": [
    {"rowNumber":2,"roomNumber":"001","roomTypeCode":"testSuite"},
    {"rowNumber":3,"roomNumber":"0001","roomTypeCode":"testSuite"}
  ]
}
```

미리보기 저장소에는 엑셀 행 원문을 보관하지 않는다. 확정은 같은 두 시트와 행 순서를 다시 보내고, 서버는 확인값에 연결된 행 지문을 대조한 뒤 타입과 호실을 한 트랜잭션에서 등록한다. 미리보기 후 파일을 수정했다면 새로 미리본다. 미리본 카탈로그의 관련 버전이나 대상이 바뀌면 `409`를 표시하고 다시 미리본다. 같은 요청의 응답 유실은 기존 키·본문으로 재시도한다. 다시 미리보기 후 확정하는 새 동작에는 새 키를 쓴다. 빈 행, 동일 행, 취소된 파일 선택을 기존 호실 삭제나 편집으로 해석하지 않는다. 새 호실은 기존 단건 생성과 같이 ‘운영 정보 확인 대기’ 상태이다.

## 청소 기준과 사진

등록 직후 새 타입의 퇴실청소 기준은 미게시다. 기존 관리자용 청소 템플릿 조회·게시 절차에서 해당 타입의 기준을 직접 작성한다. 기본 증빙과 선택 증빙의 역할 및 수량 한도를 유지하며, 새 타입의 일반 청소 지시문을 입력한다. 게시 전에는 자동 추천 및 수동 배정에서 사유를 표시한다. 게시 후에는 최신 배정과 카탈로그를 다시 조회한다. 기존 네 타입의 게시본·과거 사진 스냅숏·수당과 검수 반려 정책을 보존한다. 추가·재실청소처럼 별도의 기준을 쓰는 작업에 퇴실 기준을 복사하지 않는다.

청소 사진 및 승인 후 특이사항 증빙은 등록된 호실 문자열을 그대로 Drive 하위 폴더와 저장 파일명에 사용한다. 확장 전의 세 자리 자료와 파일 식별자는 그대로 유효하다. 과거 파일 일괄 변경은 없다.

미리보기는 객실 정보와 행을 저장하지 않는다. 확인값은 현재 개발자·로그인 세션, 파일 내용과 카탈로그 상태에 연결되며 5분 동안 유효하다. 확정이 성공해야 처리 이력이 생긴다.

v1.0.14 통합 후보에서 전용 PIN 시트 전체 재동기화는 요청 시점의 등록 객실 수를 사용한다. 객실 등록과 전체 재동기화는 별도 요청이다. 운영 Google 시트 쓰기와 정기 실행은 전용 대상 및 권한 확인 후 별도로 활성화한다. [백엔드 #642](https://github.com/wrongstory/room-management-system-backend/issues/642)

## DB 검증 계획

1. DB 실행 없이 Node 전체 테스트, 타입 검사·빌드, Swagger, migration manifest 및 SQL 정적 검사를 수행한다. `npm run edge:check`에서 실제 API 번들과 진단용 번들이 각각 20,000,000바이트 미만인지 확인한다. `node scripts/check-edge-functions.mjs --report-bundle-only`로 생성된 보고 모듈의 동작과 진단용 번들 크기를 별도로 확인할 수 있다.
2. 승인된 최종 격리 DB에서 기존 카탈로그 보존, 100개 이상 등록, 동일 파일, 권한 부족과 세션 변경, 동시 요청·응답 유실, 미게시/게시 후 수동·자동 배정을 검증한다. 합성 사진과 특이사항에서 네 자리 번호와 앞자리 0의 실제 DB 파일명·폴더를 확인한다.
3. 운영 마이그레이션은 별도 승인 후 릴리스 이력 일치를 확인해 실행한다. 검증·배포가 끝나면 프런트는 양식 → 미리보기 → 확정 → 재조회 순으로 연결한다.
