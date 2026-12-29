// Match the database tag before generic CONFLICT / SCHEDULE_LOCKED mappings.
// Never return diagnostic text or room-move metadata for a schedule change.
const scheduleConflicts = [
  [
    "CHECKED_OUT_RESERVATION_IMMUTABLE",
    "실제 입실 기록이 있고 자동 퇴실한 예약만 기존 입실 시각을 유지해 연장할 수 있습니다. 퇴실 기록과 새 퇴실 시각을 확인해 주세요.",
  ],
  [
    "RESERVATION_EXTENSION_ACCESS_CONFLICT",
    "청소가 시작됐거나 객실 출입 권한이 남아 있어 연장할 수 없습니다. 청소 진행 상태와 출입 권한을 확인해 주세요.",
  ],
  [
    "RESERVATION_EXTENSION_REPLAN_REQUIRED",
    "연장 후 기존 청소 배정을 유지할 수 없습니다. 같은 객실의 다른 청소 일정, 담당자의 근무일, 배정 순서와 변경 요청을 확인해 주세요.",
  ],
  [
    "CHECKOUT_INCIDENT_OPEN",
    "처리 중인 미퇴실 신고가 있습니다. 해당 신고에서 퇴실 연장 또는 퇴실 확인을 먼저 처리해 주세요.",
  ],
  [
    "OCCUPIED_RESERVATION_SCHEDULE_LOCKED",
    "이미 입실한 예약의 입실 시각은 변경할 수 없습니다. 기존 입실 시각을 유지해 주세요.",
  ],
  [
    "MANUAL_CHECKOUT_REQUIRED",
    "투숙 중인 예약의 퇴실 시각은 현재보다 늦어야 합니다. 이미 퇴실했다면 수동 퇴실로 처리해 주세요.",
  ],
] as const;

export function reservationScheduleConflict(message: string) {
  const tag = message.split(":", 1)[0];
  return scheduleConflicts.find(([code]) => tag === code);
}
