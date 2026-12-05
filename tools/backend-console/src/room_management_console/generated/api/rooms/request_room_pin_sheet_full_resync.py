from http import HTTPStatus
from typing import Any

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.error_envelope import ErrorEnvelope
from ...models.request_room_pin_sheet_full_resync_response_202 import (
    RequestRoomPinSheetFullResyncResponse202,
)
from ...models.room_pin_sheet_full_resync_request import RoomPinSheetFullResyncRequest
from ...types import Response


def _get_kwargs(
    *,
    body: RoomPinSheetFullResyncRequest,
    idempotency_key: str,
) -> dict[str, Any]:
    headers: dict[str, Any] = {}
    headers["Idempotency-Key"] = idempotency_key

    _kwargs: dict[str, Any] = {
        "method": "post",
        "url": "/v1/room-pin-sheet-sync/full-resync",
    }

    _kwargs["json"] = body.to_dict()

    headers["Content-Type"] = "application/json"

    _kwargs["headers"] = headers
    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> ErrorEnvelope | RequestRoomPinSheetFullResyncResponse202 | None:
    if response.status_code == 202:
        response_202 = RequestRoomPinSheetFullResyncResponse202.from_dict(response.json())

        return response_202

    if response.status_code == 400:
        response_400 = ErrorEnvelope.from_dict(response.json())

        return response_400

    if response.status_code == 401:
        response_401 = ErrorEnvelope.from_dict(response.json())

        return response_401

    if response.status_code == 403:
        response_403 = ErrorEnvelope.from_dict(response.json())

        return response_403

    if response.status_code == 409:
        response_409 = ErrorEnvelope.from_dict(response.json())

        return response_409

    if response.status_code == 503:
        response_503 = ErrorEnvelope.from_dict(response.json())

        return response_503

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Response[ErrorEnvelope | RequestRoomPinSheetFullResyncResponse202]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    *,
    client: AuthenticatedClient,
    body: RoomPinSheetFullResyncRequest,
    idempotency_key: str,
) -> Response[ErrorEnvelope | RequestRoomPinSheetFullResyncResponse202]:
    """등록된 전체 객실의 PIN 시트 재동기화 요청

     요청 시점에 등록된 전체 객실 목록을 고정해 전용 시트에 반영합니다. 응답의 roomCount는 이번 작업의 실제 객실 수입니다. 목록이 비어 있거나 쓰기 전에 달라졌으면 처리를
    중단합니다. 시트의 값으로 객실 PIN을 변경하지 않습니다.

    Args:
        idempotency_key (str):
        body (RoomPinSheetFullResyncRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[ErrorEnvelope | RequestRoomPinSheetFullResyncResponse202]
    """

    kwargs = _get_kwargs(
        body=body,
        idempotency_key=idempotency_key,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    *,
    client: AuthenticatedClient,
    body: RoomPinSheetFullResyncRequest,
    idempotency_key: str,
) -> ErrorEnvelope | RequestRoomPinSheetFullResyncResponse202 | None:
    """등록된 전체 객실의 PIN 시트 재동기화 요청

     요청 시점에 등록된 전체 객실 목록을 고정해 전용 시트에 반영합니다. 응답의 roomCount는 이번 작업의 실제 객실 수입니다. 목록이 비어 있거나 쓰기 전에 달라졌으면 처리를
    중단합니다. 시트의 값으로 객실 PIN을 변경하지 않습니다.

    Args:
        idempotency_key (str):
        body (RoomPinSheetFullResyncRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        ErrorEnvelope | RequestRoomPinSheetFullResyncResponse202
    """

    return sync_detailed(
        client=client,
        body=body,
        idempotency_key=idempotency_key,
    ).parsed


async def asyncio_detailed(
    *,
    client: AuthenticatedClient,
    body: RoomPinSheetFullResyncRequest,
    idempotency_key: str,
) -> Response[ErrorEnvelope | RequestRoomPinSheetFullResyncResponse202]:
    """등록된 전체 객실의 PIN 시트 재동기화 요청

     요청 시점에 등록된 전체 객실 목록을 고정해 전용 시트에 반영합니다. 응답의 roomCount는 이번 작업의 실제 객실 수입니다. 목록이 비어 있거나 쓰기 전에 달라졌으면 처리를
    중단합니다. 시트의 값으로 객실 PIN을 변경하지 않습니다.

    Args:
        idempotency_key (str):
        body (RoomPinSheetFullResyncRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[ErrorEnvelope | RequestRoomPinSheetFullResyncResponse202]
    """

    kwargs = _get_kwargs(
        body=body,
        idempotency_key=idempotency_key,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    *,
    client: AuthenticatedClient,
    body: RoomPinSheetFullResyncRequest,
    idempotency_key: str,
) -> ErrorEnvelope | RequestRoomPinSheetFullResyncResponse202 | None:
    """등록된 전체 객실의 PIN 시트 재동기화 요청

     요청 시점에 등록된 전체 객실 목록을 고정해 전용 시트에 반영합니다. 응답의 roomCount는 이번 작업의 실제 객실 수입니다. 목록이 비어 있거나 쓰기 전에 달라졌으면 처리를
    중단합니다. 시트의 값으로 객실 PIN을 변경하지 않습니다.

    Args:
        idempotency_key (str):
        body (RoomPinSheetFullResyncRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        ErrorEnvelope | RequestRoomPinSheetFullResyncResponse202
    """

    return (
        await asyncio_detailed(
            client=client,
            body=body,
            idempotency_key=idempotency_key,
        )
    ).parsed
