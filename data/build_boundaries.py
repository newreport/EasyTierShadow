#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
构建地球边界与城市点位数据。

输入（data/raw/）：
  ne_50m.geojson                     Natural Earth 1:50m 国家要素（公有领域）
  ne_50m_populated_places_simple.geojson
  cn_100000.json                     DataV 中国国界（GCJ-02）
  cn_100000_full.json                DataV 中国省级行政区（GCJ-02）
  cn_cities/*.json                   DataV 各省地级市（GCJ-02）

输出（data/out/）：
  world_countries.json   全球国家多边形（已按中国标准修正涉华争议地区）
  cn_provinces.json      中国省级边界
  cn_dashline.json       南海九段线
  places.json            城市点位
  meta.json              构建元信息

合规要求见 docs/04-地图合规说明.md：
  - 中国区域边界一律以 DataV 行政区划数据为准
  - 删除 NE 中的 China / Taiwan / Hong Kong / Macao 独立国家要素
  - 邻国要素减去中国主张区域（藏南、阿克赛钦等）
  - 保留九段线与南海诸岛
"""

import json
import math
import os
import sys
import time

from shapely.geometry import shape, mapping, Polygon, MultiPolygon, box
from shapely.ops import unary_union
from shapely.validation import make_valid


def _collect_polygons(geom, acc):
    if geom is None or geom.is_empty:
        return
    if geom.geom_type == "Polygon":
        acc.append(geom)
    elif hasattr(geom, "geoms"):
        for g in geom.geoms:
            _collect_polygons(g, acc)


def safe_geom(geom):
    """修复非法几何并只保留面要素。"""
    if geom is None or geom.is_empty:
        return None
    if not geom.is_valid:
        geom = make_valid(geom)
    polys = []
    _collect_polygons(geom, polys)
    polys = [p for p in polys if not p.is_empty and p.area > 0]
    if not polys:
        return None
    try:
        merged = unary_union(polys)
    except Exception:
        merged = unary_union([p.buffer(0) for p in polys])
    if merged.is_empty:
        return None
    if not merged.is_valid:
        merged = make_valid(merged)
    out = []
    _collect_polygons(merged, out)
    if not out:
        return None
    try:
        return unary_union(out).buffer(0)
    except Exception:
        return unary_union(out)

RAW = os.path.join(os.path.dirname(os.path.abspath(__file__)), "raw")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")

# ---------------------------------------------------------------- GCJ-02 → WGS-84

A_AXIS = 6378245.0
EE = 0.00669342162296594323


def _transform_lat(x, y):
    ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
    ret += (20.0 * math.sin(y * math.pi) + 40.0 * math.sin(y / 3.0 * math.pi)) * 2.0 / 3.0
    ret += (160.0 * math.sin(y / 12.0 * math.pi) + 320 * math.sin(y * math.pi / 30.0)) * 2.0 / 3.0
    return ret


def _transform_lon(x, y):
    ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
    ret += (20.0 * math.sin(x * math.pi) + 40.0 * math.sin(x / 3.0 * math.pi)) * 2.0 / 3.0
    ret += (150.0 * math.sin(x / 12.0 * math.pi) + 300.0 * math.sin(x / 30.0 * math.pi)) * 2.0 / 3.0
    return ret


def _delta(lon, lat):
    dlat = _transform_lat(lon - 105.0, lat - 35.0)
    dlon = _transform_lon(lon - 105.0, lat - 35.0)
    radlat = lat / 180.0 * math.pi
    magic = math.sin(radlat)
    magic = 1 - EE * magic * magic
    sqrtmagic = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((A_AXIS * (1 - EE)) / (magic * sqrtmagic) * math.pi)
    dlon = (dlon * 180.0) / (A_AXIS / sqrtmagic * math.cos(radlat) * math.pi)
    return dlon, dlat


def gcj2wgs(lon, lat, iterations=3):
    """GCJ-02 → WGS-84，迭代反解。"""
    wlon, wlat = lon, lat
    for _ in range(iterations):
        dlon, dlat = _delta(wlon, wlat)
        wlon, wlat = lon - dlon, lat - dlat
    return wlon, wlat


def convert_geom_coords(coords):
    """递归转换 GeoJSON 坐标。"""
    if isinstance(coords[0], (int, float)):
        return list(gcj2wgs(coords[0], coords[1]))
    return [convert_geom_coords(c) for c in coords]


def convert_feature(feat):
    g = feat["geometry"]
    return {"type": g["type"], "coordinates": convert_geom_coords(g["coordinates"])}


# ---------------------------------------------------------------- 输出工具

def ring_flat(ring, nd=3):
    """[(lon,lat),...] → [lon,lat,lon,lat,...]"""
    out = []
    for x, y in ring:
        out.append(round(x, nd))
        out.append(round(y, nd))
    return out


def geom_to_polys(geom, nd=3):
    """shapely geometry → [[outer_flat, hole_flat, ...], ...]"""
    if geom.is_empty:
        return []
    if geom.geom_type == "Polygon":
        geoms = [geom]
    elif geom.geom_type == "MultiPolygon":
        geoms = list(geom.geoms)
    else:
        geoms = [g for g in getattr(geom, "geoms", []) if g.geom_type == "Polygon"]
    polys = []
    for p in geoms:
        if p.is_empty or p.area <= 0:
            continue
        rings = [ring_flat(list(p.exterior.coords), nd)]
        for hole in p.interiors:
            rings.append(ring_flat(list(hole.coords), nd))
        polys.append(rings)
    return polys


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def dump_json(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    return os.path.getsize(path)


# ---------------------------------------------------------------- 主流程

def main():
    t0 = time.time()
    os.makedirs(OUT, exist_ok=True)
    report = {}

    # ---------- 1. 中国国界（DataV，GCJ-02 → WGS-84）
    cn_country = load_json(os.path.join(RAW, "cn_100000.json"))
    cn_geom_raw = shape(convert_feature(cn_country["features"][0]))
    cn_geom = safe_geom(cn_geom_raw)
    if cn_geom is None:
        raise SystemExit("中国国界几何无效，构建中止")
    report["cn_bbox"] = [round(v, 2) for v in cn_geom.bounds]

    # ---------- 2. 全球国家（NE），按中国标准修正
    ne = load_json(os.path.join(RAW, "ne_50m.geojson"))
    DROP = {"CHN", "TWN", "HKG", "MAC"}
    cn_buf = cn_geom.buffer(0.01)          # 仅用于填充几何，消除两套数据接缝
    cn_bbox = box(*cn_geom.bounds)

    # 中国输出几何（先算好，邻国需在简化后再对其裁剪，避免简化产生重叠）
    cn_out_geom = cn_geom.simplify(0.02, preserve_topology=True)
    cn_clip = cn_out_geom.buffer(0.01)

    countries = []
    dropped = []
    adjusted = []
    for feat in ne["features"]:
        p = feat["properties"]
        code = p.get("ADM0_A3") or p.get("ISO_A3") or ""
        name = p.get("NAME") or p.get("ADMIN") or code
        if code in DROP:
            dropped.append(f"{code}:{name}")
            continue
        geom = safe_geom(shape(feat["geometry"]))
        if geom is None:
            continue
        is_neighbor = geom.intersects(cn_bbox)
        if is_neighbor:
            before = geom.area
            geom = geom.difference(cn_buf)
            if geom.is_empty:
                continue
            if abs(geom.area - before) / max(before, 1e-9) > 1e-6:
                adjusted.append(f"{code}:{name}")
        tol = 0.02 if is_neighbor else 0.05
        simplified = geom.simplify(tol, preserve_topology=True)
        if is_neighbor:
            # 简化后再裁剪一次，确保最终产物与中国无重叠
            simplified = simplified.difference(cn_clip)
            if simplified.is_empty:
                continue
        polys = geom_to_polys(simplified)
        if not polys:
            continue
        countries.append({"code": code, "name": name, "polys": polys})

    # 中国要素（精确几何，未 buffer）
    countries.append({"code": "CHN", "name": "中国", "polys": geom_to_polys(cn_out_geom)})

    size = dump_json(os.path.join(OUT, "world_countries.json"), {"features": countries})
    report["countries"] = len(countries)
    report["dropped_ne_features"] = dropped
    report["adjusted_neighbors"] = adjusted
    report["world_countries_bytes"] = size

    # ---------- 3. 中国省级边界
    cn_full = load_json(os.path.join(RAW, "cn_100000_full.json"))
    provinces = []
    dashline = []
    for feat in cn_full["features"]:
        p = feat["properties"]
        name = p.get("name") or ""
        if p.get("adcode") == "100000_JD":
            g = safe_geom(shape(convert_feature(feat)))
            polys = geom_to_polys(g) if g is not None else []
            dashline.append({"polys": polys})
            continue
        if not name:
            continue
        g = safe_geom(shape(convert_feature(feat)))
        if g is None:
            continue
        g = g.simplify(0.02, preserve_topology=True)
        polys = geom_to_polys(g)
        if not polys:
            continue
        center = p.get("center") or p.get("centroid")
        c = None
        if center and len(center) == 2:
            c = gcj2wgs(center[0], center[1])
        provinces.append({
            "name": name,
            "adcode": p.get("adcode"),
            "polys": polys,
            "center": [round(c[0], 3), round(c[1], 3)] if c else None,
        })

    size = dump_json(os.path.join(OUT, "cn_provinces.json"), {"features": provinces})
    report["provinces"] = len(provinces)
    report["cn_provinces_bytes"] = size

    size = dump_json(os.path.join(OUT, "cn_dashline.json"), {"features": dashline})
    report["dashline_segments"] = sum(len(d["polys"]) for d in dashline)
    report["cn_dashline_bytes"] = size

    # ---------- 4. 城市点位
    places = []

    # 4.1 中国省级行政中心
    for pv in provinces:
        if not pv["center"]:
            continue
        places.append({
            "name": pv["name"], "lon": pv["center"][0], "lat": pv["center"][1],
            "rank": 1, "kind": "cn_province", "country": "CN",
        })

    # 4.2 中国地级市
    city_dir = os.path.join(RAW, "cn_cities")
    seen = set()
    if os.path.isdir(city_dir):
        for fn in sorted(os.listdir(city_dir)):
            if not fn.endswith(".json"):
                continue
            try:
                d = load_json(os.path.join(city_dir, fn))
            except Exception:
                continue
            for feat in d.get("features", []):
                p = feat["properties"]
                name = p.get("name") or ""
                level = p.get("level")
                if not name or level not in ("city", "district"):
                    continue
                center = p.get("center") or p.get("centroid")
                if not center or len(center) != 2:
                    continue
                lon, lat = gcj2wgs(center[0], center[1])
                key = (name, round(lon, 1), round(lat, 1))
                if key in seen:
                    continue
                seen.add(key)
                rank = 2 if level == "city" else 3
                places.append({
                    "name": name, "lon": round(lon, 3), "lat": round(lat, 3),
                    "rank": rank, "kind": "cn_city", "country": "CN",
                })

    # 4.3 台湾省主要城市（DataV 未提供台湾省下级市，坐标为 WGS-84 公开地理坐标）
    for nm, lon, lat in (("台北市", 121.5654, 25.0330), ("高雄市", 120.3014, 22.6273)):
        places.append({
            "name": nm, "lon": lon, "lat": lat,
            "rank": 2, "kind": "cn_city", "country": "CN",
        })

    # 4.4 全球城市（NE）
    pp = load_json(os.path.join(RAW, "ne_50m_populated_places_simple.geojson"))
    world = []
    for feat in pp["features"]:
        p = feat["properties"]
        pop = p.get("pop_max") or 0
        if pop < 1000000:
            continue
        lon, lat = feat["geometry"]["coordinates"][0], feat["geometry"]["coordinates"][1]
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            continue
        world.append({
            "name": p.get("name") or p.get("nameascii"),
            "lon": round(lon, 3), "lat": round(lat, 3),
            "rank": 1 if p.get("adm0cap") == 1 else 2,
            "kind": "world_city",
            "country": p.get("adm0_a3") or "",
            "pop": int(pop),
        })
    world.sort(key=lambda x: -x["pop"])
    world = world[:260]
    places.extend(world)

    size = dump_json(os.path.join(OUT, "places.json"), {"features": places})
    report["places"] = len(places)
    report["places_bytes"] = size

    report["build_seconds"] = round(time.time() - t0, 2)
    dump_json(os.path.join(OUT, "meta.json"), report)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    sys.exit(main())
