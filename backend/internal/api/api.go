// Package api HTTP + WebSocket 接口。
//
// 所有接口除登录与静态资源外均需鉴权（Cookie 会话或 Authorization: Bearer）。
package api

import (
	"encoding/json"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/websocket"

	"easytier-shadow/internal/auth"
	"easytier-shadow/internal/config"
	"easytier-shadow/internal/engine"
	"easytier-shadow/internal/hub"
	"easytier-shadow/internal/store"
)

// Server API 服务。
type Server struct {
	cfg  *config.Config
	st   *store.Store
	eng  *engine.Engine
	hub  *hub.Hub
	auth *auth.Manager
	web  http.Handler
	upgr websocket.Upgrader
}

// New 构造服务。webRoot 为空时不托管静态文件。
func New(cfg *config.Config, st *store.Store, eng *engine.Engine, h *hub.Hub, am *auth.Manager) *Server {
	s := &Server{
		cfg:  cfg,
		st:   st,
		eng:  eng,
		hub:  h,
		auth: am,
		upgr: websocket.Upgrader{
			ReadBufferSize:  1024,
			WriteBufferSize: 64 * 1024,
			CheckOrigin:     func(r *http.Request) bool { return true },
		},
	}
	if cfg.WebRoot != "" {
		s.web = http.FileServer(http.Dir(cfg.WebRoot))
	}
	return s
}

// Handler 路由。
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("/api/auth/session", s.handleSession)
	mux.HandleFunc("/api/auth/login", s.handleLogin)
	mux.HandleFunc("/api/auth/logout", s.handleLogout)
	mux.HandleFunc("/api/auth/password", s.requireAuth(s.handlePassword))
	mux.HandleFunc("/api/auth/me", s.requireAuth(s.handleMe))

	mux.HandleFunc("/api/networks", s.requireAuth(s.handleNetworks))
	mux.HandleFunc("/api/snapshot", s.requireAuth(s.handleSnapshot))
	mux.HandleFunc("/api/stream", s.requireAuth(s.handleStream))
	mux.HandleFunc("/api/status", s.requireAuth(s.handleStatus))
	mux.HandleFunc("/api/settings", s.requireAuth(s.handleSettings))
	mux.HandleFunc("/api/enhanced", s.requireAuth(s.handleEnhanced))
	mux.HandleFunc("/api/enhanced/probe", s.requireAuth(s.handleEnhancedProbe))
	mux.HandleFunc("/api/history/", s.requireAuth(s.handleHistory))
	mux.HandleFunc("/api/nodes/", s.requireAuth(s.handleNodes))

	// 浏览器总会请求 favicon.ico，给个空响应免得刷 404
	mux.HandleFunc("/favicon.ico", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})

	// 静态前端
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if s.web == nil {
			writeJSON(w, http.StatusOK, map[string]any{
				"name": "EasyTier Shadow", "hint": "前端目录未配置（SHADOW_WEB_ROOT）",
			})
			return
		}
		s.web.ServeHTTP(w, r)
	})
	return mux
}

/* ================================================================
 * 鉴权
 * ================================================================ */

func tokenOf(r *http.Request) string {
	if c, err := r.Cookie(auth.CookieName); err == nil && c.Value != "" {
		return c.Value
	}
	h := r.Header.Get("Authorization")
	if strings.HasPrefix(strings.ToLower(h), "bearer ") {
		return strings.TrimSpace(h[7:])
	}
	return ""
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := s.auth.Lookup(tokenOf(r))
		if err != nil {
			writeErr(w, http.StatusUnauthorized, "未登录")
			return
		}
		// 强制改密（可选开关，默认关闭）：开启时除改密与查询自己外一律拒绝
		if s.cfg.ForcePasswordChange && u.MustChange &&
			r.URL.Path != "/api/auth/password" && r.URL.Path != "/api/auth/me" {
			writeErr(w, http.StatusForbidden, "请先修改初始密码")
			return
		}
		r = r.WithContext(withUser(r.Context(), u))
		next(w, r)
	}
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST only")
		return
	}
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "请求体不是 JSON")
		return
	}
	tok, u, err := s.auth.Login(clientIP(r), body.Username, body.Password)
	if err != nil {
		writeErr(w, http.StatusUnauthorized, err.Error())
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     auth.CookieName,
		Value:    tok,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   int(auth.SessionTTL.Seconds()),
	})
	writeJSON(w, http.StatusOK, map[string]any{"user": u, "token": tok})
}

// handleSession 探测当前是否已登录。不返回 401，前端启动时用它决定是否弹登录页。
func (s *Server) handleSession(w http.ResponseWriter, r *http.Request) {
	u, err := s.auth.Lookup(tokenOf(r))
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"authenticated": false})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"authenticated": true, "user": u})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	_ = s.auth.Logout(tokenOf(r))
	http.SetCookie(w, &http.Cookie{
		Name: auth.CookieName, Value: "", Path: "/", HttpOnly: true, MaxAge: -1,
	})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	u, _ := userOf(r.Context())
	writeJSON(w, http.StatusOK, u)
}

func (s *Server) handlePassword(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST only")
		return
	}
	u, _ := userOf(r.Context())
	var body struct {
		Old string `json:"old"`
		New string `json:"new"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "请求体不是 JSON")
		return
	}
	if err := s.auth.ChangePassword(u.Username, body.Old, body.New); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	// 改密后旧会话全部失效，需要重新登录
	http.SetCookie(w, &http.Cookie{Name: auth.CookieName, Value: "", Path: "/", MaxAge: -1})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "relogin": true})
}

/* ================================================================
 * 数据
 * ================================================================ */

func (s *Server) handleNetworks(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.eng.Networks())
}

func (s *Server) handleSnapshot(w http.ResponseWriter, r *http.Request) {
	net := s.eng.NormalizeNetwork(r.URL.Query().Get("network"))
	snap, ok := s.eng.Snapshot(net)
	if !ok {
		writeErr(w, http.StatusServiceUnavailable, "还没有采集到数据")
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.eng.Status())
}

func (s *Server) handleSettings(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		all, err := s.st.AllSettings()
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"settings": all,
			"defaults": map[string]any{
				"pollMs":       s.cfg.PollMs,
				"slowPollMs":   s.cfg.SlowPollMs,
				"retainDays":   s.cfg.RetainDays,
				"retainSizeMB": s.cfg.RetainSizeMB,
				"webPort":      portOf(s.cfg.Listen),
				"rpcPort":      s.cfg.RPCPort,
			},
		})
	case http.MethodPut:
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeErr(w, http.StatusBadRequest, "请求体不是 JSON")
			return
		}
		for k, v := range body {
			raw, _ := json.Marshal(v)
			if err := s.st.SetSetting(k, string(raw)); err != nil {
				writeErr(w, http.StatusInternalServerError, err.Error())
				return
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "GET/PUT only")
	}
}

func portOf(listen string) int {
	_, p, err := net.SplitHostPort(listen)
	if err != nil {
		return 0
	}
	n, _ := strconv.Atoi(p)
	return n
}

func (s *Server) handleHistory(w http.ResponseWriter, r *http.Request) {
	kind := strings.TrimPrefix(r.URL.Path, "/api/history/")
	q := r.URL.Query()
	network := s.eng.NormalizeNetwork(q.Get("network"))
	from, to := timeRange(q)
	bucket, _ := strconv.Atoi(q.Get("bucket"))
	nodeKey := q.Get("node")

	switch kind {
	case "traffic":
		rows, err := s.st.Traffic(network, from, to, nodeKey, bucket)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, rows)
	case "latency":
		rows, err := s.st.Latency(network, from, to, nodeKey, bucket)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, rows)
	case "uptime":
		rows, err := s.st.Uptime(network, from, to)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, rows)
	case "linktypes":
		rows, err := s.st.LinkTypes(network, from, to)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, rows)
	case "events":
		limit, _ := strconv.Atoi(q.Get("limit"))
		rows, err := s.st.Events(network, from, to, limit)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, rows)
	default:
		writeErr(w, http.StatusNotFound, "未知的历史接口")
	}
}

// timeRange 解析 from/to（秒），缺省为最近 1 小时。
func timeRange(q map[string][]string) (int64, int64) {
	get := func(k string) (int64, bool) {
		if v, ok := q[k]; ok && len(v) > 0 {
			if n, err := strconv.ParseInt(v[0], 10, 64); err == nil {
				return n, true
			}
		}
		return 0, false
	}
	to, ok := get("to")
	if !ok {
		to = time.Now().Unix()
	}
	from, ok := get("from")
	if !ok {
		from = to - 3600
	}
	return from, to
}

/* ================================================================
 * 节点（位置 / 别名 / 显隐）
 * ================================================================ */

func (s *Server) handleNodes(w http.ResponseWriter, r *http.Request) {
	// /api/nodes/{key}/location  或  /api/nodes/{key}/flags
	rest := strings.TrimPrefix(r.URL.Path, "/api/nodes/")
	parts := strings.SplitN(rest, "/", 2)
	if len(parts) != 2 {
		writeErr(w, http.StatusNotFound, "路径应为 /api/nodes/{key}/location|flags")
		return
	}
	key, action := parts[0], parts[1]
	// 写操作要用 ResolveNetwork：network 为空时回落到默认网络，否则会静默命中 0 行。
	network := s.eng.ResolveNetwork(r.URL.Query().Get("network"))
	if network == "" {
		writeErr(w, http.StatusNotFound, "没有可用网络")
		return
	}

	switch action {
	case "location":
		switch r.Method {
		case http.MethodPut:
			var body struct {
				Lat  float64 `json:"lat"`
				Lon  float64 `json:"lon"`
				City string  `json:"city"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				writeErr(w, http.StatusBadRequest, "请求体不是 JSON")
				return
			}
			if body.Lat < -90 || body.Lat > 90 || body.Lon < -180 || body.Lon > 180 {
				writeErr(w, http.StatusBadRequest, "经纬度超出范围")
				return
			}
			if err := s.st.SetNodeLocation(network, key, body.Lat, body.Lon, body.City); err != nil {
				writeErr(w, http.StatusInternalServerError, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		case http.MethodDelete:
			n, err := s.st.ClearNodeLocation(network, key)
			if err != nil {
				writeErr(w, http.StatusInternalServerError, err.Error())
				return
			}
			if n == 0 {
				writeErr(w, http.StatusNotFound, "该网络下没有这个节点")
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "cleared": n})
		default:
			writeErr(w, http.StatusMethodNotAllowed, "PUT/DELETE only")
		}
	case "flags":
		if r.Method != http.MethodPut {
			writeErr(w, http.StatusMethodNotAllowed, "PUT only")
			return
		}
		var body struct {
			Alias    string `json:"alias"`
			Hidden   bool   `json:"hidden"`
			Excluded bool   `json:"excluded"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeErr(w, http.StatusBadRequest, "请求体不是 JSON")
			return
		}
		if err := s.st.SetNodeFlags(network, key, body.Alias, body.Hidden, body.Excluded); err != nil {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeErr(w, http.StatusNotFound, "未知操作")
	}
}

/* ================================================================
 * 增强节点（客户机开放 RPC）——界面上登记，立即生效
 * ================================================================ */

func (s *Server) handleEnhanced(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{
			"list":   s.eng.EnhancedRPCs(),
			"source": s.eng.EnhancedSource(),
			"errors": s.eng.EnhancedErrors(),
		})
	case http.MethodPut:
		var body struct {
			List []string `json:"list"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeErr(w, http.StatusBadRequest, "请求体不是 JSON")
			return
		}
		list, err := engine.NormalizeEnhancedRPCs(body.List)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		if err := s.eng.SetEnhancedRPCs(list); err != nil {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true, "list": s.eng.EnhancedRPCs(), "source": s.eng.EnhancedSource(),
		})
	case http.MethodDelete:
		if err := s.eng.ResetEnhancedRPCs(); err != nil {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true, "list": s.eng.EnhancedRPCs(), "source": s.eng.EnhancedSource(),
		})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "GET/PUT/DELETE only")
	}
}

func (s *Server) handleEnhancedProbe(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "POST only")
		return
	}
	var body struct {
		Addr string `json:"addr"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "请求体不是 JSON")
		return
	}
	addr, err := engine.NormalizeEnhancedAddr(body.Addr)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	res, ok := s.eng.ProbeEnhanced(addr)
	if !ok {
		writeErr(w, http.StatusServiceUnavailable, "当前没有可用的采集器（演示模式下不支持测试连接）")
		return
	}
	writeJSON(w, http.StatusOK, res)
}

/* ================================================================
 * WebSocket
 * ================================================================ */

func (s *Server) handleStream(w http.ResponseWriter, r *http.Request) {
	conn, err := s.upgr.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	// 只推送请求的那个网络（一个进程可能同时跑多个网络）
	want := s.eng.NormalizeNetwork(r.URL.Query().Get("network"))
	match := func(raw []byte) bool {
		if want == "" {
			return true
		}
		var head struct {
			Network string `json:"network"`
			Type    string `json:"type"`
		}
		if err := json.Unmarshal(raw, &head); err != nil {
			return false
		}
		if head.Type == "ping" {
			return true
		}
		return head.Network == want
	}

	client, last := s.hub.Subscribe()
	defer s.hub.Unsubscribe(client)

	if last != nil && match(last) {
		_ = conn.WriteMessage(websocket.TextMessage, last)
	}

	// 读协程：只为了探测断线与处理客户端的 ping
	go func() {
		conn.SetReadLimit(4096)
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				_ = conn.Close()
				return
			}
		}
	}()

	ping := time.NewTicker(20 * time.Second)
	defer ping.Stop()
	for {
		select {
		case msg, ok := <-client.Send:
			if !ok {
				return
			}
			if !match(msg) {
				continue
			}
			conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if err := conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				return
			}
		case <-ping.C:
			conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if err := conn.WriteMessage(websocket.TextMessage, hub.Ping()); err != nil {
				return
			}
		case <-r.Context().Done():
			return
		}
	}
}

/* ================================================================
 * 小工具
 * ================================================================ */

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]any{"error": msg})
}
