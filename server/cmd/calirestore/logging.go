package main

import (
	"errors"
	"log/slog"

	"github.com/sicza95/cali-restore-pro/server/internal/config"
)

var errRestoreVerification = errors.New("restored objects failed verification")

func logCommandFailure(logger *slog.Logger, err error) {
	if message, ok := config.ValidationMessage(err); ok {
		logger.Error(message)
		return
	}
	switch {
	case errors.Is(err, errRestoreVerification):
		logger.Error(errRestoreVerification.Error())
	default:
		logger.Error("command failed")
	}
}

// net/http diagnostics can include peer addresses, request fragments and panic
// values. Keep the event visible without writing these fields to stdout.
type httpDiagnostic struct {
	logger *slog.Logger
}

func (d httpDiagnostic) Write(p []byte) (int, error) {
	d.logger.Error("HTTP diagnostic")
	return len(p), nil
}
