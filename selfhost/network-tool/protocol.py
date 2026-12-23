"""Shared snapshot contract for the collector and status service."""

import ipaddress
import json
import re

MAX_BODY = 2 * 1024 * 1024
MAX_TOPOLOGY_BODY = 8 * 1024 * 1024
MAX_DEVICES = 5000
MAX_EDGES = 10000
AGENT_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")
TOKEN = re.compile(r"[A-Za-z0-9._~+/=-]{32,512}")


class InvalidData(ValueError):
    pass


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise InvalidData("duplicate JSON key")
        result[key] = value
    return result


def reject_constant(value):
    raise InvalidData("invalid JSON constant")


def decode_json(raw):
    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object,
                          parse_constant=reject_constant)
    except (ValueError, RecursionError) as exc:
        raise InvalidData("invalid JSON") from exc


def encode_json(value):
    return json.dumps(value, ensure_ascii=True, separators=(",", ":"),
                      allow_nan=False).encode("utf-8")


def text(value, limit=512, *, nullable=False, nonempty=False):
    if value is None and nullable:
        return value
    if (not isinstance(value, str) or len(value) > limit
            or (nonempty and not value.strip())
            or any(ord(c) < 32 or 127 <= ord(c) <= 159 or 0xD800 <= ord(c) <= 0xDFFF
                   for c in value)):
        raise InvalidData("invalid string field")
    return value


def fields(value, required):
    if not isinstance(value, dict) or value.keys() != required:
        raise InvalidData("invalid object fields")


def items(value, limit):
    if not isinstance(value, list) or len(value) > limit:
        raise InvalidData("invalid collection")
    return value


def validate_snapshot(snapshot):
    fields(snapshot, {"devices", "edges"})
    ids = set()
    for device in items(snapshot["devices"], MAX_DEVICES):
        fields(device, {"id", "label", "ip", "device_type", "mac"})
        node_id = text(device["id"], 128, nonempty=True)
        if node_id in ids:
            raise InvalidData("duplicate device ID")
        ids.add(node_id)
        text(device["label"])
        ip = text(device["ip"], 128, nullable=True)
        if ip is not None:
            try:
                ipaddress.ip_address(ip)
            except ValueError as exc:
                raise InvalidData("invalid IP address") from exc
        text(device["device_type"], 128, nonempty=True)
        text(device["mac"], 128, nullable=True)
    for edge in items(snapshot["edges"], MAX_EDGES):
        fields(edge, {"source", "target", "label"})
        for key in ("source", "target"):
            if text(edge[key], 128, nonempty=True) not in ids:
                raise InvalidData("unknown edge endpoint")
        text(edge["label"])
    return snapshot


def normalize_topology(topology):
    try:
        devices = []
        for node in items(topology["nodes"], MAX_DEVICES):
            data = node["data"]
            devices.append({
                "id": node["id"],
                "label": data["label"] if data["label"] is not None else node["id"],
                "ip": data["ip"],
                "device_type": "unknown" if data["device_type"] is None else data["device_type"],
                "mac": data["mac"],
            })
        edges = [{"source": edge["source"], "target": edge["target"],
                  "label": "" if edge["label"] is None else edge["label"]}
                 for edge in items(topology["edges"], MAX_EDGES)]
    except (KeyError, TypeError) as exc:
        raise InvalidData("invalid topology") from exc
    return validate_snapshot({"devices": devices, "edges": edges})
