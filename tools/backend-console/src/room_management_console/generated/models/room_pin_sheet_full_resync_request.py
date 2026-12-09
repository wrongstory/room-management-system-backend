from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Literal, TypeVar, cast

from attrs import define as _attrs_define

from ..types import UNSET, Unset

T = TypeVar("T", bound="RoomPinSheetFullResyncRequest")


@_attrs_define
class RoomPinSheetFullResyncRequest:
    """
    Attributes:
        expected_version (int):
        mode (Literal['full'] | Unset): 전체 시트 복구를 명시적으로 요청할 때만 사용합니다.
    """

    expected_version: int
    mode: Literal["full"] | Unset = UNSET

    def to_dict(self) -> dict[str, Any]:
        expected_version = self.expected_version

        mode = self.mode

        field_dict: dict[str, Any] = {}

        field_dict.update(
            {
                "expectedVersion": expected_version,
            }
        )
        if mode is not UNSET:
            field_dict["mode"] = mode

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        expected_version = d.pop("expectedVersion")

        mode = cast(Literal["full"] | Unset, d.pop("mode", UNSET))
        if mode != "full" and not isinstance(mode, Unset):
            raise ValueError(f"mode must match const 'full', got '{mode}'")

        room_pin_sheet_full_resync_request = cls(
            expected_version=expected_version,
            mode=mode,
        )

        return room_pin_sheet_full_resync_request
