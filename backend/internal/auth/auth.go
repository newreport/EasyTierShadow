// Package auth 账号密码鉴权。
//
// - 密码 Argon2id（memory 64MB / iterations 3 / parallelism 2）
// - 首次启动创建默认管理员 admin，随机初始密码写入 shadow-initial-password.txt（0600），首次登录强制修改
// - 会话：32 字节随机 token，SHA-256 哈希存库，HttpOnly + SameSite=Strict Cookie
// - 登录失败限流：同 IP 5 次失败锁定 5 分钟
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/argon2"
)

const (
	argonTime    = 3
	argonMemory  = 64 * 1024 // KiB = 64 MB
	argonThreads = 2
	argonKeyLen  = 32
	saltLen      = 16

	SessionTTL    = 7 * 24 * time.Hour
	CookieName    = "shadow_session"
	MaxFailures   = 5
	LockoutWindow = 5 * time.Minute
)

// Errors
var (
	ErrBadCredentials = errors.New("用户名或密码错误")
	ErrLocked         = errors.New("登录失败次数过多，请稍后再试")
	ErrMustChange     = errors.New("需要先修改初始密码")
	ErrNoSession      = errors.New("未登录")
)

// User 用户记录。
type User struct {
	Username   string `json:"username"`
	MustChange bool   `json:"mustChange"`
}

// Manager 鉴权管理器。
type Manager struct {
	db      *sql.DB
	dataDir string

	// ForceChange 为 true 时，新建的 admin 首次登录必须改密；
	// 为 false（默认）时初始密码长期有效，并会清掉库里残留的 must_change 标记。
	ForceChange bool

	mu    sync.Mutex
	fails map[string][]time.Time
}

// New 构造管理器。
func New(db *sql.DB, dataDir string) *Manager {
	return &Manager{db: db, dataDir: dataDir, fails: map[string][]time.Time{}}
}

func randomBytes(n int) ([]byte, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return nil, err
	}
	return b, nil
}

// HashPassword 生成 Argon2id 哈希，格式：argon2id$t$m$p$salt$hash（均 base64）。
func HashPassword(pw string) (string, error) {
	salt, err := randomBytes(saltLen)
	if err != nil {
		return "", err
	}
	key := argon2.IDKey([]byte(pw), salt, argonTime, argonMemory, argonThreads, argonKeyLen)
	return fmt.Sprintf("argon2id$%d$%d$%d$%s$%s",
		argonTime, argonMemory, argonThreads,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(key)), nil
}

// VerifyPassword 校验密码。
func VerifyPassword(pw, encoded string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[0] != "argon2id" {
		return false
	}
	var t, m, p int
	fmt.Sscanf(parts[1], "%d", &t)
	fmt.Sscanf(parts[2], "%d", &m)
	fmt.Sscanf(parts[3], "%d", &p)
	salt, err1 := base64.RawStdEncoding.DecodeString(parts[4])
	want, err2 := base64.RawStdEncoding.DecodeString(parts[5])
	if err1 != nil || err2 != nil || t == 0 || m == 0 || p == 0 {
		return false
	}
	got := argon2.IDKey([]byte(pw), salt, uint32(t), uint32(m), uint8(p), uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

// EnsureAdmin 首次启动时创建默认管理员。返回初始密码（仅首次创建时非空）。
func (m *Manager) EnsureAdmin() (string, error) {
	var n int
	if err := m.db.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&n); err != nil {
		return "", err
	}
	if !m.ForceChange {
		// 关闭强制改密时，顺手把老库里残留的 must_change 标记清掉
		if _, err := m.db.Exec(`UPDATE users SET must_change=0 WHERE must_change<>0`); err != nil {
			return "", err
		}
	}
	if n > 0 {
		return "", nil
	}
	pw, err := randomPassword(16)
	if err != nil {
		return "", err
	}
	hash, err := HashPassword(pw)
	if err != nil {
		return "", err
	}
	must := 0
	if m.ForceChange {
		must = 1
	}
	if _, err := m.db.Exec(
		`INSERT INTO users (username,password_hash,must_change,created_at) VALUES (?,?,?,?)`,
		"admin", hash, must, time.Now().Unix()); err != nil {
		return "", err
	}
	// 初始密码写文件（0600），同时打印到启动日志
	path := filepath.Join(m.dataDir, "shadow-initial-password.txt")
	_ = os.WriteFile(path, []byte("username: admin\npassword: "+pw+"\n"), 0o600)
	return pw, nil
}

const pwAlphabet = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"

func randomPassword(n int) (string, error) {
	out := make([]byte, n)
	for i := range out {
		v, err := rand.Int(rand.Reader, big.NewInt(int64(len(pwAlphabet))))
		if err != nil {
			return "", err
		}
		out[i] = pwAlphabet[v.Int64()]
	}
	return string(out), nil
}

// Login 校验账号密码，成功则签发会话 token（明文，交给调用方写 Cookie）。
func (m *Manager) Login(ip, username, password string) (token string, u User, err error) {
	if m.locked(ip) {
		return "", u, ErrLocked
	}
	var hash string
	var mustChange int
	err = m.db.QueryRow(`SELECT password_hash, must_change FROM users WHERE username=?`,
		username).Scan(&hash, &mustChange)
	if err != nil || !VerifyPassword(password, hash) {
		m.recordFail(ip)
		return "", u, ErrBadCredentials
	}
	m.clearFails(ip)

	tok, err := randomBytes(32)
	if err != nil {
		return "", u, err
	}
	plain := base64.RawURLEncoding.EncodeToString(tok)
	sum := sha256.Sum256([]byte(plain))
	if _, err := m.db.Exec(
		`INSERT INTO sessions (token_hash,username,expires_at) VALUES (?,?,?)`,
		hex.EncodeToString(sum[:]), username, time.Now().Add(SessionTTL).Unix()); err != nil {
		return "", u, err
	}
	return plain, User{Username: username, MustChange: mustChange == 1}, nil
}

// Logout 让会话立即失效。
func (m *Manager) Logout(token string) error {
	sum := sha256.Sum256([]byte(token))
	_, err := m.db.Exec(`DELETE FROM sessions WHERE token_hash=?`, hex.EncodeToString(sum[:]))
	return err
}

// Lookup 用 token 查当前用户。
func (m *Manager) Lookup(token string) (User, error) {
	if token == "" {
		return User{}, ErrNoSession
	}
	sum := sha256.Sum256([]byte(token))
	var u User
	var must int
	var exp int64
	err := m.db.QueryRow(
		`SELECT s.username, u.must_change, s.expires_at
		   FROM sessions s JOIN users u ON u.username = s.username
		  WHERE s.token_hash=?`, hex.EncodeToString(sum[:])).Scan(&u.Username, &must, &exp)
	if err != nil {
		return User{}, ErrNoSession
	}
	if time.Now().Unix() > exp {
		_ = m.Logout(token)
		return User{}, ErrNoSession
	}
	u.MustChange = must == 1
	return u, nil
}

// ChangePassword 修改密码（同时清掉 must_change）。
func (m *Manager) ChangePassword(username, oldPw, newPw string) error {
	if len(newPw) < 8 {
		return errors.New("新密码至少 8 位")
	}
	var hash string
	if err := m.db.QueryRow(`SELECT password_hash FROM users WHERE username=?`, username).Scan(&hash); err != nil {
		return ErrBadCredentials
	}
	if !VerifyPassword(oldPw, hash) {
		return ErrBadCredentials
	}
	nh, err := HashPassword(newPw)
	if err != nil {
		return err
	}
	if _, err := m.db.Exec(`UPDATE users SET password_hash=?, must_change=0 WHERE username=?`, nh, username); err != nil {
		return err
	}
	// 改密后旧会话全部失效
	_, _ = m.db.Exec(`DELETE FROM sessions WHERE username=?`, username)
	return nil
}

// CleanExpired 清理过期会话。
func (m *Manager) CleanExpired() {
	_, _ = m.db.Exec(`DELETE FROM sessions WHERE expires_at < ?`, time.Now().Unix())
}

/* ---------- 登录限流 ---------- */

func (m *Manager) locked(ip string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	list := m.fails[ip]
	cutoff := time.Now().Add(-LockoutWindow)
	var kept []time.Time
	for _, t := range list {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	m.fails[ip] = kept
	return len(kept) >= MaxFailures
}

func (m *Manager) recordFail(ip string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.fails[ip] = append(m.fails[ip], time.Now())
}

func (m *Manager) clearFails(ip string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.fails, ip)
}
