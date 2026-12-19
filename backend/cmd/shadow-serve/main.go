// shadow-serve：headless 入口（Docker / 无界面服务器）。
//
// 只起 HTTP + WebSocket，静态前端由同一个服务托管。
// 桌面版（shadow-desktop）复用同一套 internal/* 业务代码，差别只在启动壳。
package main

import (
	"context"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"easytier-shadow/internal/api"
	"easytier-shadow/internal/auth"
	"easytier-shadow/internal/config"
	"easytier-shadow/internal/coreproc"
	"easytier-shadow/internal/engine"
	"easytier-shadow/internal/geo"
	"easytier-shadow/internal/hub"
	"easytier-shadow/internal/store"
)

func main() {
	var (
		cfgPath = flag.String("config", "", "配置文件路径（JSON）")
		listen  = flag.String("listen", "", "HTTP 监听地址，覆盖配置")
		dataDir = flag.String("data-dir", "", "数据目录，覆盖配置")
		webRoot = flag.String("web-root", "", "静态前端目录")
		demo    = flag.Bool("demo", false, "演示模式：用内置数据跑通全链路，不需要 easytier 二进制")
		noCore  = flag.Bool("no-core", false, "不管理 easytier-core（只采集已在运行的实例）")
	)
	flag.Parse()

	cfg, err := config.Load(*cfgPath)
	if err != nil {
		log.Fatalf("配置错误：%v", err)
	}
	if *listen != "" {
		cfg.Listen = *listen
	}
	if *dataDir != "" {
		cfg.DataDir = *dataDir
	}
	if *webRoot != "" {
		cfg.WebRoot = *webRoot
	}
	if *demo {
		cfg.Demo = true
	}
	if *noCore {
		cfg.ManageCore = false
	}
	if err := cfg.EnsureDataDir(); err != nil {
		log.Fatalf("创建数据目录失败：%v", err)
	}

	// 演示模式或找不到二进制时，自动退回演示数据，保证面板可用
	if !cfg.Demo && !coreproc.Available(cfg.CLIBin) {
		log.Printf("找不到 easytier-cli（%s），退回演示模式", cfg.CLIBin)
		cfg.Demo = true
	}

	st, err := store.Open(cfg.DBPath())
	if err != nil {
		log.Fatalf("打开数据库失败：%v", err)
	}
	defer st.Close()

	am := auth.New(st.DB(), cfg.DataDir)
	am.ForceChange = cfg.ForcePasswordChange
	if pw, err := am.EnsureAdmin(); err != nil {
		log.Fatalf("初始化管理员失败：%v", err)
	} else if pw != "" {
		log.Printf("已创建默认管理员 admin，初始密码：%s", pw)
		if cfg.ForcePasswordChange {
			log.Printf("（同时写入 %s，首次登录需修改）",
				filepath.Join(cfg.DataDir, "shadow-initial-password.txt"))
		} else {
			log.Printf("（同时写入 %s；未开启强制改密，该密码长期有效）",
				filepath.Join(cfg.DataDir, "shadow-initial-password.txt"))
		}
	}

	g, err := geo.New(
		filepath.Join(cfg.DataDir, "qqwry.dat"),
		filepath.Join(cfg.DataDir, "GeoLite2-City.mmdb"),
		findPlaces(cfg.DataDir),
	)
	if err != nil {
		log.Printf("GeoIP 初始化告警：%v", err)
	}
	defer g.Close()
	qq, mm, pl := g.Available()
	log.Printf("GeoIP：纯真=%v GeoLite2=%v 地名表=%v", qq, mm, pl)

	h := hub.New()
	eng := engine.New(cfg, st, h, g)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := eng.Start(ctx); err != nil {
		log.Fatalf("启动采集失败：%v", err)
	}
	defer eng.Stop()

	srv := api.New(cfg, st, eng, h, am)
	httpSrv := &http.Server{
		Addr:              cfg.Listen,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("EasyTier Shadow 已启动：http://%s", cfg.Listen)
		if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("HTTP 服务失败：%v", err)
		}
	}()

	<-ctx.Done()
	log.Println("正在退出…")
	shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(shutCtx)
}

// findPlaces 依次在数据目录、安装目录、仓库 data/out 里找地名坐标表。
func findPlaces(dataDir string) string {
	cands := []string{
		filepath.Join(dataDir, "places.json"),
		filepath.Join("data", "out", "places.json"),
		filepath.Join("..", "data", "out", "places.json"),
		filepath.Join("..", "..", "data", "out", "places.json"),
	}
	for _, c := range cands {
		if _, err := os.Stat(c); err == nil {
			return c
		}
	}
	return ""
}
