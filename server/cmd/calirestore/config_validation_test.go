package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCommandsReportConfigValidation(t *testing.T) {
	for _, command := range []string{"serve", "worker", "check-config"} {
		t.Run(command, func(t *testing.T) {
			for _, tc := range []struct {
				name string
				set  map[string]string
				want string
			}{
				{"writes", map[string]string{"BIN_WRITES": "private"}, "BIN_WRITES must be on or off"},
				{"cleanup", map[string]string{"BIN_PHYSICAL_CLEANUP": "private"}, "BIN_PHYSICAL_CLEANUP must be on or off"},
				{"mode", map[string]string{"APP_ENV": "private"}, "APP_ENV must be development or production"},
				{"origin", map[string]string{"APP_ORIGIN": "https://user:private@example.org/path"}, "APP_ORIGIN must be an HTTP(S) origin without credentials, query, fragment, or a non-root path"},
				{"https", map[string]string{"APP_ENV": "production"}, "production APP_ORIGIN requires HTTPS"},
				{"address", map[string]string{"HTTP_ADDR": "private"}, "HTTP_ADDR must be host:port"},
				{"static", map[string]string{"STATIC_DIR": "private"}, "STATIC_DIR must be an absolute path"},
				{"objects", map[string]string{"OBJECT_DIR": "private"}, "OBJECT_DIR must be an absolute path"},
				{"heartbeat", map[string]string{"WORKER_HEARTBEAT_FILE": "private"}, "WORKER_HEARTBEAT_FILE must be an absolute path"},
				{"password sources", map[string]string{"DB_PASSWORD_FILE": "/private"}, "set only one of DB_PASSWORD and DB_PASSWORD_FILE"},
				{"password read", map[string]string{"DB_PASSWORD": "", "DB_PASSWORD_FILE": "/missing-private-file"}, "DB_PASSWORD_FILE must name a readable password file"},
				{"password length", map[string]string{"DB_PASSWORD": "private"}, "DB_PASSWORD or the contents of DB_PASSWORD_FILE must contain at least 32 bytes"},
				{"production password", map[string]string{"APP_ENV": "production", "APP_ORIGIN": "https://example.org"}, "production requires DB_PASSWORD_FILE to name a mounted password file"},
				{"role", map[string]string{"DB_USER": ""}, "DB_USER must be a nonempty database role name"},
				{"ssl", map[string]string{"DB_SSLMODE": "private"}, "DB_SSLMODE must be disable (private network) or verify-full"},
			} {
				t.Run(tc.name, func(t *testing.T) {
					setCommandConfig(t)
					for key, value := range tc.set {
						t.Setenv(key, value)
					}
					assertConfigDiagnostic(t, run(context.Background(), []string{command}), tc.want)
				})
			}
		})
	}
}

func setCommandConfig(t *testing.T) {
	t.Helper()
	for key, value := range map[string]string{
		"APP_ENV": "development", "APP_ORIGIN": "http://localhost:8080", "HTTP_ADDR": ":8080",
		"STATIC_DIR": "/app/web", "OBJECT_DIR": "/data/objects", "WORKER_HEARTBEAT_FILE": "/tmp/heartbeat",
		"DB_USER": "app", "DB_PASSWORD": strings.Repeat("x", 32), "DB_PASSWORD_FILE": "", "DB_SSLMODE": "verify-full",
		"BIN_WRITES": "on", "BIN_PHYSICAL_CLEANUP": "on",
	} {
		t.Setenv(key, value)
	}
}

func assertConfigDiagnostic(t *testing.T, err error, want string) {
	t.Helper()
	if err == nil {
		t.Fatal("invalid configuration accepted")
	}
	var output bytes.Buffer
	// A safe config error can be wrapped by code that includes sensitive context.
	logCommandFailure(slog.New(slog.NewJSONHandler(&output, nil)), fmt.Errorf("private password key token postgres://private: %w", err))
	var event map[string]any
	if e := json.Unmarshal(output.Bytes(), &event); e != nil {
		t.Fatal(e)
	}
	if len(event) != 3 || event["level"] != "ERROR" || event["msg"] != want {
		t.Fatalf("unexpected diagnostic: %v", event)
	}
}

func TestCommandsReportProductionValidation(t *testing.T) {
	secret := filepath.Join(t.TempDir(), "password")
	if err := os.WriteFile(secret, []byte(strings.Repeat("x", 32)), 0600); err != nil {
		t.Fatal(err)
	}
	for _, command := range []string{"serve", "worker", "check-config"} {
		t.Run(command, func(t *testing.T) {
			setCommandConfig(t)
			for key, value := range map[string]string{
				"APP_ENV": "production", "APP_ORIGIN": "https://private.localhost", "DB_PASSWORD": "", "DB_PASSWORD_FILE": secret,
				"MAIL_KEY_FILE": "private", "DB_USER": "calirestore_migrator", "DB_SSLMODE": "disable", "DB_HOST": "private.example.org",
				"SMTP_ADDRESS": "private", "SMTP_FROM": "private", "SMTP_USERNAME": "private", "SMTP_PASSWORD_FILE": "",
			} {
				t.Setenv(key, value)
			}
			want := "unsafe production configuration: APP_ORIGIN must be a public host name, not a local or placeholder host; MAIL_KEY_FILE must be an absolute mounted secret path; DB_USER must be the application role, not the migration role; DB_SSLMODE=disable is only allowed for a private-network DB_HOST; use verify-full"
			if command != "serve" {
				want += "; SMTP_ADDRESS must be host:port of a mail relay; SMTP_FROM must be a valid sender address; SMTP_USERNAME requires SMTP_PASSWORD_FILE"
			}
			assertConfigDiagnostic(t, run(context.Background(), []string{command}), want)
		})
	}
}
