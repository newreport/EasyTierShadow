#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把原型源码与数据打包成单文件 prototype/index.html（双击即可打开，无需服务器）。

输入：
  prototype/src/markup.html
  prototype/src/style.css
  prototype/src/app.js
  prototype/src/live.js
  prototype/vendor/three.min.js
  data/out/{world_countries,cn_provinces,cn_dashline,places}.json

输出：
  prototype/index.html
"""

import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(HERE, "src")
DATA = os.path.join(ROOT, "data", "out")
OUT = os.path.join(HERE, "index.html")


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def read_json(name):
    p = os.path.join(DATA, name)
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def safe_script(js):
    return js.replace("</script", "<\\/script")


def main():
    parts = []
    parts.append("<!DOCTYPE html>")
    parts.append('<html lang="zh-CN">')
    parts.append("<head>")
    parts.append('<meta charset="utf-8">')
    parts.append('<meta name="viewport" content="width=device-width, initial-scale=1">')
    parts.append("<title>EasyTier Shadow 原型</title>")
    parts.append("<style>")
    parts.append(read(os.path.join(SRC, "style.css")))
    parts.append("</style>")
    parts.append("</head>")
    parts.append("<body>")
    parts.append(read(os.path.join(SRC, "markup.html")))

    data = {
        "world": read_json("world_countries.json"),
        "provinces": read_json("cn_provinces.json"),
        "dashline": read_json("cn_dashline.json"),
        "places": read_json("places.json"),
        "admin1": read_json("admin1.json"),
        "countries": read_json("countries.json"),
    }
    parts.append("<script>window.__SHADOW_DATA__ = " +
                 json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";</script>")

    parts.append("<script>")
    parts.append(safe_script(read(os.path.join(HERE, "vendor", "three.min.js"))))
    parts.append("</script>")

    parts.append("<script>")
    parts.append(safe_script(read(os.path.join(SRC, "i18n.js"))))
    parts.append("</script>")

    parts.append("<script>")
    parts.append(safe_script(read(os.path.join(SRC, "app.js"))))
    parts.append("</script>")

    parts.append("<script>")
    parts.append(safe_script(read(os.path.join(SRC, "live.js"))))
    parts.append("</script>")

    parts.append("</body>")
    parts.append("</html>")

    html = "\n".join(parts)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(html)

    size = os.path.getsize(OUT)
    print("built %s (%.2f MB)" % (OUT, size / 1048576))
    missing = [k for k, v in data.items() if v is None]
    if missing:
        print("warning: 数据缺失 -> " + ", ".join(missing))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
