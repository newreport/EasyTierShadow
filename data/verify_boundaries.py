#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
边界数据合规复核（对应 docs/04-地图合规说明.md 第 6 节复核清单）。

用法：python data/verify_boundaries.py
退出码 0 表示全部通过。
"""

import json
import os
import sys

from shapely.geometry import shape, Point, Polygon, MultiPolygon

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "out")

results = []


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(("PASS  " if ok else "FAIL  ") + name + (("  — " + detail) if detail else ""))


def polys_to_geom(polys):
    parts = []
    for poly in polys:
        rings = poly
        if not rings:
            continue
        outer = [(rings[0][i], rings[0][i + 1]) for i in range(0, len(rings[0]), 2)]
        holes = []
        for h in rings[1:]:
            holes.append([(h[i], h[i + 1]) for i in range(0, len(h), 2)])
        try:
            p = Polygon(outer, holes)
        except Exception:
            continue
        if not p.is_valid:
            from shapely.validation import make_valid
            p = make_valid(p)
        parts.append(p)
    if not parts:
        return None
    from shapely.ops import unary_union
    return unary_union(parts)


def main():
    world = json.load(open(os.path.join(OUT, "world_countries.json"), encoding="utf-8"))
    prov = json.load(open(os.path.join(OUT, "cn_provinces.json"), encoding="utf-8"))
    dash = json.load(open(os.path.join(OUT, "cn_dashline.json"), encoding="utf-8"))

    by_code = {f["code"]: f for f in world["features"]}
    cn = polys_to_geom(by_code["CHN"]["polys"])
    india = polys_to_geom(by_code["IND"]["polys"]) if "IND" in by_code else None

    # C1 台湾：无独立国家要素，且台湾岛在中国要素内
    check("C1-a 无 TWN/HKG/MAC 独立国家要素",
          not any(c in by_code for c in ("TWN", "HKG", "MAC")),
          "存在: " + ",".join(c for c in ("TWN", "HKG", "MAC") if c in by_code))
    taipei = Point(121.5654, 25.0330)
    check("C1-b 台北位于中国要素内", cn.contains(taipei) or cn.intersects(taipei))
    tw_prov = [p for p in prov["features"] if p.get("name") == "台湾省"]
    check("C1-c 存在台湾省省级要素", len(tw_prov) == 1)

    # C2 藏南地区（阿鲁纳恰尔邦方向）
    south_tibet = Point(93.5, 27.5)
    check("C2-a 藏南样点位于中国要素内", cn.contains(south_tibet))
    if india is not None:
        check("C2-b 藏南样点不在印度要素内", not india.contains(south_tibet))

    # C3 阿克赛钦（核心区：阿克赛钦湖一带）
    aksai = Point(79.2, 35.2)
    check("C3-a 阿克赛钦核心样点位于中国要素内", cn.contains(aksai))
    if india is not None:
        check("C3-b 阿克赛钦核心样点不在印度要素内", not india.contains(aksai))

    # C3-c 数据驱动：原始 NE 印度要素与中国重叠的区域，输出中必须已从印度移除
    try:
        raw_ne = json.load(open(os.path.join(BASE, "raw", "ne_50m.geojson"), encoding="utf-8"))
        from shapely.geometry import shape as _shape
        ind_raw = [f for f in raw_ne["features"] if f["properties"].get("ADM0_A3") == "IND"]
        if ind_raw and india is not None:
            from shapely.validation import make_valid as _mv
            g = _shape(ind_raw[0]["geometry"])
            if not g.is_valid:
                g = _mv(g)
            inter = g.intersection(cn)
            if not inter.is_empty:
                rp = inter.representative_point()
                check("C3-c 争议区域已从印度要素中移除", not india.contains(rp),
                      "代表点 (%.2f, %.2f)" % (rp.x, rp.y))
            else:
                check("C3-c 争议区域已从印度要素中移除", True, "原始数据无重叠")
    except Exception as e:
        check("C3-c 争议区域已从印度要素中移除", False, "校验异常: %s" % e)

    # C4 南海诸岛与九段线
    check("C4-a 九段线要素存在", len(dash["features"]) > 0,
          "段数=%d" % sum(len(d["polys"]) for d in dash["features"]))
    check("C4-b 中国要素南端纬度 < 4°N", cn.bounds[1] < 4.0, "南端=%.2f" % cn.bounds[1])

    # C5 香港 / 澳门为省级要素
    names = {p.get("name") for p in prov["features"]}
    check("C5 香港、澳门为省级要素",
          "香港特别行政区" in names and "澳门特别行政区" in names)
    check("C5 省级要素总数 = 34", len(prov["features"]) == 34, "实际=%d" % len(prov["features"]))

    # C6 中国与邻国无重叠
    overlap = []
    for code, feat in by_code.items():
        if code == "CHN":
            continue
        g = polys_to_geom(feat["polys"])
        if g is None:
            continue
        try:
            inter = g.intersection(cn)
        except Exception:
            continue
        if inter.is_empty:
            continue
        ratio = inter.area / max(g.area, 1e-9)
        if ratio > 0.002:
            overlap.append("%s(%.3f%%)" % (code, ratio * 100))
    check("C6 邻国与中国无显著重叠", not overlap, "重叠: " + ",".join(overlap))

    # C7 产物体积
    total = 0
    for fn in ("world_countries.json", "cn_provinces.json", "cn_dashline.json", "places.json"):
        p = os.path.join(OUT, fn)
        if os.path.exists(p):
            total += os.path.getsize(p)
    check("C7 数据总体积 < 2MB", total < 2 * 1024 * 1024, "%.2f MB" % (total / 1048576))

    failed = [r for r in results if not r[1]]
    print("\n合计 %d 项，通过 %d 项，失败 %d 项" % (len(results), len(results) - len(failed), len(failed)))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
