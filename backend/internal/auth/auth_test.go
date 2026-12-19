package auth

import (
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

func newTestDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`
CREATE TABLE users (username TEXT PRIMARY KEY, password_hash TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, expires_at INTEGER NOT NULL);`)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func TestHashVerify(t *testing.T) {
	h, err := HashPassword("correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if !VerifyPassword("correct horse battery", h) {
		t.Fatal("正确密码应校验通过")
	}
	if VerifyPassword("wrong", h) {
		t.Fatal("错误密码不应通过")
	}
	if VerifyPassword("x", "garbage") {
		t.Fatal("非法哈希不应通过")
	}
}

func TestLoginFlow(t *testing.T) {
	db := newTestDB(t)
	m := New(db, t.TempDir())
	m.ForceChange = true // 这一条走「强制改密」分支

	pw, err := m.EnsureAdmin()
	if err != nil || pw == "" {
		t.Fatalf("应创建默认管理员：%v", err)
	}
	if pw2, _ := m.EnsureAdmin(); pw2 != "" {
		t.Fatal("第二次不应再创建管理员")
	}

	tok, u, err := m.Login("1.2.3.4", "admin", pw)
	if err != nil {
		t.Fatal(err)
	}
	if !u.MustChange {
		t.Fatal("开启强制改密时，首次登录应要求改密")
	}
	if got, err := m.Lookup(tok); err != nil || got.Username != "admin" {
		t.Fatalf("会话查询失败：%v", err)
	}

	if err := m.ChangePassword("admin", pw, "new-password-123"); err != nil {
		t.Fatal(err)
	}
	// 改密后旧会话失效
	if _, err := m.Lookup(tok); err == nil {
		t.Fatal("改密后旧会话应失效")
	}
	if _, u2, err := m.Login("1.2.3.4", "admin", "new-password-123"); err != nil || u2.MustChange {
		t.Fatalf("用新密码登录失败或仍要求改密：%v", err)
	}
}

// TestNoForceChange 默认不强制改密：初始密码长期有效，且老库残留标记会被清掉。
func TestNoForceChange(t *testing.T) {
	db := newTestDB(t)
	m := New(db, t.TempDir())

	pw, err := m.EnsureAdmin()
	if err != nil || pw == "" {
		t.Fatalf("应创建默认管理员：%v", err)
	}
	_, u, err := m.Login("1.2.3.4", "admin", pw)
	if err != nil {
		t.Fatal(err)
	}
	if u.MustChange {
		t.Fatal("默认不应要求改密")
	}

	// 老库里带着 must_change=1 的用户，重启后应被清掉
	if _, err := db.Exec(`UPDATE users SET must_change=1`); err != nil {
		t.Fatal(err)
	}
	if _, err := m.EnsureAdmin(); err != nil {
		t.Fatal(err)
	}
	if _, u2, err := m.Login("1.2.3.4", "admin", pw); err != nil || u2.MustChange {
		t.Fatalf("残留的强制改密标记应被清掉：%v", err)
	}
}

func TestLoginLockout(t *testing.T) {
	db := newTestDB(t)
	m := New(db, t.TempDir())
	pw, _ := m.EnsureAdmin()
	for i := 0; i < MaxFailures; i++ {
		if _, _, err := m.Login("9.9.9.9", "admin", "bad"); err != ErrBadCredentials {
			t.Fatalf("第 %d 次应返回密码错误，实际 %v", i+1, err)
		}
	}
	if _, _, err := m.Login("9.9.9.9", "admin", pw); err != ErrLocked {
		t.Fatalf("应被锁定，实际：%v", err)
	}
	// 另一个 IP 不受影响
	if _, _, err := m.Login("8.8.8.8", "admin", pw); err != nil {
		t.Fatalf("其他 IP 不应被锁：%v", err)
	}
}

func TestSessionExpiry(t *testing.T) {
	db := newTestDB(t)
	m := New(db, t.TempDir())
	pw, _ := m.EnsureAdmin()
	tok, _, err := m.Login("1.1.1.1", "admin", pw)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE sessions SET expires_at=?`, time.Now().Add(-time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Lookup(tok); err == nil {
		t.Fatal("过期会话应失效")
	}
}
