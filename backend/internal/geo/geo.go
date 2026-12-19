// Package geo 离线地理定位：纯真（国内）+ GeoLite2（海外）双库 + 地名坐标表。
//
// 查询顺序：先查纯真（命中国内 IP 段则采用）→ 未命中查 GeoLite2 → 都未命中返回 ok=false，
// 由上层标记为「未定位」并进入待定位列表。绝不联网查询。
package geo

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/oschwald/maxminddb-golang"
	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/simplifiedchinese"
)

// Place 地名坐标表里的一条。
type Place struct {
	Kind    string   `json:"k"`
	Country string   `json:"c"`
	Names   []string `json:"n"`
	Lon     float64  `json:"lon"`
	Lat     float64  `json:"lat"`
	Rank    int      `json:"r"`
}

type placesFile struct {
	Features []Place `json:"features"`
}

// Resolver 双库解析器。
type Resolver struct {
	mu sync.RWMutex

	qqwry *QQWry
	mmdb  *maxminddb.Reader

	// 地名 → 坐标（纯真只给省市名，坐标从这里查）
	index map[string]Place

	// override 静态覆盖表（演示模式用；也可给已知 IP 打补丁）
	override map[string]Override
}

// Override 一条静态位置覆盖。
type Override struct {
	Lat, Lon float64
	City     string
	Country  string
}

// SetOverride 设置某个 IP 的静态位置。
func (r *Resolver) SetOverride(ip string, lat, lon float64, city, country string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.override == nil {
		r.override = map[string]Override{}
	}
	r.override[ip] = Override{Lat: lat, Lon: lon, City: city, Country: country}
}

// New 构造解析器。三个文件路径都可以为空（表示该库不可用）。
func New(qqwryPath, mmdbPath, placesPath string) (*Resolver, error) {
	r := &Resolver{index: map[string]Place{}}
	if qqwryPath != "" {
		if q, err := LoadQQWry(qqwryPath); err == nil {
			r.qqwry = q
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("load qqwry: %w", err)
		}
	}
	if mmdbPath != "" {
		if m, err := maxminddb.Open(mmdbPath); err == nil {
			r.mmdb = m
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("load mmdb: %w", err)
		}
	}
	if placesPath != "" {
		if err := r.loadPlaces(placesPath); err != nil && !errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("load places: %w", err)
		}
	}
	return r, nil
}

func (r *Resolver) loadPlaces(path string) error {
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var pf placesFile
	if err := json.Unmarshal(raw, &pf); err != nil {
		return err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, p := range pf.Features {
		for _, n := range p.Names {
			n = strings.TrimSpace(n)
			if n == "" {
				continue
			}
			if _, ok := r.index[n]; !ok {
				r.index[n] = p
			}
			// 去掉常见行政后缀再存一份，兼容「上海市 / 上海」两种写法
			for _, suf := range []string{"市", "省", "自治区", "特别行政区", "州", "地区"} {
				if strings.HasSuffix(n, suf) && len([]rune(n)) > 2 {
					short := strings.TrimSuffix(n, suf)
					if _, ok := r.index[short]; !ok {
						r.index[short] = p
					}
				}
			}
		}
	}
	return nil
}

// Available 报告当前有哪些库可用。
func (r *Resolver) Available() (qqwry, mmdb, places bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.qqwry != nil, r.mmdb != nil, len(r.index) > 0
}

// Close 释放 mmdb。
func (r *Resolver) Close() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.mmdb != nil {
		return r.mmdb.Close()
	}
	return nil
}

type mmdbCity struct {
	City struct {
		Names map[string]string `maxminddb:"names"`
	} `maxminddb:"city"`
	Country struct {
		Names map[string]string `maxminddb:"names"`
		ISO   string            `maxminddb:"iso_code"`
	} `maxminddb:"country"`
	Location struct {
		Latitude  float64 `maxminddb:"latitude"`
		Longitude float64 `maxminddb:"longitude"`
	} `maxminddb:"location"`
}

// Resolve 查询一个公网 IP 的位置。
func (r *Resolver) Resolve(ipStr string) (lat, lon float64, city, country string, ok bool) {
	ip := net.ParseIP(strings.TrimSpace(ipStr))
	if ip == nil || ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() {
		return 0, 0, "", "", false
	}
	ip4 := ip.To4()
	if ip4 == nil {
		return 0, 0, "", "", false
	}

	r.mu.RLock()
	defer r.mu.RUnlock()

	// 0) 静态覆盖
	if o, ok := r.override[ipStr]; ok {
		return o.Lat, o.Lon, o.City, o.Country, true
	}

	// 1) 纯真：国内 IP 精度到城市
	if r.qqwry != nil {
		if rec, err := r.qqwry.Lookup(ip4); err == nil && rec.Country != "" {
			if p, found := r.lookupName(rec.Country, rec.Area); found {
				name := placeName(p)
				if name == "" {
					name = rec.Country
				}
				return p.Lat, p.Lon, name, p.Country, true
			}
		}
	}

	// 2) GeoLite2：全球覆盖
	if r.mmdb != nil {
		var rec mmdbCity
		if err := r.mmdb.Lookup(ip4, &rec); err == nil && rec.Location.Latitude != 0 {
			city = rec.City.Names["zh-CN"]
			if city == "" {
				city = rec.City.Names["en"]
			}
			country = rec.Country.Names["zh-CN"]
			if country == "" {
				country = rec.Country.Names["en"]
			}
			return rec.Location.Latitude, rec.Location.Longitude, city, country, true
		}
	}
	return 0, 0, "", "", false
}

// lookupName 用纯真给的省市名到地名表里找坐标。
// 纯真常给「中国–江西–吉安」「广东省深圳市」这类拼接，
// 这里由细到粗拆开逐个匹配：优先城市，其次省，最后国家。
func (r *Resolver) lookupName(names ...string) (Place, bool) {
	for _, n := range names {
		for _, cand := range splitPlace(n) {
			if p, ok := r.index[cand]; ok {
				return p, true
			}
		}
	}
	return Place{}, false
}

// splitPlace 把一个可能拼接的地名拆成候选词，由细到粗排列。
func splitPlace(s string) []string {
	s = strings.TrimSpace(s)
	if s == "" || s == "CZ88.NET" || s == "纯真网络" {
		return nil
	}
	fields := strings.FieldsFunc(s, func(r rune) bool {
		switch r {
		case '–', '—', '-', '/', ' ', '\t', ',', '、', '·':
			return true
		}
		return false
	})
	var out []string
	seen := map[string]bool{}
	add := func(v string) {
		v = cleanCandidate(v)
		if v == "" || seen[v] {
			return
		}
		seen[v] = true
		out = append(out, v)
	}
	for i := len(fields) - 1; i >= 0; i-- { // 倒序：越靠后的越具体
		add(fields[i])
		for _, part := range splitCN(fields[i]) {
			add(part)
		}
	}
	add(s) // 兜底：整串原样
	return out
}

// cleanCandidate 丢掉纯真 area 字段里常见的乱码片段（含替换字符或控制字符），
// 免得它们被当成地名去索引里乱撞。
func cleanCandidate(v string) string {
	v = strings.TrimSpace(v)
	if v == "" {
		return ""
	}
	for _, r := range v {
		if r == utf8.RuneError || r < 0x20 || r == 0x7f {
			return ""
		}
	}
	return v
}

// placeName 取地名的中文写法（places.json 的第一个名称）。
func placeName(p Place) string {
	if len(p.Names) > 0 {
		return p.Names[0]
	}
	return ""
}

func splitCN(s string) []string {
	var out []string
	cur := strings.Builder{}
	for _, ch := range s {
		if ch == '省' || ch == '市' || ch == '区' || ch == '州' {
			cur.WriteRune(ch)
			out = append(out, cur.String())
			cur.Reset()
			continue
		}
		cur.WriteRune(ch)
	}
	if cur.Len() > 0 {
		out = append(out, cur.String())
	}
	return out
}

/* ================================================================
 * 纯真 IP 库（qqwry.dat）解析
 * ================================================================ */

// QQWry 纯真库。
type QQWry struct {
	data       []byte
	firstIndex uint32
	lastIndex  uint32
	dec        *encoding.Decoder
}

// QQWryRecord 一条查询结果（GBK 已解码）。
type QQWryRecord struct {
	Start   uint32
	End     uint32
	Country string
	Area    string
}

// LoadQQWry 读入纯真库文件。
func LoadQQWry(path string) (*QQWry, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if len(data) < 8 {
		return nil, errors.New("qqwry: 文件太短")
	}
	q := &QQWry{data: data}
	q.firstIndex = binary.LittleEndian.Uint32(data[0:4])
	q.lastIndex = binary.LittleEndian.Uint32(data[4:8])
	if q.firstIndex < 8 || uint64(q.lastIndex)+7 > uint64(len(data)) {
		return nil, errors.New("qqwry: 索引区越界")
	}
	q.dec = simplifiedchinese.GBK.NewDecoder()
	return q, nil
}

// Lookup 二分查找。
func (q *QQWry) Lookup(ip net.IP) (QQWryRecord, error) {
	var rec QQWryRecord
	ip4 := ip.To4()
	if ip4 == nil {
		return rec, errors.New("qqwry: 只支持 IPv4")
	}
	target := binary.BigEndian.Uint32(ip4)

	lo, hi := uint32(0), (q.lastIndex-q.firstIndex)/7
	for lo <= hi {
		mid := (lo + hi) / 2
		off := q.firstIndex + mid*7
		if uint64(off)+7 > uint64(len(q.data)) {
			break
		}
		start := binary.LittleEndian.Uint32(q.data[off : off+4])
		if start > target {
			if mid == 0 {
				break
			}
			hi = mid - 1
			continue
		}
		end := q.readEndIP(off)
		if target <= end {
			rec.Start = start
			rec.End = end
			rec.Country, rec.Area = q.readRecord(off)
			return rec, nil
		}
		lo = mid + 1
	}
	return rec, errors.New("qqwry: 未命中")
}

func (q *QQWry) readEndIP(indexOff uint32) uint32 {
	off := uint32(q.data[indexOff+4]) |
		uint32(q.data[indexOff+5])<<8 |
		uint32(q.data[indexOff+6])<<16
	if uint64(off)+4 > uint64(len(q.data)) {
		return 0
	}
	return binary.LittleEndian.Uint32(q.data[off : off+4])
}

func (q *QQWry) readRecord(indexOff uint32) (string, string) {
	off := uint32(q.data[indexOff+4]) |
		uint32(q.data[indexOff+5])<<8 |
		uint32(q.data[indexOff+6])<<16
	pos := off + 4 // 跳过 endIP
	country, areaPos := q.readField(pos)
	area, _ := q.readField(areaPos)
	return country, area
}

// readField 读一个字段，返回内容与「下一个字段的位置」。
//
// 纯真的三种模式：
//
//	0x01  本字段是指针；下一个字段紧跟在指针之后（pos+4）
//	0x02  本字段是指针，且下一个字段也在指针目标处（country 字符串之后）
//	其他  本字段是内联的 C 字符串
//
// 目标处本身还可能是指针，所以要递归处理。
func (q *QQWry) readField(pos uint32) (string, uint32) {
	if uint64(pos) >= uint64(len(q.data)) {
		return "", pos
	}
	switch q.data[pos] {
	case 0x01:
		off := q.uint24(pos + 1)
		s, _ := q.readField(off)
		return s, pos + 4
	case 0x02:
		off := q.uint24(pos + 1)
		s, next := q.readField(off)
		return s, next
	default:
		return q.cstr(pos)
	}
}

func (q *QQWry) uint24(pos uint32) uint32 {
	if uint64(pos)+3 > uint64(len(q.data)) {
		return 0
	}
	return uint32(q.data[pos]) | uint32(q.data[pos+1])<<8 | uint32(q.data[pos+2])<<16
}

// cstr 读 GBK 的以 0 结尾的字符串并解码成 UTF-8。
// 返回解码后的内容与「下一个字段的位置」——必须用原始字节长度推进，
// 不能用解码后的 UTF-8 长度（中文两者不等长）。
func (q *QQWry) cstr(pos uint32) (string, uint32) {
	if uint64(pos) >= uint64(len(q.data)) {
		return "", pos
	}
	end := pos
	for uint64(end) < uint64(len(q.data)) && q.data[end] != 0 {
		end++
	}
	raw := q.data[pos:end]
	next := end + 1
	if q.dec == nil {
		return string(raw), next
	}
	out, err := q.dec.Bytes(raw)
	if err != nil {
		return string(raw), next
	}
	return string(out), next
}
