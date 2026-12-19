package engine

import (
	"path/filepath"
	"testing"

	"easytier-shadow/internal/config"
	"easytier-shadow/internal/store"
)

func TestNormalizeEnhancedAddr(t *testing.T) {
	ok := map[string]string{
		"203.0.113.10:15888":       "203.0.113.10:15888",
		" 203.0.113.10:15888 ":     "203.0.113.10:15888",
		"tcp://203.0.113.10:15888": "203.0.113.10:15888",
		"[2001:db8::1]:15999":      "[2001:db8::1]:15999",
		"node.example.com:15888":   "node.example.com:15888",
		"203.0.113.10:015888":      "203.0.113.10:15888",
	}
	for in, want := range ok {
		got, err := NormalizeEnhancedAddr(in)
		if err != nil {
			t.Fatalf("%q 应通过校验：%v", in, err)
		}
		if got != want {
			t.Fatalf("%q 归一结果 = %q，期望 %q", in, got, want)
		}
	}

	bad := []string{
		"", "   ", "203.0.113.10", "203.0.113.10:", ":15888",
		"203.0.113.10:0", "203.0.113.10:70000", "203.0.113.10:abc",
		"203.0.113.10 :15888", "a,b:15888",
	}
	for _, in := range bad {
		if got, err := NormalizeEnhancedAddr(in); err == nil {
			t.Fatalf("%q 应被拒绝，却得到 %q", in, got)
		}
	}
}

func TestNormalizeEnhancedRPCsDedup(t *testing.T) {
	list, err := NormalizeEnhancedRPCs([]string{
		"203.0.113.10:15888", "tcp://203.0.113.10:15888", "198.51.100.7:15999",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("去重后应剩 2 条，得到 %v", list)
	}
	if list[0] != "203.0.113.10:15888" || list[1] != "198.51.100.7:15999" {
		t.Fatalf("顺序或内容不对：%v", list)
	}
	if _, err := NormalizeEnhancedRPCs([]string{"坏地址"}); err == nil {
		t.Fatal("含非法地址时应整体报错")
	}
}

func TestEnhancedRegisterPersistAndReset(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "shadow.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	cfg := config.Default()
	cfg.EnhancedRPCs = []string{"10.0.0.9:15888"} // 启动配置（环境变量 / config.json）
	e := New(cfg, st, nil, nil)

	if got := e.EnhancedRPCs(); len(got) != 1 || got[0] != "10.0.0.9:15888" {
		t.Fatalf("初始应来自启动配置，得到 %v", got)
	}
	if e.EnhancedSource() != "startup" {
		t.Fatalf("初始来源应为 startup，得到 %s", e.EnhancedSource())
	}

	// 界面上登记两个节点
	if err := e.SetEnhancedRPCs([]string{"203.0.113.10:15888", "198.51.100.7:15999"}); err != nil {
		t.Fatal(err)
	}
	if got := e.EnhancedRPCs(); len(got) != 2 {
		t.Fatalf("登记后应立即生效，得到 %v", got)
	}
	if e.EnhancedSource() != "ui" {
		t.Fatal("登记后来源应为 ui")
	}

	// 重启（新建引擎）后仍应读到界面登记，而不是启动配置
	e2 := New(config.Default(), st, nil, nil)
	list, ok := e2.storedEnhanced()
	if !ok || len(list) != 2 || list[0] != "203.0.113.10:15888" {
		t.Fatalf("重启后应读到界面登记，得到 %v（ok=%v）", list, ok)
	}

	// 恢复为启动配置
	if err := e.ResetEnhancedRPCs(); err != nil {
		t.Fatal(err)
	}
	if got := e.EnhancedRPCs(); len(got) != 1 || got[0] != "10.0.0.9:15888" {
		t.Fatalf("恢复后应回到启动配置，得到 %v", got)
	}
	if e.EnhancedSource() != "startup" {
		t.Fatal("恢复后来源应为 startup")
	}
	if _, ok := e.storedEnhanced(); ok {
		t.Fatal("恢复后库里不该再有登记记录")
	}
}
