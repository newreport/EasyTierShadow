package geo

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/text/encoding/simplifiedchinese"
)

// 构造一个最小可用的 qqwry.dat：两条记录，其中一条用 0x01 重定向。
func buildQQWry(t *testing.T) string {
	t.Helper()
	enc := simplifiedchinese.GBK.NewEncoder()
	gbk := func(s string) []byte {
		b, err := enc.Bytes([]byte(s))
		if err != nil {
			t.Fatal(err)
		}
		return append(b, 0)
	}

	const indexOff = 8
	const dataOff = 256

	var data []byte
	// 记录 1：1.0.0.0 - 1.0.0.255，country 直接内联
	rec1 := dataOff
	buf := make([]byte, 4)
	binary.LittleEndian.PutUint32(buf, 0x010000FF) // 1.0.0.255（小端）
	data = append(data, buf...)
	data = append(data, gbk("上海市")...)
	data = append(data, gbk("电信")...)

	// 记录 2：2.0.0.0 - 2.0.0.255，country 走 0x01 → 0x02 两级重定向
	// 布局：[endIP 4][0x01 + ptr 3][area][0x02 + ptr2 3][country]
	rec2 := rec1 + len(data)
	area := gbk("电信")
	country := gbk("北京市")
	off1 := rec2 + 4 + 4 + len(area) // 0x02 标记的位置
	strOff := off1 + 4               // country 字符串的位置
	binary.LittleEndian.PutUint32(buf, 0x020000FF)
	data = append(data, buf...)
	data = append(data, 0x01, byte(off1), byte(off1>>8), byte(off1>>16))
	data = append(data, area...)
	data = append(data, 0x02, byte(strOff), byte(strOff>>8), byte(strOff>>16))
	data = append(data, country...)

	out := make([]byte, dataOff)
	binary.LittleEndian.PutUint32(out[0:4], indexOff)
	binary.LittleEndian.PutUint32(out[4:8], indexOff+7) // 只有两条索引
	// 索引：startIP(4 LE) + offset(3 LE)
	putIdx := func(i int, start uint32, off int) {
		binary.LittleEndian.PutUint32(out[indexOff+i*7:], start)
		out[indexOff+i*7+4] = byte(off)
		out[indexOff+i*7+5] = byte(off >> 8)
		out[indexOff+i*7+6] = byte(off >> 16)
	}
	putIdx(0, 0x01000000, rec1)
	putIdx(1, 0x02000000, rec2)

	out = append(out, data...)
	p := filepath.Join(t.TempDir(), "qqwry.dat")
	if err := os.WriteFile(p, out, 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestQQWryLookup(t *testing.T) {
	p := buildQQWry(t)
	q, err := LoadQQWry(p)
	if err != nil {
		t.Fatal(err)
	}
	rec, err := q.Lookup(mustIP(t, "1.0.0.5"))
	if err != nil {
		t.Fatal(err)
	}
	if rec.Country != "上海市" || rec.Area != "电信" {
		t.Fatalf("内联记录解析不对：%+v", rec)
	}
	rec2, err := q.Lookup(mustIP(t, "2.0.0.9"))
	if err != nil {
		t.Fatal(err)
	}
	if rec2.Country != "北京市" {
		t.Fatalf("重定向记录解析不对：%+v", rec2)
	}
	if _, err := q.Lookup(mustIP(t, "9.9.9.9")); err == nil {
		t.Fatal("未命中应返回错误")
	}
}

func TestResolverWithPlaces(t *testing.T) {
	qq := buildQQWry(t)
	places := filepath.Join(t.TempDir(), "places.json")
	js := `{"features":[{"k":"cn_city","c":"CN","n":["上海市","Shanghai"],"lon":121.47,"lat":31.23,"r":1}]}`
	if err := os.WriteFile(places, []byte(js), 0o600); err != nil {
		t.Fatal(err)
	}
	r, err := New(qq, "", places)
	if err != nil {
		t.Fatal(err)
	}
	lat, lon, city, country, ok := r.Resolve("1.0.0.5")
	if !ok {
		t.Fatal("应命中纯真 + 地名表")
	}
	if lat != 31.23 || lon != 121.47 || city != "上海市" || country != "CN" {
		t.Fatalf("坐标不对：%v %v %s %s", lat, lon, city, country)
	}
	// 私网 / 回环不定位
	if _, _, _, _, ok := r.Resolve("192.168.1.1"); ok {
		t.Fatal("私网地址不应定位")
	}
	if _, _, _, _, ok := r.Resolve("127.0.0.1"); ok {
		t.Fatal("回环地址不应定位")
	}
	// 覆盖表优先
	r.SetOverride("1.0.0.5", 1, 2, "测试", "XX")
	if lat, lon, city, _, ok := r.Resolve("1.0.0.5"); !ok || lat != 1 || lon != 2 || city != "测试" {
		t.Fatalf("覆盖表没生效：%v %v %s", lat, lon, city)
	}
}

func mustIP(t *testing.T, s string) []byte {
	t.Helper()
	parts := []byte{0, 0, 0, 0}
	idx := 0
	cur := 0
	for i := 0; i <= len(s); i++ {
		if i == len(s) || s[i] == '.' {
			parts[idx] = byte(cur)
			idx++
			cur = 0
			continue
		}
		cur = cur*10 + int(s[i]-'0')
	}
	return parts
}
