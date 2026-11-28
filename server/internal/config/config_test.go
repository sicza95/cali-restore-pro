package config

import (
	"errors"
	"strings"
	"testing"
)

func TestConfig(t *testing.T) {
	for _, tc := range []struct {
		name   string
		values map[string]string
		want   string
	}{
		{"development", map[string]string{}, ""},
		{"missing password", map[string]string{"DB_PASSWORD": ""}, "32 bytes"},
		{"unsafe production", map[string]string{"APP_ENV": "production"}, "HTTPS"},
		{"production env password", map[string]string{"APP_ENV": "production", "APP_ORIGIN": "https://restore.example"}, "DB_PASSWORD_FILE"},
		{"ambiguous", map[string]string{"DB_PASSWORD_FILE": "/secret"}, "only one"},
		{"bad origin", map[string]string{"APP_ORIGIN": "https://user:pass@example.com/path"}, "origin"},
		{"bad ssl", map[string]string{"DB_SSLMODE": "prefer"}, "DB_SSLMODE"},
		{"relative storage", map[string]string{"OBJECT_DIR": "public"}, "absolute"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			env := map[string]string{"DB_USER": "calirestore_app", "DB_PASSWORD": strings.Repeat("x", 32)}
			for k, v := range tc.values {
				env[k] = v
			}
			_, err := load(configEnv(env), func(string) ([]byte, error) { return nil, errors.New("not readable") })
			if tc.want == "" && err != nil {
				t.Fatal(err)
			}
			if tc.want != "" && (err == nil || !strings.Contains(err.Error(), tc.want)) {
				t.Fatalf("expected %q; got %v", tc.want, err)
			}
		})
	}
}

func TestSecretFile(t *testing.T) {
	env := map[string]string{"DB_USER": "calirestore_app", "DB_PASSWORD_FILE": "/secret", "APP_ENV": "production", "APP_ORIGIN": "https://restore.example"}
	c, err := load(configEnv(env), func(string) ([]byte, error) { return []byte(strings.Repeat("@:/?#", 8) + "\n"), nil })
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(c.DatabaseURL, "@:/?#") {
		t.Fatal("password not URL-escaped")
	}
}

func configEnv(values map[string]string) func(string) (string, bool) {
	return func(key string) (string, bool) {
		value, set := values[key]
		return value, set
	}
}

func TestBinSwitches(t *testing.T) {
	for _, tc := range []struct {
		name       string
		values     map[string]string
		writes     bool
		collection bool
		badKey     string
	}{
		{"default", nil, true, true, ""},
		{"writes off", map[string]string{"BIN_WRITES": "off", "BIN_PHYSICAL_CLEANUP": "on"}, false, true, ""},
		{"collection off", map[string]string{"BIN_WRITES": "on", "BIN_PHYSICAL_CLEANUP": "off"}, true, false, ""},
		{"empty writes", map[string]string{"BIN_WRITES": ""}, false, false, "BIN_WRITES"},
		{"invalid collection", map[string]string{"BIN_PHYSICAL_CLEANUP": "false"}, false, false, "BIN_PHYSICAL_CLEANUP"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			env := map[string]string{"DB_USER": "calirestore_app", "DB_PASSWORD": strings.Repeat("x", 32)}
			for key, value := range tc.values {
				env[key] = value
			}
			c, err := load(configEnv(env), nil)
			if tc.badKey != "" {
				if err == nil || !strings.Contains(err.Error(), tc.badKey) {
					t.Fatalf("expected an error for %s, got %v", tc.badKey, err)
				}
				return
			}
			if err != nil || c.BinWrites != tc.writes || c.BinCollection != tc.collection {
				t.Fatalf("writes=%v collection=%v error=%v", c.BinWrites, c.BinCollection, err)
			}
		})
	}
}
