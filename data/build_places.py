#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
构建「标注层」数据：国家标签、一级行政区边界与标签、城市点位。
全部带 9 语言名称，顺序固定为 LANGS。

输入（data/raw/）：
  ne_50m.geojson                      Natural Earth 1:50m 国家要素
  ne_50m_admin_1.geojson              Natural Earth 1:50m 一级行政区
  ne_50m_places.geojson               Natural Earth 1:50m 城市点位
  cn_100000_full.json                 DataV 中国省级行政区（GCJ-02）
  cn_cities/*.json                    DataV 各省地级市（GCJ-02）

依赖已有产物（data/out/）：
  world_countries.json                已按中国标准修正的国家多边形
  cn_provinces.json                   中国省级边界与中心点

输出（data/out/）：
  countries.json   国家标签（多语言名 + 标注点 + 优先级）
  admin1.json      美/加/俄/巴一级行政区边界与标签
  places.json      城市点位（中国 GDP 百强 + 省会 + 全球城市）

合规要求见 docs/04-地图合规说明.md：
  - 中国城市一律取自 DataV 行政区划数据（GCJ-02 → WGS-84）
  - 落在修正后中国要素内的 Natural Earth 城市一律剔除
  - 一级行政区边界按修正后的国家要素裁剪，避免在中国境内出现外国区划线
"""

import json
import math
import os
import sys
import time

from shapely.geometry import shape, Point, Polygon, MultiPolygon
from shapely.ops import unary_union
from shapely.validation import make_valid

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "raw")
OUT = os.path.join(HERE, "out")

# 语言顺序即 names 数组下标，全局固定
LANGS = ["zh", "en", "ja", "fr", "ko", "de", "es", "it", "fa"]

NE_FIELD = {
    "zh": "NAME_ZH", "en": "NAME_EN", "ja": "NAME_JA", "fr": "NAME_FR",
    "ko": "NAME_KO", "de": "NAME_DE", "es": "NAME_ES", "it": "NAME_IT",
    "fa": "NAME_FA",
}
NE_FIELD_LOWER = {k: v.lower() for k, v in NE_FIELD.items()}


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
    wlon, wlat = lon, lat
    for _ in range(iterations):
        dlon, dlat = _delta(wlon, wlat)
        wlon, wlat = lon - dlon, lat - dlat
    return wlon, wlat


# ---------------------------------------------------------------- 几何工具

def _collect_polygons(geom, acc):
    if geom is None or geom.is_empty:
        return
    if geom.geom_type == "Polygon":
        acc.append(geom)
    elif hasattr(geom, "geoms"):
        for g in geom.geoms:
            _collect_polygons(g, acc)


def safe_geom(geom):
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


def ring_flat(ring, nd=3):
    out = []
    for x, y in ring:
        out.append(round(x, nd))
        out.append(round(y, nd))
    return out


def geom_to_polys(geom, nd=3):
    if geom is None or geom.is_empty:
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


def flat_to_geom(polys):
    """[[outer_flat, hole_flat...]] → shapely geometry"""
    parts = []
    for rings in polys:
        if not rings or len(rings[0]) < 6:
            continue
        ext = [(rings[0][i], rings[0][i + 1]) for i in range(0, len(rings[0]), 2)]
        holes = []
        for h in rings[1:]:
            if len(h) >= 6:
                holes.append([(h[i], h[i + 1]) for i in range(0, len(h), 2)])
        try:
            parts.append(Polygon(ext, holes))
        except Exception:
            continue
    if not parts:
        return None
    return safe_geom(MultiPolygon(parts) if len(parts) > 1 else parts[0])


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def dump_json(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    return os.path.getsize(path)


def names_from_ne(props, lower=False):
    """按 LANGS 顺序抽取多语言名称，缺失回退到英文/原始名。"""
    fmap = NE_FIELD_LOWER if lower else NE_FIELD
    base = props.get("name") if lower else props.get("NAME")
    ascii_ = props.get("nameascii") if lower else props.get("NAMEASCII")
    en = props.get(fmap["en"]) or base or ascii_ or ""
    out = []
    for lang in LANGS:
        v = props.get(fmap[lang])
        if not v:
            v = en
        out.append(v)
    return out


def pick(props, key_upper, key_lower=None):
    if key_upper in props:
        return props.get(key_upper)
    if key_lower and key_lower in props:
        return props.get(key_lower)
    return None


# ---------------------------------------------------------------- 中国地名字典

# 34 个省级行政区：中文名取自 DataV，其余语言为通行译名
CN_PROVINCES = {
    "北京市": ("Beijing", "北京市", "Pékin", "베이징시", "Peking", "Pekín", "Pechino", "پکن"),
    "天津市": ("Tianjin", "天津市", "Tianjin", "톈진시", "Tianjin", "Tianjin", "Tianjin", "تیانجین"),
    "河北省": ("Hebei", "河北省", "Hebei", "허베이성", "Hebei", "Hebei", "Hebei", "هبئی"),
    "山西省": ("Shanxi", "山西省", "Shanxi", "산시성", "Shanxi", "Shanxi", "Shanxi", "شانشی"),
    "内蒙古自治区": ("Inner Mongolia", "内モンゴル自治区", "Mongolie-Intérieure", "내몽골자치구",
                "Innere Mongolei", "Mongolia Interior", "Mongolia Interna", "مغولستان داخلی"),
    "辽宁省": ("Liaoning", "遼寧省", "Liaoning", "랴오닝성", "Liaoning", "Liaoning", "Liaoning", "لیائونینگ"),
    "吉林省": ("Jilin", "吉林省", "Jilin", "지린성", "Jilin", "Jilin", "Jilin", "جیلین"),
    "黑龙江省": ("Heilongjiang", "黒竜江省", "Heilongjiang", "헤이룽장성", "Heilongjiang",
               "Heilongjiang", "Heilongjiang", "هیلونگجیانگ"),
    "上海市": ("Shanghai", "上海市", "Shanghai", "상하이시", "Shanghai", "Shanghái", "Shanghai", "شانگهای"),
    "江苏省": ("Jiangsu", "江蘇省", "Jiangsu", "장쑤성", "Jiangsu", "Jiangsu", "Jiangsu", "جیانگسو"),
    "浙江省": ("Zhejiang", "浙江省", "Zhejiang", "저장성", "Zhejiang", "Zhejiang", "Zhejiang", "ژجیانگ"),
    "安徽省": ("Anhui", "安徽省", "Anhui", "안후이성", "Anhui", "Anhui", "Anhui", "آنهوئی"),
    "福建省": ("Fujian", "福建省", "Fujian", "푸젠성", "Fujian", "Fujian", "Fujian", "فوجیان"),
    "江西省": ("Jiangxi", "江西省", "Jiangxi", "장시성", "Jiangxi", "Jiangxi", "Jiangxi", "جیانگشی"),
    "山东省": ("Shandong", "山東省", "Shandong", "산둥성", "Shandong", "Shandong", "Shandong", "شاندونگ"),
    "河南省": ("Henan", "河南省", "Henan", "허난성", "Henan", "Henan", "Henan", "هنان"),
    "湖北省": ("Hubei", "湖北省", "Hubei", "후베이성", "Hubei", "Hubei", "Hubei", "هوبئی"),
    "湖南省": ("Hunan", "湖南省", "Hunan", "후난성", "Hunan", "Hunan", "Hunan", "هونان"),
    "广东省": ("Guangdong", "広東省", "Guangdong", "광둥성", "Guangdong", "Cantón", "Guangdong", "گوانگدونگ"),
    "广西壮族自治区": ("Guangxi", "広西チワン族自治区", "Guangxi", "광시좡족자치구",
                 "Guangxi", "Guangxi", "Guangxi", "گوانگشی"),
    "海南省": ("Hainan", "海南省", "Hainan", "하이난성", "Hainan", "Hainan", "Hainan", "هاینان"),
    "重庆市": ("Chongqing", "重慶市", "Chongqing", "충칭시", "Chongqing", "Chongqing", "Chongqing", "چونگ‌کینگ"),
    "四川省": ("Sichuan", "四川省", "Sichuan", "쓰촨성", "Sichuan", "Sichuan", "Sichuan", "سیچوآن"),
    "贵州省": ("Guizhou", "貴州省", "Guizhou", "구이저우성", "Guizhou", "Guizhou", "Guizhou", "گوئیژو"),
    "云南省": ("Yunnan", "雲南省", "Yunnan", "윈난성", "Yunnan", "Yunnan", "Yunnan", "یوننان"),
    "西藏自治区": ("Tibet", "チベット自治区", "Tibet", "티베트자치구", "Tibet", "Tíbet", "Tibet", "تبت"),
    "陕西省": ("Shaanxi", "陝西省", "Shaanxi", "산시성", "Shaanxi", "Shaanxi", "Shaanxi", "شاانشی"),
    "甘肃省": ("Gansu", "甘粛省", "Gansu", "간쑤성", "Gansu", "Gansu", "Gansu", "گانسو"),
    "青海省": ("Qinghai", "青海省", "Qinghai", "칭하이성", "Qinghai", "Qinghai", "Qinghai", "چینگهای"),
    "宁夏回族自治区": ("Ningxia", "寧夏回族自治区", "Ningxia", "닝샤후이족자치구",
                 "Ningxia", "Ningxia", "Ningxia", "نینگشیا"),
    "新疆维吾尔自治区": ("Xinjiang", "新疆ウイグル自治区", "Xinjiang", "신장웨이우얼자치구",
                  "Xinjiang", "Xinjiang", "Xinjiang", "سین‌کیانگ"),
    "台湾省": ("Taiwan", "台湾省", "Taïwan", "대만성", "Taiwan", "Taiwán", "Taiwan", "تایوان"),
    "香港特别行政区": ("Hong Kong", "香港特別行政区", "Hong Kong", "홍콩특별행정구",
                 "Hongkong", "Hong Kong", "Hong Kong", "هنگ‌کنگ"),
    "澳门特别行政区": ("Macao", "マカオ特別行政区", "Macao", "마카오특별행정구",
                 "Macau", "Macao", "Macao", "ماکائو"),
}

# 2024 年 GDP 百强城市（地级及以上，含直辖市）
# 顺序即排名；元组为 (中文名, 拼音/英文, 日文, 韩文)
CN_TOP100 = [
    ("上海", "Shanghai", "上海市", "상하이"),
    ("北京", "Beijing", "北京市", "베이징"),
    ("深圳", "Shenzhen", "深圳市", "선전"),
    ("重庆", "Chongqing", "重慶市", "충칭"),
    ("广州", "Guangzhou", "広州市", "광저우"),
    ("苏州", "Suzhou", "蘇州市", "쑤저우"),
    ("成都", "Chengdu", "成都市", "청두"),
    ("杭州", "Hangzhou", "杭州市", "항저우"),
    ("武汉", "Wuhan", "武漢市", "우한"),
    ("南京", "Nanjing", "南京市", "난징"),
    ("宁波", "Ningbo", "寧波市", "닝보"),
    ("天津", "Tianjin", "天津市", "톈진"),
    ("青岛", "Qingdao", "青島市", "칭다오"),
    ("无锡", "Wuxi", "無錫市", "우시"),
    ("长沙", "Changsha", "長沙市", "창사"),
    ("郑州", "Zhengzhou", "鄭州市", "정저우"),
    ("福州", "Fuzhou", "福州市", "푸저우"),
    ("济南", "Jinan", "済南市", "지난"),
    ("合肥", "Hefei", "合肥市", "허페이"),
    ("佛山", "Foshan", "佛山市", "포산"),
    ("西安", "Xi'an", "西安市", "시안"),
    ("泉州", "Quanzhou", "泉州市", "취안저우"),
    ("南通", "Nantong", "南通市", "난통"),
    ("东莞", "Dongguan", "東莞市", "둥관"),
    ("常州", "Changzhou", "常州市", "창저우"),
    ("烟台", "Yantai", "煙台市", "옌타이"),
    ("唐山", "Tangshan", "唐山市", "탕산"),
    ("温州", "Wenzhou", "温州市", "원저우"),
    ("徐州", "Xuzhou", "徐州市", "쉬저우"),
    ("大连", "Dalian", "大連市", "다롄"),
    ("沈阳", "Shenyang", "瀋陽市", "선양"),
    ("厦门", "Xiamen", "厦門市", "샤먼"),
    ("绍兴", "Shaoxing", "紹興市", "사오싱"),
    ("昆明", "Kunming", "昆明市", "쿤밍"),
    ("石家庄", "Shijiazhuang", "石家荘市", "스자좡"),
    ("潍坊", "Weifang", "濰坊市", "웨이팡"),
    ("扬州", "Yangzhou", "揚州市", "양저우"),
    ("南昌", "Nanchang", "南昌市", "난창"),
    ("盐城", "Yancheng", "塩城市", "옌청"),
    ("长春", "Changchun", "長春市", "창춘"),
    ("嘉兴", "Jiaxing", "嘉興市", "자싱"),
    ("榆林", "Yulin", "楡林市", "위린"),
    ("泰州", "Taizhou", "泰州市", "타이저우"),
    ("金华", "Jinhua", "金華市", "진화"),
    ("台州", "Taizhou", "台州市", "타이저우"),
    ("临沂", "Linyi", "臨沂市", "린이"),
    ("鄂尔多斯", "Ordos", "オルドス市", "어얼둬스"),
    ("宜昌", "Yichang", "宜昌市", "이창"),
    ("惠州", "Huizhou", "惠州市", "후이저우"),
    ("襄阳", "Xiangyang", "襄陽市", "샹양"),
    ("漳州", "Zhangzhou", "漳州市", "장저우"),
    ("哈尔滨", "Harbin", "ハルビン市", "하얼빈"),
    ("南宁", "Nanning", "南寧市", "난닝"),
    ("济宁", "Jining", "済寧市", "지닝"),
    ("洛阳", "Luoyang", "洛陽市", "뤄양"),
    ("贵阳", "Guiyang", "貴陽市", "구이양"),
    ("保定", "Baoding", "保定市", "바오딩"),
    ("镇江", "Zhenjiang", "鎮江市", "전장"),
    ("太原", "Taiyuan", "太原市", "타이위안"),
    ("淮安", "Huai'an", "淮安市", "화이안"),
    ("岳阳", "Yueyang", "岳陽市", "웨양"),
    ("芜湖", "Wuhu", "蕪湖市", "우후"),
    ("遵义", "Zunyi", "遵義市", "쭌이"),
    ("淄博", "Zibo", "淄博市", "쯔보"),
    ("南阳", "Nanyang", "南陽市", "난양"),
    ("菏泽", "Heze", "菏沢市", "허쩌"),
    ("宿迁", "Suqian", "宿遷市", "쑤첸"),
    ("沧州", "Cangzhou", "滄州市", "창저우"),
    ("邯郸", "Handan", "邯鄲市", "한단"),
    ("连云港", "Lianyungang", "連雲港市", "롄윈강"),
    ("包头", "Baotou", "包頭市", "바오터우"),
    ("常德", "Changde", "常徳市", "창더"),
    ("乌鲁木齐", "Urumqi", "ウルムチ市", "우루무치"),
    ("衡阳", "Hengyang", "衡陽市", "형양"),
    ("珠海", "Zhuhai", "珠海市", "주하이"),
    ("湖州", "Huzhou", "湖州市", "후저우"),
    ("江门", "Jiangmen", "江門市", "장먼"),
    ("中山", "Zhongshan", "中山市", "중산"),
    ("呼和浩特", "Hohhot", "フフホト市", "후허하오터"),
    ("茂名", "Maoming", "茂名市", "마오밍"),
    ("德州", "Dezhou", "徳州市", "더저우"),
    ("滁州", "Chuzhou", "滁州市", "추저우"),
    ("九江", "Jiujiang", "九江市", "주장"),
    ("宜宾", "Yibin", "宜賓市", "이빈"),
    ("株洲", "Zhuzhou", "株洲市", "주저우"),
    ("宁德", "Ningde", "寧徳市", "닝더"),
    ("廊坊", "Langfang", "廊坊市", "랑팡"),
    ("湛江", "Zhanjiang", "湛江市", "잔장"),
    ("兰州", "Lanzhou", "蘭州市", "란저우"),
    ("威海", "Weihai", "威海市", "웨이하이"),
    ("上饶", "Shangrao", "上饒市", "상라오"),
    ("宜春", "Yichun", "宜春市", "이춘"),
    ("曲靖", "Qujing", "曲靖市", "취징"),
    ("周口", "Zhoukou", "周口市", "저우커우"),
    ("泰安", "Tai'an", "泰安市", "타이안"),
    ("阜阳", "Fuyang", "阜陽市", "푸양"),
    ("新乡", "Xinxiang", "新郷市", "신샹"),
    ("荆州", "Jingzhou", "荊州市", "징저우"),
    ("莆田", "Putian", "莆田市", "푸톈"),
    ("许昌", "Xuchang", "許昌市", "쉬창"),
]

# 中国特别行政区与台湾省主要城市（DataV 无下级市数据，坐标为 WGS-84）
CN_EXTRA_CITIES = [
    ("香港", "Hong Kong", "香港", "홍콩", 114.1694, 22.3193, 1),
    ("澳门", "Macao", "マカオ", "마카오", 113.5439, 22.1987, 2),
    ("台北", "Taipei", "台北", "타이베이", 121.5654, 25.0330, 2),
    ("高雄", "Kaohsiung", "高雄", "가오슝", 120.3014, 22.6273, 3),
]

# 需要加密显示城市的大国（ISO A2）与其数量上限
DENSE_COUNTRIES = {"JP", "US", "CA", "GB", "FR", "AU"}
DENSE_MIN_POP = 200000
DENSE_MAX_PER_COUNTRY = {"JP": 45, "US": 60, "CA": 20, "GB": 25, "FR": 22, "AU": 12}

DEFAULT_MIN_POP = 1000000
DEFAULT_MAX_TOTAL = 420


def cn_names(zh, en, ja, ko):
    """中国地名：拉丁字母语言统一用拼音（个别有通行异名），日/韩单独给。"""
    latin_override = {
        "北京": {"fr": "Pékin", "de": "Peking", "es": "Pekín", "it": "Pechino", "fa": "پکن"},
        "广州": {"fr": "Canton", "es": "Cantón"},
        "香港": {"fr": "Hong Kong", "de": "Hongkong", "es": "Hong Kong", "it": "Hong Kong", "fa": "هنگ‌کنگ"},
        "澳门": {"fr": "Macao", "de": "Macau", "es": "Macao", "it": "Macao", "fa": "ماکائو"},
        "台北": {"fr": "Taipei", "de": "Taipeh", "es": "Taipéi", "it": "Taipei", "fa": "تایپه"},
        "高雄": {"fa": "کائوسیونگ"},
        "西安": {"fr": "Xi'an", "de": "Xi'an", "es": "Xi'an", "it": "Xi'an", "fa": "شی‌آن"},
        "哈尔滨": {"fa": "هاربین"},
        "乌鲁木齐": {"fa": "ارومچی"},
        "呼和浩特": {"fa": "هوهوت"},
        "鄂尔多斯": {"fa": "اردوس"},
    }
    ov = latin_override.get(zh, {})
    return [zh, en, ja, ov.get("fr", en), ko, ov.get("de", en),
            ov.get("es", en), ov.get("it", en), ov.get("fa", en)]


# ---------------------------------------------------------------- 主流程

def main():
    t0 = time.time()
    os.makedirs(OUT, exist_ok=True)
    report = {}

    world = load_json(os.path.join(OUT, "world_countries.json"))
    country_geom = {}
    for f in world["features"]:
        g = flat_to_geom(f["polys"])
        if g is not None:
            country_geom[f["code"]] = g
    cn_geom = country_geom.get("CHN")
    if cn_geom is None:
        raise SystemExit("未找到修正后的中国要素，构建中止")

    # ---------- 1. 国家标签
    ne = load_json(os.path.join(RAW, "ne_50m.geojson"))
    SKIP = {"TWN", "HKG", "MAC"}
    countries = []
    for feat in ne["features"]:
        p = feat["properties"]
        code = p.get("ADM0_A3") or p.get("ISO_A3") or ""
        if code in SKIP:
            continue
        lx, ly = p.get("LABEL_X"), p.get("LABEL_Y")
        if lx is None or ly is None:
            continue
        if not (-180 <= lx <= 180 and -90 <= ly <= 90):
            continue
        # 标注点落在修正后中国要素内的外国标签一律剔除（中国自身除外）
        if code != "CHN" and cn_geom.contains(Point(lx, ly)):
            continue
        names = names_from_ne(p)
        if code == "CHN":
            names[0] = "中国"          # 地图标注用通称
        countries.append({
            "code": code,
            "n": names,
            "lon": round(lx, 3),
            "lat": round(ly, 3),
            "r": int(p.get("LABELRANK") or 5),
        })
    size = dump_json(os.path.join(OUT, "countries.json"), {"features": countries})
    report["countries_labels"] = len(countries)
    report["countries_bytes"] = size

    # ---------- 2. 一级行政区（美/加/俄/巴）
    a1 = load_json(os.path.join(RAW, "ne_50m_admin_1.geojson"))
    admin1 = []
    dropped_a1 = []
    for feat in a1["features"]:
        p = feat["properties"]
        iso = p.get("iso_a2")
        if iso not in ("US", "CA", "RU", "BR"):
            continue
        name = p.get("name") or ""
        # 争议地区不绘制区划线
        if name in ("Crimea", "Sevastopol", "City of Sevastopol"):
            dropped_a1.append(name)
            continue
        g = safe_geom(shape(feat["geometry"]))
        if g is None:
            continue
        cg = country_geom.get(p.get("adm0_a3"))
        if cg is not None:
            g = g.intersection(cg)
            if g.is_empty:
                continue
        g = g.simplify(0.03, preserve_topology=True)
        polys = geom_to_polys(g)
        if not polys:
            continue
        lat = p.get("latitude")
        lon = p.get("longitude")
        if lat is None or lon is None:
            rp = g.representative_point()
            lon, lat = rp.x, rp.y
        admin1.append({
            "c": iso,
            "n": names_from_ne(p, lower=True),
            "polys": polys,
            "lon": round(float(lon), 3),
            "lat": round(float(lat), 3),
            "r": int(p["labelrank"]) if p.get("labelrank") is not None else 6,
        })
    size = dump_json(os.path.join(OUT, "admin1.json"), {"features": admin1})
    report["admin1"] = len(admin1)
    report["admin1_dropped"] = dropped_a1
    report["admin1_bytes"] = size

    # ---------- 3. 中国城市
    places = []
    provinces = load_json(os.path.join(OUT, "cn_provinces.json"))["features"]
    prov_center = {pv["name"]: pv["center"] for pv in provinces if pv.get("center")}

    # 3.1 省级行政区标签
    for pv in provinces:
        nm = pv["name"]
        if not pv.get("center"):
            continue
        tr = CN_PROVINCES.get(nm)
        if tr is None:
            continue
        en, ja, fr, ko, de, es, it, fa = tr
        places.append({
            "k": "cn_province",
            "c": "CN",
            "n": [nm, en, ja, fr, ko, de, es, it, fa],
            "lon": pv["center"][0],
            "lat": pv["center"][1],
            "r": 2,
        })

    # 3.2 地级市中心点（DataV）
    city_dir = os.path.join(RAW, "cn_cities")
    cn_city_center = {}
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
                nm = p.get("name") or ""
                lv = p.get("level")
                c = p.get("center") or p.get("centroid")
                if not nm or lv != "city" or not c or len(c) != 2:
                    continue
                if nm in cn_city_center:
                    continue
                lon, lat = gcj2wgs(c[0], c[1])
                cn_city_center[nm] = (round(lon, 3), round(lat, 3))

    # 3.3 GDP 百强
    missing = []
    for idx, (zh, en, ja, ko) in enumerate(CN_TOP100):
        rank = 1 if idx < 10 else (2 if idx < 50 else 3)
        coord = None
        for cand in (zh + "市", zh + "地区", zh + "自治州", zh):
            if cand in cn_city_center:
                coord = cn_city_center[cand]
                break
        if coord is None:
            # 直辖市在省级数据里
            for cand in (zh, zh + "市"):
                if cand in prov_center:
                    coord = tuple(prov_center[cand])
                    break
        if coord is None:
            missing.append(zh)
            continue
        places.append({
            "k": "cn_city",
            "c": "CN",
            "n": cn_names(zh, en, ja, ko),
            "lon": coord[0],
            "lat": coord[1],
            "r": rank,
            "gdp": idx + 1,
        })

    # 3.4 特别行政区与台湾省城市
    for zh, en, ja, ko, lon, lat, rank in CN_EXTRA_CITIES:
        places.append({
            "k": "cn_city", "c": "CN",
            "n": cn_names(zh, en, ja, ko),
            "lon": lon, "lat": lat, "r": rank,
        })
    report["cn_top100_missing"] = missing

    # ---------- 4. 全球城市
    # 大国用 10m 数据加密（50m 里日本只有 16 座城市），其余国家用 50m
    buckets = {}

    def collect(feats, dense_only):
        for feat in feats:
            p = feat["properties"]
            a3 = p.get("ADM0_A3") or ""
            iso2 = p.get("ISO_A2") or ""
            if a3 in ("CHN", "TWN", "HKG", "MAC"):
                continue
            dense = iso2 in DENSE_COUNTRIES
            if dense != dense_only:
                continue
            lon = p.get("LONGITUDE")
            lat = p.get("LATITUDE")
            if lon is None or lat is None:
                continue
            if not (-180 <= lon <= 180 and -90 <= lat <= 90):
                continue
            # 落在修正后中国要素内的外国城市一律剔除
            if cn_geom.contains(Point(lon, lat)):
                continue
            pop = int(p.get("POP_MAX") or 0)
            cap = int(p.get("ADM0CAP") or 0) == 1
            min_pop = DENSE_MIN_POP if dense else DEFAULT_MIN_POP
            if pop < min_pop and not cap:
                continue
            rank = 1 if (cap and pop >= 1000000) or pop >= 5000000 else (
                2 if pop >= 1500000 else 3)
            buckets.setdefault(iso2 or a3, []).append({
                "k": "w_capital" if cap else "w_city",
                "c": iso2 or a3,
                "n": names_from_ne(p),
                "lon": round(float(lon), 3),
                "lat": round(float(lat), 3),
                "r": rank,
                "pop": pop,
            })

    collect(load_json(os.path.join(RAW, "ne_50m_places.geojson"))["features"], dense_only=False)
    p10 = os.path.join(RAW, "ne_10m_places.geojson")
    if os.path.exists(p10):
        collect(load_json(p10)["features"], dense_only=True)

    world_places = []
    for key, items in buckets.items():
        items.sort(key=lambda x: -x["pop"])
        limit = DENSE_MAX_PER_COUNTRY.get(key, 40) if key in DENSE_COUNTRIES else 40
        world_places.extend(items[:limit])
    world_places.sort(key=lambda x: (x["r"], -x["pop"]))
    world_places = world_places[:DEFAULT_MAX_TOTAL + 600]
    for wp in world_places:
        wp.pop("pop", None)
    places.extend(world_places)

    size = dump_json(os.path.join(OUT, "places.json"), {"features": places})
    report["places"] = len(places)
    report["places_world"] = len(world_places)
    report["places_bytes"] = size

    # ---------- 5. 合并元信息
    meta_path = os.path.join(OUT, "meta.json")
    meta = load_json(meta_path) if os.path.exists(meta_path) else {}
    meta.update(report)
    meta["langs"] = LANGS
    meta["places_build_seconds"] = round(time.time() - t0, 2)
    dump_json(meta_path, meta)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    sys.exit(main())
