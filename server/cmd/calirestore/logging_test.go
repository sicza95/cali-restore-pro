package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"log/slog"
	"testing"

	"github.com/sicza95/cali-restore-pro/server/internal/config"
)

func TestHTTPDiagnosticAllowlist(t *testing.T) {
	var output bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&output, nil))
	log.New(httpDiagnostic{logger}, "", 0).Print("private peer, path, and panic details")
	var event map[string]any
	if err := json.Unmarshal(output.Bytes(), &event); err != nil {
		t.Fatal(err)
	}
	if len(event) != 3 || event["time"] == nil || event["level"] != "ERROR" || event["msg"] != "HTTP diagnostic" {
		t.Fatalf("unexpected diagnostic: %v", event)
	}
}

func TestCommandFailureAllowlist(t *testing.T) {
	for _, tc := range []struct {
		err  error
		want string
	}{
		{fmt.Errorf("private origin details: %w", config.ErrInsecureProductionOrigin), "production APP_ORIGIN requires HTTPS"},
		{fmt.Errorf("private file path: %w", config.ErrUnreadablePasswordFile), "DB_PASSWORD_FILE must name a readable password file"},
		{fmt.Errorf("password=private key=private token=private postgres://private:private@private: %w", config.ErrMailKeyFormat), "MAIL_KEY_FILE must contain a 64-character hexadecimal key (32 bytes)"},
		{fmt.Errorf("postgres://private:private@private: %w", config.ErrDatabaseFormat), config.ErrDatabaseFormat.Error()},
		{fmt.Errorf("private: %w", config.ErrSMTPPasswordRead), config.ErrSMTPPasswordRead.Error()},
		{fmt.Errorf("private: %w", config.ErrBootstrapFormat), config.ErrBootstrapFormat.Error()},
		{fmt.Errorf("private: %w", config.ErrStaticFiles), config.ErrStaticFiles.Error()},
		{errors.New("production APP_ORIGIN requires HTTPS with private details"), "command failed"},
	} {
		var output bytes.Buffer
		logger := slog.New(slog.NewJSONHandler(&output, nil))
		logCommandFailure(logger, tc.err)
		var event map[string]any
		if err := json.Unmarshal(output.Bytes(), &event); err != nil {
			t.Fatal(err)
		}
		if len(event) != 3 || event["time"] == nil || event["level"] != "ERROR" || event["msg"] != tc.want {
			t.Fatalf("unexpected diagnostic: %v", event)
		}
	}
}
