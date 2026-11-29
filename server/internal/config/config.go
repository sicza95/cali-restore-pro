package config

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type Config struct {
	Mode, Address, Origin, StaticDir, ObjectDir, HeartbeatFile string
	DatabaseURL                                                string
	ShutdownTimeout                                            time.Duration
	BinWrites, BinCollection                                   bool
}

func Load() (Config, error) { return load(os.LookupEnv, os.ReadFile) }

func load(lookup func(string) (string, bool), read func(string) ([]byte, error)) (Config, error) {
	env := func(key string) string {
		value, _ := lookup(key)
		return value
	}
	get := func(key, fallback string) string {
		if s := env(key); s != "" {
			return s
		}
		return fallback
	}
	c := Config{Mode: get("APP_ENV", "development"), Address: get("HTTP_ADDR", ":8080"), Origin: get("APP_ORIGIN", "http://localhost:8080"), StaticDir: get("STATIC_DIR", "/app/web"), ObjectDir: get("OBJECT_DIR", "/data/objects"), HeartbeatFile: get("WORKER_HEARTBEAT_FILE", "/tmp/worker-heartbeat"), ShutdownTimeout: 10 * time.Second}
	var err error
	if c.BinWrites, err = binSwitch(lookup, "BIN_WRITES"); err != nil {
		return c, err
	}
	if c.BinCollection, err = binSwitch(lookup, "BIN_PHYSICAL_CLEANUP"); err != nil {
		return c, err
	}
	if c.Mode != "development" && c.Mode != "production" {
		return c, invalid("APP_ENV must be development or production")
	}
	u, err := url.Parse(c.Origin)
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") || (u.Scheme != "http" && u.Scheme != "https") {
		return c, invalid("APP_ORIGIN must be an HTTP(S) origin without credentials, query, fragment, or a non-root path")
	}
	if c.Mode == "production" && u.Scheme != "https" {
		return c, ErrInsecureProductionOrigin
	}
	if _, _, err := net.SplitHostPort(c.Address); err != nil {
		return c, invalid("HTTP_ADDR must be host:port")
	}
	for _, path := range []struct{ key, value string }{
		{"STATIC_DIR", c.StaticDir}, {"OBJECT_DIR", c.ObjectDir}, {"WORKER_HEARTBEAT_FILE", c.HeartbeatFile},
	} {
		if !filepath.IsAbs(path.value) {
			return c, invalid(path.key + " must be an absolute path")
		}
	}
	password, passwordFile := env("DB_PASSWORD"), env("DB_PASSWORD_FILE")
	if password != "" && passwordFile != "" {
		return c, invalid("set only one of DB_PASSWORD and DB_PASSWORD_FILE")
	}
	if passwordFile != "" {
		b, err := read(passwordFile)
		if err != nil {
			return c, ErrUnreadablePasswordFile
		}
		password = strings.TrimRight(string(b), "\r\n")
	}
	if len(password) < 32 {
		return c, invalid("DB_PASSWORD or the contents of DB_PASSWORD_FILE must contain at least 32 bytes")
	}
	if c.Mode == "production" && passwordFile == "" {
		return c, invalid("production requires DB_PASSWORD_FILE to name a mounted password file")
	}
	user := env("DB_USER")
	if user == "" {
		return c, invalid("DB_USER must be a nonempty database role name")
	}
	ssl := get("DB_SSLMODE", "verify-full")
	if ssl != "disable" && ssl != "verify-full" {
		return c, invalid("DB_SSLMODE must be disable (private network) or verify-full")
	}
	db := &url.URL{Scheme: "postgres", Host: net.JoinHostPort(get("DB_HOST", "db"), get("DB_PORT", "5432")), Path: "/" + get("DB_NAME", "calirestore"), User: url.UserPassword(user, password)}
	q := db.Query()
	q.Set("sslmode", ssl)
	q.Set("connect_timeout", "5")
	db.RawQuery = q.Encode()
	c.DatabaseURL = db.String()
	return c, nil
}

func binSwitch(lookup func(string) (string, bool), key string) (bool, error) {
	value, set := lookup(key)
	switch {
	case !set || value == "on":
		return true, nil
	case value == "off":
		return false, nil
	default:
		return false, invalid(fmt.Sprintf("%s must be on or off", key))
	}
}
